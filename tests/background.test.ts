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
