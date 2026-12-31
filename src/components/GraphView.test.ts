import { describe, expect, it } from "vitest";
import { filterGraphData, labelsOverlap, shortenGraphLabel } from "./GraphView";
import type { GraphEdge, GraphNode } from "../types";

const NODES: GraphNode[] = [
  { id: "Projects/A.md", label: "A", exists: true, link_count: 1, tags: ["work"] },
  { id: "Projects/B.md", label: "B", exists: true, link_count: 2, tags: ["work"] },
  { id: "Notes/C.md", label: "C", exists: true, link_count: 1, tags: ["idea"] },
  { id: "Notes/Orphan.md", label: "Orphan", exists: true, link_count: 0, tags: ["misc"] },
];

const EDGES: GraphEdge[] = [
  { source: "Projects/A.md", target: "Projects/B.md" },
  { source: "Projects/B.md", target: "Notes/C.md" },
];

describe("filterGraphData", () => {
  it("computes 1-hop and 2-hop local ego-networks around activeNoteId", () => {
    const hop1 = filterGraphData(NODES, EDGES, {
      query: "",
      localOnly: true,
      localDepth: 1,
      activeNoteId: "Projects/A.md",
      hideOrphans: false,
      folder: "",
    });
    expect(hop1.filteredNodes.map((n) => n.label)).toEqual(["A", "B"]);
    expect(hop1.filteredEdges).toHaveLength(1);

    const hop2 = filterGraphData(NODES, EDGES, {
      query: "",
      localOnly: true,
      localDepth: 2,
      activeNoteId: "Projects/A.md",
      hideOrphans: false,
      folder: "",
    });
    expect(hop2.filteredNodes.map((n) => n.label)).toEqual(["A", "B", "C"]);
    expect(hop2.filteredEdges).toHaveLength(2);
  });

  it("hides orphan nodes and filters by folder", () => {
    const noOrphans = filterGraphData(NODES, EDGES, {
      query: "",
      localOnly: false,
      localDepth: 1,
      activeNoteId: null,
      hideOrphans: true,
      folder: "",
    });
    expect(noOrphans.filteredNodes.map((n) => n.label)).toEqual(["A", "B", "C"]);

    const projectsOnly = filterGraphData(NODES, EDGES, {
      query: "",
      localOnly: false,
      localDepth: 1,
      activeNoteId: null,
      hideOrphans: false,
      folder: "Projects",
    });
    expect(projectsOnly.filteredNodes.map((n) => n.label)).toEqual(["A", "B"]);
    expect(projectsOnly.filteredEdges).toHaveLength(1);
  });
});

describe("graph labels", () => {
  it("shortens long labels and keeps short ones", () => {
    expect(shortenGraphLabel("Backlog")).toBe("Backlog");
    expect(shortenGraphLabel("Notas de Pesquisa em Usabilidade")).toBe("Notas de Pesquisa em…");
  });

  it("detects overlapping boxes but not touching ones", () => {
    const box = { left: 0, right: 10, top: 0, bottom: 10 };
    expect(labelsOverlap(box, { left: 5, right: 15, top: 5, bottom: 15 })).toBe(true);
    expect(labelsOverlap(box, { left: 10, right: 20, top: 0, bottom: 10 })).toBe(false);
  });
});
