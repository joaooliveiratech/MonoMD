import { describe, expect, it } from "vitest";
import {
  expandCommitMessage,
  getNextScheduledSync,
  isGitAutoSyncDue,
} from "./gitSchedule";
import type { GitSyncConfig } from "../types";

const BASE_CFG: GitSyncConfig = {
  schedule: "off",
  intervalMinutes: 60,
  dailyTime: "21:00",
  weeklyDay: 0, // Sunday
  weeklyTime: "20:00",
  pullBeforePush: true,
  commitTemplate: "vault backup: {{date}} {{time}} ({{count}} files)",
  defaultBranch: "main",
  profile: null,
};

describe("gitSchedule", () => {
  it("never triggers when schedule is off", () => {
    expect(isGitAutoSyncDue(BASE_CFG, null, new Date(2026, 11, 7, 22, 0))).toBe(false);
    expect(getNextScheduledSync(BASE_CFG, null)).toBeNull();
  });

  it("triggers interval schedule after elapsed minutes", () => {
    const cfg: GitSyncConfig = { ...BASE_CFG, schedule: "interval", intervalMinutes: 30 };
    const now = new Date(2026, 11, 7, 12, 0);
    const twentyMinsAgo = new Date(2026, 11, 7, 11, 40).toISOString();
    const fortyMinsAgo = new Date(2026, 11, 7, 11, 20).toISOString();

    expect(isGitAutoSyncDue(cfg, twentyMinsAgo, now)).toBe(false);
    expect(isGitAutoSyncDue(cfg, fortyMinsAgo, now)).toBe(true);
  });

  it("triggers daily schedule once per day after configured time", () => {
    const cfg: GitSyncConfig = { ...BASE_CFG, schedule: "daily", dailyTime: "21:00" };
    const beforeSlot = new Date(2026, 11, 7, 20, 30);
    const afterSlot = new Date(2026, 11, 7, 21, 5);
    const syncedYesterday = new Date(2026, 11, 6, 21, 10).toISOString();
    const syncedToday = new Date(2026, 11, 7, 21, 2).toISOString();

    expect(isGitAutoSyncDue(cfg, syncedYesterday, beforeSlot)).toBe(false);
    expect(isGitAutoSyncDue(cfg, syncedYesterday, afterSlot)).toBe(true);
    expect(isGitAutoSyncDue(cfg, syncedToday, afterSlot)).toBe(false);
  });

  it("triggers weekly schedule on the configured weekday and time", () => {
    // 2026-12-06 is Sunday (day 0), 2026-12-07 is Monday (day 1)
    const cfg: GitSyncConfig = {
      ...BASE_CFG,
      schedule: "weekly",
      weeklyDay: 0,
      weeklyTime: "20:00",
    };
    const mondayMorning = new Date(2026, 11, 7, 9, 0);
    const syncedLastWeek = new Date(2026, 10, 29, 20, 5).toISOString();
    const syncedThisSunday = new Date(2026, 11, 6, 20, 5).toISOString();

    expect(isGitAutoSyncDue(cfg, syncedLastWeek, mondayMorning)).toBe(true);
    expect(isGitAutoSyncDue(cfg, syncedThisSunday, mondayMorning)).toBe(false);

    const next = getNextScheduledSync(cfg, syncedThisSunday, mondayMorning)!;
    expect(next.getDay()).toBe(0);
    expect(next.getHours()).toBe(20);
  });

  it("expands commit message variables safely", () => {
    const now = new Date(2026, 11, 7, 10, 5);
    const msg = expandCommitMessage(BASE_CFG.commitTemplate, 4, now);
    expect(msg).toBe("vault backup: 2026-12-07 10:05 (4 files)");
  });
});
