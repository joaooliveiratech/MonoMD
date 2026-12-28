import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  RefreshCw,
  Send,
  Settings,
  X,
} from "lucide-react";
import { t, useLanguage } from "../i18n";
import { expandCommitMessage } from "../lib/gitSchedule";
import { getGitStatus, gitCommitAndPush, gitPull } from "../lib/vaultApi";
import { ModalShell } from "./ui/ModalShell";
import type { GitStatus, GitSyncConfig, GitSyncLogEntry } from "../types";

interface GitCommitModalProps {
  vaultPath: string;
  gitConfig: GitSyncConfig;
  onSyncComplete: (status: GitStatus, syncedAtIso?: string) => void;
  onRecordSyncLog?: (entry: Omit<GitSyncLogEntry, "id" | "timestamp">) => void;
  onAfterPull: () => Promise<void>;
  onOpenGitSettings: () => void;
  onClose: () => void;
}

export function GitCommitModal({
  vaultPath,
  gitConfig,
  onSyncComplete,
  onRecordSyncLog,
  onAfterPull,
  onOpenGitSettings,
  onClose,
}: GitCommitModalProps) {
  useLanguage();
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshStatus = useCallback(async () => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    try {
      const st = await getGitStatus(vaultPath);
      if (!mountedRef.current || reqId !== requestIdRef.current) return;
      setStatus(st);
      setMessage((prev) =>
        prev.trim()
          ? prev
          : expandCommitMessage(gitConfig.commitTemplate, st.changed_files.length)
      );
    } catch (err) {
      if (!mountedRef.current || reqId !== requestIdRef.current) return;
      setFeedback({ kind: "err", text: t("git.msg.error", { error: String(err) }) });
    } finally {
      if (mountedRef.current && reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [vaultPath, gitConfig.commitTemplate]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const handleRun = async (push: boolean) => {
    if (!status?.is_repo || working) return;
    setWorking(true);
    setFeedback(null);
    try {
      const commitMsg =
        message.trim() ||
        expandCommitMessage(gitConfig.commitTemplate, status.changed_files.length);
      const profile = gitConfig.profile;
      const res = await gitCommitAndPush(
        vaultPath,
        commitMsg,
        push,
        gitConfig.pullBeforePush,
        status.branch,
        profile?.authorName,
        profile?.authorEmail,
        profile?.signingKey
      );
      const nextStatus = await getGitStatus(vaultPath);
      setStatus(nextStatus);
      setMessage(expandCommitMessage(gitConfig.commitTemplate, nextStatus.changed_files.length));
      onSyncComplete(nextStatus, res.pushed ? new Date().toISOString() : undefined);
      onRecordSyncLog?.({
        action: push ? "push" : "commit",
        status: "ok",
        summary: res.summary,
        commitHash: res.commit_hash,
        author: profile ? `${profile.authorName} <${profile.authorEmail}>` : null,
      });
      setFeedback({ kind: "ok", text: t("git.msg.synced", { summary: res.summary }) });
    } catch (err) {
      onRecordSyncLog?.({
        action: push ? "push" : "commit",
        status: "error",
        summary: String(err),
      });
      setFeedback({ kind: "err", text: t("git.msg.error", { error: String(err) }) });
    } finally {
      setWorking(false);
    }
  };

  const handlePull = async () => {
    if (!status?.is_repo || !status.has_remote || working) return;
    setWorking(true);
    setFeedback(null);
    try {
      const res = await gitPull(vaultPath, status.branch);
      await onAfterPull();
      const nextStatus = await getGitStatus(vaultPath);
      setStatus(nextStatus);
      onSyncComplete(nextStatus);
      onRecordSyncLog?.({
        action: "pull",
        status: "ok",
        summary: res.summary,
      });
      setFeedback({ kind: "ok", text: t("git.msg.synced", { summary: res.summary }) });
    } catch (err) {
      onRecordSyncLog?.({
        action: "pull",
        status: "error",
        summary: String(err),
      });
      setFeedback({ kind: "err", text: t("git.msg.error", { error: String(err) }) });
    } finally {
      setWorking(false);
    }
  };

  const hasChanges = (status?.changed_files.length ?? 0) > 0;
  const hasAhead = (status?.ahead ?? 0) > 0;
  const canCommit = Boolean(status?.is_repo && hasChanges && !working);
  const canPush = Boolean(status?.is_repo && status?.has_remote && (hasChanges || hasAhead) && !working);

  return (
    <ModalShell
      open={true}
      onClose={onClose}
      ariaLabel={t("gitModal.title")}
      cardClassName="git-commit-modal"
    >
        <div className="git-modal-header">
          <div className="git-modal-title-wrap">
            <GitBranch size={15} />
            <h3>{t("gitModal.title")}</h3>
            {status?.is_repo && (
              <span className="sync-badge ok">{status.branch}</span>
            )}
            {status?.provider && status.provider !== "none" && (
              <span className="sync-badge">{t(`git.provider.${status.provider}`)}</span>
            )}
          </div>
          <div style={{ display: "flex", gap: 4 }}>
            <button
              type="button"
              className="icon-btn"
              disabled={loading || working}
              onClick={() => void refreshStatus()}
              title={t("cloud.refresh")}
              aria-label={t("cloud.refresh")}
            >
              <RefreshCw size={13} className={loading ? "spin-icon" : ""} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                onClose();
                onOpenGitSettings();
              }}
              title={t("gitModal.configure")}
              aria-label={t("gitModal.configure")}
            >
              <Settings size={14} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              aria-label={t("settings.close")}
            >
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="git-modal-body">
          {loading ? (
            <div className="sync-loading-row">
              <Loader2 size={16} className="spin-icon" />
            </div>
          ) : !status?.git_available ? (
            <div className="sync-banner err">
              <AlertTriangle size={14} />
              <span>{t("git.notInstalled")}</span>
            </div>
          ) : !status.is_repo ? (
            <div className="sync-banner warn">
              <AlertTriangle size={14} />
              <span>{t("git.notRepo.title")}</span>
              <button
                type="button"
                className="btn-primary"
                style={{ marginLeft: "auto" }}
                onClick={() => {
                  onClose();
                  onOpenGitSettings();
                }}
              >
                {t("gitModal.configure")}
              </button>
            </div>
          ) : (
            <>
              {!status.has_remote && (
                <div className="sync-banner warn">
                  <AlertTriangle size={14} />
                  <span>{t("gitModal.noRemote")}</span>
                </div>
              )}

              {feedback && (
                <div className={`sync-banner ${feedback.kind === "ok" ? "ok" : "err"}`}>
                  {feedback.kind === "ok" ? (
                    <CheckCircle2 size={14} />
                  ) : (
                    <AlertTriangle size={14} />
                  )}
                  <span>{feedback.text}</span>
                </div>
              )}

              <div>
                <div className="section-label" style={{ padding: "0 0 6px" }}>
                  {t("gitModal.changesTitle", { count: status.changed_files.length })}
                </div>
                {status.changed_files.length === 0 ? (
                  <div className="git-empty-box">
                    <span>{t("gitModal.noChanges")}</span>
                    {hasAhead ? (
                      <span className="sync-badge ok">
                        {t("gitModal.aheadInfo", { count: status.ahead })}
                      </span>
                    ) : (
                      <span className="sync-badge muted">{t("gitModal.upToDate")}</span>
                    )}
                  </div>
                ) : (
                  <div className="git-changes-list">
                    {status.changed_files.slice(0, 40).map((f) => (
                      <div key={`${f.status}-${f.path}`} className="git-change-row">
                        <span className={`git-status-pill ${f.status}`}>
                          {f.status.slice(0, 1).toUpperCase()}
                        </span>
                        <span className="truncate">{f.path}</span>
                      </div>
                    ))}
                    {status.changed_files.length > 40 && (
                      <div className="git-change-row" style={{ opacity: 0.7 }}>
                        +{status.changed_files.length - 40}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label className="section-label" style={{ display: "block", padding: "0 0 6px" }}>
                  {t("gitModal.messageLabel")}
                </label>
                <input
                  autoFocus
                  className="git-commit-input"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder={t("gitModal.messagePh")}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      (e.metaKey || e.ctrlKey) &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault();
                      if (canPush) void handleRun(true);
                      else if (canCommit) void handleRun(false);
                    }
                  }}
                />
              </div>

              <div className="git-modal-actions">
                {status.has_remote && (
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={working}
                    onClick={() => void handlePull()}
                  >
                    <Download size={12} /> {t("gitModal.pull")}
                  </button>
                )}
                <div style={{ flex: 1 }} />
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={!canCommit}
                  onClick={() => void handleRun(false)}
                >
                  <GitCommitHorizontal size={12} /> {t("gitModal.commitOnly")}
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={!canPush}
                  onClick={() => void handleRun(true)}
                >
                  {working ? (
                    <Loader2 size={12} className="spin-icon" />
                  ) : (
                    <Send size={12} />
                  )}
                  {working
                    ? t("gitModal.working")
                    : !hasChanges && hasAhead
                      ? t("gitModal.pushExisting")
                      : t("gitModal.commitAndPush")}
                </button>
              </div>
            </>
          )}
        </div>
    </ModalShell>
  );
}
