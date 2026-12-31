import type { BacklinkItem, NoteMeta, VaultIndex } from "../types";

export interface BrokenLink {
  id: string;
  target: string;
  sources: BacklinkItem[];
}

export interface VaultHealth {
  brokenLinks: BrokenLink[];
  orphanNotes: NoteMeta[];
  duplicateNames: { name: string; notes: NoteMeta[] }[];
}

function isInsideFolder(notePath: string, folder: string): boolean {
  const clean = folder.trim().replace(/^\/+|\/+$/g, "").toLowerCase();
  return clean.length > 0 && notePath.toLowerCase().startsWith(`${clean}/`);
}

export function checkVaultHealth(
  index: Pick<VaultIndex, "notes" | "graph_nodes" | "backlinks">,
  filePaths: string[],
  folders: { templates: string; daily: string }
): VaultHealth {
  const knownFiles = new Set<string>();
  for (const path of filePaths) {
    const lower = path.toLowerCase();
    knownFiles.add(lower);
    knownFiles.add(lower.split("/").pop() ?? lower);
  }
  const aliases = new Set(
    index.notes.flatMap((note) =>
      [...(note.frontmatter?.aliases ?? []), ...(note.frontmatter?.alias ?? [])].map((alias) =>
        alias.trim().toLowerCase()
      )
    )
  );
  const resolvesElsewhere = (target: string) => {
    const key = target.trim().toLowerCase();
    return aliases.has(key) || knownFiles.has(key) || knownFiles.has(`${key}.canvas`);
  };
  const isTemplate = (path: string) => isInsideFolder(path, folders.templates);
  const isStandalone = (path: string) => isTemplate(path) || isInsideFolder(path, folders.daily);

  const brokenLinks = index.graph_nodes
    .filter((node) => !node.exists && !resolvesElsewhere(node.label))
    .map((node) => ({
      id: node.id,
      target: node.label,
      sources: (index.backlinks[node.id] ?? []).filter((source) => !isTemplate(source.source_path)),
    }))
    .filter((link) => link.sources.length > 0)
    .sort((a, b) => b.sources.length - a.sources.length || a.target.localeCompare(b.target));

  const linked = new Set(
    index.graph_nodes.filter((node) => node.link_count > 0).map((node) => node.id)
  );
  const orphanNotes = index.notes.filter(
    (note) => !linked.has(note.path) && !isStandalone(note.path)
  );

  const byName = new Map<string, NoteMeta[]>();
  for (const note of index.notes) {
    const key = note.name.toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), note]);
  }
  const duplicateNames = [...byName.values()]
    .filter((notes) => notes.length > 1)
    .map((notes) => ({ name: notes[0].name, notes }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return { brokenLinks, orphanNotes, duplicateNames };
}
