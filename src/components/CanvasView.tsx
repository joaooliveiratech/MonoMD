import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ExternalLink,
  FileText,
  Image as ImageIcon,
  LocateFixed,
  Minus,
  Plus,
  SquareDashed,
  StickyNote,
  Trash2,
} from "lucide-react";
import { t, useLanguage } from "../i18n";
import {
  CANVAS_COLOR_MAP,
  type CanvasColor,
  type CanvasDocument,
  type CanvasEdge,
  type CanvasNode,
  type CanvasSide,
  computeCanvasBounds,
  computeEdgeBezier,
  createCanvasId,
  getNodeAnchor,
  parseCanvasJson,
  pickBestSides,
  pointToBezierDistance,
  resolveCanvasColor,
  serializeCanvasJson,
} from "../lib/canvas";
import { buildVaultAssetUrl, isImageTarget } from "../lib/vaultAssets";
import { readNoteFile } from "../lib/vaultApi";
import type { NoteMeta } from "../types";

interface CanvasViewProps {
  vaultPath: string;
  canvasPath: string;
  content: string;
  notes: NoteMeta[];
  assets: Record<string, string>;
  onChange: (nextJson: string) => void;
  onOpenNote: (relPath: string) => void;
}

const SIDES: CanvasSide[] = ["top", "right", "bottom", "left"];
const COLOR_KEYS = ["1", "2", "3", "4", "5", "6"] as const;

export const CanvasView = memo(function CanvasView({
  vaultPath,
  canvasPath,
  content,
  notes,
  assets,
  onChange,
  onOpenNote,
}: CanvasViewProps) {
  useLanguage();
  const [doc, setDoc] = useState<CanvasDocument>(() => parseCanvasJson(content));
  const lastSerializedRef = useRef(content);
  const [cam, setCam] = useState({ x: 80, y: 80, zoom: 1 });
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [pickerMode, setPickerMode] = useState<"note" | "image" | null>(null);
  const [pickerQuery, setPickerQuery] = useState("");
  const [notePreviews, setNotePreviews] = useState<Record<string, string>>({});
  const [connecting, setConnecting] = useState<{
    fromNode: string;
    fromSide: CanvasSide;
    x: number;
    y: number;
  } | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Sync external file switches
  useEffect(() => {
    if (content !== lastSerializedRef.current) {
      lastSerializedRef.current = content;
      setDoc(parseCanvasJson(content));
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      setEditingNodeId(null);
    }
  }, [content, canvasPath]);

  const commitDoc = useCallback(
    (updater: (prev: CanvasDocument) => CanvasDocument) => {
      setDoc((prev) => {
        const next = updater(prev);
        const serialized = serializeCanvasJson(next);
        lastSerializedRef.current = serialized;
        onChange(serialized);
        return next;
      });
    },
    [onChange]
  );

  // Load previews for file nodes pointing to .md notes
  useEffect(() => {
    if (!vaultPath) return;
    const mdFiles = doc.nodes
      .filter((n) => n.type === "file" && n.file.toLowerCase().endsWith(".md"))
      .map((n) => (n.type === "file" ? n.file : ""))
      .filter((p) => p && !(p in notePreviews));
    if (mdFiles.length === 0) return;
    let active = true;
    for (const file of mdFiles) {
      readNoteFile(vaultPath, file)
        .then((txt) => {
          if (!active) return;
          const excerpt = txt
            .replace(/^---[\s\S]*?---\n?/, "")
            .trim()
            .slice(0, 280);
          setNotePreviews((prev) => ({ ...prev, [file]: excerpt }));
        })
        .catch(() => {
          if (!active) return;
          setNotePreviews((prev) => ({ ...prev, [file]: "" }));
        });
    }
    return () => {
      active = false;
    };
  }, [doc.nodes, vaultPath, notePreviews]);

  const screenToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - cam.x) / cam.zoom,
        y: (clientY - rect.top - cam.y) / cam.zoom,
      };
    },
    [cam]
  );

  // Render background dot grid & edges on 2D canvas
  useEffect(() => {
    const canvas = bgCanvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

    const draw = () => {
      const rect = stage.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const styles = getComputedStyle(document.documentElement);
      const accent = styles.getPropertyValue("--accent").trim() || "#7aa2f7";
      const muted = styles.getPropertyValue("--text-muted").trim() || "#8b949e";
      const border = styles.getPropertyValue("--border-strong").trim() || "#333a48";

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Dot grid
      const step = 28 * cam.zoom;
      if (step >= 10) {
        ctx.fillStyle = border;
        ctx.globalAlpha = 0.45;
        const startX = ((cam.x % step) + step) % step;
        const startY = ((cam.y % step) + step) % step;
        for (let gx = startX; gx < w; gx += step) {
          for (let gy = startY; gy < h; gy += step) {
            ctx.beginPath();
            ctx.arc(gx, gy, 1.15, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.globalAlpha = 1;
      }

      // World transform for edges
      ctx.save();
      ctx.translate(cam.x, cam.y);
      ctx.scale(cam.zoom, cam.zoom);

      const nodeMap = new Map(doc.nodes.map((n) => [n.id, n]));

      const drawArrowCurve = (
        p0: { x: number; y: number },
        fromSide: CanvasSide,
        p3: { x: number; y: number },
        toSide: CanvasSide,
        strokeColor: string,
        selected: boolean,
        label?: string
      ) => {
        const { cp1, cp2 } = computeEdgeBezier(p0, fromSide, p3, toSide);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.bezierCurveTo(cp1.x, cp1.y, cp2.x, cp2.y, p3.x, p3.y);
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = selected ? 3 : 2;
        ctx.stroke();

        // Arrowhead
        const angle = Math.atan2(p3.y - cp2.y, p3.x - cp2.x);
        const headLen = 10;
        ctx.beginPath();
        ctx.moveTo(p3.x, p3.y);
        ctx.lineTo(
          p3.x - headLen * Math.cos(angle - Math.PI / 6),
          p3.y - headLen * Math.sin(angle - Math.PI / 6)
        );
        ctx.lineTo(
          p3.x - headLen * Math.cos(angle + Math.PI / 6),
          p3.y - headLen * Math.sin(angle + Math.PI / 6)
        );
        ctx.closePath();
        ctx.fillStyle = strokeColor;
        ctx.fill();

        if (label) {
          const midX = 0.125 * p0.x + 0.375 * cp1.x + 0.375 * cp2.x + 0.125 * p3.x;
          const midY = 0.125 * p0.y + 0.375 * cp1.y + 0.375 * cp2.y + 0.125 * p3.y;
          ctx.font = "12px system-ui, sans-serif";
          const tw = ctx.measureText(label).width;
          ctx.fillStyle = styles.getPropertyValue("--bg-panel").trim() || "#141720";
          ctx.fillRect(midX - tw / 2 - 6, midY - 10, tw + 12, 20);
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = 1;
          ctx.strokeRect(midX - tw / 2 - 6, midY - 10, tw + 12, 20);
          ctx.fillStyle = styles.getPropertyValue("--text-primary").trim() || "#e6edf3";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(label, midX, midY);
        }
      };

      for (const edge of doc.edges) {
        const from = nodeMap.get(edge.fromNode);
        const to = nodeMap.get(edge.toNode);
        if (!from || !to) continue;
        const auto = pickBestSides(from, to);
        const fSide = edge.fromSide || auto.fromSide;
        const tSide = edge.toSide || auto.toSide;
        const p0 = getNodeAnchor(from, fSide);
        const p3 = getNodeAnchor(to, tSide);
        const isSel = edge.id === selectedEdgeId;
        const col = isSel
          ? accent
          : resolveCanvasColor(edge.color) || muted;
        drawArrowCurve(p0, fSide, p3, tSide, col, isSel, edge.label);
      }

      if (connecting) {
        const from = nodeMap.get(connecting.fromNode);
        if (from) {
          const p0 = getNodeAnchor(from, connecting.fromSide);
          const oppSide: CanvasSide =
            connecting.fromSide === "left"
              ? "right"
              : connecting.fromSide === "right"
                ? "left"
                : connecting.fromSide === "top"
                  ? "bottom"
                  : "top";
          drawArrowCurve(
            p0,
            connecting.fromSide,
            { x: connecting.x, y: connecting.y },
            oppSide,
            accent,
            true
          );
        }
      }

      ctx.restore();
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [cam, doc, selectedEdgeId, connecting]);

  const fitView = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const bounds = computeCanvasBounds(doc.nodes);
    if (!bounds) {
      setCam({ x: 80, y: 80, zoom: 1 });
      return;
    }
    const rect = stage.getBoundingClientRect();
    const bw = Math.max(120, bounds.maxX - bounds.minX);
    const bh = Math.max(120, bounds.maxY - bounds.minY);
    const pad = 70;
    const zoom = Math.max(
      0.25,
      Math.min(1.35, Math.min((rect.width - pad * 2) / bw, (rect.height - pad * 2) / bh))
    );
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cy = (bounds.minY + bounds.maxY) / 2;
    setCam({
      zoom,
      x: rect.width / 2 - cx * zoom,
      y: rect.height / 2 - cy * zoom,
    });
  }, [doc.nodes]);

  const addTextNode = () => {
    const rect = stageRef.current?.getBoundingClientRect();
    const worldCenter = rect
      ? {
          x: (rect.width / 2 - cam.x) / cam.zoom - 130,
          y: (rect.height / 2 - cam.y) / cam.zoom - 75,
        }
      : { x: 100, y: 100 };
    const id = createCanvasId("txt");
    commitDoc((prev) => ({
      ...prev,
      nodes: [
        ...prev.nodes,
        {
          id,
          type: "text",
          x: Math.round(worldCenter.x + (prev.nodes.length % 5) * 18),
          y: Math.round(worldCenter.y + (prev.nodes.length % 5) * 18),
          width: 260,
          height: 150,
          text: "",
        },
      ],
    }));
    setSelectedNodeId(id);
    setEditingNodeId(id);
  };

  const addGroupNode = () => {
    const rect = stageRef.current?.getBoundingClientRect();
    const worldCenter = rect
      ? {
          x: (rect.width / 2 - cam.x) / cam.zoom - 220,
          y: (rect.height / 2 - cam.y) / cam.zoom - 150,
        }
      : { x: 60, y: 60 };
    const id = createCanvasId("grp");
    commitDoc((prev) => ({
      ...prev,
      nodes: [
        {
          id,
          type: "group",
          x: Math.round(worldCenter.x),
          y: Math.round(worldCenter.y),
          width: 440,
          height: 300,
          label: t("canvas.groupDefault"),
        },
        ...prev.nodes,
      ],
    }));
    setSelectedNodeId(id);
  };

  const addFileNode = (fileRelPath: string) => {
    const rect = stageRef.current?.getBoundingClientRect();
    const worldCenter = rect
      ? {
          x: (rect.width / 2 - cam.x) / cam.zoom - 140,
          y: (rect.height / 2 - cam.y) / cam.zoom - 90,
        }
      : { x: 120, y: 120 };
    const id = createCanvasId("file");
    const isImg = isImageTarget(fileRelPath);
    commitDoc((prev) => ({
      ...prev,
      nodes: [
        ...prev.nodes,
        {
          id,
          type: "file",
          x: Math.round(worldCenter.x + (prev.nodes.length % 5) * 18),
          y: Math.round(worldCenter.y + (prev.nodes.length % 5) * 18),
          width: isImg ? 280 : 280,
          height: isImg ? 220 : 180,
          file: fileRelPath,
        },
      ],
    }));
    setSelectedNodeId(id);
    setPickerMode(null);
    setPickerQuery("");
  };

  const deleteSelected = useCallback(() => {
    if (selectedNodeId) {
      commitDoc((prev) => ({
        nodes: prev.nodes.filter((n) => n.id !== selectedNodeId),
        edges: prev.edges.filter(
          (e) => e.fromNode !== selectedNodeId && e.toNode !== selectedNodeId
        ),
      }));
      setSelectedNodeId(null);
      setEditingNodeId(null);
    } else if (selectedEdgeId) {
      commitDoc((prev) => ({
        ...prev,
        edges: prev.edges.filter((e) => e.id !== selectedEdgeId),
      }));
      setSelectedEdgeId(null);
    }
  }, [selectedNodeId, selectedEdgeId, commitDoc]);

  const setSelectedColor = (color: CanvasColor | undefined) => {
    if (selectedNodeId) {
      commitDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) =>
          n.id === selectedNodeId ? { ...n, color } : n
        ),
      }));
    } else if (selectedEdgeId) {
      commitDoc((prev) => ({
        ...prev,
        edges: prev.edges.map((e) =>
          e.id === selectedEdgeId ? { ...e, color } : e
        ),
      }));
    }
  };

  const handleStageMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest(".canvas-node, .canvas-toolbar, .canvas-picker")) {
      return;
    }

    // Hit-test edges first
    const world = screenToWorld(e.clientX, e.clientY);
    const nodeMap = new Map(doc.nodes.map((n) => [n.id, n]));
    let hitEdge: CanvasEdge | null = null;
    for (const edge of doc.edges) {
      const from = nodeMap.get(edge.fromNode);
      const to = nodeMap.get(edge.toNode);
      if (!from || !to) continue;
      const auto = pickBestSides(from, to);
      const fSide = edge.fromSide || auto.fromSide;
      const tSide = edge.toSide || auto.toSide;
      const p0 = getNodeAnchor(from, fSide);
      const p3 = getNodeAnchor(to, tSide);
      const { cp1, cp2 } = computeEdgeBezier(p0, fSide, p3, tSide);
      if (pointToBezierDistance(world.x, world.y, p0, cp1, cp2, p3) < 12 / cam.zoom) {
        hitEdge = edge;
        break;
      }
    }

    setSelectedNodeId(null);
    setEditingNodeId(null);
    setSelectedEdgeId(hitEdge ? hitEdge.id : null);
    setPickerMode(null);

    if (hitEdge) return;

    // Pan canvas
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = cam.x;
    const origY = cam.y;
    const onMove = (ev: MouseEvent) => {
      setCam((c) => ({
        ...c,
        x: origX + (ev.clientX - startX),
        y: origY + (ev.clientY - startY),
      }));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect) return;
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.09 : 0.92;
      setCam((prev) => {
        const nextZoom = Math.max(0.2, Math.min(2.4, prev.zoom * factor));
        const ratio = nextZoom / prev.zoom;
        return {
          zoom: nextZoom,
          x: mx - (mx - prev.x) * ratio,
          y: my - (my - prev.y) * ratio,
        };
      });
    } else {
      setCam((prev) => ({
        ...prev,
        x: prev.x - e.deltaX,
        y: prev.y - e.deltaY,
      }));
    }
  };

  const startDragNode = (e: React.MouseEvent, node: CanvasNode) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("textarea, input, button, .canvas-port, .canvas-resize-handle")) {
      return;
    }
    e.stopPropagation();
    setSelectedNodeId(node.id);
    setSelectedEdgeId(null);
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = node.x;
    const origY = node.y;
    const zoom = cam.zoom;

    const onMove = (ev: MouseEvent) => {
      const dx = (ev.clientX - startX) / zoom;
      const dy = (ev.clientY - startY) / zoom;
      setDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) =>
          n.id === node.id ? { ...n, x: Math.round(origX + dx), y: Math.round(origY + dy) } : n
        ),
      }));
    };
    const onUp = (ev: MouseEvent) => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      const dx = (ev.clientX - startX) / zoom;
      const dy = (ev.clientY - startY) / zoom;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        commitDoc((prev) => ({
          ...prev,
          nodes: prev.nodes.map((n) =>
            n.id === node.id ? { ...n, x: Math.round(origX + dx), y: Math.round(origY + dy) } : n
          ),
        }));
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startResizeNode = (e: React.MouseEvent, node: CanvasNode) => {
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const origW = node.width;
    const origH = node.height;
    const zoom = cam.zoom;

    const onMove = (ev: MouseEvent) => {
      const nw = Math.max(140, Math.round(origW + (ev.clientX - startX) / zoom));
      const nh = Math.max(80, Math.round(origH + (ev.clientY - startY) / zoom));
      setDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) => (n.id === node.id ? { ...n, width: nw, height: nh } : n)),
      }));
    };
    const onUp = (ev: MouseEvent) => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      const nw = Math.max(140, Math.round(origW + (ev.clientX - startX) / zoom));
      const nh = Math.max(80, Math.round(origH + (ev.clientY - startY) / zoom));
      commitDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) => (n.id === node.id ? { ...n, width: nw, height: nh } : n)),
      }));
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startConnectPort = (e: React.MouseEvent, node: CanvasNode, side: CanvasSide) => {
    e.stopPropagation();
    e.preventDefault();
    const anchor = getNodeAnchor(node, side);
    setConnecting({ fromNode: node.id, fromSide: side, x: anchor.x, y: anchor.y });

    const onMove = (ev: MouseEvent) => {
      const w = screenToWorld(ev.clientX, ev.clientY);
      setConnecting({ fromNode: node.id, fromSide: side, x: w.x, y: w.y });
    };
    const onUp = (ev: MouseEvent) => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      const w = screenToWorld(ev.clientX, ev.clientY);
      setConnecting(null);

      // Find target node under pointer
      const target = [...doc.nodes]
        .reverse()
        .find(
          (n) =>
            n.id !== node.id &&
            w.x >= n.x &&
            w.x <= n.x + n.width &&
            w.y >= n.y &&
            w.y <= n.y + n.height
        );
      if (target) {
        const auto = pickBestSides(node, target);
        const edgeId = createCanvasId("edge");
        commitDoc((prev) => ({
          ...prev,
          edges: [
            ...prev.edges,
            {
              id: edgeId,
              fromNode: node.id,
              fromSide: side,
              toNode: target.id,
              toSide: auto.toSide,
            },
          ],
        }));
        setSelectedEdgeId(edgeId);
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const sortedNodes = useMemo(() => {
    const groups = doc.nodes.filter((n) => n.type === "group");
    const others = doc.nodes.filter((n) => n.type !== "group");
    return [...groups, ...others];
  }, [doc.nodes]);

  const pickerItems = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (pickerMode === "note") {
      return notes
        .filter((n) => !q || n.name.toLowerCase().includes(q) || n.path.toLowerCase().includes(q))
        .slice(0, 40)
        .map((n) => ({ label: n.name, path: n.path }));
    }
    if (pickerMode === "image") {
      const uniq = Array.from(new Set(Object.values(assets)));
      return uniq
        .filter((p) => !q || p.toLowerCase().includes(q))
        .slice(0, 40)
        .map((p) => ({ label: p.split("/").pop() || p, path: p }));
    }
    return [];
  }, [pickerMode, pickerQuery, notes, assets]);

  return (
    <div
      ref={stageRef}
      className="canvas-stage"
      tabIndex={0}
      onMouseDown={handleStageMouseDown}
      onWheel={handleWheel}
      onKeyDown={(e) => {
        if (editingNodeId) return;
        if (e.key === "Delete" || e.key === "Backspace") {
          if (selectedNodeId || selectedEdgeId) {
            e.preventDefault();
            deleteSelected();
          }
        } else if (e.key === "0" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          fitView();
        }
      }}
    >
      <canvas ref={bgCanvasRef} className="canvas-bg-layer" />

      <div
        className="canvas-world"
        style={{
          transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.zoom})`,
        }}
      >
        {sortedNodes.map((node) => {
          const isSelected = node.id === selectedNodeId;
          const borderCol = resolveCanvasColor(node.color);
          const isGroup = node.type === "group";
          const isImg = node.type === "file" && isImageTarget(node.file);
          return (
            <div
              key={node.id}
              className={`canvas-node canvas-node-${node.type} ${isSelected ? "selected" : ""}`}
              style={{
                left: node.x,
                top: node.y,
                width: node.width,
                height: node.height,
                borderColor: borderCol || undefined,
                backgroundColor:
                  isGroup && borderCol ? `${borderCol}18` : undefined,
              }}
              onMouseDown={(e) => startDragNode(e, node)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (node.type === "text" || node.type === "group") {
                  setEditingNodeId(node.id);
                } else if (node.type === "file" && node.file.toLowerCase().endsWith(".md")) {
                  onOpenNote(node.file);
                }
              }}
            >
              {node.type === "group" && (
                <div className="canvas-group-header">
                  {editingNodeId === node.id ? (
                    <input
                      className="canvas-group-input"
                      value={node.label || ""}
                      autoFocus
                      onChange={(e) => {
                        const val = e.target.value;
                        commitDoc((prev) => ({
                          ...prev,
                          nodes: prev.nodes.map((n) =>
                            n.id === node.id && n.type === "group"
                              ? { ...n, label: val }
                              : n
                          ),
                        }));
                      }}
                      onBlur={() => setEditingNodeId(null)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === "Escape") setEditingNodeId(null);
                      }}
                    />
                  ) : (
                    <span>{node.label || t("canvas.groupDefault")}</span>
                  )}
                </div>
              )}

              {node.type === "text" && (
                <div className="canvas-text-body">
                  {editingNodeId === node.id ? (
                    <textarea
                      className="canvas-text-editor"
                      value={node.text}
                      autoFocus
                      placeholder={t("canvas.cardPlaceholder")}
                      onChange={(e) => {
                        const val = e.target.value;
                        commitDoc((prev) => ({
                          ...prev,
                          nodes: prev.nodes.map((n) =>
                            n.id === node.id && n.type === "text"
                              ? { ...n, text: val }
                              : n
                          ),
                        }));
                      }}
                      onBlur={() => setEditingNodeId(null)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setEditingNodeId(null);
                      }}
                    />
                  ) : (
                    <div className="canvas-text-preview">
                      {node.text || (
                        <span className="canvas-placeholder-hint">
                          {t("canvas.doubleClickEdit")}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {node.type === "file" && (
                <div className="canvas-file-body">
                  <div className="canvas-file-header">
                    {isImg ? <ImageIcon size={12} /> : <FileText size={12} />}
                    <span className="truncate">
                      {node.file.split("/").pop()?.replace(/\.md$/i, "")}
                    </span>
                    {!isImg && (
                      <button
                        type="button"
                        className="canvas-open-note-btn"
                        title={t("canvas.openNote")}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenNote(node.file);
                        }}
                      >
                        <ExternalLink size={11} />
                      </button>
                    )}
                  </div>
                  {isImg ? (
                    <img
                      className="canvas-file-image"
                      src={buildVaultAssetUrl(node.file)}
                      alt={node.file}
                      draggable={false}
                    />
                  ) : (
                    <div className="canvas-file-excerpt">
                      {notePreviews[node.file] || t("canvas.emptyNotePreview")}
                    </div>
                  )}
                </div>
              )}

              {/* Connection Ports */}
              {SIDES.map((side) => (
                <div
                  key={side}
                  className={`canvas-port canvas-port-${side}`}
                  onMouseDown={(e) => startConnectPort(e, node, side)}
                  title={t("canvas.dragToConnect")}
                />
              ))}

              {/* Resize Handle */}
              <div
                className="canvas-resize-handle"
                onMouseDown={(e) => startResizeNode(e, node)}
              />
            </div>
          );
        })}
      </div>

      {/* Floating Bottom Toolbar */}
      <div className="canvas-toolbar">
        <button type="button" className="canvas-tool-btn" onClick={addTextNode} title={t("canvas.addCard")}>
          <StickyNote size={14} />
          <span>{t("canvas.addCard")}</span>
        </button>
        <button
          type="button"
          className={`canvas-tool-btn ${pickerMode === "note" ? "active" : ""}`}
          onClick={() => {
            setPickerMode((m) => (m === "note" ? null : "note"));
            setPickerQuery("");
          }}
          title={t("canvas.addNote")}
        >
          <FileText size={14} />
          <span>{t("canvas.addNote")}</span>
        </button>
        <button
          type="button"
          className={`canvas-tool-btn ${pickerMode === "image" ? "active" : ""}`}
          onClick={() => {
            setPickerMode((m) => (m === "image" ? null : "image"));
            setPickerQuery("");
          }}
          title={t("canvas.addImage")}
        >
          <ImageIcon size={14} />
          <span>{t("canvas.addImage")}</span>
        </button>
        <button type="button" className="canvas-tool-btn" onClick={addGroupNode} title={t("canvas.addGroup")}>
          <SquareDashed size={14} />
          <span>{t("canvas.addGroup")}</span>
        </button>

        {(selectedNodeId || selectedEdgeId) && (
          <>
            <span className="canvas-tool-sep" />
            <div className="canvas-color-row">
              {COLOR_KEYS.map((ck) => (
                <button
                  key={ck}
                  type="button"
                  className="canvas-color-dot"
                  style={{ background: CANVAS_COLOR_MAP[ck] }}
                  onClick={() => setSelectedColor(ck)}
                  aria-label={`Color ${ck}`}
                />
              ))}
              <button
                type="button"
                className="canvas-color-dot canvas-color-clear"
                onClick={() => setSelectedColor(undefined)}
                title={t("canvas.clearColor")}
              />
            </div>
            <button
              type="button"
              className="canvas-tool-btn danger"
              onClick={deleteSelected}
              title={t("canvas.deleteSelected")}
            >
              <Trash2 size={14} />
            </button>
          </>
        )}

        <span className="canvas-tool-sep" />
        <button
          type="button"
          className="canvas-tool-btn icon-only"
          onClick={() => setCam((c) => ({ ...c, zoom: Math.max(0.2, c.zoom * 0.85) }))}
          title={t("graph.zoomOut")}
        >
          <Minus size={14} />
        </button>
        <span className="canvas-zoom-label">{Math.round(cam.zoom * 100)}%</span>
        <button
          type="button"
          className="canvas-tool-btn icon-only"
          onClick={() => setCam((c) => ({ ...c, zoom: Math.min(2.4, c.zoom * 1.18) }))}
          title={t("graph.zoomIn")}
        >
          <Plus size={14} />
        </button>
        <button
          type="button"
          className="canvas-tool-btn icon-only"
          onClick={fitView}
          title={t("graph.fitView")}
        >
          <LocateFixed size={14} />
        </button>
      </div>

      {/* Note / Image Picker Popover */}
      {pickerMode && (
        <div className="canvas-picker">
          <input
            className="canvas-picker-input"
            value={pickerQuery}
            autoFocus
            placeholder={
              pickerMode === "note"
                ? t("canvas.searchNotesPlaceholder")
                : t("canvas.searchImagesPlaceholder")
            }
            onChange={(e) => setPickerQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setPickerMode(null);
            }}
          />
          <div className="canvas-picker-list">
            {pickerItems.length === 0 ? (
              <div className="canvas-picker-empty">{t("canvas.pickerEmpty")}</div>
            ) : (
              pickerItems.map((item) => (
                <button
                  key={item.path}
                  type="button"
                  className="canvas-picker-item"
                  onClick={() => addFileNode(item.path)}
                >
                  <span className="truncate">{item.label}</span>
                  <span className="canvas-picker-sub truncate">{item.path}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
});
