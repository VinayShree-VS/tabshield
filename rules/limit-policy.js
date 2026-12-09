// Global tab limit: pure admission planner. Unit-tested.
//
// Model
// -----
// Every tab is either ADMITTED (it holds a slot and will never be closed by the
// limit) or PENDING (newly created, not decided yet). Tabs that existed when the
// extension started, restored tabs and tabs that were admitted earlier are never
// touched — lowering the limit does not close tabs you already have.
//
// Pending tabs are decided strictly in creation order (tab ids increase within
// a browser session). While admitted < limit a pending tab is admitted. Once the
// limit is full, a pending tab is closed unless it is exempt (pinned, opened by
// you, trusted with "bypass limit", or the tab you are using) — exempt tabs are
// admitted over the limit and the user is told the limit has been reached.
//
// With a per-window limit (windowTabLimit) a pending tab must also fit in its own
// window; if the window is full it is closed the same way ('window-limit').
//
// Because the plan is recomputed from a fresh tabs snapshot each time, ten tabs
// arriving at once give the same result as ten arriving one by one: the first
// ones fill the free slots, the rest are closed.

/** A tab created less than this long ago is "new", not "the tab you are using". */
export const FRESH_TAB_MS = 5000;

const EXTENSION_PAGE = /^(chrome-extension|moz-extension|edge-extension):\/\//;

export function isCountableTab(tab, settings) {
  if (!tab) return false;
  if (tab.incognito && settings.includeIncognito === false) return false;
  const type = tab.windowType || 'normal';
  if (type !== 'normal' && !(type === 'popup' && settings.countPopupWindows)) return false;
  const url = tab.url || tab.pendingUrl || '';
  if (EXTENSION_PAGE.test(url) || EXTENSION_PAGE.test(tab.pendingUrl || '')) return false;
  if (tab.pinned && !settings.countPinnedTabs) return false;
  return true;
}

/** Why a pending tab may stay even though the limit is full, or '' if it may be closed. */
export function limitExemption(tab, meta, settings, now) {
  if (tab.pinned) return 'pinned';
  if (meta.origin === 'restored') return 'restored session';
  if (meta.origin === 'extension') return 'reopened by you';
  if ((meta.origin === 'user' || meta.userIntent) && !settings.enforceOnUserTabs) return 'opened by you';
  if (meta.bypassLimit) return 'trusted site';
  if (settings.protectActiveTab && tab.active && now - (meta.createdAt || 0) >= FRESH_TAB_MS) return 'active tab';
  return '';
}

/**
 * tabs:  [{ id, windowType, pinned, active, url, pendingUrl }]
 * metas: { [id]: { admitted, origin, createdAt, userIntent, bypassLimit } }
 * Returns {
 *   total,                // countable tabs (including pending)
 *   admittedCount,        // slots in use after this plan
 *   admit: [id], admitOver: [{ id, reason }], close: [id],
 *   closeCode: { [id]: 'limit' | 'window-limit' },
 *   waiting: boolean,     // a pending tab's origin isn't known yet; re-run shortly
 * }
 */
export function planAdmission({ tabs, metas, settings, closing = new Set(), now = Date.now() }) {
  const plan = { total: 0, admittedCount: 0, admit: [], admitOver: [], close: [], closeCode: {}, waiting: false };
  const limit = settings.tabLimit;
  const winLimit = settings.windowTabLimit || 0;
  const perWindow = new Map(); // windowId -> admitted tabs
  const take = (tab) => {
    plan.admittedCount++;
    perWindow.set(tab.windowId, (perWindow.get(tab.windowId) || 0) + 1);
  };
  const pending = [];

  for (const tab of tabs) {
    if (closing.has(tab.id)) continue;
    const meta = metas[tab.id];
    if (!isCountableTab(tab, settings)) {
      if (meta && !meta.admitted && meta.origin !== 'pending') plan.admit.push(tab.id);
      continue;
    }
    plan.total++;
    // No metadata yet = its onCreated event hasn't been processed; it'll get its own pass.
    if (!meta) continue;
    if (meta.admitted) take(tab);
    else pending.push(tab);
  }

  pending.sort((a, b) => a.id - b.id);

  for (const tab of pending) {
    const meta = metas[tab.id];
    if (meta.origin === 'pending') {
      // Keep creation order: don't decide later tabs before this one is classified.
      plan.waiting = true;
      break;
    }
    const globalFull = limit > 0 && plan.admittedCount >= limit;
    const windowFull = winLimit > 0 && (perWindow.get(tab.windowId) || 0) >= winLimit;
    if (!settings.enabled || (!globalFull && !windowFull)) {
      plan.admit.push(tab.id);
      take(tab);
      continue;
    }
    const reason = limitExemption(tab, meta, settings, now);
    if (reason) {
      plan.admitOver.push({ id: tab.id, reason });
      take(tab);
    } else {
      plan.close.push(tab.id);
      plan.closeCode[tab.id] = globalFull ? 'limit' : 'window-limit';
    }
  }
  return plan;
}

/**
 * "Close the oldest tab instead": which tab to close so a new tab can stay.
 * The least recently used countable tab that is not pinned, not the tab you are
 * looking at, not playing sound and not one of `exclude` (the new tab, tabs already
 * closing). With `windowId`, only tabs of that window (per-window limit). Or null.
 */
export function pickOldestTab(tabs, { exclude = new Set(), windowId = null, settings = {} } = {}) {
  let best = null;
  for (const t of tabs || []) {
    if (exclude.has(t.id) || t.pinned || t.active || t.audible) continue;
    if (windowId !== null && t.windowId !== windowId) continue;
    if (!/^https?:\/\//i.test(t.url || '')) continue;
    if (!isCountableTab(t, settings)) continue;
    if (!best || (t.lastAccessed || 0) < (best.lastAccessed || 0)) best = t;
  }
  return best;
}
