import { useEffect, useState } from 'react';
import type { ExtensionConfig } from '../../core/config';
import { emptyServiceState, remainingTime, type ServiceState } from '../../core/limits';
import { builtinLabel, SERVICE_IDS } from '../../core/services';
import { formatClock } from '../../core/time';
import { GITHUB_RELEASES_URL } from '../../core/updates';
import { translate, type Language, type MessageKey } from '../../core/i18n';
import { useExtensionData } from '../../hooks/useExtensionData';
import { useUpdates } from '../../hooks/useUpdates';
import SettingsApp from '../../components/SettingsApp';
import LanguageSwitcher from '../../components/LanguageSwitcher';
import AchievementsView, { ACHIEVEMENT_SECTIONS, type AchievementSection } from '../../components/AchievementsView';
import { ACHIEVEMENTS_KEY, type AchievementStats } from '../../core/achievements';
import { loadAchievements } from '../../adapters/storage';

const POPUP_NAV_KEY = 'dsb:popupNavigation';
type MainScreen = 'time' | 'achievements' | 'pet';

function readNavigation(): { screen: MainScreen; achievementSection: string | null } {
  try {
    const raw = localStorage.getItem(POPUP_NAV_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { screen?: MainScreen; achievementSection?: string | null };
      if (parsed.screen === 'time' || parsed.screen === 'achievements' || parsed.screen === 'pet') {
        return { screen: parsed.screen, achievementSection: parsed.achievementSection ?? null };
      }
    }
  } catch { /* ignore unavailable or malformed local state */ }
  return { screen: 'time', achievementSection: null };
}

function toggleService(config: ExtensionConfig, serviceId: (typeof SERVICE_IDS)[number]): ExtensionConfig {
  return {
    ...config,
    services: {
      ...config.services,
      [serviceId]: { ...config.services[serviceId], enabled: !config.services[serviceId].enabled },
    },
  };
}

function toggleCustomSite(config: ExtensionConfig, siteId: string): ExtensionConfig {
  return {
    ...config,
    customSites: config.customSites.map((site) =>
      site.id === siteId ? { ...site, enabled: !site.enabled } : site,
    ),
  };
}

function targetStats(
  state: Record<string, ServiceState>,
  targetId: string,
): ServiceState {
  return state[targetId] ?? emptyServiceState(Date.now());
}

export default function App() {
  const { config, state, saveConfig } = useExtensionData();
  const updates = useUpdates();
  // Состояние навигации отделено от конфигурации и переживает закрытие popup.
  const [initialNavigation] = useState(readNavigation);
  const [screen, setScreen] = useState<MainScreen>(initialNavigation.screen);
  const [achievementSection, setAchievementSection] = useState<AchievementSection>(
    (ACHIEVEMENT_SECTIONS as readonly string[]).includes(initialNavigation.achievementSection ?? '')
      ? (initialNavigation.achievementSection as AchievementSection)
      : 'today',
  );
  const [achievements, setAchievements] = useState<AchievementStats | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void loadAchievements().then((next) => {
        if (!cancelled) setAchievements(next);
      });
    };
    load();
    const onChanged = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && changes[ACHIEVEMENTS_KEY]) load();
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => {
      cancelled = true;
      chrome.storage.onChanged.removeListener(onChanged);
    };
  }, []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [returnScreen, setReturnScreen] = useState<MainScreen>('time');
  useEffect(() => {
    try { localStorage.setItem(POPUP_NAV_KEY, JSON.stringify({ screen, achievementSection })); }
    catch { /* navigation remains usable when storage is unavailable */ }
  }, [screen, achievementSection]);
  const language = config?.language ?? 'ru';
  const t = (key: MessageKey, params: Record<string, string | number> = {}) =>
    translate(language, key, params);

  if (!config || !state) {
    return <div className="popup-loading">{t('loading')}</div>;
  }

  if (settingsOpen) {
    return (
      <div className="popup">
        <div className="popup__panel">
          <SettingsApp compact onBack={() => { setScreen(returnScreen); setSettingsOpen(false); }} />
        </div>
      </div>
    );
  }

  return (
    <div className="popup">
      <header className="popup__header">
        <div className="popup__heading">
          <h1 className="popup__title">Doomscroll Blocker</h1>
          <span className="popup__version">v{updates.currentVersion}</span>
        </div>
        <button
          type="button"
          className="popup__settings"
          onClick={() => { setReturnScreen(screen); setSettingsOpen(true); }}
        >
          {t('settings')}
        </button>
      </header>

      <LanguageSwitcher
        id="popup-language"
        language={language}
        onChange={(nextLanguage: Language) => void saveConfig({ ...config, language: nextLanguage })}
      />

      <div className="popup__content">{screen === 'time' ? (
      <>
      {!updates.checking && updates.updateAvailable && (
        <section className="update" aria-label={t('updateSection')}>
          {updates.automaticUpdate ? (
            <span>{t('updateInstalling')}</span>
          ) : (
            <>
              <span>
                {updates.latestVersion
                  ? t('availableVersion', { version: updates.latestVersion })
                  : t('updateAvailable')}
              </span>
              <a
                className="update__button"
                href={GITHUB_RELEASES_URL}
                target="_blank"
                rel="noreferrer"
              >
                {t('updateButton')}
              </a>
            </>
          )}
        </section>
      )}

      <ul className="services">
        {SERVICE_IDS.map((serviceId) => {
          const serviceConfig = config.services[serviceId];
          const serviceState = targetStats(state, serviceId);
          const remaining = remainingTime(serviceState, serviceConfig);
          const blocked = serviceState.blockedReason !== null;
          const label = builtinLabel(serviceId, config.youtubeScope, language);

          return (
            <li key={serviceId} className="service">
              <div className="service__head">
                <span className="service__name">{label}</span>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={serviceConfig.enabled}
                    onChange={() => void saveConfig(toggleService(config, serviceId))}
                    aria-label={t('enableTarget', { name: label })}
                  />
                  <span className="switch__slider" />
                </label>
              </div>

              <div className="service__stats">
                <div className="stat">
                  <span className="stat__label">{t('session')}</span>
                  <span className={`stat__value${blocked && serviceState.blockedReason === 'session' ? ' stat__value--empty' : ''}`}>
                    {serviceConfig.enabled ? formatClock(remaining.sessionSeconds) : '—'}
                  </span>
                </div>
                <div className="stat">
                  <span className="stat__label">{t('day')}</span>
                  <span className={`stat__value${blocked && serviceState.blockedReason === 'daily' ? ' stat__value--empty' : ''}`}>
                    {serviceConfig.enabled ? formatClock(remaining.dailySeconds) : '—'}
                  </span>
                </div>
              </div>

              {blocked && <div className="service__blocked">{t('limitExhausted')}</div>}
            </li>
          );
        })}

        {config.customSites.map((site) => {
          const serviceState = targetStats(state, site.id);
          const remaining = remainingTime(serviceState, site);
          const blocked = serviceState.blockedReason !== null;

          return (
            <li key={site.id} className="service service--custom">
              <div className="service__head">
                <span className="service__name">{site.name}</span>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={site.enabled}
                    onChange={() => void saveConfig(toggleCustomSite(config, site.id))}
                    aria-label={t('enableTarget', { name: site.name })}
                  />
                  <span className="switch__slider" />
                </label>
              </div>

              <div className="service__stats">
                <div className="stat">
                  <span className="stat__label">{t('session')}</span>
                  <span className={`stat__value${blocked && serviceState.blockedReason === 'session' ? ' stat__value--empty' : ''}`}>
                    {site.enabled ? formatClock(remaining.sessionSeconds) : '—'}
                  </span>
                </div>
                <div className="stat">
                  <span className="stat__label">{t('day')}</span>
                  <span className={`stat__value${blocked && serviceState.blockedReason === 'daily' ? ' stat__value--empty' : ''}`}>
                    {site.enabled ? formatClock(remaining.dailySeconds) : '—'}
                  </span>
                </div>
              </div>

              {blocked && <div className="service__blocked">{t('limitExhausted')}</div>}
            </li>
          );
        })}
      </ul>

      <footer className="popup__footer">{t('dashboardFooter')}</footer>
      </>
      ) : screen === 'achievements' ? (
        achievements && (
          <AchievementsView
            stats={achievements}
            config={config}
            section={achievementSection}
            onSection={setAchievementSection}
            t={t}
          />
        )
      ) : (
        <section className="popup__placeholder" aria-labelledby="popup-section-title">
          <div className="popup__kitten-space" aria-hidden="true" />
          <h2 id="popup-section-title">{t('petTitle')}</h2>
          <p>{t('petPlaceholder')}</p>
          <p className="popup__purr">{t('purrStatus')}</p>
        </section>
      )}
      <nav className="popup__nav" aria-label={t('moreSections')}>
        <p className="popup__nav-hint">{t('moreSections')}</p>
        <div className="popup__nav-buttons">
          {(['time', 'achievements', 'pet'] as const).map((item) => {
            const keys = { time: 'timeNav', achievements: 'achievementsNav', pet: 'petNav' } as const;
            return <button key={item} type="button" aria-current={screen === item ? 'page' : undefined}
              className="popup__nav-button" onClick={() => setScreen(item)}>{t(keys[item])}</button>;
          })}
        </div>
      </nav>
      </div>
    </div>
  );
}
