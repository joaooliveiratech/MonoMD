export interface FileNode {
  name: string;
  path: string;
  is_dir: boolean;
  children: FileNode[];
}

export interface NoteMeta {
  path: string;
  name: string;
  folder: string;
  outgoing_links: string[];
  tags: string[];
  word_count: number;
  frontmatter?: Record<string, string[]>;
  headings?: string[];
}

export interface BacklinkItem {
  source_path: string;
  source_name: string;
  line: number;
  snippet: string;
}

export interface UnlinkedMention {
  source_path: string;
  source_name: string;
  line: number;
  matched_text: string;
  snippet: string;
}

export interface RelatedNote {
  path: string;
  name: string;
  folder: string;
  score: number;
  shared_terms: string[];
  shared_tags: string[];
  already_linked: boolean;
}

export interface TaskItem {
  path: string;
  name: string;
  folder: string;
  line: number;
  text: string;
  done: boolean;
  tags: string[];
  due_date: string | null;
  recurrence?: string | null;
}

export interface SearchOptions {
  query: string;
  regex?: boolean;
  case_sensitive?: boolean;
  folder?: string | null;
  tag?: string | null;
  max_results?: number;
}

export interface ReplaceResult {
  files_updated: number;
  replacements: number;
  updated_paths: string[];
}

export interface OrphanAttachment {
  rel_path: string;
  file_name: string;
  size_bytes: number;
}

export interface NoteVersionEntry {
  full_hash: string;
  short_hash: string;
  message: string;
  date: string;
  author: string;
}

export interface HeadingItem {
  level: number;
  text: string;
  line: number;
}

export interface GraphNode {
  id: string;
  label: string;
  exists: boolean;
  link_count: number;
  tags: string[];
}

export interface GraphEdge {
  source: string;
  target: string;
}

export interface VaultIndex {
  revision: number;
  notes: NoteMeta[];
  backlinks: Record<string, BacklinkItem[]>;
  tags: Record<string, string[]>;
  graph_nodes: GraphNode[];
  graph_edges: GraphEdge[];
  assets: Record<string, string>;
}

export interface SearchMatch {
  path: string;
  name: string;
  line: number;
  snippet: string;
}

export interface SemanticSearchResult {
  available: boolean;
  matches: (SearchMatch & { score: number })[];
}

export type ImportItemKind = "note" | "canvas" | "table" | "attachment";

export interface ImportPreview {
  format: "obsidian" | "notion" | "markdown";
  destination: string;
  notes: number;
  tables: number;
  canvases: number;
  attachments: number;
  total_bytes: number;
  items: { source: string; target: string; kind: ImportItemKind }[];
  skipped: string[];
}

export interface ImportResult {
  destination: string;
  files_created: number;
  failures: string[];
}

export type EditorMode = "live" | "raw" | "preview";
export type ThemeMode =
  | "dark"
  | "oled"
  | "nord"
  | "catppuccin"
  | "dracula"
  | "solarized-dark"
  | "light"
  | "sepia";
export type EditorFontFamily = "sans" | "serif" | "mono";
export type FocusZone = "sidebar" | "editor" | "right";

export interface CloudProviderInfo {
  id: string;
  kind: string;
  name: string;
  root_path: string;
  available: boolean;
  is_active: boolean;
  suggested_vault_path: string;
  existing_vaults: string[];
}

export interface ActiveCloudStatus {
  is_cloud: boolean;
  provider_kind: string;
  provider_name: string;
  root_path: string | null;
  evicted_icloud_count: number;
}

export interface GitFileChange {
  status: string;
  path: string;
}

export interface GitCommitInfo {
  hash: string;
  message: string;
  date: string;
}

export interface GitStatus {
  git_available: boolean;
  git_version: string | null;
  is_repo: boolean;
  branch: string;
  remote_url: string | null;
  provider: string;
  has_remote: boolean;
  changed_files: GitFileChange[];
  ahead: number;
  behind: number;
  local_author_name: string | null;
  local_author_email: string | null;
  local_signing_key: string | null;
  recent_commits: GitCommitInfo[];
}

export interface GitSyncResult {
  committed: boolean;
  pushed: boolean;
  pulled: boolean;
  commit_hash: string | null;
  summary: string;
}

export interface RemoteRepoItem {
  name: string;
  full_name: string;
  url: string;
  is_private: boolean;
}

export interface GitAccountInfo {
  username: string;
  host: string;
  active: boolean;
  protocol: string | null;
}

export interface GitProviderAuth {
  provider: string;
  cli_installed: boolean;
  authenticated: boolean;
  username: string | null;
  protocol: string | null;
  author_name: string | null;
  author_email: string | null;
  signing_keys: string[];
  suggested_signing_key: string | null;
  accounts: GitAccountInfo[];
  repos: RemoteRepoItem[];
}

export interface GitSyncProfile {
  provider: string;
  username: string;
  host: string;
  authorName: string;
  authorEmail: string;
  signingKey?: string;
}

export interface GitSyncLogEntry {
  id: string;
  timestamp: string;
  action: "push" | "pull" | "commit" | "auto" | "create";
  status: "ok" | "error";
  summary: string;
  commitHash?: string | null;
  author?: string | null;
}

export type GitAutoSyncSchedule = "off" | "interval" | "daily" | "weekly";

export interface CloudSyncConfig {
  cloudSafeMode: boolean;
  cloudAutoSaveMs: number;
  watchExternalChanges: boolean;
}

export interface GitSyncConfig {
  schedule: GitAutoSyncSchedule;
  intervalMinutes: number;
  dailyTime: string;
  weeklyDay: number;
  weeklyTime: string;
  pullBeforePush: boolean;
  commitTemplate: string;
  defaultBranch: string;
  profile: GitSyncProfile | null;
}

export interface WritingDayActivity {
  date: string;
  notes_count: number;
  words: number;
}

export interface VaultNoteContentItem {
  path: string;
  name: string;
  content: string;
}

export type BookmarkItemKind = "note" | "heading" | "search" | "snippet";

export interface BookmarkItem {
  id: string;
  kind: BookmarkItemKind;
  title: string;
  groupId: string;
  path?: string;
  heading?: string;
  line?: number;
  query?: string;
  snippet?: string;
  createdAt: number;
}

export interface BookmarkGroup {
  id: string;
  name: string;
  collapsed?: boolean;
}
