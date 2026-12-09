// Shared helpers for the popup, dashboard, settings and activity pages.

import { initI18n, tr } from './i18n-dom.js';
import { initComponents } from './components.js';

export { setLanguage, tr } from './i18n-dom.js';

initI18n();
if (document.body) initComponents();
else document.addEventListener('DOMContentLoaded', initComponents, { once: true });

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/**
 * Ask the service worker. Throws with the worker's error message on failure.
 * When settings are locked with a PIN, asks for the PIN once and retries.
 */
export async function send(type, payload, retried = false) {
  let res;
  try {
    res = await chrome.runtime.sendMessage({ type, payload });
  } catch (err) {
    throw new Error('Could not reach the extension background. Try reopening this page.');
  }
  if (!res) throw new Error('No response from the extension background.');
  if (!res.ok) {
    if (res.error === 'LOCKED' && !retried) {
      if (await unlockPrompt()) return send(type, payload, true);
      throw new Error('Settings are locked. Enter your PIN to make changes.');
    }
    throw new Error(res.error || 'Request failed');
  }
  return res.data;
}

/** Ask for the PIN. Resolves true once unlocked (for 10 minutes). */
export async function unlockPrompt() {
  let error = '';
  for (let i = 0; i < 3; i++) {
    const pin = await promptDialog({
      title: 'Settings are locked',
      message: 'Enter your PIN to make changes for the next 10 minutes.',
      label: 'PIN',
      type: 'password',
      confirm: 'Unlock',
      error,
      alt: 'Forgot PIN?',
    });
    if (pin === null) return false;
    if (pin === PROMPT_ALT) return recoverPrompt();
    try {
      await send('unlock', { pin }, true);
      return true;
    } catch (err) {
      error = err.message;
      if (/Too many/.test(error)) {
        toast(error, true);
        return false;
      }
    }
  }
  toast('Wrong PIN.', true);
  return false;
}

/** Forgot the PIN: the recovery code (shown when the PIN was set) removes it. */
export async function recoverPrompt() {
  let error = '';
  for (let i = 0; i < 3; i++) {
    const code = await promptDialog({
      title: 'Use your recovery code',
      message: 'Enter the 12-character code you were given when the PIN was set. It removes the PIN; you can then set a new one.',
      label: 'Recovery code',
      confirm: 'Remove PIN',
      error,
    });
    if (code === null) return false;
    try {
      await send('recoverPin', { code }, true);
      toast('PIN removed. Set a new one in Settings → Lock.');
      return true;
    } catch (err) {
      error = err.message;
      if (/Too many|before recovery/.test(error)) {
        toast(error, true);
        return false;
      }
    }
  }
  toast('Wrong recovery code.', true);
  return false;
}

/** A dialog that shows a code once, with a Copy button (recovery code). Resolves when closed. */
export function codeDialog({ title, message, code, confirm = 'I have written it down' }) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'confirm';
    dlg.innerHTML = `<h3>${escapeHtml(title)}</h3><p class="muted">${escapeHtml(message)}</p>
      <div class="code-box"><span class="code-text mono" data-no-i18n>${escapeHtml(code)}</span>
      <button class="btn btn-sm" type="button" data-copy>${icon('copy')}<span>Copy</span></button></div>
      <div class="actions"><button class="btn btn-primary" type="button" value="ok">${escapeHtml(confirm)}</button></div>`;
    document.body.appendChild(dlg);
    const done = () => {
      dlg.close();
      dlg.remove();
      resolve(true);
    };
    dlg.querySelector('[data-copy]').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(code);
        toast('Copied');
      } catch {
        toast('Select the code and copy it yourself.', true);
      }
    });
    dlg.querySelector('[value=ok]').addEventListener('click', done);
    dlg.addEventListener('cancel', (e) => e.preventDefault()); // make sure it is seen
    dlg.showModal();
    dlg.querySelector('[value=ok]').focus();
  });
}

/** What promptDialog resolves with when its extra (alt) button is clicked. */
export const PROMPT_ALT = '\u0000alt';

/** Promise<string|null>: a small dialog with one input. `alt` adds a link-style button (resolves PROMPT_ALT). */
export function promptDialog({ title, message = '', label = '', type = 'text', confirm = 'OK', value = '', error = '', alt = '' }) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'confirm';
    dlg.innerHTML = `<form method="dialog"><h3>${escapeHtml(title)}</h3>${message ? `<p class="muted">${escapeHtml(message)}</p>` : ''}
      <label class="field prompt-field"><span>${escapeHtml(label)}</span><input class="input" name="v" type="${type === 'password' ? 'password' : 'text'}" autocomplete="off" value="${escapeHtml(value)}"></label>
      ${error ? `<p class="prompt-error small">${escapeHtml(error)}</p>` : ''}
      <div class="actions">${alt ? `<button class="btn btn-ghost btn-sm prompt-alt" type="button" value="alt">${escapeHtml(alt)}</button>` : ''}<button class="btn" type="button" value="cancel">Cancel</button>
      <button class="btn btn-primary" type="submit" value="ok">${escapeHtml(confirm)}</button></div></form>`;
    document.body.appendChild(dlg);
    const input = dlg.querySelector('input');
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      dlg.close();
      dlg.remove();
      resolve(v);
    };
    dlg.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      finish(input.value);
    });
    dlg.querySelector('[value=cancel]').addEventListener('click', () => finish(null));
    if (alt) dlg.querySelector('[value=alt]').addEventListener('click', () => finish(PROMPT_ALT));
    dlg.addEventListener('cancel', () => finish(null));
    dlg.showModal();
    input.focus();
  });
}

const ICONS = {
  shield: 'M12 3l7 3v6c0 4.5-3 8-7 9-4-1-7-4.5-7-9V6l7-3z',
  shieldCheck: 'M12 3l7 3v6c0 4.5-3 8-7 9-4-1-7-4.5-7-9V6l7-3z M9 12l2 2 4-4',
  shieldOff: 'M12 3l7 3v6c0 4.5-3 8-7 9-4-1-7-4.5-7-9V6l7-3z M4 4l16 16',
  tabs: 'M3 8h18v11H3z M3 8l1.5-3h6L12 8',
  window: 'M3 5h18v14H3z M3 9h18 M6 7h.01 M8.5 7h.01',
  ban: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M5.6 5.6l12.8 12.8',
  activity: 'M3 12h4l3-8 4 16 3-8h4',
  sliders: 'M4 6h9 M17 6h3 M15 4v4 M4 12h3 M11 12h9 M9 10v4 M4 18h11 M19 18h1 M17 16v4',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M3 12h18 M12 3c3 3.5 3 14.5 0 18 M12 3c-3 3.5-3 14.5 0 18',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 7v5l3 2',
  bell: 'M6 16v-5a6 6 0 1 1 12 0v5l2 2H4z M10 20a2 2 0 0 0 4 0',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z',
  monitor: 'M3 4h18v12H3z M8 20h8 M12 16v4',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13',
  external: 'M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7 M20 4v7h-7',
  check: 'M5 12l5 5 9-10',
  x: 'M6 6l12 12 M18 6L6 18',
  plus: 'M12 5v14 M5 12h14',
  lock: 'M6 11h12v9H6z M8 11V8a4 4 0 0 1 8 0v3',
  zap: 'M13 3L5 14h6l-1 7 8-11h-6z',
  grid: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z',
  list: 'M9 6h11 M9 12h11 M9 18h11 M4.5 6h.01 M4.5 12h.01 M4.5 18h.01',
  pin: 'M9 4h6l-1 6 3 3H7l3-3z M12 13v7',
  undo: 'M9 14L4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M21 21l-4.3-4.3',
  power: 'M12 3v9 M6.3 6.3a8 8 0 1 0 11.4 0',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 11v5 M12 8h.01',
  alert: 'M12 4l9 16H3z M12 10v4 M12 17h.01',
  cursor: 'M5 3l14 7-6 2-2 6z',
  layers: 'M12 3l9 5-9 5-9-5z M3 13l9 5 9-5',
  download: 'M12 4v12 M6 10l6 6 6-6 M4 20h16',
  upload: 'M12 20V8 M6 14l6-6 6 6 M4 4h16',
  keyboard: 'M3 6h18v12H3z M7 10h.01 M11 10h.01 M15 10h.01 M7 14h10',
  calendar: 'M4 6h16v14H4z M4 10h16 M8 3v4 M16 3v4',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  target: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z M12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M4 21a8 8 0 0 1 16 0',
  cloud: 'M7 18a5 5 0 1 1 .9-9.9A6 6 0 0 1 19 10a4 4 0 0 1-1 8z',
  key: 'M8 14a4 4 0 1 1 3.5-6H21v3h-2v3h-3v-3h-4.5A4 4 0 0 1 8 14z',
  incognito: 'M3 11h18 M6 11l2-6h8l2 6 M8 18a2.5 2.5 0 1 0 0-.01z M16 18a2.5 2.5 0 1 0 0-.01z M10.5 17.5h3',
  menu: 'M4 4h16v16H4z M8 9h8 M8 13h8 M8 17h5',
  sidebar: 'M3 4h18v16H3z M9 4v16 M5.5 8h1.5 M5.5 11h1.5',
  topbar: 'M3 4h18v16H3z M3 9h18 M6 6.5h4',
  hourglass: 'M6 3h12 M6 21h12 M7 3c0 5 10 5 10 9s-10 4-10 9 M17 3c0 5-10 5-10 9s10 4 10 9',
  copy: 'M9 9h11v11H9z M5 15H4V4h11v1',
  folder: 'M3 6h6l2 2h10v11H3z',
  group: 'M3 7h8v10H3z M13 7h8v10h-8z M3 10h8 M13 10h8',
  duplicate: 'M8 8h12v12H8z M4 16V4h12',
  timer: 'M12 6a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z M12 10v4l2 2 M10 2h4 M12 2v4',
  chart: 'M4 20V4 M4 20h16 M8 16v-4 M12 16V8 M16 16v-6',
  building: 'M4 21V5l8-3v19 M12 9h8v12 M4 21h16 M8 8h.01 M8 12h.01 M8 16h.01 M16 13h.01 M16 17h.01',
  language: 'M4 5h9 M8.5 3v2 M6 5c0 4 3 7 6 8 M11 5c0 4-3 8-7 9 M13 21l4-10 4 10 M14.5 17h5',
};

export function icon(name, cls = '') {
  const d = ICONS[name] || ICONS.info;
  return `<span class="icon ${cls}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg></span>`;
}

/** Replace every <i data-icon="name"> placeholder with its SVG. */
export function hydrateIcons(root = document) {
  for (const el of $$('i[data-icon]', root)) el.outerHTML = icon(el.dataset.icon, el.className);
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export function fmtTime(ts) {
  const d = new Date(ts);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return sameDay ? time : `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${time}`;
}

export function fmtAgo(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 10) return tr('just now');
  if (s < 60) return tr('{0}s ago', s);
  if (s < 3600) return tr('{0} min ago', Math.floor(s / 60));
  if (s < 86400) return tr('{0} h ago', Math.floor(s / 3600));
  return tr('{0} d ago', Math.floor(s / 86400));
}

export function fmtRemaining(until) {
  const ms = until - Date.now();
  if (ms <= 0) return tr('expired');
  const m = Math.ceil(ms / 60000);
  if (m < 60) return tr('{0} min left', m);
  const h = Math.floor(m / 60);
  if (h < 48) return tr('{0} h {1} min left', h, m % 60);
  return tr('{0} days left', Math.floor(h / 24));
}

export function limitLabel(limit) {
  return limit === 0 ? 'Unlimited' : String(limit);
}

/** Apply a theme preference ('system' | 'light' | 'dark') and cache it for theme-boot.js. */
let mediaListener = null;
export function applyTheme(pref) {
  try {
    localStorage.setItem('stg-theme', pref);
  } catch {
    /* ignore */
  }
  const mq = matchMedia('(prefers-color-scheme: dark)');
  const set = () => {
    const dark = pref === 'dark' || (pref === 'system' && mq.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  };
  set();
  syncMenuControls();
  if (mediaListener) mq.removeEventListener('change', mediaListener);
  mediaListener = pref === 'system' ? set : null;
  if (mediaListener) mq.addEventListener('change', mediaListener);
}

export function toast(message, isError = false) {
  let host = $('.toast-host');
  if (!host) {
    host = document.createElement('div');
    host.className = 'toast-host';
    host.setAttribute('role', 'status');
    host.setAttribute('aria-live', 'polite');
    document.body.appendChild(host);
  }
  const el = document.createElement('div');
  el.className = 'toast' + (isError ? ' error' : '');
  el.innerHTML = `${icon(isError ? 'alert' : 'check', 'toast-icon')}<span class="toast-text"></span>`;
  el.querySelector('.toast-text').textContent = message;
  host.appendChild(el);
  while (host.children.length > 3) host.firstElementChild.remove();
  setTimeout(() => {
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 220);
  }, isError ? 4500 : 2200);
}

/** Promise<boolean> confirm dialog. */
export function confirmDialog({ title, message, confirm = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'confirm';
    dlg.innerHTML = `<h3>${escapeHtml(title)}</h3><p class="muted">${escapeHtml(message)}</p>
      <div class="actions"><button class="btn" value="cancel">Cancel</button>
      <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" value="ok">${escapeHtml(confirm)}</button></div>`;
    document.body.appendChild(dlg);
    const done = (v) => {
      dlg.close();
      dlg.remove();
      resolve(v);
    };
    dlg.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b) done(b.value === 'ok');
    });
    dlg.addEventListener('cancel', () => done(false));
    dlg.showModal();
  });
}

/** Re-run fn when our stored data changes (debounced). */
export function onStorageChange(fn, delay = 200) {
  let t = null;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    clearTimeout(t);
    t = setTimeout(() => fn(changes), delay);
  });
}

export function openPage(path) {
  chrome.tabs.create({ url: chrome.runtime.getURL(path) });
}

// ---- App menu: a sidebar, or a sticky top bar --------------------------------------
// The choice is a per-computer display preference (localStorage, read before first
// paint by theme-boot.js). The top bar is the default; narrow windows always use it.

const LAYOUT_KEY = 'stg-layout';
const narrowMq = matchMedia('(max-width: 860px)');
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function layoutPref() {
  try {
    return localStorage.getItem(LAYOUT_KEY) === 'side' ? 'side' : 'top'; // top bar unless the sidebar was chosen
  } catch {
    return 'top';
  }
}

function themePref() {
  try {
    return localStorage.getItem('stg-theme') || 'system';
  } catch {
    return 'system';
  }
}

/** Run a visual change, cross-fading/morphing it when the browser supports view transitions. */
function smoothly(change) {
  if (!reducedMotion() && document.startViewTransition) document.startViewTransition(change);
  else change();
}

/** Apply the layout to <html>; animated when asked. */
function applyLayout(animate = false) {
  const next = narrowMq.matches ? 'top' : layoutPref();
  const root = document.documentElement;
  if (root.dataset.layout === next) return;
  const swap = () => {
    root.dataset.layout = next;
    syncMenuControls();
  };
  if (animate) smoothly(swap);
  else swap();
}
narrowMq.addEventListener('change', () => applyLayout(false));

function syncMenuControls() {
  const el = $('#sidebar');
  if (!el) return;
  const top = document.documentElement.dataset.layout === 'top';
  const tg = $('.sb-toggle', el);
  if (tg) {
    tg.innerHTML = icon(top ? 'sidebar' : 'topbar');
    const label = tr(top ? 'Show the menu as a sidebar' : 'Show the menu as a top bar');
    tg.setAttribute('aria-label', label);
    tg.dataset.tip = label;
    tg.setAttribute('aria-pressed', String(top));
  }
  const pref = themePref();
  for (const b of $$('.theme-switch button', el)) b.setAttribute('aria-pressed', String(b.dataset.themeChoice === pref));
}

/** Sidebar / top bar for the full-page views. Safe to call again: it only updates. */
export function mountSidebar(active, version = '') {
  const el = $('#sidebar');
  if (!el) return;
  if (!el.dataset.built) {
    el.dataset.built = '1';
    el.setAttribute('aria-label', 'Main menu');
    const link = (key, href, ic, label) => `<a href="${href}" data-key="${key}">${icon(ic)}<span>${label}</span></a>`;
    const themeBtn = (v, ic, label) =>
      `<button type="button" data-theme-choice="${v}" aria-label="${label}" title="${label}">${icon(ic)}</button>`;
    el.innerHTML = `
      <div class="brand">
        <img src="icons/icon48.png" alt="">
        <div class="brand-text"><div class="name">TabShield</div><div class="ver"></div></div>
        <button type="button" class="sb-toggle btn btn-ghost btn-icon btn-sm"></button>
      </div>
      <nav class="nav" aria-label="Pages">
        ${link('dashboard', 'dashboard.html', 'grid', 'Overview')}
        ${link('settings', 'settings.html', 'sliders', 'Settings')}
        ${link('rules', 'settings.html#rules', 'globe', 'Website rules')}
        ${link('activity', 'activity.html', 'activity', 'Activity log')}
      </nav>
      <div class="foot">
        <div class="theme-switch" role="group" aria-label="Theme">
          ${themeBtn('system', 'monitor', 'System')}${themeBtn('light', 'sun', 'Light')}${themeBtn('dark', 'moon', 'Dark')}
        </div>
        <div id="sidebar-status"></div>
        <div class="small muted foot-note">Everything stays on this computer.</div>
      </div>`;
    $('.sb-toggle', el).addEventListener('click', () => {
      const next = document.documentElement.dataset.layout === 'top' ? 'side' : 'top';
      try {
        localStorage.setItem(LAYOUT_KEY, next);
      } catch {
        /* ignore */
      }
      applyLayout(true);
    });
    $('.theme-switch', el).addEventListener('click', async (e) => {
      const b = e.target.closest('[data-theme-choice]');
      if (!b) return;
      const prev = themePref();
      const next = b.dataset.themeChoice;
      if (next === prev) return;
      smoothly(() => applyTheme(next));
      try {
        await send('setSettings', { theme: next });
      } catch (err) {
        applyTheme(prev); // e.g. settings are locked and the PIN was cancelled
        toast(err.message, true);
      }
    });
  }
  for (const a of $$('.nav a', el)) {
    if (a.dataset.key === active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  $('.ver', el).textContent = version ? tr('Version {0}', version) : '';
  applyLayout(false);
  syncMenuControls();
}

export function statusPill(enabled) {
  return enabled
    ? `<span class="pill pill-ok"><span class="dot"></span>Protection active</span>`
    : `<span class="pill pill-danger"><span class="dot"></span>Protection off</span>`;
}

export const MODE_LABELS = { strict: 'Strict', balanced: 'Balanced', relaxed: 'Relaxed' };
export const MODE_SUMMARY = {
  strict: 'Closes every new window a website opens and cross-site tabs, unless you allow the site.',
  balanced: 'Closes suspicious pop-ups, tab floods and redirect chains. Allows normal links.',
  relaxed: 'Allows new windows. Only the tab limit and your block list apply.',
};
