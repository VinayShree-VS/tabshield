import {
  $, send, hydrateIcons, applyTheme, toast, mountSidebar, statusPill, icon, escapeHtml,
  fmtAgo, fmtRemaining, MODE_LABELS, onStorageChange, confirmDialog, setLanguage, tr,
} from './ui/ui.js';
import { runWizard } from './ui/wizard.js';
import { fmtDuration } from './rules/site-time.js';
import { CATEGORIES } from './rules/site-blocks.js';

hydrateIcons();
mountSidebar('dashboard');

if (location.hash === '#welcome') {
  $('#welcome').hidden = false;
  // First run: a short setup (who uses the computer, tab limit, sites to block). Skippable.
  send('getState')
    .then((st) => {
      setLanguage(st.settings.language);
      return runWizard(st);
    })
    .then(() => load())
    .catch(() => {});
}
$('#dismiss-welcome').addEventListener('click', () => {
  $('#welcome').hidden = true;
  history.replaceState(null, '', 'dashboard.html');
});

export const ACTION_META = {
  closed: { label: 'Tab closed', icon: 'tabs', tone: 'danger' },
  'closed-window': { label: 'Window closed', icon: 'window', tone: 'danger' },
  kept: { label: 'Kept over the limit', icon: 'pin', tone: 'warn' },
  restricted: { label: 'Site restricted', icon: 'ban', tone: 'warn' },
  restored: { label: 'Tab taken back', icon: 'undo', tone: 'accent' },
  switched: { label: 'Switched to open tab', icon: 'layers', tone: 'accent' },
  paused: { label: 'Protection paused', icon: 'clock', tone: 'warn' },
  resumed: { label: 'Protection resumed', icon: 'shieldCheck', tone: 'accent' },
  imported: { label: 'Backup imported', icon: 'download', tone: 'accent' },
  lifted: { label: 'Restriction lifted', icon: 'check', tone: 'accent' },
  enabled: { label: 'Protection on', icon: 'shieldCheck', tone: 'accent' },
  disabled: { label: 'Protection off', icon: 'shieldOff', tone: 'warn' },
  'opened-saved': { label: 'Saved link opened', icon: 'bookmark', tone: 'accent' },
  slept: { label: 'Tabs put to sleep', icon: 'moon', tone: 'accent' },
  'closed-old': { label: 'Old tabs closed', icon: 'clock', tone: 'accent' },
  'focus-on': { label: 'Focus hours started', icon: 'target', tone: 'accent' },
  'focus-off': { label: 'Focus hours ended', icon: 'target', tone: 'accent' },
  profile: { label: 'Profile applied', icon: 'user', tone: 'accent' },
  'profile-off': { label: 'Profile turned off', icon: 'user', tone: 'muted' },
  synced: { label: 'Synced', icon: 'cloud', tone: 'accent' },
  locked: { label: 'PIN set', icon: 'lock', tone: 'accent' },
  unlocked: { label: 'PIN removed', icon: 'lock', tone: 'warn' },
  'closed-oldest': { label: 'Oldest tab closed', icon: 'tabs', tone: 'warn' },
  'closed-duplicates': { label: 'Duplicates closed', icon: 'duplicate', tone: 'accent' },
  'focus-timer': { label: 'Focus session started', icon: 'timer', tone: 'accent' },
  'session-saved': { label: 'Session saved', icon: 'folder', tone: 'accent' },
  'session-opened': { label: 'Session opened', icon: 'folder', tone: 'accent' },
  'time-up': { label: 'Daily time used up', icon: 'hourglass', tone: 'warn' },
  'time-reset': { label: "Today's time reset", icon: 'hourglass', tone: 'muted' },
};

let oldDays = null;

async function load() {
  let state, log;
  try {
    [state, log] = await Promise.all([send('getState'), send('getLog')]);
    $('#error').hidden = true;
  } catch (err) {
    $('#error').textContent = err.message;
    $('#error').hidden = false;
    return;
  }
  const s = state.settings;
  applyTheme(s.theme);
  setLanguage(s.language);
  mountSidebar('dashboard', state.version);
  $('#sidebar-status').innerHTML = statusPill(s.enabled);
  $('#status').innerHTML = statusPill(s.enabled);
  $('#enabled').checked = s.enabled;

  const { total, limit, stats } = state;
  const pct = limit === 0 ? 0 : Math.min(100, (total / limit) * 100);
  const barTone = limit && total > limit ? ' danger' : limit && total === limit ? ' warn' : '';
  $('#kpis').innerHTML = `
    <div class="card kpi"><div class="k">Current tabs</div>
      <div class="v">${total} <span class="of">/ ${limit === 0 ? '∞' : limit}</span></div>
      <div class="sub">${state.windowCount} window${state.windowCount === 1 ? '' : 's'}${state.popupWindowCount ? ` + ${state.popupWindowCount} pop-up` : ''}</div>
      <div class="progress${barTone}"><span style="width:${pct}%"></span></div></div>
    <div class="card kpi"><div class="k">Tabs blocked today</div><div class="v">${stats.today.blockedTabs}</div><div class="sub">${stats.total.blockedTabs} all time</div></div>
    <div class="card kpi"><div class="k">Windows blocked today</div><div class="v">${stats.today.blockedWindows}</div><div class="sub">${stats.total.blockedWindows} all time</div></div>
    <div class="card kpi"><div class="k">Limit hits today</div><div class="v">${stats.today.limitHits}</div><div class="sub">${stats.today.tabUnders || 0} tab-under${stats.today.tabUnders === 1 ? '' : 's'} stopped · ${stats.today.duplicates || 0} duplicate${stats.today.duplicates === 1 ? '' : 's'}</div></div>`;

  renderWeek(stats);
  renderSuggestions(log, state.rules);
  renderSaved(state.saved || []);
  renderTabCare(state);
  renderSessions(state.sessions || []);
  renderTime(state);

  // Protection summary
  const onOff = (v) => (v ? 'On' : 'Off');
  const trusted = state.rules.filter((r) => r.kind === 'trusted').length;
  const blocked = state.rules.filter((r) => r.kind === 'blocked').length;
  $('#protection').innerHTML = [
    ['Mode', MODE_LABELS[s.mode]],
    ['Status', state.pausedUntil ? `Paused until ${new Date(state.pausedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : s.enabled ? 'Active' : 'Off'],
    ['Profile', (state.profiles.find((p) => p.id === state.profileId) || { name: tr('Custom') }).name],
    ['Global tab limit', (limit === 0 ? 'Unlimited' : `${limit} tabs`) + (state.scheduleActive ? ' (schedule)' : '')],
    ['Tabs per window', s.windowTabLimit ? `${s.windowTabLimit} tabs` : 'No limit'],
    ['Focus hours', state.focusActive ? tr('Blocking until {0}', state.focusUntil || s.focus.end) : s.focus.enabled ? 'On (not now)' : 'Off'],
    ['When the limit is full', s.limitAction === 'oldest' ? 'Close my oldest tab' : 'Close the new tab'],
    ['Blocked categories', s.blockCategories.length ? s.blockCategories.map((c) => tr(CATEGORIES[c].label)).join(', ') : 'None'],
    ['Allow-list mode', s.allowList.enabled ? (s.allowList.sites.length === 1 ? tr('1 site allowed') : tr('{0} sites allowed', s.allowList.sites.length)) : 'Off'],
    ['Daily time limits', s.siteTime.enabled ? (s.siteTime.limits.length === 1 ? tr('1 limit') : tr('{0} limits', s.siteTime.limits.length)) : 'Off'],
    ['Quiet hours', s.quietHours.enabled ? `${s.quietHours.start}–${s.quietHours.end}` : 'Off'],
    ...(state.policyKeys && state.policyKeys.length ? [['Administrator policy', tr('{0} settings fixed', state.policyKeys.length)]] : []),
    ['Sleep idle tabs', s.sleepTabs.enabled ? `After ${s.sleepTabs.minutes} min` : 'Off'],
    ['Sync', s.syncSettings ? 'On' : 'Off'],
    ['Settings lock', state.lock.set ? 'PIN set' : 'Off'],
    ['Tab-under protection', onOff(s.tabUnderProtection)],
    ['Duplicate tabs', s.duplicateTabs ? 'Switch to open tab' : 'Allow'],
    ['New window protection', onOff(s.windowProtection)],
    ['New tab protection', onOff(s.tabProtection)],
    ['Redirect protection', onOff(s.redirectProtection)],
    ['Active tab protection', onOff(s.protectActiveTab)],
    ['Website rules', `${trusted} trusted · ${blocked} blocked`],
    ['Enhanced link detection', s.enhancedClickDetection ? 'On' : 'Off'],
  ]
    .map(([k, v]) => `<div class="line"><span>${k}</span><span>${escapeHtml(v)}</span></div>`)
    .join('') +
    (state.graceRemaining > 0
      ? `<div class="notice small" style="margin-top:8px">Starting up: restored tabs are being accepted for ${Math.ceil(state.graceRemaining / 1000)} more seconds.</div>`
      : '');

  // Windows
  const wins = state.windows.filter((w) => w.type === 'normal' || w.type === 'popup');
  $('#windows').innerHTML = wins.length
    ? wins
        .map(
          (w, i) => `<div class="win">${icon(w.type === 'popup' ? 'layers' : 'window')}
          <div><div style="font-weight:600">${w.type === 'popup' ? 'Pop-up window' : `Window ${i + 1}`}${w.focused ? ' <span class="pill pill-accent">focused</span>' : ''}${w.incognito ? ' <span class="pill">incognito</span>' : ''}</div>
          <div class="small muted">${w.pinned ? `${w.pinned} pinned` : 'no pinned tabs'}</div></div>
          <div class="n">${w.tabs}</div></div>`,
        )
        .join('')
    : `<div class="empty small">No browser windows</div>`;

  // Recent activity
  const recent = log.filter((e) => e.type !== 'system').slice(0, 8);
  $('#recent').innerHTML = recent.length
    ? recent
        .map((e) => {
          const m = ACTION_META[e.action] || { label: e.action, icon: 'info', tone: '' };
          return `<div class="event"><div class="ic ${m.tone}">${icon(m.icon)}</div>
            <div class="grow"><div class="what">${escapeHtml(m.label)}${e.sourceSite ? ` <span class="muted" style="font-weight:500">· from ${escapeHtml(e.sourceSite)}</span>` : ''}</div>
            <div class="url truncate" title="${escapeHtml(e.url)}">${escapeHtml(e.url || e.site || '')}</div>
            <div class="small muted">${escapeHtml(e.reason)}</div></div>
            <div class="when" title="${new Date(e.t).toLocaleString()}">${fmtAgo(e.t)}</div></div>`;
        })
        .join('')
    : `<div class="empty">${icon('shieldCheck')}<h3>Nothing blocked yet</h3><p>When a website opens unwanted tabs or windows, they will show up here.</p></div>`;

  // Top sources
  const counts = {};
  for (const e of log) {
    if ((e.action === 'closed' || e.action === 'closed-window') && e.sourceSite && e.sourceSite !== 'You') {
      counts[e.sourceSite] = (counts[e.sourceSite] || 0) + 1;
    }
  }
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const max = top.length ? top[0][1] : 1;
  $('#top').innerHTML = top.length
    ? top
        .map(
          ([site, n]) => `<div class="toprow"><div class="barwrap"><div class="small" style="font-weight:600;margin-bottom:4px">${escapeHtml(site)}</div>
          <div class="progress"><span style="width:${(n / max) * 100}%"></span></div></div><div class="n">${n}</div></div>`,
        )
        .join('')
    : `<div class="empty small">No blocked sources yet</div>`;

  // Restrictions
  const entries = Object.entries(state.restrictions);
  $('#restrictions-card').hidden = entries.length === 0;
  $('#restrictions').innerHTML = entries
    .map(
      ([site, r]) => `<div class="toprow"><div class="grow"><div style="font-weight:600">${escapeHtml(site)}</div><div class="small muted">${escapeHtml(r.reason)} · ${fmtRemaining(r.until)}</div></div>
      <button class="btn btn-sm" data-lift="${escapeHtml(site)}">Lift</button></div>`,
    )
    .join('');
}

function dayKeyOf(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 7-day bar chart: one series (blocked tabs + windows), hover tooltip, peak labelled. */
function renderWeek(stats) {
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - i);
    const h = (stats.history || {})[dayKeyOf(d)] || {};
    days.push({
      d,
      tabs: h.blockedTabs || 0,
      windows: h.blockedWindows || 0,
      unders: h.tabUnders || 0,
      total: (h.blockedTabs || 0) + (h.blockedWindows || 0),
    });
  }
  const max = Math.max(1, ...days.map((x) => x.total));
  const peak = days.reduce((a, b) => (b.total > a.total ? b : a), days[0]);
  const weekTotal = days.reduce((n, x) => n + x.total, 0);
  // The 7 days before, for comparison.
  let prevTotal = 0;
  for (let i = 13; i >= 7; i--) {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - i);
    const h = (stats.history || {})[dayKeyOf(d)] || {};
    prevTotal += (h.blockedTabs || 0) + (h.blockedWindows || 0);
  }
  $('#week-total').textContent = tr('{0} blocked this week · {1} the week before', weekTotal, prevTotal);
  const fmtDay = (d) => d.toLocaleDateString(undefined, { weekday: 'short' });
  const fmtFull = (d) => d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' });
  $('#week-chart').innerHTML = days
    .map((x) => {
      const h = x.total ? Math.max(4, (x.total / max) * 100) : 0;
      return `<div class="col" tabindex="0" aria-label="${fmtFull(x.d)}: ${x.total} blocked">
        <div class="tip"><b>${fmtFull(x.d)}</b><br>${x.tabs} tabs · ${x.windows} windows${x.unders ? ` · ${x.unders} tab-unders` : ''}</div>
        ${x === peak && x.total ? `<div class="peak">${x.total}</div>` : ''}
        <div class="bar${x.total ? '' : ' zero'}" style="height:${h}%"></div></div>`;
    })
    .join('');
  $('#week-chart').insertAdjacentHTML('afterend', '');
  let axis = $('#week-axis');
  if (!axis) {
    axis = document.createElement('div');
    axis.id = 'week-axis';
    axis.className = 'chart-x';
    axis.setAttribute('aria-hidden', 'true');
    $('#week-chart').after(axis);
  }
  axis.innerHTML = days.map((x, i) => `<span class="${i === 6 ? 'today' : ''}">${i === 6 ? 'Today' : fmtDay(x.d)}</span>`).join('');
  $('#week-table tbody').innerHTML = days.map((x) => `<tr><td>${fmtFull(x.d)}</td><td>${x.total}</td></tr>`).join('');
}

/** Destinations that unwanted tabs went to 3+ times, not already covered by a rule. */
function renderSuggestions(log, rules) {
  const counts = {};
  for (const e of log) {
    if ((e.action === 'closed' || e.action === 'closed-window') && e.type !== 'limit' && e.site && e.site !== e.sourceSite) {
      counts[e.site] = (counts[e.site] || 0) + 1;
    }
    if (e.action === 'restored' && e.site) counts[e.site] = (counts[e.site] || 0) + 1;
  }
  const covered = (site) => rules.some((r) => r.domain === site || site.endsWith('.' + r.domain));
  const list = Object.entries(counts)
    .filter(([site, n]) => n >= 3 && !covered(site))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);
  $('#suggest-card').hidden = list.length === 0;
  suggested = list.map(([site]) => site);
  $('#suggest').innerHTML = list
    .map(
      ([site, n]) => `<div class="toprow"><div class="grow"><div style="font-weight:600">${escapeHtml(site)}</div><div class="small muted">${n} unwanted tab${n === 1 ? '' : 's'}</div></div>
      <button class="btn btn-sm btn-danger" data-block="${escapeHtml(site)}">Block</button></div>`,
    )
    .join('');
}
let suggested = [];

function renderSaved(list) {
  $('#saved-clear').hidden = list.length === 0;
  const why = { limit: 'Closed by the tab limit', old: 'Old tab you closed', menu: 'Saved from the right-click menu', oldest: 'Closed to make room for a new tab', duplicate: 'Duplicate tab' };
  $('#saved-list').innerHTML = list.length
    ? list
        .map(
          (x) => `<div class="toprow"><div class="grow"><div style="font-weight:600" class="truncate">${escapeHtml(x.title || x.site)}</div>
          <div class="small muted truncate" title="${escapeHtml(x.url)}" data-no-i18n>${escapeHtml(x.url)}</div>
          <div class="small muted">${escapeHtml(tr(why[x.reason] || ''))} · ${fmtAgo(x.t)}</div></div>
          <button class="btn btn-sm btn-primary" data-open-saved="${escapeHtml(x.id)}">Open</button>
          <button class="btn btn-sm btn-ghost btn-icon" data-drop-saved="${escapeHtml(x.id)}" title="Remove" aria-label="Remove">✕</button></div>`,
        )
        .join('')
    : `<div class="empty small">Nothing saved. When the tab limit closes a link, it waits here so you can open it later.</div>`;
}

function renderSessions(list) {
  $('#session-list').innerHTML = list.length
    ? list
        .map(
          (x) => `<div class="toprow"><div class="grow"><div style="font-weight:600" class="truncate" data-no-i18n>${escapeHtml(x.name)}</div>
          <div class="small muted">${escapeHtml(tr('{0} tabs', x.count))} · ${fmtAgo(x.t)}</div>
          <div class="session-sites" data-no-i18n>${x.sites.map((s) => `<span class="pill">${escapeHtml(s)}</span>`).join('')}</div></div>
          <button class="btn btn-sm btn-primary" data-open-session="${escapeHtml(x.id)}">Open</button>
          <button class="btn btn-sm btn-ghost btn-icon" data-drop-session="${escapeHtml(x.id)}" title="Delete session" aria-label="Delete session">✕</button></div>`,
        )
        .join('')
    : `<div class="empty small">No sessions yet. Name the window you are working in and save it; open it again in one click later.</div>`;
}

function renderTime(state) {
  const tm = state.time;
  if (!tm || !tm.tracking) {
    $('#time-total').textContent = '';
    $('#time-sub').textContent = 'Off';
    $('#time-list').innerHTML = `<div class="empty small"><p>See which websites take your time. Only site names and minutes are kept, on this computer.</p>
      <button class="btn btn-sm btn-primary" id="time-on" style="margin-top:8px"><i data-icon="hourglass"></i>Track time spent</button></div>`;
    hydrateIcons($('#time-list'));
    return;
  }
  $('#time-sub').textContent = 'Websites on screen in the window you are using';
  $('#time-total').textContent = fmtDuration(tm.todayTotal);
  const max = tm.today.length ? tm.today[0].ms : 1;
  const left = (site) => {
    const l = tm.limits.find((x) => site === x.domain || x.domain.endsWith('.' + site) || site.endsWith('.' + x.domain));
    return l ? ` · ${tr('limit {0}', fmtDuration(l.minutes * 60000))}` : '';
  };
  const weekMs = tm.week.reduce((a, d) => a + d.ms, 0);
  $('#time-list').innerHTML =
    (tm.today.length
      ? tm.today
          .map(
            (x) => `<div class="toprow"><div class="barwrap"><div class="small" style="font-weight:600;margin-bottom:4px"><span data-no-i18n>${escapeHtml(x.site)}</span><span class="muted" style="font-weight:500">${escapeHtml(left(x.site))}</span></div>
          <div class="progress"><span style="width:${(x.ms / max) * 100}%"></span></div></div><div class="n">${escapeHtml(fmtDuration(x.ms))}</div></div>`,
          )
          .join('')
      : `<div class="empty small">Nothing yet today.</div>`) +
    `<div class="time-week">${escapeHtml(tr('This week: {0}', fmtDuration(weekMs)))}${tm.weekTop[0] ? ' · ' + escapeHtml(tr('most on {0}', tm.weekTop[0].site)) : ''}</div>`;
}

async function renderTabCare(state) {
  $('#dup-status').textContent = state.duplicates ? tr('{0} duplicate tabs are open.', state.duplicates) : tr('No duplicate tabs.');
  $('#close-dups').disabled = !state.duplicates;
  $('#group-row').hidden = !state.groupsSupported;
  if (oldDays === null) oldDays = state.settings.oldTabDays;
  $('#old-days').value = String(oldDays);
  if (!$('#old-days').value) $('#old-days').value = '7';
  $('#sleep-status').textContent = state.sleeping
    ? tr('{0} tabs are asleep (unloaded to save memory).', state.sleeping)
    : state.settings.sleepTabs.enabled
      ? tr('Idle tabs sleep after {0} min.', state.settings.sleepTabs.minutes)
      : 'Sleeping tabs are unloaded to save memory and reload when you click them.';
  let tabs = [];
  try {
    tabs = await send('getOldTabs', { days: oldDays });
  } catch {
    tabs = [];
  }
  oldTabIds = tabs.map((x) => x.id);
  $('#old-close-all').hidden = tabs.length === 0;
  $('#old-sub').textContent = tr('Tabs you haven\'t used for {0}+ days', oldDays);
  $('#old-list').innerHTML = tabs.length
    ? tabs
        .slice(0, 12)
        .map(
          (x) => `<div class="toprow"><div class="grow"><div style="font-weight:600" class="truncate">${escapeHtml(x.title || x.url)}</div>
          <div class="small muted">${escapeHtml(tr('Last used {0}', fmtAgo(x.lastAccessed)))}${x.discarded ? ' · ' + escapeHtml(tr('asleep')) : ''}</div></div>
          <button class="btn btn-sm" data-close-tab="${x.id}">Close</button></div>`,
        )
        .join('') + (tabs.length > 12 ? `<div class="small muted" style="padding-top:8px">${escapeHtml(tr('and {0} more', tabs.length - 12))}</div>` : '')
    : `<div class="empty small">No old tabs. Nice and tidy.</div>`;
}
let oldTabIds = [];

async function run(fn, message) {
  try {
    const r = await fn();
    if (message) toast(typeof message === 'function' ? message(r) : message);
  } catch (err) {
    toast(err.message, true);
  }
  load();
}

$('#saved').addEventListener('click', async (e) => {
  const open = e.target.closest('[data-open-saved]');
  const drop = e.target.closest('[data-drop-saved]');
  if (open) run(() => send('openSaved', { id: open.dataset.openSaved }), 'Opened');
  else if (drop) run(() => send('removeSaved', { id: drop.dataset.dropSaved }));
  else if (e.target.closest('#saved-clear')) {
    const ok = await confirmDialog({ title: 'Clear saved links?', message: 'All saved links are removed from the list.', confirm: 'Clear all', danger: true });
    if (ok) run(() => send('clearSaved'), 'Saved links cleared');
  }
});

$('#tab-care').addEventListener('click', async (e) => {
  const one = e.target.closest('[data-close-tab]');
  if (one) run(() => send('closeTabs', { ids: [Number(one.dataset.closeTab)] }), 'Closed. The link is in Saved for later.');
  else if (e.target.closest('#old-close-all')) {
    const ok = await confirmDialog({
      title: tr('Close {0} old tabs?', oldTabIds.length),
      message: 'Their links are kept in Saved for later, so you can open them again.',
      confirm: 'Close all',
      danger: true,
    });
    if (ok) run(() => send('closeTabs', { ids: oldTabIds }), (n) => tr('Closed {0} tabs', n));
  } else if (e.target.closest('#sleep-now')) {
    run(() => send('sleepNow'), (n) => (n ? tr('{0} tabs are asleep now', n) : tr('No tabs could be put to sleep')));
  } else if (e.target.closest('#close-dups')) {
    run(() => send('closeDuplicates'), (n) => (n ? tr('Closed {0} duplicate tabs', n) : tr('No duplicate tabs.')));
  } else if (e.target.closest('#group-now')) {
    run(() => send('groupTabs'), (n) => (n ? tr('Grouped {0} tabs by site', n) : tr('Nothing to group: no site has 2 or more tabs in a window.')));
  } else if (e.target.closest('#ungroup-now')) {
    run(() => send('ungroupTabs'), 'Tab groups removed');
  }
});

$('#session-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('#session-name').value.trim();
  const close = $('#session-close').checked;
  // The Overview tab itself is not a web page, so it is never part of the session.
  run(async () => {
    const win = await chrome.windows.getCurrent();
    const r = await send('saveSession', { name, windowId: win.id, close });
    $('#session-name').value = '';
    $('#session-close').checked = false;
    return r;
  }, (r) => tr('Saved {0} tabs as "{1}"', r.count, r.name));
});
$('#session-list').addEventListener('click', async (e) => {
  const open = e.target.closest('[data-open-session]');
  const drop = e.target.closest('[data-drop-session]');
  if (open) run(() => send('openSession', { id: open.dataset.openSession }), (r) => tr('Opened "{0}" in a new window', r.name));
  else if (drop) {
    const ok = await confirmDialog({ title: 'Delete this session?', message: 'Its saved links are removed. Open tabs are not touched.', confirm: 'Delete', danger: true });
    if (ok) run(() => send('deleteSession', { id: drop.dataset.dropSession }), 'Session deleted');
  }
});
$('#time-card').addEventListener('click', (e) => {
  if (e.target.closest('#time-on')) run(() => send('setSettings', { trackTime: true }), 'Time tracking on');
});

$('#old-days').addEventListener('change', (e) => {
  oldDays = Number(e.target.value);
  load();
});

$('#suggest-card').addEventListener('click', async (e) => {
  const one = e.target.closest('[data-block]');
  const all = e.target.closest('#block-all');
  if (!one && !all) return;
  const sites = one ? [one.dataset.block] : suggested;
  const ok = await confirmDialog({
    title: sites.length === 1 ? `Block ${sites[0]}?` : `Block ${sites.length} sites?`,
    message: 'Pages on these sites will not load and anything they open will be closed. You can undo this in Settings → Website rules.',
    confirm: 'Block',
    danger: true,
  });
  if (!ok) return;
  try {
    await send('blockSites', { sites });
    toast(sites.length === 1 ? `${sites[0]} blocked` : `${sites.length} sites blocked`);
  } catch (err) {
    toast(err.message, true);
  }
  load();
});

$('#enabled').addEventListener('change', async (e) => {
  try {
    await send('setSettings', { enabled: e.target.checked });
    toast(e.target.checked ? 'Protection on' : 'Protection off');
  } catch (err) {
    toast(err.message, true);
  }
  load();
});

$('#restrictions').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-lift]');
  if (!b) return;
  try {
    await send('liftRestriction', { site: b.dataset.lift });
    toast('Restriction lifted');
  } catch (err) {
    toast(err.message, true);
  }
  load();
});

onStorageChange(load);
chrome.tabs.onCreated.addListener(() => setTimeout(load, 400));
chrome.tabs.onRemoved.addListener(() => setTimeout(load, 400));
setInterval(load, 30000); // keep "x min ago" and restriction timers fresh
load();
