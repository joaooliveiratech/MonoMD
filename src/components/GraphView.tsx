import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Minus, Plus, LocateFixed, Search, X } from "lucide-react";
import { t, useLanguage } from "../i18n";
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

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function pickNodeColor(node: GraphNode, isDark: boolean): string {
  const key =
    node.tags[0] ||
    (node.id.includes("/") ? node.id.split("/")[0] : node.label);
  const palette = isDark ? CLUSTER_COLORS_DARK : CLUSTER_COLORS_LIGHT;
  return palette[hashString(key.toLowerCase()) % palette.length];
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
  const [cursorStyle, setCursorStyle] = useState<"grab" | "pointer" | "grabbing">("grab");

  const hoveredIdRef = useRef<string | null>(null);
  const activeIdRef = useRef<string | null>(activeNoteId);
  const simNodesRef = useRef<SimNode[]>([]);
  const dragNodeRef = useRef<SimNode | null>(null);
  const sizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const paletteRef = useRef<CachedPalette>(readPalette());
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

  useEffect(() => {
    activeIdRef.current = activeNoteId;
    scheduleRenderRef.current();
  }, [activeNoteId]);

  const { filteredNodes, filteredEdges } = useMemo(() => {
    let subNodes = nodes;
    let subEdges = edges;

    const q = filter.trim().toLowerCase();
    if (q) {
      const matched = new Set(
        subNodes
          .filter(
            (n) =>
              n.label.toLowerCase().includes(q) ||
              n.tags.some((t) => t.toLowerCase().includes(q))
          )
          .map((n) => n.id)
      );
      subNodes = subNodes.filter((n) => matched.has(n.id));
      subEdges = subEdges.filter((e) => matched.has(e.source) && matched.has(e.target));
    }

    return { filteredNodes: subNodes, filteredEdges: subEdges };
  }, [nodes, edges, filter]);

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
      const spanX = Math.max(90, maxX - minX);
      const spanY = Math.max(90, maxY - minY);
      const zoom = Math.max(
        0.24,
        Math.min(1.3, Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY))
      );
      const midX = (minX + maxX) / 2;
      const midY = (minY + maxY) / 2;
      return {
        zoom,
        x: width / 2 - midX * zoom,
        y: height / 2 - midY * zoom,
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
      const repulseStrength = simNodes.length > 80 ? 1050 : 1500;
      const targetDist = simNodes.length > 60 ? 82 : 104;

      for (let i = 0; i < simNodes.length; i++) {
        const a = simNodes[i];
        a.vx += (cx - a.x) * 0.0032 * alpha;
        a.vy += (cy - a.y) * 0.0032 * alpha;

        for (let j = i + 1; j < simNodes.length; j++) {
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
    const preSettleSteps = isFreshLayout ? (simNodes.length > 250 ? 50 : 75) : 6;
    for (let stepIdx = 0; stepIdx < preSettleSteps; stepIdx++) {
      const a = Math.max(0.08, 1 - stepIdx / preSettleSteps);
      runPhysicsTick(a);
    }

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

    const initialFit = computeFitTransform(simNodes, initW, initH);
    panRef.current.x = initialFit.x;
    panRef.current.y = initialFit.y;
    panRef.current.zoom = initialFit.zoom;
    panRef.current.animatingCamera = false;

    const mountTime = performance.now();
    const revealDuration = isFreshLayout ? 560 : 0;
    let focusBlend = 0;
    let lastFrameTime = mountTime;
    let cachedBgGrad: { w: number; h: number; grad: CanvasGradient } | null = null;

    const renderFrame = (now: number) => {
      animId = 0;
      if (isDisposed || document.hidden) return;

      const { width, height } = sizeRef.current;
      if (width <= 0 || height <= 0) return;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
      lastFrameTime = now;
      const smoothFactor = 1 - Math.exp(-14 * dt);

      // Battery-friendly: only keep rAF alive while actively revealing, dragging, animating camera, or fading hover
      const isRevealing = revealDuration > 0 && now - mountTime < revealDuration + 320;
      let needsAnotherFrame = Boolean(
        dragNodeRef.current || panRef.current.animatingCamera || isRevealing
      );

      if (dragNodeRef.current) {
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

      const { accent, textCol, mutedCol, borderCol, bgApp, isDark } = paletteRef.current;
      const hoveredId = hoveredIdRef.current;
      const activeId = activeIdRef.current;
      const focusId = hoveredId || null;
      const focusNeighbors = focusId ? adjacency.get(focusId) : null;

      // Smoothly interpolate hover focus dimming (frame-rate independent)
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
      const worldX = (n: SimNode) => avgX + (n.x - avgX) * bloomScale;
      const worldY = (n: SimNode) => avgY + (n.y - avgY) * bloomScale;

      const edgeReveal =
        revealDuration > 0 ? easeOutCubic((elapsed - 80) / Math.max(1, revealDuration - 80)) : 1;

      if (edgeReveal > 0.01) {
        for (const edge of filteredEdges) {
          const s = byId.get(edge.source);
          const t = byId.get(edge.target);
          if (!s || !t) continue;
          const sx = worldX(s);
          const sy = worldY(s);
          const tx = worldX(t);
          const ty = worldY(t);

          const isFocusEdge =
            focusId !== null && (edge.source === focusId || edge.target === focusId);
          const isActiveEdge =
            activeId !== null && (edge.source === activeId || edge.target === activeId);

          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(tx, ty);
          ctx.strokeStyle = isFocusEdge || isActiveEdge ? accent : borderCol;
          ctx.lineWidth = (isFocusEdge ? 1.8 : isActiveEdge ? 1.3 : 0.75) * invSqrtZoom;
          const normalAlpha = isActiveEdge ? 0.65 : 0.32;
          const focusAlpha = isFocusEdge ? 0.88 : 0.08;
          const blendedAlpha = normalAlpha + (focusAlpha - normalAlpha) * focusBlend;
          ctx.globalAlpha = blendedAlpha * edgeReveal;
          ctx.stroke();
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

        const nx = worldX(n);
        const ny = worldY(n);
        const isActive = n.id === activeId;
        const isHovered = n.id === hoveredId;
        const isNeighbor = focusNeighbors?.has(n.id) ?? false;
        const dimmed = focusId !== null && !isHovered && !isNeighbor;
        const baseRadius = Math.min(9.0, 3.0 + Math.sqrt(n.link_count) * 1.38);
        const hoverScale = isHovered ? 1.24 : isActive ? 1.15 : 1;
        const radius = baseRadius * hoverScale * (0.45 + 0.55 * nodeReveal);

        if (!dimmed && (isActive || isHovered || n.link_count >= 4)) {
          const haloR = (isActive || isHovered ? radius + 11 : radius + 5.5) * invSqrtZoom;
          const halo = ctx.createRadialGradient(nx, ny, radius * 0.2, nx, ny, haloR);
          if (isActive || isHovered) {
            halo.addColorStop(0, accent);
            halo.addColorStop(1, "rgba(0,0,0,0)");
            ctx.globalAlpha = 0.42 * nodeReveal;
          } else {
            halo.addColorStop(0, n.color);
            halo.addColorStop(1, "rgba(0,0,0,0)");
            ctx.globalAlpha = 0.24 * nodeReveal;
          }
          ctx.beginPath();
          ctx.arc(nx, ny, haloR, 0, Math.PI * 2);
          ctx.fillStyle = halo;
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

      for (const item of labelQueue) {
        const { n, nx, ny, radius, isActive, isHovered } = item;
        const fontSize = Math.max(9.5, Math.min(12.5, 10.5 * invSqrtZoom));
        ctx.font = `${isActive || isHovered ? "600" : "400"} ${fontSize}px -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.textAlign = "center";
        const ty = ny + radius + fontSize + 4.5 * invSqrtZoom;

        if (isActive || isHovered) {
          const metrics = ctx.measureText(n.label);
          const padX = 6.5 * invSqrtZoom;
          const padY = 3 * invSqrtZoom;
          const bx = nx - metrics.width / 2 - padX;
          const by = ty - fontSize + 1 - padY;
          const bw = metrics.width + padX * 2;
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
        ctx.fillText(n.label, nx, ty);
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
      paletteRef.current = readPalette();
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

    return () => {
      isDisposed = true;
      if (animId) cancelAnimationFrame(animId);
      ro.disconnect();
      mo.disconnect();
      document.removeEventListener("visibilitychange", onVisChange);
    };
  }, [filteredNodes, filteredEdges, isModal, computeFitTransform]);

  const screenToWorld = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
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
      setCursorStyle(nextHover ? "pointer" : "grab");
      scheduleRenderRef.current();
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { x, y } = screenToWorld(e.clientX, e.clientY);
    pointerDownRef.current = { x: e.clientX, y: e.clientY, moved: false };
    const hit = findNodeAt(x, y);
    if (hit) {
      dragNodeRef.current = hit;
      setCursorStyle("grabbing");
      scheduleRenderRef.current();
    } else {
      panRef.current.dragging = true;
      panRef.current.lastX = e.clientX;
      panRef.current.lastY = e.clientY;
      setCursorStyle("grabbing");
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
    setCursorStyle(hoveredIdRef.current ? "pointer" : "grab");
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

  const content = (
    <div className={`graph-container ${isModal ? "graph-modal-box" : "graph-embedded"}`}>
      {isModal && (
        <div className="graph-toolbar">
          <div className="graph-search">
            <Search size={14} />
            <input
              autoFocus
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") onClose?.();
                if (e.key === "Enter" && filteredNodes.length > 0) {
                  onSelectNode(filteredNodes[0]);
                }
              }}
              placeholder={t("graph.filterPlaceholder")}
            />
          </div>
          <span className="graph-stats">
            {t("graph.statsConnections", { nodes: filteredNodes.length, edges: filteredEdges.length })}
          </span>
          <button className="icon-btn" onClick={() => fitView(false)} title={t("graph.fit")}>
            <LocateFixed size={14} />
          </button>
          <button className="icon-btn" onClick={onClose} title={t("graph.close")}>
            <X size={15} />
          </button>
        </div>
      )}
      <div className="graph-canvas-wrap">
        <canvas
          ref={canvasRef}
          className="graph-canvas"
          style={{ cursor: cursorStyle }}
          onMouseMove={handleMouseMove}
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
          onMouseLeave={() => {
            dragNodeRef.current = null;
            panRef.current.dragging = false;
            if (hoveredIdRef.current !== null) {
              hoveredIdRef.current = null;
              scheduleRenderRef.current();
            }
            setCursorStyle("grab");
          }}
          onWheel={handleWheel}
        />
        <div className="graph-mini-controls">
          <button
            type="button"
            className="graph-ctrl-btn"
            onClick={() => zoomBy(1.22)}
            title={t("graph.zoomIn")}
          >
            <Plus size={12} />
          </button>
          <button
            type="button"
            className="graph-ctrl-btn"
            onClick={() => zoomBy(0.82)}
            title={t("graph.zoomOut")}
          >
            <Minus size={12} />
          </button>
          <button
            type="button"
            className="graph-ctrl-btn"
            onClick={() => fitView(false)}
            title={t("graph.center")}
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
            {t("graph.statsLinks", { nodes: filteredNodes.length, edges: filteredEdges.length })}
          </div>
        )}
      </div>
    </div>
  );

  if (isModal) {
    return (
      <div className="modal-backdrop" onMouseDown={onClose}>
        <div onMouseDown={(e) => e.stopPropagation()} className="graph-modal-wrap">
          {content}
        </div>
      </div>
    );
  }

  return content;
});
