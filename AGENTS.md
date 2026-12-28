# Инструкции для работающего агента (opencode)

Этот файл читается при каждом запуске сессии в этой папке. Соблюдай его всегда.

## Ключевые правила

0. **Прочитай `ПРОДОЛЖИТЬ.md`** — там статус работ, следующий шаг, что осталось
   сделать и список подводных камней. Он важнее любого другого файла в репозитории.
   Затем сверься с `ЧЕК-ЛИСТ.md`, раздел «ПРАВКИ ПО ТЗ».

1. **Обязательно комиться.** После каждого осмысленного изменения делай git-коммит
   и пуши в `main`. Коммит — неотъемлемая часть завершения задачи, а не приятный бонус.
   Стиль сообщений: короткое описательное предложение (без точки в конце), по-русски,
   в том же стиле, что и в истории репозитория.

2. **Всегда проверяй мобильную версию.** Сайт mobile-first. Любое новое изменение
   должно выглядеть корректно и на мобильном, и на десктопе. После вёрстки/правки
   проверяй адаптив (узкие экраны ≤ ~390px и десктоп). Не ломай мобильное меню,
   сетку карточек и типографику на маленьких экранах.
   Основной инструмент — `scripts/check-pages.mjs`: он поднимает сервер над `dist`
   и обходит **все** страницы на 320 / 390 / 768 / 1024 / 1440, меряет
   переполнение, шапку, бургер, ошибки консоли и картинки, собирает ссылки
   (в том числе те, что строит JS), ищет кириллицу на EN-страницах, дубли
   `title`/`description`, сверяет `sitemap.xml` с `dist`, меряет скорость.
   Для быстрой проверки главной есть и старый скрипт
   `npm install --no-save puppeteer-core`, затем `node scripts/check-responsive.mjs`
   (он меряет высоту шапки, переполнения и размеры кнопок на 9 ширинах и сам
   находит установленный Chrome). Без такой проверки вёрстку приходится проверять
   вслепую: обычные скриншоты Chrome на Windows зажимают окно до 504px и
   показывают неверную картину.

3. **Не выдумывай факты о заказчике.** Тексты, биографию, роли, даты и цитаты
   берём из того, что дал заказчик (`Тексты_сайта_RU.txt`, `правки/`, ТЗ).
   Пример в ТЗ — иллюстрация, а не данные. Нет текста — оставляем поле пустым
   и говорим, что ждём заказчика: пустое поле не видно на сайте и ничего
   не ломает.

## Контекст проекта

- Сайт-витрина театрального режиссёра и педагога Павла Пронина.
- Стек: Vite (multi-page), чистые HTML/CSS/JS, без фреймворков UI.
- Сборка: `npm run build` (Vite) + генераторы страниц спектаклей/педпроектов + sitemap/robots.
- Статические подстраницы генерируются скриптами в `scripts/` на stage postbuild.

## Публикация

- Опубликованный сайт-источник: https://sashka350.github.io/pavel-pronin-site1/ — эту копию не изменяем.
- Целевой репозиторий: https://github.com/Sashka350/pavel-pronin-site2 (public).
- GitHub Pages — отдельное превью рабочей версии: https://sashka350.github.io/pavel-pronin-site2/.
- `pavelpronin.art` остаётся на основном хостинге; DNS и файлы хостинга не менять при публикации превью.
- Автодеплой превью: push в `main` → GitHub Actions собирает и публикует на Pages.
- В workflow для Pages используйте `BASE_PATH=/pavel-pronin-site2/` и `SITE_URL=https://sashka350.github.io/pavel-pronin-site2`.
- Для отдельной сборки на основной хостинг используйте `BASE_PATH=/` и `SITE_URL=https://pavelpronin.art`; саму публикацию на хостинг выполняют отдельно.
  В коде используй `import.meta.env.BASE_URL` (JS) и `withBase()` (генераторы).
  НЕ вписывай вручную жёсткие пути `/pavel-pronin-site2/` в новые места —
  используй переменные базы. В статических HTML внутренние ссылки уже
  префиксованы base-путем.
- Адрес сайта для canonical/og/sitemap задаётся через `SITE_URL` в workflow;
  генераторы читают его в `scripts/page-template.js`.

## Важные пути к файлам

- `vite.config.js` — base, входы (multi-page).
- `scripts/page-template.js` — общий шаблон (head/header/footer), BASE, SITE, withBase().
- `scripts/page-template-en.js` — то же для EN-страниц.
- `scripts/generate-performances.mjs`, `scripts/generate-pedagogy.mjs`,
  `scripts/generate-news.mjs` — генераторы страниц (запускаются в `postbuild`).
- `scripts/import-inscenization.mjs`, `scripts/import-performances.mjs` — разбор
  файлов режиссёра (`.docx` из `Материалы для сайта.zip`) в тексты данных.
  Запускаются вручную, только когда заказчик прислал новые файлы; перезаписывают
  свои файлы в `src/data/` целиком.
- `scripts/import-photos.py` — перенос фотографий и афиш из того же архива в
  `public/images/performances/`. **На Python** (Pillow): пережать JPEG без
  потери качества на чистом Node нельзя, а ставить `sharp` ради одноразовой
  операции не стали. Исходники на Диске — мастер-файлы (TIFF до ~370 МБ,
  JPEG до ~18 МБ), в таком виде на сайт не идут: только через пережатие
  скриптом (афиша 1200px WebP q74, галерея 1600px q82 + превью 600px).
  Запуск: `python scripts/import-photos.py` из корня.
  Отчёт о выбранных и пропущенных файлах — `фото-отчёт.txt` в корне.
- `scripts/optimize-posters.py` — пережимает уже перенесённые афиши
  (`public/images/performances/*/poster.webp`) до параметров афиши в
  `import-photos.py` (1200px, WebP q74). Запуск: `python scripts/optimize-posters.py`.
- `scripts/check-pages.mjs` — постоянная проверка всех страниц (шаг 11):
  сервер над `dist` + обход через puppeteer-core. Запуск из корня:
  `npm install --no-save puppeteer-core`, `npm run build`, затем
  `node scripts/check-pages.mjs`. Ключи: `--checks=`, `--widths=`, `--paths=`,
  `--filter=`, `--limit=`, `--browser=chrome|edge|yandex|firefox`,
  `--live` (проверять опубликованный сайт), `--shots`, `--port=`.
  Возвращает ненулевой код, если нашлись проблемы.
  Страницы постов Telegram-канала помечены `<html data-channel-post>`,
  карточки в лентах — `data-tg-ru`: кириллица там сознательная, проверка
  `cyrillic` их пропускает.
- `scripts/tg-html.mjs` — текст Telegram (text + entities) → HTML: абзацы,
  жирный/курсив/ссылки/цитаты; заголовок и лид записи из первых строк поста.
- `scripts/fetch-telegram.mjs` — синхронизация канала `pavelproninnews`
  (TELEGRAM_BOT_TOKEN, TG_CHANNEL задан в workflow): getUpdates →
  `src/data/news-channel.js` + фото в `public/images/news/`.
  Запускает workflow `.github/workflows/telegram.yml` (cron 7/22/37/52).
  Локальный прогон на фикстуре: `TG_FIXTURE=<json> node scripts/fetch-telegram.mjs`.
  Посты на сайте публикуются БЕЗ ссылок на канал (решение заказчика).
- `scripts/seed-telegram.mjs` — разовый перенос старых постов из веб-версии
  канала (t.me/s), потому что бот видит только посты после добавления в канал.
  Служебные виджеты t.me (service_message) пропускаются. Уже выполнен.
- `src/data/news-channel.js` — данные постов канала. ФАЙЛ СГЕНЕРИРОВАН,
  руками не править — правки затрутся синхронизацией.
- `scripts/check-responsive.mjs` — старая проверка только главной страницы на
  опубликованном сайте (шапка, кнопки, мобильное меню). Для внутренних страниц
  не годится — используй `check-pages.mjs`.
- `src/data/` — данные контента (performances, performances-archive,
  performances-gallery, pedagogy, news, inscenizations и их `-en`-версии). В шапке
  каждого файла — комментарий, что означает поле. `performances-archive-en.js` —
  перевод текстов режиссёра по `slug`, зеркалит `performances-archive.js` (те же
  ключи и порядки). `performances-gallery.js` — фотографии и афиши: `poster` +
  `photos[] { full, thumb, kind, caption }`.
- `public/images/performances/<slug>/` — фотографии спектаклей (в git): афиша
  `poster.webp`, снимки `gallery/NN.webp` и превью `gallery/NN-sm.webp`.
  **В реестре `performances-data.js` поле `image` бывает двух видов:** внешняя
  ссылка squarespace или локальный путь без базы и без ведущего слэша. Поэтому
  в JS — `imgSrc()`, в генераторе — `withBase()`, для `og:image` — `siteImg()`.
- `src/css/` — стили (variables, base, layout, components, pages).
- `src/js/` — скрипты (catalog, pedagogy, news-feed, news, gallery, theme, nav,
  copy-email).
- `src/main.js` — входной JS.
- `ЧЕК-ЛИСТ.md` — статус проекта; обновляй при завершении работ.
- `ПРОДОЛЖИТЬ.md` — передача между сессиями: статус по шагам ТЗ, что осталось,
  подводные камни. Читай в начале сессии.

## Прочее

- Не добавляй комментарии в код без необходимости.
- Соблюдай существующий стиль кода и структуру импортов.
- После правок данных в `src/data/` — пересобирай (`npm run build`), чтобы
  обновились сгенерированные страницы.
