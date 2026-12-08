import { useEffect, useState } from "react";
import { ImageOff, Trash2, X } from "lucide-react";
import { deleteVaultEntry, findOrphanAttachments } from "../lib/vaultApi";
import { buildVaultAssetUrl } from "../lib/vaultAssets";
import type { OrphanAttachment } from "../types";
import { t, useLanguage } from "../i18n";

interface OrphanAttachmentsModalProps {
  open: boolean;
  vaultPath: string;
  onChanged: () => void;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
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

  useEffect(() => {
    if (!open || !vaultPath) return;
    let active = true;
    setLoading(true);
    setConfirmAll(false);
    findOrphanAttachments(vaultPath)
      .then((res) => {
        if (active) {
          setOrphans(res);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setOrphans([]);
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
    try {
      await deleteVaultEntry(vaultPath, item.rel_path);
      setOrphans((prev) => prev.filter((o) => o.rel_path !== item.rel_path));
      onChanged();
    } finally {
      setBusyPath(null);
    }
  };

  const handleDeleteAll = async () => {
    setBusyPath("__all__");
    try {
      for (const item of orphans) {
        await deleteVaultEntry(vaultPath, item.rel_path);
      }
      setOrphans([]);
      setConfirmAll(false);
      onChanged();
    } finally {
      setBusyPath(null);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal-card dataview-modal orphans-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t("orphans.modalTitle")}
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
          {loading ? (
            <div className="dataview-empty">{t("wikilink.loading")}</div>
          ) : orphans.length === 0 ? (
            <div className="dataview-empty">{t("orphans.noneFound")}</div>
          ) : (
            orphans.map((item) => (
              <div key={item.rel_path} className="orphan-row">
                <img
                  className="orphan-thumb"
                  src={buildVaultAssetUrl(item.rel_path)}
                  alt={item.file_name}
                  loading="lazy"
                />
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
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
