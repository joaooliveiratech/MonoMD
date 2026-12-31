# Keyboard Shortcuts Reference

All workspace and editor shortcuts in MonoMD can be customized under **Settings → Shortcuts** (`⌘,`).

---

## Workspace & Navigation

| Action | Default Shortcut (macOS) |
| :--- | :--- |
| Quick Switcher (Bookmarks, Recents & Create) | `⌘P` |
| Command Palette | `⌘K` |
| Global Vault Search & Replace (Regex / Case) | `⌘⇧F` |
| Properties / Notes Table (Dataview) | `⌘⇧P` |
| Toggle Focus / Typewriter Mode | `⌘⇧Y` |
| Toggle Zen Mode | `⌘⇧Z` |
| Toggle Preview / Edit Mode | `⌘E` |
| Toggle Live / Raw Mode | `⌘⇧E` |
| Toggle Split View (Side by Side) | `⌘⌥\` |
| Switch Split Pane Focus | `⌘⇧\` |
| Global Knowledge Graph | `⌘G` |
| Today's Daily Note | `⌘⇧D` |
| Insert Template | `⌘⇧T` |
| Toggle Left Dock | `⌘B` |
| Toggle Right Dock | `⌘⇧B` |
| Cycle Focus Zone (Left → Editor → Right) | `⌘\` |
| New Note | `⌘N` |
| New Folder | `⌘⇧N` |
| Rename Current Note (auto-updates wikilinks) | `⌘⇧R` |
| Bookmark / Unbookmark Current Note | `⌘⇧M` |
| Jump to Tab 1–8 / Last Tab (9) | `⌘1` – `⌘9` |
| Next / Previous Tab | `⌘⇧]` / `⌘⇧[` (or `⌃Tab` / `⌃⇧Tab`) |
| Pin / Unpin Active Tab | `⌘⌥P` |
| Close Active Tab | `⌘W` |
| Navigation History Back / Forward | `⌘[` / `⌘]` |
| Toggle Editor Full Width | `⌘⌥W` |
| Open Vault Tasks Aggregator | `⌘⇧A` |
| Open Kanban Board | `⌘⌥J` |
| Open Agenda | `⌘⌥A` |
| Check Vault Health | `⌘⌥Y` |
| Open Note Version History (Git Side-by-Side Diff) | `⌘⌥G` |
| Global Quick Capture Floating Window | `⌘⇧Space` |
| New Local Canvas Board (`.canvas`) | `⌘⌥N` |
| Canvas: Marquee Multi-Select / Toggle Node | `⇧ + Drag` / `⇧ + Click` |
| Canvas: Select All / Fit View / Edit Arrow Label | `⌘A` / `⌘0` / `Double-click arrow` |
| Open Flashcards Review (SM-2) | `⌘⌥F` |
| Extract Selection to New Note (`[[Note]]`) | `⌘⌥X` |
| Writing Statistics & Daily Goals (90-Day Heatmap) | `⌘⌥S` |
| Table Cell Next / Previous (inside Markdown table) | `Tab` / `⇧Tab` |
| Table Insert Row Below / Above / Col Right / Left | `⌥⇧↓` / `⌥⇧↑` / `⌥⇧→` / `⌥⇧←` |
| Git: Commit & Push | `⌘⇧G` |
| Open Vault… | `⌘O` |
| Keyboard Shortcuts Reference | `⌘/` |
| Settings | `⌘,` |

### Command Palette Power Actions (`⌘K`)
- **Open Vault Tasks Aggregator** — Global checklist view with direct toggle
- **Open Kanban Board** — Notes by property or tasks by stage (`⌥←` / `⌥→` moves the focused card)
- **Open Agenda** — Tasks by due date and daily notes (arrow keys change the day, `Enter` opens its daily note)
- **Check Vault Health** — Broken links, orphan notes and duplicate names
- **Import from Obsidian or Notion** — Preview, then import into a new folder
- **Search by Meaning** — Offline semantic search
- **Open Note Version History (Git)** — Per-note commit diffs & 1-click restore
- **Manage Orphan Attachments** — Find and move unreferenced images to Trash
- **Export as Standalone HTML / PDF / Clean Markdown**

---

## Formatting & Markdown Insertion

| Action | Default Shortcut |
| :--- | :--- |
| Bold (`**text**`) | `⌘⌥B` |
| Italic (`*text*`) | `⌘I` |
| Strikethrough (`~~text~~`) | `⌘⇧X` |
| Highlight (`==text==`) | `⌘⇧H` |
| Inline Code (`` `code` ``) | `⌘⇧C` |
| Code Block (```` ``` ````) | `⌘⌥C` |
| Insert Markdown Table | `⌘⌥T` |
| Wrap in Wikilink (`[[...]]`) | `⌘⌥L` |
| Insert Callout (`> [!NOTE]`) | `⌘⌥Q` |
| Toggle Checklist (`- [ ]`) | `⌘⌥K` |

---

## Multi-Cursor, Line Editing & Modal Keymaps

| Action | Default Shortcut |
| :--- | :--- |
| Select Next Occurrence | `⌘D` |
| Select All Occurrences | `⌘⇧L` |
| Add Cursor Above / Below | `⌘⌥↑` / `⌘⌥↓` |
| Delete Line | `⌘⇧K` |
| Move Line Up / Down | `⌥↑` / `⌥↓` |
| Copy Line Up / Down | `⇧⌥↑` / `⇧⌥↓` |
| Follow Wikilink / Block Ref (`#^id`) Under Cursor | `⌘↵` |
| Focus Floating Selection Toolbar | `⌘.` |
| Paste as Plain Text (bypass Smart Paste) | `⌘⇧V` |

### Optional Vim & Emacs Modes
Under **Settings → Editor → Editor Keybindings Mode**:
- **Default:** Standard macOS / CodeMirror 6 bindings.
- **Vim:** Full modal Vim emulation powered by `@replit/codemirror-vim` (loaded on demand).
- **Emacs:** Essential Emacs cursor & kill bindings (`Ctrl-A/E/F/B/N/P/D/K/V/G`, `Alt-F/B/D/V`).

---

## Slash Commands

Type `/` at the start of any line in Live or Raw mode:

| Command | Inserts |
| :--- | :--- |
| `/h1`, `/h2`, `/h3` | Heading 1–3 |
| `/todo` | Task checklist item (`- [ ] `) |
| `/quote` | Blockquote |
| `/callout` | Callout block (`> [!NOTE]`) |
| `/code` | Fenced code block |
| `/mermaid` | Offline Mermaid flowchart template |
| `/table` | Inline-editable Markdown table |
| `/hr` | Horizontal divider (`---`) |
| `/link` | Wikilink (`[[]]`) |
| `/embed` | Note / section / block transclusion (`![[]]`) |
| `/query` | Interactive Dataview `query` table block |
