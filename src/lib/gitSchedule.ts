import type { GitSyncConfig } from "../types";

function parseTimeHHMM(raw: string): { hours: number; minutes: number } {
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!m) return { hours: 21, minutes: 0 };
  const hours = Math.max(0, Math.min(23, Number(m[1])));
  const minutes = Math.max(0, Math.min(59, Number(m[2])));
  return { hours, minutes };
}

/**
 * Returns the most recent scheduled slot at or before `now` for daily or weekly schedules.
 */
function getMostRecentSlot(config: GitSyncConfig, now: Date): Date | null {
  if (config.schedule === "daily") {
    const { hours, minutes } = parseTimeHHMM(config.dailyTime);
    const todaySlot = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      hours,
      minutes,
      0,
      0
    );
    if (now >= todaySlot) return todaySlot;
    const yesterday = new Date(todaySlot.getTime());
    yesterday.setDate(yesterday.getDate() - 1);
    return yesterday;
  }

  if (config.schedule === "weekly") {
    const { hours, minutes } = parseTimeHHMM(config.weeklyTime);
    const targetDay = ((config.weeklyDay % 7) + 7) % 7;
    const curDay = now.getDay();
    let diffDays = curDay - targetDay;
    if (diffDays < 0) diffDays += 7;
    const slot = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - diffDays,
      hours,
      minutes,
      0,
      0
    );
    if (now < slot) {
      slot.setDate(slot.getDate() - 7);
    }
    return slot;
  }

  return null;
}

/**
 * Returns true if an automatic Git commit/push should trigger right now.
 */
export function isGitAutoSyncDue(
  config: GitSyncConfig,
  lastSyncIso: string | null | undefined,
  now: Date = new Date()
): boolean {
  if (config.schedule === "off") return false;

  const lastSyncMs = lastSyncIso ? Date.parse(lastSyncIso) : NaN;
  const hasLast = Number.isFinite(lastSyncMs);

  if (config.schedule === "interval") {
    const mins = Math.max(5, config.intervalMinutes || 60);
    if (!hasLast) return true;
    return now.getTime() - lastSyncMs >= mins * 60_000;
  }

  const recentSlot = getMostRecentSlot(config, now);
  if (!recentSlot) return false;
  if (!hasLast) return true;
  return lastSyncMs < recentSlot.getTime();
}

/**
 * Computes the next upcoming scheduled sync time for display in Settings.
 */
export function getNextScheduledSync(
  config: GitSyncConfig,
  lastSyncIso: string | null | undefined,
  now: Date = new Date()
): Date | null {
  if (config.schedule === "off") return null;

  if (config.schedule === "interval") {
    const mins = Math.max(5, config.intervalMinutes || 60);
    const lastMs = lastSyncIso ? Date.parse(lastSyncIso) : NaN;
    if (Number.isFinite(lastMs)) {
      const nextMs = lastMs + mins * 60_000;
      return new Date(Math.max(nextMs, now.getTime()));
    }
    return new Date(now.getTime() + mins * 60_000);
  }

  if (config.schedule === "daily") {
    const { hours, minutes } = parseTimeHHMM(config.dailyTime);
    const candidate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      hours,
      minutes,
      0,
      0
    );
    if (candidate <= now) {
      candidate.setDate(candidate.getDate() + 1);
    }
    return candidate;
  }

  if (config.schedule === "weekly") {
    const { hours, minutes } = parseTimeHHMM(config.weeklyTime);
    const targetDay = ((config.weeklyDay % 7) + 7) % 7;
    let delta = targetDay - now.getDay();
    if (delta < 0) delta += 7;
    const candidate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + delta,
      hours,
      minutes,
      0,
      0
    );
    if (candidate <= now) {
      candidate.setDate(candidate.getDate() + 7);
    }
    return candidate;
  }

  return null;
}

export function expandCommitMessage(
  template: string,
  changedCount: number,
  now: Date = new Date()
): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const dateStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const timeStr = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const base = template.trim() || "vault backup: {{date}} {{time}}";
  return base
    .replace(/\{\{\s*date\s*\}\}/gi, () => dateStr)
    .replace(/\{\{\s*time\s*\}\}/gi, () => timeStr)
    .replace(/\{\{\s*count\s*\}\}/gi, () => String(changedCount));
}
