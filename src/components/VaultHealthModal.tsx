import { useMemo, useState } from "react";
import { CopyX, FilePlus, FileText, HeartPulse, Link2Off, Unlink, X } from "lucide-react";
import { checkVaultHealth } from "../lib/vaultHealth";
import type { VaultIndex } from "../types";
import { ModalShell } from "./ui/ModalShell";
import { t, useLanguage } from "../i18n";

type HealthTab = "broken" | "orphans" | "duplicates";

interface VaultHealthModalProps {
  index: VaultIndex;
  filePaths: string[];
  templatesFolder: string;
  dailyFolder: string;
  onOpenNote: (relPath: string, line?: number) => void;
  onCreateNote: (name: string) => Promise<void>;
  onClose: () => void;
}

export function VaultHealthModal({
  index,
  filePaths,
  templatesFolder,
  dailyFolder,
  onOpenNote,
  onCreateNote,
  onClose,
}: VaultHealthModalProps) {
  useLanguage();
  const health = useMemo(
    () =>
      checkVaultHealth(index, filePaths, { templates: templatesFolder, daily: dailyFolder }),
    [index, filePaths, templatesFolder, dailyFolder]
  );
  const [chosenTab, setChosenTab] = useState<HealthTab | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tabs = [
    {
      id: "broken" as const,
      label: t("health.broken"),
      count: health.brokenLinks.length,
      icon: <Link2Off size={13} />,
    },
    {
      id: "orphans" as const,
      label: t("health.orphans"),
      count: health.orphanNotes.length,
      icon: <Unlink size={13} />,
    },
    {
      id: "duplicates" as const,
      label: t("health.duplicates"),
      count: health.duplicateNames.length,
      icon: <CopyX size={13} />,
    },
  ];
  const tab = chosenTab ?? tabs.find((candidate) => candidate.count > 0)?.id ?? "broken";
  const problems = tabs.reduce((total, candidate) => total + candidate.count, 0);
  const isEmpty = tabs.every((candidate) => candidate.id !== tab || candidate.count === 0);

  const open = (relPath: string, line?: number) => {
    onOpenNote(relPath, line);
    onClose();
  };

  const create = async (name: string) => {
    setError(null);
    try {
      await onCreateNote(name);
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <ModalShell
      open
      onClose={onClose}
      ariaLabel={t("health.title")}
      cardClassName="modal-card dataview-modal tasks-modal"
    >
      <div className="dataview-modal-header">
        <div className="dataview-modal-title">
          <HeartPulse size={16} />
          <span>{t("health.title")}</span>
          <span className="dataview-count-badge">
            {t("health.summary", { notes: index.notes.length, problems })}
          </span>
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
      <div className="tasks-agenda-bar health-tabs" role="tablist">
        {tabs.map((candidate) => (
          <button
            key={candidate.id}
            type="button"
            role="tab"
            aria-selected={tab === candidate.id}
            className={`tasks-agenda-chip ${tab === candidate.id ? "active" : ""}`}
            onClick={() => setChosenTab(candidate.id)}
          >
            {candidate.icon}
            <span>{candidate.label}</span>
            <span className="tasks-agenda-count">{candidate.count}</span>
          </button>
        ))}
      </div>
      <div className="tasks-list-scroll">
        {error && (
          <div className="sync-banner err">
            <span>{error}</span>
          </div>
        )}
        {isEmpty && <div className="dataview-empty">{t("health.allGood")}</div>}
        {tab === "broken" &&
          health.brokenLinks.map((link) => (
            <div key={link.id} className="health-item">
              <div className="health-item-head">
                <span className="health-target">[[{link.target}]]</span>
                <button
                  type="button"
                  className="dataview-copy-btn"
                  onClick={() => void create(link.target)}
                >
                  <FilePlus size={13} />
                  <span>{t("health.createNote")}</span>
                </button>
              </div>
              {link.sources.map((source, idx) => (
                <button
                  key={`${source.source_path}:${source.line}:${idx}`}
                  type="button"
                  className="health-row"
                  onClick={() => open(source.source_path, source.line)}
                >
                  <span className="health-row-name truncate">{source.source_name}</span>
                  <span className="line-pill">L{source.line}</span>
                  <span className="health-row-detail truncate">{source.snippet}</span>
                </button>
              ))}
            </div>
          ))}
        {tab === "orphans" &&
          health.orphanNotes.map((note) => (
            <button
              key={note.path}
              type="button"
              className="health-row"
              onClick={() => open(note.path)}
            >
              <FileText size={13} />
              <span className="health-row-name truncate">{note.name}</span>
              <span className="health-row-detail truncate">{note.folder}</span>
            </button>
          ))}
        {tab === "duplicates" &&
          health.duplicateNames.map((group) => (
            <div key={group.notes[0].path} className="health-item">
              <div className="health-item-head">
                <span className="health-target">{group.name}</span>
              </div>
              {group.notes.map((note) => (
                <button
                  key={note.path}
                  type="button"
                  className="health-row"
                  onClick={() => open(note.path)}
                >
                  <FileText size={13} />
                  <span className="health-row-detail truncate">{note.path}</span>
                </button>
              ))}
            </div>
          ))}
      </div>
    </ModalShell>
  );
}
