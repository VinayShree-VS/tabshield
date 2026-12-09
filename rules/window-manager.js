// Window tracking: which windows are new, and which tab started each new window.
// A tab is the "root" of a new window when it is the first tab of a window that
// was created moments before it. If a website opened that root tab, the window
// counts as a website-opened window.

const NEW_WINDOW_MS = 3000;

export class WindowTracker {
  constructor(state) {
    this.state = state && typeof state === 'object' ? state : {}; // windowId -> { createdAt, type, rootTabId }
  }

  /** Windows that already existed when tracking started. */
  baseline(windows) {
    for (const w of windows) this.state[w.id] = { createdAt: 0, type: w.type, rootTabId: -1 };
  }

  created(win, now = Date.now()) {
    if (!win || typeof win.id !== 'number') return;
    if (this.state[win.id]) return;
    this.state[win.id] = { createdAt: now, type: win.type || 'normal', rootTabId: null };
  }

  removed(windowId) {
    delete this.state[windowId];
  }

  typeOf(windowId) {
    const w = this.state[windowId];
    return w ? w.type : 'normal';
  }

  /**
   * Called for every new tab. Returns { isRoot, type }.
   * If the window is unknown (its onCreated event hasn't been processed yet) we
   * ask Chrome: a window whose only tab is this one was just created for it.
   */
  async classifyTab(tab, now = Date.now()) {
    let w = this.state[tab.windowId];
    if (!w) {
      try {
        const win = await chrome.windows.get(tab.windowId, { populate: true });
        const onlyThisTab = !win.tabs || win.tabs.length <= 1;
        w = { createdAt: onlyThisTab ? now : 0, type: win.type || 'normal', rootTabId: onlyThisTab ? null : -1 };
        this.state[tab.windowId] = w;
      } catch {
        return { isRoot: false, type: 'normal' };
      }
    }
    if (w.rootTabId === tab.id) return { isRoot: true, type: w.type };
    if (w.rootTabId === null && now - w.createdAt < NEW_WINDOW_MS) {
      w.rootTabId = tab.id;
      return { isRoot: true, type: w.type };
    }
    return { isRoot: false, type: w.type };
  }

  prune(existingIds) {
    for (const id of Object.keys(this.state)) {
      if (!existingIds.has(Number(id))) delete this.state[id];
    }
  }
}

/**
 * Close a window a website opened. If the user has since put other tabs into it,
 * only the website's tab is closed. Returns 'window' | 'tab' | null.
 */
export async function closeWebsiteWindow(windowId, tabId, metas) {
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ windowId });
  } catch {
    return null;
  }
  const onlyWebsiteTabs = tabs.every((t) => {
    const m = metas[t.id];
    return t.id === tabId || (m && m.origin === 'website' && !t.pinned);
  });
  try {
    if (onlyWebsiteTabs) {
      await chrome.windows.remove(windowId);
      return 'window';
    }
    await chrome.tabs.remove(tabId);
    return 'tab';
  } catch {
    return null; // already gone
  }
}
