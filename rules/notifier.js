// Desktop notifications with throttling and aggregation.
//
// One notification per "key" (e.g. blocked tabs from one site). Further events
// with the same key within AGGREGATE_MS update the same notification
// ("Blocked 7 tabs from example.com") instead of stacking new ones.

import { getSession, setSession } from './storage-manager.js';
import { isQuietTime } from './schedule.js';

const AGGREGATE_MS = 8000;
const MIN_GAP_MS = { limitReached: 30000, protectionDisabled: 0, siteRestricted: 5000, blockedTab: 0, blockedWindow: 0 };

export class Notifier {
  constructor() {
    this.settings = null;
    this.recent = new Map(); // key -> { id, count, t, lastShown }
  }

  setSettings(settings) {
    this.settings = settings;
  }

  enabled(kind) {
    const n = this.settings && this.settings.notifications;
    if (this.settings && isQuietTime(this.settings.quietHours)) return false; // quiet hours: stay silent (the log still records everything)
    return !!(n && n.enabled && (kind === 'info' || n[kind]));
  }

  /**
   * kind: settings key (limitReached, blockedTab, blockedWindow, siteRestricted, protectionDisabled)
   * key:  aggregation key
   * build(count) -> { title, message }
   * actions: up to 2 [{ title, action, ...data }] shown as buttons
   */
  async notify({ kind, key, build, actions = [] }) {
    if (!this.enabled(kind) || !chrome.notifications) return;
    const now = Date.now();
    const prev = this.recent.get(key);
    let id;
    let count = 1;
    if (prev && now - prev.t < AGGREGATE_MS) {
      id = prev.id;
      count = prev.count + 1;
    } else {
      if (prev && now - prev.lastShown < (MIN_GAP_MS[kind] || 0)) return; // too soon for a new toast
      id = `stg-${kind}-${now}`;
    }
    this.recent.set(key, { id, count, t: now, lastShown: now });
    if (this.recent.size > 50) this.recent.delete(this.recent.keys().next().value);

    const { title, message } = build(count);
    const opts = {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title,
      message,
      priority: 0,
      silent: true,
    };
    if (actions.length) opts.buttons = actions.slice(0, 2).map((a) => ({ title: a.title }));
    try {
      await new Promise((resolve) => chrome.notifications.create(id, opts, () => resolve(chrome.runtime.lastError)));
      const ctx = await getSession('notifCtx', {});
      ctx[id] = { actions: actions.slice(0, 2), t: now };
      for (const [k, v] of Object.entries(ctx)) if (now - v.t > 3600000) delete ctx[k];
      await setSession({ notifCtx: ctx });
    } catch (err) {
      console.warn('[TabShield] notification failed:', err);
    }
  }

  async actionFor(notificationId, buttonIndex) {
    const ctx = await getSession('notifCtx', {});
    const entry = ctx[notificationId];
    return entry && entry.actions ? entry.actions[buttonIndex] || null : null;
  }
}
