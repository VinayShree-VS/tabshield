// TabShield — service worker (Manifest V3).
// All listeners are registered synchronously at top level so Chrome can wake the
// worker for them; the Guard loads its state lazily on the first event.

import { Guard, ALARMS } from './rules/tab-manager.js';
import { setupMenus } from './rules/context-menu.js';
import { syncIntentScript, INTENT_ORIGINS } from './rules/click-intent.js';
import { DEFAULT_SETTINGS } from './rules/defaults.js';
import { getLocal, setLocal } from './rules/storage-manager.js';

const guard = new Guard();
self.__tabShield = guard; // handy for debugging from the service-worker console

async function ensureAlarm() {
  const existing = await chrome.alarms.get(ALARMS.maintenance);
  if (!existing) chrome.alarms.create(ALARMS.maintenance, { periodInMinutes: 15, delayInMinutes: 1 });
  await guard.ready();
  await guard.syncScheduleAlarm();
  if (guard.pausedUntil && !(await chrome.alarms.get(ALARMS.resume))) {
    chrome.alarms.create(ALARMS.resume, { when: Math.max(Date.now() + 1000, guard.pausedUntil) });
  }
}

// ---- tabs & windows ---------------------------------------------------------------
chrome.tabs.onCreated.addListener((tab) => guard.onTabCreated(tab));
chrome.tabs.onRemoved.addListener((tabId) => guard.onTabRemoved(tabId));
chrome.tabs.onReplaced.addListener((added, removed) => guard.onTabReplaced(added, removed));
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if ('pinned' in changeInfo || 'url' in changeInfo) guard.scheduleBadge();
  guard.onTabUpdated(tabId, changeInfo, tab);
});
chrome.tabs.onActivated.addListener((info) => guard.onTabActivated(info));
chrome.tabs.onAttached.addListener(() => guard.scheduleBadge());
chrome.tabs.onDetached.addListener(() => guard.scheduleBadge());
chrome.windows.onCreated.addListener((win) => guard.onWindowCreated(win));
chrome.windows.onRemoved.addListener((windowId) => guard.onWindowRemoved(windowId));
chrome.windows.onFocusChanged.addListener(() => guard.onWindowFocusChanged());
// Time spent on sites stops counting while you are away from the computer.
if (chrome.idle) chrome.idle.onStateChanged.addListener((state) => guard.onIdleStateChanged(state));

// ---- navigation -------------------------------------------------------------------
// Fires when a page opens a new tab/window (window.open, target=_blank, Ctrl/middle-click).
chrome.webNavigation.onCreatedNavigationTarget.addListener((d) => guard.onNavigationTarget(d));
chrome.webNavigation.onCommitted.addListener((d) => guard.onCommitted(d));
// A page our block list / focus hours stopped: show an explanation instead of Chrome's error page.
chrome.webNavigation.onErrorOccurred.addListener((d) => guard.onNavError(d));

// ---- right-click menu -------------------------------------------------------------
chrome.contextMenus.onClicked.addListener((info, tab) => guard.onMenuClick(info, tab));

// ---- sync from your other computers -----------------------------------------------
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync') guard.onSyncChanged(changes);
  // An administrator changed the policy (chrome.storage.managed).
  else if (area === 'managed') guard.onPolicyChanged();
});

// ---- lifecycle --------------------------------------------------------------------
chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    const { settings } = await getLocal('settings');
    if (!settings) await setLocal({ settings: { ...DEFAULT_SETTINGS } });
    chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html#welcome') });
  }
  await guard.ready();
  await guard.checkFocus(true); // block list + focus sites -> declarativeNetRequest
  await setupMenus(guard.settings.contextMenu, guard.lang).catch(() => {});
  await syncIntentScript(guard.settings.enhancedClickDetection);
  await ensureAlarm();
  guard.scheduleBadge();
});

chrome.runtime.onStartup.addListener(async () => {
  guard.onStartup();
  await ensureAlarm();
  await guard.ready();
  await guard.checkFocus(true);
  if (guard.settings.syncSettings) guard.fire('sync-start', () => guard.syncDownload());
  guard.scheduleBadge();
});

chrome.alarms.onAlarm.addListener((alarm) => guard.onAlarm(alarm.name));

// Keyboard shortcuts (chrome://extensions/shortcuts)
chrome.commands.onCommand.addListener((command, tab) => guard.onCommand(command, tab));

// If the user revokes site access from chrome://extensions, turn the feature off.
chrome.permissions.onRemoved.addListener((perms) => {
  const lost = (perms.origins || []).some((o) => INTENT_ORIGINS.includes(o)) || (perms.permissions || []).includes('scripting');
  if (lost) guard.fire('permissions', () => guard.applySettings({ enhancedClickDetection: false }));
});

// ---- notifications ----------------------------------------------------------------
chrome.notifications.onButtonClicked.addListener(async (notificationId, buttonIndex) => {
  const action = await guard.notifier.actionFor(notificationId, buttonIndex);
  await guard.handleNotificationAction(action).catch((e) => console.warn('[TabShield]', e));
  chrome.notifications.clear(notificationId);
});
chrome.notifications.onClicked.addListener((notificationId) => {
  chrome.tabs.create({ url: chrome.runtime.getURL('activity.html') });
  chrome.notifications.clear(notificationId);
});

// ---- messages ---------------------------------------------------------------------
const EXTENSION_ORIGIN = chrome.runtime.getURL('');

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string' || sender.id !== chrome.runtime.id) return false;

  // From the optional content script: the user modifier-clicked a link.
  if (msg.type === 'sg:intent') {
    if (sender.tab && typeof sender.tab.id === 'number') guard.intents.record(sender.tab.id, msg.href, msg.kind);
    return false;
  }

  // Everything else may only come from our own extension pages.
  if (!sender.url || !sender.url.startsWith(EXTENSION_ORIGIN)) return false;
  guard
    .handleMessage(msg)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
  return true; // async response
});

// Warm up when the worker starts for any reason.
guard.ready().then(() => {
  ensureAlarm();
  guard.scheduleBadge();
});
