/**
 * seed-telegram.mjs — первичное наполнение ленты постами канала.
 *
 * getUpdates бота видит только посты, написанные ПОСЛЕ добавления бота
 * в канал. Что было до — забираем один раз из публичной веб-версии
 * канала (t.me/s/<канал>), дальше ленту подхватывает fetch-telegram.mjs.
 *
 * Разметку t.me/s не нужно собирать из entities — она уже HTML (<b>, <i>,
 * <a>, <br>), переводим её в наш формат и скачиваем фотографии.
 * Пагинация: ?before=<id>, идём назад, пока страницы не кончатся.
 *
 * Запуск из корня: node scripts/seed-telegram.mjs [максимум постов]
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deriveTitle, deriveExcerpt, ruDateLabel, isoDate } from './tg-html.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(root, '..');
const DATA_PATH = join(projectRoot, 'src', 'data', 'news-channel.js');
const IMAGES_DIR = join(projectRoot, 'public', 'images', 'news');
const CHANNEL = process.env.TG_CHANNEL || 'pavelproninnews';
const MAX_POSTS = Number(process.argv[2] || '100');

function loadPosts() {
  if (!existsSync(DATA_PATH)) return [];
  const src = readFileSync(DATA_PATH, 'utf8');
  const m = src.match(/export const channelPosts = (\[[\s\S]*?\]);/);
  return m ? JSON.parse(m[1]) : [];
}

function savePosts(posts) {
  const sorted = posts.slice().sort(function (a, b) {
    return a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1;
  });
  const body =
    '/**\n' +
    ' * news-channel.js — посты Telegram-канала для ленты «Новости».\n' +
    ' * ФАЙЛ СГЕНЕРИРОВАН скриптом scripts/fetch-telegram.mjs — не править руками:\n' +
    ' * правки затрутся следующей синхронизацией. Править посты — в канале.\n' +
    ' * Поля: slug, id (message_id в канале), channel (признак записи из\n' +
    ' * канала), date/dateLabel, title (первые слова поста), excerpt (лид\n' +
    ' * карточки), html (тело страницы), photos[{full,thumb}].\n' +
    ' */\n' +
    'export const channelPosts = ' + JSON.stringify(sorted, null, 2) + ';\n';
  writeFileSync(DATA_PATH, body, 'utf8');
  return sorted.length;
}

/** Виджет одного поста: сбалансированный кусок HTML от data-post до конца.
 *  Служебные виджеты (service_message: «закрепил», «создан канал» и т.п.)
 *  пропускаем — в ленту они не идут. */
function extractWidgets(html) {
  const widgets = [];
  const re = /<div class="(tgme_widget_message[^"]*)" data-post="[^"]*"[^>]*>/g;
  let m;
  while ((m = re.exec(html))) {
    if (m[1].includes('service_message')) continue;
    const start = m.index;
    let depth = 0;
    const rest = html.slice(start);
    const tagRe = /<div\b|(<\/div>)/g;
    let t;
    while ((t = tagRe.exec(rest))) {
      if (t[1]) {
        depth--;
        if (depth === 0) {
          widgets.push(rest.slice(0, t.index + 6));
          re.lastIndex = start + t.index + 6;
          break;
        }
      } else {
        depth++;
      }
    }
  }
  return widgets;
}

function attr(widget, name) {
  const m = widget.match(new RegExp(name + '="([^"]*)"'));
  return m ? m[1] : '';
}

/** Внутренности первого вхождения блока с данным классом. */
function blockInner(widget, className) {
  const idx = widget.indexOf('class="' + className);
  if (idx === -1) return '';
  const openEnd = widget.indexOf('>', idx);
  const rest = widget.slice(openEnd + 1);
  let depth = 1;
  const tagRe = /<div\b|(<\/div>)/g;
  let t;
  while ((t = tagRe.exec(rest))) {
    if (t[1]) {
      depth--;
      if (depth === 0) return rest.slice(0, t.index);
    } else {
      depth++;
    }
  }
  return '';
}

/** HTML текста виджета — в наш формат абзацев. */
function widgetTextToHtml(rawHtml) {
  if (!rawHtml) return '';
  let h = rawHtml;
  // Кастомные эмодзи: tg-emoji-обёртка и i.emoji не нужны — оставляем
  // сам символ. ВАЖНО: до замен <i>/<b>, иначе </i> внутри эмодзи
  // попадёт под замену и разметка поедет.
  h = h
    .replace(/<tg-emoji[^>]*>([\s\S]*?)<\/tg-emoji>/g, function (_, inner) {
      return inner.replace(/<[^>]+>/g, '');
    })
    .replace(/<i class="emoji"[^>]*>([\s\S]*?)<\/i>/g, function (_, inner) {
      return inner.replace(/<[^>]+>/g, '');
    });
  h = h
    .replace(/<b(\s|>)/g, '<strong$1').replace(/<\/b>/g, '</strong>')
    .replace(/<i(\s|>)/g, '<em$1').replace(/<\/i>/g, '</em>')
    .replace(/<del>/g, '<s>').replace(/<\/del>/g, '</s>')
    // внешние ссылки — с target, внутренние t.me — как есть
    .replace(/<a href="/g, '<a target="_blank" rel="noopener" href="')
    .replace(/<a target="_blank" rel="noopener" href="(https?:\/\/t\.me\/[^"]*)"/g, '<a href="$1"');
  // Абзацы разделяются парой <br>; одиночный <br> остаётся внутри абзаца
  return h
    .split(/<br\s*\/?>(?:\s|<br\s*\/?>)+/i)
    .map(function (p) { return p.trim(); })
    .filter(Boolean)
    .map(function (p) { return '<p>' + p + '</p>'; })
    .join('');
}

function stripTags(h) {
  return h.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

/** Фото поста: URL из background-image виджетов .tgme_widget_message_photo. */
function extractPhotoUrls(widget) {
  const urls = [];
  const re = /background-image:url\('([^']+)'\)/g;
  let m;
  while ((m = re.exec(widget))) urls.push(m[1]);
  return urls;
}

async function download(url, dest) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) return false;
    writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
    return true;
  } catch {
    return false;
  }
}

async function fetchPage(before) {
  const url = 'https://t.me/s/' + CHANNEL + (before ? '?before=' + before : '');
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error('t.me ответил ' + res.status);
  return res.text();
}

async function main() {
  const posts = loadPosts();
  const byId = new Map(posts.map(function (p) { return [p.id, p]; }));

  let before = 0;
  let scanned = 0;
  let fetchedImages = 0;

  for (;;) {
    const html = await fetchPage(before);
    const widgets = extractWidgets(html);
    if (!widgets.length) break;

    let minId = Infinity;
    for (const w of widgets) {
      const id = Number(attr(w, 'data-post').split('/')[1]);
      if (!id) continue;
      minId = Math.min(minId, id);
      if (byId.has(id) || scanned >= MAX_POSTS) continue;

      const timeMatch = w.match(/<time datetime="([^"]+)"/);
      const unix = timeMatch ? Math.floor(new Date(timeMatch[1]).getTime() / 1000) : 0;
      const rawText = blockInner(w, 'tgme_widget_message_text js-message_text');
      const textHtml = widgetTextToHtml(rawText);
      const plain = stripTags(rawText);
      if (!plain && !extractPhotoUrls(w).length) continue; // служебные посты

      const slug = 'tg-' + id;
      const entry = {
        slug: slug,
        id: id,
        channel: true,
        date: isoDate(unix),
        dateLabel: ruDateLabel(unix),
        title: deriveTitle(plain) || 'Запись из Telegram',
        excerpt: deriveExcerpt(plain),
        html: textHtml
      };
      // Не перезаписываем существующую запись «сервисной» копией
      // (один id может встретиться и в баннере закрепа, и в ленте)
      if (byId.has(id)) { scanned++; continue; }

      const photoUrls = extractPhotoUrls(w).slice(0, 10);
      if (photoUrls.length) {
        const dir = join(IMAGES_DIR, slug);
        mkdirSync(dir, { recursive: true });
        const photos = [];
        for (let i = 0; i < photoUrls.length; i++) {
          const name = (i + 1) + '.jpg';
          const ok = await download(photoUrls[i], join(dir, name));
          if (ok) {
            photos.push({ full: 'images/news/' + slug + '/' + name, thumb: 'images/news/' + slug + '/' + name });
            fetchedImages++;
          }
        }
        if (photos.length) entry.photos = photos;
      }

      byId.set(id, entry);
      scanned++;
    }

    if (minId === Infinity || minId <= 1 || scanned >= MAX_POSTS) break;
    if (minId >= (before || Infinity)) break; // следующая страница не дала новых id
    before = minId;
  }

  const total = savePosts(Array.from(byId.values()));
  console.log('Сидировано записей: ' + scanned + ', скачано фото: ' + fetchedImages + ', всего в данных: ' + total);
}

main().catch(function (err) {
  console.error('Сидирование не удалось: ' + err.message);
  process.exitCode = 1;
});
