import { describe, expect, it } from 'vitest';
import { getDefaultConfig } from '../core/config';
import {
  SHORTS_HIDE_RULES,
  YOUTUBE_SHORTS_HOSTS,
  buildShortsHideCss,
  shouldHideShorts,
} from '../core/shortsHiding';

/** Конфиг, при котором скрытие обязано работать. */
function hidingConfig() {
  const config = getDefaultConfig();
  config.youtubeScope = 'shorts';
  config.hideShorts = true;
  config.services.youtube.enabled = true;
  return config;
}

describe('buildShortsHideCss', () => {
  it('содержит все селекторы и заканчивается переводом строки', () => {
    const css = buildShortsHideCss();

    expect(SHORTS_HIDE_RULES.length).toBeGreaterThan(0);
    for (const selector of SHORTS_HIDE_RULES) {
      expect(css).toContain(`${selector} { display: none !important; }`);
    }
    expect(css.endsWith('\n')).toBe(true);
  });

  it('собирает по одному правилу на строку в порядке SHORTS_HIDE_RULES', () => {
    const lines = buildShortsHideCss().split('\n').filter((line) => line.length > 0);

    expect(lines).toEqual(
      SHORTS_HIDE_RULES.map((selector) => `${selector} { display: none !important; }`),
    );
  });

  it('детерминирован: повторный вызов даёт ту же строку', () => {
    expect(buildShortsHideCss()).toBe(buildShortsHideCss());
  });

  it('использует href*="/shorts/" и не полагается на href^=', () => {
    const css = buildShortsHideCss();

    expect(css).toContain('href*="/shorts/"');
    expect(css).not.toContain('href^=');
  });

  it('все правила скрывают, а не удаляют элементы', () => {
    const css = buildShortsHideCss();

    expect(css).not.toContain('remove');
    expect(css).not.toContain('content:');
    expect(css.split('display: none !important;').length - 1).toBe(SHORTS_HIDE_RULES.length);
  });

  it('содержит вкладку «Shorts» на странице канала', () => {
    const css = buildShortsHideCss();

    expect(SHORTS_HIDE_RULES).toContain('yt-tab-shape[tab-title="Shorts"]');
    expect(css).toContain('yt-tab-shape[tab-title="Shorts"] { display: none !important; }');
  });

  it('содержит чип-фильтр «Shorts» в поиске, определённый по отсутствию sp=', () => {
    const css = buildShortsHideCss();

    expect(SHORTS_HIDE_RULES).toContain(
      'ytd-search-filter-renderer:has(a[href*="search_query"]):not(:has(a[href*="sp="]))',
    );
    expect(css).toContain(
      'ytd-search-filter-renderer:has(a[href*="search_query"]):not(:has(a[href*="sp="])) { display: none !important; }',
    );
  });

  it('не скрывает смешанную секцию выдачи: правило 5 исключает секции с /watch', () => {
    const css = buildShortsHideCss();

    // Замер на сохранённой странице поиска: без `:not` правило совпадает с 11
    // секциями, и ровно одна из них содержит обычные видео. Такая секция
    // (выдача вместе с watch-результатами) скрываться не должна.
    expect(css).toContain(
      'ytd-item-section-renderer:has(a[href*="/shorts/"]):not(:has(a[href*="/watch"])) { display: none !important; }',
    );
    expect(css).not.toContain(
      'ytd-item-section-renderer:has(a[href*="/shorts/"]) { display: none !important; }',
    );
  });

  it('содержит полку Shorts на странице результатов поиска (grid-shelf-view-model)', () => {
    const css = buildShortsHideCss();

    expect(SHORTS_HIDE_RULES).toContain('grid-shelf-view-model:has(a[href*="/shorts/"])');
    expect(css).toContain('grid-shelf-view-model:has(a[href*="/shorts/"]) { display: none !important; }');
  });

  it('содержит карточку Shorts в обеих разметках (ytm-shorts-lockup-view-model и v2)', () => {
    const css = buildShortsHideCss();

    expect(SHORTS_HIDE_RULES).toContain('ytm-shorts-lockup-view-model');
    expect(SHORTS_HIDE_RULES).toContain('ytm-shorts-lockup-view-model-v2');
    expect(css).toContain('ytm-shorts-lockup-view-model { display: none !important; }');
    expect(css).toContain('ytm-shorts-lockup-view-model-v2 { display: none !important; }');
  });

  it('содержит 14 правил: 11 прежних плюс 3 правила для полки поиска', () => {
    expect(SHORTS_HIDE_RULES.length).toBe(14);
  });

  it('сохраняет клаузу :not(:has(/watch)) — смешанная секция поиска не скрывается', () => {
    const css = buildShortsHideCss();

    // Регресс: на /results полка Shorts лежит в той же ytd-item-section-renderer,
    // что и обычные видео. Если из правила e убрать :not(:has(/watch)),
    // смешанная секция выдачи начнёт скрываться вместе с результатами.
    expect(css).toContain(
      'ytd-item-section-renderer:has(a[href*="/shorts/"]):not(:has(a[href*="/watch"])) { display: none !important; }',
    );
  });

  it('не использует текстовые селекторы: только атрибуты и структурные псевдоклассы', () => {
    const css = buildShortsHideCss();

    expect(css).not.toContain(':contains');
    expect(css).not.toContain(':has-text');
    for (const selector of SHORTS_HIDE_RULES) {
      // Каждое вхождение «Shorts» должно быть внутри значения атрибута:
      // [tab-title="Shorts"], [title="Shorts"], [aria-label="Shorts"].
      const withoutAttrValues = selector.replace(/\[[^\]]*\]/g, '');
      expect(withoutAttrValues).not.toContain('Shorts');
    }
  });
});

describe('shouldHideShorts', () => {
  it('true: youtube + область shorts + enabled + hideShorts', () => {
    expect(shouldHideShorts(hidingConfig(), 'www.youtube.com')).toBe(true);
    expect(shouldHideShorts(hidingConfig(), 'm.youtube.com')).toBe(true);
  });

  it('сравнивает hostname без учёта регистра', () => {
    expect(shouldHideShorts(hidingConfig(), 'WWW.YouTube.com')).toBe(true);
  });

  it('false: hideShorts выключен', () => {
    const config = hidingConfig();
    config.hideShorts = false;

    expect(shouldHideShorts(config, 'www.youtube.com')).toBe(false);
  });

  it('false: сервис YouTube выключен', () => {
    const config = hidingConfig();
    config.services.youtube.enabled = false;

    expect(shouldHideShorts(config, 'www.youtube.com')).toBe(false);
  });

  it('false: область «весь YouTube»', () => {
    const config = hidingConfig();
    config.youtubeScope = 'all';

    expect(shouldHideShorts(config, 'www.youtube.com')).toBe(false);
    expect(shouldHideShorts(config, 'm.youtube.com')).toBe(false);
  });

  it('false: не-youtube хост', () => {
    expect(shouldHideShorts(hidingConfig(), 'example.com')).toBe(false);
    expect(shouldHideShorts(hidingConfig(), 'youtube.com')).toBe(false);
    expect(shouldHideShorts(hidingConfig(), 'music.youtube.com')).toBe(false);
    expect(shouldHideShorts(hidingConfig(), 'www.youtube.com.evil.test')).toBe(false);
  });

  it('работает только ровно на объявленных хостах', () => {
    expect(YOUTUBE_SHORTS_HOSTS).toEqual(['www.youtube.com', 'm.youtube.com']);
  });
});
