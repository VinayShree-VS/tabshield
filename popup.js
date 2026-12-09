import {
  $, $$, send, hydrateIcons, applyTheme, toast, confirmDialog, openPage, escapeHtml,
  statusPill, fmtRemaining, fmtAgo, limitLabel, MODE_LABELS, MODE_SUMMARY, onStorageChange,
  setLanguage, unlockPrompt, tr, icon, promptDialog,
} from './ui/ui.js';
import { fmtDuration } from './rules/site-time.js';

const PRESETS = [3, 5, 10, 15, 20, 0];
let state = null;
let busy = false;

hydrateIcons();

async function load() {
  try {
    state = await send('getState');
    $('#error').hidden = true;
    render();
  } catch (err) {
    $('#error').textContent = err.message;
    $('#error').hidden = false;
  }
}

function render() {
  const { settings: s, stats, total, limit, windowCount } = state;
  applyTheme(s.theme);
  setLanguage(s.language);
  document.body.classList.toggle('disabled', !s.enabled);
  $('#lock-btn').hidden = !(state.lock.set && !state.lock.unlocked);
  $('#focus').hidden = !state.focusActive;
  const timer = state.focusTimerUntil > Date.now();
  $('#focus-name').textContent = timer ? tr('Focus session') : tr('Focus hours');
  if (state.focusActive) $('#focus-until').textContent = tr('{0} sites blocked until {1}', s.focus.sites.length, state.focusUntil || s.focus.end);
  $('#focus-stop').hidden = !timer;
  // One-click focus session: only when focus sites are set and nothing is blocking yet.
  $('#focus-start-row').hidden = !s.enabled || state.focusActive;
  $('#close-dups').hidden = !state.duplicates;
  $('#dups-label').textContent = tr('Close {0} duplicates', state.duplicates);
  const paused = s.enabled && state.pausedUntil > Date.now();
  $('#status').innerHTML = paused ? '<span class="pill pill-warn"><span class="dot"></span>Paused</span>' : statusPill(s.enabled);
  $('#paused').hidden = !paused;
  if (paused) $('#paused-until').textContent = `until ${new Date(state.pausedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  $('#pause-row').hidden = !s.enabled || paused;
  const lc = state.lastClosed;
  $('#undo').hidden = !lc;
  if (lc) {
    $('#undo-url').textContent = lc.url;
    $('#undo-url').title = lc.url;
    $('#undo-ago').textContent = fmtAgo(lc.t);
  }
  $('#enabled').checked = s.enabled;

  // Counter
  $('#total').textContent = total;
  $('#limit').textContent = limit === 0 ? '∞' : limit;
  $('#windows').textContent = `${windowCount} window${windowCount === 1 ? '' : 's'}`;
  const bar = $('#bar');
  const pct = limit === 0 ? 0 : Math.min(100, (total / limit) * 100);
  bar.firstElementChild.style.width = `${pct}%`;
  bar.className = 'progress' + (limit && total > limit ? ' danger' : limit && total === limit ? ' warn' : '');
  const hint = $('#hint');
  hint.className = 'small hint';
  if (!s.enabled) {
    hint.textContent = 'Protection is off — nothing is being closed.';
    hint.classList.add('warn');
  } else if (paused) {
    hint.textContent = 'Paused — nothing is being closed. Your block list still applies.';
    hint.classList.add('warn');
  } else if (state.scheduleActive) {
    hint.textContent = `Schedule active: limit ${limitLabel(limit)} now (normally ${limitLabel(state.baseLimit)}).`;
    hint.classList.add('schedule-note');
  } else if (limit === 0) {
    hint.textContent = 'No tab limit. Website protection still applies.';
    hint.classList.add('muted');
  } else if (total > limit) {
    hint.textContent = `Over the limit. Your tabs are kept; new website tabs will be closed.`;
    hint.classList.add('danger');
  } else if (total === limit) {
    hint.textContent = s.enforceOnUserTabs
      ? 'Limit reached. New tabs will be closed and saved for later.'
      : 'Limit reached. New tabs opened by websites will be closed.';
    hint.classList.add('warn');
  } else if (limit - total === 1 && s.warnBeforeLimit) {
    hint.textContent = '1 tab left before the limit.';
    hint.classList.add('warn-soft');
  } else {
    hint.textContent = `${limit - total} more tab${limit - total === 1 ? '' : 's'} allowed.`;
    hint.classList.add('muted');
  }

  $('#bt').textContent = stats.today.blockedTabs;
  $('#bw').textContent = stats.today.blockedWindows;
  $('#mode-short').textContent = MODE_LABELS[s.mode];

  // Limit chips
  const base = state.baseLimit;
  const isPreset = PRESETS.includes(base);
  $('#limit-chips').innerHTML =
    PRESETS.map(
      (n) => `<button type="button" class="chip" data-limit="${n}" aria-pressed="${n === base}">${n === 0 ? 'Unlimited' : n}</button>`,
    ).join('') + (isPreset ? '' : `<button type="button" class="chip" aria-pressed="true" data-limit="${base}">${base}</button>`);

  // Mode
  for (const b of $$('#mode button')) b.setAttribute('aria-pressed', String(b.dataset.mode === s.mode));
  $('#mode-summary').textContent = MODE_SUMMARY[s.mode];

  // Limit my own tabs
  $('#own-tabs').checked = s.enforceOnUserTabs;
  $('#own-desc').textContent = s.enforceOnUserTabs
    ? 'On: tabs you open (Ctrl+T, bookmarks) are closed at the limit too.'
    : 'Off: only tabs opened by websites are closed at the limit.';

  // Profiles
  $('#profile-chips').innerHTML =
    state.profiles
      .map((p) => {
        const on = p.id === state.profileId;
        const tip = on ? tr('{0} is on. Click again to turn it off.', p.name) : tr('Use the {0} profile', p.name);
        return `<button type="button" class="chip${on ? ' chip-on' : ''}" data-profile="${escapeHtml(p.id)}" aria-pressed="${on}" title="${escapeHtml(tip)}">${escapeHtml(p.name)}${on ? `<span class="chip-x" aria-hidden="true">${icon('x')}</span>` : ''}</button>`;
      })
      .join('') + (state.profileId ? '' : `<span class="chip chip-static" aria-pressed="true">${escapeHtml(tr('Custom'))}</span>`);

  // Settings fixed by an administrator can't be changed here.
  const pk = state.policyKeys || [];
  const managed = (path) => pk.some((k) => k === path || k.startsWith(path + '.'));
  for (const b of $$('#limit-chips button, #custom-form input, #custom-form button')) b.disabled = managed('tabLimit');
  for (const b of $$('#mode button')) b.disabled = managed('mode');
  $('#enabled').disabled = managed('enabled');
  $('#own-tabs').disabled = managed('enforceOnUserTabs');

  renderSaved();
  renderSite();
}

function renderSaved() {
  const list = state.saved || [];
  $('#saved-card').hidden = list.length === 0;
  if (!list.length) return;
  $('#saved-title').textContent = tr('Saved for later ({0})', list.length);
  $('#saved-list').innerHTML = list
    .slice(0, 4)
    .map(
      (x) => `<div class="saved-item"><div class="what"><div class="s-name truncate">${escapeHtml(x.title || x.site)}</div><div class="url truncate" title="${escapeHtml(x.url)}" data-no-i18n>${escapeHtml(x.url)}</div></div>
      <button class="btn btn-sm" data-open-saved="${escapeHtml(x.id)}">Open</button>
      <button class="btn btn-ghost btn-sm btn-icon" data-drop-saved="${escapeHtml(x.id)}" title="Remove" aria-label="Remove">✕</button></div>`,
    )
    .join('');
}

function renderSite() {
  const card = $('#site-card');
  const a = state.active;
  if (!a || !a.site) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  $('#site-name').textContent = a.host;
  const r = a.rule;
  let status = 'No rule — normal protection applies.';
  let actions = '';
  if (r && r.kind === 'trusted') {
    status = `Trusted${r.domain !== a.host ? ` via ${r.domain}` : ''}${r.expiresAt ? ` · ${fmtRemaining(r.expiresAt)}` : ''}`;
    actions = `<button class="btn btn-sm" data-act="remove" data-id="${escapeHtml(r.id)}">Remove trust</button>`;
  } else if (r && r.kind === 'blocked') {
    status = `Blocked by your rule for ${r.domain}`;
    actions = `<button class="btn btn-sm" data-act="remove" data-id="${escapeHtml(r.id)}">Unblock</button>`;
  } else {
    if (r && r.kind === 'limited') {
      const parts = [];
      if (r.mode) parts.push(`${MODE_LABELS[r.mode]} mode`);
      if (r.maxTabs !== null && r.maxTabs !== undefined) parts.push(`max ${r.maxTabs} tab${r.maxTabs === 1 ? '' : 's'}`);
      if (r.maxPerHour) parts.push(`${r.maxPerHour} new per hour`);
      status = `Custom rule: ${parts.join(', ')}`;
    }
    actions = `
      <select class="select" id="allow-for" aria-label="Allow for how long">
        <option value="60">For 1 hour</option>
        <option value="1440">For 24 hours</option>
        <option value="">Always</option>
      </select>
      <button class="btn btn-sm btn-primary" data-act="trust">Allow this website</button>`;
  }
  if (a.restricted && a.restricted.until > Date.now()) {
    status = `Restricted · ${fmtRemaining(a.restricted.until)}`;
    actions = `<button class="btn btn-sm" data-act="lift">Lift restriction</button>` + actions;
  }
  $('#site-status').textContent = status;
  const tm = state.time || {};
  const left = tm.activeLeft;
  $('#site-time').hidden = left === null || left === undefined;
  if (left !== null && left !== undefined) {
    $('#site-time').textContent = left > 0 ? tr('{0} left today on this site', fmtDuration(left * 60000)) : tr("Today's time on this site is used up");
    $('#site-time').className = 'small time-left' + (left <= 0 ? ' out' : left <= 5 ? ' low' : '');
  }
  $('#site-actions').innerHTML = actions;
  const blocked = r && r.kind === 'blocked';
  $('#site-mode-row').hidden = blocked;
  $('#site-mode').value = (a.siteRule && a.siteRule.mode) || '';
}

async function act(fn, okMessage) {
  if (busy) return;
  busy = true;
  try {
    await fn();
    if (okMessage) toast(okMessage);
    await load();
  } catch (err) {
    toast(err.message, true);
  } finally {
    busy = false;
  }
}

$('#enabled').addEventListener('change', (e) => {
  const enabled = e.target.checked;
  act(() => send('setSettings', { enabled }), enabled ? 'Protection on' : 'Protection off');
});

$('#limit-chips').addEventListener('click', (e) => {
  const b = e.target.closest('[data-limit]');
  if (!b) return;
  const tabLimit = Number(b.dataset.limit);
  act(() => send('setSettings', { tabLimit }), `Tab limit: ${limitLabel(tabLimit)}`);
});

$('#custom-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const n = Number($('#custom').value);
  if (!Number.isInteger(n) || n < 1 || n > 500) {
    toast('Enter a whole number from 1 to 500', true);
    return;
  }
  $('#custom').value = '';
  act(() => send('setSettings', { tabLimit: n }), `Tab limit: ${n}`);
});

$('#mode').addEventListener('click', (e) => {
  const b = e.target.closest('[data-mode]');
  if (!b) return;
  act(() => send('setSettings', { mode: b.dataset.mode }), `${MODE_LABELS[b.dataset.mode]} mode`);
});

$('#site-actions').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || !state.active) return;
  const site = state.active.site;
  if (b.dataset.act === 'trust') {
    const minutes = $('#allow-for').value ? Number($('#allow-for').value) : null;
    act(() => send('trustSite', { site, minutes }), `${site} allowed`);
  } else if (b.dataset.act === 'remove') {
    act(() => send('removeRule', { id: b.dataset.id }), 'Rule removed');
  } else if (b.dataset.act === 'lift') {
    act(() => send('liftRestriction', { site }), 'Restriction lifted');
  }
});

$('#site-mode').addEventListener('change', (e) => {
  const mode = e.target.value || null;
  const site = state.active && state.active.site;
  if (site) act(() => send('setSiteMode', { site, mode }), mode ? `${site}: ${MODE_LABELS[mode]} mode` : `${site}: global mode`);
});

$('#pause-row').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pause]');
  if (b) act(() => send('pause', { minutes: Number(b.dataset.pause) }), `Paused for ${b.textContent}`);
});
$('#resume').addEventListener('click', () => act(() => send('pause', { minutes: 0 }), 'Protection resumed'));
$('#undo-btn').addEventListener('click', () => {
  if (state.lastClosed) act(() => send('reopen', { url: state.lastClosed.url }), 'Reopened');
});

$('#own-tabs').addEventListener('change', (e) => {
  const on = e.target.checked;
  act(() => send('setSettings', { enforceOnUserTabs: on }), on ? 'Your own tabs are limited too' : 'Only website tabs are limited');
});

$('#profile-chips').addEventListener('click', (e) => {
  const b = e.target.closest('[data-profile]');
  if (!b) return;
  if (b.getAttribute('aria-pressed') === 'true') act(() => send('clearProfile'), tr('Profile off: your own settings are back'));
  else act(() => send('applyProfile', { id: b.dataset.profile }), tr('Profile: {0}', b.textContent));
});

$('#saved-card').addEventListener('click', (e) => {
  const open = e.target.closest('[data-open-saved]');
  const drop = e.target.closest('[data-drop-saved]');
  if (open) act(() => send('openSaved', { id: open.dataset.openSaved }), 'Opened');
  else if (drop) act(() => send('removeSaved', { id: drop.dataset.dropSaved }));
});
$('#saved-all').addEventListener('click', () => openPage('dashboard.html#saved'));

$('#lock-btn').addEventListener('click', async () => {
  if (await unlockPrompt()) {
    toast('Unlocked for 10 minutes');
    load();
  }
});

// ---- one-click focus session ----------------------------------------------------------
$('#focus-start-row').addEventListener('click', (e) => {
  const b = e.target.closest('[data-focus-min]');
  if (!b) return;
  if (!state.settings.focus.sites.length) {
    toast('First choose the sites to block: Settings → Focus hours.', true);
    openPage('settings.html#focus');
    return;
  }
  const minutes = Number(b.dataset.focusMin);
  act(() => send('startFocusTimer', { minutes }), tr('Focus for {0} min. You get a break reminder at the end.', minutes));
});
$('#focus-stop').addEventListener('click', () => act(() => send('stopFocusTimer'), 'Focus session stopped'));

// ---- save window / duplicates ------------------------------------------------------------
$('#save-window').addEventListener('click', async () => {
  const name = await promptDialog({ title: 'Save this window', message: 'All web pages in this window are saved under a name. Open them again from Overview → Sessions.', label: 'Name', confirm: 'Save' });
  if (name === null) return;
  act(async () => {
    const win = await chrome.windows.getCurrent();
    const r = await send('saveSession', { name, windowId: win.id });
    toast(tr('Saved {0} tabs as "{1}"', r.count, r.name));
  });
});
$('#close-dups').addEventListener('click', () => act(() => send('closeDuplicates'), 'Duplicates closed'));

// ---- tab search (also Alt+Shift+S) -------------------------------------------------------
let hits = [];
let sel = 0;
function highlight(text, q) {
  const safe = escapeHtml(text);
  if (!q) return safe;
  const i = text.toLowerCase().indexOf(q);
  if (i < 0) return safe;
  return escapeHtml(text.slice(0, i)) + '<mark>' + escapeHtml(text.slice(i, i + q.length)) + '</mark>' + escapeHtml(text.slice(i + q.length));
}
async function searchTabs() {
  const q = $('#tab-search').value.trim().toLowerCase();
  const box = $('#tab-results');
  if (!q) {
    box.hidden = true;
    hits = [];
    return;
  }
  const tabs = await chrome.tabs.query({});
  const words = q.split(/\s+/);
  hits = tabs
    .filter((t) => words.every((w) => `${t.title || ''} ${t.url || ''}`.toLowerCase().includes(w)))
    .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))
    .slice(0, 30);
  sel = 0;
  box.hidden = false;
  box.innerHTML = hits.length
    ? hits
        .map((t, i) => {
          const fav = t.favIconUrl && /^https:/.test(t.favIconUrl) ? `<img src="${escapeHtml(t.favIconUrl)}" alt="">` : '<span class="fav"></span>';
          return `<button type="button" class="tab-hit" role="option" id="hit-${i}" aria-selected="${i === sel}" data-hit="${i}" data-no-i18n>${fav}
            <span class="t"><span class="t1 truncate">${highlight(t.title || t.url || '', words[0])}</span><span class="t2 truncate">${highlight(t.url || '', words[0])}</span></span></button>`;
        })
        .join('')
    : `<div class="tab-none">${escapeHtml(tr('No open tab matches.'))}</div>`;
  $('#tab-search').setAttribute('aria-activedescendant', hits.length ? 'hit-0' : '');
}
async function goTo(i) {
  const t = hits[i];
  if (!t) return;
  await chrome.tabs.update(t.id, { active: true });
  await chrome.windows.update(t.windowId, { focused: true });
  window.close();
}
function moveSel(d) {
  if (!hits.length) return;
  sel = (sel + d + hits.length) % hits.length;
  for (const el of $$('.tab-hit')) el.setAttribute('aria-selected', String(Number(el.dataset.hit) === sel));
  const cur = $(`#hit-${sel}`);
  if (cur) cur.scrollIntoView({ block: 'nearest' });
  $('#tab-search').setAttribute('aria-activedescendant', `hit-${sel}`);
}
$('#tab-search').addEventListener('input', searchTabs);
$('#tab-search').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    moveSel(1);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    moveSel(-1);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    goTo(sel);
  } else if (e.key === 'Escape' && $('#tab-search').value) {
    e.preventDefault();
    $('#tab-search').value = '';
    searchTabs();
  }
});
$('#tab-results').addEventListener('click', (e) => {
  const b = e.target.closest('[data-hit]');
  if (b) goTo(Number(b.dataset.hit));
});
// Opened with the "Search your open tabs" shortcut: start typing right away.
chrome.storage.session
  .get('openSearch')
  .then(({ openSearch }) => {
    if (openSearch && Date.now() - openSearch < 5000) {
      chrome.storage.session.remove('openSearch');
      $('#tab-search').focus();
    }
  })
  .catch(() => {});

$('#open-dashboard').addEventListener('click', () => openPage('dashboard.html'));
$('#open-activity').addEventListener('click', () => openPage('activity.html'));
$('#open-settings').addEventListener('click', () => openPage('settings.html'));
$('#reset-stats').addEventListener('click', async () => {
  const ok = await confirmDialog({
    title: 'Reset statistics?',
    message: 'Blocked-tab and blocked-window counters go back to zero. The activity log is kept.',
    confirm: 'Reset',
    danger: true,
  });
  if (ok) act(() => send('resetStats'), 'Statistics reset');
});

onStorageChange(load);
chrome.tabs.onCreated.addListener(() => setTimeout(load, 300));
chrome.tabs.onRemoved.addListener(() => setTimeout(load, 300));
load();
