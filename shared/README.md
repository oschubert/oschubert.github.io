# /shared — общий код портала

Один origin, один OAuth-клиент, один формат данных. Приложение подключает эти файлы и
не пишет свою авторизацию, свой Drive и свой формат хранения.

```
shared/
├── auth.js      вход в Google, один client ID, silent re-auth, определение аккаунта
├── drive.js     синхронизация с папкой приложения в Google Drive пользователя
├── store.js     локальное хранилище (IndexedDB), слияние, экспорт
├── i18n.js      механизм переводов (словари — свои у каждого приложения)
├── ui.js        toast(), confirmDialog(), createSyncNotice() — единственные сообщения на портале
├── shell.js     общая шапка: плитка приложений, название, вход, тема (без ES-модулей)
├── theme.css    дизайн-токены и примитивы; приложение меняет только --p-accent
├── brand.css    редакционная палитра витрин и единственный подвал .site-foot
└── fonts/       Manrope (variable) + OFL — единственная копия на портале
```

## Минимальный скелет приложения

```html
<link rel="stylesheet" href="/shared/theme.css">
<link rel="stylesheet" href="css/styles.css">
<script src="https://accounts.google.com/gsi/client" async></script>
<script src="/shared/shell.js" defer></script>

<main>...</main>

<script type="module">
import { createAuth } from '/shared/auth.js';
import { createStore } from '/shared/store.js';
import { createDrive, AccountMismatchError } from '/shared/drive.js';
import { createI18n } from '/shared/i18n.js';

export const APP = { id: 'plants-app', title: 'Растения', accent: '#4f9a6a' };

const i18n = createI18n({ dict, fallback: 'en' });
const store = await createStore({ appId: APP.id }).init();
const auth = createAuth({ onChange: renderAccount });
const drive = createDrive({ appId: APP.id, getToken: auth.getToken, store, t: i18n.t });

document.addEventListener('portal:signin', () => auth.signIn().then(() => drive.sync()));
if (auth.account()) auth.trySilentSignIn().then(ok => ok && drive.sync());
</script>
```

## Ширина: одна на шапку, контент и подвал

`theme.css` держит два токена и один класс, других способов задать ширину нет:

```css
--p-content: 1120px;                                  /* текстовая колонка */
--p-pad-x: clamp(1.25rem, 4vw, 2.5rem);               /* поля до края экрана */
--p-max: calc(var(--p-content) + 2 * var(--p-pad-x)); /* полная ширина блока */

.p-wrap { max-width: var(--p-max); margin-inline: auto;
          padding-left: var(--p-pad-x); padding-right: var(--p-pad-x); }
```

- Внутри `.p-shell` шапка рисует `.p-shell__inner` с теми же `--p-max` и `--p-pad-x`,
  поэтому иконка «все приложения» стоит ровно над первой буквой контента.
- `.site-foot-in` в `brand.css` использует те же два токена — подвал совпадает с колонкой.
- Приложение своим контейнером (`.main`, `.wrap`) обязано повторять эту формулу
  (`max-width: var(--p-max)` + поля `--p-pad-x`) и не подставлять свои числа: иначе подвал,
  шапка и текст снова разъедутся. Горизонтальные поля задаём физическими свойствами
  (`padding-left` / `padding-right`), а не `padding-inline`: с `box-sizing: border-box`
  результат одинаковый везде, а часть движков логические поля в контейнере считает неверно.
- Горизонтальной прокрутки у страницы нет: на `html` стоит `overflow-x: clip`,
  широкие полосы (дни, сезоны) прокручиваются внутри себя.

## Контракт

### `auth.js`
| | |
| --- | --- |
| `createAuth({ onChange })` | фабрика |
| `signIn()` | попап по жесту пользователя → `{ token, account, accountChanged, previousAccount }` |
| `trySilentSignIn()` | при загрузке страницы, без попапа → `boolean` |
| `getToken()` | access token или `null` (живёт ~1 час, только в памяти) |
| `account()` | `{ sub, email, name }` последнего входа |
| `signOut()` / `invalidate()` | выход / сброс протухшего токена |

`sub` — это `permissionId` из Drive `about`, поэтому `openid`/`email` скоупы не нужны.
Скоуп ровно один: `https://www.googleapis.com/auth/drive.file`.

### `store.js`
| | |
| --- | --- |
| `createStore({ appId }).init()` | БД `portal-<appId>`, сторы `items` и `meta` |
| `all()` / `live()` / `get(id)` | чтение (включая надгробия / без них) |
| `put(item)` | записать ровно то, что дали; `updatedAt` ставится только если его нет (синк, импорт) |
| `save(item)` | **правка существующей записи из интерфейса**: `updatedAt` сдвигается монотонно вперёд |
| `del(id)` | мягкое удаление: `{ id, deleted: true, updatedAt }` |
| `merge(remoteItems)` | слияние LWW → `{ pulled, toPush }` |
| `exportJSON()` / `importJSON(obj)` | «скачать мои данные» и восстановление |
| `accountId()` / `setAccountId(sub)` | какому аккаунту принадлежат данные |

Надгробия живут 90 дней, потом чистятся автоматически.

### `ui.js`
| | |
| --- | --- |
| `toast(msg, { type })` | сообщение внизу экрана; `type: 'error'` для ошибок |
| `confirmDialog({ message, confirmText, cancelText, danger })` | модальное подтверждение, `Promise<boolean>` |
| `welcomeDialog({ title, text, note, confirmText, cancelText })` | окно «сохраните свои данные»: одно на весь портал, приложение даёт только слова, `Promise<boolean>` |
| `createSyncNotice({ label })` | плашка «Синхронизация…» в левом нижнем углу; кормится статусом Drive: `onChange: s => syncNotice.set(!!s?.busy)` |
| `downloadJSON(filename, data)` | отдать данные файлом (кнопка «скачать мои данные») |

### `shell.js`
| | |
| --- | --- |
| `PortalShell.mount({ appId, title, labels, langs, lang, showSignIn, showTheme })` | рисует шапку; `langs` включает переключатель языка (по умолчанию `en/de/ru`) |
| `setLabels({ signIn, signedIn, signOut, menu, theme, language })` | подписи на языке приложения |
| `setLang(code)` | подсветить текущий язык (после старта и после смены) |
| `setSignedIn(bool)` | состояние кнопки входа |
| `portal:signin` / `portal:signout` / `portal:lang` | события: шапка ничего не делает сама, приложение решает |

Шапка — только UI: токен, Drive и словари остаются у приложения. Языки живут в шапке,
чтобы EN/DE/RU не разъезжались по панелям двух приложений, а на кнопке входа стоит
та же иконка Google «G», что и в окне приглашения.

### `drive.js`
| | |
| --- | --- |
| `createDrive({ appId, getToken, store, t })` | фабрика |
| `sync()` | двусторонняя: индекс → изменённые записи → push → индекс |
| `push(item)` / `remove(id)` | точечная запись / надгробие + удаление картинок |
| `readJSON(name)` / `writeJSON(name, obj)` | произвольные файлы приложения (например `outfits.json`) |
| `AccountMismatchError` | папка в Drive принадлежит другому аккаунту — спросить пользователя |

### Структура в Google Drive

```
Creative Universe/                 ← одна видимая папка на весь портал
└── <appId>/
    ├── index.json                { schemaVersion, updatedAt, accountSub, items: { id: updatedAt } }
    ├── item-<id>.json            одна запись = один файл, всегда с updatedAt
    ├── img-<id>-<ts>.webp        картинки записи
    └── любые ваши .json
```

`index.json` существует ради экономии запросов: одна маленькая выборка говорит, какие
записи изменились, и синхронизация 300 записей стоит несколько запросов, а не 300.

Почему папка **видимая**, а не `appDataFolder`: человек должен видеть свои данные,
скачивать их и пережить удаление приложения.

## Правила, которые нельзя нарушать

1. **Локально — источник правды.** Сначала запись в `store`, потом `drive.push()`. Никогда наоборот.
2. **`updatedAt` обязателен.** Слияние идёт по нему, а не по «кто последний синхронизировался».
3. **Удаление — только надгробие**, иначе запись воскресает с другого устройства.
4. **Смена аккаунта не смешивает данные.** `store.accountId()` пишется при первом входе; если
   пришёл другой `sub` — не мержить, а спросить пользователя.
5. **Никаких секретов.** Client ID публичный и лежит в коде; client secret в браузере не существует.
6. **Скоуп один.** Если понадобится больше — это новая верификация Google, а не строчка в коде.

## Что осталось нерешённым на уровне портала

- Механизма миграций нет: `schemaVersion` только пишется, шагов обновления формата пока не требуется.
- Витрины приложений без скриншотов: галерея в `<app>/js/project-data.js` ждёт `MEDIA`.

Что уже закрыто и не должно копироваться заново:

- диалог смены аккаунта — `confirmDialog` из `ui.js` в обоих приложениях;
- «скачать мои данные» — `downloadJSON()` в `ui.js` плюс `store.exportJSON()`; сама кнопка
  в интерфейсе временно убрана, механизм готов;
- надгробия старше 90 дней убираются и локально, и из `index.json` (см. `tombstoneTtl` в `drive.js`);
- `wardrobe-app/js/db.js` и `drive.js` — не «временный адаптер», а тонкая обвязка: они вызывают
  `/shared/store.js` и `/shared/drive.js` и добавляют только миграцию старых данных и несколько
  удобных имён. Логика хранения и протокола Drive живёт в общем слое.
