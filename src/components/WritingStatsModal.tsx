import { useEffect, useMemo, useState } from "react";
import { BarChart3, Flame, Target, Trophy, X } from "lucide-react";
import { t, useLanguage } from "../i18n";
import { getWritingActivity } from "../lib/vaultApi";
import {
  buildHeatmapDays,
  computeGoalProgress,
  computeWritingSummary,
} from "../lib/writingStats";
import type { WritingDayActivity } from "../types";

interface WritingStatsModalProps {
  open: boolean;
  vaultPath: string;
  activeNoteWords: number;
  dailyWordGoal: number;
  noteWordGoal: number;
  showWordGoalInStatusBar: boolean;
  onUpdateGoals: (patch: {
    dailyWordGoal?: number;
    noteWordGoal?: number;
    showWordGoalInStatusBar?: boolean;
  }) => void;
  onClose: () => void;
}

export function WritingStatsModal({
  open,
  vaultPath,
  activeNoteWords,
  dailyWordGoal,
  noteWordGoal,
  showWordGoalInStatusBar,
  onUpdateGoals,
  onClose,
}: WritingStatsModalProps) {
  useLanguage();
  const [activity, setActivity] = useState<WritingDayActivity[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || !vaultPath) return;
    let active = true;
    setLoading(true);
    getWritingActivity(vaultPath, 91)
      .then((rows) => {
        if (active) {
          setActivity(rows);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, vaultPath]);

  const heatmap = useMemo(() => buildHeatmapDays(activity, 91), [activity]);
  const summary = useMemo(() => computeWritingSummary(heatmap), [heatmap]);

  if (!open) return null;

  const dailyProg = computeGoalProgress(summary.todayWords, dailyWordGoal);
  const noteProg = computeGoalProgress(activeNoteWords, noteWordGoal);

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal-card stats-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t("stats.title")}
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
            <BarChart3 size={16} />
            <span>{t("stats.title")}</span>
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

        <div className="stats-body">
          <div className="stats-kpi-grid">
            <div className="stats-kpi-card">
              <div className="stats-kpi-label">
                <Target size={13} />
                <span>{t("stats.todayWords")}</span>
              </div>
              <div className="stats-kpi-value">
                {summary.todayWords.toLocaleString()}
                {dailyWordGoal > 0 && (
                  <span className="stats-kpi-goal"> / {dailyWordGoal.toLocaleString()}</span>
                )}
              </div>
              {dailyWordGoal > 0 && (
                <div className="stats-progress-track">
                  <div
                    className={`stats-progress-fill ${dailyProg.reached ? "reached" : ""}`}
                    style={{ width: `${dailyProg.percent}%` }}
                  />
                </div>
              )}
            </div>

            <div className="stats-kpi-card">
              <div className="stats-kpi-label">
                <Flame size={13} />
                <span>{t("stats.currentStreak")}</span>
              </div>
              <div className="stats-kpi-value">
                {t("stats.daysCount", { count: summary.currentStreak })}
              </div>
              <div className="stats-kpi-sub">
                {t("stats.activeDays90", { count: summary.activeDays })}
              </div>
            </div>

            <div className="stats-kpi-card">
              <div className="stats-kpi-label">
                <Trophy size={13} />
                <span>{t("stats.bestStreak")}</span>
              </div>
              <div className="stats-kpi-value">
                {t("stats.daysCount", { count: summary.longestStreak })}
              </div>
              <div className="stats-kpi-sub">
                {t("stats.totalWords90", { count: summary.totalWordsWindow.toLocaleString() })}
              </div>
            </div>
          </div>

          <div className="stats-heatmap-section">
            <div className="stats-section-title">{t("stats.heatmapTitle")}</div>
            {loading ? (
              <div className="dataview-empty">{t("wikilink.loading")}</div>
            ) : (
              <>
                <div className="stats-heatmap-grid">
                  {heatmap.map((day) => (
                    <div
                      key={day.date}
                      className={`stats-heatmap-cell level-${day.level}`}
                      title={`${day.date} — ${t("stats.heatmapTooltip", {
                        words: day.words,
                        notes: day.notesCount,
                      })}`}
                    />
                  ))}
                </div>
                <div className="stats-heatmap-legend">
                  <span>{t("stats.less")}</span>
                  <span className="stats-heatmap-cell level-0" />
                  <span className="stats-heatmap-cell level-1" />
                  <span className="stats-heatmap-cell level-2" />
                  <span className="stats-heatmap-cell level-3" />
                  <span className="stats-heatmap-cell level-4" />
                  <span>{t("stats.more")}</span>
                </div>
              </>
            )}
          </div>

          <div className="stats-goals-section">
            <div className="stats-section-title">{t("stats.goalsTitle")}</div>
            <div className="stats-goals-grid">
              <label className="stats-goal-field">
                <span>{t("stats.dailyGoalLabel")}</span>
                <input
                  type="number"
                  min={0}
                  max={50000}
                  step={50}
                  value={dailyWordGoal}
                  onChange={(e) =>
                    onUpdateGoals({ dailyWordGoal: Math.max(0, Number(e.target.value) || 0) })
                  }
                />
              </label>
              <label className="stats-goal-field">
                <span>{t("stats.noteGoalLabel")}</span>
                <input
                  type="number"
                  min={0}
                  max={50000}
                  step={50}
                  value={noteWordGoal}
                  onChange={(e) =>
                    onUpdateGoals({ noteWordGoal: Math.max(0, Number(e.target.value) || 0) })
                  }
                />
              </label>
            </div>
            {noteWordGoal > 0 && (
              <div className="stats-note-goal-bar">
                <span>
                  {t("stats.currentNoteGoal", {
                    current: activeNoteWords,
                    goal: noteWordGoal,
                    pct: noteProg.percent,
                  })}
                </span>
                <div className="stats-progress-track">
                  <div
                    className={`stats-progress-fill ${noteProg.reached ? "reached" : ""}`}
                    style={{ width: `${noteProg.percent}%` }}
                  />
                </div>
              </div>
            )}
            <label className="stats-toggle-row">
              <input
                type="checkbox"
                checked={showWordGoalInStatusBar}
                onChange={(e) =>
                  onUpdateGoals({ showWordGoalInStatusBar: e.target.checked })
                }
              />
              <span>{t("stats.showInStatusBar")}</span>
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
