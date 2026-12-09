// Statistics and the activity log. Both live in chrome.storage.local only —
// nothing is ever sent anywhere. Writes are batched so a flood of 20 closed tabs
// costs one storage write, not 40.

import { siteOf } from './domain.js';
import { getLocal, setLocal } from './storage-manager.js';

const FLUSH_DELAY_MS = 250;
const HISTORY_DAYS = 30;

export function dayKey(ts = Date.now()) {
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function emptyStats(now = Date.now()) {
  return {
    day: dayKey(now),
    today: { blockedTabs: 0, blockedWindows: 0, limitHits: 0, restrictions: 0, tabUnders: 0, duplicates: 0, slept: 0 },
    total: { blockedTabs: 0, blockedWindows: 0, limitHits: 0, restrictions: 0, tabUnders: 0, duplicates: 0, slept: 0 },
    history: {}, // 'YYYY-MM-DD' -> counters for that day (last 30 days)
    since: now,
  };
}

function normalizeStats(s, now = Date.now()) {
  const base = emptyStats(now);
  if (!s || typeof s !== 'object') return base;
  const out = {
    day: typeof s.day === 'string' ? s.day : base.day,
    today: { ...base.today, ...(s.today || {}) },
    total: { ...base.total, ...(s.total || {}) },
    history: s.history && typeof s.history === 'object' ? s.history : {},
    since: Number.isFinite(s.since) ? s.since : now,
  };
  if (out.day !== dayKey(now)) {
    out.day = dayKey(now);
    out.today = { ...base.today };
  }
  return out;
}

export class Statistics {
  constructor() {
    this.stats = emptyStats();
    this.log = [];
    this.dirty = false;
    this.timer = null;
    this.settings = null;
  }

  async load(settings) {
    this.settings = settings;
    const { stats, log } = await getLocal(['stats', 'log']);
    this.stats = normalizeStats(stats);
    this.log = Array.isArray(log) ? log : [];
  }

  setSettings(settings) {
    this.settings = settings;
  }

  rollover() {
    const key = dayKey();
    if (this.stats.day !== key) {
      this.stats.day = key;
      this.stats.today = emptyStats().today;
      this.dirty = true;
    }
  }

  /** counter: 'blockedTabs' | 'blockedWindows' | 'limitHits' | 'restrictions' | 'tabUnders' | 'duplicates' */
  increment(counter, by = 1) {
    this.rollover();
    this.stats.today[counter] = (this.stats.today[counter] || 0) + by;
    this.stats.total[counter] = (this.stats.total[counter] || 0) + by;
    const day = (this.stats.history[this.stats.day] ||= {});
    day[counter] = (day[counter] || 0) + by;
    const days = Object.keys(this.stats.history).sort();
    for (const old of days.slice(0, Math.max(0, days.length - HISTORY_DAYS))) delete this.stats.history[old];
    this.scheduleFlush();
  }

  /**
   * entry = { type: 'tab'|'window'|'limit'|'site'|'system', action, url, source, reason }
   * With "full URLs" off only the site is stored (e.g. "example.com").
   */
  addLog(entry) {
    const cfg = this.settings ? this.settings.log : { enabled: true, fullUrls: true, maxEntries: 500 };
    if (!cfg.enabled) return;
    const strip = (u) => (cfg.fullUrls ? u || '' : siteOf(u) || '');
    this.log.unshift({
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      t: Date.now(),
      type: entry.type || 'tab',
      action: entry.action || 'closed',
      url: strip(entry.url).slice(0, 2048),
      source: strip(entry.source).slice(0, 2048),
      sourceSite: siteOf(entry.source) || entry.sourceSite || '',
      site: siteOf(entry.url) || entry.site || '',
      reason: String(entry.reason || '').slice(0, 200),
    });
    if (this.log.length > cfg.maxEntries) this.log.length = cfg.maxEntries;
    this.scheduleFlush();
  }

  resetStats() {
    this.stats = emptyStats();
    this.scheduleFlush();
  }

  clearLog() {
    this.log = [];
    this.scheduleFlush();
  }

  snapshot() {
    this.rollover();
    return this.stats;
  }

  scheduleFlush() {
    this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, FLUSH_DELAY_MS);
  }

  async flush() {
    if (!this.dirty) return;
    this.dirty = false;
    try {
      await setLocal({ stats: this.stats, log: this.log });
    } catch (err) {
      console.warn('[TabShield] could not save statistics:', err);
    }
  }
}
