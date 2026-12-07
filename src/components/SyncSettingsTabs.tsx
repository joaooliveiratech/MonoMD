import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  Globe,
  HardDrive,
  Link2,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  User,
  UserPlus,
  X,
} from "lucide-react";
import { dateLocale, t, useLanguage } from "../i18n";
import { getNextScheduledSync } from "../lib/gitSchedule";
import type { AppSettings } from "../lib/settings";
import {
  createCloudVault,
  deleteVaultFolder,
  detectGitAuth,
  getCloudStatus,
  getGitStatus,
  gitConfigureRemote,
  gitCreateAndConnectRepo,
  gitInitRepo,
  gitPull,
  gitSetAuthor,
  gitStartBrowserAuth,
  gitSwitchAccount,
  gitTestConnection,
  listCloudProviders,
  migrateVaultToCloud,
  renameVaultFolder,
  revealInFileManager,
} from "../lib/vaultApi";
import type {
  ActiveCloudStatus,
  CloudProviderInfo,
  GitAutoSyncSchedule,
  GitProviderAuth,
  GitStatus,
  GitSyncLogEntry,
  GitSyncProfile,
} from "../types";

interface CloudSettingsTabProps {
  vaultPath: string;
  settings: AppSettings;
  onChange: (updater: (prev: AppSettings) => AppSettings) => void;
  onSwitchVaultPath: (newVaultPath: string) => Promise<void>;
  onVaultRenamed: (oldPath: string, newPath: string) => Promise<void>;
  onVaultDeleted: (deletedPath: string) => Promise<void>;
  onPickFolder: () => Promise<void>;
}

export function CloudSettingsTab({
  vaultPath,
  settings,
  onChange,
  onSwitchVaultPath,
  onVaultRenamed,
  onVaultDeleted,
  onPickFolder,
}: CloudSettingsTabProps) {
  useLanguage();
  const [providers, setProviders] = useState<CloudProviderInfo[]>([]);
  const [cloudStatus, setCloudStatus] = useState<ActiveCloudStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [vaultNameDraft, setVaultNameDraft] = useState("MonoMdVault");
  const [showUnavailable, setShowUnavailable] = useState(false);

  // Inline rename & delete confirmation state
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);

  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const loadProviders = useCallback(async () => {
    setLoading(true);
    try {
      const [list, status] = await Promise.all([
        listCloudProviders(vaultPath),
        vaultPath ? getCloudStatus(vaultPath) : Promise.resolve(null),
      ]);
      setProviders(list);
      setCloudStatus(status);
    } catch (err) {
      setFeedback({ kind: "err", text: t("cloud.msg.error", { error: String(err) }) });
    } finally {
      setLoading(false);
    }
  }, [vaultPath]);

  useEffect(() => {
    void loadProviders();
  }, [loadProviders]);

  const handleCreateInCloud = async (provider: CloudProviderInfo) => {
    const name = vaultNameDraft.trim() || "MonoMdVault";
    setBusyId(`create:${provider.id}`);
    setFeedback(null);
    try {
      const createdPath = await createCloudVault(provider.root_path, name);
      await onSwitchVaultPath(createdPath);
      setFeedback({ kind: "ok", text: t("cloud.msg.created", { path: createdPath }) });
      await loadProviders();
    } catch (err) {
      setFeedback({ kind: "err", text: t("cloud.msg.error", { error: String(err) }) });
    } finally {
      setBusyId(null);
    }
  };

  const handleMigrateToCloud = async (provider: CloudProviderInfo) => {
    if (!vaultPath) return;
    const name = vaultNameDraft.trim() || "MonoMdVault";
    setBusyId(`migrate:${provider.id}`);
    setFeedback(null);
    try {
      const migratedPath = await migrateVaultToCloud(vaultPath, provider.root_path, name);
      await onSwitchVaultPath(migratedPath);
      setFeedback({ kind: "ok", text: t("cloud.msg.migrated", { path: migratedPath }) });
      await loadProviders();
    } catch (err) {
      setFeedback({ kind: "err", text: t("cloud.msg.error", { error: String(err) }) });
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenExisting = async (path: string) => {
    setBusyId(`open:${path}`);
    setFeedback(null);
    try {
      await onSwitchVaultPath(path);
      await loadProviders();
    } catch (err) {
      setFeedback({ kind: "err", text: t("cloud.msg.error", { error: String(err) }) });
    } finally {
      setBusyId(null);
    }
  };

  const startRename = (targetPath: string) => {
    const currentName = targetPath.split("/").pop() || "";
    setConfirmDeletePath(null);
    setRenamingPath(targetPath);
    setRenameDraft(currentName);
  };

  const submitRename = async (targetPath: string) => {
    const nextName = renameDraft.trim();
    if (!nextName) return;
    setBusyId(`rename:${targetPath}`);
    setFeedback(null);
    try {
      const newPath = await renameVaultFolder(targetPath, nextName);
      setRenamingPath(null);
      if (targetPath === vaultPath) {
        await onVaultRenamed(targetPath, newPath);
      }
      setFeedback({ kind: "ok", text: t("cloud.msg.renamed", { name: nextName }) });
      await loadProviders();
    } catch (err) {
      setFeedback({ kind: "err", text: t("cloud.msg.error", { error: String(err) }) });
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async (targetPath: string) => {
    const folderName = targetPath.split("/").pop() || targetPath;
    setBusyId(`delete:${targetPath}`);
    setFeedback(null);
    try {
      await deleteVaultFolder(targetPath);
      setConfirmDeletePath(null);
      await onVaultDeleted(targetPath);
      setFeedback({ kind: "ok", text: t("cloud.msg.deleted", { name: folderName }) });
      await loadProviders();
    } catch (err) {
      setFeedback({ kind: "err", text: t("cloud.msg.error", { error: String(err) }) });
    } finally {
      setBusyId(null);
    }
  };

  const availableProviders = useMemo(() => providers.filter((p) => p.available), [providers]);
  const unavailableProviders = useMemo(() => providers.filter((p) => !p.available), [providers]);
  const activeVaultName = vaultPath.split("/").pop() || vaultPath;

  return (
    <div className="settings-group">
      {/* Active Vault Summary Card */}
      <div className="sync-summary-card">
        <div className="sync-summary-main">
          <div className="sync-summary-icon">
            {cloudStatus?.is_cloud ? <Cloud size={18} /> : <HardDrive size={18} />}
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="sync-summary-title">
              <span>{activeVaultName || t("cloud.activeVault")}</span>
              <span className={`sync-badge ${cloudStatus?.is_cloud ? "ok" : ""}`}>
                {cloudStatus?.is_cloud
                  ? t("cloud.syncedWith", { provider: cloudStatus.provider_name })
                  : t("cloud.localFolder")}
              </span>
            </div>
            <div className="sync-path-mono truncate" title={vaultPath}>
              {vaultPath || "—"}
            </div>
          </div>
        </div>

        {/* Inline Rename Bar for Active Vault */}
        {renamingPath === vaultPath && (
          <div className="vault-inline-action-bar">
            <input
              autoFocus
              className="settings-text-input"
              style={{ flex: 1, width: "auto" }}
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              placeholder={t("cloud.renamePlaceholder")}
              onKeyDown={(e) => {
                if (e.key === "Enter") void submitRename(vaultPath);
                if (e.key === "Escape") setRenamingPath(null);
              }}
            />
            <button
              type="button"
              className="btn-primary"
              disabled={Boolean(busyId) || !renameDraft.trim()}
              onClick={() => void submitRename(vaultPath)}
            >
              <Check size={12} /> {t("cloud.saveName")}
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setRenamingPath(null)}
            >
              <X size={12} /> {t("cloud.cancel")}
            </button>
          </div>
        )}

        {/* Inline Delete Confirmation for Active Vault */}
        {confirmDeletePath === vaultPath && (
          <div className="sync-banner err vault-delete-confirm">
            <AlertTriangle size={14} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>
                {t("cloud.deleteConfirmTitle", { name: activeVaultName })}
              </div>
              <div style={{ fontSize: 11, opacity: 0.85 }}>{t("cloud.deleteConfirmSub")}</div>
            </div>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setConfirmDeletePath(null)}
            >
              {t("cloud.cancel")}
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={Boolean(busyId)}
              onClick={() => void confirmDelete(vaultPath)}
            >
              <Trash2 size={12} /> {t("cloud.confirmDelete")}
            </button>
          </div>
        )}

        <div className="sync-summary-actions">
          <button type="button" className="btn-secondary" onClick={() => void onPickFolder()}>
            <FolderOpen size={12} /> {t("cloud.chooseFolder")}
          </button>
          {vaultPath && (
            <>
              <button
                type="button"
                className="btn-secondary"
                disabled={Boolean(busyId)}
                onClick={() => startRename(vaultPath)}
              >
                <Edit3 size={12} /> {t("cloud.renameVault")}
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => void revealInFileManager(vaultPath)}
              >
                <ExternalLink size={12} /> {t("cloud.revealFinder")}
              </button>
              <button
                type="button"
                className="btn-secondary danger-ghost"
                disabled={Boolean(busyId)}
                onClick={() => {
                  setRenamingPath(null);
                  setConfirmDeletePath(vaultPath);
                }}
              >
                <Trash2 size={12} /> {t("cloud.deleteVault")}
              </button>
            </>
          )}
          <button
            type="button"
            className="btn-secondary"
            style={{ marginLeft: "auto" }}
            onClick={() => void loadProviders()}
            disabled={loading}
            title={t("cloud.refresh")}
          >
            <RefreshCw size={12} className={loading ? "spin-icon" : ""} />
          </button>
        </div>
      </div>

      {cloudStatus && cloudStatus.evicted_icloud_count > 0 && (
        <div className="sync-banner warn">
          <AlertTriangle size={14} />
          <span>{t("cloud.icloudEvicted", { count: cloudStatus.evicted_icloud_count })}</span>
        </div>
      )}

      {feedback && (
        <div className={`sync-banner ${feedback.kind === "ok" ? "ok" : "err"}`}>
          {feedback.kind === "ok" ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Vault Name Input for New / Migrated Cloud Vaults */}
      <div className="setting-row">
        <div>
          <div className="setting-title">{t("cloud.vaultName")}</div>
          <div className="setting-sub">{t("cloud.providers.sub")}</div>
        </div>
        <input
          className="settings-text-input"
          value={vaultNameDraft}
          onChange={(e) => setVaultNameDraft(e.target.value)}
          placeholder={t("cloud.vaultNamePh")}
        />
      </div>

      {/* Detected Cloud Providers */}
      <div className="section-label" style={{ padding: "4px 0 0" }}>
        {t("cloud.providers.title")}
      </div>

      {loading ? (
        <div className="sync-loading-row">
          <Loader2 size={14} className="spin-icon" />
        </div>
      ) : availableProviders.length === 0 ? (
        <div className="setting-sub">{t("cloud.providers.none")}</div>
      ) : (
        <div className="cloud-provider-grid">
          {availableProviders.map((p) => {
            const isCreating = busyId === `create:${p.id}`;
            const isMigrating = busyId === `migrate:${p.id}`;
            return (
              <div
                key={p.id}
                className={`cloud-provider-card ${p.is_active ? "active" : ""}`}
              >
                <div className="cloud-provider-head">
                  <div className="cloud-provider-name">
                    <Cloud size={14} />
                    <span>{p.name}</span>
                  </div>
                  <span className={`sync-badge ${p.is_active ? "active" : "ok"}`}>
                    {p.is_active ? t("cloud.status.active") : t("cloud.status.available")}
                  </span>
                </div>

                <div className="sync-path-mono truncate" title={p.root_path}>
                  {p.root_path}
                </div>

                <div className="cloud-provider-actions">
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={Boolean(busyId)}
                    onClick={() => void handleCreateInCloud(p)}
                  >
                    {isCreating ? (
                      <Loader2 size={12} className="spin-icon" />
                    ) : (
                      <Plus size={12} />
                    )}
                    {t("cloud.createAndOpen")}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={Boolean(busyId) || !vaultPath}
                    onClick={() => void handleMigrateToCloud(p)}
                  >
                    {isMigrating ? (
                      <Loader2 size={12} className="spin-icon" />
                    ) : (
                      <Copy size={12} />
                    )}
                    {t("cloud.migrateCurrent")}
                  </button>
                </div>

                {p.existing_vaults.length > 0 && (
                  <div className="cloud-existing-list">
                    <span className="cloud-existing-label">{t("cloud.existingVaults")}</span>
                    <div className="vault-rows-list">
                      {p.existing_vaults.map((vPath) => {
                        const folderName = vPath.split("/").pop() || vPath;
                        const isCurrent = vPath === vaultPath;
                        const isRenamingThis = renamingPath === vPath;
                        const isDeletingThis = confirmDeletePath === vPath;
                        return (
                          <div key={vPath} className="vault-item-wrap">
                            <div className={`vault-item-row ${isCurrent ? "active" : ""}`}>
                              <button
                                type="button"
                                className="vault-item-open"
                                disabled={Boolean(busyId) || isCurrent}
                                onClick={() => void handleOpenExisting(vPath)}
                                title={vPath}
                              >
                                <FolderOpen size={13} />
                                <span className="truncate">{folderName}</span>
                                {isCurrent && (
                                  <span className="sync-badge active">{t("cloud.status.active")}</span>
                                )}
                              </button>
                              <div className="vault-item-actions">
                                <button
                                  type="button"
                                  className="mini-btn"
                                  title={t("cloud.renameVault")}
                                  disabled={Boolean(busyId)}
                                  onClick={() => startRename(vPath)}
                                >
                                  <Edit3 size={11} />
                                </button>
                                <button
                                  type="button"
                                  className="mini-btn"
                                  title={t("cloud.revealFinder")}
                                  onClick={() => void revealInFileManager(vPath)}
                                >
                                  <ExternalLink size={11} />
                                </button>
                                <button
                                  type="button"
                                  className="mini-btn danger"
                                  title={t("cloud.deleteVault")}
                                  disabled={Boolean(busyId)}
                                  onClick={() => {
                                    setRenamingPath(null);
                                    setConfirmDeletePath(isDeletingThis ? null : vPath);
                                  }}
                                >
                                  <Trash2 size={11} />
                                </button>
                              </div>
                            </div>

                            {isRenamingThis && (
                              <div className="vault-inline-action-bar compact">
                                <input
                                  autoFocus
                                  className="settings-text-input"
                                  style={{ flex: 1, width: "auto" }}
                                  value={renameDraft}
                                  onChange={(e) => setRenameDraft(e.target.value)}
                                  placeholder={t("cloud.renamePlaceholder")}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") void submitRename(vPath);
                                    if (e.key === "Escape") setRenamingPath(null);
                                  }}
                                />
                                <button
                                  type="button"
                                  className="btn-primary"
                                  disabled={Boolean(busyId) || !renameDraft.trim()}
                                  onClick={() => void submitRename(vPath)}
                                >
                                  <Check size={11} /> {t("cloud.saveName")}
                                </button>
                                <button
                                  type="button"
                                  className="btn-secondary"
                                  onClick={() => setRenamingPath(null)}
                                >
                                  <X size={11} />
                                </button>
                              </div>
                            )}

                            {isDeletingThis && (
                              <div className="sync-banner err vault-delete-confirm">
                                <AlertTriangle size={13} />
                                <span style={{ flex: 1 }}>
                                  {t("cloud.deleteConfirmTitle", { name: folderName })}
                                </span>
                                <button
                                  type="button"
                                  className="btn-secondary"
                                  onClick={() => setConfirmDeletePath(null)}
                                >
                                  {t("cloud.cancel")}
                                </button>
                                <button
                                  type="button"
                                  className="btn-danger"
                                  disabled={Boolean(busyId)}
                                  onClick={() => void confirmDelete(vPath)}
                                >
                                  {t("cloud.confirmDelete")}
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Collapsible Unavailable Cloud Providers */}
      {unavailableProviders.length > 0 && (
        <div className="cloud-unavailable-section">
          <button
            type="button"
            className="cloud-unavailable-toggle"
            onClick={() => setShowUnavailable((v) => !v)}
          >
            {showUnavailable ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <span>{t("cloud.unavailableToggle", { count: unavailableProviders.length })}</span>
          </button>
          {showUnavailable && (
            <div className="cloud-unavailable-pills">
              {unavailableProviders.map((p) => (
                <div key={p.id} className="cloud-unavailable-pill" title={p.root_path}>
                  <Cloud size={12} />
                  <span>{p.name}</span>
                  <span className="sync-badge muted">{t("cloud.status.unavailable")}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Cloud Saving Preferences */}
      <div className="setting-row" style={{ marginTop: 6 }}>
        <div>
          <div className="setting-title">{t("cloud.safeMode.title")}</div>
          <div className="setting-sub">{t("cloud.safeMode.sub")}</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.cloudSync.cloudSafeMode}
          className={`toggle-switch ${settings.cloudSync.cloudSafeMode ? "on" : ""}`}
          onClick={() =>
            onChange((prev) => ({
              ...prev,
              cloudSync: {
                ...prev.cloudSync,
                cloudSafeMode: !prev.cloudSync.cloudSafeMode,
              },
            }))
          }
        />
      </div>

      {settings.cloudSync.cloudSafeMode && (
        <div className="setting-row">
          <div>
            <div className="setting-title">
              {t("cloud.autoSaveDelay")}{" "}
              <span className="value-chip">{settings.cloudSync.cloudAutoSaveMs}ms</span>
            </div>
            <div className="setting-sub">{t("cloud.autoSaveDelay.sub")}</div>
          </div>
          <input
            className="modern-slider"
            type="range"
            min={500}
            max={2500}
            step={100}
            value={settings.cloudSync.cloudAutoSaveMs}
            onChange={(e) =>
              onChange((prev) => ({
                ...prev,
                cloudSync: {
                  ...prev.cloudSync,
                  cloudAutoSaveMs: Number(e.target.value),
                },
              }))
            }
          />
        </div>
      )}

      <div className="setting-row">
        <div>
          <div className="setting-title">{t("cloud.watchExternal.title")}</div>
          <div className="setting-sub">{t("cloud.watchExternal.sub")}</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.cloudSync.watchExternalChanges}
          className={`toggle-switch ${settings.cloudSync.watchExternalChanges ? "on" : ""}`}
          onClick={() =>
            onChange((prev) => ({
              ...prev,
              cloudSync: {
                ...prev.cloudSync,
                watchExternalChanges: !prev.cloudSync.watchExternalChanges,
              },
            }))
          }
        />
      </div>
    </div>
  );
}

/* ========================================================================= */
/* Git Sync Settings Tab                                                     */
/* ========================================================================= */

const GIT_PROVIDER_PRESETS = [
  { id: "github", placeholder: "git@github.com:username/MonoMdVault.git" },
  { id: "gitlab", placeholder: "git@gitlab.com:username/MonoMdVault.git" },
  { id: "bitbucket", placeholder: "git@bitbucket.org:username/MonoMdVault.git" },
  { id: "codeberg", placeholder: "git@codeberg.org:username/MonoMdVault.git" },
  { id: "gitea", placeholder: "https://gitea.example.com/username/MonoMdVault.git" },
  { id: "custom", placeholder: "https://git.example.com/username/MonoMdVault.git" },
] as const;

interface GitSettingsTabProps {
  vaultPath: string;
  settings: AppSettings;
  lastGitSyncAt: string | null;
  syncHistory: GitSyncLogEntry[];
  onChange: (updater: (prev: AppSettings) => AppSettings) => void;
  onOpenCommitModal: () => void;
  onGitStatusUpdated: (status: GitStatus) => void;
  onRecordSyncLog: (entry: Omit<GitSyncLogEntry, "id" | "timestamp">) => void;
  onClearSyncHistory: () => void;
  onAfterPull: () => Promise<void>;
}

export function GitSettingsTab({
  vaultPath,
  settings,
  lastGitSyncAt,
  syncHistory,
  onChange,
  onOpenCommitModal,
  onGitStatusUpdated,
  onRecordSyncLog,
  onClearSyncHistory,
  onAfterPull,
}: GitSettingsTabProps) {
  useLanguage();
  const savedProfile = settings.gitSync.profile;

  const [status, setStatus] = useState<GitStatus | null>(null);
  const [authList, setAuthList] = useState<GitProviderAuth[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [providerPreset, setProviderPreset] = useState<string>(
    savedProfile?.provider || "github"
  );
  const [remoteUrl, setRemoteUrl] = useState("");
  const [branch, setBranch] = useState(settings.gitSync.defaultBranch || "main");
  const [repoNameDraft, setRepoNameDraft] = useState(
    () => vaultPath.split("/").pop() || "MonoMdVault"
  );
  const [isPrivateRepo, setIsPrivateRepo] = useState(true);
  const [selectedExistingRepoUrl, setSelectedExistingRepoUrl] = useState("");
  const [repoConnectTab, setRepoConnectTab] = useState<"create" | "existing">("create");
  const [showManualRemote, setShowManualRemote] = useState(false);
  const [editingRemote, setEditingRemote] = useState(false);

  // Explicit Commit Profile state
  const [editingProfile, setEditingProfile] = useState(!savedProfile);
  const [selectedAccountKey, setSelectedAccountKey] = useState<string>(() =>
    savedProfile?.username ? `${savedProfile.provider}:${savedProfile.username}` : ""
  );
  const [draftAuthorName, setDraftAuthorName] = useState(savedProfile?.authorName || "");
  const [draftAuthorEmail, setDraftAuthorEmail] = useState(savedProfile?.authorEmail || "");
  const [draftSigningKey, setDraftSigningKey] = useState(savedProfile?.signingKey || "");
  const [resolvingAccount, setResolvingAccount] = useState(false);

  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const loadGit = useCallback(async () => {
    if (!vaultPath) return;
    setLoading(true);
    try {
      const [st, auths] = await Promise.all([getGitStatus(vaultPath), detectGitAuth()]);
      setStatus(st);
      setAuthList(auths);
      onGitStatusUpdated(st);
      if (st.remote_url) setRemoteUrl(st.remote_url);
      if (st.branch) setBranch(st.branch);
      if (st.provider && st.provider !== "none") setProviderPreset(st.provider);

      // If user has a saved GitHub profile and gh is currently on another account, align gh silently
      if (savedProfile?.provider === "github" && savedProfile.username) {
        const ghAuth = auths.find((a) => a.provider === "github");
        const match = ghAuth?.accounts.find((a) => a.username === savedProfile.username);
        if (match && !match.active) {
          try {
            const switched = await gitSwitchAccount("github", match.username, match.host);
            setAuthList(switched);
          } catch {
            // keep loaded authList if silent switch fails
          }
        }
      }
    } catch (err) {
      setFeedback({ kind: "err", text: t("git.msg.error", { error: String(err) }) });
    } finally {
      setLoading(false);
    }
  }, [vaultPath, onGitStatusUpdated, savedProfile]);

  useEffect(() => {
    void loadGit();
  }, [loadGit]);

  // All CLI accounts across detected providers (for explicit selection)
  const availableAccounts = useMemo(() => {
    const items: Array<{ provider: string; username: string; host: string; protocol: string | null }> = [];
    for (const auth of authList) {
      for (const acc of auth.accounts) {
        items.push({
          provider: auth.provider,
          username: acc.username,
          host: acc.host,
          protocol: acc.protocol,
        });
      }
    }
    return items;
  }, [authList]);

  const availableSigningKeys = useMemo(() => {
    const set = new Set<string>();
    for (const auth of authList) {
      for (const k of auth.signing_keys || []) {
        set.add(k);
      }
    }
    if (savedProfile?.signingKey) set.add(savedProfile.signingKey);
    if (status?.local_signing_key) set.add(status.local_signing_key);
    return Array.from(set);
  }, [authList, savedProfile?.signingKey, status?.local_signing_key]);

  const startEditProfile = () => {
    setSelectedAccountKey(
      savedProfile?.username ? `${savedProfile.provider}:${savedProfile.username}` : ""
    );
    setDraftAuthorName(savedProfile?.authorName || status?.local_author_name || "");
    setDraftAuthorEmail(savedProfile?.authorEmail || status?.local_author_email || "");
    setDraftSigningKey(savedProfile?.signingKey || status?.local_signing_key || "");
    setEditingProfile(true);
  };

  const handleSelectAccountOption = async (key: string) => {
    setSelectedAccountKey(key);
    setFeedback(null);
    if (!key || key === "__manual__") {
      return;
    }
    const [provider, ...rest] = key.split(":");
    const username = rest.join(":");
    const acc = availableAccounts.find((a) => a.provider === provider && a.username === username);
    if (!acc) return;

    if (provider === "github") {
      setResolvingAccount(true);
      try {
        const updated = await gitSwitchAccount("github", acc.username, acc.host);
        setAuthList(updated);
        const ghAuth = updated.find((a) => a.provider === "github");
        if (ghAuth?.author_name) setDraftAuthorName(ghAuth.author_name);
        else setDraftAuthorName(acc.username);
        if (ghAuth?.author_email) setDraftAuthorEmail(ghAuth.author_email);
        if (ghAuth?.suggested_signing_key) setDraftSigningKey(ghAuth.suggested_signing_key);
      } catch (err) {
        setFeedback({ kind: "err", text: t("git.msg.error", { error: String(err) }) });
      } finally {
        setResolvingAccount(false);
      }
    } else {
      if (!draftAuthorName.trim()) setDraftAuthorName(acc.username);
    }
  };

  const handleSaveProfile = async () => {
    const name = draftAuthorName.trim();
    const email = draftAuthorEmail.trim();
    const signingKey = draftSigningKey.trim();
    if (!vaultPath || !name || !email) return;
    setBusy(true);
    setFeedback(null);
    try {
      const st = await gitSetAuthor(vaultPath, name, email, signingKey);
      setStatus(st);
      onGitStatusUpdated(st);

      let provider = "custom";
      let username = "";
      let host = "";
      if (selectedAccountKey && selectedAccountKey !== "__manual__") {
        const [p, ...rest] = selectedAccountKey.split(":");
        const u = rest.join(":");
        const acc = availableAccounts.find((a) => a.provider === p && a.username === u);
        provider = p || "custom";
        username = u;
        host = acc?.host || (p === "github" ? "github.com" : "");
      }

      const nextProfile: GitSyncProfile = {
        provider,
        username,
        host,
        authorName: name,
        authorEmail: email,
        signingKey: signingKey || undefined,
      };
      onChange((prev) => ({
        ...prev,
        gitSync: { ...prev.gitSync, profile: nextProfile },
      }));
      setEditingProfile(false);
      setFeedback({ kind: "ok", text: t("git.profile.saved", { name, email }) });
    } catch (err) {
      setFeedback({ kind: "err", text: t("git.msg.error", { error: String(err) }) });
    } finally {
      setBusy(false);
    }
  };

  const handleInit = async () => {
    if (!vaultPath) return;
    setBusy(true);
    setFeedback(null);
    try {
      const st = await gitInitRepo(vaultPath, branch || "main");
      setStatus(st);
      onGitStatusUpdated(st);
      setFeedback({ kind: "ok", text: t("git.msg.initSuccess") });
    } catch (err) {
      setFeedback({ kind: "err", text: t("git.msg.error", { error: String(err) }) });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRemote = async (urlOverride?: string) => {
    const targetUrl = (urlOverride ?? remoteUrl).trim();
    if (!vaultPath || !targetUrl) return;
    setBusy(true);
    setFeedback(null);
    try {
      const st = await gitConfigureRemote(vaultPath, targetUrl, branch.trim() || "main");
      setStatus(st);
      setRemoteUrl(targetUrl);
      onGitStatusUpdated(st);
      onChange((prev) => ({
        ...prev,
        gitSync: { ...prev.gitSync, defaultBranch: st.branch || "main" },
      }));
      setEditingRemote(false);
      setFeedback({ kind: "ok", text: t("git.msg.remoteSaved") });
    } catch (err) {
      setFeedback({ kind: "err", text: t("git.msg.error", { error: String(err) }) });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAndConnect = async (provider: string) => {
    if (!vaultPath || !repoNameDraft.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      if (savedProfile?.authorName && savedProfile?.authorEmail) {
        await gitSetAuthor(
          vaultPath,
          savedProfile.authorName,
          savedProfile.authorEmail,
          savedProfile.signingKey
        );
      }
      const st = await gitCreateAndConnectRepo(
        vaultPath,
        provider,
        repoNameDraft.trim(),
        isPrivateRepo,
        branch.trim() || "main"
      );
      setStatus(st);
      if (st.remote_url) setRemoteUrl(st.remote_url);
      onGitStatusUpdated(st);
      setEditingRemote(false);
      onRecordSyncLog({
        action: "create",
        status: "ok",
        summary: t("git.autoConnect.created"),
        author: savedProfile ? `${savedProfile.authorName} <${savedProfile.authorEmail}>` : null,
      });
      setFeedback({ kind: "ok", text: t("git.autoConnect.created") });
    } catch (err) {
      onRecordSyncLog({
        action: "create",
        status: "error",
        summary: String(err),
      });
      setFeedback({ kind: "err", text: t("git.msg.error", { error: String(err) }) });
    } finally {
      setBusy(false);
    }
  };

  const handleBrowserAuth = async (provider: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      await gitStartBrowserAuth(provider, repoNameDraft.trim() || "MonoMdVault");
      setFeedback({ kind: "ok", text: t("git.autoConnect.browserOpened") });
    } catch (err) {
      setFeedback({ kind: "err", text: t("git.msg.error", { error: String(err) }) });
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    if (!vaultPath) return;
    setBusy(true);
    setFeedback(null);
    try {
      const msg = await gitTestConnection(vaultPath);
      setFeedback({ kind: "ok", text: msg });
    } catch (err) {
      setFeedback({ kind: "err", text: t("git.msg.error", { error: String(err) }) });
    } finally {
      setBusy(false);
    }
  };

  const handlePull = async () => {
    if (!vaultPath) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await gitPull(vaultPath, branch || undefined);
      onRecordSyncLog({
        action: "pull",
        status: "ok",
        summary: res.summary,
      });
      setFeedback({ kind: "ok", text: t("git.msg.synced", { summary: res.summary }) });
      await onAfterPull();
      await loadGit();
    } catch (err) {
      onRecordSyncLog({
        action: "pull",
        status: "error",
        summary: String(err),
      });
      setFeedback({ kind: "err", text: t("git.msg.error", { error: String(err) }) });
    } finally {
      setBusy(false);
    }
  };

  const nextSyncDate = useMemo(
    () => getNextScheduledSync(settings.gitSync, lastGitSyncAt),
    [settings.gitSync, lastGitSyncAt]
  );

  const selectedPreset =
    GIT_PROVIDER_PRESETS.find((p) => p.id === providerPreset) || GIT_PROVIDER_PRESETS[0];

  const activeProviderAuth = useMemo(
    () => authList.find((a) => a.provider === providerPreset) || null,
    [authList, providerPreset]
  );

  const isQuickConnectProvider = providerPreset === "github" || providerPreset === "gitlab";
  const manualRemoteOpen = !isQuickConnectProvider || showManualRemote;
  const hasExistingRepos = (activeProviderAuth?.repos.length ?? 0) > 0;
  const effectiveRepoTab: "create" | "existing" =
    repoConnectTab === "existing" && hasExistingRepos ? "existing" : "create";
  const lastLogEntry = syncHistory[0] ?? null;

  const formatDateTime = (d: Date | string | null) => {
    if (!d) return t("git.never");
    const dateObj = typeof d === "string" ? new Date(d) : d;
    if (Number.isNaN(dateObj.getTime())) return t("git.never");
    return dateObj.toLocaleString(dateLocale(), {
      dateStyle: "short",
      timeStyle: "short",
    });
  };

  if (loading && !status) {
    return (
      <div className="sync-loading-row">
        <Loader2 size={16} className="spin-icon" />
      </div>
    );
  }

  if (status && !status.git_available) {
    return (
      <div className="sync-banner err">
        <AlertTriangle size={15} />
        <span>{t("git.notInstalled")}</span>
      </div>
    );
  }

  return (
    <div className="settings-group git-settings-flow">
      {feedback && (
        <div className={`sync-banner ${feedback.kind === "ok" ? "ok" : "err"}`}>
          {feedback.kind === "ok" ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* 1. Sync Status Hero Card */}
      {status && !status.is_repo ? (
        <div className="git-card">
          <div className="sync-summary-main">
            <div className="sync-summary-icon">
              <GitBranch size={17} />
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="sync-summary-title">{t("git.notRepo.title")}</div>
              <div className="setting-sub">{t("git.notRepo.sub")}</div>
            </div>
          </div>
          <div className="sync-summary-actions">
            <button
              type="button"
              className="btn-primary"
              disabled={busy}
              onClick={() => void handleInit()}
            >
              {busy ? <Loader2 size={12} className="spin-icon" /> : <GitBranch size={12} />}
              {t("git.initRepo")}
            </button>
          </div>
        </div>
      ) : (
        status && (
          <div className="git-card">
            <div className="git-status-top">
              <div className="sync-summary-main" style={{ flex: 1 }}>
                <div className="sync-summary-icon">
                  <GitBranch size={17} />
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="sync-summary-title">
                    <span className="git-branch-name">{status.branch}</span>
                    {status.has_remote && status.provider !== "none" ? (
                      <span className="sync-badge ok">
                        {t(`git.provider.${status.provider}`)}
                      </span>
                    ) : (
                      <span className="sync-badge muted">{t("git.status.noRemote")}</span>
                    )}
                    <span
                      className={`sync-badge ${
                        status.changed_files.length + status.ahead > 0 ? "warn" : "muted"
                      }`}
                    >
                      {status.changed_files.length > 0
                        ? t("git.pendingChanges", { count: status.changed_files.length })
                        : status.ahead > 0
                          ? t("gitModal.aheadInfo", { count: status.ahead })
                          : t("git.cleanTree")}
                    </span>
                  </div>

                  {/* Last Sync & Error Summary */}
                  <div className="git-last-sync-line">
                    {lastLogEntry?.status === "error" ? (
                      <span className="git-last-sync-err" title={lastLogEntry.summary}>
                        <AlertTriangle size={12} />
                        <span>
                          {t("git.history.lastFailed")} ({formatDateTime(lastLogEntry.timestamp)}):{" "}
                          {lastLogEntry.summary}
                        </span>
                      </span>
                    ) : (
                      <span className="sync-meta-row" style={{ marginTop: 0 }}>
                        <span>
                          {t("git.lastSync")}:{" "}
                          <strong>{formatDateTime(lastGitSyncAt)}</strong>
                        </span>
                        {nextSyncDate && (
                          <>
                            <span>·</span>
                            <span>
                              {t("git.nextSync")}:{" "}
                              <strong>{formatDateTime(nextSyncDate)}</strong>
                            </span>
                          </>
                        )}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="git-icon-btn"
                disabled={busy || loading}
                onClick={() => void loadGit()}
                title={t("cloud.refresh")}
                aria-label={t("cloud.refresh")}
              >
                <RefreshCw size={13} className={loading ? "spin-icon" : ""} />
              </button>
            </div>
            <div className="sync-summary-actions">
              <button
                type="button"
                className="btn-primary"
                disabled={busy}
                onClick={onOpenCommitModal}
              >
                <Send size={12} /> {t("git.openCommitModal")}
              </button>
              {status.has_remote && (
                <>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={busy}
                    onClick={() => void handlePull()}
                  >
                    <Download size={12} /> {t("git.pullNow")}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={busy}
                    onClick={() => void handleTest()}
                  >
                    <Link2 size={12} /> {t("git.testConnection")}
                  </button>
                </>
              )}
            </div>
          </div>
        )
      )}

      {/* 2. Commit Profile Card (Explicit Selection — shows ONLY the saved profile when set) */}
      <div className="git-card">
        <div className="git-card-row-head">
          <div>
            <div className="setting-title">{t("git.profile.title")}</div>
            {(!savedProfile || editingProfile) && (
              <div className="setting-sub">{t("git.profile.sub")}</div>
            )}
          </div>
          {savedProfile && !editingProfile && (
            <button
              type="button"
              className="btn-secondary git-compact-btn"
              disabled={busy}
              onClick={startEditProfile}
            >
              {t("git.profile.change")}
            </button>
          )}
        </div>

        {savedProfile && !editingProfile ? (
          <div className="git-profile-summary">
            <div className="git-account-avatar">
              <User size={14} />
            </div>
            <div className="git-profile-info">
              <div className="git-profile-primary">
                <span className="git-account-name">{savedProfile.authorName}</span>
                {savedProfile.username && (
                  <span className="sync-badge ok">@{savedProfile.username}</span>
                )}
                {savedProfile.signingKey && (
                  <span
                    className="sync-badge ok"
                    title={savedProfile.signingKey}
                  >
                    <Lock size={10} /> {t("git.profile.verified")}
                  </span>
                )}
              </div>
              <div className="sync-path-mono truncate">{savedProfile.authorEmail}</div>
            </div>
          </div>
        ) : (
          <div className="git-profile-form">
            <div className="git-profile-account-row">
              <select
                className="settings-select"
                style={{ flex: 1, maxWidth: "none" }}
                value={selectedAccountKey}
                disabled={busy || resolvingAccount}
                onChange={(e) => void handleSelectAccountOption(e.target.value)}
              >
                <option value="">{t("git.profile.selectAccount")}</option>
                {availableAccounts.map((acc) => (
                  <option
                    key={`${acc.provider}:${acc.username}`}
                    value={`${acc.provider}:${acc.username}`}
                  >
                    {t(`git.provider.${acc.provider}`)} — @{acc.username}
                    {acc.protocol ? ` (${acc.protocol.toUpperCase()})` : ""}
                  </option>
                ))}
                <option value="__manual__">{t("git.profile.manualOnly")}</option>
              </select>
              <button
                type="button"
                className="btn-secondary git-compact-btn"
                disabled={busy}
                onClick={() => void handleBrowserAuth("github")}
              >
                <UserPlus size={12} /> {t("git.account.addAccount")}
              </button>
              <button
                type="button"
                className="git-icon-btn"
                disabled={busy || loading}
                onClick={() => void loadGit()}
                title={t("cloud.refresh")}
                aria-label={t("cloud.refresh")}
              >
                <RefreshCw size={12} className={loading ? "spin-icon" : ""} />
              </button>
            </div>

            <div className="git-profile-fields">
              <label className="git-field">
                <span>{t("git.profile.nameLabel")}</span>
                <input
                  className="settings-text-input"
                  style={{ width: "100%" }}
                  value={draftAuthorName}
                  onChange={(e) => setDraftAuthorName(e.target.value)}
                  placeholder={t("git.profile.namePh")}
                  disabled={resolvingAccount}
                />
              </label>
              <label className="git-field">
                <span>{t("git.profile.emailLabel")}</span>
                <input
                  className="settings-text-input"
                  style={{ width: "100%" }}
                  value={draftAuthorEmail}
                  onChange={(e) => setDraftAuthorEmail(e.target.value)}
                  placeholder={t("git.profile.emailPh")}
                  disabled={resolvingAccount}
                />
              </label>
            </div>

            {availableSigningKeys.length > 0 && (
              <label className="git-field">
                <span>{t("git.profile.signingKeyLabel")}</span>
                <select
                  className="settings-select"
                  style={{ width: "100%", maxWidth: "none" }}
                  value={draftSigningKey}
                  disabled={resolvingAccount}
                  onChange={(e) => setDraftSigningKey(e.target.value)}
                >
                  <option value="">{t("git.profile.signingKeyDefault")}</option>
                  {availableSigningKeys.map((keyPath) => {
                    const fileName = keyPath.split("/").pop() || keyPath;
                    return (
                      <option key={keyPath} value={keyPath}>
                        {fileName}
                      </option>
                    );
                  })}
                </select>
              </label>
            )}

            <div className="git-profile-actions">
              <button
                type="button"
                className="btn-primary"
                disabled={
                  busy ||
                  resolvingAccount ||
                  !draftAuthorName.trim() ||
                  !draftAuthorEmail.trim()
                }
                onClick={() => void handleSaveProfile()}
              >
                {resolvingAccount || busy ? (
                  <Loader2 size={12} className="spin-icon" />
                ) : (
                  <Check size={12} />
                )}
                {t("git.profile.save")}
              </button>
              {savedProfile && (
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() => setEditingProfile(false)}
                >
                  {t("cloud.cancel")}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 3. Repository Connection Card (compact single row when already connected) */}
      <div className="git-card">
        <div className="git-card-row-head">
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="setting-title">{t("git.repo.title")}</div>
            {status?.has_remote && !editingRemote ? (
              <div className="sync-path-mono truncate" title={status.remote_url || ""}>
                {status.remote_url}
              </div>
            ) : (
              <div className="setting-sub">{t("git.autoConnect.sub")}</div>
            )}
          </div>
          {status?.has_remote && (
            <button
              type="button"
              className="btn-secondary git-compact-btn"
              disabled={busy}
              onClick={() => setEditingRemote((v) => !v)}
            >
              {editingRemote ? t("cloud.cancel") : t("git.repo.change")}
            </button>
          )}
        </div>

        {(!status?.has_remote || editingRemote) && (
          <div className="git-connect-flat">
            <div className="git-provider-pills">
              {GIT_PROVIDER_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`git-provider-pill ${providerPreset === p.id ? "active" : ""}`}
                  onClick={() => setProviderPreset(p.id)}
                >
                  <span>{t(`git.provider.${p.id}`)}</span>
                </button>
              ))}
            </div>

            {isQuickConnectProvider && activeProviderAuth?.authenticated && (
              <div className="git-repo-connect-flat">
                {hasExistingRepos && (
                  <div className="git-mode-tabs" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={effectiveRepoTab === "create"}
                      className={effectiveRepoTab === "create" ? "active" : ""}
                      onClick={() => setRepoConnectTab("create")}
                    >
                      <Plus size={11} /> {t("git.autoConnect.tabCreate")}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={effectiveRepoTab === "existing"}
                      className={effectiveRepoTab === "existing" ? "active" : ""}
                      onClick={() => setRepoConnectTab("existing")}
                    >
                      <Link2 size={11} />{" "}
                      {t("git.autoConnect.tabExisting", {
                        count: activeProviderAuth.repos.length,
                      })}
                    </button>
                  </div>
                )}

                {effectiveRepoTab === "create" ? (
                  <div className="git-create-repo-row">
                    <input
                      className="settings-text-input git-repo-name-input"
                      value={repoNameDraft}
                      onChange={(e) => setRepoNameDraft(e.target.value)}
                      placeholder={t("git.autoConnect.repoName")}
                    />
                    <div className="segmented-inline git-vis-toggle">
                      <button
                        type="button"
                        className={isPrivateRepo ? "active" : ""}
                        onClick={() => setIsPrivateRepo(true)}
                      >
                        <Lock size={11} /> {t("git.autoConnect.private")}
                      </button>
                      <button
                        type="button"
                        className={!isPrivateRepo ? "active" : ""}
                        onClick={() => setIsPrivateRepo(false)}
                      >
                        <Globe size={11} /> {t("git.autoConnect.public")}
                      </button>
                    </div>
                    <button
                      type="button"
                      className="btn-primary git-create-btn"
                      disabled={busy || !repoNameDraft.trim()}
                      onClick={() => void handleCreateAndConnect(providerPreset)}
                    >
                      {busy ? <Loader2 size={12} className="spin-icon" /> : <Plus size={12} />}
                      {t("git.autoConnect.createAndConnect")}
                    </button>
                  </div>
                ) : (
                  <div className="git-existing-picker-row">
                    <select
                      className="settings-select"
                      style={{ flex: 1, maxWidth: "none" }}
                      value={selectedExistingRepoUrl}
                      onChange={(e) => setSelectedExistingRepoUrl(e.target.value)}
                    >
                      <option value="">{t("git.autoConnect.selectRepo")}</option>
                      {activeProviderAuth.repos.map((r) => (
                        <option key={r.full_name} value={r.url}>
                          {r.full_name} {r.is_private ? "🔒" : "🌐"}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={busy || !selectedExistingRepoUrl}
                      onClick={() => void handleSaveRemote(selectedExistingRepoUrl)}
                    >
                      <Link2 size={12} /> {t("git.autoConnect.connectRepo")}
                    </button>
                  </div>
                )}
              </div>
            )}

            {isQuickConnectProvider && !activeProviderAuth?.authenticated && (
              <div>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={busy}
                  onClick={() => void handleBrowserAuth(providerPreset)}
                >
                  <ExternalLink size={12} /> {t("git.autoConnect.signInBrowser")}
                </button>
              </div>
            )}

            {(providerPreset === "bitbucket" || providerPreset === "codeberg") && (
              <div>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() => void handleBrowserAuth(providerPreset)}
                >
                  <ExternalLink size={12} /> {t("git.autoConnect.openInBrowser")}
                </button>
              </div>
            )}

            <div className="git-manual-section">
              {isQuickConnectProvider && (
                <button
                  type="button"
                  className="git-manual-toggle"
                  onClick={() => setShowManualRemote((v) => !v)}
                  aria-expanded={manualRemoteOpen}
                >
                  {manualRemoteOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  <span>{t("git.manualRemote.toggle")}</span>
                </button>
              )}

              {manualRemoteOpen && (
                <div className="git-manual-body">
                  <div className="git-remote-form">
                    <input
                      className="settings-text-input git-url-input"
                      value={remoteUrl}
                      onChange={(e) => setRemoteUrl(e.target.value)}
                      placeholder={selectedPreset.placeholder}
                    />
                    <input
                      className="settings-text-input git-branch-input"
                      value={branch}
                      onChange={(e) => setBranch(e.target.value)}
                      placeholder="main"
                      title={t("git.branch")}
                    />
                    <button
                      type="button"
                      className={isQuickConnectProvider ? "btn-secondary" : "btn-primary"}
                      disabled={busy || !remoteUrl.trim()}
                      onClick={() => void handleSaveRemote()}
                    >
                      {t("git.saveRemote")}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 4. Sync Automation & Preferences */}
      <div className="git-prefs-card">
        <div className="setting-row setting-row-stacked">
          <div>
            <div className="setting-title">{t("git.schedule.title")}</div>
            <div className="setting-sub">{t("git.schedule.sub")}</div>
          </div>
          <div className="segmented-inline segmented-nowrap">
            {(["off", "interval", "daily", "weekly"] as GitAutoSyncSchedule[]).map((mode) => (
              <button
                key={mode}
                type="button"
                className={settings.gitSync.schedule === mode ? "active" : ""}
                onClick={() =>
                  onChange((prev) => ({
                    ...prev,
                    gitSync: { ...prev.gitSync, schedule: mode },
                  }))
                }
              >
                {t(`git.schedule.${mode}`)}
              </button>
            ))}
          </div>
        </div>

        {settings.gitSync.schedule === "interval" && (
          <div className="setting-row">
            <div>
              <div className="setting-title">{t("git.interval.title")}</div>
              <div className="setting-sub">{t("git.interval.sub")}</div>
            </div>
            <select
              className="settings-select"
              value={settings.gitSync.intervalMinutes}
              onChange={(e) =>
                onChange((prev) => ({
                  ...prev,
                  gitSync: { ...prev.gitSync, intervalMinutes: Number(e.target.value) },
                }))
              }
            >
              <option value={15}>{t("git.interval.15m")}</option>
              <option value={30}>{t("git.interval.30m")}</option>
              <option value={60}>{t("git.interval.1h")}</option>
              <option value={360}>{t("git.interval.6h")}</option>
            </select>
          </div>
        )}

        {settings.gitSync.schedule === "daily" && (
          <div className="setting-row">
            <div>
              <div className="setting-title">{t("git.dailyTime.title")}</div>
              <div className="setting-sub">{t("git.dailyTime.sub")}</div>
            </div>
            <input
              type="time"
              className="settings-text-input"
              style={{ width: 120 }}
              value={settings.gitSync.dailyTime}
              onChange={(e) =>
                onChange((prev) => ({
                  ...prev,
                  gitSync: { ...prev.gitSync, dailyTime: e.target.value || "21:00" },
                }))
              }
            />
          </div>
        )}

        {settings.gitSync.schedule === "weekly" && (
          <div className="setting-row">
            <div>
              <div className="setting-title">{t("git.weeklyDay.title")}</div>
              <div className="setting-sub">{t("git.weeklyDay.sub")}</div>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <select
                className="settings-select"
                value={settings.gitSync.weeklyDay}
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    gitSync: { ...prev.gitSync, weeklyDay: Number(e.target.value) },
                  }))
                }
              >
                {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                  <option key={d} value={d}>
                    {t(`lib.weekday.${d}`)}
                  </option>
                ))}
              </select>
              <input
                type="time"
                className="settings-text-input"
                style={{ width: 112 }}
                value={settings.gitSync.weeklyTime}
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    gitSync: { ...prev.gitSync, weeklyTime: e.target.value || "20:00" },
                  }))
                }
              />
            </div>
          </div>
        )}

        <div className="setting-row">
          <div>
            <div className="setting-title">{t("git.pullBeforePush.title")}</div>
            <div className="setting-sub">{t("git.pullBeforePush.sub")}</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.gitSync.pullBeforePush}
            className={`toggle-switch ${settings.gitSync.pullBeforePush ? "on" : ""}`}
            onClick={() =>
              onChange((prev) => ({
                ...prev,
                gitSync: { ...prev.gitSync, pullBeforePush: !prev.gitSync.pullBeforePush },
              }))
            }
          />
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-title">{t("git.commitTemplate.title")}</div>
            <div className="setting-sub">{t("git.commitTemplate.sub")}</div>
          </div>
          <input
            className="settings-text-input"
            style={{ width: 220 }}
            value={settings.gitSync.commitTemplate}
            onChange={(e) =>
              onChange((prev) => ({
                ...prev,
                gitSync: { ...prev.gitSync, commitTemplate: e.target.value },
              }))
            }
            placeholder="vault backup: {{date}} {{time}}"
          />
        </div>
      </div>

      {/* 5. Sync History (Last syncs & errors) */}
      <div className="git-card">
        <div className="git-card-row-head">
          <div className="setting-title">{t("git.history.title")}</div>
          {syncHistory.length > 0 && (
            <button
              type="button"
              className="git-text-btn"
              onClick={onClearSyncHistory}
            >
              {t("git.history.clear")}
            </button>
          )}
        </div>

        {syncHistory.length === 0 ? (
          <div className="setting-sub">{t("git.history.empty")}</div>
        ) : (
          <div className="git-history-list">
            {syncHistory.slice(0, 8).map((entry) => (
              <div
                key={entry.id}
                className={`git-history-row ${entry.status === "error" ? "is-error" : ""}`}
              >
                <span className={`git-history-icon ${entry.status}`}>
                  {entry.status === "ok" ? (
                    <CheckCircle2 size={13} />
                  ) : (
                    <AlertTriangle size={13} />
                  )}
                </span>
                <div className="git-history-body">
                  <div className="git-history-top">
                    <span className="git-history-action">
                      {t(`git.history.action.${entry.action}`)}
                    </span>
                    {entry.commitHash && (
                      <code className="git-commit-hash">{entry.commitHash}</code>
                    )}
                    <span className="git-commit-date" style={{ marginLeft: "auto" }}>
                      {formatDateTime(entry.timestamp)}
                    </span>
                  </div>
                  <div className="git-history-summary">{entry.summary}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 6. Recent commits */}
      {status && status.recent_commits.length > 0 && (
        <div>
          <div className="section-label" style={{ padding: "2px 0 6px" }}>
            {t("git.recentCommits")}
          </div>
          <div className="git-commits-list">
            {status.recent_commits.map((c) => (
              <div key={c.hash} className="git-commit-row">
                <GitCommitHorizontal size={13} className="git-commit-icon" />
                <code className="git-commit-hash">{c.hash}</code>
                <span className="git-commit-msg truncate">{c.message}</span>
                <span className="git-commit-date">{c.date}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
