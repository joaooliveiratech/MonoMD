# MonoMD — Features Guide

This guide covers MonoMD's core Second Brain workflows and power-user features in detail.

---

## 1. Focus / Typewriter Mode & Estimated Reading Time

MonoMD provides a distraction-free long-form writing workflow:

- **Dedicated Shortcut:** Press `⌘⇧Y` (customizable in **Settings → Shortcuts**) or click the Focus icon in the top bar.
- **Zen Mode Integration:** When in **Zen Mode** (`⌘⇧Z`), a floating **Focus / Typewriter** toggle appears in the top-right corner alongside the Exit Zen button.
- **How It Works:**
  - Keeps your active cursor line centered vertically in the editor viewport (with extra top/bottom scroll padding so even the first and last lines of a note can sit comfortably at eye level).
  - Smoothly dims paragraphs outside the active paragraph block (`opacity: 0.26`), while hovering any dimmed paragraph gently raises contrast for quick scanning.
- **Estimated Reading Time:** Automatically computes reading time at 200 WPM (`~3 min`) and displays it right next to the live word count in the bottom status bar.

---

## 2. Note & Section Transclusion (`![[...]]`)

Standard image embeds (`![[diagram.png]]` or `![[photo.webp|480]]`) continue to render images as before. When the target is a Markdown note instead of an image, MonoMD renders an **inline transclusion card** in both **Live Preview** and **Preview Mode**:

```markdown
![[Architecture Overview]]
![[Architecture Overview#Core Principles]]
![[Architecture Overview#Core Principles|Design Tenets]]
```

- **Full-Note Transclusion:** Strips leading YAML frontmatter and renders headings, lists, checklists, quotes, code blocks, wikilinks, and tags inline.
- **Section Transclusion (`#Heading`):** Extracts only the matching heading and all sub-content until the next heading of equal or higher level (ignoring headings inside fenced code blocks).
- **Quick Open & Edit:** Every transclusion card includes an **Open note** button (navigates directly to the source note) and an **Edit** button (reveals the raw `![[...]]` syntax).
- **Cycle Protection:** Nested transclusions inside an embedded note render as clickable wikilink chips to guarantee zero infinite recursion.
- **Backlinks & Graph:** Transcluded notes are automatically indexed by Rust as outgoing links and backlinks.

---

## 3. 100% Offline Export (HTML, PDF & Clean Markdown)

All export commands are available in the **Command Palette** (`⌘K`) and the native **File** menu:

| Format | What It Produces |
| :--- | :--- |
| **Standalone HTML** | Single self-contained `.html` file with your active MonoMD theme CSS variables, syntax-highlighted code blocks, inline rendered Mermaid `<svg>` diagrams, expanded note transclusions, rendered Dataview `query` tables, and base64-inlined local vault images. |
| **PDF (Native Print Dialog)** | Renders the exact same theme-styled HTML document (with print-optimized `@media print` pagination) into a hidden print frame and invokes macOS's native Print / Save as PDF sheet — 100% offline. |
| **Clean Markdown** | Strips YAML frontmatter, expands note transclusions inline, and converts `[[Target\|Alias]]` / `[[Target]]` wikilinks into clean, portable standard Markdown. |

---

## 4. Lightweight Dataview (`query` Blocks & Properties Table)

The Rust `VaultIndex` parses YAML frontmatter properties (`status`, `priority`, `due`, `owner`, `type`, custom keys, inline arrays, and multi-line lists) across every `.md` file in your vault.

### Inline ```` ```query ```` Blocks

Insert a ```` ```query ```` (or ```` ```dataview ````) fenced code block anywhere in a note, or type `/query` via Slash Commands:

````markdown
```query
tag: #roadmap
folder: Projects
status: active | review
priority: !low
due: <= 2026-12-31
sort: due asc
columns: status, priority, due, tags
limit: 25
```
````

Supported query directives:
- `tag:` / `tags:` — Match notes containing all listed tags (prefix-aware: `work` matches `work/release`).
- `folder:` / `from:` — Restrict to a folder and its subfolders.
- `search:` — Match text across note title, path, tags, or any frontmatter value.
- `<field>: <value>` — Filter any frontmatter key. Supports:
  - Exact / substring match: `status: active`
  - OR matching: `status: active | review`
  - Negation: `status: !done`
  - Comparisons (ideal for ISO dates): `due: <= 2026-12-31`, `due: >= 2026-01-01`, `<`, `>`
- `sort:` — Sort by `name`, `folder`, `words`, or any frontmatter field (`asc` or `desc`).
- `columns:` — Choose which columns to display (defaults to auto-detected frontmatter properties + tags).
- `limit:` — Maximum rows to display (default `100`, max `500`).

### Interactive Properties & Notes Table (`⌘⇧P`)

Press `⌘⇧P` (or click the table icon in the top bar) to open the full-vault filterable table:
- Filter live by search query, folder, tag, or any frontmatter property/value.
- Click any column header to sort ascending or descending.
- Click any row to open the note immediately.
- Click **Copy ```` ```query ````** to copy your active filter combination as a ready-to-paste `query` block.

---

## 5. Cloud Vaults & Git Sync

- **Cloud Vaults:** Automatically detects local sync folders for **iCloud Drive, Google Drive, OneDrive, Dropbox, Box, Proton Drive, pCloud, MEGA, and Nextcloud**, with guided migration, atomic writes, and external file-change watching.
- **Git Sync (`⌘⇧G`):** Works with **GitHub, GitLab, Bitbucket, Codeberg, Gitea**, or any custom Git remote. Supports account switching, one-click private repo creation, manual Commit & Push, and scheduled auto-sync (interval, daily, or weekly).
