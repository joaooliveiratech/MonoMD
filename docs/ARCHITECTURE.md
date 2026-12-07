# MonoMD — Architecture

MonoMD is built on **Tauri 2 (Rust)** for native desktop performance and sandboxed filesystem access, paired with **React 19**, **TypeScript**, and **CodeMirror 6** for a responsive, extensible Markdown editing experience.

---

## High-Level Structure

```text
MonoMD/
├── src/                        # React 19 + TypeScript frontend
│   ├── App.tsx                 # Workspace shell, tabs, split view, shortcuts, export & state persistence
│   ├── styles.css              # Design tokens, 8 themes, 7 accents, focus mode, transclusion & dataview UI
│   ├── types.ts                # TypeScript interfaces mirroring Rust IPC structs
│   ├── components/
│   │   ├── DockPanel.tsx       # Left/right configurable docks (Files, Tags, Backlinks, Outline, Graph)
│   │   ├── GraphView.tsx       # Force-directed HTML5 Canvas knowledge graph
│   │   ├── PropertiesTableModal.tsx # Interactive Dataview / Properties table modal
│   │   ├── QuickModal.tsx      # Quick Switcher, Command Palette, Global Search, Template Picker
│   │   ├── SettingsModal.tsx   # Appearance, typography, folders, layout, shortcuts, cloud & git sync
│   │   ├── SyncSettingsTabs.tsx# Cloud Vault & Git Sync configuration panels
│   │   ├── GitCommitModal.tsx  # Commit, push, pull & sync history modal
│   │   └── WikilinkHoverPreview.tsx # Hover preview popover for [[wikilinks]]
│   ├── editor/
│   │   ├── MarkdownEditor.tsx  # CodeMirror 6 wrapper, multi-cursor, selection toolbar, image paste
│   │   ├── MarkdownPreview.tsx # Read-only rendered view (Mermaid, Transclusion, Query blocks)
│   │   ├── livePreview.ts      # Incremental Live Preview decorations, widgets, folding, autocomplete
│   │   ├── focusMode.ts        # Focus / Typewriter centering, paragraph dimming, reading time
│   │   ├── codeUtils.ts        # Offline syntax highlighting & code formatting helpers
│   │   ├── mermaidRenderer.ts  # Offline Mermaid diagram-to-SVG renderer
│   │   └── previewCopy.ts      # Clean rich-text & plain-text copy helpers
│   ├── lib/
│   │   ├── dataview.ts         # Query block parser & VaultIndex filter/sort execution engine
│   │   ├── transclusion.ts     # Note/section extraction & safe inline Markdown rendering
│   │   ├── exportNote.ts       # Offline standalone HTML, native Print-to-PDF, and Clean Markdown export
│   │   ├── vaultApi.ts         # Typed Tauri invoke() IPC bridge
│   │   ├── settings.ts         # Settings schema, themes, shortcuts, workspace persistence
│   │   ├── tabs.ts             # Tab ordering, pinning & close logic
│   │   ├── templates.ts        # Daily note paths & {{variable}} expansion
│   │   ├── fuzzy.ts            # Fuzzy matcher for switcher, commands, and templates
│   │   └── vaultAssets.ts      # vault-asset:// URI resolution for local images
│   └── i18n/                   # Bilingual EN / PT-BR localization dictionaries & parity tests
│
└── src-tauri/                  # Rust + Tauri 2 backend
    └── src/
        ├── lib.rs              # Tauri IPC commands, native menu, vault-asset:// URI protocol, export I/O
        ├── vault.rs            # Sandboxed filesystem I/O, path traversal guards, atomic writes, attachments
        ├── indexer.rs          # Vault walker, frontmatter/wikilink/tag/heading parser, backlinks & graph
        ├── cloud.rs            # Cloud drive detection & safe vault migration
        └── git_sync.rs         # Local/remote Git orchestration & provider CLI detection
```

---

## Core Engineering Invariants

1. **Zero Telemetry & 100% Offline:** No analytics, remote fonts, CDN scripts, or outbound telemetry calls. Mermaid diagrams, syntax highlighting, Dataview queries, transclusions, and HTML/PDF exports execute completely locally.
2. **Vault Sandboxing (`vault::safe_resolve`):** Every vault-relative path passed from the frontend is canonicalized and verified to remain strictly inside the active vault root, rejecting `..` traversal, absolute paths, and symlink escapes.
3. **Custom `vault-asset://` Protocol:** Local vault images are served directly from Rust with strict extension allow-listing (`png`, `jpg`, `jpeg`, `gif`, `webp`, `svg`, `avif`, `bmp`, `ico`), never exposing arbitrary filesystem paths to the WebView.
4. **Atomic Persistence:** Both Markdown notes and application state (`state.json.tmp` → `state.json`) use atomic write-and-rename semantics to prevent partial writes or corruption during cloud sync.
5. **Incremental Editor Performance:** CodeMirror 6 Live Preview caches block descriptors (`blockLivePreviewField`) so cursor movement never re-scans the document, and Focus Mode decorates only `view.visibleRanges`.
6. **Bilingual Parity:** Automated Vitest tests (`src/i18n/index.test.ts`) enforce 100% key parity between English (`en`) and Brazilian Portuguese (`pt`) dictionaries.
