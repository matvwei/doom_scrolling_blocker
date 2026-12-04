import { defineContentScript } from 'wxt/utils/define-content-script';
import { isShortsHideMessage, type OverlayMessage } from '../core/messages';
import { playWarningSound } from '../core/warningSound';
import { translate } from '../core/i18n';
import { buildShortsHideCss, shouldHideShorts } from '../core/shortsHiding';
import { loadConfig } from '../adapters/storage';

const HOST_ID = 'dsb-overlay-host';

/**
 * Флаг «тишины» на documentElement на время сноса артефактов прошлой версии.
 *
 * После обновления расширения старый content script остаётся в странице орфаном,
 * и его MutationObserver продолжает следить за documentElement. Прямое удаление
 * overlay-host выглядит для него как вмешательство: он вызывает
 * restoreAfterTamper() с ложным confirm и пытается отправить сообщение из уже
 * инвалидированного контекста. Пока флаг выставлен, наблюдатель не обрабатывает
 * мутации. Флаг снимается в микрозадаче, поставленной ПОСЛЕ remove(), поэтому
 * наблюдатель гарантированно видит его выставленным.
 */
export const RESET_FLAG_ATTR = 'data-dsb-resetting';

const OVERLAY_STYLES = `
  :host { all: initial; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  .dsb-overlay {
    position: fixed;
    inset: 0;
    z-index: 2147483647;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(12, 12, 16, 0.94);
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    color: #f5f5f7;
  }
  .dsb-card {
    max-width: 520px;
    width: calc(100% - 48px);
    padding: 40px 36px;
    border-radius: 16px;
    background: #1d1d24;
    border: 1px solid #34343f;
    text-align: center;
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.5);
  }
  .dsb-service {
    font-size: 14px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #8b8b98;
    margin-bottom: 12px;
  }
  .dsb-reason {
    font-size: 22px;
    font-weight: 700;
    margin-bottom: 16px;
  }
  .dsb-message {
    font-size: 17px;
    line-height: 1.5;
    color: #d6d6de;
    margin-bottom: 28px;
    white-space: pre-wrap;
  }
  .dsb-actions {
    display: flex;
    gap: 12px;
    justify-content: center;
    flex-wrap: wrap;
  }
  .dsb-button {
    font-size: 15px;
    font-weight: 600;
    padding: 12px 24px;
    border-radius: 10px;
    border: none;
    cursor: pointer;
    transition: filter 0.15s ease;
  }
  .dsb-button:hover { filter: brightness(1.12); }
  .dsb-button--close { background: #e5484d; color: #fff; }
  .dsb-button--go { background: #2e6be6; color: #fff; }
`;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sendTabState(): void {
  // После обновления расширения старый content script остаётся в открытой вкладке,
  // но его контекст инвалидирован: без проверки heartbeat бросал бы исключение
  // каждые 5 секунд до перезагрузки страницы.
  if (!chrome.runtime?.id) return;
  try {
    void chrome.runtime.sendMessage({
      type: 'dsb:tab-state',
      hidden: document.hidden,
      hasFocus: document.hasFocus(),
    });
  } catch {
    // Service worker перезапускается — heartbeat повторит отправку.
  }
}

function overlayHtml(payload: OverlayMessage): string {
  const language = payload.language ?? 'ru';
  const serviceLabel = escapeHtml(payload.serviceLabel ?? translate(language, 'genericSite'));
  const reasonText = escapeHtml(payload.reasonText ?? translate(language, 'timeLimitExceeded'));
  const message = escapeHtml(payload.message ?? '');
  const redirectUrl = payload.redirectUrl ? escapeHtml(payload.redirectUrl) : null;

  return `
    <div class="dsb-overlay">
      <div class="dsb-card" role="alertdialog" aria-modal="true">
        <div class="dsb-service">${serviceLabel}</div>
        <div class="dsb-reason">${reasonText}</div>
        <div class="dsb-message">${message}</div>
        <div class="dsb-actions">
          ${redirectUrl ? `<button class="dsb-button dsb-button--go" data-dsb-go="${redirectUrl}">${translate(language, 'go')}</button>` : ''}
          <button class="dsb-button dsb-button--close" data-dsb-close>${translate(language, 'closeTab')}</button>
        </div>
      </div>
    </div>
  `;
}

export class DoomscrollOverlay {
  private host: HTMLDivElement | null = null;
  private payload: OverlayMessage | null = null;
  private tamperObserver: MutationObserver | null = null;
  private restoring = false;
  private tamperReported = false;

  private ensureHost(): HTMLDivElement {
    if (this.host && this.host.isConnected) return this.host;
    const existing = document.getElementById(HOST_ID);
    if (existing) existing.remove();

    this.host = document.createElement('div');
    this.host.id = HOST_ID;
    document.documentElement.appendChild(this.host);
    return this.host;
  }

  private observeTampering(host: HTMLDivElement, shadow: ShadowRoot): void {
    const observer = new MutationObserver((records) => {
      if (document.documentElement.hasAttribute(RESET_FLAG_ATTR)) return;
      const tampered = records.some((record) => {
        if (record.target === host || record.target === shadow || shadow.contains(record.target)) {
          return true;
        }
        return (
          record.target === document.documentElement &&
          Array.from(record.removedNodes).includes(host)
        );
      });
      if (tampered && this.tamperObserver === observer && this.host === host) {
        if (!this.tamperReported && this.payload?.targetId) {
          this.tamperReported = true;
          try {
            void chrome.runtime.sendMessage({ type: 'dsb:achievement-event', event: 'overlay-tamper', targetId: this.payload.targetId });
          } catch {
            // Контекст инвалидирован после обновления расширения.
          }
        }
        this.restoreAfterTamper();
      }
    });
    observer.observe(document.documentElement, { childList: true });
    observer.observe(host, { attributes: true });
    observer.observe(shadow, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
    this.tamperObserver = observer;
  }

  private restoreAfterTamper(): void {
    if (this.restoring || !this.payload) return;
    // Восстановление overlay обязано работать и в инвалидированном контексте:
    // гард по chrome.runtime.id стоит только на отправке сообщения ниже.
    this.restoring = true;
    try {
      this.tamperObserver?.disconnect();
      this.host?.remove();
      this.host = null;
      this.show(this.payload);
      window.confirm(translate(this.payload.language ?? 'ru', 'tamperQuestion'));
    } finally {
      this.restoring = false;
    }
  }

  show(payload: OverlayMessage): void {
    if (this.payload?.targetId !== payload.targetId || !this.host?.isConnected) this.tamperReported = false;
    this.payload = payload;
    this.tamperObserver?.disconnect();
    const wasVisible = this.host?.isConnected === true;
    const host = this.ensureHost();
    // Shadow DOM изолирует стили от стилей сайта и наоборот.
    const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>${OVERLAY_STYLES}</style>${overlayHtml(payload)}`;

    shadow.querySelector('[data-dsb-close]')?.addEventListener('click', () => {
      void chrome.runtime.sendMessage({ type: 'dsb:close-tab' });
    });
    shadow.querySelector('[data-dsb-go]')?.addEventListener('click', (event) => {
      const url = (event.currentTarget as HTMLElement).getAttribute('data-dsb-go');
      if (url) window.location.assign(url);
    });

    this.observeTampering(host, shadow);
    if (!wasVisible) playWarningSound();
  }

  hide(): void {
    this.payload = null;
    this.tamperObserver?.disconnect();
    this.tamperObserver = null;
    this.host?.remove();
    this.host = null;
  }
}

/**
 * CSS-скрытие элементов YouTube Shorts.
 *
 * Инвариант: узлы YouTube никогда не удаляются — вставляется ровно один
 * <style data-dsb-owned>, а YouTube (SPA) сам применяет правила к новым узлам.
 */
export const SHORTS_STYLE_ID = 'dsb-hide-shorts';

/**
 * Включить скрытие. Идемпотентно по содержимому, а не по факту наличия тега:
 * после обновления расширения в DOM может висеть тег прошлой версии с устаревшим
 * CSS, поэтому при расхождении textContent перезаписывается.
 */
export function applyShortsHiding(): void {
  const css = buildShortsHideCss();
  const existing = document.getElementById(SHORTS_STYLE_ID);
  if (existing) {
    if (existing.textContent !== css) existing.textContent = css;
    return;
  }
  const style = document.createElement('style');
  style.id = SHORTS_STYLE_ID;
  style.setAttribute('data-dsb-owned', '');
  style.textContent = css;
  (document.head ?? document.documentElement).appendChild(style);
}

/** Выключить скрытие: удалить только собственный style-тег. */
export function clearShortsHiding(): void {
  document.getElementById(SHORTS_STYLE_ID)?.remove();
}

/** Привести состояние скрытия к значению enabled. */
export function setShortsHiding(enabled: boolean): void {
  if (enabled) applyShortsHiding();
  else clearShortsHiding();
}

const defaultOverlay = new DoomscrollOverlay();

/**
 * Опции запуска content script.
 *
 * В рантайме всё берётся по умолчанию; тесты внедряют свои setInterval,
 * overlay и загрузчик конфига, чтобы проверить идемпотентность инициализации
 * без реального chrome API.
 */
export interface ContentScriptRunOptions {
  version: string;
  setInterval?: (handler: () => void, timeout: number) => unknown;
  overlay?: Pick<DoomscrollOverlay, 'show' | 'hide'>;
  loadConfig?: typeof loadConfig;
}

/**
 * Инициализация content script.
 *
 * Вынесена из main(), чтобы тесты могли её вызвать: main() остаётся тонкой
 * обёрткой и передаёт версию из manifest. Поведение в рантайме не меняется.
 */
export function runContentScript(options: ContentScriptRunOptions): void {
  const overlay = options.overlay ?? defaultOverlay;
  const readConfig = options.loadConfig ?? loadConfig;
  const startInterval = options.setInterval ?? setInterval;

  // Fallback-инъекция через chrome.scripting и повторная инъекция после обновления
  // расширения не должны дублировать слушатели и heartbeat. Метка в DOM хранит версию:
  // совпадение означает выход, иное значение означает, что артефакты старой версии
  // снимаются и инициализация повторяется.
  const version = options.version;
    const marker = document.documentElement.getAttribute('data-dsb-content');
    if (marker === version) return;
    if (marker !== null) {
      clearShortsHiding();
      const stale = document.getElementById(HOST_ID);
      if (stale) {
        document.documentElement.setAttribute(RESET_FLAG_ATTR, '');
        stale.remove();
        queueMicrotask(() => document.documentElement.removeAttribute(RESET_FLAG_ATTR));
      }
    }
    document.documentElement.setAttribute('data-dsb-content', version);

    sendTabState();

    document.addEventListener('visibilitychange', sendTabState);
    window.addEventListener('focus', sendTabState);
    window.addEventListener('blur', sendTabState);

    // SPA-навигация (YouTube/Instagram/TikTok не перезагружают страницу):
    // сообщаем background новый URL сразу, не дожидаясь heartbeat.
    const originalPushState = history.pushState.bind(history);
    history.pushState = (...args: Parameters<History['pushState']>) => {
      originalPushState(...args);
      sendTabState();
    };
    const originalReplaceState = history.replaceState.bind(history);
    history.replaceState = (...args: Parameters<History['replaceState']>) => {
      originalReplaceState(...args);
      sendTabState();
    };
    window.addEventListener('popstate', sendTabState);
    window.addEventListener('yt-navigate-finish', sendTabState);

    // Heartbeat: восстанавливает связь после перезапуска service worker
    // и подстраховывает от пропущенных событий visibility/focus.
    startInterval(sendTabState, 5000);

    // Начальное состояние CSS-скрытия Shorts: читаем конфиг один раз через
    // адаптер (ключи хранилища не дублируются) и применяем по общему предикату.
    // Дальше состояние приходит сообщениями dsb:shorts-hide от background.
    void readConfig()
      .then((config) => setShortsHiding(shouldHideShorts(config, window.location.hostname)))
      .catch(() => {
        // Хранилище недоступно — оставляем страницу без скрытия.
      });

    chrome.runtime.onMessage.addListener((message: unknown) => {
      if (typeof message !== 'object' || message === null) return;
      const overlayMessage = message as OverlayMessage;
      // Проверка «на связи» от background: слушатель есть — скрипт подключён.
      if ((overlayMessage as { type?: unknown }).type === 'dsb:ping') return;
      // Итоговый boolean уже посчитан background — предикат здесь не нужен.
      if (isShortsHideMessage(message)) {
        setShortsHiding(message.enabled);
        return;
      }
      if (overlayMessage.type !== 'dsb:overlay') return;

      if (overlayMessage.show) {
        overlay.show(overlayMessage);
      } else {
        overlay.hide();
      }
    });
}

export default defineContentScript({
  matches: [
    '*://www.youtube.com/*',
    '*://m.youtube.com/*',
    '*://www.instagram.com/*',
    '*://instagram.com/*',
    '*://www.tiktok.com/*',
    '*://tiktok.com/*',
  ],
  runAt: 'document_idle',
  main() {
    runContentScript({ version: chrome.runtime.getManifest().version });
  },
});
