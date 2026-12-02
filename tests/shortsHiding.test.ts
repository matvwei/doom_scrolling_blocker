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
