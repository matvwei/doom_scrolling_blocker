// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import AchievementsView from '../components/AchievementsView';
import type { AchievementStats } from '../core/achievements';
import { getDefaultConfig } from '../core/config';

const t = (key: string) => key;

function valueOf(label: string): string | null {
  return screen.getByText(label).parentElement?.querySelector('strong')?.textContent ?? null;
}

describe('AchievementsView allTime', () => {
  it('суммирует только видимые сайты; удалённый custom-сайт не попадает в allTime', () => {
    const config = getDefaultConfig();
    config.customSites = [
      { id: 'site-1', name: 'Новости', url: 'https://news.example.com/', enabled: true, sessionLimitMinutes: 10, dailyLimitMinutes: 30, action: 'warning', redirectUrl: '', message: 'm' },
    ];
    const stats: AchievementStats = {
      sites: {
        youtube: { blockedNavigations: 2, overlayTampering: 0 },
        'site-1': { blockedNavigations: 1, overlayTampering: 1 },
        'removed-site': { blockedNavigations: 5, overlayTampering: 7 },
      },
      today: { dayKey: '2026-11-29', blockedNavigations: 0, overlayTampering: 0 },
      streak: { current: 0, best: 0, lastConfirmedDay: null },
    } as AchievementStats;

    render(<AchievementsView stats={stats} config={config} section="allTime" onSection={() => {}} t={t as any} />);

    expect(valueOf('achievementsBlockedNavigations')).toBe('3');
    expect(valueOf('achievementsOverlayTampering')).toBe('1');
  });
});
