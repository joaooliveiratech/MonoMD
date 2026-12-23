export type CanvasSide = "top" | "right" | "bottom" | "left";

export type CanvasColor = "1" | "2" | "3" | "4" | "5" | "6" | string;

export interface CanvasBaseNode {
  id: string;
  type: "text" | "file" | "group" | "link";
  x: number;
  y: number;
  width: number;
  height: number;
  color?: CanvasColor;
}

export interface CanvasTextNode extends CanvasBaseNode {
  type: "text";
  text: string;
}

export interface CanvasFileNode extends CanvasBaseNode {
  type: "file";
  file: string;
  subpath?: string;
}

export interface CanvasGroupNode extends CanvasBaseNode {
  type: "group";
  label?: string;
}

export interface CanvasLinkNode extends CanvasBaseNode {
  type: "link";
  url: string;
}

export type CanvasNode =
  | CanvasTextNode
  | CanvasFileNode
  | CanvasGroupNode
  | CanvasLinkNode;

export interface CanvasEdge {
  id: string;
  fromNode: string;
  fromSide?: CanvasSide;
  toNode: string;
  toSide?: CanvasSide;
  color?: CanvasColor;
  label?: string;
}

export interface CanvasDocument {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

export const CANVAS_COLOR_MAP: Record<string, string> = {
  "1": "#f7768e", // red / rose
  "2": "#ff9e64", // orange
  "3": "#e0af68", // yellow / amber
  "4": "#9ece6a", // green
  "5": "#7dcfff", // cyan
  "6": "#bb9af7", // purple / violet
};

export function resolveCanvasColor(color?: CanvasColor): string | null {
  if (!color) return null;
  if (CANVAS_COLOR_MAP[color]) return CANVAS_COLOR_MAP[color];
  if (/^#[0-9a-fA-F]{3,8}$/.test(color)) return color;
  return null;
}

export function createCanvasId(prefix = "c"): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

export function parseCanvasJson(raw: string): CanvasDocument {
  if (!raw || !raw.trim()) return { nodes: [], edges: [] };
  try {
    const parsed = JSON.parse(raw) as Partial<CanvasDocument>;
    const nodes: CanvasNode[] = Array.isArray(parsed.nodes)
      ? parsed.nodes
          .filter((n): n is CanvasNode => {
            if (!n || typeof n !== "object") return false;
            return (
              typeof n.id === "string" &&
              typeof n.x === "number" &&
              typeof n.y === "number" &&
              typeof n.width === "number" &&
              typeof n.height === "number" &&
              (n.type === "text" ||
                n.type === "file" ||
                n.type === "group" ||
                n.type === "link")
            );
          })
          .map((n) => ({ ...n }))
      : [];
    const nodeIds = new Set(nodes.map((n) => n.id));
    const edges: CanvasEdge[] = Array.isArray(parsed.edges)
      ? parsed.edges
          .filter(
            (e): e is CanvasEdge =>
              Boolean(e) &&
              typeof e.id === "string" &&
              typeof e.fromNode === "string" &&
              typeof e.toNode === "string" &&
              nodeIds.has(e.fromNode) &&
              nodeIds.has(e.toNode)
          )
          .map((e) => ({ ...e }))
      : [];
    return { nodes, edges };
  } catch {
    return { nodes: [], edges: [] };
  }
}

export function serializeCanvasJson(doc: CanvasDocument): string {
  return `${JSON.stringify({ nodes: doc.nodes, edges: doc.edges }, null, 2)}\n`;
}

export function getNodeAnchor(
  node: CanvasNode,
  side: CanvasSide
): { x: number; y: number } {
  switch (side) {
    case "top":
      return { x: node.x + node.width / 2, y: node.y };
    case "right":
      return { x: node.x + node.width, y: node.y + node.height / 2 };
    case "bottom":
      return { x: node.x + node.width / 2, y: node.y + node.height };
    case "left":
      return { x: node.x, y: node.y + node.height / 2 };
  }
}

export function pickBestSides(
  from: CanvasNode,
  to: CanvasNode
): { fromSide: CanvasSide; toSide: CanvasSide } {
  const fcx = from.x + from.width / 2;
  const fcy = from.y + from.height / 2;
  const tcx = to.x + to.width / 2;
  const tcy = to.y + to.height / 2;
  const dx = tcx - fcx;
  const dy = tcy - fcy;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0
      ? { fromSide: "right", toSide: "left" }
      : { fromSide: "left", toSide: "right" };
  }
  return dy >= 0
    ? { fromSide: "bottom", toSide: "top" }
    : { fromSide: "top", toSide: "bottom" };
}

export function computeEdgeBezier(
  from: { x: number; y: number },
  fromSide: CanvasSide,
  to: { x: number; y: number },
  toSide: CanvasSide
): { cp1: { x: number; y: number }; cp2: { x: number; y: number } } {
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  const offset = Math.max(40, Math.min(180, dist * 0.42));
  const dir = (side: CanvasSide) => {
    switch (side) {
      case "top":
        return { dx: 0, dy: -1 };
      case "right":
        return { dx: 1, dy: 0 };
      case "bottom":
        return { dx: 0, dy: 1 };
      case "left":
        return { dx: -1, dy: 0 };
    }
  };
  const d1 = dir(fromSide);
  const d2 = dir(toSide);
  return {
    cp1: { x: from.x + d1.dx * offset, y: from.y + d1.dy * offset },
    cp2: { x: to.x + d2.dx * offset, y: to.y + d2.dy * offset },
  };
}

export function pointToBezierDistance(
  px: number,
  py: number,
  p0: { x: number; y: number },
  cp1: { x: number; y: number },
  cp2: { x: number; y: number },
  p3: { x: number; y: number },
  steps = 20
): number {
  let minDist = Infinity;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x =
      mt * mt * mt * p0.x +
      3 * mt * mt * t * cp1.x +
      3 * mt * t * t * cp2.x +
      t * t * t * p3.x;
    const y =
      mt * mt * mt * p0.y +
      3 * mt * mt * t * cp1.y +
      3 * mt * t * t * cp2.y +
      t * t * t * p3.y;
    const d = Math.hypot(px - x, py - y);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

export function computeCanvasBounds(
  nodes: CanvasNode[]
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (nodes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x + n.width > maxX) maxX = n.x + n.width;
    if (n.y + n.height > maxY) maxY = n.y + n.height;
  }
  return { minX, minY, maxX, maxY };
}

export function isCanvasPath(path: string | null | undefined): boolean {
  return Boolean(path && path.toLowerCase().endsWith(".canvas"));
}
