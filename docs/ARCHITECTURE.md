# MonoMD — Architecture

MonoMD is built on **Tauri 2 (Rust)** for native desktop performance and sandboxed filesystem access, paired with **React 19**, **TypeScript**, and **CodeMirror 6** for a fast, extensible, 100% offline Markdown editing experience.

---

## High-Level Structure

```text
MonoMD/
├── src/                           # React 19 + TypeScript frontend
│   ├── App.tsx                    # Workspace shell, tabs, split view + sync scroll, shortcuts, persistence
│   ├── styles.css                 # Modular stylesheet entry point
│   ├── styles/
│   │   ├── tokens.css             # Design scale tokens, 8 themes, 7 accents, scrollbars
│   │   ├── layout.css             # Topbar, tabs, docks, bookmarks, breadcrumbs, empty state, vault switcher
│   │   ├── editor.css             # CodeMirror 6, Live Preview, interactive frontmatter/tables, KaTeX, footnotes
│   │   ├── modals.css             # QuickModal, PropertiesTable, Tasks, NoteHistory, Orphans, Calendar, Graph
│   │   └── sync.css               # Cloud/Git Sync UI, motion, contrast & accessible focus rings
│   ├── types.ts                   # TypeScript interfaces mirroring Rust IPC structs
│   ├── markdown/
│   │   ├── html.ts                # Shared HTML escaping, URL trimming & note-key normalization
│   │   └── structure.ts           # Shared fence, frontmatter, GFM table & heading parsers
│   ├── hooks/
│   │   ├── useVaultData.ts        # File tree + vault index state, revision-aware refresh scheduling
│   │   └── useDismissiblePopover.ts # Reusable outside-click + Escape dismissal hook
│   ├── components/
│   │   ├── ui/ModalShell.tsx      # Accessible modal backdrop/dialog with Escape & focus restoration
│   │   ├── DockPanel.tsx          # Configurable docks, Quick Vault Switcher, DnD tree, Bookmarks, Unlinked Mentions
│   │   ├── GraphView.tsx          # Spatial-hashed O(N) Canvas graph with ambient motion, magnetism & edge pulses
│   │   ├── QuickModal.tsx         # Quick Switcher (Bookmarks/Recents), Command Palette, Regex Search & Replace
│   │   ├── PropertiesTableModal.tsx # Multi-filter Dataview table with column picker & keyboard navigation
│   │   ├── TasksModal.tsx         # Global vault tasks aggregator with direct 1-click checkbox toggle
│   │   ├── KanbanModal.tsx        # Board of notes by property or tasks by stage
│   │   ├── AgendaModal.tsx        # Month calendar with due tasks, overdue list & daily notes
│   │   ├── VaultHealthModal.tsx   # Broken links, orphan notes & duplicate names
│   │   ├── ImportModal.tsx        # Obsidian / Notion / Markdown import with preview
│   │   ├── ConflictModal.tsx      # Side-by-side resolution when a note changed on disk
│   │   ├── SideBySideDiff.tsx     # Shared diff view for history and conflicts
│   │   ├── SavedSearchResults.tsx # Live results of a smart folder
│   │   ├── DailyCalendarPopover.tsx # Monthly mini-calendar popover for Daily Notes
│   │   ├── NoteHistoryModal.tsx   # Per-note Git commit history, visual diff & 1-click restore
│   │   ├── OrphanAttachmentsModal.tsx # Unreferenced vault asset manager with OS Trash cleanup
│   │   ├── SettingsModal.tsx      # Appearance, typography, editor keymap (Default/Vim/Emacs), folders, shortcuts
│   │   ├── SyncSettingsTabs.tsx   # Cloud Vault & Git Sync configuration panels
│   │   ├── GitCommitModal.tsx     # Commit, push, pull & sync history modal
│   │   └── WikilinkHoverPreview.tsx # Rich Markdown hover preview popover for [[wikilinks]]
│   ├── editor/
│   │   ├── MarkdownEditor.tsx     # CodeMirror 6 wrapper, dynamic Vim/Emacs compartment, scroll sync, multi-cursor
│   │   ├── MarkdownPreview.tsx    # Memoized read-only view (KaTeX, Mermaid, Transclusion, Query, Footnotes)
│   │   ├── livePreview.ts         # Single-pass block & inline Live Preview, interactive frontmatter & tables
│   │   ├── codeLanguages.ts       # Curated lazy CodeMirror syntax modes for fenced code blocks
│   │   ├── keybindingModes.ts     # Lazy-loaded Vim (@replit/codemirror-vim) & native Emacs keymaps
│   │   ├── mathRenderer.ts        # 100% offline cached KaTeX renderer
│   │   ├── focusMode.ts           # Focus / Typewriter centering, paragraph dimming, reading time
│   │   ├── codeUtils.ts           # Offline syntax highlighting & code formatting helpers
│   │   ├── mermaidRenderer.ts     # Lazy-loaded offline Mermaid diagram-to-SVG renderer
│   │   ├── previewCopy.ts         # Clean rich-text & plain-text copy helpers
│   │   └── smartPaste.ts          # Offline Smart Paste (URL-over-selection wrap & HTML → Markdown)
│   ├── lib/
│   │   ├── paths.ts               # Path normalization, display names, folder sorting & O(1) note lookup
│   │   ├── dates.ts               # Local YYYY-MM-DD / HH:MM, bytes & locale date-time formatters
│   │   ├── ids.ts                 # Collision-resistant IDs & FNV-1a 32-bit hashing
│   │   ├── storageKeys.ts         # Centralized localStorage key registry
│   │   ├── frontmatter.ts         # Typed YAML frontmatter inference & safe serializer
│   │   ├── saveQueue.ts           # Ordered saves, pending edits & conflict detection
│   │   ├── kanban.ts / agenda.ts / taskLine.ts # Board columns, calendar days & task line edits
│   │   ├── vaultHealth.ts         # Broken link, orphan & duplicate checks over the index
│   │   ├── dataview.ts            # Query block parser & VaultIndex filter/sort execution engine
│   │   ├── transclusion.ts        # Note, heading (#Heading) & block (#^id) extraction & rendering
│   │   ├── exportNote.ts          # Lazy-loaded standalone HTML, Print-to-PDF & Clean Markdown export
│   │   ├── vaultApi.ts            # Typed Tauri invoke() IPC bridge
│   │   ├── settings.ts            # Settings schema, themes, shortcuts, workspace persistence
│   │   ├── tabs.ts                # Tab ordering, pinning & close logic
│   │   ├── templates.ts           # Daily note paths & {{variable}} expansion
│   │   ├── fuzzy.ts               # Fuzzy matcher for switcher, commands, and templates
│   │   └── vaultAssets.ts         # vault-asset:// URI resolution for local images
│   └── i18n/                      # Bilingual EN / PT-BR localization dictionaries & parity tests
│
└── src-tauri/                     # Rust + Tauri 2 backend (release LTO + strip)
    └── src/
        ├── lib.rs             # App builder, plugin setup and command registration
        ├── state.rs           # VaultSession: active vault confinement, epoch-guarded index, self-writes, watcher
        ├── commands/          # Thin async IPC commands grouped by area (vault, notes, search, tasks, git, cloud, ...)
        ├── index/             # In-RAM VaultCache: parallel build, incremental updates, parser, search, tags, tasks, links, related notes
        ├── import/            # Obsidian / Notion import: plan, naming, link & table conversion, create-only writes
        ├── semantic/          # Offline search by meaning: note chunks, language detection, macOS word vectors, ranking
        ├── vault/             # Safe filesystem operations: path guards, atomic writes, tree, attachments, OS Trash
        ├── git/               # Git status, auth detection, sync with conflict rollback, per-note history
        ├── platform/          # OS integration: menus, watcher, vault-asset protocol, cloud folders, quick capture
        └── util/              # Shared media allow-list, percent-decoding, local dates and PATH helpers
```

---

## Core Engineering & Performance Invariants

1. **Zero Telemetry & 100% Offline:** No analytics, remote fonts, CDN scripts, or outbound telemetry calls. KaTeX math, Mermaid diagrams, syntax highlighting, Dataview queries, transclusions, and HTML/PDF exports execute completely locally.
2. **In-RAM `VaultCache` (`RwLock<Option<VaultCache>>`):** Note saves, creations, deletions, task toggles, and mention linkings update the cached index incrementally in RAM without full-disk re-walks. Global search, regex search, unlinked mentions, task aggregation, and orphan detection run directly in RAM (`< 1 ms`).
3. **Vault Sandboxing (`vault::safe_resolve`):** Every vault-relative path passed from the frontend is canonicalized and verified to remain strictly inside the active vault root, rejecting `..` traversal, absolute paths, and symlink escapes.
4. **Async `vault-asset://` Protocol with ETag Validation:** Local vault images are served asynchronously via `register_asynchronous_uri_scheme_protocol` + `spawn_blocking` with strict image extension allow-listing and `ETag` / `304 Not Modified` validation so overwritten images never serve stale cache.
5. **Safe Deletion & Atomic Persistence:** Notes and application state (`state.json.tmp` → `state.json`) use atomic write-and-rename semantics. Deleting notes, folders, or orphan attachments moves them safely to OS Trash via the native `trash` crate and fails explicitly rather than silently falling back to permanent deletion.
6. **Conflict-Aware Saves:** `save_note_file` receives the contents the editor started from. If the file on disk matches none of them, nothing is written and the disk version is returned to the UI. The check and the atomic rename are separate steps, so a write by another process in that short interval is not detected.
7. **CodeMirror 6 & React Performance:** Single-pass document structure & block parsing in `livePreview.ts`, `eq()` on all widgets, ref-stabilized IPC callbacks, `React.memo` on preview blocks, `React.lazy` on heavy modals/views, and Vite `manualChunks`.
8. **Bilingual Parity & Theme Contrast:** Automated Vitest suites enforce 100% EN/PT-BR key parity (`src/i18n/index.test.ts`) and WCAG contrast ratios across all 8 themes (`src/lib/themeContrast.test.ts`).
