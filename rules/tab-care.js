// Tab care: which tabs can sleep (be unloaded from memory) and which are old
// enough to suggest closing. Uses Chrome's tab.lastAccessed (Chrome 121+). Pure.

const WEB = /^https?:\/\//i;

/**
 * Tabs that may be put to sleep (chrome.tabs.discard): web pages you haven't used
 * for `minutes`, never the tab you are looking at, pinned tabs or tabs playing sound.
 * minutes = 0 means "every other tab now".
 */
export function findSleepCandidates(tabs, minutes, now = Date.now()) {
  return (tabs || []).filter(
    (t) =>
      !t.active &&
      !t.pinned &&
      !t.audible &&
      !t.discarded &&
      t.autoDiscardable !== false &&
      t.status !== 'loading' &&
      WEB.test(t.url || '') &&
      (minutes === 0 || (typeof t.lastAccessed === 'number' && now - t.lastAccessed >= minutes * 60000)),
  );
}

/** Tabs not used for `days` days, oldest first (never active, pinned or playing sound). */
export function findOldTabs(tabs, days, now = Date.now()) {
  const ms = days * 86400000;
  return (tabs || [])
    .filter((t) => !t.active && !t.pinned && !t.audible && typeof t.lastAccessed === 'number' && now - t.lastAccessed >= ms)
    .sort((a, b) => a.lastAccessed - b.lastAccessed);
}

const keyOf = (url) => {
  try {
    const u = new URL(url);
    u.hash = '';
    return u.href;
  } catch {
    return '';
  }
};

/**
 * Open duplicates: tabs showing the same page (ignoring #fragment) in the same kind of
 * window (normal / private). In each group one tab is kept — the active one, else a
 * pinned one, else the most recently used — the others are returned. Pinned tabs are never returned.
 */
export function findDuplicates(tabs) {
  const groups = new Map();
  for (const t of tabs || []) {
    if (!WEB.test(t.url || '')) continue;
    const k = `${t.incognito ? 'p' : 'n'}|${keyOf(t.url)}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  const out = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const keep = list.find((t) => t.active) || list.find((t) => t.pinned) || [...list].sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
    for (const t of list) if (t !== keep && !t.pinned) out.push(t);
  }
  return out;
}

/**
 * Group tabs by site: in each window, sites with at least `min` ungrouped, unpinned web
 * tabs. Returns [{ windowId, site, tabIds }]. siteOf is passed in (domain.js) to keep this pure.
 */
export function planGroups(tabs, siteOf, min = 2) {
  const by = new Map();
  for (const t of tabs || []) {
    if (t.pinned || !WEB.test(t.url || '') || (typeof t.groupId === 'number' && t.groupId !== -1)) continue;
    const site = siteOf(t.url);
    if (!site) continue;
    const k = `${t.windowId}|${site}`;
    if (!by.has(k)) by.set(k, { windowId: t.windowId, site, tabIds: [] });
    by.get(k).tabIds.push(t.id);
  }
  return [...by.values()].filter((g) => g.tabIds.length >= min);
}
