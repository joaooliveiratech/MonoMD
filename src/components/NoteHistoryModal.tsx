import { useEffect, useMemo, useState } from "react";
import {
  Columns2,
  Copy,
  FileDiff,
  GitCommitHorizontal,
  History,
  RotateCcw,
  X,
} from "lucide-react";
import { gitNoteContentAt, gitNoteDiff, gitNoteHistory } from "../lib/vaultApi";
import { applyHunkRestore, computeSideBySideDiff, type DiffHunk } from "../lib/diff";
import { getNoteDisplayName } from "../lib/paths";
import { ModalShell } from "./ui/ModalShell";
import type { NoteVersionEntry } from "../types";
import { t, useLanguage } from "../i18n";

interface NoteHistoryModalProps {
  open: boolean;
  vaultPath: string;
  notePath: string;
  currentContent: string;
  onRestoreContent: (content: string, shortHash: string) => void;
  onCopySnippet?: (text: string) => void;
  onClose: () => void;
}

export function NoteHistoryModal({
  open,
  vaultPath,
  notePath,
  currentContent,
  onRestoreContent,
  onCopySnippet,
  onClose,
}: NoteHistoryModalProps) {
  useLanguage();
  const [entries, setEntries] = useState<NoteVersionEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"side-by-side" | "unified">("side-by-side");
  const [oldContent, setOldContent] = useState<string | null>(null);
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
      setOldContent(null);
      return;
    }
    let active = true;
    setDiffLoading(true);
    setOldContent(null);
    setConfirmingRestore(false);
    Promise.all([
      gitNoteContentAt(vaultPath, notePath, selectedHash),
      gitNoteDiff(vaultPath, notePath, selectedHash),
    ])
      .then(([histContent, patch]) => {
        if (active) {
          setOldContent(histContent);
          setDiffText(patch);
          setDiffLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setDiffText(String(err));
          setOldContent(null);
          setDiffLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [open, vaultPath, notePath, selectedHash]);

  const sideBySide = useMemo(() => {
    if (!open || viewMode !== "side-by-side" || !selectedHash || oldContent === null) {
      return { rows: [], hunks: [] };
    }
    return computeSideBySideDiff(oldContent, currentContent);
  }, [open, viewMode, selectedHash, oldContent, currentContent]);

  if (!open) return null;

  const selectedEntry = entries.find((e) => e.full_hash === selectedHash) || null;
  const noteName = getNoteDisplayName(notePath);
  const canRestore = Boolean(selectedEntry && !diffLoading && oldContent !== null);

  const handleConfirmRestore = async () => {
    if (!selectedEntry || diffLoading) return;
    try {
      const restored =
        oldContent !== null
          ? oldContent
          : await gitNoteContentAt(vaultPath, notePath, selectedEntry.full_hash);
      onRestoreContent(restored, selectedEntry.short_hash);
      onClose();
    } catch (err) {
      setError(String(err));
    }
  };

  const handleRestoreHunk = (hunk: DiffHunk) => {
    if (!selectedEntry) return;
    const next = applyHunkRestore(currentContent, hunk);
    onRestoreContent(next, `${selectedEntry.short_hash} (hunk)`);
  };

  const handleCopyHunk = (hunk: DiffHunk) => {
    const snippet = hunk.oldLines.join("\n");
    if (onCopySnippet) {
      onCopySnippet(snippet);
    } else if (navigator.clipboard) {
      void navigator.clipboard.writeText(snippet);
    }
  };

  const seenHunks = new Set<number>();

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      ariaLabel={t("history.modalTitle", { name: noteName })}
      cardClassName="modal-card dataview-modal history-modal history-modal-wide"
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
            <div className="history-mode-toggle">
              <button
                type="button"
                className={`qc-pill ${viewMode === "side-by-side" ? "active" : ""}`}
                onClick={() => setViewMode("side-by-side")}
              >
                <Columns2 size={12} />
                <span>{t("history.sideBySide")}</span>
              </button>
              <button
                type="button"
                className={`qc-pill ${viewMode === "unified" ? "active" : ""}`}
                onClick={() => setViewMode("unified")}
              >
                <FileDiff size={12} />
                <span>{t("history.unified")}</span>
              </button>
            </div>
            {selectedEntry && !confirmingRestore && (
              <button
                type="button"
                className="dataview-copy-btn"
                disabled={!canRestore}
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
                  disabled={!canRestore}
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
                ) : viewMode === "unified" ? (
                  <pre className="history-diff-pre">
                    {diffText.split("\n").map((line, idx) => {
                      const cls =
                        line.startsWith("+") && !line.startsWith("+++")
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
                ) : (
                  <div className="sbs-diff-container">
                    <div className="sbs-diff-header">
                      <span>
                        {t("history.versionColumn", {
                          hash: selectedEntry?.short_hash || "",
                        })}
                      </span>
                      <span>{t("history.currentColumn")}</span>
                    </div>
                    <div className="sbs-diff-rows">
                      {sideBySide.rows.map((row, idx) => {
                        const showHunkBar =
                          row.hunkId !== undefined && !seenHunks.has(row.hunkId);
                        if (row.hunkId !== undefined) seenHunks.add(row.hunkId);
                        const hunk =
                          row.hunkId !== undefined
                            ? sideBySide.hunks[row.hunkId]
                            : null;
                        return (
                          <div key={idx}>
                            {showHunkBar && hunk && (
                              <div className="sbs-hunk-bar">
                                <span className="sbs-hunk-label">
                                  {t("history.hunkLabel", { num: hunk.id + 1 })}
                                </span>
                                <div className="sbs-hunk-actions">
                                  {hunk.oldLines.length > 0 && (
                                    <button
                                      type="button"
                                      className="sbs-hunk-btn"
                                      onClick={() => handleCopyHunk(hunk)}
                                    >
                                      <Copy size={11} />
                                      <span>{t("history.copySnippet")}</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="sbs-hunk-btn primary"
                                    onClick={() => handleRestoreHunk(hunk)}
                                  >
                                    <RotateCcw size={11} />
                                    <span>{t("history.restoreHunk")}</span>
                                  </button>
                                </div>
                              </div>
                            )}
                            <div className={`sbs-row sbs-${row.kind}`}>
                              <div className="sbs-cell sbs-left">
                                <span className="sbs-ln">
                                  {row.leftLineNo ?? ""}
                                </span>
                                <span className="sbs-code">
                                  {row.leftTokens
                                    ? row.leftTokens.map((tok, ti) =>
                                        tok.changed ? (
                                          <mark key={ti} className="sbs-word-del">
                                            {tok.text}
                                          </mark>
                                        ) : (
                                          <span key={ti}>{tok.text}</span>
                                        )
                                      )
                                    : row.leftText || " "}
                                </span>
                              </div>
                              <div className="sbs-cell sbs-right">
                                <span className="sbs-ln">
                                  {row.rightLineNo ?? ""}
                                </span>
                                <span className="sbs-code">
                                  {row.rightTokens
                                    ? row.rightTokens.map((tok, ti) =>
                                        tok.changed ? (
                                          <mark key={ti} className="sbs-word-add">
                                            {tok.text}
                                          </mark>
                                        ) : (
                                          <span key={ti}>{tok.text}</span>
                                        )
                                      )
                                    : row.rightText || " "}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
    </ModalShell>
  );
}
