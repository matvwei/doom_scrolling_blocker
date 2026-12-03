import type { LimitReason } from './limits';
import type { Language } from './i18n';

/** Content script → background: состояние видимости/фокуса документа вкладки. */
export interface TabStateMessage {
  type: 'dsb:tab-state';
  hidden: boolean;
  hasFocus: boolean;
}

/** Content script → background: пользователь пытался снять защитный overlay. */
export interface AchievementEventMessage {
  type: 'dsb:achievement-event';
  event: 'overlay-tamper';
  targetId: string;
}

/** Content script → background: закрыть текущую вкладку (кнопка overlay). */
export interface CloseTabMessage {
  type: 'dsb:close-tab';
}

/** Background → content script: «вы живы?» — проверка инъекции без побочных эффектов. */
export interface PingMessage {
  type: 'dsb:ping';
}

/** Background → content script: показать/скрыть блокирующий overlay. */
export interface OverlayMessage {
  type: 'dsb:overlay';
  show: boolean;
  language?: Language;
  /** Отслеживаемая цель (ServiceId встроенного сервиса или id custom-сайта). */
  targetId?: string;
  serviceLabel?: string;
  reason?: LimitReason;
  reasonText?: string;
  message?: string;
  redirectUrl?: string | null;
}

/** Background → content script: включить/выключить CSS-скрытие элементов Shorts. */
export interface ShortsHideMessage {
  type: 'dsb:shorts-hide';
  enabled: boolean;
}

export type BackgroundMessage = TabStateMessage | CloseTabMessage | PingMessage | AchievementEventMessage;
export type ContentMessage = OverlayMessage | ShortsHideMessage;

export function isTabStateMessage(msg: unknown): msg is TabStateMessage {
  return (
    typeof msg === 'object' &&
    msg !== null &&
    (msg as { type?: unknown }).type === 'dsb:tab-state'
  );
}

export function isCloseTabMessage(msg: unknown): msg is CloseTabMessage {
  return (
    typeof msg === 'object' && msg !== null && (msg as { type?: unknown }).type === 'dsb:close-tab'
  );
}

export function isShortsHideMessage(msg: unknown): msg is ShortsHideMessage {
  return (
    typeof msg === 'object' &&
    msg !== null &&
    (msg as { type?: unknown }).type === 'dsb:shorts-hide' &&
    typeof (msg as { enabled?: unknown }).enabled === 'boolean'
  );
}

export function isAchievementEventMessage(msg: unknown): msg is AchievementEventMessage {
  if (!msg || typeof msg !== 'object') return false;
  const value = msg as Record<string, unknown>;
  return value.type === 'dsb:achievement-event' && value.event === 'overlay-tamper'
    && typeof value.targetId === 'string' && /^[\w-]{1,100}$/.test(value.targetId);
}
