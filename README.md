<p align="center">
  <img src="img/logo.png" alt="MonoMD Logo" width="128" />
</p>

<h1 align="center">MonoMD</h1>

<p align="center">
  <strong>Lightweight, Keyboard-First Second Brain Markdown Editor</strong><br />
  Built with <strong>Tauri 2 (Rust)</strong>, <strong>React 19</strong>, <strong>TypeScript</strong>, and <strong>CodeMirror 6</strong> — plain local <code>.md</code> files, <strong>100% offline</strong>, and <strong>Zero Telemetry</strong>.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v0.6.0-brightgreen?style=flat-square" alt="Version v0.6.0" />
  <img src="https://img.shields.io/badge/platform-macOS-blue?style=flat-square&logo=apple" alt="macOS" />
  <img src="https://img.shields.io/badge/tauri-2.5-24C8D8?style=flat-square&logo=tauri" alt="Tauri 2.5" />
  <img src="https://img.shields.io/badge/rust-backend-orange?style=flat-square&logo=rust" alt="Rust Backend" />
  <img src="https://img.shields.io/badge/tests-316%20passed-brightgreen?style=flat-square" alt="316 Tests Passed" />
  <img src="https://img.shields.io/badge/telemetry-zero-success?style=flat-square" alt="Zero Telemetry" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-lightgrey?style=flat-square" alt="MIT License" /></a>
</p>

<p align="center">
  <img src="img/demo.gif" alt="MonoMD Interactive Walkthrough" width="900" />
</p>

---

## Overview

**MonoMD** is a fast, distraction-free desktop Markdown **Second Brain** built for people who want linked knowledge graphs, inline-editable Live Preview, offline KaTeX math & Mermaid diagrams, transclusions, Dataview tables, global task aggregation, and Git version history — without bloated Electron runtimes, proprietary databases, or cloud lock-in.

All notes live as standard `.md` files inside any folder on your machine (or any local cloud-synced folder such as iCloud Drive, Dropbox, Google Drive, OneDrive, or a Git repository).

---

## Key Features

### True Live Preview, Raw Markdown & Read-Only Preview
- **Three Seamless Modes (`⌘E` / `⌘⇧E`):** Switch instantly between editable **Live Preview**, **Raw Markdown**, and **Read-Only Preview**.
- **Interactive YAML Frontmatter Editor:** Edit frontmatter properties inline with typed controls (text, date pickers, boolean checkboxes, editable tag/list chips, vault key autocomplete, and `+ Add property`).
- **Inline-Editable Markdown Tables:** Click any cell in Live Preview to edit directly without collapsing into raw `|---|---|` pipes, plus `+ Row`, `+ Col`, and raw `MD` controls on hover.
- **100% Offline Math / LaTeX (`$inline$` & `$$block$$`):** Powered by bundled **KaTeX** in Live Preview, Preview Mode, and standalone HTML/PDF export.
- **Rich Offline Rendering:** Collapsible headings, interactive checklists, syntax-highlighted code blocks with built-in formatter, callouts (`[!NOTE]`, `[!TIP]`, `[!WARNING]`, etc.), footnotes (`[^1]`), local image lightbox, and **100% offline Mermaid diagrams**.
- **Smart Paste (`⌘V` / `⌘⇧V` Plain):** Pasting a URL over selected text turns it into `[text](url)` automatically, and pasting rich web/Docs/Notion HTML converts cleanly to offline Markdown (tables, checklists, code blocks, quotes, links) while staying out of code blocks and YAML frontmatter.
- **Split View with Sync Scroll (`⌘⌥\`):** Open notes side by side with proportional **Sync Scroll** toggle when viewing the same note in Live/Raw + Preview.

<p align="center">
  <img src="img/workspace-overview.png" alt="MonoMD Workspace Overview" width="900" />
</p>

### Second Brain Navigation & Organization
- **Quick Vault Switcher:** Switch between local and cloud vaults in 1 click directly from the sidebar popover.
- **Bookmarks, Recent Notes & Rich Empty State:** Star favorite notes, jump straight to recent notes in the Quick Switcher (`⌘P`), and start from an informative vault dashboard when no tab is open.
- **Drag-and-Drop File Tree & Reorderable Tabs:** Drag notes/folders across the file tree (with automatic `[[wikilink]]` updates across the vault), reorder open tabs, and click breadcrumb folders to reveal them in the sidebar.
- **Unlinked Mentions & Offline Related Notes (BM25):** Discover notes that mention the current note's title or `aliases` in RAM (`< 1 ms`) and surface semantically **Related Notes** via local BM25 + shared tags + graph co-citation with 1-click `[[wikilink]]` insertion.
- **Daily, Weekly & Monthly Periodic Notes with Task Rollover:** Click the calendar button in the top bar for Daily Notes (with automatic rollover of unfinished `- [ ]` tasks from the previous daily note) or open Weekly (`YYYY-Www`) and Monthly (`YYYY-MM`) notes from the Command Palette.
- **Full Alias Resolution, `#Heading` / `^block-id` Autocomplete & Extract-to-Note:** Resolve frontmatter `aliases` in Quick Switcher (`⌘P`), wikilink navigation, and `[[` autocomplete; complete `[[Note#Heading]]` and `[[#^block-id]]` inline; and extract any selected text into a new atomic note via Command Palette (`⌘K`).
- **Hierarchical Tag Tree & Global Tag Rename:** Browse nested `#parent/child` tags as a collapsible tree and rename any tag (plus its subtags, across frontmatter and body) vault-wide in 1 click.

### Note, Section & Block Transclusion (`![[Note]]`, `![[Note#Heading]]`, `![[Note#^id]]`)
- Embed entire notes, targeted heading sections, or specific block anchors (`^block-id`) inline in both **Live Preview** and **Preview Mode**, with rich hover previews (`[[wikilink]]` popover) and automatic cycle protection.

### Lightweight Dataview & Global Vault Tasks
- **Inline ```` ```query ```` Blocks & Properties Table (`⌘⇧P`):** Multi-property filtering, column picker, keyboard navigation (`↑`/`↓` + `Enter`), and one-click **Copy ```` ```query ````**.
- **Vault Tasks Aggregator (Agenda & Recurrence):** Index all `- [ ]` / `- [x]` tasks across the vault in RAM, filter by **Agenda buckets** (**Overdue**, **Today**, **Next 7 days**, **No date**), status, folder, tag, or search text with due-date sorting and semantic colors, toggle checkboxes directly, and auto-create the next `[ ]` occurrence with rolled-forward dates for recurring tasks (`🔁 every week`, `🔁 todo mês`, `repeat:daily`).
- **Local JSON Canvas Spatial Board (`.canvas`):** Infinite 2D board with pan/zoom, **Snap-to-Grid**, **Multi-Selection** (`Shift+Click`, marquee box drag, `⌘A`), batch move/color/delete, **Align & Distribute**, and **inline-editable arrow labels** (double-click any arrow).

<p align="center">
  <img src="img/transclusion-dataview.png" alt="Note Transclusion and Live Preview" width="900" />
</p>

<p align="center">
  <img src="img/properties-table.png" alt="Properties and Notes Dataview Table" width="900" />
</p>

### Kanban, Agenda & Vault Care
- **Kanban Board (`⌘⌥J`):** Group notes by `status` (or any other property with a few repeated values) or see tasks as To do / Doing / Done. Dragging a card edits the plain Markdown: the frontmatter value or the task line.
- **Agenda (`⌘⌥A`):** Month calendar with tasks by due date, overdue tasks and daily notes. Drag a task to another day to reschedule it.
- **Smart Folders:** Saved searches expand in the Bookmarks panel and list the matching notes live, with every search operator.
- **Vault Health (`⌘⌥Y`):** Broken links, orphan notes and duplicate names, each one click from the note that needs attention.
- **Import from Obsidian or Notion:** Preview every file first, then import into a new folder. Notion IDs are removed, links become `[[wikilinks]]`, and databases become notes with properties and tables.
- **Edit Conflict Protection:** When a note changes on disk while you are typing, MonoMD stops and compares both versions side by side instead of overwriting either one.

### Advanced Search & Replace, Orphan Attachments & Git Version History
- **Global Search & Replace with Operators (`⌘⇧F`):** Sub-millisecond in-RAM search with structured operators (`tag:#x`, `folder:y`, `status:active`, `has:open-task`, `is:orphan`, `"phrase"`, `-exclude`), 1-click **Save to Bookmarks**, **Regex (`.*`)**, **Case-Sensitive (`Aa`)**, and vault-wide **Replace All** with explicit confirmation.
- **Search by Meaning:** An optional toggle in Global Search finds related notes in English and Portuguese using the word vectors built into macOS. No download, no network.
- **Note Version History (Git):** Inspect per-note commit history (`git log --follow`), color-coded diffs, and 1-click version restoration directly inside MonoMD.
- **Orphan Attachments Manager:** Find unreferenced images/attachments in the vault with thumbnails and move them safely to macOS Trash (all note/folder deletions also move safely to OS Trash).
- **Optional Vim & Emacs Keybindings:** Enable official CodeMirror 6 **Vim** (`@replit/codemirror-vim`, lazy-loaded, with a live color-coded `NORMAL`/`INSERT`/`VISUAL`/`REPLACE` status bar indicator) or **Emacs** keybindings in **Settings → Editor**.

### Focus / Typewriter Mode, Offline Export & Living Knowledge Graph
- **Focus / Typewriter Mode (`⌘⇧Y`) & Zen Mode (`⌘⇧Z`):** Vertically centered active line, dimmed surrounding paragraphs, and live reading time in the status bar.
- **100% Offline Export:** Standalone themed HTML (with Mermaid SVGs, MathML/KaTeX, expanded transclusions, and base64 images), native macOS Print-to-PDF, and Clean Markdown.
- **Living Force-Directed Knowledge Graph (`⌘G`):** Spatial-hashed `O(N)` Canvas graph with **Local Ego-Network (1–3 hops)** toggle, **Hide Orphans** and **Folder/Tag** filters, cursor magnetism, animated edge pulses, and ghost-node creation.
- **Cloud Vaults, Git Sync (`⌘⇧G`), 8 Themes & 7 Accents:** Full English & Brazilian Portuguese localization.

<p align="center">
  <img src="img/focus-zen-mode.png" alt="Zen Mode with Focus and Typewriter Mode" width="900" />
</p>

<p align="center">
  <img src="img/knowledge-graph.png" alt="Global Force-Directed Knowledge Graph" width="900" />
</p>

---

## Essential Shortcuts

| Action | Shortcut |
| :--- | :--- |
| Quick Switcher (Bookmarks & Recents) | `⌘P` |
| Command Palette | `⌘K` |
| Global Vault Search & Replace | `⌘⇧F` |
| Properties / Notes Table (Dataview) | `⌘⇧P` |
| Kanban Board | `⌘⌥J` |
| Agenda | `⌘⌥A` |
| Vault Health | `⌘⌥Y` |
| Toggle Focus / Typewriter Mode | `⌘⇧Y` |
| Toggle Zen Mode | `⌘⇧Z` |
| Toggle Live / Preview Mode | `⌘E` |
| Toggle Live / Raw Mode | `⌘⇧E` |
| Global Knowledge Graph | `⌘G` |
| Split View (Side by Side) | `⌘⌥\` |
| Today's Daily Note | `⌘⇧D` |
| Git: Commit & Push | `⌘⇧G` |
| Settings | `⌘,` |

See [docs/SHORTCUTS.md](docs/SHORTCUTS.md) for the complete reference including multi-cursor editing, Vim/Emacs modes, formatting shortcuts, custom snippets, and `/` slash commands.

---

## Documentation

- [Features Guide](docs/FEATURES.md) — Detailed walkthrough of Live Preview, Frontmatter Editor, KaTeX Math, Transclusion & Block Refs, Dataview, Tasks Aggregator, Git Version History, Advanced Search/Replace, Orphan Attachments, Cloud Vaults, and Git Sync.
- [Keyboard Shortcuts](docs/SHORTCUTS.md) — Complete workspace, editor, Vim/Emacs, multi-cursor, and slash command reference.
- [Architecture](docs/ARCHITECTURE.md) — Rust Tauri 2 backend, in-RAM `VaultCache`, async ETag `vault-asset://` sandboxing, modular CSS, CodeMirror 6 extensions, and privacy invariants.

---

## Development & Installation

### Prerequisites
- **Node.js** 20+ and `npm`
- **Rust** toolchain (`cargo`, `rustc`)
- **macOS** with Xcode Command Line Tools (for `.app` bundling)

### Commands

```bash
# Install frontend dependencies
npm install

# Run in development mode (Vite + Tauri)
make dev

# Run full test suite (245 Vitest + 71 Rust Cargo tests)
make test

# Run typecheck and strict Rust Clippy lints
make lint

# Build release macOS .app bundle
make build

# Cleanly build, sign, and install /Applications/MonoMD.app
make install

# Uninstall /Applications/MonoMD.app and clear caches
make uninstall
```

---

## Privacy & Security

- **Zero Telemetry:** No analytics, no crash reporters, no remote fonts, and no CDN scripts.
- **Strict Vault Sandboxing:** Every file operation in Rust is validated through `vault::safe_resolve` to block path traversal (`..`, absolute paths, symlink escapes). The async `vault-asset://` URI protocol serves only validated image formats from inside the active vault with ETag validation.
- **Safe OS Trash Deletion:** Deleting notes, folders, or orphan attachments moves them to the macOS Trash rather than permanently erasing them.
- **Plain-Text Local Ownership:** Zero vendor lock-in — your notes remain plain `.md` files forever.

## License

MIT — see [LICENSE](LICENSE).
