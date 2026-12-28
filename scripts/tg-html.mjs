/**
 * tg-html.mjs — превращение текста Telegram (text + entities) в HTML.
 *
 * Используется scripts/fetch-telegram.mjs: посты канала хранятся в
 * src/data/news-channel.js уже отрендеренными в html — рантайм сайта
 * entities не разбирает.
 *
 * Offsets/length в entities считаются в UTF-16 единицах — это ровно
 * индексы JS-строки, значит с эмодзи ничего дополнительно делать не надо.
 */

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const INLINE_TAGS = {
  bold: ['<strong>', '</strong>'],
  italic: ['<em>', '</em>'],
  underline: ['<u>', '</u>'],
  strikethrough: ['<s>', '</s>'],
  code: ['<code>', '</code>'],
  spoiler: ['<span class="tg-spoiler">', '</span>']
};

function entityTags(e) {
  switch (e.type) {
    case 'blockquote':
    case 'expandable_blockquote':
      return ['<blockquote>', '</blockquote>'];
    case 'pre':
      return ['<pre>', '</pre>'];
    case 'text_link':
    case 'link':
      return ['<a href="' + esc(e.url || '') + '" target="_blank" rel="noopener">', '</a>'];
    default:
      return INLINE_TAGS[e.type] || null;
  }
}

/**
 * Рендер произвольного диапазона строки. Рекурсия: берём левую самую
 * длинную сущность внутри диапазона, рендерим до неё, внутри неё и после.
 * Так корректно обрабатывается вложенность (entities отсортированы по
 * offset, при равных — длинные наружу).
 */
function renderRange(text, entities, start, end) {
  const inside = entities.filter(function (e) {
    return e.offset >= start && e.offset + e.length <= end && e.length > 0;
  });
  if (!inside.length) return esc(text.slice(start, end));

  const first = inside[0];
  const tags = entityTags(first);
  const before = text.slice(start, first.offset);
  // Дальше — сущности ВНУТРИ первой; саму её исключаем, иначе рекурсия
  // по самой себе никогда не закончится.
  const inner = renderRange(text, inside.slice(1), first.offset, first.offset + first.length);
  const rest = renderRange(text, entities, first.offset + first.length, end);
  return esc(before) + (tags ? tags[0] + inner + tags[1] : inner) + rest;
}

/**
 * Сущности отсортировать: по offset, при равных — длинные первыми
 * (внешняя разметка открывается раньше внутренней).
 */
function sortEntities(entities) {
  return (entities || []).slice().sort(function (a, b) {
    if (a.offset !== b.offset) return a.offset - b.offset;
    return b.length - a.length;
  });
}

/**
 * Полный текст поста → HTML абзацами. Пустая строка разделяет абзацы,
 * одиночный перенос строки внутри абзаца — <br>. Offsets сущностей
 * глобальные (по всему тексту), поэтому перед рендером абзаца их надо
 * пересчитать в координаты этого абзаца.
 */
export function messageHtml(text, entities) {
  const t = String(text || '');
  const ents = sortEntities(entities);
  const blocks = t.split(/\n\s*\n/);
  let cursor = 0;
  return blocks
    .map(function (block) {
      const start = cursor;
      cursor += block.length + 2; // длина блока + разделитель \n\n
      const local = ents
        .filter(function (e) {
          return e.offset >= start && e.offset + e.length <= start + block.length;
        })
        .map(function (e) {
          return Object.assign({}, e, { offset: e.offset - start });
        });
      const inner = renderRange(block, local, 0, block.length).replace(/\n/g, '<br>');
      return '<p>' + inner + '</p>';
    })
    .filter(function (p) {
      return p !== '<p></p>';
    })
    .join('');
}

/** Пост без разметки: переносы и повторные пробелы — одиночными пробелами. */
export function plainText(text, entities) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

/**
 * Заголовок записи из поста: первая содержательная строка, обрезанная
 * по границе слова до maxChars. Посты в канале заголовков не имеют —
 * выводить карточку без заголовка нельзя. Лимит подогнан под суффикс
 * страницы « — Новости · Павел Пронин» (проверка SEO ругается на
 * <title> длиннее 80 знаков).
 */
export function deriveTitle(text, maxChars) {
  const limit = maxChars || 52;
  const firstLine = String(text || '')
    .split('\n')
    .map(function (s) { return s.trim(); })
    .find(function (s) { return s; }) || '';
  const clean = firstLine.replace(/\s+/g, ' ');
  if (clean.length <= limit) return clean;
  const cut = clean.slice(0, limit);
  const space = cut.lastIndexOf(' ');
  return cut.slice(0, space > limit * 0.5 ? space : limit).replace(/[,;:—–-]+$/, '') + '…';
}

/** Лид для карточки: обрезка по границе слова. */
export function deriveExcerpt(text, entities, maxChars) {
  const limit = maxChars || 180;
  const t = plainText(text, entities);
  if (t.length <= limit) return t;
  const cut = t.slice(0, limit);
  const space = cut.lastIndexOf(' ');
  return cut.slice(0, space > limit * 0.5 ? space : limit) + '…';
}

/** Дата поста (unix-секунды, UTC) → «8 декабря 2026» (календарь — московский). */
export function ruDateLabel(unix) {
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Europe/Moscow'
  }).format(new Date(unix * 1000));
}

/** Дата поста → YYYY-MM-DD (московский календарь, для сортировки и JSON-LD). */
export function isoDate(unix) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date(unix * 1000));
  const get = function (t) { return (parts.find(function (p) { return p.type === t; }) || {}).value; };
  return get('year') + '-' + get('month') + '-' + get('day');
}
