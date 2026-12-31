# MonoMD — Features Guide

This guide covers MonoMD's core Second Brain workflows and power-user features in detail.

---

## 1. True Live Preview, Interactive Frontmatter & Inline Tables

- **Interactive YAML Frontmatter Editor:** In Live Preview, the top frontmatter card renders typed inline controls directly synced to your YAML block:
  - Checkboxes for booleans (`true` / `false`)
  - Date pickers (`<input type="date">`) for ISO dates and date keys (`date`, `created`, `updated`, `due`, `deadline`)
  - Editable chips with `+ tag` / `×` removal for `tags` and list fields (`aliases`, etc.)
  - Inline text inputs, per-row remove buttons, `+ Add property` with vault-wide key autocomplete, and a `YAML` button to edit raw YAML at any time.
- **Inline-Editable Markdown Tables:** Click any header or body cell in Live Preview to edit its content inline without collapsing the table into raw Markdown pipes. Hovering the table reveals `+ Row`, `+ Col`, and `MD` (raw Markdown) controls.
- **Smart Paste (URL Auto-Link & HTML → Markdown):** Pasting a URL over selected text automatically wraps it as `[selection](url)` (or updates the URL if a Markdown link is selected, supporting multi-cursor). Pasting rich HTML from browsers, Google Docs, Notion, or Slack converts headings, formatting, links, nested lists/checklists, code blocks, quotes, and GFM tables cleanly offline — while automatically bypassing code blocks, inline code, YAML frontmatter, and IDE snippets. Press `⌘⇧V` anytime to paste plain text (configurable under **Settings → Editor**).
- **Subtle Heading Syntax:** Heading `#` prefixes remain hidden while editing the heading text and only appear subtly when the caret touches the start of the line.
- **Footnotes (`[^1]`):** Inline footnote references (`[^1]`) and definitions (`[^1]: note text`) are styled in Live Preview and rendered in a dedicated footnote section at the bottom of Preview Mode.

---

## 2. 100% Offline Math / LaTeX (KaTeX)

Bundled **KaTeX** renders mathematical expressions completely offline (zero CDN or network requests):

```markdown
Inline energy equation: $E = mc^2$

$$
\int_0^1 x^2 \, dx = \frac{1}{3}
$$
```

- Supported in **Live Preview**, **Preview Mode**, and **Standalone HTML / PDF Export** (rendered with native MathML in exported HTML so files stay lightweight and self-contained).
- Automatically ignores currency values (`\$100`, `$ 50`) and prevents `*italic*` conflicts inside formulas.

---

## 3. Note, Section & Block Transclusion (`![[...]]`)

Standard image embeds (`![[diagram.png]]` or `![[photo.webp|480]]`) render images with lightbox zoom. When the target is a Markdown note, MonoMD renders an **inline transclusion card** in both **Live Preview** and **Preview Mode**:

```markdown
![[Architecture Overview]]
![[Architecture Overview#Core Principles]]
![[Architecture Overview#^key-insight]]
![[Architecture Overview#Core Principles|Design Tenets]]
```

- **Full-Note, Section (`#Heading`) & Block (`#^id`) Transclusion:** Extracts either the entire note body, a specific heading section, or a single block anchored with `^block-id`.
- **Direct Navigation:** Clicking `[[Note#^block-id]]` scrolls straight to the anchored block line.
- **Rich Hover Preview:** Hovering any `[[wikilink]]` displays a dynamically sized rich Markdown preview (supporting tables, images, callouts, lists, and code blocks) that closes with `Escape`.
- **Cycle Protection:** Nested transclusions inside an embedded note render as clickable wikilink chips to guarantee zero infinite recursion.

---

## 4. Unlinked Mentions, Bookmarks, Recent Notes & Quick Vault Switcher

- **Unlinked Mentions & Related Notes (Offline BM25):** The Backlinks dock automatically scans your in-RAM vault cache for unlinked mentions of the active note's title or frontmatter `aliases` (with 1-click **Link**) and discovers **Related Notes** in `< 2 ms` via offline BM25 textual similarity, shared tags, and graph co-citation — highlighting shared terms/tags with 1-click `[[Note]]` insertion.
- **Bookmarks & Recent Notes:** Star notes from the breadcrumb or file tree to pin them in the collapsible **Bookmarks** section. The Quick Switcher (`⌘P`) prioritizes Bookmarks and Recent Notes in its empty state, and the Empty Workspace screen shows vault stats, Daily Note shortcut, Bookmarks, and Recent Notes.
- **Drag-and-Drop File Tree & Tabs:** Drag notes or folders onto any folder (or the root) to move them while automatically rewriting `[[wikilinks]]` across the vault. Drag open tabs to reorder them, or use the tabs dropdown menu when many tabs are open.
- **Quick Vault Switcher:** Click the vault name in the sidebar to switch between recent local and cloud vaults in 1 click, open another folder, or jump to Cloud Vault settings.

---

## 5. Vault Tasks Aggregator & Daily Notes Mini-Calendar

- **Vault Tasks Aggregator (Agenda & Recurrence):** Open from the **Command Palette (`⌘K`)**, `⌘⇧A`, or the topbar **More (`···`)** menu. Aggregates every `- [ ]` / `- [x]` checklist item across the vault in RAM, extracts inline `#tags`, due dates (`📅 YYYY-MM-DD`, `due:YYYY-MM-DD`, `@due(YYYY-MM-DD)`), and recurrence rules (`🔁 every day/week/N weeks/month/year`, PT-BR `🔁 todo dia/toda semana/todo mês/a cada N dias`, or `repeat:daily|weekly|monthly|yearly`). Filter by **Agenda buckets** with live counts (**All dates**, **Overdue**, **Today**, **Next 7 days**, **No date**), status, folder, tag, or search text — with smart due-date sorting and semantic status colors. Completing a recurring task automatically inserts the next `[ ]` occurrence with its rolled-forward due date directly in the `.md` file!
- **Daily Notes Mini-Calendar:** Click the calendar button in the top bar to browse months, see dots on every day that already has a daily note, and click any date to open or create its daily note. Press `⌘⇧D` to jump straight to today's note.

---

## 6. Lightweight Dataview (`query` Blocks & Properties Table)

The Rust `VaultCache` parses YAML frontmatter properties (`status`, `priority`, `due`, `owner`, `type`, custom keys, inline arrays, and multi-line lists) across every `.md` file in your vault.

### Inline ```` ```query ```` Blocks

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

Supported directives: `tag:` / `tags:`, `folder:` / `from:`, `search:`, `<field>: <value>` (exact/substring, `a | b` OR, `!negation`, `<=` / `>=` / `<` / `>`), `sort:`, `columns:`, and `limit:`.

### Interactive Properties & Notes Table (`⌘⇧P`)

- Dynamic initial property filter + **multiple simultaneous property filters** (`+ Filter`).
- **Visible Columns Picker** to toggle any vault frontmatter property, `tags`, `folder`, or `words`.
- Full keyboard navigation (`ArrowUp` / `ArrowDown` + `Enter` to open, `Escape` to close) and 1-click **Copy ```` ```query ````**.

---

## 7. Advanced Search & Replace, Orphan Attachments & Git Version History

- **Advanced Global Search & Replace (`⌘⇧F`):** Sub-millisecond in-RAM search supporting **Structured Operators** (`tag:#work`, `folder:Projects`, `title:`, `heading:`, `status:active`, `has:open-task`, `is:orphan`, `"exact phrase"`, `-exclude`) with clickable operator chips and 1-click **Save Search to Bookmarks**, plus **Case-Sensitive (`Aa`)**, **Regular Expressions (`.*`)**, folder/tag filters, and vault-wide **Replace All** guarded by explicit confirmation.
- **Orphan Attachments Manager:** Open from the **Command Palette** or topbar **More** menu to inspect unreferenced images/attachments with thumbnails and file sizes, and move them individually or in bulk to macOS Trash.
- **Per-Note Git Version History:** In any Git-tracked vault, click the **History** icon in the breadcrumb (or run *Open Note Version History* from the Command Palette) to browse commits (`git log --follow`), inspect color-coded diffs, and restore any prior version in 1 click.

---

## 8. Focus / Typewriter Mode, Split View Sync Scroll & Keybinding Modes

- **Focus / Typewriter Mode (`⌘⇧Y`):** Keeps your active line vertically centered while smoothly dimming surrounding paragraphs, plus live estimated reading time (`~3 min`) in the status bar.
- **Split View Sync Scroll (`⌘⌥\`):** When the same note is open side by side (e.g., Live + Preview), a **Sync Scroll** toggle keeps both panes aligned proportionally.
- **Vim & Emacs Modes:** Choose **Default**, **Vim** (`@replit/codemirror-vim`, lazy-loaded on demand), or **Emacs** under **Settings → Editor**.

---

## 9. 100% Offline Export, Cloud Vaults & Git Sync

- **Offline Export (`⌘K` or File menu):** Export as **Standalone HTML** (themed, with Mermaid SVGs, MathML/KaTeX, transclusions, Dataview tables, and base64 images), **PDF (Native Print Dialog)**, or **Clean Markdown**.
- **Cloud Vaults & Git Sync (`⌘⇧G`):** Native detection for iCloud Drive, Google Drive, OneDrive, Dropbox, Box, Proton Drive, pCloud, MEGA, and Nextcloud; plus built-in Git Sync for GitHub, GitLab, Bitbucket, Codeberg, Gitea, or custom remotes with scheduled auto-sync.

---

## v0.6.0 Highlights

- **Edit Conflict Protection:** Every save checks that the file on disk is still the version you started from. If another app, a cloud client or a Git pull changed it, nothing is written: a side-by-side comparison opens with **Keep both** (the disk version goes to a `Note (conflict date time).md` copy), **Use my version** and **Use disk version**. If the app closes with an unresolved conflict, your text is saved to a conflict copy.
- **Kanban Board (`⌘⌥J`):** In **Notes** mode, columns come from the `status` property, or from any property with up to 12 distinct values. In **Tasks** mode, columns are To do, Doing (`#doing` or `#fazendo` on the task line) and Done. Move cards by dragging or with `⌥←` / `⌥→`; `Enter` opens the note.
- **Agenda (`⌘⌥A`):** Month grid with due tasks and daily notes, plus a side list for the selected day and overdue tasks. Drag a task to a day to change its due date, or double-click a day to open its daily note.
- **Smart Folders:** Click a saved search in the Bookmarks panel to expand it. Results follow the vault as it changes, and all search operators work.
- **Vault Health (`⌘⌥Y`):** Lists links that resolve to no note, alias or file, notes without any link (templates and daily notes are ignored), and notes that share a name.
- **Import from Obsidian or Notion:** Available in the File menu, the **More** menu and `⌘K`. The preview shows the detected format, the counts and the destination of each file. The import always goes to a new folder and never overwrites anything. For Notion, use an unzipped **Markdown & CSV** export: page IDs are removed, links become `[[wikilinks]]`, database rows get frontmatter properties, and each database becomes a table note.
- **Search by Meaning:** Turn on the sparkle toggle in Global Search (`⌘⇧F`). Notes are compared through the English and Portuguese word vectors that ship with macOS, so it works offline with nothing to download. It is a complement to text search, not a replacement: results are ranked by similarity of topic.

---

## v0.5.0 Highlights

- **Local Ego-Network Graph (1–3 Hops) & Advanced Filters:** Toggle between **Local** (1, 2, or 3 hops via BFS around the active note) and **Global** views directly in both the dock mini-graph and full modal (`⌘G`), plus **Hide Orphans** and **Folder** filters.
- **Full Frontmatter `aliases` & `[[Note#Heading]]` / `[[#^block-id]]` Autocomplete:** Frontmatter `aliases` now resolve across Quick Switcher (`⌘P`), wikilink clicks, and `[[` autocomplete; `[[Note#` completes indexed headings across the vault and `[[#^` completes live block anchors.
- **Atomic Note Refactoring ("Extract selection to new note"):** Select any text in the editor and run **Extract selection to new note…** from the Command Palette (`⌘K`) to create a linked atomic note and replace the selection with `[[New Note]]`.
- **Hierarchical Tag Tree & Global Tag Rename:** Nested `#parent/child` tags render as a collapsible tree in the Tags panel, with 1-click vault-wide tag renaming across YAML frontmatter and Markdown body (preserving code blocks and inline code).
- **Periodic Notes (Weekly & Monthly) & Daily Task Rollover:** Open or create Weekly (`YYYY-Www`) and Monthly (`YYYY-MM`) notes from `⌘K`; creating a new Daily Note automatically carries over unfinished `- [ ]` tasks from the most recent previous Daily Note.
- **Live Vim Mode Indicator:** Displays a color-coded `NORMAL` / `INSERT` / `VISUAL` / `REPLACE` badge in the status bar whenever Vim keybindings are enabled.
- **Security Hardening & Native Performance:** Strict offline-first Tauri CSP, hardened symlink/attachment/export sandboxing, native `notify` filesystem watcher for real-time external changes, cross-platform `trash` crate (replacing `osascript`), `O(Notes + Assets)` orphan attachment detection, and `O(log F)` cached code-block navigation.

---

## 10. Quick Capture, Local Canvas, Visual Table Editor, Flashcards, Grouped Bookmarks, Side-by-Side Diff & Writing Stats

- **Global Quick Capture (`⌘⇧Space`):** Native macOS global hotkey that opens a lightweight always-on-top floating capture window without focusing the main MonoMD window. Append bullets, tasks (`- [ ]`), or plain notes with optional timestamps directly to Today's Daily Note or `Inbox.md`.
- **Local JSON Canvas Spatial Board (`.canvas`):** Infinite 2D spatial canvas with pan, zoom, dot grid, **Snap-to-Grid**, **Multi-Selection** (`Shift+Click`, marquee box drag via `Shift+Drag` or Select Mode, `⌘A` select all), batch move/color/delete, **Align & Distribute** toolbar (`Left`, `Center`, `Top`, `Distribute X`), text cards, linked `.md` note cards with live excerpts, vault image cards, group containers, color coding, and Bezier arrow connections with **inline editable arrow labels** (double-click any arrow or click the toolbar label button) — stored in open JSON Canvas 1.0 format.
- **Visual Markdown Table Editor & Sorting:** `Tab` / `Shift+Tab` cell navigation (auto-adding rows at the end), quick row/column shortcuts (`⌥⇧↓`, `⌥⇧↑`, `⌥⇧→`, `⌥⇧←`, `⌥⇧⌫`), plus a floating Table Toolbar with 1-click alignment (left/center/right), numeric-aware column sorting (A→Z / Z→A), and pipe formatting.
- **100% Offline Spaced Repetition / Flashcards (`⌘⇧L`):** Automatically scans vault notes for `Question :: Answer`, bidirectional `Term ::: Definition`, and `#flashcard` blocks, running an interactive SM-2 review modal (`Space` to reveal, `1–4` to rate) persisted locally in `.monomd-flashcards.json`.
- **Grouped Bookmarks & Snippets Dock:** Dedicated keyboard-navigable **Bookmarks** dock module supporting custom groups for notes, specific headings (`[[Note#Section]]`), saved searches, and reusable text snippets/quotes.
- **Side-by-Side Git History Diff & Partial Restore (`⌘⌥G`):** `NoteHistoryModal` now offers a side-by-side comparator with word-level change highlights and per-hunk actions to copy an old snippet or restore just a single hunk into the current note.
- **Smart Block Links & Selection Refactor (`⌘⇧X`):** Extract selected text into a new `.md` note and replace the selection with `[[New Note]]` or `![[New Note]]` from the Selection Toolbar or Command Palette, plus 1-click `[[Note#^block-id]]` block link copying.
- **Offline Writing Statistics & Daily Goals (`⌘⌥S`):** Optional status bar word-goal progress indicator (`420 / 500 words`) and a 90-day consistency heatmap modal with current/longest streaks based on local Daily Notes and file modification times.
