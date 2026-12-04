import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDefaultConfig } from '../core/config';
import { CONFIG_KEY } from '../adapters/storage';
import { installFakeChrome } from './fakeChrome';

const { defineBackground } = vi.hoisted(() => ({
  defineBackground: vi.fn((setup: () => void) => setup),
}));

vi.mock('wxt/utils/define-background', () => ({ defineBackground }));

type Listener = (...args: any[]) => void;

function event<T extends Listener>() {
  const listeners: T[] = [];
  return {
    addListener: vi.fn((listener: T) => listeners.push(listener)),
    emit: (...args: Parameters<T>) => listeners.forEach((listener) => listener(...args)),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function startBackground(action: 'close' | 'redirect' | 'warning', opts: { holdShow?: boolean } = {}) {
  const fake = installFakeChrome();
  const config = getDefaultConfig();
  Object.assign(config.services.youtube, {
    sessionLimitMinutes: 0,
    dailyLimitMinutes: 0,
    action,
    redirectUrl: action === 'redirect' ? 'https://example.com/away' : '',
  });
  fake.data.set(CONFIG_KEY, config);

  const onUpdated = event<(tabId: number, changeInfo: { status?: string; url?: string }, tab: { id: number; url: string }) => void>();
  const tab = { id: 17, windowId: 3, active: true, url: 'https://example.com/' };
  const chrome = (globalThis as any).chrome;
  chrome.tabs = {
    query: vi.fn().mockResolvedValue([tab]),
    get: vi.fn().mockResolvedValue(tab),
    sendMessage: vi.fn((_id: number, msg: { show?: boolean }) =>
      opts.holdShow && msg.show === true ? new Promise<void>(() => {}) : Promise.resolve(undefined),
    ),
    remove: vi.fn().mockResolvedValue(undefined),
    update: vi.fn().mockResolvedValue(undefined),
    onUpdated,
    onRemoved: event(),
    onActivated: event(),
  };
  chrome.windows = { getAll: vi.fn().mockResolvedValue([{ id: 3, focused: true }]), onFocusChanged: event() };
  chrome.runtime.onUpdateAvailable = event();
  chrome.runtime.onMessage = event();
  chrome.runtime.onSuspend = event();
  chrome.runtime.onInstalled = event();
  chrome.runtime.reload = vi.fn();
  chrome.permissions.onAdded = event();
  chrome.alarms = { create: vi.fn().mockResolvedValue(undefined), onAlarm: event() };
  let tickFn: (() => void) | undefined;
  vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void) => {
    tickFn = fn;
    return 0;
  }) as any);

  const background = await import('../entrypoints/background');
  (background.default as unknown as () => void)();
  await vi.waitFor(() => expect(onUpdated.addListener).toHaveBeenCalledOnce());

  const blockedUrl = 'https://www.youtube.com/shorts/regression';
  onUpdated.emit(tab.id, { url: blockedUrl }, { ...tab, url: blockedUrl });
  await vi.waitFor(() => {
    if (action === 'close') expect(chrome.tabs.remove).toHaveBeenCalledWith(tab.id);
    else if (action === 'redirect') expect(chrome.tabs.update).toHaveBeenCalledWith(tab.id, { url: 'https://example.com/away' });
    else expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(tab.id, expect.objectContaining({ type: 'dsb:overlay', show: true }));
  });

  if (!opts.holdShow) vi.clearAllMocks();
  return { chrome, fake, onUpdated, tab, blockedUrl, tick: () => tickFn?.() };
}

describe('background achievements integration', () => {
  it('records a blocked-navigation event into dsb:achievements when a blocked tab loads', async () => {
    const { chrome, fake, onUpdated, tab, blockedUrl } = await startBackground('warning');

    onUpdated.emit(tab.id, { status: 'loading' }, { ...tab, url: blockedUrl });

    await vi.waitFor(() => {
      const stored = fake.data.get('dsb:achievements') as any;
      expect(stored?.today?.blockedNavigations).toBeGreaterThanOrEqual(1);
      expect(stored?.sites?.youtube?.blockedNavigations).toBeGreaterThanOrEqual(1);
    });
    expect(chrome.tabs.sendMessage).toHaveBeenCalled();
  });
});

describe('background tabs.onUpdated enforcement regression', () => {
  it('reapplies close after an already-open tab navigates to a blocked zone and reports loading', async () => {
    const { chrome, onUpdated, tab, blockedUrl } = await startBackground('close');

    onUpdated.emit(tab.id, { status: 'loading' }, { ...tab, url: blockedUrl });

    await vi.waitFor(() => expect(chrome.tabs.remove).toHaveBeenCalledWith(tab.id));
  });

  it('reapplies redirect after an already-open tab navigates to a blocked zone and reports loading', async () => {
    const { chrome, onUpdated, tab, blockedUrl } = await startBackground('redirect');

    onUpdated.emit(tab.id, { status: 'loading' }, { ...tab, url: blockedUrl });

    await vi.waitFor(() => expect(chrome.tabs.update).toHaveBeenCalledWith(tab.id, { url: 'https://example.com/away' }));
  });

  it('continues delivering the normal warning overlay on blocked loading', async () => {
    const { chrome, onUpdated, tab, blockedUrl } = await startBackground('warning');

    onUpdated.emit(tab.id, { status: 'loading' }, { ...tab, url: blockedUrl });

    await vi.waitFor(() => expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(
      tab.id,
      expect.objectContaining({ type: 'dsb:overlay', show: true, targetId: 'youtube' }),
    ));
  });
});

describe('background late overlay delivery regression', () => {
  it('sends hide when a warning delivery resolves after the tab left the blocked zone', async () => {
    const { chrome, onUpdated, tab, blockedUrl } = await startBackground('warning');
    const safeUrl = 'https://example.com/safe';
    const pendingShows: Array<() => void> = [];
    chrome.tabs.sendMessage.mockImplementation((_id: number, msg: { show?: boolean }) =>
      msg.show === true ? new Promise<void>((resolve) => pendingShows.push(resolve)) : Promise.resolve(undefined),
    );
    const hides = () => chrome.tabs.sendMessage.mock.calls.filter((call: any[]) => call[1]?.show === false).length;

    onUpdated.emit(tab.id, { url: safeUrl }, { ...tab, url: safeUrl });
    await new Promise((resolve) => setTimeout(resolve, 0));
    onUpdated.emit(tab.id, { url: blockedUrl }, { ...tab, url: blockedUrl });
    await vi.waitFor(() => expect(pendingShows).toHaveLength(1));
    onUpdated.emit(tab.id, { url: safeUrl }, { ...tab, url: safeUrl });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const before = hides();

    const resolveFirstShow = pendingShows[0];
    if (!resolveFirstShow) throw new Error('expected a pending overlay show delivery');
    resolveFirstShow();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(hides()).toBeGreaterThan(before);
  });
});

describe('background tamper accounting after block reset', () => {
  it('counts a repeated overlay tamper again after the tab block was cleared', async () => {
    const { chrome, fake, onUpdated, tab, blockedUrl } = await startBackground('warning');
    const onMessage = (chrome.runtime.onMessage as unknown as { emit: (msg: unknown, sender: unknown) => void }).emit;
    const tamper = { type: 'dsb:achievement-event', event: 'overlay-tamper', targetId: 'youtube' };
    const sender = { tab: { id: tab.id } };
    const tamperCount = () => (fake.data.get('dsb:achievements') as any)?.today?.overlayTampering ?? 0;

    // Даём завершиться доставке overlay: tamper учитывается только при overlayShown=true.
    await new Promise((resolve) => setTimeout(resolve, 0));
    onMessage(tamper, sender);
    await vi.waitFor(() => expect(tamperCount()).toBeGreaterThanOrEqual(1));
    const afterFirst = tamperCount();

    // Тот же tamper в рамках той же блокировки повторно не учитывается.
    onMessage(tamper, sender);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(tamperCount()).toBe(afterFirst);

    // Уход из отслеживаемой зоны снимает блокировку и обнуляет tamper-учёт вкладки.
    const safeUrl = 'https://example.com/safe';
    onUpdated.emit(tab.id, { url: safeUrl }, { ...tab, url: safeUrl });
    await new Promise((resolve) => setTimeout(resolve, 0));
    onUpdated.emit(tab.id, { status: 'loading' }, { ...tab, url: blockedUrl });
    await vi.waitFor(() => expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(
      tab.id,
      expect.objectContaining({ type: 'dsb:overlay', show: true }),
    ));

    // Доставка второго overlay должна завершиться до tamper, иначе overlayShown ещё false.
    await new Promise((resolve) => setTimeout(resolve, 0));
    onMessage(tamper, sender);
    await vi.waitFor(() => expect(tamperCount()).toBe(afterFirst + 1));
  });
});

describe('background overlay delivery guard', () => {
  it('два тика подряд при незавершённой доставке overlay дают ровно одну доставку', async () => {
    const { chrome, tick } = await startBackground('warning', { holdShow: true });

    tick();
    tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));

    const shows = chrome.tabs.sendMessage.mock.calls.filter((call: any[]) => call[1]?.show === true);
    expect(shows).toHaveLength(1);
  });
});

/**
 * Запуск background с лимитами, при которых youtube-вкладка НЕ блокируется:
 * тесты скрытия Shorts проверяют только рассылку dsb:shorts-hide.
 */
async function startShortsBackground(
  apply: (config: ReturnType<typeof getDefaultConfig>) => void = () => {},
) {
  const fake = installFakeChrome();
  const config = getDefaultConfig();
  Object.assign(config.services.youtube, {
    sessionLimitMinutes: 60,
    dailyLimitMinutes: 120,
    action: 'warning',
  });
  apply(config);
  fake.data.set(CONFIG_KEY, config);

  const onUpdated = event<
    (tabId: number, changeInfo: { status?: string; url?: string }, tab: { id: number; url: string }) => void
  >();
  const tab = { id: 21, windowId: 3, active: true, url: 'https://www.youtube.com/' };
  const chrome = (globalThis as any).chrome;
  chrome.tabs = {
    query: vi.fn().mockResolvedValue([tab]),
    get: vi.fn().mockResolvedValue(tab),
    sendMessage: vi.fn(() => Promise.resolve(undefined)),
    remove: vi.fn().mockResolvedValue(undefined),
    update: vi.fn().mockResolvedValue(undefined),
    onUpdated,
    onRemoved: event(),
    onActivated: event(),
  };
  chrome.windows = { getAll: vi.fn().mockResolvedValue([{ id: 3, focused: true }]), onFocusChanged: event() };
  chrome.runtime.onUpdateAvailable = event();
  chrome.runtime.onMessage = event();
  chrome.runtime.onSuspend = event();
  chrome.runtime.onInstalled = event();
  chrome.runtime.reload = vi.fn();
  chrome.permissions.onAdded = event();
  chrome.alarms = { create: vi.fn().mockResolvedValue(undefined), onAlarm: event() };
  vi.spyOn(globalThis, 'setInterval').mockImplementation((() => 0) as any);

  const background = await import('../entrypoints/background');
  (background.default as unknown as () => void)();
  await vi.waitFor(() => expect(onUpdated.addListener).toHaveBeenCalledOnce());

  // Вкладка попадает в карту tabs с youtube-URL.
  onUpdated.emit(tab.id, { status: 'loading' }, tab);
  await new Promise((resolve) => setTimeout(resolve, 0));

  /** Сохранить новый конфиг и разбудить обработчик storage.onChanged. */
  const saveConfig = async (next: ReturnType<typeof getDefaultConfig>) => {
    fake.data.set(CONFIG_KEY, next);
    fake.emitStorageChanged({ [CONFIG_KEY]: { newValue: next } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  const shortsCalls = () =>
    chrome.tabs.sendMessage.mock.calls.filter(
      (call: any[]) => call[1]?.type === 'dsb:shorts-hide',
    ) as Array<[number, { type: string; enabled: boolean }]>;

  return { chrome, fake, onUpdated, tab, config, saveConfig, shortsCalls };
}

describe('background Shorts hiding broadcast', () => {
  it('hideShorts=true → dsb:shorts-hide(enabled=true) в youtube-вкладку', async () => {
    const { chrome, tab, config, saveConfig } = await startShortsBackground();
    expect(config.hideShorts).toBe(true);

    await saveConfig(config);

    await vi.waitFor(() => {
      expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(
        tab.id,
        { type: 'dsb:shorts-hide', enabled: true },
      );
    });
  });

  it('hideShorts=false → dsb:shorts-hide(enabled=false)', async () => {
    const { chrome, tab, config, saveConfig } = await startShortsBackground();
    config.hideShorts = false;

    await saveConfig(config);

    await vi.waitFor(() => {
      expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(
        tab.id,
        { type: 'dsb:shorts-hide', enabled: false },
      );
    });
  });

  it("youtubeScope='all' → dsb:shorts-hide(enabled=false) даже при hideShorts=true", async () => {
    const { chrome, tab, config, saveConfig } = await startShortsBackground();
    config.youtubeScope = 'all';
    config.hideShorts = true;

    await saveConfig(config);

    await vi.waitFor(() => {
      expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(
        tab.id,
        { type: 'dsb:shorts-hide', enabled: false },
      );
    });
  });

  it('сервис YouTube выключен → enabled=false', async () => {
    const { chrome, tab, config, saveConfig } = await startShortsBackground();
    config.services.youtube.enabled = false;

    await saveConfig(config);

    await vi.waitFor(() => {
      expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(
        tab.id,
        { type: 'dsb:shorts-hide', enabled: false },
      );
    });
  });

  it('в не-youtube вкладку сообщение не отправляется', async () => {
    const { chrome, onUpdated, saveConfig, config } = await startShortsBackground();
    const foreign = { id: 33, windowId: 3, active: false, url: 'https://example.com/' };
    chrome.tabs.query.mockResolvedValue([foreign]);
    onUpdated.emit(foreign.id, { url: foreign.url }, foreign);
    await new Promise((resolve) => setTimeout(resolve, 0));
    chrome.tabs.sendMessage.mockClear();

    await saveConfig(config);

    const forForeign = chrome.tabs.sendMessage.mock.calls.filter(
      (call: any[]) => call[0] === foreign.id && call[1]?.type === 'dsb:shorts-hide',
    );
    expect(forForeign).toHaveLength(0);
  });

  it("tabs.onUpdated status='loading' сразу доставляет состояние скрытия", async () => {
    const { chrome, onUpdated, tab } = await startShortsBackground();
    chrome.tabs.sendMessage.mockClear();

    onUpdated.emit(tab.id, { status: 'loading' }, tab);

    await vi.waitFor(() => {
      expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(
        tab.id,
        { type: 'dsb:shorts-hide', enabled: true },
      );
    });
  });
});

describe('background onInstalled: повторная инъекция после обновления', () => {
  it('reason=update досылает content script во вкладки youtube', async () => {
    const { chrome } = await startBackground('warning');
    chrome.tabs.query.mockResolvedValue([{ id: 50 }]);
    chrome.scripting.executeScript.mockClear();

    chrome.runtime.onInstalled.emit({ reason: 'update' });

    await vi.waitFor(() => expect(chrome.scripting.executeScript).toHaveBeenCalledWith({
      target: { tabId: 50 },
      files: ['content-scripts/content.js'],
    }));
  });

  it('reason=install не инъецирует content script', async () => {
    const { chrome } = await startBackground('warning');
    chrome.tabs.query.mockResolvedValue([{ id: 50 }]);
    chrome.scripting.executeScript.mockClear();

    chrome.runtime.onInstalled.emit({ reason: 'install' });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
  });

  it('reason=chrome_update не инъецирует content script', async () => {
    const { chrome } = await startBackground('warning');
    chrome.tabs.query.mockResolvedValue([{ id: 50 }]);
    chrome.scripting.executeScript.mockClear();

    chrome.runtime.onInstalled.emit({ reason: 'chrome_update' });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
  });

  it('reject executeScript в одной вкладке не ломает инъекцию в остальные и логируется', async () => {
    const { chrome } = await startBackground('warning');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    chrome.tabs.query.mockResolvedValue([{ id: 60 }, { id: 61 }]);
    chrome.scripting.executeScript.mockClear();
    chrome.scripting.executeScript.mockImplementation((injection: any) =>
      injection?.target?.tabId === 60
        ? Promise.reject(new Error('No tab with id: 60'))
        : Promise.resolve(undefined),
    );

    chrome.runtime.onInstalled.emit({ reason: 'update' });

    await vi.waitFor(() => {
      const injectedTabIds = chrome.scripting.executeScript.mock.calls.map((call: any[]) => call[0]?.target?.tabId);
      expect(injectedTabIds).toContain(61);
    });
    // Промис инъекции не отклоняется, а причина отказа видна в консоли SW.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(warn).toHaveBeenCalled();
  });
});
