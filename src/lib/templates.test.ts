import { beforeEach, describe, expect, it } from "vitest";
import {
  applyTemplateVariables,
  buildDailyNotePath,
  buildMonthlyNotePath,
  buildPastedImageFilename,
  buildWeeklyNotePath,
  extractUnfinishedTasks,
  findTemplateNotes,
} from "./templates";
import type { NoteMeta } from "../types";
import { setLanguage } from "../i18n";

describe("templates & daily notes", () => {
  beforeEach(() => setLanguage("pt"));

  it("expands standard and custom date template variables", () => {
    const fixedDate = new Date(2026, 11, 3, 9, 5, 12); // 2026-12-03 09:05:12
    const out = applyTemplateVariables(
      "# {{title}}\nData: {{date}} ({{date:DD/MM/YYYY}}) às {{time}} — {{weekday}}",
      { title: "Artigo SQL", date: fixedDate }
    );
    expect(out).toBe("# Artigo SQL\nData: 2026-12-03 (03/12/2026) às 09:05 — Quinta-feira");
  });

  it("finds template notes inside the configured templates folder", () => {
    const notes: NoteMeta[] = [
      { path: "99 - Templates/Daily.md", name: "Daily", folder: "99 - Templates", outgoing_links: [], tags: [], word_count: 10 },
      { path: "99 - Templates/Sub/Article.md", name: "Article", folder: "99 - Templates/Sub", outgoing_links: [], tags: [], word_count: 10 },
      { path: "Inbox/Note.md", name: "Note", folder: "Inbox", outgoing_links: [], tags: [], word_count: 10 },
    ];
    const found = findTemplateNotes(notes, "99 - Templates");
    expect(found.map((n) => n.name)).toEqual(["Article", "Daily"]);
  });

  it("builds daily note path with or without folder", () => {
    const fixedDate = new Date(2026, 11, 3, 9, 5, 12);
    expect(buildDailyNotePath("Daily Notes", fixedDate)).toEqual({
      relPath: "Daily Notes/2026-12-03.md",
      title: "2026-12-03",
    });
    expect(buildDailyNotePath("", fixedDate)).toEqual({
      relPath: "2026-12-03.md",
      title: "2026-12-03",
    });
  });

  it("generates dated filename for pasted screenshots", () => {
    const fixedDate = new Date(2026, 11, 3, 9, 5, 12);
    expect(buildPastedImageFilename("image.png", "image/png", fixedDate)).toBe(
      "imagem_2026-12-03_09-05-12.png"
    );
    expect(buildPastedImageFilename("diagrama.webp", "image/webp", fixedDate)).toBe(
      "diagrama.webp"
    );
  });

  it("builds weekly and monthly periodic note paths", () => {
    const fixedDate = new Date(2026, 11, 18, 12, 0, 0); // 2026-12-18 (ISO W51)
    expect(buildWeeklyNotePath("Daily Notes", fixedDate)).toEqual({
      relPath: "Daily Notes/2026-W51.md",
      title: "2026-W51",
    });
    expect(buildMonthlyNotePath("Daily Notes", fixedDate)).toEqual({
      relPath: "Daily Notes/2026-12.md",
      title: "2026-12",
    });
  });

  it("extracts unfinished tasks outside fenced code blocks for rollover", () => {
    const md = [
      "# 2026-12-17",
      "- [x] Done task",
      "- [ ] Ship v0.5.0",
      "```md",
      "- [ ] Ignored inside code block",
      "```",
      "  - [ ] Write release notes",
    ].join("\n");
    expect(extractUnfinishedTasks(md)).toEqual([
      "- [ ] Ship v0.5.0",
      "- [ ] Write release notes",
    ]);
  });
});
