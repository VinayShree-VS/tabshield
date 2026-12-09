// Weekly summary: what was blocked in the last 7 days, compared with the week
// before, and which site caused the most trouble. Pure, unit-tested.

import { dayKey } from './statistics.js';

const DAY = 86400000;
const COUNTERS = ['blockedTabs', 'blockedWindows', 'limitHits', 'tabUnders', 'duplicates'];

/** Sum the daily counters for the `days` days ending with (and including) `end`. */
export function sumDays(history, end, days = 7) {
  const out = Object.fromEntries(COUNTERS.map((c) => [c, 0]));
  for (let i = 0; i < days; i++) {
    const h = (history || {})[dayKey(end - i * DAY)] || {};
    for (const c of COUNTERS) out[c] += h[c] || 0;
  }
  return out;
}

/** Summary of the 7 days ending yesterday (a complete week), plus the week before. */
export function weeklySummary({ history, log, now = Date.now() }) {
  const end = now - DAY;
  const week = sumDays(history, end, 7);
  const prev = sumDays(history, end - 7 * DAY, 7);
  const blocked = week.blockedTabs + week.blockedWindows;
  const prevBlocked = prev.blockedTabs + prev.blockedWindows;
  const since = now - 8 * DAY;
  const counts = {};
  for (const e of log || []) {
    if (e.t < since) continue;
    if ((e.action === 'closed' || e.action === 'closed-window') && e.sourceSite && e.sourceSite !== 'You') {
      counts[e.sourceSite] = (counts[e.sourceSite] || 0) + 1;
    }
  }
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0] || null;
  return { ...week, blocked, prevBlocked, topSource: top ? top[0] : '', topCount: top ? top[1] : 0 };
}

/** Monday 09:00 (local time) of the week containing `now`. */
export function weekStart(now = Date.now()) {
  const d = new Date(now);
  const back = (d.getDay() + 6) % 7; // days since Monday
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - back, 9, 0, 0, 0);
  return monday.getTime() > now ? monday.getTime() - 7 * DAY : monday.getTime();
}

/** Is a weekly summary due? Once per week, from Monday 09:00. */
export function weeklyDue(lastAt, now = Date.now()) {
  return !(lastAt >= weekStart(now));
}
