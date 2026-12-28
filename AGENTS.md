# Agent Guidance — MonoMD

Read [`../AGENTS.md`](../AGENTS.md) before modifying this repository.

## Project Summary

**MonoMD** is a lightweight, keyboard-first desktop Markdown **Second Brain** editor built with **Tauri 2 (Rust)**, **React 19**, **TypeScript**, and **CodeMirror 6**. All notes are stored as plain local `.md` files inside any user-chosen folder (default: `~/Documents/MonoMD Vault`), with **Zero Telemetry** and **Zero Outbound Network Calls**.

## Architecture

```text
MonoMD/
├── src/                        # React 19 + TypeScript frontend
│   ├── App.tsx                 # Main workspace shell, tabs, split view, shortcuts, state persistence
│   ├── main.tsx                # Entry point
│   ├── styles.css              # Design tokens, 8 themes, 7 accents, editor & panel styles
│   ├── types.ts                # Shared TypeScript interfaces mirroring Rust IPC structs
│   ├── components/
│   │   ├── DockPanel.tsx       # Left/right configurable docks (tabs or stacked mode)
│   │   ├── GraphView.tsx       # Force-directed Canvas knowledge graph (local & global modal)
│   │   ├── QuickModal.tsx      # Quick Switcher, Command Palette, Global Search, Template Picker
│   │   ├── SettingsModal.tsx   # Appearance, typography, folders, layout, shortcuts, custom actions
│   │   └── WikilinkHoverPreview.tsx # Hover popover preview for [[wikilinks]]
│   ├── editor/
│   │   ├── MarkdownEditor.tsx  # CodeMirror 6 wrapper, multi-cursor, selection toolbar, image paste
│   │   ├── MarkdownPreview.tsx # Read-only rendered Markdown view (Preview mode)
│   │   ├── livePreview.ts      # Live Preview decorations, folding, autocomplete, slash commands
│   │   ├── codeUtils.ts        # Syntax highlighting & formatting helpers for code blocks
│   │   ├── mermaidRenderer.ts  # Offline Mermaid diagram renderer
│   │   └── previewCopy.ts      # Rich copy helpers for preview mode
│   ├── lib/
│   │   ├── vaultApi.ts         # Typed Tauri invoke() bridge to Rust backend
│   │   ├── settings.ts         # Settings schema, themes, shortcuts, workspace state persistence
│   │   ├── tabs.ts             # Tab ordering, pinning, and close logic
│   │   ├── templates.ts        # Daily note paths & smart {{variable}} expansion
│   │   ├── fuzzy.ts            # Fuzzy matcher for switcher, commands, and templates
│   │   └── vaultAssets.ts      # vault-asset:// URI resolution for local images
│   └── i18n/                   # Bilingual EN / PT-BR localization store & dictionaries
│
├── src-tauri/                  # Rust + Tauri 2 backend
│   ├── src/
│   │   ├── main.rs             # Binary entrypoint
│   │   ├── lib.rs              # Tauri IPC commands & app setup
│   │   ├── state.rs            # ActiveVault confinement, epoch-guarded VaultIndexState, watcher state
│   │   ├── menu.rs             # Bilingual native menus (EN / PT-BR)
│   │   ├── protocol.rs         # Async vault-asset:// protocol with ETag & size caps
│   │   ├── watcher.rs          # Debounced FS watcher with batch index updates
│   │   ├── util.rs             # Shared media allow-list, percent-decoding & PATH helpers
│   │   ├── vault.rs            # Safe filesystem operations, path traversal guards, OS Trash, attachments
│   │   ├── indexer.rs          # In-RAM VaultCache, wikilink/tag/frontmatter parser, graph & rename sync
│   │   ├── related.rs          # Offline BM25 + tag/graph related-notes engine
│   │   ├── search_query.rs     # Structured search operator parser & evaluator
│   │   ├── cloud.rs            # Cloud vault provider detection, migration & safe folder management
│   │   ├── git_sync.rs         # Git status, auth detection, sync & per-note commit history/diff
│   │   └── quick_capture.rs    # Global hotkey registration for Quick Capture floating window
│   ├── capabilities/           # Minimal Tauri v2 window & dialog permissions
│   ├── icons/                  # App icon assets (.icns, .png, .ico)
│   ├── Cargo.toml              # Rust crate manifest
│   └── tauri.conf.json         # Tauri bundle & window configuration
│
├── docs/                       # Detailed architecture, shortcuts, and feature documentation
├── img/                        # Logo and README screenshots (mocked data only)
├── Makefile                    # dev, test, build, install, uninstall targets
└── package.json                # Frontend dependencies and Vitest scripts
```

## Non-Negotiables

1. **Zero Telemetry & Offline-First**: Never add analytics, crash reporting, remote fonts, CDN scripts, or outbound network calls. Every feature (including Mermaid rendering and syntax highlighting) must work 100% offline.
2. **Strict Vault Sandboxing**: All filesystem operations in Rust must validate relative paths via `vault::safe_resolve` to reject path traversal (`..`, absolute paths, prefixes). The `vault-asset://` custom protocol must only serve validated image extensions inside the active vault.
3. **Plain-Text Local-First Data**: Notes remain standard `.md` files with no proprietary database lock-in. App state persists atomically (`state.json.tmp` → `state.json`) under the platform data directory (`com.joaooliveira.monomd`).
4. **Confirmation Guards for Destructive Actions**: Deleting notes or folders must require explicit confirmation. Renaming notes must refuse to overwrite existing files and automatically update `[[wikilinks]]` across the vault.
5. **Bilingual Parity (EN / PT-BR)**: Keep English and Portuguese strings in `src/i18n/locales/` and native menu items in `src-tauri/src/menu.rs` in sync. Never leave unused or missing translation keys (verified by `src/i18n/index.test.ts`).
6. **Keyboard-First UX**: Every primary workflow must be reachable without a mouse (Quick Switcher, Command Palette, Global Search, Graph, Split View, Zen Mode, customizable shortcuts).
7. **Semantic Versioning**: Keep `version` synchronized across `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, and `README.md` badges.
8. **Clean Install Invariant (macOS)**: Always install exclusively to `/Applications/MonoMD.app` via `make install`, terminating running instances, removing duplicates in `~/Applications/`, clearing caches, removing the local `.app` build bundle, and re-registering LaunchServices.
9. **Source-Only Releases**: Never attach compiled binaries, `.app` bundles, `.dmg`, or `.zip` archives to GitHub Releases. Releases consist strictly of Git tags, commits, and Markdown release notes.

## Engineering Invariants

1. **CodeMirror 6 Performance**: Keep Live Preview decorations incremental and avoid full-document re-parses or blocking synchronous IPC inside keystroke handlers.
2. **Frontmatter & Code Fence Hygiene**: `indexer.rs` must ignore wikilinks, tags, and headings inside fenced code blocks and inline code spans, while still indexing YAML frontmatter `tags` and wikilinks without polluting the heading outline.
3. **Zero Regression Testing**: Both frontend (`npm test` / Vitest) and backend (`cargo test`) test suites must pass with zero failures before finishing any change.
4. **Documentation Sync**: Whenever adding or modifying shortcuts, settings, themes, or Tauri commands, update `README.md` and the corresponding guide in `docs/`.

## Standard Commands

```bash
# Install frontend dependencies
npm install

# Run in development mode (Vite + Tauri)
make dev

# Run full test suite (Vitest + Rust cargo test)
make test

# Build release macOS .app bundle
make build

# Cleanly build and install /Applications/MonoMD.app
make install

# Uninstall /Applications/MonoMD.app and clear caches
make uninstall
```
