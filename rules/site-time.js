// Time spent on websites, and daily time limits per site (e.g. YouTube 30 min a day).
// Only the site name and minutes are kept, on this computer, for 14 days. Pure, unit-tested.
//
// usage = { days: { 'YYYY-MM-DD': { 'www.youtube.com': ms, … } } }  (host names; insights group them by site)

import { normalizeDomainInput, hostMatchesDomain, siteOfHost } from './domain.js';

/** 'YYYY-MM-DD' in local time (same as statistics.js; kept here to avoid an import cycle). */
export function dayKey(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const KEEP_DAYS = 14;
export const MAX_TIME_LIMITS = 50;
export const MAX_SITES_PER_DAY = 300;
/** Longest stretch counted at once: protects against sleeping computers / lost events. */
export const MAX_SLICE_MS = 2 * 60000;

export const DEFAULT_SITE_TIME = Object.freeze({ enabled: false, limits: [] });

export function sanitizeSiteTime(input) {
  const s = input && typeof input === 'object' ? input : {};
  const limits = [];
  for (const x of Array.isArray(s.limits) ? s.limits : []) {
    const parsed = x && normalizeDomainInput(String(x.domain || ''));
    const minutes = Number(x && x.minutes);
    if (!parsed || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440) continue;
    if (limits.some((l) => l.domain === parsed.domain.replace(/^www\./, ''))) continue;
    limits.push({ domain: parsed.domain.replace(/^www\./, ''), minutes });
    if (limits.length >= MAX_TIME_LIMITS) break;
  }
  return { enabled: typeof s.enabled === 'boolean' ? s.enabled : DEFAULT_SITE_TIME.enabled, limits };
}

export function sanitizeUsage(input, now = Date.now()) {
  const days = {};
  const src = input && typeof input === 'object' && input.days && typeof input.days === 'object' ? input.days : {};
  const oldest = dayKey(now - (KEEP_DAYS - 1) * 86400000);
  for (const [k, v] of Object.entries(src)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || k < oldest || !v || typeof v !== 'object') continue;
    const day = {};
    for (const [site, ms] of Object.entries(v)) if (Number.isFinite(ms) && ms > 0 && site.length <= 253) day[site] = Math.round(ms);
    days[k] = day;
  }
  return { days };
}

/** Add `ms` of active time on `site` (a host name) to the day of `now`. Returns a new usage object. */
export function addUsage(usage, site, ms, now = Date.now()) {
  const base = sanitizeUsage(usage, now);
  if (!site || !(ms > 0)) return base;
  const key = dayKey(now);
  const day = { ...(base.days[key] || {}) };
  if (!(site in day) && Object.keys(day).length >= MAX_SITES_PER_DAY) return base;
  day[site] = (day[site] || 0) + Math.min(ms, MAX_SLICE_MS);
  return { days: { ...base.days, [key]: day } };
}

/** Milliseconds spent today on `domain` (and its subdomains / sites under it). */
export function usedToday(usage, domain, now = Date.now()) {
  const day = (usage && usage.days && usage.days[dayKey(now)]) || {};
  let ms = 0;
  for (const [host, v] of Object.entries(day)) if (hostMatchesDomain(host, domain, true)) ms += v;
  return ms;
}

/** The limit that covers `host`, or null. */
export function limitFor(siteTime, host) {
  if (!siteTime || !host) return null;
  return (siteTime.limits || []).find((l) => hostMatchesDomain(host, l.domain, true)) || null;
}

/** Minutes left today for the limit covering `host` (null = no limit). */
export function minutesLeft(siteTime, usage, host, now = Date.now()) {
  const l = siteTime && siteTime.enabled ? limitFor(siteTime, host) : null;
  if (!l) return null;
  return Math.max(0, Math.ceil(l.minutes - usedToday(usage, l.domain, now) / 60000));
}

/** Domains whose daily time is used up. */
export function overLimit(siteTime, usage, now = Date.now()) {
  if (!siteTime || !siteTime.enabled) return [];
  return (siteTime.limits || []).filter((l) => usedToday(usage, l.domain, now) >= l.minutes * 60000).map((l) => l.domain);
}

/** Top sites (hosts grouped by site, e.g. www./m.youtube.com -> youtube.com) over the last `days` days. [{ site, ms }] */
export function topSites(usage, days = 1, n = 5, now = Date.now()) {
  const sum = {};
  for (let i = 0; i < days; i++) {
    const day = (usage && usage.days && usage.days[dayKey(now - i * 86400000)]) || {};
    for (const [host, ms] of Object.entries(day)) {
      const site = siteOfHost(host) || host;
      sum[site] = (sum[site] || 0) + ms;
    }
  }
  return Object.entries(sum)
    .map(([site, ms]) => ({ site, ms }))
    .sort((a, b) => b.ms - a.ms)
    .slice(0, n);
}

/** Total time over the last `days` days, and per day (oldest first) for a small chart. */
export function totals(usage, days = 7, now = Date.now()) {
  const perDay = [];
  for (let i = days - 1; i >= 0; i--) {
    const key = dayKey(now - i * 86400000);
    const day = (usage && usage.days && usage.days[key]) || {};
    perDay.push({ day: key, ms: Object.values(day).reduce((a, b) => a + b, 0) });
  }
  return { total: perDay.reduce((a, d) => a + d.ms, 0), perDay };
}

/** "1 h 5 min", "12 min", "< 1 min" */
export function fmtDuration(ms) {
  const m = Math.floor((ms || 0) / 60000);
  if (m < 1) return '< 1 min';
  const h = Math.floor(m / 60);
  return h ? `${h} h ${m % 60} min` : `${m} min`;
}
