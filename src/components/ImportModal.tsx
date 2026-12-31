import { useState } from "react";
import { FolderInput, FolderOpen, X } from "lucide-react";
import { formatBytes } from "../lib/dates";
import { pickImportFolder, previewImport, runImport } from "../lib/vaultApi";
import type { ImportPreview, ImportResult } from "../types";
import { ModalShell } from "./ui/ModalShell";
import { t, useLanguage } from "../i18n";

const FORMAT_NAMES: Record<ImportPreview["format"], string> = {
  obsidian: "Obsidian",
  notion: "Notion",
  markdown: "Markdown",
};

interface ImportModalProps {
  vaultPath: string;
  onImported: (result: ImportResult) => Promise<void>;
  onClose: () => void;
}

export function ImportModal({ vaultPath, onImported, onClose }: ImportModalProps) {
  useLanguage();
  const [sourcePath, setSourcePath] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [destination, setDestination] = useState("");
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const guarded = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const choose = () =>
    guarded(async () => {
      const picked = await pickImportFolder();
      if (!picked) return;
      setPreview(null);
      setResult(null);
      setSourcePath(picked);
      const next = await previewImport(vaultPath, picked);
      setPreview(next);
      setDestination(next.destination);
    });

  const confirm = () =>
    guarded(async () => {
      if (!sourcePath) return;
      const imported = await runImport(vaultPath, sourcePath, destination);
      setResult(imported);
      await onImported(imported);
    });

  const counts = preview && [
    { label: t("import.notes"), count: preview.notes },
    { label: t("import.tables"), count: preview.tables },
    { label: t("import.canvases"), count: preview.canvases },
    { label: t("import.attachments"), count: preview.attachments },
  ];
  const fileCount = counts?.reduce((total, entry) => total + entry.count, 0) ?? 0;
  const hiddenItems = preview ? fileCount - preview.items.length : 0;

  return (
    <ModalShell
      open
      onClose={busy ? () => {} : onClose}
      ariaLabel={t("import.title")}
      cardClassName="modal-card dataview-modal tasks-modal"
    >
      <div className="dataview-modal-header">
        <div className="dataview-modal-title">
          <FolderInput size={16} />
          <span>{t("import.title")}</span>
          {preview && (
            <span className="dataview-count-badge">{FORMAT_NAMES[preview.format]}</span>
          )}
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={onClose}
          disabled={busy}
          aria-label={t("app.modal.close")}
        >
          <X size={16} />
        </button>
      </div>
      <div className="tasks-list-scroll import-body">
        {error && (
          <div className="sync-banner err">
            <span>{error}</span>
          </div>
        )}
        {!preview && !busy && <p className="import-intro">{t("import.intro")}</p>}
        {busy && <div className="dataview-empty">{t("wikilink.loading")}</div>}
        {!busy && result && (
          <>
            <div className="sync-banner ok">
              <span>
                {t("import.done", { count: result.files_created, folder: result.destination })}
              </span>
            </div>
            {result.failures.length > 0 && (
              <div className="sync-banner err">
                <span>{t("import.failures", { count: result.failures.length })}</span>
              </div>
            )}
            {result.failures.map((failure) => (
              <div key={failure} className="import-item">
                {failure}
              </div>
            ))}
          </>
        )}
        {!busy && preview && !result && (
          <>
            <div className="import-counts">
              {counts?.map((entry) => (
                <div key={entry.label} className="import-count">
                  <strong>{entry.count}</strong>
                  <span>{entry.label}</span>
                </div>
              ))}
              <div className="import-count">
                <strong>{formatBytes(preview.total_bytes)}</strong>
                <span>{t("import.size")}</span>
              </div>
            </div>
            <label className="import-destination">
              <span>{t("import.destination")}</span>
              <input
                type="text"
                className="quick-replace-input"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
              />
            </label>
            <div className="import-items">
              {preview.items.map((item) => (
                <div key={item.source} className="import-item" title={item.source}>
                  <span className="truncate">{item.source}</span>
                  <span className="truncate">
                    {item.target.slice(preview.destination.length + 1)}
                  </span>
                </div>
              ))}
              {hiddenItems > 0 && (
                <div className="import-item">{t("kanban.more", { count: hiddenItems })}</div>
              )}
            </div>
            {preview.skipped.length > 0 && (
              <p className="import-intro">
                {t("import.skipped", { count: preview.skipped.length })}
              </p>
            )}
          </>
        )}
      </div>
      <div className="feature-modal-footer">
        <button
          type="button"
          className={preview ? "btn-secondary" : "btn-primary"}
          disabled={busy}
          onClick={() => void choose()}
        >
          <FolderOpen size={13} />
          <span>{preview ? t("import.chooseAnother") : t("import.choose")}</span>
        </button>
        {preview && !result && (
          <button
            type="button"
            className="btn-primary"
            disabled={busy || fileCount === 0 || !destination.trim()}
            onClick={() => void confirm()}
          >
            {t("import.confirm", { count: fileCount })}
          </button>
        )}
      </div>
    </ModalShell>
  );
}
