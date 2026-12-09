// Shown instead of Chrome's error page when one of our blocks stops a site:
// the block list, focus hours / a focus session, a category, a used-up daily time limit or allow-list mode.
import { $, hydrateIcons, applyTheme, setLanguage, send, openPage, tr } from './ui/ui.js';
import { CATEGORIES } from './rules/site-blocks.js';

const REASONS = ['rule', 'focus', 'time', 'category', 'allowlist'];
const q = new URLSearchParams(location.search);
const reason = REASONS.includes(q.get('reason')) ? q.get('reason') : 'focus';
const site = (q.get('site') || '').slice(0, 253);
const SETTINGS_FOR = { rule: 'settings.html#rules', focus: 'settings.html#focus', time: 'settings.html#time', category: 'settings.html#blocking', allowlist: 'settings.html#blocking' };

function show(iconName, tone, title, message) {
  $('#ic').innerHTML = `<i data-icon="${iconName}"></i>`;
  if (tone) $('#ic').classList.add(tone);
  $('#title').textContent = title;
  $('#message').textContent = message;
}

if (reason === 'rule') {
  show('ban', 'danger', 'Site blocked', 'You blocked this site in TabShield. To open it again, remove its rule in Settings → Website rules.');
} else if (reason === 'time') {
  show('hourglass', 'warn', "Time's up for today", "You have used today's time on this site. It opens again tomorrow. You can change daily time limits in Settings.");
} else if (reason === 'category') {
  const c = CATEGORIES[q.get('category')];
  show('ban', 'danger', 'Site blocked', c ? tr('Sites in "{0}" are blocked on this computer. You can change this in Settings → Block sites.', tr(c.label)) : 'This kind of site is blocked on this computer. You can change this in Settings → Block sites.');
} else if (reason === 'allowlist') {
  show('shield', '', 'Not on the allow-list', 'Only the sites on the allow-list can be opened on this computer. You can add sites in Settings → Block sites.');
} else {
  const until = /^\d{2}:\d{2}$/.test(q.get('until') || '') ? q.get('until') : '';
  $('#message').textContent = until
    ? tr('This site is blocked during your focus hours, until {0}. You can change focus hours in Settings.', until)
    : 'This site is blocked during your focus hours. You can change focus hours in Settings.';
}
$('#site').textContent = site;
document.title = `${site} · TabShield`;
hydrateIcons();

$('#back').addEventListener('click', () => {
  // Skip the blocked page itself in history; with nothing to go back to, close the tab.
  if (history.length > 2) history.go(-2);
  else window.close();
});
$('#settings').addEventListener('click', () => openPage(SETTINGS_FOR[reason]));

send('getState')
  .then((state) => {
    applyTheme(state.settings.theme);
    setLanguage(state.settings.language);
  })
  .catch(() => {});
