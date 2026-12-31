import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { getLanguage, t } from "../i18n";
import { createOrderedSaver, type SaveOutcome } from "./saveQueue";
import type {
  ActiveCloudStatus,
  CloudProviderInfo,
  FileNode,
  GitProviderAuth,
  GitStatus,
  GitSyncResult,
  ImportPreview,
  ImportResult,
  NoteVersionEntry,
  OrphanAttachment,
  RelatedNote,
  ReplaceResult,
  SearchMatch,
  SearchOptions,
  SemanticSearchResult,
  TaskItem,
  UnlinkedMention,
  VaultIndex,
  VaultNoteContentItem,
  WritingDayActivity,
} from "../types";

export const isTauri = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function pickVaultFolder(): Promise<string | null> {
  if (!isTauri()) return null;
  const selected = await open({
    directory: true,
    multiple: false,
    title: t("lib.vault.pickTitle"),
  });
  return typeof selected === "string" ? selected : null;
}

export async function getDefaultVault(): Promise<string> {
  return invoke<string>("get_default_vault", { lang: getLanguage() });
}

export async function openVault(vaultPath: string): Promise<string> {
  return invoke<string>("open_vault", { vaultPath, lang: getLanguage() });
}

export async function getFileTree(vaultPath: string): Promise<FileNode[]> {
  return invoke<FileNode[]>("get_file_tree", { vaultPath });
}

export async function getVaultIndex(
  vaultPath: string,
  knownRevision?: number
): Promise<VaultIndex | null> {
  return invoke<VaultIndex | null>("get_vault_index", {
    vaultPath,
    knownRevision: knownRevision ?? null,
  });
}

export async function readNoteFile(vaultPath: string, relPath: string): Promise<string> {
  return invoke<string>("read_note_file", { vaultPath, relPath });
}

export const saveNoteFile = createOrderedSaver(({ vaultPath, relPath, content }, expected) =>
  invoke<SaveOutcome>("save_note_file", { vaultPath, relPath, content, expected })
);

export async function pickImportFolder(): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: t("import.pickTitle"),
  });
  return typeof selected === "string" ? selected : null;
}

export async function previewImport(
  vaultPath: string,
  sourcePath: string
): Promise<ImportPreview> {
  return invoke<ImportPreview>("preview_import", { vaultPath, sourcePath });
}

export async function runImport(
  vaultPath: string,
  sourcePath: string,
  destination: string
): Promise<ImportResult> {
  return invoke<ImportResult>("run_import", { vaultPath, sourcePath, destination });
}

export async function semanticSearch(
  vaultPath: string,
  query: string
): Promise<SemanticSearchResult> {
  return invoke<SemanticSearchResult>("semantic_search", { vaultPath, query, limit: null });
}

export async function setMenuLanguage(lang: string): Promise<void> {
  if (!isTauri()) return;
  return invoke<void>("set_menu_language", { lang });
}

export async function getNoteMtime(vaultPath: string, relPath: string): Promise<number> {
  return invoke<number>("get_note_mtime", { vaultPath, relPath });
}

export async function createNoteFile(
  vaultPath: string,
  relPath: string,
  initialContent?: string
): Promise<string> {
  return invoke<string>("create_note_file", {
    vaultPath,
    relPath,
    initialContent: initialContent ?? null,
  });
}

export async function createVaultFolder(vaultPath: string, relPath: string): Promise<void> {
  return invoke<void>("create_vault_folder", { vaultPath, relPath });
}

export async function renameVaultEntry(
  vaultPath: string,
  oldRel: string,
  newRel: string
): Promise<string> {
  return invoke<string>("rename_vault_entry", { vaultPath, oldRel, newRel });
}

export async function deleteVaultEntry(vaultPath: string, relPath: string): Promise<void> {
  return invoke<void>("delete_vault_entry", { vaultPath, relPath });
}

export async function findUnlinkedMentions(
  vaultPath: string,
  targetPath: string
): Promise<UnlinkedMention[]> {
  return invoke<UnlinkedMention[]>("find_unlinked_mentions", { vaultPath, targetPath });
}

export async function findRelatedNotes(
  vaultPath: string,
  targetPath: string,
  limit = 8
): Promise<RelatedNote[]> {
  return invoke<RelatedNote[]>("find_related_notes", {
    vaultPath,
    targetPath,
    limit,
  });
}

export async function linkUnlinkedMention(
  vaultPath: string,
  sourcePath: string,
  line: number,
  matchedText: string,
  targetName: string
): Promise<void> {
  return invoke<void>("link_unlinked_mention", {
    vaultPath,
    sourcePath,
    line,
    matchedText,
    targetName,
  });
}

export async function listVaultTasks(vaultPath: string): Promise<TaskItem[]> {
  return invoke<TaskItem[]>("list_vault_tasks", { vaultPath });
}

export async function toggleVaultTask(
  vaultPath: string,
  relPath: string,
  line: number
): Promise<string> {
  return invoke<string>("toggle_vault_task", { vaultPath, relPath, line });
}

export async function searchVaultAdvanced(
  vaultPath: string,
  options: SearchOptions
): Promise<SearchMatch[]> {
  return invoke<SearchMatch[]>("search_vault_advanced", { vaultPath, options });
}

export async function replaceInVault(
  vaultPath: string,
  options: SearchOptions,
  replacement: string
): Promise<ReplaceResult> {
  return invoke<ReplaceResult>("replace_in_vault_cmd", {
    vaultPath,
    options,
    replacement,
  });
}

export async function findOrphanAttachments(
  vaultPath: string
): Promise<OrphanAttachment[]> {
  return invoke<OrphanAttachment[]>("find_orphan_attachments_cmd", { vaultPath });
}

export async function gitNoteHistory(
  vaultPath: string,
  relPath: string,
  limit = 40
): Promise<NoteVersionEntry[]> {
  return invoke<NoteVersionEntry[]>("git_note_history_cmd", {
    vaultPath,
    relPath,
    limit,
  });
}

export async function gitNoteDiff(
  vaultPath: string,
  relPath: string,
  commitHash: string
): Promise<string> {
  return invoke<string>("git_note_diff_cmd", { vaultPath, relPath, commitHash });
}

export async function gitNoteContentAt(
  vaultPath: string,
  relPath: string,
  commitHash: string
): Promise<string> {
  return invoke<string>("git_note_content_at_cmd", {
    vaultPath,
    relPath,
    commitHash,
  });
}

export async function renameTagInVault(
  vaultPath: string,
  oldTag: string,
  newTag: string
): Promise<ReplaceResult> {
  if (!isTauri()) return { files_updated: 0, replacements: 0, updated_paths: [] };
  return invoke<ReplaceResult>("rename_tag_in_vault_cmd", {
    vaultPath,
    oldTag,
    newTag,
  });
}

export interface SavedAttachment {
  rel_path: string;
  file_name: string;
}

export async function saveAttachmentBytes(
  vaultPath: string,
  attachmentsFolder: string,
  filename: string,
  bytes: Uint8Array
): Promise<SavedAttachment> {
  return invoke<SavedAttachment>("save_attachment_bytes_cmd", {
    vaultPath,
    attachmentsFolder,
    filename,
    bytes: Array.from(bytes),
  });
}

export async function copyAttachmentFromPath(
  vaultPath: string,
  attachmentsFolder: string,
  sourcePath: string
): Promise<SavedAttachment> {
  return invoke<SavedAttachment>("copy_attachment_from_path_cmd", {
    vaultPath,
    attachmentsFolder,
    sourcePath,
  });
}

export async function readPersistedState(): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    return await invoke<string | null>("read_persisted_state");
  } catch {
    return null;
  }
}

export async function writePersistedState(json: string): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke<void>("write_persisted_state", { json });
  } catch {
  }
}

export async function saveExportFile(
  defaultFileName: string,
  extension: "html" | "md",
  filterName: string,
  content: string
): Promise<string | null> {
  if (isTauri()) {
    const selected = await save({
      defaultPath: defaultFileName,
      filters: [{ name: filterName, extensions: [extension] }],
    });
    if (typeof selected !== "string" || !selected) return null;
    await invoke<void>("write_export_file", { targetPath: selected, content });
    return selected;
  }
  const blob = new Blob([content], {
    type: extension === "html" ? "text/html;charset=utf-8" : "text/markdown;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = defaultFileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return defaultFileName;
}

export async function listCloudProviders(
  activeVaultPath?: string
): Promise<CloudProviderInfo[]> {
  if (!isTauri()) return [];
  return invoke<CloudProviderInfo[]>("list_cloud_providers", {
    activeVaultPath: activeVaultPath ?? null,
  });
}

export async function getCloudStatus(vaultPath: string): Promise<ActiveCloudStatus> {
  if (!isTauri()) {
    return {
      is_cloud: false,
      provider_kind: "local",
      provider_name: "Local",
      root_path: null,
      evicted_icloud_count: 0,
    };
  }
  return invoke<ActiveCloudStatus>("get_cloud_status", { vaultPath });
}

export async function createCloudVault(
  providerRoot: string,
  vaultName: string
): Promise<string> {
  return invoke<string>("create_cloud_vault_cmd", {
    providerRoot,
    vaultName,
    lang: getLanguage(),
  });
}

export async function migrateVaultToCloud(
  sourceVault: string,
  providerRoot: string,
  vaultName: string
): Promise<string> {
  return invoke<string>("migrate_vault_to_cloud_cmd", {
    sourceVault,
    providerRoot,
    vaultName,
  });
}

export async function renameVaultFolder(
  vaultPath: string,
  newName: string
): Promise<string> {
  return invoke<string>("rename_vault_folder_cmd", { vaultPath, newName });
}

export async function deleteVaultFolder(vaultPath: string): Promise<void> {
  return invoke<void>("delete_vault_folder_cmd", { vaultPath });
}

export async function revealInFileManager(path: string): Promise<void> {
  if (!isTauri()) return;
  return invoke<void>("reveal_in_file_manager_cmd", { path });
}

export async function openExternalUrl(url: string): Promise<void> {
  const trimmed = url.trim();
  if (!trimmed) return;
  if (!/^(https?:\/\/|mailto:)/i.test(trimmed)) return;
  if (isTauri()) {
    try {
      await invoke<void>("open_external_url_cmd", { url: trimmed });
      return;
    } catch {
    }
  }
  window.open(trimmed, "_blank", "noopener,noreferrer");
}

export async function detectGitAuth(): Promise<GitProviderAuth[]> {
  if (!isTauri()) return [];
  return invoke<GitProviderAuth[]>("detect_git_auth_cmd");
}

export async function gitSwitchAccount(
  provider: string,
  username: string,
  host?: string
): Promise<GitProviderAuth[]> {
  if (!isTauri()) return [];
  return invoke<GitProviderAuth[]>("git_switch_account_cmd", {
    provider,
    username,
    host: host ?? null,
  });
}

export async function gitStartBrowserAuth(
  provider: string,
  suggestedRepoName?: string
): Promise<string> {
  return invoke<string>("git_start_browser_auth_cmd", {
    provider,
    suggestedRepoName: suggestedRepoName ?? null,
  });
}

export async function gitCreateAndConnectRepo(
  vaultPath: string,
  provider: string,
  repoName: string,
  isPrivate: boolean,
  branch?: string
): Promise<GitStatus> {
  return invoke<GitStatus>("git_create_and_connect_repo_cmd", {
    vaultPath,
    provider,
    repoName,
    isPrivate,
    branch: branch ?? null,
  });
}

export async function getGitStatus(vaultPath: string): Promise<GitStatus> {
  if (!isTauri()) {
    return {
      git_available: false,
      git_version: null,
      is_repo: false,
      branch: "main",
      remote_url: null,
      provider: "none",
      has_remote: false,
      changed_files: [],
      ahead: 0,
      behind: 0,
      local_author_name: null,
      local_author_email: null,
      local_signing_key: null,
      recent_commits: [],
    };
  }
  return invoke<GitStatus>("git_status_cmd", { vaultPath });
}

export async function gitInitRepo(
  vaultPath: string,
  branch?: string
): Promise<GitStatus> {
  return invoke<GitStatus>("git_init_cmd", {
    vaultPath,
    branch: branch ?? null,
  });
}

export async function gitConfigureRemote(
  vaultPath: string,
  remoteUrl: string,
  branch?: string
): Promise<GitStatus> {
  return invoke<GitStatus>("git_configure_remote_cmd", {
    vaultPath,
    remoteUrl,
    branch: branch ?? null,
  });
}

export async function gitSetAuthor(
  vaultPath: string,
  name: string,
  email: string,
  signingKey?: string
): Promise<GitStatus> {
  return invoke<GitStatus>("git_set_author_cmd", {
    vaultPath,
    name,
    email,
    signingKey: signingKey ?? null,
  });
}

export async function gitTestConnection(vaultPath: string): Promise<string> {
  return invoke<string>("git_test_connection_cmd", { vaultPath });
}

export async function gitCommitAndPush(
  vaultPath: string,
  message: string,
  push: boolean,
  pullBeforePush: boolean,
  branch?: string,
  authorName?: string,
  authorEmail?: string,
  signingKey?: string
): Promise<GitSyncResult> {
  return invoke<GitSyncResult>("git_commit_push_cmd", {
    vaultPath,
    message,
    push,
    pullBeforePush,
    branch: branch ?? null,
    authorName: authorName ?? null,
    authorEmail: authorEmail ?? null,
    signingKey: signingKey ?? null,
  });
}

export async function gitPull(
  vaultPath: string,
  branch?: string
): Promise<GitSyncResult> {
  return invoke<GitSyncResult>("git_pull_cmd", {
    vaultPath,
    branch: branch ?? null,
  });
}

export async function getActiveVaultPath(): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    return await invoke<string | null>("get_active_vault_path_cmd");
  } catch {
    return null;
  }
}

export async function toggleQuickCaptureWindow(): Promise<void> {
  if (!isTauri()) return;
  return invoke<void>("toggle_quick_capture_window_cmd");
}

export async function setQuickCaptureHotkey(
  enabled: boolean,
  shortcut: string
): Promise<void> {
  if (!isTauri()) return;
  return invoke<void>("set_quick_capture_hotkey_cmd", { enabled, shortcut });
}

export async function appendQuickCapture(
  vaultPath: string,
  relPath: string,
  entryText: string,
  headerIfNew?: string
): Promise<string> {
  return invoke<string>("append_quick_capture_cmd", {
    vaultPath,
    relPath,
    entryText,
    headerIfNew: headerIfNew ?? null,
  });
}

export async function getWritingActivity(
  vaultPath: string,
  days = 90
): Promise<WritingDayActivity[]> {
  if (!isTauri()) return [];
  return invoke<WritingDayActivity[]>("get_writing_activity_cmd", {
    vaultPath,
    days,
  });
}

export async function readVaultDataFile(
  vaultPath: string,
  fileName: string
): Promise<string | null> {
  if (!isTauri()) return null;
  return invoke<string | null>("read_vault_data_file_cmd", {
    vaultPath,
    fileName,
  });
}

export async function writeVaultDataFile(
  vaultPath: string,
  fileName: string,
  content: string
): Promise<void> {
  if (!isTauri()) return;
  return invoke<void>("write_vault_data_file_cmd", {
    vaultPath,
    fileName,
    content,
  });
}

export async function listVaultMarkdownContents(
  vaultPath: string
): Promise<VaultNoteContentItem[]> {
  if (!isTauri()) return [];
  return invoke<VaultNoteContentItem[]>("list_vault_markdown_contents_cmd", {
    vaultPath,
  });
}
