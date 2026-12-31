# Creative Universe — контекст проекта

Один файл вместо четырёх: структура, контракт `shared/`, формат данных, правила стиля.
Читать перед любой работой над приложением портала.

---

## 1. Что это

Личный портал на `oschubertt.com`: GitHub Pages, **один репозиторий `creative-universe`**,
папка на приложение. Корень — личная страница (всегда английский). `/apps/` — лаунчер
(тёмный, минималистичный, только типографика). Сабдоменов нет.

```
creative-universe/
├── index.html              личная страница
├── css/ js/ assets/        её стили, скрипты, фото
├── apps/                   лаунчер: index.html + launcher.css + launcher.js
├── apps.json               единственный список приложений
├── manifest.webmanifest    PWA портала (start_url /apps/, scope /)
├── sw.js                   офлайн-оболочка
├── icons/                  192, 512, maskable, apple-touch, favicon
├── shared/                 auth.js drive.js store.js i18n.js ui.js shell.js theme.css fonts/
├── tools/                  make-icons.py
├── docs/                   STYLEGUIDE.md, DECISIONS.md, PROJECT-INSTRUCTIONS.md, KONTEXT.md
├── wardrobe-app/           проект: витрина + app/ (приложение на shared/)
├── recipes-app/            то же: витрина + app/
├── cycle-app/              то же: витрина + app/
└── .nojekyll
```

Стек: чистый HTML/CSS/JS, ES-модули, без фреймворков и сборщиков.

---

## 2. Контракт shared/

Правила целиком — `docs/CONTRACT.md`: что приложение обязано делать и чего не имеет
права. Проверяются скриптами, а не памятью:

```bash
node tools/audit.mjs            # контракт: файлы, языки, shared, темы, ссылки
node --import ./tools/register-loader.mjs tools/smoke.mjs   # старт в заглушке браузера
node tools/sync-test.mjs        # два устройства: слияние, надгробия, чужой аккаунт
node --import ./tools/register-loader.mjs tools/cycle-test.mjs         # математика цикла
node --import ./tools/register-loader.mjs tools/cycle-render-test.mjs  # метки дня = образцы легенды
```

Метки состояний в календаре и образцы в легенде берут одни и те же классы `.mk-*`
(сплошное пятно, пунктир, кольцо, мягкая заливка, серая заливка с чертой) — поэтому
легенда не может «разойтись» с календарём, а тест это сторожит.

Аудит возвращает код 1 при нарушении — это то, что стоит гонять перед каждой заливкой.

### Структура проекта (обязательная)

Каждый проект — два уровня: **витрина** и само **приложение**.

```
<name>-app/
├── index.html               витрина: описание, гифки, кнопка «открыть»
├── js/project-data.js       только тексты витрины + список гифок
├── img/                     скриншоты и гифки
├── icons/                   icon-192, icon-512, apple-touch-icon
├── manifest.webmanifest     start_url: "./app/", scope: "./"
└── app/
    ├── index.html
    ├── css/styles.css       после /shared/theme.css, только токены и один --p-accent
    ├── js/app.js            логика, константа APP
    ├── js/db.js             только если нужна миграция со старого хранилища
    ├── js/i18n.js           словарь приложения на /shared/i18n.js
    ├── js/data.js           загрузчик контента (если контент в JSON)
    ├── data/                контент: menu.json + season-<s>.json
    └── photos/<season>/     картинки контента
```

Разметка и поведение витрины общие: `/shared/project.css` + `/shared/project.js`,
своё — только `js/project-data.js` (тексты) и `img/` (гифки). Так все страницы
описания выглядят одинаково и не расходятся. Пока гифок нет, галерея рисует
плитки-заглушки и ни одного файла не запрашивает.

Контент большого приложения (рецепты) лежит не в скрипте, а в JSON по частям:
`data/season-<s>.json` по ~260 КБ вместо одного файла на 1,4 МБ. Сначала грузится
текущий сезон — день рисуется сразу, остальные три догружаются в фоне.

- карточка на лендинге ведёт на `<name>-app/` (витрина, поле `project` в apps.json);
- плитка в лаунчере и кнопка на витрине ведут на `<name>-app/app/` (поле `path`);
- витрина — страница: без аккаунта, без хранилища, палитра из `/shared/brand.css`.

Имена: файлы kebab-case, JS camelCase, константы UPPER_SNAKE, `id` в HTML camelCase,
CSS-классы kebab-case, токены `--p-*`. Полностью — `docs/STYLEGUIDE.md`.

Новое приложение не пишется с нуля: `tools/template/` — рабочий каркас (витрина,
приложение, словари с ключами общего слоя, стили, манифест). Скопировать, заменить
`APP`, добавить запись в `apps.json`, прогнать аудит.

### Переводы: как вызывать `t()`

`/shared/i18n.js` сам разворачивает функции из словаря — вторым аргументом идёт
объект переменных, а не позиционные значения:

```js
// словарь
syncDone: ({ pulled, pushed }) => `Synced: ${pulled} in, ${pushed} out`,
shopCount: '{n} recipes',
// вызов
t('syncDone', { pulled: 3, pushed: 1 });   // "Synced: 3 in, 1 out"
t('shopCount', { n: 4 });                  // "4 recipes"
```

Обычные строки с `{n}` тоже работают. `t('нет-такого-ключа')` возвращает сам ключ.

### Данные приложения в IndexedDB

Одна запись — одно решение пользователя, а не «весь список целиком»: иначе
телефон и ноутбук будут перезаписывать друг друга. Пример рецептов:

```js
{ id: 'fav-<rid>',  type: 'fav',  rid }              // избранное
{ id: 'shop-<rid>', type: 'shop', rid }              // рецепт в корзине
{ id: 'done-<hash>', type: 'done', key }             // продукт куплен (hash — ASCII-id для файла в Drive)
{ id: 'pref-portions', type: 'pref', key: 'portions', value: 4 }
```

Выключение — не удаление строки, а `store.del(id)`: получается надгробие, и оно
уезжает на другие устройства. `updatedAt` и `createdAt` проставляет `store.put`.

```js
// app/js/app.js
import { createAuth } from '/shared/auth.js';
import { createStore } from '/shared/store.js';
import { createDrive } from '/shared/drive.js';
import { createI18n } from '/shared/i18n.js';
// /shared/ui.js — общий toast/confirmDialog. Гардероб показывает свой toast
// и нативный confirm; новые приложения берут ui.js.
import { toast, confirmDialog } from '/shared/ui.js';

export const APP = { id: 'plants-app', title: 'Растения', accent: '#4f9a6a' };
const i18n  = createI18n({ dict, fallback: 'en' });
const store = await createStore({ appId: APP.id }).init();
const auth  = createAuth({ onChange: renderAccount });
const drive = createDrive({ appId: APP.id, getToken: auth.getToken, store, t: i18n.t });
```

| Модуль | Ключевое |
| --- | --- |
| `auth.js` | `signIn()`, `getToken()`, `account()`, `signOut()`. Один client ID, scope `drive.file`, токен только в памяти, каждый заход начинается без входа |
| `store.js` | `all/live/get/put/del/merge/exportJSON/importJSON`, `accountId` |
| `drive.js` | `sync()`, `push(item)`, `remove(id)`, `readJSON/writeJSON`, `AccountMismatchError` |
| `i18n.js` | `t(key, vars)`, `setLang`, `applyStaticTexts`, `pick({en,de,ru})` |
| `ui.js` | `toast(msg, {type})`, `confirmDialog({...})` → `Promise<boolean>` — единственные сообщения на портале |
| `shell.js` | `PortalShell.mount({ appId, title, accent, labels })` — общая шапка, `data-theme` |
| `theme.css` | токены `--p-*`; приложение переопределяет только `--p-accent` |

---

## 3. Формат данных и Drive

```
Creative Universe/                 ← одна видимая папка на весь портал
└── <APP.id>/
    ├── index.json                 { schemaVersion, updatedAt, accountSub,
    │                                items: { id: updatedAt },
    │                                deleted: { id: updatedAt } }
    ├── item-<id>.json             одна запись = один файл, всегда с updatedAt
    ├── img-<id>-<ts>.webp         картинки записи
    └── outfits.json и прочие      доп. файлы через readJSON/writeJSON
```

Правила:

1. Локально — источник правды. Сначала `store.put`, потом `drive.push`.
2. `updatedAt` обязателен; слияние LWW по нему, отдельно для каждой записи.
3. Удаление — надгробие `{ id, deleted: true, updatedAt }` **внутри `index.json`**,
   в карте `deleted`. Отдельных файлов-надгробий нет: папка в Drive остаётся чистой.
   Файл записи и её картинки при удалении стираются из Drive сразу.
4. Другой Google-аккаунт на устройстве → не мержить молча, спросить.
5. `index.json` читается один раз за синк и кэш живёт ровно один синк:
   иначе вкладка, открытая с утра, до вечера видит вчерашний Drive.
6. Картинка перезаливается, если файла нет в текущей папке (`fileMap.has(imgName)`).
7. Отправляется всё локальное, что новее индекса, включая надгробия (см. раздел 5).

6. Картинка перезаливается, если файла нет в текущей папке (`fileMap.has(imgName)`).

---

## 4. Запись в apps.json

```json
{
  "id": "plants-app",
  "path": "/plants-app/app/",
  "project": "/plants-app/",
  "status": "live",
  "icon": "flower",
  "accent": "#4f9a6a",
  "kind":  { "en": "App", "de": "App", "ru": "Приложение" },
  "title": { "en": "Plants", "de": "Pflanzen", "ru": "Растения" },
  "desc":  { "en": "Watering, light and growth", "de": "Gießen, Licht und Wachstum", "ru": "Полив, свет и рост" },
  "cta":   { "en": "Open", "de": "Öffnen", "ru": "Открыть" }
}
```

`status: "soon"` — приглушённая некликабельная карточка и в лаунчере, и на лендинге.
`external: true` — внешняя ссылка (YouTube), `path` = полный URL.
`project` — адрес витрины; если не указан, лендинг ведёт прямо на `path`.

---

## 5. Сообщения

```js
// /shared/ui.js — общий toast/confirmDialog. Гардероб показывает свой toast
// и нативный confirm; новые приложения берут ui.js.
import { toast, confirmDialog } from '/shared/ui.js';
toast('Образ сохранён');
toast('Drive 429: слишком много запросов', { type: 'error' });
if (await confirmDialog({ message: 'Удалить образ?', confirmText: 'Удалить', danger: true })) { … }
```

Успех — до 4 слов в прошедшем времени. Ошибка — что случилось + код. `alert()` и
`window.confirm()` запрещены. Тексты только через `t()`.

## 6. Лимиты GitHub Pages

| Параметр | Значение | Характер |
| --- | --- | --- |
| Сайт | 1 ГБ | жёсткий |
| Файл | 100 МБ | жёсткий |
| Трафик | 100 ГБ/мес ≈ 200 000 просмотров | мягкий |
| Сборки | 10/час | мягкий |
| Деплой | 10 минут таймаут | жёсткий |

640 фото по 80 КБ ≈ 50 МБ — место не является ограничением.

---

## 7. Границы

**Можно:** подпапки, ES-модули, статика, `shared/*`, `apps.json`, надгробия, локальный кэш.

**Нельзя:** сабдомены, фреймворки, сборщики, серверный код, новые OAuth-клиенты,
`client_secret` в коде, пользовательские данные в репозитории, свой код авторизации или Drive,
своя копия шрифта, свой toast, своя обёртка над IndexedDB.

---

## 8. Контракт синка со `shared/`

**Новым приложениям свой `drive.js` не нужен.** Они берут `store` из `shared/store.js`
(там уже есть `all / put / merge / purgeTombstones`) и вызывают
`drive.push / drive.remove / drive.sync` напрямую — никакого своего `drive.js` в папке.

Адаптер есть только у гардероба: он исторически держит данные в своей IndexedDB.
Живой пример — `wardrobe-app/app/js/drive.js`, единственный источник правды.
Форма `store`, которую ждёт `/shared/drive.js`:
`all / put / merge / accountId / setAccountId / lastSync / markSynced`.
Ниже правила, которые нельзя нарушить ни в адаптере, ни в `shared/store.js`.

### Адаптер

1. `all()` возвращает **и надгробия тоже**. Если их отфильтровать
   (`.filter(x => !x.deleted)`), движок не узнает об удалении и не отправит его
   в Drive — так удалённая на ноутбуке вещь навсегда оставалась в папке.
2. `merge(remote)` — LWW по `updatedAt`. Пришедшее надгробие **сохраняется
   локально**, а не удаляет строку: иначе устройство «забудет» удаление и
   воскресит запись при следующем синке.
3. `merge` по-прежнему возвращает `{ pulled, toPush }` — для совместимости.
   Что отправлять, решает движок (п. 8).
4. Смена Google-аккаунта на устройстве — спросить, не мержить молча
   (`accountSub` в индексе против сохранённого на устройстве).
5. Никакого текста в коде: сообщения и `confirm` — через `t()` приложения.

### Один синк `/shared/drive.js`

6. Сбрасывает кэш `index.json` и перечитывает его.
7. Скачивает записи, у которых индекс новее локальной копии, и надгробия из
   `index.deleted`.
8. Отправляет всё локальное, что новее индекса, **включая надгробия** —
   удаление доезжает до Drive даже если локальная копия уже удалена.
9. Финальный `index.json` собирает из актуального состояния, а не из снимка на
   старте синка, и вычищает из `items` всё, что помечено удалённым.

### Что пригодится в других приложениях

- **Версии связанных сущностей.** Образы лежат в localStorage, но со своей
  картой версий и надгробий: приложение отдаёт весь список, адаптер сам
  вычисляет, что изменилось. Так связанную сущность можно синкать, не
  переписывая её хранилище.
- **Проверка аккаунта перед синком** (`guardAccount`) — один раз на вход.
- **Срок хранения надгробий (90 дней)** — и локально, и в `index.json`: иначе папка
  приложения в Drive растёт годами от записей, которых давно нет.


---

## 9. Открытые вопросы

- Механизма миграций нет, только маркер `schemaVersion` — появится, когда формат реально изменится.
- Витрины приложений пока без скриншотов: `/shared/project.js` рисует плитки-заглушки,
  пока в `<app>/js/project-data.js` пустой список `MEDIA`.
