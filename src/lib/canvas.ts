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

export const CANVAS_GRID_SIZE = 28;

export function snapToGrid(value: number, gridSize = CANVAS_GRID_SIZE): number {
  if (gridSize <= 1) return Math.round(value);
  return Math.round(value / gridSize) * gridSize;
}

export function computeEdgeMidpoint(
  p0: { x: number; y: number },
  cp1: { x: number; y: number },
  cp2: { x: number; y: number },
  p3: { x: number; y: number }
): { x: number; y: number } {
  return {
    x: 0.125 * p0.x + 0.375 * cp1.x + 0.375 * cp2.x + 0.125 * p3.x,
    y: 0.125 * p0.y + 0.375 * cp1.y + 0.375 * cp2.y + 0.125 * p3.y,
  };
}

export function nodesInSelectionRect(
  nodes: CanvasNode[],
  rect: { x1: number; y1: number; x2: number; y2: number }
): string[] {
  const minX = Math.min(rect.x1, rect.x2);
  const maxX = Math.max(rect.x1, rect.x2);
  const minY = Math.min(rect.y1, rect.y2);
  const maxY = Math.max(rect.y1, rect.y2);
  const hit: string[] = [];
  for (const n of nodes) {
    const intersects =
      n.x <= maxX && n.x + n.width >= minX && n.y <= maxY && n.y + n.height >= minY;
    if (intersects) hit.push(n.id);
  }
  return hit;
}

export type CanvasAlignMode =
  | "left"
  | "center-x"
  | "right"
  | "top"
  | "center-y"
  | "bottom"
  | "distribute-x"
  | "distribute-y";

export function alignCanvasNodes(
  nodes: CanvasNode[],
  selectedIds: ReadonlySet<string>,
  mode: CanvasAlignMode
): CanvasNode[] {
  const selected = nodes.filter((n) => selectedIds.has(n.id));
  if (selected.length < 2) return nodes;

  const updates = new Map<string, { x: number; y: number }>();

  if (mode === "left") {
    const targetX = Math.min(...selected.map((n) => n.x));
    for (const n of selected) updates.set(n.id, { x: targetX, y: n.y });
  } else if (mode === "right") {
    const targetRight = Math.max(...selected.map((n) => n.x + n.width));
    for (const n of selected) updates.set(n.id, { x: targetRight - n.width, y: n.y });
  } else if (mode === "center-x") {
    const minX = Math.min(...selected.map((n) => n.x));
    const maxX = Math.max(...selected.map((n) => n.x + n.width));
    const midX = (minX + maxX) / 2;
    for (const n of selected) updates.set(n.id, { x: Math.round(midX - n.width / 2), y: n.y });
  } else if (mode === "top") {
    const targetY = Math.min(...selected.map((n) => n.y));
    for (const n of selected) updates.set(n.id, { x: n.x, y: targetY });
  } else if (mode === "bottom") {
    const targetBottom = Math.max(...selected.map((n) => n.y + n.height));
    for (const n of selected) updates.set(n.id, { x: n.x, y: targetBottom - n.height });
  } else if (mode === "center-y") {
    const minY = Math.min(...selected.map((n) => n.y));
    const maxY = Math.max(...selected.map((n) => n.y + n.height));
    const midY = (minY + maxY) / 2;
    for (const n of selected) updates.set(n.id, { x: n.x, y: Math.round(midY - n.height / 2) });
  } else if (mode === "distribute-x" && selected.length >= 3) {
    const ordered = [...selected].sort((a, b) => a.x - b.x);
    const first = ordered[0];
    const last = ordered[ordered.length - 1];
    const totalWidths = ordered.reduce((sum, n) => sum + n.width, 0);
    const totalSpan = last.x + last.width - first.x;
    const gap = (totalSpan - totalWidths) / (ordered.length - 1);
    let cursor = first.x;
    for (const n of ordered) {
      updates.set(n.id, { x: Math.round(cursor), y: n.y });
      cursor += n.width + gap;
    }
  } else if (mode === "distribute-y" && selected.length >= 3) {
    const ordered = [...selected].sort((a, b) => a.y - b.y);
    const first = ordered[0];
    const last = ordered[ordered.length - 1];
    const totalHeights = ordered.reduce((sum, n) => sum + n.height, 0);
    const totalSpan = last.y + last.height - first.y;
    const gap = (totalSpan - totalHeights) / (ordered.length - 1);
    let cursor = first.y;
    for (const n of ordered) {
      updates.set(n.id, { x: n.x, y: Math.round(cursor) });
      cursor += n.height + gap;
    }
  }

  if (updates.size === 0) return nodes;
  return nodes.map((n) => {
    const u = updates.get(n.id);
    return u ? { ...n, x: u.x, y: u.y } : n;
  });
}

export function isCanvasPath(path: string | null | undefined): boolean {
  return Boolean(path && path.toLowerCase().endsWith(".canvas"));
}
