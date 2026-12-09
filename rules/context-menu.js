// Right-click menu entries. Chrome keeps menus across restarts, so they are
// (re)built on install/update and whenever the setting or language changes.

import { t } from './i18n.js';

export const MENU = Object.freeze({
  openLink: 'stg-open-link',
  saveLink: 'stg-save-link',
  trust: 'stg-trust-site',
  block: 'stg-block-site',
});

const WEB_PAGES = ['http://*/*', 'https://*/*'];

function create(props) {
  return new Promise((resolve) => chrome.contextMenus.create(props, () => resolve(chrome.runtime.lastError)));
}

export async function setupMenus(enabled, lang) {
  if (!chrome.contextMenus) return;
  await chrome.contextMenus.removeAll();
  if (!enabled) return;
  await create({ id: MENU.openLink, title: t(lang, 'Open link in new tab (ignore tab limit)'), contexts: ['link'], targetUrlPatterns: WEB_PAGES });
  await create({ id: MENU.saveLink, title: t(lang, 'Save link for later'), contexts: ['link'], targetUrlPatterns: WEB_PAGES });
  await create({ id: MENU.trust, title: t(lang, 'Trust this site for 1 hour'), contexts: ['page'], documentUrlPatterns: WEB_PAGES });
  await create({ id: MENU.block, title: t(lang, 'Block this site'), contexts: ['page'], documentUrlPatterns: WEB_PAGES });
}
