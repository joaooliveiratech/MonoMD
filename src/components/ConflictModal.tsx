import { useMemo, useState } from "react";
import { Files, GitCompare, HardDrive, PencilLine, X } from "lucide-react";
import { computeSideBySideDiff } from "../lib/diff";
import { getNoteDisplayName } from "../lib/paths";
import { SideBySideDiff } from "./SideBySideDiff";
import { ModalShell } from "./ui/ModalShell";
import { t, useLanguage } from "../i18n";

export type ConflictChoice = "both" | "mine" | "disk";

interface ConflictModalProps {
  notePath: string;
  myContent: string;
  diskContent: string;
  onResolve: (choice: ConflictChoice) => Promise<void>;
  onClose: () => void;
}

export function ConflictModal({
  notePath,
  myContent,
  diskContent,
  onResolve,
  onClose,
}: ConflictModalProps) {
  useLanguage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const diff = useMemo(
    () => computeSideBySideDiff(diskContent, myContent),
    [diskContent, myContent]
  );

  const resolve = async (choice: ConflictChoice) => {
    setBusy(true);
    setError(null);
    try {
      await onResolve(choice);
    } catch (err) {
      setError(String(err));
      setBusy(false);
    }
  };

  return (
    <ModalShell
      open
      onClose={onClose}
      ariaLabel={t("conflict.title", { name: getNoteDisplayName(notePath) })}
      cardClassName="modal-card dataview-modal history-modal-wide conflict-modal"
    >
      <div className="dataview-modal-header">
        <div className="dataview-modal-title">
          <GitCompare size={16} />
          <span>{t("conflict.title", { name: getNoteDisplayName(notePath) })}</span>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={onClose}
          aria-label={t("app.modal.close")}
        >
          <X size={16} />
        </button>
      </div>
      <p className="conflict-explanation">{t("conflict.explanation")}</p>
      {error && (
        <div className="sync-banner err conflict-error">
          <span>{error}</span>
        </div>
      )}
      <div className="conflict-diff">
        <SideBySideDiff
          diff={diff}
          leftLabel={t("conflict.diskColumn")}
          rightLabel={t("conflict.mineColumn")}
        />
      </div>
      <div className="feature-modal-footer">
        <button
          type="button"
          className="btn-secondary"
          disabled={busy}
          onClick={() => void resolve("disk")}
        >
          <HardDrive size={13} />
          <span>{t("conflict.useDisk")}</span>
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={busy}
          onClick={() => void resolve("mine")}
        >
          <PencilLine size={13} />
          <span>{t("conflict.useMine")}</span>
        </button>
        <button
          type="button"
          className="btn-primary"
          autoFocus
          disabled={busy}
          onClick={() => void resolve("both")}
        >
          <Files size={13} />
          <span>{t("conflict.keepBoth")}</span>
        </button>
      </div>
    </ModalShell>
  );
}
