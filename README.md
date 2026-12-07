<p align="center">
  <img src="img/logo.png" alt="MonoMD Logo" width="128" />
</p>

<h1 align="center">MonoMD</h1>

<p align="center">
  <strong>Lightweight, Keyboard-First Second Brain Markdown Editor</strong><br />
  Built with <strong>Tauri 2 (Rust)</strong>, <strong>React 19</strong>, <strong>TypeScript</strong>, and <strong>CodeMirror 6</strong> — plain local <code>.md</code> files, <strong>100% offline</strong>, and <strong>Zero Telemetry</strong>.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v0.3.0-brightgreen?style=flat-square" alt="Version v0.3.0" />
  <img src="https://img.shields.io/badge/platform-macOS-blue?style=flat-square&logo=apple" alt="macOS" />
  <img src="https://img.shields.io/badge/tauri-2.5-24C8D8?style=flat-square&logo=tauri" alt="Tauri 2.5" />
  <img src="https://img.shields.io/badge/rust-backend-orange?style=flat-square&logo=rust" alt="Rust Backend" />
  <img src="https://img.shields.io/badge/tests-63%20passed-brightgreen?style=flat-square" alt="63 Tests Passed" />
  <img src="https://img.shields.io/badge/telemetry-zero-success?style=flat-square" alt="Zero Telemetry" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-lightgrey?style=flat-square" alt="MIT License" /></a>
</p>

<p align="center">
  <img src="img/demo.gif" alt="MonoMD Interactive Walkthrough" width="900" />
</p>

---

## Overview

**MonoMD** is a fast, distraction-free desktop Markdown **Second Brain** designed for people who want the power of linked knowledge graphs, live transclusions, Dataview-style tables, and offline Mermaid diagrams — without bloated Electron runtimes, proprietary databases, or cloud lock-in.

All notes live as standard `.md` files inside any folder on your machine (or any local cloud-synced folder such as iCloud Drive, Dropbox, Google Drive, OneDrive, or a Git repository).

---

## Key Features

### Live Preview, Raw Markdown & Read-Only Preview
- **Three Seamless Modes (`⌘E` / `⌘⇧E`):** Switch instantly between editable **Live Preview** (syntax reveals only on the active caret), **Raw Markdown**, and **Read-Only Preview**.
- **Rich Offline Rendering:** YAML Frontmatter property cards, collapsible headings, interactive checklists, syntax-highlighted code blocks with built-in formatter, callouts (`[!NOTE]`, `[!TIP]`, `[!WARNING]`, etc.), tables, local image lightbox, and **100% offline Mermaid diagrams**.
- **Configurable Docks & Split View (`⌘⌥\`):** Rearrange Files, Tags, Backlinks, Outgoing Links, Outline, and Local Graph across left/right docks in tabbed or stacked layouts.

<p align="center">
  <img src="img/workspace-overview.png" alt="MonoMD Workspace Overview" width="900" />
</p>

### Note & Section Transclusion (`![[Note]]` & `![[Note#Section]]`)
- Embed entire notes or targeted heading sections inline using standard Obsidian-compatible syntax (`![[Architecture Overview#Core Principles]]`).
- Renders formatted Markdown inline in both **Live Preview** and **Preview Mode** with a one-click **Open note** button and automatic recursion/cycle protection.
- Transcluded notes automatically participate in backlinks and the knowledge graph.

### Lightweight Dataview (`query` Blocks & Properties Table)
- Powered by the Rust `VaultIndex`, which indexes every note's YAML frontmatter (`status`, `priority`, `due`, `owner`, custom fields), `#tags`, folders, and word counts.
- **Inline `query` Code Blocks:** Drop a ```` ```query ```` block inside any note to render a live, clickable table filtered by tag, folder, search text, or frontmatter properties (supporting `<=`, `>=`, `!negation`, and `a | b` OR conditions).
- **Properties & Notes Table Modal (`⌘⇧P`):** Filter, sort, and search every note in your vault from a single interactive table — with a one-click **Copy ```` ```query ````** button to embed your active filter into any note.

<p align="center">
  <img src="img/transclusion-dataview.png" alt="Note Transclusion and Live Preview" width="900" />
</p>

<p align="center">
  <img src="img/properties-table.png" alt="Properties and Notes Dataview Table" width="900" />
</p>

### Focus / Typewriter Mode & Reading Time
- **Focus / Typewriter Mode (`⌘⇧Y`):** Keeps your active line vertically centered on screen while smoothly dimming surrounding paragraphs so you stay locked into your current thought. Available both standalone and directly from the **Zen Mode (`⌘⇧Z`)** floating bar.
- **Live Reading Time:** Displays estimated reading time (`~3 min`) alongside word count in the status bar.

<p align="center">
  <img src="img/focus-zen-mode.png" alt="Zen Mode with Focus and Typewriter Mode" width="900" />
</p>

### 100% Offline Export (HTML, PDF & Clean Markdown)
- Trigger from the **Command Palette (`⌘K`)** or **File** menu:
  - **Export as Standalone HTML:** Single self-contained `.html` file preserving your active theme CSS tokens, syntax-highlighted code blocks, rendered inline Mermaid SVGs, expanded transclusions, Dataview tables, and base64-inlined vault images.
  - **Export as PDF (Native Print Dialog):** Sends the rendered theme-styled document directly to macOS's native Print / Save as PDF dialog — zero external headless browsers or network calls.
  - **Export as Clean Markdown:** Strips YAML frontmatter, expands note transclusions inline, and resolves `[[wikilinks]]` to clean, portable Markdown ready for publishing.

### Second Brain Graph, Cloud Vaults & Git Sync
- **Force-Directed Knowledge Graph (`⌘G`):** Interactive Canvas graph (both local dock and full-screen modal) with node search, tag filtering, and ghost-node creation.
- **Cloud-Safe Storage & Git Sync (`⌘⇧G`):** Native detection for iCloud Drive, Google Drive, OneDrive, Dropbox, Proton Drive, Nextcloud, and built-in Git Sync (GitHub, GitLab, Bitbucket, Codeberg, Gitea, or custom remotes) with scheduled auto-sync.
- **8 Built-in Themes & 7 Accents:** Midnight, Obsidian Pitch, Nord, Catppuccin Mocha, Dracula, Solarized Dark, Paper, and Sepia — plus full **English & Brazilian Portuguese** localization.

<p align="center">
  <img src="img/knowledge-graph.png" alt="Global Force-Directed Knowledge Graph" width="900" />
</p>

---

## Essential Shortcuts

| Action | Shortcut |
| :--- | :--- |
| Quick Switcher | `⌘P` |
| Command Palette | `⌘K` |
| Global Vault Search | `⌘⇧F` |
| Properties / Notes Table (Dataview) | `⌘⇧P` |
| Toggle Focus / Typewriter Mode | `⌘⇧Y` |
| Toggle Zen Mode | `⌘⇧Z` |
| Toggle Live / Preview Mode | `⌘E` |
| Toggle Live / Raw Mode | `⌘⇧E` |
| Global Knowledge Graph | `⌘G` |
| Split View (Side by Side) | `⌘⌥\` |
| Today's Daily Note | `⌘⇧D` |
| Git: Commit & Push | `⌘⇧G` |
| Settings | `⌘,` |

See [docs/SHORTCUTS.md](docs/SHORTCUTS.md) for the complete reference including multi-cursor editing, formatting shortcuts, custom snippets, and `/` slash commands.

---

## Documentation

- [Features Guide](docs/FEATURES.md) — Detailed walkthrough of Transclusion, Dataview `query` syntax, Offline Export, Focus/Typewriter Mode, Cloud Vaults, and Git Sync.
- [Keyboard Shortcuts](docs/SHORTCUTS.md) — Complete workspace, editor, multi-cursor, and slash command reference.
- [Architecture](docs/ARCHITECTURE.md) — Rust Tauri 2 backend, `VaultIndex`, `vault-asset://` sandboxing, CodeMirror 6 extensions, and privacy invariants.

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

# Run full test suite (48 Vitest + 15 Rust Cargo tests)
make test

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
- **Strict Vault Sandboxing:** Every file operation in Rust is validated through `vault::safe_resolve` to block path traversal (`..`, absolute paths, symlink escapes). The custom `vault-asset://` URI protocol serves only validated image formats from inside the active vault.
- **Plain-Text Local Ownership:** Zero vendor lock-in — your notes remain plain `.md` files forever.

## License

MIT — see [LICENSE](LICENSE).
