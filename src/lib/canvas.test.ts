import { describe, expect, it } from "vitest";
import {
  alignCanvasNodes,
  CANVAS_GRID_SIZE,
  computeCanvasBounds,
  computeEdgeBezier,
  computeEdgeMidpoint,
  getNodeAnchor,
  isCanvasPath,
  nodesInSelectionRect,
  parseCanvasJson,
  pickBestSides,
  pointToBezierDistance,
  serializeCanvasJson,
  snapToGrid,
  type CanvasNode,
} from "./canvas";

describe("JSON Canvas helpers", () => {
  it("parses and serializes valid JSON Canvas documents while dropping dangling edges", () => {
    const raw = JSON.stringify({
      nodes: [
        { id: "n1", type: "text", x: 0, y: 0, width: 220, height: 120, text: "Hello" },
        { id: "n2", type: "file", x: 320, y: 40, width: 260, height: 160, file: "Note.md" },
      ],
      edges: [
        { id: "e1", fromNode: "n1", fromSide: "right", toNode: "n2", toSide: "left", label: "relates" },
        { id: "e2", fromNode: "n1", toNode: "missing" },
      ],
    });

    const doc = parseCanvasJson(raw);
    expect(doc.nodes).toHaveLength(2);
    expect(doc.edges).toHaveLength(1);
    expect(doc.edges[0].label).toBe("relates");

    const reparsed = parseCanvasJson(serializeCanvasJson(doc));
    expect(reparsed).toEqual(doc);
  });

  it("computes node anchors, best sides, bounds, edge midpoint, and bezier hit distance", () => {
    const a: CanvasNode = { id: "a", type: "text", x: 0, y: 0, width: 200, height: 100, text: "" };
    const b: CanvasNode = { id: "b", type: "text", x: 400, y: 0, width: 200, height: 100, text: "" };

    expect(pickBestSides(a, b)).toEqual({ fromSide: "right", toSide: "left" });
    const p0 = getNodeAnchor(a, "right");
    const p3 = getNodeAnchor(b, "left");
    expect(p0).toEqual({ x: 200, y: 50 });
    expect(p3).toEqual({ x: 400, y: 50 });

    const { cp1, cp2 } = computeEdgeBezier(p0, "right", p3, "left");
    expect(computeEdgeMidpoint(p0, cp1, cp2, p3)).toEqual({ x: 300, y: 50 });
    expect(pointToBezierDistance(300, 50, p0, cp1, cp2, p3)).toBeLessThan(1);
    expect(pointToBezierDistance(300, 150, p0, cp1, cp2, p3)).toBeGreaterThan(90);

    expect(computeCanvasBounds([a, b])).toEqual({ minX: 0, minY: 0, maxX: 600, maxY: 100 });
    expect(isCanvasPath("Boards/MindMap.canvas")).toBe(true);
    expect(isCanvasPath("Notes/Test.md")).toBe(false);
  });

  it("snaps coordinates to grid and selects intersecting nodes inside a marquee box", () => {
    expect(snapToGrid(15)).toBe(CANVAS_GRID_SIZE);
    expect(snapToGrid(13)).toBe(0);
    expect(snapToGrid(-15, 28)).toBe(-28);

    const nodes: CanvasNode[] = [
      { id: "n1", type: "text", x: 0, y: 0, width: 100, height: 80, text: "" },
      { id: "n2", type: "text", x: 150, y: 20, width: 100, height: 80, text: "" },
      { id: "n3", type: "text", x: 500, y: 500, width: 100, height: 80, text: "" },
    ];
    // Reversed drag direction (bottom-right to top-left)
    expect(nodesInSelectionRect(nodes, { x1: 200, y1: 120, x2: 50, y2: 10 })).toEqual(["n1", "n2"]);
    expect(nodesInSelectionRect(nodes, { x1: 300, y1: 300, x2: 400, y2: 400 })).toEqual([]);
  });

  it("aligns and distributes selected nodes while leaving unselected nodes untouched", () => {
    const nodes: CanvasNode[] = [
      { id: "a", type: "text", x: 20, y: 10, width: 100, height: 60, text: "" },
      { id: "b", type: "text", x: 260, y: 80, width: 140, height: 60, text: "" },
      { id: "c", type: "text", x: 420, y: 40, width: 100, height: 60, text: "" },
      { id: "other", type: "text", x: 900, y: 900, width: 100, height: 60, text: "" },
    ];
    const sel = new Set(["a", "b", "c"]);

    const leftAligned = alignCanvasNodes(nodes, sel, "left");
    expect(leftAligned.slice(0, 3).map((n) => n.x)).toEqual([20, 20, 20]);
    expect(leftAligned[3].x).toBe(900);

    const topAligned = alignCanvasNodes(nodes, sel, "top");
    expect(topAligned.slice(0, 3).map((n) => n.y)).toEqual([10, 10, 10]);

    const centerAligned = alignCanvasNodes(nodes, sel, "center-x");
    // Bounding span is [20, 520] => mid = 270
    expect(centerAligned[0].x).toBe(220);
    expect(centerAligned[1].x).toBe(200);
    expect(centerAligned[2].x).toBe(220);

    const distributedX = alignCanvasNodes(nodes, sel, "distribute-x");
    // Total span 500, total widths 340 => 2 gaps of 80px: a=20, b=200, c=420
    expect(distributedX.slice(0, 3).map((n) => n.x)).toEqual([20, 200, 420]);
    expect(distributedX[3].x).toBe(900);
  });
});
