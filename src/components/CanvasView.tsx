import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlignCenterVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  BoxSelect,
  ExternalLink,
  FileText,
  Grid3x3,
  Image as ImageIcon,
  LocateFixed,
  Minus,
  Plus,
  SquareDashed,
  StickyNote,
  Tag,
  Trash2,
} from "lucide-react";
import { t, useLanguage } from "../i18n";
import {
  alignCanvasNodes,
  CANVAS_COLOR_MAP,
  CANVAS_GRID_SIZE,
  type CanvasAlignMode,
  type CanvasColor,
  type CanvasDocument,
  type CanvasEdge,
  type CanvasNode,
  type CanvasSide,
  computeCanvasBounds,
  computeEdgeBezier,
  computeEdgeMidpoint,
  createCanvasId,
  getNodeAnchor,
  nodesInSelectionRect,
  parseCanvasJson,
  pickBestSides,
  pointToBezierDistance,
  resolveCanvasColor,
  serializeCanvasJson,
  snapToGrid,
} from "../lib/canvas";
import { buildVaultAssetUrl, isImageTarget } from "../lib/vaultAssets";
import { getNoteDisplayName } from "../lib/paths";
import { readNoteFile } from "../lib/vaultApi";
import type { NoteMeta } from "../types";

interface CanvasPalette {
  accent: string;
  muted: string;
  border: string;
  bgPanel: string;
  textPrimary: string;
}

function readCanvasPalette(): CanvasPalette {
  const styles = getComputedStyle(document.documentElement);
  return {
    accent: styles.getPropertyValue("--accent").trim() || "#7aa2f7",
    muted: styles.getPropertyValue("--text-muted").trim() || "#8b949e",
    border: styles.getPropertyValue("--border-strong").trim() || "#333a48",
    bgPanel: styles.getPropertyValue("--bg-panel").trim() || "#141720",
    textPrimary: styles.getPropertyValue("--text-primary").trim() || "#e6edf3",
  };
}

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
  const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(() => new Set());
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [editingEdge, setEditingEdge] = useState<{ id: string; x: number; y: number } | null>(null);
  const [edgeLabelDraft, setEdgeLabelDraft] = useState("");
  const [selectMode, setSelectMode] = useState(false);
  const [snapGrid, setSnapGrid] = useState(false);
  const [marquee, setMarquee] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
  } | null>(null);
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
  const docRef = useRef(doc);
  docRef.current = doc;
  const camRef = useRef(cam);
  camRef.current = cam;
  const selectedNodeIdsRef = useRef(selectedNodeIds);
  selectedNodeIdsRef.current = selectedNodeIds;
  const snapGridRef = useRef(snapGrid);
  snapGridRef.current = snapGrid;
  const edgeEditCancelledRef = useRef(false);
  const requestedPreviewsRef = useRef<Set<string>>(new Set());
  const activeDragCleanupRef = useRef<(() => void) | null>(null);
  const paletteRef = useRef<CanvasPalette | null>(null);
  const dotPatternCacheRef = useRef<{
    step: number;
    color: string;
    snap: boolean;
    pattern: CanvasPattern | null;
  } | null>(null);
  const drawRef = useRef<() => void>(() => {});

  const registerDragCleanup = useCallback((cleanup: () => void) => {
    activeDragCleanupRef.current?.();
    activeDragCleanupRef.current = cleanup;
  }, []);

  useEffect(() => {
    return () => {
      activeDragCleanupRef.current?.();
      activeDragCleanupRef.current = null;
    };
  }, []);

  // Reset preview cache on vault switch
  useEffect(() => {
    requestedPreviewsRef.current.clear();
    setNotePreviews({});
  }, [vaultPath]);

  // Sync external file switches
  useEffect(() => {
    if (content !== lastSerializedRef.current) {
      lastSerializedRef.current = content;
      setDoc(parseCanvasJson(content));
      setSelectedNodeIds(new Set());
      setSelectedEdgeId(null);
      setEditingNodeId(null);
      setEditingEdge(null);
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

  // Load previews for file nodes pointing to .md notes (deduplicated via ref)
  useEffect(() => {
    if (!vaultPath) return;
    const mdFiles: string[] = [];
    for (const n of doc.nodes) {
      if (
        n.type === "file" &&
        n.file &&
        n.file.toLowerCase().endsWith(".md") &&
        !requestedPreviewsRef.current.has(n.file)
      ) {
        requestedPreviewsRef.current.add(n.file);
        mdFiles.push(n.file);
      }
    }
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
  }, [doc.nodes, vaultPath]);

  const screenToWorld = useCallback((clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const c = camRef.current;
    return {
      x: (clientX - rect.left - c.x) / c.zoom,
      y: (clientY - rect.top - c.y) / c.zoom,
    };
  }, []);

  // Render background dot grid (tiled CanvasPattern) & edges on 2D canvas
  const drawCanvas = useCallback(() => {
    const canvas = bgCanvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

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

    if (!paletteRef.current) {
      paletteRef.current = readCanvasPalette();
    }
    const { accent, muted, border, bgPanel, textPrimary } = paletteRef.current;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Tiled dot grid pattern
    const step = CANVAS_GRID_SIZE * cam.zoom;
    if (step >= 10) {
      const roundedStep = Math.max(10, Math.round(step * 4) / 4);
      let cache = dotPatternCacheRef.current;
      if (!cache || cache.step !== roundedStep || cache.color !== border || cache.snap !== snapGrid) {
        const tileSize = Math.max(10, Math.round(roundedStep));
        const tile = document.createElement("canvas");
        tile.width = tileSize;
        tile.height = tileSize;
        const tctx = tile.getContext("2d");
        if (tctx) {
          tctx.fillStyle = border;
          tctx.globalAlpha = snapGrid ? 0.72 : 0.45;
          tctx.beginPath();
          tctx.arc(1.5, 1.5, snapGrid ? 1.35 : 1.15, 0, Math.PI * 2);
          tctx.fill();
        }
        cache = {
          step: roundedStep,
          color: border,
          snap: snapGrid,
          pattern: ctx.createPattern(tile, "repeat"),
        };
        dotPatternCacheRef.current = cache;
      }
      if (cache.pattern) {
        const tileSize = Math.max(10, Math.round(roundedStep));
        const offsetX = (((cam.x % tileSize) + tileSize) % tileSize) - 1.5;
        const offsetY = (((cam.y % tileSize) + tileSize) % tileSize) - 1.5;
        ctx.save();
        ctx.translate(offsetX, offsetY);
        ctx.fillStyle = cache.pattern;
        ctx.fillRect(-tileSize, -tileSize, w + tileSize * 2, h + tileSize * 2);
        ctx.restore();
      }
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
        const { x: midX, y: midY } = computeEdgeMidpoint(p0, cp1, cp2, p3);
        ctx.font = "12px system-ui, sans-serif";
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = bgPanel;
        ctx.fillRect(midX - tw / 2 - 6, midY - 10, tw + 12, 20);
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 1;
        ctx.strokeRect(midX - tw / 2 - 6, midY - 10, tw + 12, 20);
        ctx.fillStyle = textPrimary;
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
      const col = isSel ? accent : resolveCanvasColor(edge.color) || muted;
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
  }, [cam, doc, selectedEdgeId, connecting, snapGrid]);

  drawRef.current = drawCanvas;

  useEffect(() => {
    drawCanvas();
  }, [drawCanvas]);

  // Stable ResizeObserver & theme MutationObserver (created once on mount)
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    paletteRef.current = readCanvasPalette();
    const ro = new ResizeObserver(() => drawRef.current());
    ro.observe(stage);

    const mo = new MutationObserver(() => {
      paletteRef.current = readCanvasPalette();
      dotPatternCacheRef.current = null;
      drawRef.current();
    });
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "style"],
    });

    const onWheelNative = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const rect = stage.getBoundingClientRect();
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
    stage.addEventListener("wheel", onWheelNative, { passive: false });

    return () => {
      ro.disconnect();
      mo.disconnect();
      stage.removeEventListener("wheel", onWheelNative);
    };
  }, []);

  const zoomCentered = useCallback((factor: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    setCam((prev) => {
      const nextZoom = Math.max(0.2, Math.min(2.4, prev.zoom * factor));
      if (!rect) return { ...prev, zoom: nextZoom };
      const cx = rect.width / 2;
      const cy = rect.height / 2;
      const ratio = nextZoom / prev.zoom;
      return {
        zoom: nextZoom,
        x: cx - (cx - prev.x) * ratio,
        y: cy - (cy - prev.y) * ratio,
      };
    });
  }, []);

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

  const snapCoord = (v: number) =>
    snapGridRef.current ? snapToGrid(v, CANVAS_GRID_SIZE) : Math.round(v);

  const findEdgeAtWorld = useCallback(
    (worldX: number, worldY: number): { edge: CanvasEdge; mid: { x: number; y: number } } | null => {
      const currentDoc = docRef.current;
      const nodeMap = new Map(currentDoc.nodes.map((n) => [n.id, n]));
      const tolerance = 12 / camRef.current.zoom;
      for (const edge of currentDoc.edges) {
        const from = nodeMap.get(edge.fromNode);
        const to = nodeMap.get(edge.toNode);
        if (!from || !to) continue;
        const auto = pickBestSides(from, to);
        const fSide = edge.fromSide || auto.fromSide;
        const tSide = edge.toSide || auto.toSide;
        const p0 = getNodeAnchor(from, fSide);
        const p3 = getNodeAnchor(to, tSide);
        const { cp1, cp2 } = computeEdgeBezier(p0, fSide, p3, tSide);
        if (pointToBezierDistance(worldX, worldY, p0, cp1, cp2, p3) < tolerance) {
          return { edge, mid: computeEdgeMidpoint(p0, cp1, cp2, p3) };
        }
      }
      return null;
    },
    []
  );

  const openEdgeLabelEditor = useCallback((edgeId: string) => {
    const currentDoc = docRef.current;
    const edge = currentDoc.edges.find((e) => e.id === edgeId);
    if (!edge) return;
    const nodeMap = new Map(currentDoc.nodes.map((n) => [n.id, n]));
    const from = nodeMap.get(edge.fromNode);
    const to = nodeMap.get(edge.toNode);
    if (!from || !to) return;
    const auto = pickBestSides(from, to);
    const fSide = edge.fromSide || auto.fromSide;
    const tSide = edge.toSide || auto.toSide;
    const p0 = getNodeAnchor(from, fSide);
    const p3 = getNodeAnchor(to, tSide);
    const { cp1, cp2 } = computeEdgeBezier(p0, fSide, p3, tSide);
    const mid = computeEdgeMidpoint(p0, cp1, cp2, p3);
    const c = camRef.current;
    edgeEditCancelledRef.current = false;
    setSelectedNodeIds(new Set());
    setSelectedEdgeId(edge.id);
    setEditingNodeId(null);
    setEdgeLabelDraft(edge.label || "");
    setEditingEdge({
      id: edge.id,
      x: c.x + mid.x * c.zoom,
      y: c.y + mid.y * c.zoom,
    });
  }, []);

  const commitEdgeLabel = useCallback(() => {
    if (!editingEdge) return;
    if (edgeEditCancelledRef.current) {
      edgeEditCancelledRef.current = false;
      setEditingEdge(null);
      return;
    }
    const targetId = editingEdge.id;
    const nextLabel = edgeLabelDraft.trim() || undefined;
    commitDoc((prev) => ({
      ...prev,
      edges: prev.edges.map((e) =>
        e.id === targetId ? { ...e, label: nextLabel } : e
      ),
    }));
    setEditingEdge(null);
  }, [editingEdge, edgeLabelDraft, commitDoc]);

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
          x: snapCoord(worldCenter.x + (prev.nodes.length % 5) * 18),
          y: snapCoord(worldCenter.y + (prev.nodes.length % 5) * 18),
          width: 260,
          height: 150,
          text: "",
        },
      ],
    }));
    setSelectedNodeIds(new Set([id]));
    setSelectedEdgeId(null);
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
          x: snapCoord(worldCenter.x),
          y: snapCoord(worldCenter.y),
          width: 440,
          height: 300,
          label: t("canvas.groupDefault"),
        },
        ...prev.nodes,
      ],
    }));
    setSelectedNodeIds(new Set([id]));
    setSelectedEdgeId(null);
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
          x: snapCoord(worldCenter.x + (prev.nodes.length % 5) * 18),
          y: snapCoord(worldCenter.y + (prev.nodes.length % 5) * 18),
          width: 280,
          height: isImg ? 220 : 180,
          file: fileRelPath,
        },
      ],
    }));
    setSelectedNodeIds(new Set([id]));
    setSelectedEdgeId(null);
    setPickerMode(null);
    setPickerQuery("");
  };

  const deleteSelected = useCallback(() => {
    const ids = selectedNodeIdsRef.current;
    if (ids.size > 0) {
      commitDoc((prev) => ({
        nodes: prev.nodes.filter((n) => !ids.has(n.id)),
        edges: prev.edges.filter(
          (e) => !ids.has(e.fromNode) && !ids.has(e.toNode)
        ),
      }));
      setSelectedNodeIds(new Set());
      setEditingNodeId(null);
    } else if (selectedEdgeId) {
      commitDoc((prev) => ({
        ...prev,
        edges: prev.edges.filter((e) => e.id !== selectedEdgeId),
      }));
      setSelectedEdgeId(null);
      setEditingEdge(null);
    }
  }, [selectedEdgeId, commitDoc]);

  const setSelectedColor = (color: CanvasColor | undefined) => {
    const ids = selectedNodeIdsRef.current;
    if (ids.size > 0) {
      commitDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) =>
          ids.has(n.id) ? { ...n, color } : n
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

  const handleAlign = useCallback(
    (mode: CanvasAlignMode) => {
      const ids = selectedNodeIdsRef.current;
      if (ids.size < 2) return;
      commitDoc((prev) => ({
        ...prev,
        nodes: alignCanvasNodes(prev.nodes, ids, mode),
      }));
    },
    [commitDoc]
  );

  const handleStageMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if (
      (e.target as HTMLElement).closest(
        ".canvas-node, .canvas-toolbar, .canvas-picker, .canvas-edge-label-editor"
      )
    ) {
      return;
    }

    if (editingEdge) {
      commitEdgeLabel();
    }

    // Hit-test edges first
    const world = screenToWorld(e.clientX, e.clientY);
    const hit = findEdgeAtWorld(world.x, world.y);

    if (hit) {
      setSelectedNodeIds(new Set());
      setEditingNodeId(null);
      setSelectedEdgeId(hit.edge.id);
      setPickerMode(null);
      if (e.detail === 2) {
        openEdgeLabelEditor(hit.edge.id);
      }
      return;
    }

    setEditingNodeId(null);
    setSelectedEdgeId(null);
    setPickerMode(null);

    // Marquee selection when holding Shift or in Select Mode
    if (e.shiftKey || selectMode) {
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect) return;
      const startStageX = e.clientX - rect.left;
      const startStageY = e.clientY - rect.top;
      const additive = e.shiftKey;
      const priorIds = additive ? new Set(selectedNodeIdsRef.current) : new Set<string>();
      if (!additive) {
        setSelectedNodeIds(new Set());
      }
      setMarquee({ startX: startStageX, startY: startStageY, curX: startStageX, curY: startStageY });

      const onMove = (ev: MouseEvent) => {
        const curStageX = ev.clientX - rect.left;
        const curStageY = ev.clientY - rect.top;
        setMarquee({ startX: startStageX, startY: startStageY, curX: curStageX, curY: curStageY });
        const c = camRef.current;
        const worldRect = {
          x1: (startStageX - c.x) / c.zoom,
          y1: (startStageY - c.y) / c.zoom,
          x2: (curStageX - c.x) / c.zoom,
          y2: (curStageY - c.y) / c.zoom,
        };
        const hitIds = nodesInSelectionRect(docRef.current.nodes, worldRect);
        const next = new Set(priorIds);
        for (const id of hitIds) next.add(id);
        setSelectedNodeIds(next);
      };
      const cleanup = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", cleanup);
        setMarquee(null);
        if (activeDragCleanupRef.current === cleanup) activeDragCleanupRef.current = null;
      };
      registerDragCleanup(cleanup);
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", cleanup);
      return;
    }

    setSelectedNodeIds(new Set());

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
    const cleanup = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", cleanup);
      if (activeDragCleanupRef.current === cleanup) activeDragCleanupRef.current = null;
    };
    registerDragCleanup(cleanup);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", cleanup);
  };

  const handleStageDoubleClick = (e: React.MouseEvent) => {
    if (
      (e.target as HTMLElement).closest(
        ".canvas-node, .canvas-toolbar, .canvas-picker, .canvas-edge-label-editor"
      )
    ) {
      return;
    }
    const world = screenToWorld(e.clientX, e.clientY);
    const hit = findEdgeAtWorld(world.x, world.y);
    if (hit) {
      openEdgeLabelEditor(hit.edge.id);
    }
  };

  const startDragNode = (e: React.MouseEvent, node: CanvasNode) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("textarea, input, button, .canvas-port, .canvas-resize-handle")) {
      return;
    }
    e.stopPropagation();
    setSelectedEdgeId(null);
    setEditingEdge(null);

    if (e.shiftKey) {
      setSelectedNodeIds((prev) => {
        const next = new Set(prev);
        if (next.has(node.id)) next.delete(node.id);
        else next.add(node.id);
        return next;
      });
      return;
    }

    const dragIds = selectedNodeIdsRef.current.has(node.id)
      ? new Set(selectedNodeIdsRef.current)
      : new Set([node.id]);
    if (!selectedNodeIdsRef.current.has(node.id)) {
      setSelectedNodeIds(dragIds);
    }

    const initialPositions = new Map<string, { x: number; y: number }>();
    for (const n of docRef.current.nodes) {
      if (dragIds.has(n.id)) {
        initialPositions.set(n.id, { x: n.x, y: n.y });
      }
    }

    const startX = e.clientX;
    const startY = e.clientY;
    const origX = node.x;
    const origY = node.y;
    const zoom = cam.zoom;

    const computeDelta = (ev: MouseEvent) => {
      const rawDx = (ev.clientX - startX) / zoom;
      const rawDy = (ev.clientY - startY) / zoom;
      if (snapGridRef.current) {
        return {
          rawDx,
          rawDy,
          effDx: snapToGrid(origX + rawDx, CANVAS_GRID_SIZE) - origX,
          effDy: snapToGrid(origY + rawDy, CANVAS_GRID_SIZE) - origY,
        };
      }
      return {
        rawDx,
        rawDy,
        effDx: Math.round(rawDx),
        effDy: Math.round(rawDy),
      };
    };

    const onMove = (ev: MouseEvent) => {
      const { effDx, effDy } = computeDelta(ev);
      setDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) => {
          const orig = initialPositions.get(n.id);
          return orig ? { ...n, x: orig.x + effDx, y: orig.y + effDy } : n;
        }),
      }));
    };
    const cleanup = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (activeDragCleanupRef.current === cleanup) activeDragCleanupRef.current = null;
    };
    const onUp = (ev: MouseEvent) => {
      cleanup();
      const { rawDx, rawDy, effDx, effDy } = computeDelta(ev);
      if (Math.abs(rawDx) > 1 || Math.abs(rawDy) > 1) {
        commitDoc((prev) => ({
          ...prev,
          nodes: prev.nodes.map((n) => {
            const orig = initialPositions.get(n.id);
            return orig ? { ...n, x: orig.x + effDx, y: orig.y + effDy } : n;
          }),
        }));
      }
    };
    registerDragCleanup(cleanup);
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

    const computeSize = (ev: MouseEvent) => {
      const rawW = origW + (ev.clientX - startX) / zoom;
      const rawH = origH + (ev.clientY - startY) / zoom;
      const nw = Math.max(
        140,
        snapGridRef.current ? snapToGrid(rawW, CANVAS_GRID_SIZE) : Math.round(rawW)
      );
      const nh = Math.max(
        80,
        snapGridRef.current ? snapToGrid(rawH, CANVAS_GRID_SIZE) : Math.round(rawH)
      );
      return { nw, nh };
    };

    const onMove = (ev: MouseEvent) => {
      const { nw, nh } = computeSize(ev);
      setDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) => (n.id === node.id ? { ...n, width: nw, height: nh } : n)),
      }));
    };
    const cleanup = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (activeDragCleanupRef.current === cleanup) activeDragCleanupRef.current = null;
    };
    const onUp = (ev: MouseEvent) => {
      cleanup();
      const { nw, nh } = computeSize(ev);
      commitDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) => (n.id === node.id ? { ...n, width: nw, height: nh } : n)),
      }));
    };
    registerDragCleanup(cleanup);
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
    const cleanup = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (activeDragCleanupRef.current === cleanup) activeDragCleanupRef.current = null;
    };
    const onUp = (ev: MouseEvent) => {
      cleanup();
      const w = screenToWorld(ev.clientX, ev.clientY);
      setConnecting(null);

      // Find target node under pointer using latest docRef
      const latestNodes = docRef.current.nodes;
      const target = [...latestNodes]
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
    registerDragCleanup(cleanup);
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
      className={`canvas-stage ${selectMode ? "select-mode" : ""}`}
      tabIndex={0}
      onMouseDown={handleStageMouseDown}
      onDoubleClick={handleStageDoubleClick}
      onKeyDown={(e) => {
        if (editingNodeId || editingEdge) return;
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
          e.preventDefault();
          setSelectedNodeIds(new Set(docRef.current.nodes.map((n) => n.id)));
          setSelectedEdgeId(null);
        } else if (e.key === "Escape") {
          setSelectedNodeIds(new Set());
          setSelectedEdgeId(null);
          setPickerMode(null);
        } else if (e.key === "Delete" || e.key === "Backspace") {
          if (selectedNodeIds.size > 0 || selectedEdgeId) {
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
          const isSelected = selectedNodeIds.has(node.id);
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
                      {getNoteDisplayName(node.file)}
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

      {/* Marquee Selection Box */}
      {marquee && (
        <div
          className="canvas-marquee"
          style={{
            left: Math.min(marquee.startX, marquee.curX),
            top: Math.min(marquee.startY, marquee.curY),
            width: Math.abs(marquee.curX - marquee.startX),
            height: Math.abs(marquee.curY - marquee.startY),
          }}
        />
      )}

      {/* Floating Inline Edge Label Editor */}
      {editingEdge && (
        <input
          className="canvas-edge-label-editor"
          style={{ left: editingEdge.x, top: editingEdge.y }}
          value={edgeLabelDraft}
          autoFocus
          placeholder={t("canvas.edgeLabelPlaceholder")}
          onChange={(e) => setEdgeLabelDraft(e.target.value)}
          onBlur={commitEdgeLabel}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitEdgeLabel();
            } else if (e.key === "Escape") {
              e.preventDefault();
              edgeEditCancelledRef.current = true;
              setEditingEdge(null);
            }
          }}
        />
      )}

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

        <span className="canvas-tool-sep" />
        <button
          type="button"
          className={`canvas-tool-btn icon-only ${selectMode ? "active" : ""}`}
          onClick={() => setSelectMode((v) => !v)}
          title={t("canvas.selectMode")}
          aria-label={t("canvas.selectMode")}
        >
          <BoxSelect size={14} />
        </button>
        <button
          type="button"
          className={`canvas-tool-btn icon-only ${snapGrid ? "active" : ""}`}
          onClick={() => setSnapGrid((v) => !v)}
          title={t("canvas.snapToGrid")}
          aria-label={t("canvas.snapToGrid")}
        >
          <Grid3x3 size={14} />
        </button>

        {(selectedNodeIds.size > 0 || selectedEdgeId) && (
          <>
            <span className="canvas-tool-sep" />
            {selectedNodeIds.size > 1 && (
              <>
                <span className="canvas-selection-badge">
                  {t("canvas.selectedCount", { count: selectedNodeIds.size })}
                </span>
                <button
                  type="button"
                  className="canvas-tool-btn icon-only"
                  onClick={() => handleAlign("left")}
                  title={t("canvas.alignLeft")}
                  aria-label={t("canvas.alignLeft")}
                >
                  <AlignStartVertical size={14} />
                </button>
                <button
                  type="button"
                  className="canvas-tool-btn icon-only"
                  onClick={() => handleAlign("center-x")}
                  title={t("canvas.alignCenterX")}
                  aria-label={t("canvas.alignCenterX")}
                >
                  <AlignCenterVertical size={14} />
                </button>
                <button
                  type="button"
                  className="canvas-tool-btn icon-only"
                  onClick={() => handleAlign("top")}
                  title={t("canvas.alignTop")}
                  aria-label={t("canvas.alignTop")}
                >
                  <AlignStartHorizontal size={14} />
                </button>
                {selectedNodeIds.size >= 3 && (
                  <button
                    type="button"
                    className="canvas-tool-btn icon-only"
                    onClick={() => handleAlign("distribute-x")}
                    title={t("canvas.distributeX")}
                    aria-label={t("canvas.distributeX")}
                  >
                    <AlignHorizontalSpaceAround size={14} />
                  </button>
                )}
                <span className="canvas-tool-sep" />
              </>
            )}
            {selectedEdgeId && (
              <button
                type="button"
                className="canvas-tool-btn icon-only"
                onClick={() => openEdgeLabelEditor(selectedEdgeId)}
                title={t("canvas.editEdgeLabel")}
                aria-label={t("canvas.editEdgeLabel")}
              >
                <Tag size={14} />
              </button>
            )}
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
          onClick={() => zoomCentered(0.85)}
          title={t("graph.zoomOut")}
          aria-label={t("graph.zoomOut")}
        >
          <Minus size={14} />
        </button>
        <span className="canvas-zoom-label">{Math.round(cam.zoom * 100)}%</span>
        <button
          type="button"
          className="canvas-tool-btn icon-only"
          onClick={() => zoomCentered(1.18)}
          title={t("graph.zoomIn")}
          aria-label={t("graph.zoomIn")}
        >
          <Plus size={14} />
        </button>
        <button
          type="button"
          className="canvas-tool-btn icon-only"
          onClick={fitView}
          title={t("graph.fit")}
          aria-label={t("graph.fit")}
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
