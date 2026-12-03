import type { ExtensionConfig } from './config';

/**
 * Хосты YouTube, на которых работает скрытие элементов Shorts.
 * Сравнение выполняется без учёта регистра (см. shouldHideShorts).
 */
export const YOUTUBE_SHORTS_HOSTS: readonly string[] = ['www.youtube.com', 'm.youtube.com'];

/**
 * CSS-селекторы элементов YouTube, относящихся к Shorts.
 *
 * Порядок детерминирован — от него зависит итоговый CSS и тесты.
 * Все правила используют `display: none` и ничего не удаляют из DOM:
 * YouTube — SPA, и удаление узлов ломает его собственный рендеринг.
 *
 * `:has()` поддерживается в Chrome 105+; расширение требует MV3-браузер
 * не старше этой версии.
 *
 * ВАЖНО: в живом DOM ссылки относительные (`/shorts/<id>`); в сохранённом
 * HTML встречается и абсолютная форма (`https://www.youtube.com/shorts/<id>`).
 * `href*="/shorts/"` совпадает в обеих формах, поэтому origin в селекторах
 * не указывается, а `href^="/shorts/"` отброшен: он ломается на абсолютной
 * форме.
 */
export const SHORTS_HIDE_RULES: readonly string[] = [
  // Полка Shorts на главной странице и в подписках.
  'ytd-reel-shelf-renderer',
  // Новая разметка полки Shorts (атрибут is-shorts).
  'ytd-rich-shelf-renderer[is-shorts]',
  // Секция сетки, внутри которой есть ссылка на Shorts.
  'ytd-rich-section-renderer:has(a[href*="/shorts/"])',
  // Отдельная карточка Shorts в сетке рекомендаций.
  'ytd-rich-item-renderer:has(a[href*="/shorts/"])',
  // Секция списка (страница подписок, результаты поиска).
  // Сужено по замеру на сохранённой странице поиска (Chromium 158): правило
  // без `:not` совпадает с 11 секциями, и ровно одна из них содержит обычные
  // видео (`a[href*="/watch"]`, 4 ссылки). Такая смешанная секция — выдача
  // вместе с watch-результатами, её скрывать нельзя; `:not(:has(...))`
  // оставляет 10 секций, состоящих только из ссылок Shorts.
  'ytd-item-section-renderer:has(a[href*="/shorts/"]):not(:has(a[href*="/watch"]))',
  // Пункт бокового меню со ссылкой на Shorts.
  'ytd-guide-entry-renderer:has(a[href*="/shorts"])',
  // Резерв для пункта меню без href: ссылка с id=endpoint и title="Shorts".
  // Best-effort: если разметка отличается, селектор просто не совпадёт
  // и ничего не сломает — правило остаётся безопасным no-op.
  'ytd-guide-entry-renderer:has(a#endpoint[title="Shorts"])',
  // Резерв для свёрнутого мини-меню (иконка Shorts с aria-label).
  // Best-effort по той же причине: локализованный aria-label не совпадёт.
  'ytd-mini-guide-entry-renderer[aria-label="Shorts"]',
  // Резерв для чипа-фильтра ленты. Best-effort: чип может отсутствовать
  // или иметь другую разметку — тогда правило просто не применяется.
  'ytd-chip-cloud-chip-renderer:has(a[href*="/shorts"])',
  // Подтверждено на реальной разметке: вкладка «Shorts» на странице канала.
  // tab-title остаётся английским «Shorts» даже в русской локали
  // (соседние вкладки локализованы: «Главная», «Видео», «Трансляции»).
  'yt-tab-shape[tab-title="Shorts"]',
  // Чип-фильтр «Shorts» в строке фильтров поиска. Единственный признак,
  // отличающий его от остальных: href без параметра sp= (у «Видео»,
  // «Каналов», «Плейлистов» и прочих sp= присутствует). Текст интерфейса
  // не используется — он локализуется.
  'ytd-search-filter-renderer:has(a[href*="search_query"]):not(:has(a[href*="sp="]))',
  // Полка Shorts на странице результатов поиска. Замер (Chromium, /results):
  // 34 ссылки /shorts/, ни одного ytd-reel-shelf-renderer /
  // ytd-rich-shelf-renderer, полка — `grid-shelf-view-model` с заголовком
  // «Shorts» (h2.ytShelfHeaderLayoutTitle) внутри неё самой. Поэтому селектор
  // цепляется за ссылку на /shorts/, а не за класс заголовка: заголовок уходит
  // вместе с полкой как её дочерний узел. Правило не задевает обычную выдачу:
  // полка — отдельный элемент внутри ytd-item-section-renderer, ссылок
  // /watch внутри неё 0, а карточки обычных видео лежат в соседних
  // ytd-video-renderer той же секции и остаются видимыми.
  'grid-shelf-view-model:has(a[href*="/shorts/"])',
  // Карточка Shorts внутри полки — страховка на случай, если полка-обёртка
  // сменит имя компонента: карточка останется тем же ytm-элементом.
  'ytm-shorts-lockup-view-model',
  // Та же карточка в v2-разметке (наблюдается как отдельный тег).
  'ytm-shorts-lockup-view-model-v2',
];

/**
 * Собирает CSS для инжектированного <style>: по одному правилу на строку,
 * в порядке SHORTS_HIDE_RULES, с завершающим переводом строки.
 */
export function buildShortsHideCss(): string {
  return SHORTS_HIDE_RULES.map((selector) => `${selector} { display: none !important; }\n`).join('');
}

/**
 * Единственный предикат включения скрытия Shorts — используется и в content
 * script, и в background, чтобы решение не расходилось.
 *
 * Скрытие работает только в области «только Shorts»: при youtubeScope='all'
 * сайт целиком блокируется overlay'ем, и дополнительное скрытие бессмысленно.
 */
export function shouldHideShorts(config: ExtensionConfig, hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (!YOUTUBE_SHORTS_HOSTS.includes(host)) return false;
  if (config.services.youtube?.enabled !== true) return false;
  if (config.youtubeScope !== 'shorts') return false;
  return config.hideShorts === true;
}
