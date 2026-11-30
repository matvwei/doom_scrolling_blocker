import { describe, expect, it } from 'vitest';
import {
  confirmProtectionDay,
  emptyAchievements,
  normalizeAchievements,
  recordAchievementEvent,
} from '../core/achievements';

const day1 = new Date(2026, 10, 27, 12, 0, 0);
const day2 = new Date(2026, 10, 28, 12, 0, 0);
const day3 = new Date(2026, 10, 29, 12, 0, 0);
const day5 = new Date(2026, 11, 1, 12, 0, 0);

describe('achievements model', () => {
  it('создаёт пустую статистику с нулевыми счётчиками', () => {
    const stats = emptyAchievements(day1);
    expect(stats.sites).toEqual({});
    expect(stats.today).toMatchObject({ dayKey: '2026-11-27', blockedNavigations: 0, overlayTampering: 0 });
    expect(stats.streak).toEqual({ current: 0, best: 0, lastConfirmedDay: null });
  });

  it('нормализует мусорные данные к безопасным значениям', () => {
    expect(normalizeAchievements(null, day1)).toEqual(emptyAchievements(day1));
    expect(normalizeAchievements('oops', day1)).toEqual(emptyAchievements(day1));

    const stats = normalizeAchievements(
      {
        sites: {
          youtube: { blockedNavigations: -5, overlayTampering: 'x' },
          'bad id!': { blockedNavigations: 3, overlayTampering: 0 },
          broken: null,
        },
        today: { dayKey: '2026-11-27', blockedNavigations: 2, overlayTampering: 1 },
        streak: { current: -3, best: 'many', lastConfirmedDay: 'yesterday' },
      },
      day1,
    );

    expect(Object.keys(stats.sites)).toEqual(['youtube']);
    expect(stats.sites.youtube).toEqual({ blockedNavigations: 0, overlayTampering: 0 });
    expect(stats.today).toMatchObject({ blockedNavigations: 2, overlayTampering: 1 });
    expect(stats.streak).toEqual({ current: 0, best: 0, lastConfirmedDay: null });
  });

  it('ограничивает число сайтов 200 записями', () => {
    const sites: Record<string, unknown> = {};
    for (let i = 0; i < 250; i += 1) {
      sites[`site-${i}`] = { blockedNavigations: 1, overlayTampering: 0 };
    }
    const stats = normalizeAchievements({ sites }, day1);
    expect(Object.keys(stats.sites)).toHaveLength(200);
  });

  it('сбрасывает счётчик «сегодня» при смене дня', () => {
    const stored = normalizeAchievements(
      { today: { dayKey: '2026-11-27', blockedNavigations: 9, overlayTampering: 2 } },
      day1,
    );
    const next = recordAchievementEvent(stored, 'youtube', 'blocked-navigation', day2);
    expect(next.today).toMatchObject({ dayKey: '2026-11-28', blockedNavigations: 1, overlayTampering: 0 });
    const youtube = next.sites.youtube;
    expect(youtube).toBeDefined();
    expect(youtube?.blockedNavigations).toBe(1);
  });

  it('инкрементирует сайт и сегодняшний счётчик по типу события', () => {
    let stats = recordAchievementEvent(undefined, 'youtube', 'blocked-navigation', day1);
    stats = recordAchievementEvent(stats, 'youtube', 'overlay-tamper', day1);
    stats = recordAchievementEvent(stats, 'instagram', 'overlay-tamper', day1);

    expect(stats.sites.youtube).toEqual({ blockedNavigations: 1, overlayTampering: 1 });
    expect(stats.sites.instagram).toEqual({ blockedNavigations: 0, overlayTampering: 1 });
    expect(stats.today).toMatchObject({ blockedNavigations: 1, overlayTampering: 2 });
  });

  it('игнорирует событие с недопустимым targetId', () => {
    const stats = recordAchievementEvent(undefined, 'bad id!', 'blocked-navigation', day1);
    expect(stats.sites).toEqual({});
    expect(stats.today.blockedNavigations).toBe(0);
  });

  it('наращивает серию по последовательным дням и отслеживает лучший результат', () => {
    let stats = confirmProtectionDay(undefined, 3, 3, day1);
    expect(stats.streak).toEqual({ current: 1, best: 1, lastConfirmedDay: '2026-11-27' });

    stats = confirmProtectionDay(stats, 3, 3, day1);
    expect(stats.streak.current).toBe(1);

    stats = confirmProtectionDay(stats, 3, 3, day2);
    stats = confirmProtectionDay(stats, 3, 3, day3);
    expect(stats.streak).toEqual({ current: 3, best: 3, lastConfirmedDay: '2026-11-29' });
  });

  it('сбрасывает текущую серию после пропуска дня, но сохраняет best', () => {
    let stats = confirmProtectionDay(undefined, 3, 3, day1);
    stats = confirmProtectionDay(stats, 3, 3, day2);
    stats = confirmProtectionDay(stats, 3, 3, day3);
    stats = confirmProtectionDay(stats, 3, 3, day5);
    expect(stats.streak).toEqual({ current: 1, best: 3, lastConfirmedDay: '2026-12-01' });
  });

  it('допускает одно отключённое место, но два отключённых сбрасывают серию', () => {
    let stats = confirmProtectionDay(undefined, 2, 3, day1);
    expect(stats.streak.current).toBe(1);

    stats = confirmProtectionDay(stats, 1, 3, day2);
    expect(stats.streak.current).toBe(0);
    expect(stats.streak.best).toBe(1);
  });
});
