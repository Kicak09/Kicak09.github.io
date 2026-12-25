// dialog.js — własne okienka zamiast prompt()/confirm(): systemowych nie ma w aplikacji na Windows (Electron)
// ani w części osadzonych przeglądarek, więc każde pytanie do użytkownika idzie przez ten moduł.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function open({ title, message = '', input = null, okLabel = 'OK', cancelLabel = 'Anuluj', danger = false }) {
  return new Promise((resolve) => {
    const prev = document.activeElement;
    const el = document.createElement('div');
    el.className = 'dlg-back';
    el.innerHTML = `
      <form class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlg-t">
        <h2 id="dlg-t">${esc(title)}</h2>
        ${message ? `<p>${esc(message)}</p>` : ''}
        ${input !== null ? `<input type="text" id="dlg-in" value="${esc(input)}" autocomplete="off" maxlength="80">` : ''}
        <div class="btn-row">
          <button type="button" class="btn" data-act="cancel">${esc(cancelLabel)}</button>
          <button type="submit" class="btn ${danger ? 'danger' : 'primary'}">${esc(okLabel)}</button>
        </div>
      </form>`;
    document.body.appendChild(el);
    const field = el.querySelector('#dlg-in');
    const done = (value) => {
      document.removeEventListener('keydown', onKey, true);
      el.remove();
      prev?.focus?.();
      resolve(value);
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(input !== null ? null : false); } };
    document.addEventListener('keydown', onKey, true);
    el.addEventListener('click', (e) => {
      if (e.target === el || e.target.closest('[data-act="cancel"]')) done(input !== null ? null : false);
    });
    el.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      if (input === null) { done(true); return; }
      const v = field.value.trim();
      if (!v) { field.focus(); return; }
      done(v);
    });
    setTimeout(() => { if (field) { field.focus(); field.select(); } else el.querySelector('[type="submit"]').focus(); }, 30);
  });
}

/** Pytanie tak/nie → Promise<boolean>. */
export const askConfirm = (message, { title = 'Na pewno?', okLabel = 'Tak', danger = false } = {}) =>
  open({ title, message, okLabel, danger });

/** Pole tekstowe → Promise<string|null> (null = anulowano). */
export const askText = (title, value = '', { okLabel = 'Zapisz', message = '' } = {}) =>
  open({ title, message, input: value, okLabel });
