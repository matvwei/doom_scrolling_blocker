// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DoomscrollOverlay,
  RESET_FLAG_ATTR,
  SHORTS_STYLE_ID,
  applyShortsHiding,
  clearShortsHiding,
  runContentScript,
  sendTabState,
  setShortsHiding,
} from '../entrypoints/content';
import { getDefaultConfig } from '../core/config';
import { playWarningSound } from '../core/warningSound';

vi.mock('../core/warningSound', () => ({ playWarningSound: vi.fn() }));

const payload = {
  type: 'dsb:overlay' as const,
  show: true,
  serviceLabel: 'YouTube Shorts',
  reasonText: 'Лимит сессии',
  message: 'Хватит doomscrollить',
};

describe('DoomscrollOverlay', () => {
  let overlay: DoomscrollOverlay;

  beforeEach(() => {
    vi.clearAllMocks();
    document.getElementById('dsb-overlay-host')?.remove();
    overlay = new DoomscrollOverlay();
  });

  afterEach(() => {
    overlay.hide();
    vi.restoreAllMocks();
  });

  it('подаёт сигнал один раз на показ и снова после скрытия', () => {
    overlay.show(payload);
    overlay.show(payload);
    overlay.show(payload);

    expect(playWarningSound).toHaveBeenCalledOnce();

    overlay.hide();
    overlay.show(payload);

    expect(playWarningSound).toHaveBeenCalledTimes(2);
  });

  it('восстанавливается после удаления и задаёт вопрос', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    overlay.show(payload);
    const removedHost = document.getElementById('dsb-overlay-host');

    removedHost?.remove();

    await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(confirm).toHaveBeenCalledWith(
      'А точно ли ты хочешь продолжить дальше страдать фигней?',
    );
    const restoredHost = document.getElementById('dsb-overlay-host');
    expect(restoredHost).not.toBeNull();
    expect(restoredHost).not.toBe(removedHost);
    expect(restoredHost?.shadowRoot?.textContent).toContain('Хватит doomscrollить');
  });

  it('восстанавливает содержимое после изменения Shadow DOM', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    overlay.show(payload);
    const host = document.getElementById('dsb-overlay-host');

    host?.shadowRoot?.querySelector('.dsb-overlay')?.remove();

    await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(document.getElementById('dsb-overlay-host')?.shadowRoot?.textContent).toContain(
      'Лимит сессии',
    );
  });

  it('штатное скрытие не считается вмешательством', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    overlay.show(payload);

    overlay.hide();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(confirm).not.toHaveBeenCalled();
    expect(document.getElementById('dsb-overlay-host')).toBeNull();
  });

  it('использует английские кнопки и вопрос при language=en', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    overlay.show({
      ...payload,
      language: 'en',
      reasonText: 'Session limit reached',
      redirectUrl: 'https://example.com',
    });

    const host = document.getElementById('dsb-overlay-host');
    expect(host?.shadowRoot?.textContent).toContain('Close tab');
    expect(host?.shadowRoot?.textContent).toContain('Go');

    host?.remove();
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(confirm).toHaveBeenCalledWith('Are you sure you want to keep wasting your time?');
  });
});

describe('CSS-скрытие элементов Shorts', () => {
  beforeEach(() => {
    clearShortsHiding();
  });

  afterEach(() => {
    clearShortsHiding();
  });

  it('создаёт ровно один style-тег с правилами', () => {
    applyShortsHiding();

    const styles = document.querySelectorAll(`style#${SHORTS_STYLE_ID}`);
    expect(styles).toHaveLength(1);
    const tag = styles[0] as HTMLStyleElement;
    expect(tag.getAttribute('data-dsb-owned')).toBe('');
    expect(tag.textContent).toContain('ytd-reel-shelf-renderer { display: none !important; }');
  });

  it('повторное применение не дублирует тег', () => {
    applyShortsHiding();
    applyShortsHiding();
    applyShortsHiding();

    expect(document.querySelectorAll(`style#${SHORTS_STYLE_ID}`)).toHaveLength(1);
  });

  it('enabled=false удаляет тег', () => {
    setShortsHiding(true);
    expect(document.getElementById(SHORTS_STYLE_ID)).not.toBeNull();

    setShortsHiding(false);
    expect(document.getElementById(SHORTS_STYLE_ID)).toBeNull();
  });

  it('clear на отсутствующем теге не падает', () => {
    expect(() => clearShortsHiding()).not.toThrow();
  });

  it('не удаляет посторонние style-теги страницы', () => {
    const foreign = document.createElement('style');
    foreign.id = 'youtube-own-style';
    document.head.appendChild(foreign);

    setShortsHiding(true);
    setShortsHiding(false);

    expect(document.getElementById('youtube-own-style')).not.toBeNull();
    foreign.remove();
  });
});

describe('applyShortsHiding при обновлении расширения', () => {
  beforeEach(() => clearShortsHiding());
  afterEach(() => clearShortsHiding());

  it('перезаписывает устаревший CSS прошлой версии и не создаёт второй тег', () => {
    const stale = document.createElement('style');
    stale.id = SHORTS_STYLE_ID;
    stale.textContent = 'ytd-reel-shelf-renderer { display: block; }';
    document.head.appendChild(stale);

    applyShortsHiding();

    const tags = document.querySelectorAll(`style#${SHORTS_STYLE_ID}`);
    expect(tags).toHaveLength(1);
    expect(tags[0]?.textContent).toContain('ytd-reel-shelf-renderer { display: none !important; }');
  });
});

describe('runContentScript: повторная инъекция и маркер версии', () => {
  const HOST_ID = 'dsb-overlay-host';
  const MARKER = 'data-dsb-content';
  const config = getDefaultConfig();

  // null означает инвалидированный контекст (id отсутствует): null выбран
  // вместо undefined, потому что undefined включил бы значение по умолчанию.
  function stubChrome(runtimeId: string | null = 'test-extension-id') {
    const sendMessage = vi.fn((_message: unknown) => Promise.resolve());
    const addListener = vi.fn();
    vi.stubGlobal('chrome', {
      runtime: {
        id: runtimeId ?? undefined,
        sendMessage,
        onMessage: { addListener },
        getManifest: () => ({ version: '0.11.0' }),
      },
    });
    return { sendMessage, addListener };
  }

  function run(
    version: string,
    setIntervalImpl: (handler: () => void, timeout: number) => unknown,
    overlay?: Pick<DoomscrollOverlay, 'show' | 'hide'>,
  ): void {
    runContentScript({
      version,
      setInterval: setIntervalImpl,
      overlay: overlay ?? { show: vi.fn(), hide: vi.fn() },
      loadConfig: () => Promise.resolve(config),
    });
  }

  beforeEach(() => {
    document.documentElement.removeAttribute(MARKER);
    document.documentElement.removeAttribute(RESET_FLAG_ATTR);
    document.getElementById(HOST_ID)?.remove();
    clearShortsHiding();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    clearShortsHiding();
    document.getElementById(HOST_ID)?.remove();
    document.documentElement.removeAttribute(MARKER);
    document.documentElement.removeAttribute(RESET_FLAG_ATTR);
  });

  it('(a) тот же маркер не создаёт второй style-тег, второй host и второй setInterval', () => {
    stubChrome();

    // Артефакты уже текущей версии: маркер совпадает, style и host на месте.
    document.documentElement.setAttribute(MARKER, '0.11.0');
    applyShortsHiding();
    const overlay = new DoomscrollOverlay();
    overlay.show(payload);
    const host = document.getElementById(HOST_ID);
    const style = document.getElementById(SHORTS_STYLE_ID);
    expect(host).not.toBeNull();
    expect(style).not.toBeNull();

    const setIntervalSpy = vi.fn(() => 1);
    run('0.11.0', setIntervalSpy, overlay);
    // Маркер уже текущей версии — повторный запуск обязан выйти сразу.
    run('0.11.0', setIntervalSpy, overlay);

    expect(setIntervalSpy).not.toHaveBeenCalled();
    expect(document.querySelectorAll(`style#${SHORTS_STYLE_ID}`)).toHaveLength(1);
    expect(document.querySelectorAll(`#${HOST_ID}`)).toHaveLength(1);
    expect(document.getElementById(HOST_ID)).toBe(host);
    expect(document.documentElement.getAttribute(MARKER)).toBe('0.11.0');

    overlay.hide();
  });

  it('(b) другой маркер снимает устаревший style и прежний host и обновляет маркер', async () => {
    stubChrome();
    document.documentElement.setAttribute(MARKER, '0.10.0');

    const staleStyle = document.createElement('style');
    staleStyle.id = SHORTS_STYLE_ID;
    staleStyle.setAttribute('data-dsb-owned', '');
    staleStyle.textContent = 'ytd-reel-shelf-renderer { display: block; }';
    document.head.appendChild(staleStyle);

    const staleHost = document.createElement('div');
    staleHost.id = HOST_ID;
    document.documentElement.appendChild(staleHost);

    const setIntervalSpy = vi.fn(() => 1);
    run('0.11.0', setIntervalSpy);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(document.documentElement.getAttribute(MARKER)).toBe('0.11.0');
    expect(document.getElementById(SHORTS_STYLE_ID)).toBeNull();
    expect(document.getElementById(HOST_ID)).toBeNull();
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);
  });

  it('(c) sendTabState выходит без отправки при chrome.runtime.id === undefined', () => {
    // null, а не undefined: undefined включил бы значение по умолчанию.
    const { sendMessage } = stubChrome(null);

    expect(() => sendTabState()).not.toThrow();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('(d) смена маркера не вызывает confirm и не считается tamper-событием', async () => {
    const { sendMessage } = stubChrome();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);

    const overlay = new DoomscrollOverlay();
    overlay.show({ ...payload, targetId: 'youtube' });
    const oldHost = document.getElementById(HOST_ID);
    expect(oldHost).not.toBeNull();

    document.documentElement.setAttribute(MARKER, '0.10.0');
    run('0.11.0', vi.fn(() => 1), overlay);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(confirm).not.toHaveBeenCalled();
    const tamperEvents = sendMessage.mock.calls.filter(
      (call) => (call[0] as { event?: string } | undefined)?.event === 'overlay-tamper',
    );
    expect(tamperEvents).toHaveLength(0);
    // Орфан-наблюдатель не «восстановил» снесённый host.
    expect(document.getElementById(HOST_ID)).toBeNull();
    expect(document.documentElement.hasAttribute(RESET_FLAG_ATTR)).toBe(false);

    overlay.hide();
  });
});
