// Shared UI helpers. One toast and one dialog for every app, so the same action
// never looks different depending on which app you are in.
//
//   import { toast, confirmDialog, welcomeDialog, downloadJSON } from '/shared/ui.js';
//   toast('Образ сохранён');
//   toast('Drive 403: нет доступа', { type: 'error' });
//   if (await confirmDialog({ message: 'Удалить образ?', confirmText: 'Удалить' })) ...

const ICON_OK =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"'
  + ' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const ICON_GOOGLE =
  '<svg class="p-icon" viewBox="0 0 24 24" aria-hidden="true">'
  + '<path fill="currentColor" d="M21.35 11.1H12v2.98h5.35c-.23 1.4-1.6 4.1-5.35 4.1-3.22 0-5.85-2.67-5.85-5.95S8.78 6.28 12 6.28c1.83 0 3.06.78 3.76 1.45l2.56-2.47C16.7 3.73 14.6 2.8 12 2.8 6.92 2.8 2.8 6.92 2.8 12S6.92 21.2 12 21.2c5.27 0 8.77-3.7 8.77-8.92 0-.6-.07-1.06-.15-1.18z"/></svg>';

const ICON_ERROR =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"'
  + ' stroke-linecap="round" aria-hidden="true"><path d="M12 7v7"/><circle cx="12" cy="17.5" r="1.1" fill="currentColor" stroke="none"/></svg>';

// «Скачать мои данные»: одно место, один формат, один способ отдать файл.
export function downloadJSON(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

let currentToast = null;

export function toast(message, { type = 'ok', timeout = 2600 } = {}) {
  if (!document.body) return;
  if (currentToast) currentToast.remove();
  const el = document.createElement('div');
  el.className = 'p-toast' + (type === 'error' ? ' p-toast--error' : '');
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');
  // значок — только украшение: текст читается скринридером как раньше
  el.innerHTML = '<span class="p-toast__icon">' + (type === 'error' ? ICON_ERROR : ICON_OK) + '</span>'
    + '<span class="p-toast__text"></span>';
  el.querySelector('.p-toast__text').textContent = message;
  document.body.append(el);
  currentToast = el;
  const hide = () => {
    el.remove();
    if (currentToast === el) currentToast = null;
  };
  setTimeout(hide, type === 'error' ? Math.max(timeout, 4000) : timeout);
  return hide;
}

/* ---------- «Синхронизация…», одна на весь портал ----------
   Долгая работа с Drive должна быть видна: иначе синк выглядит как «ничего не
   происходит», и человек жмёт кнопку ещё раз. Вид один на все приложения —
   затемнение с блюром на весь экран и плашка по центру, как было в гардеробе.
   Приложения только говорят busy/не busy (onChange у /shared/drive.js).

   Показываем сразу, без задержки: раньше стоял дебаунс на 250 мс, и синк,
   который укладывался в это время, не показывал ничего — снаружи это выглядело
   как «кнопка не работает». Держим плашку минимум minVisible мс, чтобы она не
   мигала одним кадром. */

let syncEl = null;

export function createSyncNotice({ label = 'Syncing…', minVisible = 450 } = {}) {
  let text = label;
  let visible = false;
  let shownAt = 0;
  let hideTimer = 0;

  function build() {
    if (syncEl?.isConnected) return syncEl;
    if (!document.body) return null;
    const el = document.createElement('div');
    el.className = 'p-sync';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.innerHTML = '<span class="p-sync__pill">'
      + '<span class="p-sync__spin" aria-hidden="true"></span>'
      + '<span class="p-sync__text"></span>'
      + '</span>';
    el.querySelector('.p-sync__text').textContent = text;
    el.hidden = true;
    document.body.append(el);
    syncEl = el;
    return el;
  }

  function show() {
    clearTimeout(hideTimer);
    if (visible) return;
    visible = true;
    const el = build();
    if (!el) { visible = false; return; }
    shownAt = Date.now();
    el.hidden = false;
    document.body.setAttribute('aria-busy', 'true');
  }

  function hide() {
    if (!visible) return;
    visible = false;
    if (!syncEl) return;
    // даём плашке провисеть хотя бы миг: иначе быстрый синк мигает одним кадром
    const wait = Math.max(0, minVisible - (Date.now() - shownAt));
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (visible || !syncEl) return;
      syncEl.hidden = true;
      document.body?.removeAttribute('aria-busy');
    }, wait);
  }

  return {
    // со стороны приложения: syncNotice.set(status.busy)
    set(busy) { busy ? show() : hide(); },
    label(next) {
      text = next;
      if (syncEl) syncEl.querySelector('.p-sync__text').textContent = next;
    },
  };
}

export function confirmDialog({
  message,
  title = '',
  confirmText = 'OK',
  cancelText = 'Cancel',
  danger = false,
} = {}) {
  return new Promise(resolve => {
    const dlg = document.createElement('dialog');
    dlg.className = 'p-dialog';

    const heading = title ? `<h2 class="p-dialog__title">${escapeHtml(title)}</h2>` : '';
    dlg.innerHTML = `${heading}<p class="p-dialog__text">${escapeHtml(message)}</p>
      <div class="p-dialog__actions">
        <button type="button" class="p-btn" data-act="cancel">${escapeHtml(cancelText)}</button>
        <button type="button" class="p-btn ${danger ? 'p-btn--danger' : 'p-btn--primary'}" data-act="ok">${escapeHtml(confirmText)}</button>
      </div>`;

    let answered = false;
    const done = value => {
      if (answered) return;
      answered = true;
      dlg.close();
      resolve(value);
    };
    dlg.addEventListener('close', () => done(false));
    dlg.querySelector('[data-act="cancel"]').addEventListener('click', () => done(false));
    dlg.querySelector('[data-act="ok"]').addEventListener('click', () => done(true));
    dlg.addEventListener('cancel', e => { e.preventDefault(); done(false); });

    document.body.append(dlg);
    dlg.showModal();
    dlg.querySelector('[data-act="ok"]').focus();
  });
}

// «Сохраните свои данные»: одно окно на весь портал. Приложение присылает только
// слова — заголовок, текст и строку про последнюю синхронизацию.
export function welcomeDialog({
  title, text, note = '', confirmText, cancelText,
} = {}) {
  return new Promise(resolve => {
    const dlg = document.createElement('dialog');
    dlg.className = 'p-dialog p-welcome';
    dlg.innerHTML = `
      <h2 class="p-dialog__title">${escapeHtml(title)}</h2>
      <p class="p-dialog__text">${escapeHtml(text)}</p>
      ${note ? `<p class="p-welcome__note">${escapeHtml(note)}</p>` : ''}
      <div class="p-dialog__actions">
        <button type="button" class="p-btn" data-act="cancel">${escapeHtml(cancelText)}</button>
        <button type="button" class="p-btn p-btn--primary" data-act="ok">${ICON_GOOGLE}<span>${escapeHtml(confirmText)}</span></button>
      </div>`;

    let answered = false;
    const done = value => {
      if (answered) return;
      answered = true;
      dlg.close();
      resolve(value);
    };
    dlg.addEventListener('close', () => done(false));
    dlg.querySelector('[data-act="cancel"]').addEventListener('click', () => done(false));
    dlg.querySelector('[data-act="ok"]').addEventListener('click', () => done(true));
    dlg.addEventListener('cancel', e => { e.preventDefault(); done(false); });

    document.body.append(dlg);
    dlg.showModal();
    dlg.querySelector('[data-act="ok"]').focus();
  });
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}
