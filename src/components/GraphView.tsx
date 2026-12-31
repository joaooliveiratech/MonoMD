import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Minus, Plus, LocateFixed, Search, X } from "lucide-react";
import { t, useLanguage } from "../i18n";
import { fnv1a32Number } from "../lib/ids";
import type { GraphEdge, GraphNode } from "../types";

interface SimNode extends GraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  distNorm: number;
  phase: number;
  orbitAmp: number;
  color: string;
}

const CLUSTER_COLORS_DARK = [
  "#7aa2f7",
  "#bb9af7",
  "#73daca",
  "#7dcfff",
  "#9ece6a",
  "#e0af68",
  "#f7768e",
  "#c0caf5",
];

const CLUSTER_COLORS_LIGHT = [
  "#2f6feb",
  "#7c3aed",
  "#0f766e",
  "#0284c7",
  "#1f7a3e",
  "#b45309",
  "#d9385a",
  "#475569",
];

function pickNodeColor(node: GraphNode, isDark: boolean): string {
  const key =
    node.tags[0] ||
    (node.id.includes("/") ? node.id.split("/")[0] : node.label);
  const palette = isDark ? CLUSTER_COLORS_DARK : CLUSTER_COLORS_LIGHT;
  return palette[fnv1a32Number(key.toLowerCase()) % palette.length];
}

interface GraphViewProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  activeNoteId: string | null;
  isModal?: boolean;
  onSelectNode: (node: GraphNode) => void;
  onExpandModal?: () => void;
  onClose?: () => void;
}

interface CachedPalette {
  accent: string;
  textCol: string;
  mutedCol: string;
  borderCol: string;
  bgApp: string;
  isDark: boolean;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);
}

function readPalette(): CachedPalette {
  const styles = getComputedStyle(document.documentElement);
  const theme = document.documentElement.getAttribute("data-theme") || "dark";
  return {
    accent: styles.getPropertyValue("--accent").trim() || "#7aa2f7",
    textCol: styles.getPropertyValue("--text-primary").trim() || "#e6edf3",
    mutedCol: styles.getPropertyValue("--text-muted").trim() || "#8b949e",
    borderCol: styles.getPropertyValue("--border-strong").trim() || "#333a48",
    bgApp: styles.getPropertyValue("--bg-app").trim() || "#0e1015",
    isDark: theme !== "light" && theme !== "sepia",
  };
}

export interface GraphFilterOptions {
  query: string;
  localOnly: boolean;
  localDepth: 1 | 2 | 3;
  activeNoteId: string | null;
  hideOrphans: boolean;
  folder: string;
}

export interface LabelBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const MAX_GRAPH_LABEL_CHARS = 22;

export function labelsOverlap(a: LabelBox, b: LabelBox): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

export function shortenGraphLabel(label: string): string {
  const chars = Array.from(label);
  if (chars.length <= MAX_GRAPH_LABEL_CHARS) return label;
  return `${chars.slice(0, MAX_GRAPH_LABEL_CHARS - 1).join("").trimEnd()}…`;
}

export function filterGraphData(
  nodes: GraphNode[],
  edges: GraphEdge[],
  opts: GraphFilterOptions
): { filteredNodes: GraphNode[]; filteredEdges: GraphEdge[] } {
  let subNodes = nodes;
  let subEdges = edges;

  if (opts.localOnly && opts.activeNoteId && nodes.some((n) => n.id === opts.activeNoteId)) {
    const adj = new Map<string, string[]>();
    for (const e of subEdges) {
      let a = adj.get(e.source);
      if (!a) {
        a = [];
        adj.set(e.source, a);
      }
      a.push(e.target);
      let b = adj.get(e.target);
      if (!b) {
        b = [];
        adj.set(e.target, b);
      }
      b.push(e.source);
    }
    const visited = new Set<string>([opts.activeNoteId]);
    let frontier: string[] = [opts.activeNoteId];
    for (let step = 0; step < opts.localDepth && frontier.length > 0; step++) {
      const nextFrontier: string[] = [];
      for (const id of frontier) {
        const neighbors = adj.get(id);
        if (!neighbors) continue;
        for (const nb of neighbors) {
          if (!visited.has(nb)) {
            visited.add(nb);
            nextFrontier.push(nb);
          }
        }
      }
      frontier = nextFrontier;
    }
    subNodes = subNodes.filter((n) => visited.has(n.id));
    subEdges = subEdges.filter((e) => visited.has(e.source) && visited.has(e.target));
  }

  if (opts.folder) {
    const prefix = `${opts.folder.toLowerCase()}/`;
    const inFolder = new Set(
      subNodes
        .filter((n) => n.id.toLowerCase().startsWith(prefix))
        .map((n) => n.id)
    );
    subNodes = subNodes.filter((n) => inFolder.has(n.id));
    subEdges = subEdges.filter((e) => inFolder.has(e.source) && inFolder.has(e.target));
  }

  const q = opts.query.trim().toLowerCase();
  if (q) {
    const cleanTag = q.startsWith("#") ? q.slice(1) : q;
    const matched = new Set(
      subNodes
        .filter(
          (n) =>
            n.label.toLowerCase().includes(q) ||
            n.tags.some((t) => t.toLowerCase().includes(cleanTag))
        )
        .map((n) => n.id)
    );
    subNodes = subNodes.filter((n) => matched.has(n.id));
    subEdges = subEdges.filter((e) => matched.has(e.source) && matched.has(e.target));
  }

  if (opts.hideOrphans) {
    const connected = new Set<string>();
    for (const e of subEdges) {
      connected.add(e.source);
      connected.add(e.target);
    }
    if (opts.localOnly && opts.activeNoteId) {
      connected.add(opts.activeNoteId);
    }
    subNodes = subNodes.filter((n) => connected.has(n.id));
  }

  return { filteredNodes: subNodes, filteredEdges: subEdges };
}

export const GraphView = memo(function GraphView({
  nodes,
  edges,
  activeNoteId,
  isModal = false,
  onSelectNode,
  onExpandModal,
  onClose,
}: GraphViewProps) {
  useLanguage();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [filter, setFilter] = useState("");
  const [localOnly, setLocalOnly] = useState(false);
  const [localDepth, setLocalDepth] = useState<1 | 2 | 3>(1);
  const [hideOrphans, setHideOrphans] = useState(false);
  const [folderFilter, setFolderFilter] = useState("");

  const setCanvasCursor = useCallback((cursor: "grab" | "pointer" | "grabbing") => {
    const el = canvasRef.current;
    if (el && el.style.cursor !== cursor) {
      el.style.cursor = cursor;
    }
  }, []);

  const hoveredIdRef = useRef<string | null>(null);
  const activeIdRef = useRef<string | null>(activeNoteId);
  const simNodesRef = useRef<SimNode[]>([]);
  const dragNodeRef = useRef<SimNode | null>(null);
  const sizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const paletteRef = useRef<CachedPalette | null>(null);
  const scheduleRenderRef = useRef<() => void>(() => {});
  const pointerDownRef = useRef<{ x: number; y: number; moved: boolean }>({
    x: 0,
    y: 0,
    moved: false,
  });
  const panRef = useRef({
    x: 0,
    y: 0,
    zoom: 1,
    targetX: 0,
    targetY: 0,
    targetZoom: 1,
    animatingCamera: false,
    dragging: false,
    lastX: 0,
    lastY: 0,
  });
  const canvasRectRef = useRef<{ left: number; top: number }>({ left: 0, top: 0 });
  const mouseWorldRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    activeIdRef.current = activeNoteId;
    scheduleRenderRef.current();
  }, [activeNoteId]);

  const folders = useMemo(() => {
    const set = new Set<string>();
    for (const n of nodes) {
      if (!n.exists) continue;
      const slash = n.id.lastIndexOf("/");
      if (slash > 0) set.add(n.id.slice(0, slash));
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [nodes]);

  const { filteredNodes, filteredEdges } = useMemo(
    () =>
      filterGraphData(nodes, edges, {
        query: filter,
        localOnly,
        localDepth,
        activeNoteId,
        hideOrphans,
        folder: folderFilter,
      }),
    [nodes, edges, filter, localOnly, localDepth, activeNoteId, hideOrphans, folderFilter]
  );

  const computeFitTransform = useCallback(
    (simNodes: SimNode[], width: number, height: number) => {
      if (simNodes.length === 0 || width <= 0 || height <= 0) {
        return { x: 0, y: 0, zoom: 1 };
      }
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const n of simNodes) {
        if (n.x < minX) minX = n.x;
        if (n.x > maxX) maxX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.y > maxY) maxY = n.y;
      }
      const pad = isModal ? 68 : 34;
      const usableHeight = isModal ? height : Math.max(height * 0.6, height - 44);
      const spanX = Math.max(90, maxX - minX);
      const spanY = Math.max(90, maxY - minY);
      const zoom = Math.max(
        0.24,
        Math.min(1.3, Math.min((width - pad * 2) / spanX, (usableHeight - pad * 2) / spanY))
      );
      const midX = (minX + maxX) / 2;
      const midY = (minY + maxY) / 2;
      return {
        zoom,
        x: width / 2 - midX * zoom,
        y: usableHeight / 2 - midY * zoom,
      };
    },
    [isModal]
  );

  const fitView = useCallback(
    (instant = false) => {
      const simNodes = simNodesRef.current;
      const { width, height } = sizeRef.current;
      if (simNodes.length === 0 || width <= 0 || height <= 0) return;
      const target = computeFitTransform(simNodes, width, height);
      if (instant) {
        panRef.current.x = target.x;
        panRef.current.y = target.y;
        panRef.current.zoom = target.zoom;
        panRef.current.animatingCamera = false;
      } else {
        panRef.current.targetX = target.x;
        panRef.current.targetY = target.y;
        panRef.current.targetZoom = target.zoom;
        panRef.current.animatingCamera = true;
      }
      scheduleRenderRef.current();
    },
    [computeFitTransform]
  );

  const zoomBy = useCallback((factor: number) => {
    const { width, height } = sizeRef.current;
    if (width <= 0 || height <= 0) return;
    const cx = width / 2;
    const cy = height / 2;
    const prevZoom = panRef.current.zoom;
    const nextZoom = Math.max(0.2, Math.min(3.5, prevZoom * factor));
    const ratio = nextZoom / prevZoom;
    panRef.current.animatingCamera = false;
    panRef.current.x = cx - (cx - panRef.current.x) * ratio;
    panRef.current.y = cy - (cy - panRef.current.y) * ratio;
    panRef.current.zoom = nextZoom;
    scheduleRenderRef.current();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animId = 0;
    let isDisposed = false;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      sizeRef.current = { width: rect.width, height: rect.height };
      canvasRectRef.current = { left: rect.left, top: rect.top };
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const initW = Math.max(240, sizeRef.current.width);
    const initH = Math.max(200, sizeRef.current.height);
    const cx = initW / 2;
    const cy = initH / 2;

    const existingPos = new Map(simNodesRef.current.map((n) => [n.id, n]));
    const count = Math.max(1, filteredNodes.length);
    const spread = Math.min(Math.max(100, Math.sqrt(count) * 44), 380);

    const paletteNow = readPalette();
    paletteRef.current = paletteNow;

    const simNodes: SimNode[] = filteredNodes.map((n, i) => {
      const prev = existingPos.get(n.id);
      const color = pickNodeColor(n, paletteNow.isDark);
      if (prev) {
        return {
          ...n,
          x: prev.x,
          y: prev.y,
          vx: 0,
          vy: 0,
          distNorm: prev.distNorm,
          phase: prev.phase,
          orbitAmp: prev.orbitAmp,
          color,
        };
      }
      const angle = i * 2.399963229728653;
      const radius = Math.sqrt((i + 1) / count) * spread;
      return {
        ...n,
        x: cx + Math.cos(angle) * radius,
        y: cy + Math.sin(angle) * radius,
        vx: 0,
        vy: 0,
        distNorm: 0,
        phase: (i * 1.6180339887) % (Math.PI * 2),
        orbitAmp: 0.9 + (i % 5) * 0.35,
        color,
      };
    });

    const byId = new Map(simNodes.map((n) => [n.id, n]));
    const adjacency = new Map<string, Set<string>>();
    for (const e of filteredEdges) {
      if (!adjacency.has(e.source)) adjacency.set(e.source, new Set());
      if (!adjacency.has(e.target)) adjacency.set(e.target, new Set());
      adjacency.get(e.source)!.add(e.target);
      adjacency.get(e.target)!.add(e.source);
    }

    const runPhysicsTick = (alpha: number) => {
      const nCount = simNodes.length;
      const repulseStrength = nCount > 80 ? 1050 : 1500;
      const targetDist = nCount > 60 ? 82 : 104;

      if (nCount <= 180) {
        for (let i = 0; i < nCount; i++) {
          const a = simNodes[i];
          a.vx += (cx - a.x) * 0.0032 * alpha;
          a.vy += (cy - a.y) * 0.0032 * alpha;

          for (let j = i + 1; j < nCount; j++) {
            const b = simNodes[j];
            const dx = b.x - a.x || 0.01;
            const dy = b.y - a.y || 0.01;
            const distSq = dx * dx + dy * dy + 36;
            const repulse = (repulseStrength / distSq) * alpha;
            const dist = Math.sqrt(distSq);
            const fx = (dx / dist) * repulse;
            const fy = (dy / dist) * repulse;
            a.vx -= fx;
            a.vy -= fy;
            b.vx += fx;
            b.vy += fy;
          }
        }
      } else {
        const cellSize = 180;
        const maxDistSq = cellSize * cellSize * 2.25;
        const grid = new Map<number, number[]>();
        const hashCell = (gx: number, gy: number) => ((gx + 32768) << 16) ^ (gy + 32768);

        for (let i = 0; i < nCount; i++) {
          const a = simNodes[i];
          a.vx += (cx - a.x) * 0.0032 * alpha;
          a.vy += (cy - a.y) * 0.0032 * alpha;
          const gx = Math.floor(a.x / cellSize);
          const gy = Math.floor(a.y / cellSize);
          const key = hashCell(gx, gy);
          let bucket = grid.get(key);
          if (!bucket) {
            bucket = [];
            grid.set(key, bucket);
          }
          bucket.push(i);
        }

        for (let i = 0; i < nCount; i++) {
          const a = simNodes[i];
          const gx = Math.floor(a.x / cellSize);
          const gy = Math.floor(a.y / cellSize);
          for (let ox = -1; ox <= 1; ox++) {
            for (let oy = -1; oy <= 1; oy++) {
              const bucket = grid.get(hashCell(gx + ox, gy + oy));
              if (!bucket) continue;
              for (let k = 0; k < bucket.length; k++) {
                const j = bucket[k];
                if (j <= i) continue;
                const b = simNodes[j];
                const dx = b.x - a.x || 0.01;
                const dy = b.y - a.y || 0.01;
                const distSq = dx * dx + dy * dy + 36;
                if (distSq > maxDistSq) continue;
                const repulse = (repulseStrength / distSq) * alpha;
                const dist = Math.sqrt(distSq);
                const fx = (dx / dist) * repulse;
                const fy = (dy / dist) * repulse;
                a.vx -= fx;
                a.vy -= fy;
                b.vx += fx;
                b.vy += fy;
              }
            }
          }
        }
      }

      for (const edge of filteredEdges) {
        const s = byId.get(edge.source);
        const t = byId.get(edge.target);
        if (!s || !t) continue;
        const dx = t.x - s.x;
        const dy = t.y - s.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const force = (dist - targetDist) * 0.016 * alpha;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        s.vx += fx;
        s.vy += fy;
        t.vx -= fx;
        t.vy -= fy;
      }

      for (const n of simNodes) {
        if (dragNodeRef.current === n) {
          n.vx = 0;
          n.vy = 0;
          continue;
        }
        n.vx *= 0.8;
        n.vy *= 0.8;
        n.x += n.vx;
        n.y += n.vy;
      }
    };

    const isFreshLayout = existingPos.size === 0;
    const totalSettleSteps = isFreshLayout ? (simNodes.length > 250 ? 48 : 70) : 6;
    const syncSettleSteps = isFreshLayout
      ? simNodes.length > 300
        ? 16
        : simNodes.length > 150
          ? 28
          : totalSettleSteps
      : totalSettleSteps;
    for (let stepIdx = 0; stepIdx < syncSettleSteps; stepIdx++) {
      const a = Math.max(0.08, 1 - stepIdx / totalSettleSteps);
      runPhysicsTick(a);
    }
    let asyncSettleIdx = syncSettleSteps;

    let avgX = 0;
    let avgY = 0;
    for (const n of simNodes) {
      avgX += n.x;
      avgY += n.y;
    }
    avgX /= Math.max(1, simNodes.length);
    avgY /= Math.max(1, simNodes.length);
    let maxDist = 1;
    for (const n of simNodes) {
      const d = Math.hypot(n.x - avgX, n.y - avgY);
      if (d > maxDist) maxDist = d;
    }
    for (const n of simNodes) {
      n.distNorm = Math.hypot(n.x - avgX, n.y - avgY) / maxDist;
    }

    simNodesRef.current = simNodes;

    if (isFreshLayout) {
      const initialFit = computeFitTransform(simNodes, initW, initH);
      panRef.current.x = initialFit.x;
      panRef.current.y = initialFit.y;
      panRef.current.zoom = initialFit.zoom;
      panRef.current.animatingCamera = false;
    }

    const mountTime = performance.now();
    const revealDuration = isFreshLayout ? 560 : 0;
    let focusBlend = 0;
    let lastFrameTime = mountTime;
    let cachedBgGrad: { w: number; h: number; grad: CanvasGradient } | null = null;

    const reducedMotionQuery =
      typeof window !== "undefined"
        ? window.matchMedia?.("(prefers-reduced-motion: reduce)")
        : undefined;
    let prefersReducedMotion = reducedMotionQuery?.matches ?? false;
    const onReducedMotionChange = (e: MediaQueryListEvent) => {
      prefersReducedMotion = e.matches;
      scheduleRender();
    };
    reducedMotionQuery?.addEventListener?.("change", onReducedMotionChange);

    const renderFrame = (now: number) => {
      animId = 0;
      if (isDisposed || document.hidden) return;

      const { width, height } = sizeRef.current;
      if (width <= 0 || height <= 0) return;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
      lastFrameTime = now;
      const smoothFactor = 1 - Math.exp(-14 * dt);

      const isSettling = asyncSettleIdx < totalSettleSteps;
      const isRevealing = revealDuration > 0 && now - mountTime < revealDuration + 320;
      const isAmbientActive = !prefersReducedMotion && mouseWorldRef.current !== null;
      let needsAnotherFrame = Boolean(
        isAmbientActive ||
          isSettling ||
          dragNodeRef.current ||
          panRef.current.animatingCamera ||
          isRevealing
      );

      if (isSettling) {
        const a = Math.max(0.08, 1 - asyncSettleIdx / totalSettleSteps);
        runPhysicsTick(a);
        asyncSettleIdx++;
      } else if (dragNodeRef.current) {
        runPhysicsTick(0.24);
      }

      if (panRef.current.animatingCamera) {
        panRef.current.x += (panRef.current.targetX - panRef.current.x) * smoothFactor;
        panRef.current.y += (panRef.current.targetY - panRef.current.y) * smoothFactor;
        panRef.current.zoom += (panRef.current.targetZoom - panRef.current.zoom) * smoothFactor;
        if (
          Math.abs(panRef.current.targetX - panRef.current.x) < 0.35 &&
          Math.abs(panRef.current.targetY - panRef.current.y) < 0.35 &&
          Math.abs(panRef.current.targetZoom - panRef.current.zoom) < 0.003
        ) {
          panRef.current.x = panRef.current.targetX;
          panRef.current.y = panRef.current.targetY;
          panRef.current.zoom = panRef.current.targetZoom;
          panRef.current.animatingCamera = false;
        }
      }

      const elapsed = now - mountTime;
      const globalReveal = revealDuration > 0 ? easeOutCubic(elapsed / revealDuration) : 1;

      const { accent, textCol, mutedCol, borderCol, bgApp, isDark } =
        paletteRef.current ?? (paletteRef.current = readPalette());
      const hoveredId = hoveredIdRef.current;
      const activeId = activeIdRef.current;
      const focusId = hoveredId || null;
      const focusNeighbors = focusId ? adjacency.get(focusId) : null;

      const targetBlend = focusId ? 1 : 0;
      focusBlend += (targetBlend - focusBlend) * smoothFactor;
      if (Math.abs(targetBlend - focusBlend) < 0.005) {
        focusBlend = targetBlend;
      } else {
        needsAnotherFrame = true;
      }

      ctx.clearRect(0, 0, width, height);

      if (isDark) {
        if (!cachedBgGrad || cachedBgGrad.w !== width || cachedBgGrad.h !== height) {
          const grad = ctx.createRadialGradient(
            width * 0.5,
            height * 0.48,
            10,
            width * 0.5,
            height * 0.5,
            Math.max(width, height) * 0.76
          );
          grad.addColorStop(0, "rgba(122, 162, 247, 0.045)");
          grad.addColorStop(0.5, "rgba(187, 154, 247, 0.022)");
          grad.addColorStop(1, "rgba(0, 0, 0, 0)");
          cachedBgGrad = { w: width, h: height, grad };
        }
        ctx.fillStyle = cachedBgGrad.grad;
        ctx.fillRect(0, 0, width, height);
      }

      ctx.save();
      ctx.translate(panRef.current.x, panRef.current.y);
      ctx.scale(panRef.current.zoom, panRef.current.zoom);

      const zoom = panRef.current.zoom;
      const invSqrtZoom = 1 / Math.sqrt(zoom);
      const bloomScale = 0.88 + 0.12 * globalReveal;
      const timeSec = now * 0.001;
      const ambientScale = isAmbientActive ? 1 : 0;
      const mouseW = mouseWorldRef.current;
      const magnetRadius = 110 / zoom;
      const magnetRadiusSq = magnetRadius * magnetRadius;

      const renderedPos = new Map<string, [number, number]>();
      for (const n of simNodes) {
        let x = avgX + (n.x - avgX) * bloomScale;
        let y = avgY + (n.y - avgY) * bloomScale;
        if (ambientScale > 0 && dragNodeRef.current !== n) {
          x += Math.sin(timeSec * 0.85 + n.phase) * n.orbitAmp * 1.65;
          y += Math.cos(timeSec * 0.68 + n.phase * 1.27) * n.orbitAmp * 1.65;
        }
        if (mouseW && dragNodeRef.current !== n) {
          const dx = mouseW.x - x;
          const dy = mouseW.y - y;
          const dSq = dx * dx + dy * dy;
          if (dSq > 1 && dSq < magnetRadiusSq) {
            const d = Math.sqrt(dSq);
            const pull = (1 - d / magnetRadius) * 6.5 * invSqrtZoom;
            x += (dx / d) * pull;
            y += (dy / d) * pull;
          }
        }
        renderedPos.set(n.id, [x, y]);
      }

      const cullPad = 48 / zoom;
      const viewMinX = -panRef.current.x / zoom - cullPad;
      const viewMaxX = (width - panRef.current.x) / zoom + cullPad;
      const viewMinY = -panRef.current.y / zoom - cullPad;
      const viewMaxY = (height - panRef.current.y) / zoom + cullPad;

      const edgeReveal =
        revealDuration > 0 ? easeOutCubic((elapsed - 80) / Math.max(1, revealDuration - 80)) : 1;

      const pulseEdges: [number, number, number, number][] = [];

      if (edgeReveal > 0.01) {
        const normalCoords: number[] = [];
        const activeCoords: number[] = [];
        const focusCoords: number[] = [];

        for (const edge of filteredEdges) {
          const sp = renderedPos.get(edge.source);
          const tp = renderedPos.get(edge.target);
          if (!sp || !tp) continue;
          const [sx, sy] = sp;
          const [tx, ty] = tp;

          if (
            (sx < viewMinX && tx < viewMinX) ||
            (sx > viewMaxX && tx > viewMaxX) ||
            (sy < viewMinY && ty < viewMinY) ||
            (sy > viewMaxY && ty > viewMaxY)
          ) {
            continue;
          }

          const isFocusEdge =
            focusId !== null && (edge.source === focusId || edge.target === focusId);
          const isActiveEdge =
            activeId !== null && (edge.source === activeId || edge.target === activeId);

          if (isFocusEdge) {
            focusCoords.push(sx, sy, tx, ty);
            if (pulseEdges.length < 36) pulseEdges.push([sx, sy, tx, ty]);
          } else if (isActiveEdge) {
            activeCoords.push(sx, sy, tx, ty);
            if (pulseEdges.length < 24) pulseEdges.push([sx, sy, tx, ty]);
          } else {
            normalCoords.push(sx, sy, tx, ty);
          }
        }

        const strokeBatch = (
          coords: number[],
          color: string,
          lineWidth: number,
          alpha: number
        ) => {
          if (coords.length === 0) return;
          ctx.beginPath();
          for (let i = 0; i < coords.length; i += 4) {
            ctx.moveTo(coords[i], coords[i + 1]);
            ctx.lineTo(coords[i + 2], coords[i + 3]);
          }
          ctx.strokeStyle = color;
          ctx.lineWidth = lineWidth;
          ctx.globalAlpha = alpha;
          ctx.stroke();
        };

        strokeBatch(
          normalCoords,
          borderCol,
          0.75 * invSqrtZoom,
          (0.32 + (0.08 - 0.32) * focusBlend) * edgeReveal
        );
        strokeBatch(
          activeCoords,
          accent,
          1.3 * invSqrtZoom,
          (0.65 + (0.08 - 0.65) * focusBlend) * edgeReveal
        );
        strokeBatch(
          focusCoords,
          accent,
          1.8 * invSqrtZoom,
          (0.65 + (0.88 - 0.65) * focusBlend) * edgeReveal
        );

        if (!prefersReducedMotion && pulseEdges.length > 0) {
          ctx.fillStyle = accent;
          ctx.globalAlpha = 0.85 * edgeReveal;
          ctx.beginPath();
          const pulseR = 1.9 * invSqrtZoom;
          for (let i = 0; i < pulseEdges.length; i++) {
            const [sx, sy, tx, ty] = pulseEdges[i];
            const progress = (timeSec * 0.42 + i * 0.17) % 1;
            const px = sx + (tx - sx) * progress;
            const py = sy + (ty - sy) * progress;
            ctx.moveTo(px + pulseR, py);
            ctx.arc(px, py, pulseR, 0, Math.PI * 2);
          }
          ctx.fill();
        }
      }

      const labelQueue: {
        n: SimNode;
        nx: number;
        ny: number;
        radius: number;
        isActive: boolean;
        isHovered: boolean;
      }[] = [];

      for (const n of simNodes) {
        const nodeReveal =
          revealDuration > 0 ? easeOutCubic((elapsed - n.distNorm * 180) / 380) : 1;
        if (nodeReveal <= 0.01) continue;

        const pos = renderedPos.get(n.id);
        if (!pos) continue;
        const [nx, ny] = pos;
        if (nx < viewMinX || nx > viewMaxX || ny < viewMinY || ny > viewMaxY) {
          continue;
        }
        const isActive = n.id === activeId;
        const isHovered = n.id === hoveredId;
        const isNeighbor = focusNeighbors?.has(n.id) ?? false;
        const dimmed = focusId !== null && !isHovered && !isNeighbor;
        const baseRadius = Math.min(9.0, 3.0 + Math.sqrt(n.link_count) * 1.38);
        const hoverScale = isHovered ? 1.24 : isActive ? 1.15 : 1;
        const radius = baseRadius * hoverScale * (0.45 + 0.55 * nodeReveal);

        if (!dimmed && (isActive || isHovered)) {
          const haloR = (radius + 11) * invSqrtZoom;
          const halo = ctx.createRadialGradient(nx, ny, radius * 0.2, nx, ny, haloR);
          halo.addColorStop(0, accent);
          halo.addColorStop(1, "rgba(0,0,0,0)");
          ctx.globalAlpha = 0.42 * nodeReveal;
          ctx.beginPath();
          ctx.arc(nx, ny, haloR, 0, Math.PI * 2);
          ctx.fillStyle = halo;
          ctx.fill();
        } else if (!dimmed && n.link_count >= 4) {
          const haloR = (radius + 4.5) * invSqrtZoom;
          ctx.globalAlpha = 0.14 * nodeReveal;
          ctx.beginPath();
          ctx.arc(nx, ny, haloR, 0, Math.PI * 2);
          ctx.fillStyle = n.color;
          ctx.fill();
        }

        if (isActive || isHovered) {
          const ringOffset = 3.0 * invSqrtZoom;
          ctx.beginPath();
          ctx.arc(nx, ny, radius + ringOffset, 0, Math.PI * 2);
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.4 * invSqrtZoom;
          ctx.globalAlpha = 0.88 * nodeReveal;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(nx, ny, radius, 0, Math.PI * 2);
        ctx.fillStyle = isActive || isHovered ? accent : n.exists ? n.color : mutedCol;
        const baseNodeAlpha = n.exists ? 0.92 : 0.4;
        const targetNodeAlpha = dimmed ? 0.14 : baseNodeAlpha;
        ctx.globalAlpha =
          (baseNodeAlpha + (targetNodeAlpha - baseNodeAlpha) * focusBlend) * nodeReveal;
        ctx.fill();

        const showLabel =
          isActive ||
          isHovered ||
          isNeighbor ||
          (isModal && zoom >= 0.82) ||
          (!isModal && (zoom >= 1.25 || simNodes.length <= 24));

        if (showLabel && !dimmed && nodeReveal > 0.6) {
          labelQueue.push({ n, nx, ny, radius, isActive, isHovered });
        }
      }

      labelQueue.sort(
        (a, b) =>
          Number(b.isHovered) - Number(a.isHovered) ||
          Number(b.isActive) - Number(a.isActive) ||
          b.n.link_count - a.n.link_count
      );
      const placedLabels: LabelBox[] = [];
      for (const item of labelQueue) {
        const { n, nx, ny, radius, isActive, isHovered } = item;
        const label = isHovered ? n.label : shortenGraphLabel(n.label);
        const fontSize = Math.max(9.5, Math.min(12.5, 10.5 * invSqrtZoom));
        ctx.font = `${isActive || isHovered ? "600" : "400"} ${fontSize}px -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.textAlign = "center";
        const ty = ny + radius + fontSize + 4.5 * invSqrtZoom;
        const labelWidth = ctx.measureText(label).width;
        const box = {
          left: nx - labelWidth / 2,
          right: nx + labelWidth / 2,
          top: ty - fontSize,
          bottom: ty + 2,
        };
        if (!isActive && !isHovered && placedLabels.some((p) => labelsOverlap(p, box))) {
          continue;
        }
        placedLabels.push(box);

        if (isActive || isHovered) {
          const padX = 6.5 * invSqrtZoom;
          const padY = 3 * invSqrtZoom;
          const bx = nx - labelWidth / 2 - padX;
          const by = ty - fontSize + 1 - padY;
          const bw = labelWidth + padX * 2;
          const bh = fontSize + padY * 2;
          ctx.fillStyle = bgApp;
          ctx.globalAlpha = 0.92;
          ctx.beginPath();
          ctx.roundRect(bx, by, bw, bh, 5 * invSqrtZoom);
          ctx.fill();
          ctx.strokeStyle = accent;
          ctx.lineWidth = 0.9 * invSqrtZoom;
          ctx.globalAlpha = 0.45;
          ctx.stroke();
        }

        ctx.fillStyle = isActive || isHovered ? textCol : mutedCol;
        ctx.globalAlpha = isActive || isHovered ? 1 : 0.82;
        ctx.fillText(label, nx, ty);
      }

      ctx.restore();

      if (needsAnotherFrame) {
        animId = requestAnimationFrame(renderFrame);
      }
    };

    const scheduleRender = () => {
      if (isDisposed || animId !== 0) return;
      lastFrameTime = performance.now();
      animId = requestAnimationFrame(renderFrame);
    };
    scheduleRenderRef.current = scheduleRender;

    const ro = new ResizeObserver(() => {
      resize();
      scheduleRender();
    });
    ro.observe(canvas);

    const mo = new MutationObserver(() => {
      const nextPalette = readPalette();
      paletteRef.current = nextPalette;
      cachedBgGrad = null;
      for (const n of simNodes) {
        n.color = pickNodeColor(n, nextPalette.isDark);
      }
      scheduleRender();
    });
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "style"],
    });

    const onVisChange = () => {
      if (!document.hidden) scheduleRender();
    };
    document.addEventListener("visibilitychange", onVisChange);

    scheduleRender();

    const onWindowBlur = () => {
      if (mouseWorldRef.current !== null || hoveredIdRef.current !== null) {
        mouseWorldRef.current = null;
        hoveredIdRef.current = null;
        dragNodeRef.current = null;
        panRef.current.dragging = false;
        scheduleRender();
      }
    };
    window.addEventListener("blur", onWindowBlur);

    return () => {
      isDisposed = true;
      if (animId) cancelAnimationFrame(animId);
      if (mouseIdleTimerRef.current !== null) {
        window.clearTimeout(mouseIdleTimerRef.current);
        mouseIdleTimerRef.current = null;
      }
      ro.disconnect();
      mo.disconnect();
      reducedMotionQuery?.removeEventListener?.("change", onReducedMotionChange);
      document.removeEventListener("visibilitychange", onVisChange);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [filteredNodes, filteredEdges, isModal, computeFitTransform]);

  const mouseIdleTimerRef = useRef<number | null>(null);

  const screenToWorld = (clientX: number, clientY: number) => {
    const rect = canvasRectRef.current;
    return {
      x: (clientX - rect.left - panRef.current.x) / panRef.current.zoom,
      y: (clientY - rect.top - panRef.current.y) / panRef.current.zoom,
    };
  };

  const findNodeAt = (wx: number, wy: number): SimNode | null => {
    const hitRadius = Math.max(12, 14 / panRef.current.zoom);
    const hitSq = hitRadius * hitRadius;
    for (let i = simNodesRef.current.length - 1; i >= 0; i--) {
      const n = simNodesRef.current[i];
      const dx = n.x - wx;
      const dy = n.y - wy;
      if (dx * dx + dy * dy <= hitSq) return n;
    }
    return null;
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { x, y } = screenToWorld(e.clientX, e.clientY);
    mouseWorldRef.current = { x, y };
    if (mouseIdleTimerRef.current !== null) {
      window.clearTimeout(mouseIdleTimerRef.current);
    }
    mouseIdleTimerRef.current = window.setTimeout(() => {
      mouseIdleTimerRef.current = null;
      if (!dragNodeRef.current && !panRef.current.dragging && mouseWorldRef.current !== null) {
        mouseWorldRef.current = null;
        scheduleRenderRef.current();
      }
    }, 1200);
    if (dragNodeRef.current) {
      const distMoved = Math.hypot(
        e.clientX - pointerDownRef.current.x,
        e.clientY - pointerDownRef.current.y
      );
      if (distMoved > 4) pointerDownRef.current.moved = true;
      dragNodeRef.current.x = x;
      dragNodeRef.current.y = y;
      scheduleRenderRef.current();
      return;
    }
    if (panRef.current.dragging) {
      panRef.current.animatingCamera = false;
      panRef.current.x += e.clientX - panRef.current.lastX;
      panRef.current.y += e.clientY - panRef.current.lastY;
      panRef.current.lastX = e.clientX;
      panRef.current.lastY = e.clientY;
      scheduleRenderRef.current();
      return;
    }
    const hit = findNodeAt(x, y);
    const nextHover = hit ? hit.id : null;
    if (hoveredIdRef.current !== nextHover) {
      hoveredIdRef.current = nextHover;
      setCanvasCursor(nextHover ? "pointer" : "grab");
      scheduleRenderRef.current();
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (canvas) {
      const r = canvas.getBoundingClientRect();
      canvasRectRef.current = { left: r.left, top: r.top };
    }
    const { x, y } = screenToWorld(e.clientX, e.clientY);
    pointerDownRef.current = { x: e.clientX, y: e.clientY, moved: false };
    const hit = findNodeAt(x, y);
    if (hit) {
      dragNodeRef.current = hit;
      setCanvasCursor("grabbing");
      scheduleRenderRef.current();
    } else {
      panRef.current.dragging = true;
      panRef.current.lastX = e.clientX;
      panRef.current.lastY = e.clientY;
      setCanvasCursor("grabbing");
    }
  };

  const handleMouseUp = () => {
    if (dragNodeRef.current) {
      const node = dragNodeRef.current;
      dragNodeRef.current = null;
      if (!pointerDownRef.current.moved) {
        onSelectNode(node);
      }
      scheduleRenderRef.current();
    }
    panRef.current.dragging = false;
    setCanvasCursor(hoveredIdRef.current ? "pointer" : "grab");
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.1 : 0.91;
    const prevZoom = panRef.current.zoom;
    const nextZoom = Math.max(0.2, Math.min(3.5, prevZoom * factor));
    const ratio = nextZoom / prevZoom;
    panRef.current.animatingCamera = false;
    panRef.current.x = mx - (mx - panRef.current.x) * ratio;
    panRef.current.y = my - (my - panRef.current.y) * ratio;
    panRef.current.zoom = nextZoom;
    scheduleRenderRef.current();
  };

  const handleGraphKeyDown = (e: React.KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (e.key === "Escape" && isModal) {
      e.preventDefault();
      e.stopPropagation();
      onClose?.();
      return;
    }
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      zoomBy(1.22);
    } else if (e.key === "-") {
      e.preventDefault();
      zoomBy(0.82);
    } else if (e.key === "0") {
      e.preventDefault();
      fitView(false);
    }
  };

  const content = (
    <div
      className={`graph-container ${isModal ? "graph-modal-box" : "graph-embedded"}`}
      tabIndex={isModal ? -1 : undefined}
      onKeyDown={handleGraphKeyDown}
    >
      {isModal && (
        <div className="graph-toolbar">
          <div className="graph-search">
            <Search size={14} />
            <input
              autoFocus
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  onClose?.();
                }
                if (e.key === "Enter" && filteredNodes.length > 0) {
                  onSelectNode(filteredNodes[0]);
                }
              }}
              placeholder={t("graph.filterPlaceholder")}
            />
          </div>
          <div className="graph-filter-group">
            {activeNoteId && (
              <>
                <button
                  type="button"
                  className={`graph-pill-btn ${localOnly ? "active" : ""}`}
                  onClick={() => setLocalOnly((v) => !v)}
                  title={t("graph.localTitle")}
                >
                  {localOnly ? t("graph.local") : t("graph.global")}
                </button>
                {localOnly && (
                  <div className="graph-depth-pills">
                    {([1, 2, 3] as const).map((d) => (
                      <button
                        key={d}
                        type="button"
                        className={`graph-pill-btn ${localDepth === d ? "active" : ""}`}
                        onClick={() => setLocalDepth(d)}
                        title={t("graph.depth", { n: d })}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
            <button
              type="button"
              className={`graph-pill-btn ${hideOrphans ? "active" : ""}`}
              onClick={() => setHideOrphans((v) => !v)}
            >
              {t("graph.hideOrphans")}
            </button>
            {folders.length > 0 && (
              <select
                className="graph-folder-select"
                value={folderFilter}
                onChange={(e) => setFolderFilter(e.target.value)}
                aria-label={t("graph.allFolders")}
              >
                <option value="">{t("graph.allFolders")}</option>
                {folders.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            )}
          </div>
          <span className="graph-stats">
            {t("graph.statsConnections", { nodes: filteredNodes.length, edges: filteredEdges.length })}
          </span>
          <button className="icon-btn" onClick={() => fitView(false)} title={t("graph.fit")} data-shortcut="0">
            <LocateFixed size={14} />
          </button>
          <button className="icon-btn" onClick={onClose} title={t("graph.close")} data-shortcut="Esc">
            <X size={15} />
          </button>
        </div>
      )}
      <div className="graph-canvas-wrap">
        <canvas
          ref={canvasRef}
          className="graph-canvas"
          style={{ cursor: "grab" }}
          onMouseEnter={() => {
            const canvas = canvasRef.current;
            if (canvas) {
              const r = canvas.getBoundingClientRect();
              canvasRectRef.current = { left: r.left, top: r.top };
            }
          }}
          onMouseMove={handleMouseMove}
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
          onMouseLeave={() => {
            if (mouseIdleTimerRef.current !== null) {
              window.clearTimeout(mouseIdleTimerRef.current);
              mouseIdleTimerRef.current = null;
            }
            const hadState =
              mouseWorldRef.current !== null ||
              hoveredIdRef.current !== null ||
              dragNodeRef.current !== null ||
              panRef.current.dragging;
            mouseWorldRef.current = null;
            dragNodeRef.current = null;
            panRef.current.dragging = false;
            hoveredIdRef.current = null;
            if (hadState) {
              scheduleRenderRef.current();
            }
            setCanvasCursor("grab");
          }}
          onWheel={handleWheel}
        />
        <div className="graph-mini-controls">
          <button
            type="button"
            className="graph-ctrl-btn"
            onClick={() => zoomBy(1.22)}
            title={t("graph.zoomIn")}
            data-shortcut="+"
          >
            <Plus size={12} />
          </button>
          <button
            type="button"
            className="graph-ctrl-btn"
            onClick={() => zoomBy(0.82)}
            title={t("graph.zoomOut")}
            data-shortcut="-"
          >
            <Minus size={12} />
          </button>
          <button
            type="button"
            className="graph-ctrl-btn"
            onClick={() => fitView(false)}
            title={t("graph.center")}
            data-shortcut="0"
          >
            <LocateFixed size={12} />
          </button>
          {!isModal && onExpandModal && (
            <button
              type="button"
              className="graph-ctrl-btn"
              onClick={onExpandModal}
              title={t("graph.fullscreen")}
            >
              <Maximize2 size={11} />
            </button>
          )}
        </div>
        {!isModal && (
          <div className="graph-mini-badge">
            {activeNoteId && (
              <button
                type="button"
                className={`graph-mini-local-btn ${localOnly ? "active" : ""}`}
                onClick={() => setLocalOnly((v) => !v)}
                title={t("graph.localTitle")}
              >
                {localOnly ? `${t("graph.local")} ${localDepth}` : t("graph.global")}
              </button>
            )}
            {activeNoteId && localOnly && (
              <button
                type="button"
                className="graph-mini-local-btn"
                onClick={() => setLocalDepth((d) => (d === 3 ? 1 : ((d + 1) as 1 | 2 | 3)))}
                title={t("graph.depth", { n: localDepth })}
              >
                +1
              </button>
            )}
            <span>
              {t("graph.statsLinks", { nodes: filteredNodes.length, edges: filteredEdges.length })}
            </span>
          </div>
        )}
      </div>
    </div>
  );

  if (isModal) {
    return (
      <div className="modal-backdrop" onMouseDown={onClose}>
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="graph-modal-wrap"
          role="dialog"
          aria-modal="true"
          aria-label={t("graph.global")}
        >
          {content}
        </div>
      </div>
    );
  }

  return content;
});
