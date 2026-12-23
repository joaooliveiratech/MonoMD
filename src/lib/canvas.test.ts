import { describe, expect, it } from "vitest";
import {
  computeCanvasBounds,
  computeEdgeBezier,
  getNodeAnchor,
  isCanvasPath,
  parseCanvasJson,
  pickBestSides,
  pointToBezierDistance,
  serializeCanvasJson,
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

  it("computes node anchors, best sides, bounds, and bezier hit distance", () => {
    const a: CanvasNode = { id: "a", type: "text", x: 0, y: 0, width: 200, height: 100, text: "" };
    const b: CanvasNode = { id: "b", type: "text", x: 400, y: 0, width: 200, height: 100, text: "" };

    expect(pickBestSides(a, b)).toEqual({ fromSide: "right", toSide: "left" });
    const p0 = getNodeAnchor(a, "right");
    const p3 = getNodeAnchor(b, "left");
    expect(p0).toEqual({ x: 200, y: 50 });
    expect(p3).toEqual({ x: 400, y: 50 });

    const { cp1, cp2 } = computeEdgeBezier(p0, "right", p3, "left");
    expect(pointToBezierDistance(300, 50, p0, cp1, cp2, p3)).toBeLessThan(1);
    expect(pointToBezierDistance(300, 150, p0, cp1, cp2, p3)).toBeGreaterThan(90);

    expect(computeCanvasBounds([a, b])).toEqual({ minX: 0, minY: 0, maxX: 600, maxY: 100 });
    expect(isCanvasPath("Boards/MindMap.canvas")).toBe(true);
    expect(isCanvasPath("Notes/Test.md")).toBe(false);
  });
});
