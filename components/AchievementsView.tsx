import type { AchievementCounts, AchievementStats } from '../core/achievements';
import type { ExtensionConfig } from '../core/config';
import type { MessageKey } from '../core/i18n';
import { builtinLabel, SERVICE_IDS } from '../core/services';

export type AchievementSection = 'today' | 'allTime' | 'bySite';
export const ACHIEVEMENT_SECTIONS: readonly AchievementSection[] = ['today', 'allTime', 'bySite'];

interface Props {
  stats: AchievementStats;
  config: ExtensionConfig;
  section: AchievementSection;
  onSection: (section: AchievementSection) => void;
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
}

const SECTION_KEYS: Record<AchievementSection, MessageKey> = {
  today: 'achievementsToday',
  allTime: 'achievementsAllTime',
  bySite: 'achievementsBySite',
};

function sumCounts(rows: AchievementCounts[]): AchievementCounts {
  return rows.reduce<AchievementCounts>(
    (acc, row) => ({
      blockedNavigations: acc.blockedNavigations + row.blockedNavigations,
      overlayTampering: acc.overlayTampering + row.overlayTampering,
    }),
    { blockedNavigations: 0, overlayTampering: 0 },
  );
}

function CountList({ counts, t }: { counts: AchievementCounts; t: Props['t'] }) {
  return (
    <ul className="achievements__counts">
      <li><span>{t('achievementsBlockedNavigations')}</span><strong>{counts.blockedNavigations}</strong></li>
      <li><span>{t('achievementsOverlayTampering')}</span><strong>{counts.overlayTampering}</strong></li>
    </ul>
  );
}

export default function AchievementsView({ stats, config, section, onSection, t }: Props) {
  const siteRows = [
    ...SERVICE_IDS.map((id) => ({ id, name: builtinLabel(id, config.youtubeScope, config.language) })),
    ...config.customSites.map((site) => ({ id: site.id, name: site.name })),
  ];
  // Только сайты, видимые в bySite: статистика удалённых сайтов не попадает в All time,
  // чтобы сумма совпадала с разбивкой по сайтам.
  const visibleCounts = siteRows
    .map((row) => stats.sites[row.id])
    .filter((counts): counts is AchievementCounts => counts !== undefined);
  const allTime = sumCounts(visibleCounts);
  const hasSiteEvents = visibleCounts.some((s) => s.blockedNavigations + s.overlayTampering > 0);

  return (
    <section className="achievements" aria-labelledby="popup-section-title">
      <h2 id="popup-section-title">{t('achievementsTitle')}</h2>
      <div className="achievements__tabs" role="group">
        {ACHIEVEMENT_SECTIONS.map((item) => (
          <button
            key={item}
            type="button"
            className="achievements__tab"
            aria-pressed={section === item}
            onClick={() => onSection(item)}
          >
            {t(SECTION_KEYS[item])}
          </button>
        ))}
      </div>

      {section === 'today' && (
        <>
          <CountList counts={stats.today} t={t} />
          <p className="achievements__streak">
            {t('achievementsStreak')}: <strong>{stats.streak.current}</strong>
          </p>
        </>
      )}

      {section === 'allTime' && (
        <>
          <CountList counts={allTime} t={t} />
          <p className="achievements__streak">
            {t('achievementsStreakBest')}: <strong>{stats.streak.best}</strong>
          </p>
        </>
      )}

      {section === 'bySite' && (
        hasSiteEvents ? (
          <ul className="achievements__sites">
            {siteRows.map((row) => {
              const counts = stats.sites[row.id];
              if (!counts) return null;
              if (counts.blockedNavigations + counts.overlayTampering === 0) return null;
              return (
                <li key={row.id}>
                  <h3>{row.name}</h3>
                  <CountList counts={counts} t={t} />
                </li>
              );
            })}
          </ul>
        ) : (
          <p>{t('achievementsSitesEmpty')}</p>
        )
      )}

      {section === 'today' && stats.today.blockedNavigations + stats.today.overlayTampering === 0 && (
        <p>{t('achievementsEmpty')}</p>
      )}
    </section>
  );
}
