import {
  $, $$, send, hydrateIcons, applyTheme, toast, confirmDialog, mountSidebar, statusPill,
  escapeHtml, fmtRemaining, limitLabel, onStorageChange, setLanguage, tr, promptDialog, fmtAgo, codeDialog, icon,
} from './ui/ui.js';
import { CATEGORIES, CATEGORY_IDS } from './rules/site-blocks.js';
import { isPolicyControlled } from './rules/policy.js';
import { fmtDuration } from './rules/site-time.js';

const PRESETS = [3, 5, 10, 15, 20, 0];
const INTENT_REQUEST = { permissions: ['scripting'], origins: ['http://*/*', 'https://*/*'] };
let state = null;

hydrateIcons();
mountSidebar(location.hash === '#rules' ? 'rules' : 'settings');
window.addEventListener('hashchange', () => mountSidebar(location.hash === '#rules' ? 'rules' : 'settings', state && state.version));

const get = (obj, path) => path.split('.').reduce((o, k) => (o ? o[k] : undefined), obj);
const patchFor = (path, value) => {
  const [a, b] = path.split('.');
  return b ? { [a]: { [b]: value } } : { [a]: value };
};

async function load() {
  try {
    state = await send('getState');
    $('#error').hidden = true;
  } catch (err) {
    $('#error').textContent = err.message;
    $('#error').hidden = false;
    return;
  }
  render();
}

function render() {
  const s = state.settings;
  applyTheme(s.theme);
  setLanguage(s.language);
  mountSidebar(location.hash === '#rules' ? 'rules' : 'settings', state.version);
  $('#sidebar-status').innerHTML = statusPill(s.enabled);

  for (const el of $$('[data-setting]')) {
    const v = get(s, el.dataset.setting);
    if (el.type === 'checkbox') el.checked = !!v;
    else {
      // A saved value that is not one of the choices (e.g. a limit set elsewhere) still shows.
      if (el.tagName === 'SELECT' && v != null && !Array.from(el.options).some((o) => o.value === String(v))) el.add(new Option(String(v), String(v)));
      el.value = String(v);
    }
  }
  $('.sub-settings').classList.toggle('disabled', !s.notifications.enabled);

  for (const b of $$('#modes .mode')) {
    b.setAttribute('aria-checked', String(b.dataset.mode === s.mode));
    b.tabIndex = b.dataset.mode === s.mode ? 0 : -1; // one tab stop; arrow keys move inside the group
  }

  const limit = s.tabLimit;
  $('#limit-chips').innerHTML =
    PRESETS.map((n) => `<button type="button" class="chip" data-limit="${n}" aria-pressed="${n === limit}">${n === 0 ? 'Unlimited' : n}</button>`).join('') +
    (PRESETS.includes(limit) ? '' : `<button type="button" class="chip" data-limit="${limit}" aria-pressed="true">${limit} (custom)</button>`);

  for (const b of $$('#theme button')) b.setAttribute('aria-pressed', String(b.dataset.themeChoice === s.theme));

  // Enhanced link detection
  const on = s.enhancedClickDetection && state.enhancedGranted;
  $('#enh-pill').textContent = on ? 'On' : 'Off';
  $('#enh-pill').className = 'pill ' + (on ? 'pill-ok' : '');
  $('#enh-btn').textContent = on ? 'Turn off' : 'Grant access & enable';

  // Schedule
  const sc = s.schedule;
  $('#sched-fields').classList.toggle('disabled', !sc.enabled);
  $('#sched-days').innerHTML = DAY_ORDER.map(
    (d) => `<button type="button" class="chip" data-day="${d}" aria-pressed="${sc.days.includes(d)}">${DAY_NAMES[d]}</button>`,
  ).join('');
  $('#sched-pill').textContent = state.scheduleActive ? 'Active now' : 'Inactive';
  $('#sched-pill').className = 'pill ' + (state.scheduleActive ? 'pill-ok' : '');
  $('#sched-desc').textContent = sc.enabled
    ? `Limit ${limitLabel(sc.tabLimit)} on ${sc.days.length ? sc.days.map((d) => DAY_NAMES[d]).join(', ') : 'no days'}, ${sc.start}–${sc.end}. Otherwise ${limitLabel(s.tabLimit)}.`
    : 'Off — the global tab limit always applies.';

  $('#auto-open-row').classList.toggle('disabled', !s.savedTabs.enabled);

  // Focus hours
  const f = s.focus;
  $('#focus-fields').classList.toggle('disabled', !f.enabled);
  $('#focus-days').innerHTML = DAY_ORDER.map(
    (d) => `<button type="button" class="chip" data-focus-day="${d}" aria-pressed="${f.days.includes(d)}">${DAY_NAMES[d]}</button>`,
  ).join('');
  $('#focus-pill').textContent = state.focusActive ? 'Blocking now' : 'Inactive';
  $('#focus-pill').className = 'pill ' + (state.focusActive ? 'pill-ok' : '');
  $('#focus-desc').textContent = !f.enabled
    ? 'Off.'
    : f.sites.length
      ? tr('{0} sites blocked on {1}, {2}–{3}.', f.sites.length, f.days.map((d) => DAY_NAMES[d]).join(', ') || tr('no days'), f.start, f.end)
      : 'Add the sites to block below.';
  $('#focus-sites').innerHTML = f.sites.length
    ? f.sites.map((d) => `<button type="button" class="chip" data-focus-remove="${escapeHtml(d)}" title="Remove" data-no-i18n>${escapeHtml(d)} <span aria-hidden="true">✕</span></button>`).join('')
    : `<span class="small muted">No sites yet.</span>`;
  const ideas = FOCUS_IDEAS.filter((d) => !f.sites.includes(d));
  $('#focus-suggest').innerHTML = ideas.length
    ? `<span>${escapeHtml(tr('Quick add:'))}</span>` + ideas.map((d) => `<button type="button" data-focus-add="${d}" data-no-i18n>+ ${d}</button>`).join('')
    : '';

  // Private windows
  $('#incog-pill').textContent = state.incognitoAllowed ? 'Yes' : 'No';
  $('#incog-pill').className = 'pill ' + (state.incognitoAllowed ? 'pill-ok' : '');
  $('#incog-desc').textContent = state.incognitoAllowed
    ? 'TabShield can see private windows.'
    : 'To use it in private windows, open the extension details and turn on "Allow in Incognito".';

  // Sync
  $('#sync-pill').textContent = s.syncSettings ? 'On' : 'Off';
  $('#sync-pill').className = 'pill ' + (s.syncSettings ? 'pill-ok' : '');
  $('#sync-now').hidden = !s.syncSettings;
  const sy = state.sync || {};
  $('#sync-status').textContent = !s.syncSettings
    ? ''
    : sy.error
      ? tr('Sync problem: {0}', sy.error)
      : sy.lastAt
        ? tr('Last synced {0}.', fmtAgo(sy.lastAt))
        : 'Not synced yet.';

  // Quiet hours
  const q = s.quietHours;
  $('#quiet-fields').classList.toggle('disabled', !q.enabled);
  $('#quiet-pill').textContent = q.enabled ? `${q.start}–${q.end}` : 'Off';
  $('#quiet-pill').className = 'pill ' + (q.enabled ? 'pill-ok' : '');

  renderBlocking();
  renderTime();
  renderPolicy();
  renderLock();
  renderProfiles();
  renderRules();
  renderExceptions();
  renderShortcuts();
}

function renderBlocking() {
  const s = state.settings;
  const managed = isPolicyControlled(state.policyKeys, 'blockCategories');
  $('#cat-grid').innerHTML = CATEGORY_IDS.map((id) => {
    const c = CATEGORIES[id];
    const on = s.blockCategories.includes(id);
    return `<button type="button" class="cat" data-cat="${id}" aria-pressed="${on}" ${managed ? 'disabled' : ''} title="${escapeHtml(c.sites.join(', '))}">
      <span class="cat-name">${escapeHtml(tr(c.label))}</span><span class="cat-sites" data-no-i18n>${escapeHtml(c.sites.slice(0, 4).join(', '))}…</span>
      <span class="small muted">${escapeHtml(tr('{0} sites', c.sites.length))}${on ? ' · ' + escapeHtml(tr('Blocked')) : ''}</span></button>`;
  }).join('');
  const a = s.allowList;
  $('#allow-pill').textContent = a.enabled ? (a.sites.length === 1 ? tr('1 site allowed') : tr('{0} sites allowed', a.sites.length)) : 'Off';
  $('#allow-pill').className = 'pill ' + (a.enabled ? 'pill-warn' : '');
  $('#allow-sites').innerHTML = a.sites.length
    ? a.sites.map((d) => `<button type="button" class="chip" data-allow-remove="${escapeHtml(d)}" title="Remove" data-no-i18n>${escapeHtml(d)} <span aria-hidden="true">✕</span></button>`).join('')
    : `<span class="small muted">No sites yet.</span>`;
}

function renderTime() {
  const s = state.settings;
  const st = s.siteTime;
  const tm = state.time || { limits: [] };
  $('#time-pill').textContent = st.enabled ? (st.limits.length === 1 ? tr('1 limit') : tr('{0} limits', st.limits.length)) : 'Off';
  $('#time-pill').className = 'pill ' + (st.enabled ? 'pill-ok' : '');
  $('#time-limits').innerHTML = tm.limits.length
    ? tm.limits
        .map((l) => {
          const pct = Math.min(100, Math.round((l.usedMs / (l.minutes * 60000)) * 100));
          const over = l.usedMs >= l.minutes * 60000;
          return `<div class="tl${over ? ' over' : ''}"><span class="tl-site" data-no-i18n>${escapeHtml(l.domain)}</span>
            <span class="tl-bar" role="progressbar" aria-label="${escapeHtml(l.domain)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></span>
            <span class="tl-num">${escapeHtml(tr('{0} of {1} today', fmtDuration(l.usedMs), fmtDuration(l.minutes * 60000)))}${over ? ' · ' + escapeHtml(tr('Blocked until tomorrow')) : ''}</span>
            <button class="btn btn-sm btn-ghost btn-icon" data-time-remove="${escapeHtml(l.domain)}" title="Remove limit" aria-label="Remove limit">✕</button></div>`;
        })
        .join('')
    : `<div class="small muted">No limits yet. Example: youtube.com, 30 min a day.</div>`;
  $('#time-form').classList.toggle('disabled', isPolicyControlled(state.policyKeys, 'siteTime.limits'));
}

/** Settings fixed by an administrator: disabled, with a note. */
function renderPolicy() {
  const keys = state.policyKeys || [];
  $('#policy-box').hidden = !keys.length;
  // Controls that are not plain data-setting fields.
  const lockAll = (sel, path) => {
    for (const el of $$(sel)) el.disabled = isPolicyControlled(keys, path);
  };
  lockAll('#limit-chips button, #custom-form input, #custom-form button', 'tabLimit');
  lockAll('#modes .mode', 'mode');
  lockAll('#theme button', 'theme');
  lockAll('#sched-days button', 'schedule.days');
  lockAll('#focus-days button', 'focus.days');
  lockAll('#focus-form input, #focus-form button, #focus-sites button, #focus-suggest button', 'focus.sites');
  lockAll('#allow-form input, #allow-form button, #allow-sites button', 'allowList.sites');
  lockAll('#time-limits button', 'siteTime.limits');
  for (const el of $$('[data-setting]')) {
    const managed = isPolicyControlled(keys, el.dataset.setting);
    el.disabled = managed;
    const row = el.closest('.setting');
    const name = row && row.querySelector('.name');
    if (!name) continue;
    const has = name.querySelector('.policy-lock');
    if (managed && !has) name.insertAdjacentHTML('beforeend', ` <span class="pill policy-lock">${icon('building')}${escapeHtml(tr('Set by your administrator'))}</span>`);
    else if (!managed && has) has.remove();
  }
}

const FOCUS_IDEAS = ['youtube.com', 'facebook.com', 'instagram.com', 'x.com', 'reddit.com', 'netflix.com'];

function renderProfiles() {
  $('#profile-list').innerHTML = state.profiles
    .map(
      (p) => `<div class="profile"><div class="grow"><div class="pname">${escapeHtml(p.name)} ${p.id === state.profileId ? '<span class="pill pill-ok">Active</span>' : ''}${p.builtin ? '' : ' <span class="pill">Yours</span>'}</div>
      <div class="small muted">${escapeHtml(describeProfile(p.patch))}</div></div>
      ${p.id === state.profileId ? '<button class="btn btn-sm" data-clear-profile>Turn off</button>' : `<button class="btn btn-sm" data-apply-profile="${escapeHtml(p.id)}">Use</button>`}
      ${p.builtin ? '' : `<button class="btn btn-sm btn-ghost btn-icon" data-delete-profile="${escapeHtml(p.id)}" title="Delete profile" aria-label="Delete profile">✕</button>`}</div>`,
    )
    .join('');
}

function describeProfile(patch) {
  const parts = [];
  if (patch.tabLimit !== undefined) parts.push(patch.tabLimit === 0 ? tr('No tab limit') : tr('{0} tabs', patch.tabLimit));
  if (patch.windowTabLimit) parts.push(tr('{0} per window', patch.windowTabLimit));
  if (patch.mode) parts.push(tr(patch.mode[0].toUpperCase() + patch.mode.slice(1)));
  if (patch.enforceOnUserTabs) parts.push(tr('limits your own tabs'));
  if (patch.focus && patch.focus.enabled) parts.push(tr('focus hours on'));
  if (patch.sleepTabs && patch.sleepTabs.enabled) parts.push(tr('sleeps idle tabs'));
  return parts.join(' · ');
}

function renderLock() {
  const l = state.lock;
  $('#lock-pill').textContent = !l.set ? 'Not set' : l.unlocked ? 'Unlocked' : 'Locked';
  $('#lock-pill').className = 'pill ' + (!l.set ? '' : l.unlocked ? 'pill-warn' : 'pill-ok');
  $('#lock-desc').textContent = !l.set
    ? 'Anyone using this computer can change settings.'
    : (l.unlocked ? tr('Unlocked for now. It locks again 10 minutes after unlocking, or click "Lock now".') : tr('Locked. Changing anything asks for the PIN.')) +
      ' ' +
      (l.hasRecovery ? tr('A recovery code was given when the PIN was set.') : tr('This PIN has no recovery code. Change the PIN to get one.'));
  $('#lock-actions').innerHTML = !l.set
    ? `<button class="btn btn-primary" data-lock="set"><i data-icon="key"></i>Set a PIN</button>`
    : `<button class="btn btn-sm" data-lock="change">Change PIN</button>
       ${l.unlocked ? '<button class="btn btn-sm" data-lock="now">Lock now</button>' : ''}
       <button class="btn btn-sm btn-danger" data-lock="remove">Remove PIN</button>`;
  hydrateIcons($('#lock-actions'));
}

async function askNewPin() {
  const pin = await promptDialog({ title: 'Choose a PIN', message: 'At least 4 characters. You need it to change settings.', label: 'New PIN', type: 'password', confirm: 'Next' });
  if (pin === null) return null;
  const again = await promptDialog({ title: 'Repeat the PIN', label: 'New PIN again', type: 'password', confirm: 'Set PIN' });
  if (again === null) return null;
  if (again !== pin) {
    toast('The two PINs are different. Nothing changed.', true);
    return null;
  }
  return pin;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

async function renderShortcuts() {
  const labels = { _execute_action: 'Open the TabShield pop-up' };
  try {
    const cmds = await chrome.commands.getAll();
    $('#shortcut-list').innerHTML = cmds
      .map(
        (c) => `<div class="shortcut"><span>${escapeHtml(labels[c.name] || c.description)}</span>${c.shortcut ? `<kbd>${escapeHtml(c.shortcut)}</kbd>` : '<span class="muted small">Not set</span>'}</div>`,
      )
      .join('');
  } catch {
    $('#shortcut-list').innerHTML = '<div class="muted small">Shortcuts are unavailable in this browser.</div>';
  }
}

function ruleKindPill(r) {
  if (r.kind === 'trusted') return '<span class="pill pill-ok">Trusted</span>';
  if (r.kind === 'blocked') return '<span class="pill pill-danger">Blocked</span>';
  return '<span class="pill pill-warn">Custom</span>';
}

function rulePerms(r) {
  const p = [];
  if (r.kind === 'trusted') {
    p.push(r.allowTabs ? 'Tabs' : 'No tabs', r.allowWindows ? 'Windows' : 'No windows');
    if (r.bypassLimit) p.push('Ignores limit');
  }
  if (r.kind === 'blocked') p.push('Pages blocked');
  if (r.maxTabs !== null && r.maxTabs !== undefined) p.push(`Max ${r.maxTabs} tab${r.maxTabs === 1 ? '' : 's'}`);
  if (r.maxPerHour) p.push(`${r.maxPerHour} new per hour`);
  if (r.mode) p.push(`${r.mode[0].toUpperCase()}${r.mode.slice(1)} mode`);
  return `<span class="perm">${p.map((x) => `<span class="pill">${escapeHtml(x)}</span>`).join('')}</span>`;
}

function renderRules() {
  const rules = [...state.rules].sort((a, b) => a.domain.localeCompare(b.domain));
  $('#rules-body').innerHTML = rules.length
    ? rules
        .map(
          (r) => `<tr>
        <td><div style="font-weight:600">${escapeHtml(r.domain)}</div><div class="small muted">${r.includeSubdomains ? 'and all subdomains' : 'this host only'}</div></td>
        <td>${ruleKindPill(r)}</td>
        <td>${rulePerms(r)}</td>
        <td class="small">${r.expiresAt ? escapeHtml(fmtRemaining(r.expiresAt)) : '<span class="muted">Never</span>'}</td>
        <td style="text-align:right"><div class="rule-acts">
          <button class="btn btn-sm btn-ghost" data-edit-rule="${escapeHtml(r.id)}" title="Edit rule" aria-label="Edit rule for ${escapeHtml(r.domain)}"><i data-icon="sliders"></i>Edit</button>
          <button class="btn btn-sm btn-ghost btn-icon" data-remove="${escapeHtml(r.id)}" title="Remove rule" aria-label="Remove rule for ${escapeHtml(r.domain)}">✕</button></div></td>
      </tr>`,
        )
        .join('')
    : `<tr><td colspan="5"><div class="empty"><h3>No website rules yet</h3><p>Add trusted sites like <span class="mono">youtube.com</span>, or block sites that keep opening ads.</p></div></td></tr>`;
  hydrateIcons($('#rules-body'));
  // The rule being edited was removed (here or on another page): leave edit mode.
  if (editingRule && !state.rules.some((r) => r.id === editingRule.id)) return stopEditRule();
  for (const row of $$('#rules-body tr')) row.classList.toggle('editing', !!editingRule && !!row.querySelector(`[data-edit-rule="${CSS.escape(editingRule.id)}"]`));
}

// ---- edit an existing rule: the form above the table is reused ----------------------
let editingRule = null;

/** The "Keep current (…)" duration choice exists only while editing a temporary rule. */
function setKeepOption(label) {
  const sel = $('#r-duration');
  const old = sel.querySelector('option[value="keep"]');
  if (old) old.remove();
  if (label) sel.insertBefore(new Option(label, 'keep'), sel.firstChild);
}

function refreshRuleSelects() {
  for (const id of ['#r-kind', '#r-mode', '#r-duration']) $(id).dispatchEvent(new Event('change'));
}

function startEditRule(rule) {
  editingRule = rule;
  $('#r-domain').value = rule.domain;
  $('#r-kind').value = rule.kind;
  $('#r-mode').value = rule.mode || '';
  $('#r-max').value = rule.maxTabs === null || rule.maxTabs === undefined ? '' : String(rule.maxTabs);
  $('#r-rate').value = rule.maxPerHour ? String(rule.maxPerHour) : '';
  $('#r-sub').checked = rule.includeSubdomains;
  $('#r-tabs').checked = rule.kind !== 'trusted' || rule.allowTabs;
  $('#r-windows').checked = rule.kind !== 'trusted' || rule.allowWindows;
  $('#r-bypass').checked = rule.kind === 'trusted' && rule.bypassLimit;
  // A temporary rule keeps its end time unless you pick another duration.
  setKeepOption(rule.expiresAt ? tr('Keep current ({0})', fmtRemaining(rule.expiresAt)) : '');
  $('#r-duration').value = rule.expiresAt ? 'keep' : '';
  refreshRuleSelects();
  syncRuleForm();
  $('#rule-form').classList.add('editing');
  $('#rule-editing').hidden = false;
  $('#rule-editing-text').textContent = tr('Editing the rule for {0}. Change what you need and click "Save changes".', rule.domain);
  $('#rule-submit').innerHTML = `${icon('check')}<span>${escapeHtml(tr('Save changes'))}</span>`;
  $('#rule-cancel').hidden = false;
  renderRules();
  $('#rule-editing').scrollIntoView({ behavior: 'smooth', block: 'center' });
  $('#r-domain').focus({ preventScroll: true });
}

function stopEditRule() {
  if (!editingRule) return;
  editingRule = null;
  $('#rule-form').reset();
  setKeepOption('');
  $('#r-duration').value = '';
  refreshRuleSelects();
  syncRuleForm();
  $('#rule-form').classList.remove('editing');
  $('#rule-editing').hidden = true;
  $('#rule-submit').innerHTML = `${icon('plus')}<span>${escapeHtml(tr('Add rule'))}</span>`;
  $('#rule-cancel').hidden = true;
  if (state) renderRules();
}

function renderExceptions() {
  const temp = state.rules.filter((r) => r.expiresAt);
  const restr = Object.entries(state.restrictions);
  const rows = [
    ...temp.map(
      (r) => `<div class="exc"><span class="pill ${r.kind === 'blocked' ? 'pill-danger' : 'pill-ok'}">${r.kind === 'trusted' ? 'Allowed' : r.kind === 'blocked' ? 'Blocked' : 'Limited'}</span>
      <div class="grow"><b>${escapeHtml(r.domain)}</b> <span class="muted small">· ${escapeHtml(fmtRemaining(r.expiresAt))}</span></div>
      <button class="btn btn-sm" data-remove="${escapeHtml(r.id)}">End now</button></div>`,
    ),
    ...restr.map(
      ([site, x]) => `<div class="exc"><span class="pill pill-warn">Restricted</span>
      <div class="grow"><b>${escapeHtml(site)}</b> <span class="muted small">· ${escapeHtml(x.reason)} · ${escapeHtml(fmtRemaining(x.until))}</span></div>
      <button class="btn btn-sm" data-lift="${escapeHtml(site)}">Lift</button></div>`,
    ),
  ];
  $('#exceptions-list').innerHTML = rows.length
    ? rows.join('')
    : `<div class="empty small">No temporary exceptions. Use "Allow this website" in the toolbar pop-up to allow a site for an hour.</div>`;
}

async function save(patch, message = 'Saved') {
  try {
    await send('setSettings', patch);
    toast(message);
  } catch (err) {
    toast(err.message, true);
  }
  await load();
}

// Generic bindings
document.addEventListener('change', async (e) => {
  const el = e.target.closest('[data-setting]');
  if (!el) return;
  const value = el.type === 'checkbox' ? el.checked : el.dataset.type === 'number' ? Number(el.value) : el.value;
  // Allow-list mode with an empty list would block every website: ask first.
  if (el.dataset.setting === 'allowList.enabled' && value && !state.settings.allowList.sites.length) {
    const ok = await confirmDialog({
      title: 'Block every website?',
      message: 'Your allow-list is empty, so every website will be blocked until you add the sites that may open.',
      confirm: 'Turn on',
      danger: true,
    });
    if (!ok) {
      el.checked = false;
      return;
    }
  }
  save(patchFor(el.dataset.setting, value));
});

// Block sites: categories + allow-list
$('#cat-grid').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cat]');
  if (!b || b.disabled) return;
  const id = b.dataset.cat;
  const cur = state.settings.blockCategories;
  const on = !cur.includes(id);
  save({ blockCategories: on ? [...cur, id] : cur.filter((x) => x !== id) }, tr(on ? '{0}: blocked' : '{0}: allowed again', tr(CATEGORIES[id].label)));
});
$('#allow-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('#allow-site').value.trim();
  if (!v) return;
  $('#allow-site').value = '';
  save({ allowList: { sites: [...state.settings.allowList.sites, v] } }, tr('{0} added to the allow-list', v));
});
$('#allow-sites').addEventListener('click', (e) => {
  const b = e.target.closest('[data-allow-remove]');
  if (b) save({ allowList: { sites: state.settings.allowList.sites.filter((d) => d !== b.dataset.allowRemove) } }, 'Removed');
});

// Daily time limits
$('#time-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('#time-site').value.trim();
  if (!v) return;
  const minutes = Number($('#time-min').value);
  const before = state.settings.siteTime.limits.length;
  // The new entry goes first: for the same site it replaces the old minutes.
  const limits = [{ domain: v, minutes }, ...state.settings.siteTime.limits];
  $('#time-site').value = '';
  const patch = { siteTime: { limits } };
  if (!before && !state.settings.siteTime.enabled) patch.siteTime.enabled = true; // first limit turns them on
  save(patch, tr('{0}: {1} a day', v, fmtDuration(minutes * 60000)));
});
$('#time-limits').addEventListener('click', (e) => {
  const b = e.target.closest('[data-time-remove]');
  if (b) save({ siteTime: { limits: state.settings.siteTime.limits.filter((l) => l.domain !== b.dataset.timeRemove) } }, 'Limit removed');
});
$('#time-reset').addEventListener('click', async () => {
  const ok = await confirmDialog({ title: "Reset today's time?", message: 'Time spent today is forgotten for every site, and sites blocked by a daily limit open again.', confirm: 'Reset' });
  if (!ok) return;
  try {
    await send('clearTimeToday');
    toast("Today's time reset");
  } catch (err) {
    toast(err.message, true);
  }
  load();
});

$('#modes').addEventListener('click', (e) => {
  const b = e.target.closest('[data-mode]');
  if (b) save({ mode: b.dataset.mode }, `${b.querySelector('.mode-head').textContent.replace('Default', '').trim()} mode`);
});

$('#limit-chips').addEventListener('click', (e) => {
  const b = e.target.closest('[data-limit]');
  if (b) save({ tabLimit: Number(b.dataset.limit) }, `Tab limit: ${limitLabel(Number(b.dataset.limit))}`);
});

$('#custom-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const n = Number($('#custom').value);
  if (!Number.isInteger(n) || n < 1 || n > 500) return toast('Enter a whole number from 1 to 500', true);
  $('#custom').value = '';
  save({ tabLimit: n }, `Tab limit: ${n}`);
});

$('#theme').addEventListener('click', (e) => {
  const b = e.target.closest('[data-theme-choice]');
  if (!b) return;
  applyTheme(b.dataset.themeChoice);
  save({ theme: b.dataset.themeChoice }, 'Theme updated');
});

$('#open-popups').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://settings/content/popups' }));

$('#enh-btn').addEventListener('click', async () => {
  const on = state.settings.enhancedClickDetection && state.enhancedGranted;
  try {
    if (on) {
      await send('syncIntent', { enabled: false });
      await chrome.permissions.remove(INTENT_REQUEST).catch(() => {});
      toast('Enhanced link detection off');
    } else {
      // Must be called directly from the click handler (user gesture).
      const granted = await chrome.permissions.request(INTENT_REQUEST);
      if (!granted) {
        toast('Access was not granted — nothing changed', true);
        return;
      }
      await send('syncIntent', { enabled: true });
      toast('Enhanced link detection on. Reload open pages to use it there.');
    }
  } catch (err) {
    toast(err.message, true);
  }
  load();
});

// Rule form
function syncRuleForm() {
  const kind = $('#r-kind').value;
  for (const el of $$('.trusted-only')) el.hidden = kind !== 'trusted';
  $('#r-max-field').hidden = kind === 'blocked';
  $('#r-rate-field').hidden = kind === 'blocked';
  $('#r-mode-field').hidden = kind === 'blocked';
  $('#r-max').placeholder = kind === 'limited' && !$('#r-mode').value && !$('#r-rate').value ? '3' : 'No cap';
}
$('#r-kind').addEventListener('change', syncRuleForm);
$('#r-mode').addEventListener('change', syncRuleForm);
$('#r-rate').addEventListener('input', syncRuleForm);
syncRuleForm();

$('#rule-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const kind = $('#r-kind').value;
  const keep = $('#r-duration').value === 'keep';
  const minutes = keep ? 0 : Number($('#r-duration').value) || 0;
  const maxRaw = $('#r-max').value.trim();
  const editing = editingRule;
  const rule = {
    ...(editing ? { id: editing.id, note: editing.note, createdAt: editing.createdAt } : {}),
    domain: $('#r-domain').value,
    kind,
    includeSubdomains: $('#r-sub').checked,
    allowTabs: $('#r-tabs').checked,
    allowWindows: $('#r-windows').checked,
    bypassLimit: $('#r-bypass').checked,
    maxTabs: maxRaw === '' ? (kind === 'limited' && !$('#r-mode').value && !$('#r-rate').value.trim() ? 3 : null) : Number(maxRaw),
    maxPerHour: $('#r-rate').value.trim() === '' ? null : Number($('#r-rate').value),
    mode: kind === 'blocked' ? null : $('#r-mode').value || null,
    expiresAt: keep && editing ? editing.expiresAt : minutes ? Date.now() + minutes * 60000 : null,
  };
  if (kind === 'blocked' && !(editing && editing.kind === 'blocked')) {
    const ok = await confirmDialog({
      title: `Block ${rule.domain.trim()}?`,
      message: 'Pages on this domain will not load (including when you visit them yourself), and anything it opens is closed.',
      confirm: 'Block',
      danger: true,
    });
    if (!ok) return;
  }
  try {
    // Changed to the domain of another rule: that rule would be replaced, so ask first.
    const typed = rule.domain.trim().toLowerCase().replace(/^\*\./, '');
    const clash = editing && state.rules.find((r) => r.id !== editing.id && r.domain === typed && r.includeSubdomains === rule.includeSubdomains);
    if (clash) {
      const ok = await confirmDialog({ title: tr('Replace the rule for {0}?', clash.domain), message: 'There is already a rule for this domain. Saving replaces it with this one.', confirm: 'Replace' });
      if (!ok) return;
    }
    const saved = await send('addRule', rule);
    toast(editing ? tr('Rule updated for {0}', saved.domain) : `Rule added for ${saved.domain}`);
    if (editing) stopEditRule();
    else {
      $('#rule-form').reset();
      syncRuleForm();
    }
  } catch (err) {
    toast(err.message, true);
  }
  load();
});

$('#rule-cancel').addEventListener('click', stopEditRule);
$('#rules-body').addEventListener('click', (e) => {
  const b = e.target.closest('[data-edit-rule]');
  if (!b) return;
  const rule = state.rules.find((r) => r.id === b.dataset.editRule);
  if (rule) startEditRule(rule);
});

document.addEventListener('click', async (e) => {
  const rm = e.target.closest('[data-remove]');
  const lift = e.target.closest('[data-lift]');
  try {
    if (rm) {
      await send('removeRule', { id: rm.dataset.remove });
      toast('Rule removed');
    } else if (lift) {
      await send('liftRestriction', { site: lift.dataset.lift });
      toast('Restriction lifted');
    } else return;
  } catch (err) {
    toast(err.message, true);
  }
  load();
});

$('#sched-days').addEventListener('click', (e) => {
  const b = e.target.closest('[data-day]');
  if (!b) return;
  const d = Number(b.dataset.day);
  const days = state.settings.schedule.days.includes(d)
    ? state.settings.schedule.days.filter((x) => x !== d)
    : [...state.settings.schedule.days, d];
  save({ schedule: { days } });
});

$('#export').addEventListener('click', async () => {
  try {
    const data = await send('exportData');
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `tabshield-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('Backup saved to your Downloads folder');
  } catch (err) {
    toast(err.message, true);
  }
});

$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error('That file is too large to be a backup.');
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      throw new Error('That file is not valid JSON.');
    }
    const replace = $('#import-replace').checked;
    const ok = await confirmDialog({
      title: 'Import this backup?',
      message: `Your settings will be replaced by the ones in "${file.name}", and its website rules will be ${replace ? 'used instead of your current rules' : 'merged with your current rules'}.`,
      confirm: 'Import',
    });
    if (!ok) return;
    const res = await send('importData', { data, replaceRules: replace });
    toast(`Imported settings and ${res.rules} rule${res.rules === 1 ? '' : 's'}${res.skipped ? ` (${res.skipped} expired/invalid skipped)` : ''}`);
  } catch (err) {
    toast(err.message, true);
  }
  load();
});

// Profiles
$('#profile-list').addEventListener('click', async (e) => {
  const apply = e.target.closest('[data-apply-profile]');
  const del = e.target.closest('[data-delete-profile]');
  const off = e.target.closest('[data-clear-profile]');
  try {
    if (off) {
      await send('clearProfile');
      toast('Profile off: your own settings are back');
    } else if (apply) {
      const p = await send('applyProfile', { id: apply.dataset.applyProfile });
      toast(tr('Profile: {0}', p.name));
    } else if (del) {
      const ok = await confirmDialog({ title: 'Delete this profile?', message: 'Your current settings are not changed.', confirm: 'Delete', danger: true });
      if (!ok) return;
      await send('deleteProfile', { id: del.dataset.deleteProfile });
      toast('Profile deleted');
    } else return;
  } catch (err) {
    toast(err.message, true);
  }
  load();
});
$('#profile-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const p = await send('saveProfile', { name: $('#profile-name').value });
    $('#profile-name').value = '';
    toast(tr('Saved profile "{0}"', p.name));
  } catch (err) {
    toast(err.message, true);
  }
  load();
});

// Focus hours
$('#focus-days').addEventListener('click', (e) => {
  const b = e.target.closest('[data-focus-day]');
  if (!b) return;
  const d = Number(b.dataset.focusDay);
  const cur = state.settings.focus.days;
  save({ focus: { days: cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d] } });
});
async function setFocusSites(sites, message) {
  await save({ focus: { sites } }, message);
}
$('#focus-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('#focus-site').value.trim();
  if (!v) return;
  $('#focus-site').value = '';
  setFocusSites([...state.settings.focus.sites, v], tr('{0} added to focus hours', v));
});
document.addEventListener('click', (e) => {
  const rm = e.target.closest('[data-focus-remove]');
  const add = e.target.closest('[data-focus-add]');
  if (rm) setFocusSites(state.settings.focus.sites.filter((d) => d !== rm.dataset.focusRemove), 'Removed');
  else if (add) setFocusSites([...state.settings.focus.sites, add.dataset.focusAdd], tr('{0} added to focus hours', add.dataset.focusAdd));
});

// Private windows, sync, weekly summary
$('#open-details').addEventListener('click', () => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` }));
$('#sync-now').addEventListener('click', async () => {
  try {
    const st = await send('syncNow');
    toast(st.error ? st.error : 'Synced', !!st.error);
  } catch (err) {
    toast(err.message, true);
  }
  load();
});
$('#weekly-now').addEventListener('click', async () => {
  try {
    await send('weeklyNow');
    toast('Summary shown as a notification');
  } catch (err) {
    toast(err.message, true);
  }
});

// Settings lock
$('#lock-actions').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-lock]');
  if (!b) return;
  try {
    const what = b.dataset.lock;
    if (what === 'set' || what === 'change') {
      const pin = await askNewPin();
      if (pin === null) return;
      const res = await send('setPin', { pin });
      if (res && res.recoveryCode) {
        await codeDialog({
          title: 'Your recovery code',
          message: 'If you forget the PIN, this code removes it. Write it down or save it somewhere safe — it is shown only now. Setting a new PIN gives a new code.',
          code: res.recoveryCode,
        });
      }
      toast(what === 'set' ? 'PIN set. Settings are unlocked for 10 minutes.' : 'PIN changed');
    } else if (what === 'now') {
      await send('lockNow');
      toast('Settings locked');
    } else if (what === 'remove') {
      const ok = await confirmDialog({ title: 'Remove the PIN?', message: 'Anyone using this computer will be able to change settings.', confirm: 'Remove PIN', danger: true });
      if (!ok) return;
      await send('removePin');
      toast('PIN removed');
    }
  } catch (err) {
    toast(err.message, true);
  }
  load();
});

$('#open-shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));

$('#reset').addEventListener('click', async () => {
  const ok = await confirmDialog({
    title: 'Reset all settings?',
    message: 'Mode, tab limit, notifications and appearance go back to their defaults. Website rules, statistics and the activity log are kept.',
    confirm: 'Reset settings',
    danger: true,
  });
  if (!ok) return;
  try {
    await send('resetSettings');
    toast('Settings reset to defaults');
  } catch (err) {
    toast(err.message, true);
  }
  load();
});

onStorageChange(load);
load();

// Highlight the section you are reading in the jump bar.
(function scrollSpy() {
  const links = $$('.jump a');
  const byId = new Map(links.map((a) => [a.getAttribute('href').slice(1), a]));
  const visible = new Set();
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) e.isIntersecting ? visible.add(e.target.id) : visible.delete(e.target.id);
      const first = $$('.sections > section').find((s) => visible.has(s.id));
      for (const a of links) a.classList.toggle('current', !!first && byId.get(first.id) === a);
    },
    { rootMargin: '-15% 0px -55% 0px' },
  );
  for (const id of byId.keys()) {
    const sec = document.getElementById(id);
    if (sec) io.observe(sec);
  }
})();
