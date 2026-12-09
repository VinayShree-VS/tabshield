import {
  $, $$, send, hydrateIcons, applyTheme, toast, confirmDialog, mountSidebar, statusPill,
  escapeHtml, fmtTime, onStorageChange, setLanguage, tr,
} from './ui/ui.js';
import { logToCsv } from './rules/csv.js';

const ACTIONS = {
  closed: ['Tab closed', 'pill-danger'],
  'closed-window': ['Window closed', 'pill-danger'],
  kept: ['Kept over limit', 'pill-warn'],
  restricted: ['Site restricted', 'pill-warn'],
  lifted: ['Restriction lifted', 'pill-accent'],
  restored: ['Tab taken back', 'pill-accent'],
  switched: ['Switched to open tab', 'pill-accent'],
  paused: ['Paused', 'pill-warn'],
  resumed: ['Resumed', 'pill-ok'],
  imported: ['Backup imported', 'pill-accent'],
  enabled: ['Protection on', 'pill-ok'],
  disabled: ['Protection off', 'pill-warn'],
  'opened-saved': ['Saved link opened', 'pill-accent'],
  slept: ['Tabs put to sleep', 'pill-accent'],
  'closed-old': ['Old tabs closed', 'pill-accent'],
  'focus-on': ['Focus hours started', 'pill-accent'],
  'focus-off': ['Focus hours ended', 'pill-accent'],
  profile: ['Profile applied', 'pill-accent'],
  'profile-off': ['Profile turned off', 'pill'],
  synced: ['Synced', 'pill-accent'],
  locked: ['PIN set', 'pill-accent'],
  unlocked: ['PIN removed', 'pill-warn'],
  'closed-oldest': ['Oldest tab closed', 'pill-warn'],
  'closed-duplicates': ['Duplicates closed', 'pill-accent'],
  'focus-timer': ['Focus session started', 'pill-accent'],
  'session-saved': ['Session saved', 'pill-accent'],
  'session-opened': ['Session opened', 'pill-accent'],
  'time-up': ['Daily time used up', 'pill-warn'],
  'time-reset': ["Today's time reset", 'pill'],
};

let log = [];
let filter = 'all';
let rules = [];

hydrateIcons();
mountSidebar('activity');

async function load() {
  try {
    const [state, entries] = await Promise.all([send('getState'), send('getLog')]);
    applyTheme(state.settings.theme);
    setLanguage(state.settings.language);
    mountSidebar('activity', state.version);
    $('#sidebar-status').innerHTML = statusPill(state.settings.enabled);
    rules = state.rules;
    log = entries;
    $('#error').hidden = true;
    render();
  } catch (err) {
    $('#error').textContent = err.message;
    $('#error').hidden = false;
  }
}

function isWeb(url) {
  return /^https?:\/\//i.test(url || '');
}

function ruleFor(site) {
  return rules.find((r) => r.domain === site);
}

function visibleRows() {
  const q = $('#q').value.trim().toLowerCase();
  return log.filter((e) => {
    if (filter !== 'all' && e.type !== filter) return false;
    if (!q) return true;
    return [e.url, e.site, e.sourceSite, e.source, e.reason].some((v) => (v || '').toLowerCase().includes(q));
  });
}

function render() {
  const rows = visibleRows();
  $('#export-csv').disabled = !rows.length;
  $('#count').textContent = log.length
    ? `Showing ${rows.length} of ${log.length} event${log.length === 1 ? '' : 's'}`
    : '';
  if (!rows.length) {
    $('#rows').innerHTML = `<tr><td colspan="6"><div class="empty"><h3>${log.length ? 'No matching events' : 'The log is empty'}</h3>
      <p>${log.length ? 'Try another filter or search.' : 'Blocked tabs and windows will be listed here.'}</p></div></td></tr>`;
    return;
  }
  $('#rows').innerHTML = rows
    .slice(0, 500)
    .map((e) => {
      const [label, tone] = ACTIONS[e.action] || [e.action, ''];
      const src = e.sourceSite || '';
      const srcRule = src && src !== 'You' ? ruleFor(src) : null;
      const destRule = e.site ? ruleFor(e.site) : null;
      const acts = [];
      if (isWeb(e.url) && (e.action === 'closed' || e.action === 'closed-window')) {
        acts.push(`<button class="btn btn-sm btn-ghost btn-icon" data-reopen="${escapeHtml(e.url)}" title="Reopen this page" aria-label="Reopen">↺</button>`);
      }
      if (src && src !== 'You' && !srcRule) {
        acts.push(`<button class="btn btn-sm btn-ghost" data-trust="${escapeHtml(src)}" title="Trust ${escapeHtml(src)}">Trust</button>`);
      }
      if (e.site && !destRule && e.site !== src && e.action !== 'restricted') {
        acts.push(`<button class="btn btn-sm btn-ghost btn-danger" data-block="${escapeHtml(e.site)}" title="Block ${escapeHtml(e.site)}">Block</button>`);
      }
      return `<tr>
        <td class="small" title="${escapeHtml(new Date(e.t).toLocaleString())}">${escapeHtml(fmtTime(e.t))}</td>
        <td><span class="pill ${tone}">${escapeHtml(label)}</span></td>
        <td class="addr"><div class="u" title="${escapeHtml(e.url)}">${escapeHtml(e.url || e.site || '—')}</div></td>
        <td>${src ? escapeHtml(src) : '<span class="muted">—</span>'}</td>
        <td class="small reason">${escapeHtml(e.reason)}</td>
        <td><div class="acts">${acts.join('')}</div></td>
      </tr>`;
    })
    .join('');
}

$('#filters').addEventListener('click', (e) => {
  const b = e.target.closest('[data-filter]');
  if (!b) return;
  filter = b.dataset.filter;
  for (const x of $$('#filters button')) x.setAttribute('aria-pressed', String(x === b));
  render();
});
$('#q').addEventListener('input', render);

$('#rows').addEventListener('click', async (e) => {
  const reopen = e.target.closest('[data-reopen]');
  const trust = e.target.closest('[data-trust]');
  const block = e.target.closest('[data-block]');
  try {
    if (reopen) {
      await send('reopen', { url: reopen.dataset.reopen });
      toast('Reopened');
    } else if (trust) {
      await send('trustSite', { site: trust.dataset.trust, minutes: null });
      toast(`${trust.dataset.trust} is now trusted`);
    } else if (block) {
      const site = block.dataset.block;
      const ok = await confirmDialog({
        title: `Block ${site}?`,
        message: 'Pages on this site will not load and anything it opens will be closed. You can remove the rule in Settings.',
        confirm: 'Block',
        danger: true,
      });
      if (!ok) return;
      await send('blockSite', { site });
      toast(`${site} blocked`);
    } else return;
  } catch (err) {
    toast(err.message, true);
  }
  load();
});

// Download the events shown (filter + search applied) as a spreadsheet file.
$('#export-csv').addEventListener('click', () => {
  const rows = visibleRows();
  if (!rows.length) return toast('Nothing to export', true);
  const csv = logToCsv(rows, (a) => tr((ACTIONS[a] || [a])[0]));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `tabshield-activity-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast(tr('Exported {0} events to your Downloads folder', rows.length));
});

$('#clear').addEventListener('click', async () => {
  const ok = await confirmDialog({
    title: 'Clear the activity log?',
    message: 'All logged events are deleted from this computer. Statistics are not affected.',
    confirm: 'Clear log',
    danger: true,
  });
  if (!ok) return;
  try {
    await send('clearLog');
    toast('Log cleared');
  } catch (err) {
    toast(err.message, true);
  }
  load();
});

onStorageChange(load, 400);
load();
