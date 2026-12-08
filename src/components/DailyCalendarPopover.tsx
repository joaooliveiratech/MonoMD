import { useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { buildDailyNotePath } from "../lib/templates";
import type { NoteMeta } from "../types";
import { t, useLanguage } from "../i18n";

interface DailyCalendarPopoverProps {
  dailyFolder: string;
  notes: NoteMeta[];
  onOpenDate: (date: Date) => void;
  onClose: () => void;
}

function sameYmd(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function DailyCalendarPopover({
  dailyFolder,
  notes,
  onOpenDate,
  onClose,
}: DailyCalendarPopoverProps) {
  const lang = useLanguage();
  const today = useMemo(() => new Date(), []);
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());

  const existingPaths = useMemo(
    () => new Set(notes.map((n) => n.path.toLowerCase())),
    [notes]
  );

  const locale = lang === "pt" ? "pt-BR" : "en-US";
  const monthLabel = useMemo(() => {
    return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(
      new Date(viewYear, viewMonth, 1)
    );
  }, [locale, viewYear, viewMonth]);

  const weekdays = useMemo(() => {
    // Sunday..Saturday short labels
    const base = new Date(2026, 0, 4); // Sunday
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      return new Intl.DateTimeFormat(locale, { weekday: "narrow" }).format(d);
    });
  }, [locale]);

  const cells = useMemo(() => {
    const firstOfMonth = new Date(viewYear, viewMonth, 1);
    const startOffset = firstOfMonth.getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const list: (Date | null)[] = [];
    for (let i = 0; i < startOffset; i++) list.push(null);
    for (let day = 1; day <= daysInMonth; day++) {
      list.push(new Date(viewYear, viewMonth, day));
    }
    return list;
  }, [viewYear, viewMonth]);

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  return (
    <div className="topbar-popover-menu daily-calendar-popover" role="dialog" aria-label={t("daily.calendarTitle")}>
      <div className="daily-cal-header">
        <button
          type="button"
          className="mini-btn"
          onClick={() => shiftMonth(-1)}
          aria-label={t("daily.prevMonth")}
        >
          <ChevronLeft size={13} />
        </button>
        <span className="daily-cal-month">{monthLabel}</span>
        <button
          type="button"
          className="mini-btn"
          onClick={() => shiftMonth(1)}
          aria-label={t("daily.nextMonth")}
        >
          <ChevronRight size={13} />
        </button>
      </div>

      <div className="daily-cal-weekdays">
        {weekdays.map((w, i) => (
          <span key={i}>{w}</span>
        ))}
      </div>

      <div className="daily-cal-grid">
        {cells.map((date, idx) => {
          if (!date) return <span key={`empty-${idx}`} className="daily-cal-empty" />;
          const expectedPath = buildDailyNotePath(dailyFolder, date).relPath.toLowerCase();
          const hasNote = existingPaths.has(expectedPath);
          const isToday = sameYmd(date, today);
          return (
            <button
              key={date.getDate()}
              type="button"
              className={`daily-cal-day ${isToday ? "today" : ""} ${hasNote ? "has-note" : ""}`}
              onClick={() => {
                onOpenDate(date);
                onClose();
              }}
              title={expectedPath.replace(/\.md$/i, "")}
            >
              <span>{date.getDate()}</span>
              {hasNote && <span className="daily-cal-dot" />}
            </button>
          );
        })}
      </div>

      <div className="daily-cal-footer">
        <button
          type="button"
          className="daily-cal-today-btn"
          onClick={() => {
            onOpenDate(new Date());
            onClose();
          }}
        >
          <CalendarDays size={12} />
          <span>{t("daily.openToday")}</span>
        </button>
      </div>
    </div>
  );
}
