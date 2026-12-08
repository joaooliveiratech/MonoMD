import { useEffect, useState } from "react";
import { GitCommitHorizontal, History, RotateCcw, X } from "lucide-react";
import { gitNoteContentAt, gitNoteDiff, gitNoteHistory } from "../lib/vaultApi";
import type { NoteVersionEntry } from "../types";
import { t, useLanguage } from "../i18n";

interface NoteHistoryModalProps {
  open: boolean;
  vaultPath: string;
  notePath: string;
  onRestoreContent: (content: string, shortHash: string) => void;
  onClose: () => void;
}

export function NoteHistoryModal({
  open,
  vaultPath,
  notePath,
  onRestoreContent,
  onClose,
}: NoteHistoryModalProps) {
  useLanguage();
  const [entries, setEntries] = useState<NoteVersionEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [diffText, setDiffText] = useState<string>("");
  const [diffLoading, setDiffLoading] = useState(false);
  const [confirmingRestore, setConfirmingRestore] = useState(false);

  useEffect(() => {
    if (!open || !vaultPath || !notePath) return;
    let active = true;
    setLoading(true);
    setError(null);
    setConfirmingRestore(false);
    gitNoteHistory(vaultPath, notePath, 50)
      .then((list) => {
        if (!active) return;
        setEntries(list);
        setSelectedHash(list[0]?.full_hash ?? null);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setEntries([]);
        setSelectedHash(null);
        setError(String(err));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, vaultPath, notePath]);

  useEffect(() => {
    if (!open || !vaultPath || !notePath || !selectedHash) {
      setDiffText("");
      return;
    }
    let active = true;
    setDiffLoading(true);
    setConfirmingRestore(false);
    gitNoteDiff(vaultPath, notePath, selectedHash)
      .then((txt) => {
        if (active) {
          setDiffText(txt);
          setDiffLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setDiffText(String(err));
          setDiffLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [open, vaultPath, notePath, selectedHash]);

  if (!open) return null;

  const selectedEntry = entries.find((e) => e.full_hash === selectedHash) || null;
  const noteName = notePath.split("/").pop()?.replace(/\.md$/i, "") || notePath;

  const handleConfirmRestore = async () => {
    if (!selectedEntry) return;
    try {
      const restored = await gitNoteContentAt(vaultPath, notePath, selectedEntry.full_hash);
      onRestoreContent(restored, selectedEntry.short_hash);
      onClose();
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal-card dataview-modal history-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t("history.modalTitle", { name: noteName })}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      >
        <div className="dataview-modal-header">
          <div className="dataview-modal-title">
            <History size={16} />
            <span>{t("history.modalTitle", { name: noteName })}</span>
            {entries.length > 0 && (
              <span className="dataview-count-badge">
                {t("history.commitsCount", { count: entries.length })}
              </span>
            )}
          </div>
          <div className="dataview-modal-actions">
            {selectedEntry && !confirmingRestore && (
              <button
                type="button"
                className="dataview-copy-btn"
                onClick={() => setConfirmingRestore(true)}
              >
                <RotateCcw size={13} />
                <span>{t("history.restoreBtn")}</span>
              </button>
            )}
            {selectedEntry && confirmingRestore && (
              <div className="history-confirm-group">
                <span className="history-confirm-label">
                  {t("history.restoreConfirm", { hash: selectedEntry.short_hash })}
                </span>
                <button
                  type="button"
                  className="btn-primary history-confirm-btn"
                  onClick={() => void handleConfirmRestore()}
                >
                  {t("history.restoreConfirmYes")}
                </button>
                <button
                  type="button"
                  className="btn-secondary history-confirm-btn"
                  onClick={() => setConfirmingRestore(false)}
                >
                  {t("app.dialog.cancel")}
                </button>
              </div>
            )}
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              aria-label={t("app.modal.close")}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="history-body">
          {loading ? (
            <div className="dataview-empty">{t("wikilink.loading")}</div>
          ) : error ? (
            <div className="dataview-empty">{error}</div>
          ) : entries.length === 0 ? (
            <div className="dataview-empty">{t("history.noCommits")}</div>
          ) : (
            <>
              <div className="history-list">
                {entries.map((entry) => (
                  <button
                    key={entry.full_hash}
                    type="button"
                    className={`history-item ${entry.full_hash === selectedHash ? "active" : ""}`}
                    onClick={() => setSelectedHash(entry.full_hash)}
                  >
                    <div className="history-item-top">
                      <GitCommitHorizontal size={12} />
                      <code className="history-hash">{entry.short_hash}</code>
                      <span className="history-date">{entry.date}</span>
                    </div>
                    <div className="history-msg truncate">{entry.message}</div>
                    {entry.author && <div className="history-author truncate">{entry.author}</div>}
                  </button>
                ))}
              </div>
              <div className="history-diff-pane">
                {diffLoading ? (
                  <div className="dataview-empty">{t("wikilink.loading")}</div>
                ) : (
                  <pre className="history-diff-pre">
                    {diffText.split("\n").map((line, idx) => {
                      const cls = line.startsWith("+") && !line.startsWith("+++")
                        ? "diff-add"
                        : line.startsWith("-") && !line.startsWith("---")
                          ? "diff-del"
                          : line.startsWith("@@")
                            ? "diff-hunk"
                            : "diff-ctx";
                      return (
                        <div key={idx} className={`diff-line ${cls}`}>
                          {line || " "}
                        </div>
                      );
                    })}
                  </pre>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
