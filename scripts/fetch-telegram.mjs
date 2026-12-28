/**
 * fetch-telegram.mjs — синхронизация постов Telegram-канала в данные сайта.
 *
 * Бот (TELEGRAM_BOT_TOKEN, секрет GitHub) добавлен администратором в канал
 * CHANNEL_USERNAME и получает посты через getUpdates (channel_post и
 * edited_channel_post). Скрипт:
 *   1. дочитывает обновления, offset хранится в .tg-sync.json (в git);
 *   2. новые/исправленные посты превращает в записи ленты новостей —
 *      текст с форматированием (entities → HTML, см. tg-html.mjs),
 *      фотографии кладётся в public/images/news/<slug>/;
 *   3. перезаписывает src/data/news-channel.js (файл сгенерированный,
 *      руками не править);
 *   4. пушит изменения делает workflow .github/workflows/telegram.yml.
 *
 * Локальный прогон без бота: TG_FIXTURE=<файл с ответом getUpdates>.
 *
 * Альбомы (media_group_id): отдельные channel_post по фото альбома
 * склеиваются в одну запись — текст берётся из поста с подписью.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { messageHtml, deriveTitle, deriveExcerpt, ruDateLabel, isoDate } from './tg-html.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(root, '..');
const STATE_PATH = join(projectRoot, '.tg-sync.json');
const DATA_PATH = join(projectRoot, 'src', 'data', 'news-channel.js');
const IMAGES_DIR = join(projectRoot, 'public', 'images', 'news');

const TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const FIXTURE = process.env.TG_FIXTURE || '';
// Новостной канал «Павел Пронин. Новости для сайта».
// Решение заказчика: посты публикуются на сайте БЕЗ ссылок на канал.
const CHANNEL = process.env.TG_CHANNEL || 'pavelproninnews';
const TG_ORIGIN = process.env.TG_API_ORIGIN || 'https://api.telegram.org';

const FILE = { LATEST: 'latest', THUMB: 'thumb' };

function loadState() {
  try {
    return JSON.parse(readFileSync(STATE_PATH, 'utf8'));
  } catch {
    return { offset: 0 };
  }
}

function loadPosts() {
  // Данные читаем из уже сгенерированного файла — источник истины один.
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

async function tgApi(method, params) {
  const url = TG_ORIGIN + '/bot' + TOKEN + '/' + method + (params ? '?' + new URLSearchParams(params) : '');
  const res = await fetch(url);
  const data = await res.json();
  if (!data.ok) throw new Error(method + ': ' + JSON.stringify(data).slice(0, 300));
  return data.result;
}

async function fetchUpdates(offset) {
  if (FIXTURE) {
    const mock = JSON.parse(readFileSync(FIXTURE, 'utf8'));
    return typeof mock === 'object' && !Array.isArray(mock) && mock.ok === false
      ? Promise.reject(new Error('fixture: ' + JSON.stringify(mock)))
      : Promise.resolve(Array.isArray(mock) ? mock : mock.result || []);
  }
  if (!TOKEN) throw new Error('Нет TELEGRAM_BOT_TOKEN и TG_FIXTURE');
  return tgApi('getUpdates', {
    offset: String(offset),
    timeout: '25',
    allowed_updates: JSON.stringify(['channel_post', 'edited_channel_post'])
  });
}

/** Скачать файл Telegram на диск, вернуть сайт-относительный путь. */
async function downloadPhoto(fileId, destPath) {
  if (FIXTURE) return null; // в мок-режиме файлов нет
  const f = await tgApi('getFile', { file_id: fileId });
  if (!f.file_path) return null;
  const res = await fetch(TG_ORIGIN + '/file/bot' + TOKEN + '/' + f.file_path);
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(destPath, buf);
  return destPath;
}

/** Из массива photo выбрать самый большой файл и файл-превью (~320–600px). */
function pickSizes(photo) {
  const sorted = (photo || []).slice().sort(function (a, b) { return a.file_size - b.file_size; });
  const largest = sorted[sorted.length - 1];
  const thumb = sorted.find(function (p) { return p.width >= 320 && p.width <= 640; }) || sorted[0];
  return { largest: largest, thumb: thumb };
}

function isOurChannel(msg) {
  return msg && msg.chat && (msg.chat.username || '').toLowerCase() === CHANNEL.toLowerCase();
}

/** Одно сообщение → черновик записи (без скачивания файлов). */
function draftFromMessage(msg) {
  const text = msg.text || msg.caption || '';
  const entities = msg.entities || msg.caption_entities || [];
  if (!text.trim() && !msg.photo) return null;
  return {
    id: msg.message_id,
    slug: 'tg-' + msg.message_id,
    channel: true,
    date: isoDate(msg.date),
    dateLabel: ruDateLabel(msg.date),
    title: deriveTitle(text) || 'Запись из Telegram',
    excerpt: deriveExcerpt(text, entities),
    html: messageHtml(text, entities),
    photo: msg.photo || null,
    _msg: msg
  };
}

async function materialize(draft, existingPhotos) {
  const entry = {
    slug: draft.slug,
    id: draft.id,
    channel: true,
    date: draft.date,
    dateLabel: draft.dateLabel,
    title: draft.title,
    excerpt: draft.excerpt,
    html: draft.html
  };
  if (draft.photo && !FIXTURE) {
    const sizes = pickSizes(draft.photo);
    const dir = join(IMAGES_DIR, draft.slug);
    mkdirSync(dir, { recursive: true });
    const fullName = '1.jpg';
    const thumbName = '1-sm.jpg';
    const full = await downloadPhoto(sizes.largest.file_id, join(dir, fullName));
    let thumbPath = null;
    if (sizes.thumb.file_id !== sizes.largest.file_id) {
      thumbPath = await downloadPhoto(sizes.thumb.file_id, join(dir, thumbName));
    }
    if (full) {
      entry.photos = [
        { full: 'images/news/' + draft.slug + '/' + fullName, thumb: 'images/news/' + draft.slug + '/' + (thumbPath ? thumbName : fullName) }
      ];
    }
  } else if (existingPhotos && existingPhotos.length) {
    entry.photos = existingPhotos;
  }
  return entry;
}

async function main() {
  const state = loadState();
  const updates = (await fetchUpdates(state.offset)).filter(function (u) {
    // getUpdates с offset отдаёт только новые — но лишний фильтр
    // защищает от повторной обработки, если API вернул старое.
    return u.update_id >= state.offset;
  });
  const channelUpdates = updates.filter(function (u) {
    const msg = u.channel_post || u.edited_channel_post;
    return msg && isOurChannel(msg);
  });

  let offset = state.offset;
  for (const u of updates) offset = Math.max(offset, u.update_id + 1);

  if (!channelUpdates.length) {
    writeFileSync(STATE_PATH, JSON.stringify({ offset: offset }, null, 2) + '\n', 'utf8');
    console.log('Новых постов нет (offset=' + offset + ')');
    return;
  }

  // Альбомы: склеиваем сообщения с одним media_group_id в одну запись.
  // Текст берём из поста с подписью; фото — из всех постов по порядку.
  const posts = loadPosts();
  const byId = new Map(posts.map(function (p) { return [p.id, p]; }));
  const albums = new Map();
  const singles = [];

  for (const u of channelUpdates) {
    const msg = u.channel_post || u.edited_channel_post;
    const draft = draftFromMessage(msg);
    if (!draft) continue;
    if (msg.media_group_id) {
      if (!albums.has(msg.media_group_id)) albums.set(msg.media_group_id, []);
      albums.get(msg.media_group_id).push({ draft: draft, edited: !!u.edited_channel_post });
    } else {
      singles.push({ draft: draft, edited: !!u.edited_channel_post });
    }
  }

  let added = 0;
  let updated = 0;

  async function upsert(draft, extraPhotos) {
    const existing = byId.get(draft.id);
    const entry = await materialize(draft, existing && existing.photos);
    if (extraPhotos && extraPhotos.length) entry.photos = extraPhotos;
    if (existing) {
      byId.set(draft.id, entry);
      updated++;
    } else {
      byId.set(draft.id, entry);
      added++;
    }
  }

  for (const item of singles) await upsert(item.draft);

  for (const items of albums.values()) {
    // Опорный пост — с текстом; иначе первый. Фото собираем со всех.
    const withText = items.find(function (i) { return i.draft.html; }) || items[0];
    const draft = withText.draft;
    const existing = byId.get(draft.id);
    let photos = (existing && existing.photos) || [];
    if (!FIXTURE && draft.photo) {
      const dir = join(IMAGES_DIR, draft.slug);
      mkdirSync(dir, { recursive: true });
      const collected = [];
      for (const item of items) {
        if (!item.draft.photo) continue;
        const sizes = pickSizes(item.draft.photo);
        const idx = collected.length + 1;
        const full = await downloadPhoto(sizes.largest.file_id, join(dir, idx + '.jpg'));
        let thumb = null;
        if (sizes.thumb.file_id !== sizes.largest.file_id) {
          thumb = await downloadPhoto(sizes.thumb.file_id, join(dir, idx + '-sm.jpg'));
        }
        if (full) {
          collected.push({
            full: 'images/news/' + draft.slug + '/' + idx + '.jpg',
            thumb: 'images/news/' + draft.slug + '/' + (thumb ? idx + '-sm.jpg' : idx + '.jpg')
          });
        }
      }
      if (collected.length) photos = collected;
    }
    await upsert(draft, photos.length ? photos : undefined);
  }

  const total = savePosts(Array.from(byId.values()));
  writeFileSync(STATE_PATH, JSON.stringify({ offset: offset }, null, 2) + '\n', 'utf8');
  console.log('Постов в данных: ' + total + ' (новых: ' + added + ', обновлено: ' + updated + ', offset=' + offset + ')');
}

main().catch(function (err) {
  console.error('Синхронизация не удалась: ' + err.message);
  process.exitCode = 1;
});
