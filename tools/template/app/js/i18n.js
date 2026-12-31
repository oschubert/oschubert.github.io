// Словари приложения. Механизм — /shared/i18n.js.
// Значения-функции получают ОДИН объект: t('syncDone', { pulled, pushed }).
import { createI18n } from '/shared/i18n.js';

const dict = {
  en: {
    listTitle: 'Items', empty: 'Nothing here yet.', add: 'Add', remove: 'Delete',
    fieldLabel: 'New item', allApps: 'All apps', themeTitle: 'Dark theme', langLabel: 'Language',
    driveIn: 'Sign in to Google', driveSync: 'Sync', driveOut: 'Sign out',
    syncing: 'Syncing…', added: 'Added', removed: 'Deleted', driveInDone: 'Signed in to Google',
    signedOut: 'Signed out',
    welcomeTitle: 'Keep your items', welcomeIn: 'Sign in with Google', welcomeLater: 'Later',
    welcomeText: 'Your items live on this device only. Sign in to Google and they are saved to your own Drive.',
    lastSync: ({ when }) => `Last sync: ${when}.`, neverSynced: 'Never synced yet.', nav_impressum: 'Impressum', nav_datenschutz: 'Datenschutz', footer_legal: 'Legal',
    removeAsk: 'Delete this item?', yes: 'Delete', no: 'Cancel',

    // ключи общего слоя — не удалять
    syncOffline: 'No connection. Your changes stay on this device.',
    syncAuth: 'Google sign-in expired. Sign in again.',
    syncQuota: 'Drive refused the upload: the account is out of space.',
    syncNotFound: 'That file is no longer in Drive.',
    syncRate: 'Google is limiting requests. Try again in a minute.',
    syncMismatch: 'This Drive belongs to a different Google account.',
    syncFailed: 'Sync failed. Your changes stay on this device.',
    syncDone: ({ pulled, pushed }) =>
      pulled && pushed ? `Synced: received ${pulled}, sent ${pushed}`
        : pulled ? `Synced: received ${pulled}`
          : pushed ? `Synced: sent ${pushed}`
            : 'Already up to date',
    authPopup: 'The Google window did not open. Allow pop-ups for this site.',
    authTimeout: 'Google did not answer in time. Try again.',
  },
  de: {
    listTitle: 'Einträge', empty: 'Noch nichts hier.', add: 'Hinzufügen', remove: 'Löschen',
    fieldLabel: 'Neuer Eintrag', allApps: 'Alle Apps', themeTitle: 'Dunkles Design', langLabel: 'Sprache',
    driveIn: 'Bei Google anmelden', driveSync: 'Sync', driveOut: 'Abmelden',
    syncing: 'Synchronisierung…', added: 'Hinzugefügt', removed: 'Gelöscht', driveInDone: 'Bei Google angemeldet',
    signedOut: 'Abgemeldet',
    welcomeTitle: 'Deine Einträge sichern', welcomeIn: 'Bei Google anmelden', welcomeLater: 'Später',
    welcomeText: 'Deine Einträge liegen nur auf diesem Gerät. Melde dich bei Google an, dann werden sie in deiner eigenen Drive gespeichert.',
    lastSync: ({ when }) => `Letzte Synchronisierung: ${when}.`, neverSynced: 'Noch nie synchronisiert.', nav_impressum: 'Impressum', nav_datenschutz: 'Datenschutz', footer_legal: 'Rechtliches',
    removeAsk: 'Diesen Eintrag löschen?', yes: 'Löschen', no: 'Abbrechen',

    syncOffline: 'Keine Verbindung. Deine Änderungen bleiben auf diesem Gerät.',
    syncAuth: 'Die Google-Anmeldung ist abgelaufen. Bitte neu anmelden.',
    syncQuota: 'Drive hat den Upload abgelehnt: Der Speicher ist voll.',
    syncNotFound: 'Diese Datei liegt nicht mehr in Drive.',
    syncRate: 'Google begrenzt gerade die Anfragen. In einer Minute noch einmal.',
    syncMismatch: 'Dieses Drive gehört zu einem anderen Google-Konto.',
    syncFailed: 'Sync fehlgeschlagen. Deine Änderungen bleiben auf diesem Gerät.',
    syncDone: ({ pulled, pushed }) =>
      pulled && pushed ? `Synchronisiert: ${pulled} erhalten, ${pushed} gesendet`
        : pulled ? `Synchronisiert: ${pulled} erhalten`
          : pushed ? `Synchronisiert: ${pushed} gesendet`
            : 'Alles aktuell',
    authPopup: 'Das Google-Fenster wurde blockiert. Erlaube Pop-ups für diese Seite.',
    authTimeout: 'Google hat nicht rechtzeitig geantwortet. Bitte noch einmal.',
  },
  ru: {
    listTitle: 'Записи', empty: 'Пока пусто.', add: 'Добавить', remove: 'Удалить',
    fieldLabel: 'Новая запись', allApps: 'Все приложения', themeTitle: 'Тёмная тема', langLabel: 'Язык',
    driveIn: 'Войти в Google', driveSync: 'Синхронизировать', driveOut: 'Выйти',
    syncing: 'Синхронизация…', added: 'Добавлено', removed: 'Удалено', driveInDone: 'Вы вошли в Google',
    signedOut: 'Вы вышли из Google',
    welcomeTitle: 'Сохраните свои записи', welcomeIn: 'Войти в Google', welcomeLater: 'Позже',
    welcomeText: 'Записи лежат только на этом устройстве. Войдите в Google — и они сохранятся в вашем Drive.',
    lastSync: ({ when }) => `Последняя синхронизация: ${when}.`, neverSynced: 'Ещё не синхронизировали.', nav_impressum: 'Impressum', nav_datenschutz: 'Datenschutz', footer_legal: 'Правовая информация',
    removeAsk: 'Удалить эту запись?', yes: 'Удалить', no: 'Отмена',

    syncOffline: 'Нет связи. Изменения остаются на этом устройстве.',
    syncAuth: 'Вход в Google истёк. Войдите заново.',
    syncQuota: 'Диск не принял файл: закончилось место.',
    syncNotFound: 'Этого файла больше нет на Диске.',
    syncRate: 'Google ограничил запросы. Попробуйте через минуту.',
    syncMismatch: 'Этот Диск принадлежит другому аккаунту Google.',
    syncFailed: 'Синхронизация не прошла. Изменения остаются на этом устройстве.',
    syncDone: ({ pulled, pushed }) =>
      pulled && pushed ? `Синхронизировано: получено ${pulled}, отправлено ${pushed}`
        : pulled ? `Синхронизировано: получено ${pulled}`
          : pushed ? `Синхронизировано: отправлено ${pushed}`
            : 'Всё совпадает — менять нечего',
    authPopup: 'Окно Google не открылось. Разрешите всплывающие окна для сайта.',
    authTimeout: 'Google не ответил вовремя. Попробуйте ещё раз.',
  },
};

const i18n = createI18n({ dict, fallback: 'en' });

export const t = (key, vars) => i18n.t(key, vars);
export const getLang = () => i18n.lang;
export const setLang = next => i18n.setLang(next);
export const applyStaticTexts = (root = document) => i18n.applyStaticTexts(root);
export const onLangChange = fn => i18n.onChange(fn);
export default i18n;
