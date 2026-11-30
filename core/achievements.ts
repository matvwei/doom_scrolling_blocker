import { localDayKey } from './time';

export const ACHIEVEMENTS_KEY = 'dsb:achievements';
export const STREAK_MILESTONES = [1, 3, 7, 14, 21, 30, 45, 60, 90, 120, 180, 365] as const;
export type AchievementEventKind = 'blocked-navigation' | 'overlay-tamper';
export interface AchievementCounts { blockedNavigations: number; overlayTampering: number }
export interface SiteAchievementStats extends AchievementCounts {}
export interface DailyAchievementStats extends AchievementCounts { dayKey: string }
export interface AchievementStats {
  sites: Record<string, SiteAchievementStats>;
  today: DailyAchievementStats;
  streak: { current: number; best: number; lastConfirmedDay: string | null };
}
const emptyCounts = (): AchievementCounts => ({ blockedNavigations: 0, overlayTampering: 0 });
export function emptyAchievements(now: Date | number = new Date()): AchievementStats {
  return { sites: {}, today: { dayKey: localDayKey(now), ...emptyCounts() }, streak: { current: 0, best: 0, lastConfirmedDay: null } };
}
function safeCount(value: unknown): number { return Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : 0; }
export function normalizeAchievements(value: unknown, now: Date | number = new Date()): AchievementStats {
  const fallback = emptyAchievements(now);
  if (!value || typeof value !== 'object') return fallback;
  const raw = value as Partial<AchievementStats>;
  const sites: Record<string, SiteAchievementStats> = {};
  if (raw.sites && typeof raw.sites === 'object') {
    for (const [id, stats] of Object.entries(raw.sites).slice(0, 200)) {
      if (!/^[\w-]{1,100}$/.test(id) || !stats || typeof stats !== 'object') continue;
      sites[id] = { blockedNavigations: safeCount(stats.blockedNavigations), overlayTampering: safeCount(stats.overlayTampering) };
    }
  }
  const today = raw.today && typeof raw.today === 'object' && raw.today.dayKey === fallback.today.dayKey ? raw.today : fallback.today;
  const streak = raw.streak && typeof raw.streak === 'object' ? raw.streak : fallback.streak;
  const last = typeof streak.lastConfirmedDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(streak.lastConfirmedDay) ? streak.lastConfirmedDay : null;
  return {
    sites,
    today: { dayKey: fallback.today.dayKey, blockedNavigations: safeCount(today.blockedNavigations), overlayTampering: safeCount(today.overlayTampering) },
    streak: { current: Math.min(10000, safeCount(streak.current)), best: Math.min(10000, safeCount(streak.best)), lastConfirmedDay: last },
  };
}
export function recordAchievementEvent(value: unknown, targetId: string, kind: AchievementEventKind, now: Date | number = new Date()): AchievementStats {
  const stats = normalizeAchievements(value, now);
  if (!/^[\w-]{1,100}$/.test(targetId)) return stats;
  const site = stats.sites[targetId] ?? emptyCounts();
  const key = kind === 'blocked-navigation' ? 'blockedNavigations' : 'overlayTampering';
  site[key] = Math.min(Number.MAX_SAFE_INTEGER, site[key] + 1);
  stats.sites[targetId] = site;
  stats.today[key] = Math.min(Number.MAX_SAFE_INTEGER, stats.today[key] + 1);
  return stats;
}
/** Confirm one protected local-calendar day. A single disabled target is tolerated; two are a reset signal. */
export function confirmProtectionDay(value: unknown, enabledTargetCount: number, totalTargetCount: number, now: Date | number = new Date()): AchievementStats {
  const stats = normalizeAchievements(value, now);
  const today = localDayKey(now);
  if (totalTargetCount - enabledTargetCount >= 2) { stats.streak.current = 0; return stats; }
  const last = stats.streak.lastConfirmedDay;
  if (last === today) return stats;
  if (last) {
    const previous = new Date(`${last}T12:00:00`);
    previous.setDate(previous.getDate() + 1);
    stats.streak.current = localDayKey(previous) === today ? stats.streak.current + 1 : 1;
  } else stats.streak.current = 1;
  stats.streak.best = Math.max(stats.streak.best, stats.streak.current);
  stats.streak.lastConfirmedDay = today;
  return stats;
}
