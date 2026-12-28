import { useEffect, useState } from "react";
import { ImageOff, Trash2, X } from "lucide-react";
import { deleteVaultEntry, findOrphanAttachments } from "../lib/vaultApi";
import { buildVaultAssetUrl, isImageTarget } from "../lib/vaultAssets";
import { formatBytes } from "../lib/dates";
import { ModalShell } from "./ui/ModalShell";
import type { OrphanAttachment } from "../types";
import { t, useLanguage } from "../i18n";

interface OrphanAttachmentsModalProps {
  open: boolean;
  vaultPath: string;
  onChanged: () => void;
  onClose: () => void;
}

export function OrphanAttachmentsModal({
  open,
  vaultPath,
  onChanged,
  onClose,
}: OrphanAttachmentsModalProps) {
  useLanguage();
  const [orphans, setOrphans] = useState<OrphanAttachment[]>([]);
  const [loading, setLoading] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !vaultPath) return;
    let active = true;
    setLoading(true);
    setConfirmAll(false);
    setError(null);
    findOrphanAttachments(vaultPath)
      .then((res) => {
        if (active) {
          setOrphans(res);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setOrphans([]);
          setError(String(err));
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [open, vaultPath]);

  if (!open) return null;

  const totalBytes = orphans.reduce((sum, item) => sum + item.size_bytes, 0);

  const handleDeleteOne = async (item: OrphanAttachment) => {
    setBusyPath(item.rel_path);
    setError(null);
    try {
      await deleteVaultEntry(vaultPath, item.rel_path);
      setOrphans((prev) => prev.filter((o) => o.rel_path !== item.rel_path));
      onChanged();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusyPath(null);
    }
  };

  const handleDeleteAll = async () => {
    setBusyPath("__all__");
    setError(null);
    const deleted = new Set<string>();
    const failures: string[] = [];
    try {
      for (const item of orphans) {
        try {
          await deleteVaultEntry(vaultPath, item.rel_path);
          deleted.add(item.rel_path);
        } catch (err) {
          failures.push(`${item.file_name}: ${String(err)}`);
        }
      }
      if (deleted.size > 0) {
        setOrphans((prev) => prev.filter((o) => !deleted.has(o.rel_path)));
        onChanged();
      }
      if (failures.length > 0) {
        setError(failures.join("; "));
      }
      setConfirmAll(false);
    } finally {
      setBusyPath(null);
    }
  };

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      ariaLabel={t("orphans.modalTitle")}
      cardClassName="modal-card dataview-modal orphans-modal"
    >
        <div className="dataview-modal-header">
          <div className="dataview-modal-title">
            <ImageOff size={16} />
            <span>{t("orphans.modalTitle")}</span>
            <span className="dataview-count-badge">
              {t("orphans.summary", {
                count: orphans.length,
                size: formatBytes(totalBytes),
              })}
            </span>
          </div>
          <div className="dataview-modal-actions">
            {orphans.length > 0 && !confirmAll && (
              <button
                type="button"
                className="btn-danger history-confirm-btn"
                onClick={() => setConfirmAll(true)}
                disabled={busyPath !== null}
              >
                <Trash2 size={12} />
                <span>{t("orphans.trashAll")}</span>
              </button>
            )}
            {orphans.length > 0 && confirmAll && (
              <div className="history-confirm-group">
                <span className="history-confirm-label">
                  {t("orphans.trashAllConfirm", { count: orphans.length })}
                </span>
                <button
                  type="button"
                  className="btn-danger history-confirm-btn"
                  onClick={() => void handleDeleteAll()}
                  disabled={busyPath !== null}
                >
                  {t("orphans.confirmYes")}
                </button>
                <button
                  type="button"
                  className="btn-secondary history-confirm-btn"
                  onClick={() => setConfirmAll(false)}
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

        <div className="tasks-list-scroll">
          {error && (
            <div className="sync-banner err" style={{ margin: "8px 12px" }}>
              <span>{error}</span>
            </div>
          )}
          {loading ? (
            <div className="dataview-empty">{t("wikilink.loading")}</div>
          ) : orphans.length === 0 ? (
            <div className="dataview-empty">{t("orphans.noneFound")}</div>
          ) : (
            orphans.map((item) => (
              <div key={item.rel_path} className="orphan-row">
                {isImageTarget(item.rel_path) ? (
                  <img
                    className="orphan-thumb"
                    src={buildVaultAssetUrl(item.rel_path)}
                    alt={item.file_name}
                    loading="lazy"
                  />
                ) : (
                  <div className="orphan-thumb" aria-hidden="true">
                    <ImageOff size={16} />
                  </div>
                )}
                <div className="orphan-info">
                  <div className="orphan-name truncate">{item.file_name}</div>
                  <div className="orphan-meta truncate">
                    {item.rel_path} · {formatBytes(item.size_bytes)}
                  </div>
                </div>
                <button
                  type="button"
                  className="icon-btn danger"
                  disabled={busyPath !== null}
                  onClick={() => void handleDeleteOne(item)}
                  title={t("orphans.moveToTrash")}
                  aria-label={t("orphans.moveToTrash")}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))
          )}
        </div>
    </ModalShell>
  );
}
