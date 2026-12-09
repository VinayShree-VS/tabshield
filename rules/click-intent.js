// Optional "enhanced link detection".
//
// Without page access, Chrome reports a Ctrl+click / middle-click / Shift+click on
// a link exactly like a script calling window.open(): both are "a new tab opened
// from this page". If the user grants site access in Settings, a tiny content
// script (content/click-intent.js) reports *trusted* modifier clicks and link
// context-menu opens on <a href> elements. A new tab that matches such a click is
// treated as opened by the user. The script reads nothing else from the page.

import { urlWithoutHash } from './domain.js';

export const CONTENT_SCRIPT_ID = 'stg-click-intent';
export const INTENT_ORIGINS = ['http://*/*', 'https://*/*'];

const CLICK_TTL_MS = 4000;
const MENU_TTL_MS = 30000;

export class ClickIntents {
  constructor() {
    this.byTab = new Map(); // sourceTabId -> [{ href, kind, t }]
  }

  record(tabId, href, kind, now = Date.now()) {
    if (typeof tabId !== 'number' || typeof href !== 'string' || !/^https?:/i.test(href)) return;
    const list = (this.byTab.get(tabId) || []).filter((e) => now - e.t < MENU_TTL_MS);
    list.push({ href: urlWithoutHash(href), kind: kind === 'menu' ? 'menu' : kind === 'window' ? 'window' : 'tab', t: now });
    this.byTab.set(tabId, list.slice(-10));
    if (this.byTab.size > 200) this.byTab.delete(this.byTab.keys().next().value);
  }

  /** True (and consumed) if the user just asked to open this URL from this tab. */
  match(sourceTabId, url, now = Date.now()) {
    const list = this.byTab.get(sourceTabId);
    if (!list || !url) return false;
    const target = urlWithoutHash(url);
    const i = list.findIndex(
      (e) => e.href === target && now - e.t < (e.kind === 'menu' ? MENU_TTL_MS : CLICK_TTL_MS),
    );
    if (i === -1) return false;
    list.splice(i, 1);
    return true;
  }

  forgetTab(tabId) {
    this.byTab.delete(tabId);
  }
}

export async function hasIntentPermission() {
  try {
    return await chrome.permissions.contains({ permissions: ['scripting'], origins: INTENT_ORIGINS });
  } catch {
    return false;
  }
}

/** Register or unregister the content script so it matches the setting + permission. */
export async function syncIntentScript(enabled) {
  const granted = await hasIntentPermission();
  if (!chrome.scripting || !chrome.scripting.getRegisteredContentScripts) return granted;
  try {
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [CONTENT_SCRIPT_ID] });
    const want = enabled && granted;
    if (want && existing.length === 0) {
      await chrome.scripting.registerContentScripts([
        {
          id: CONTENT_SCRIPT_ID,
          matches: INTENT_ORIGINS,
          js: ['content/click-intent.js'],
          runAt: 'document_start',
          allFrames: true,
          persistAcrossSessions: true,
        },
      ]);
    } else if (!want && existing.length > 0) {
      await chrome.scripting.unregisterContentScripts({ ids: [CONTENT_SCRIPT_ID] });
    }
  } catch (err) {
    console.warn('[TabShield] content script sync failed:', err);
  }
  return granted;
}
