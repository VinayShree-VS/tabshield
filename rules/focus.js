// Focus hours: block chosen distracting sites only on chosen days and hours
// (e.g. YouTube and social media Mon–Fri 09:00–17:00). Pure, unit-tested.
// Blocking itself uses declarativeNetRequest dynamic rules, like the block list.

import { isScheduleActive, parseHM } from './schedule.js';
import { normalizeDomainInput, hostMatchesDomain } from './domain.js';

export const MAX_FOCUS_SITES = 200;
/** DNR rule ids for focus sites start here (block-list rules use 1…MAX_RULES). */
export const FOCUS_RULE_ID_BASE = 100000;

export const DEFAULT_FOCUS = Object.freeze({
  enabled: false,
  sites: [],
  days: [1, 2, 3, 4, 5],
  start: '09:00',
  end: '17:00',
});

export function sanitizeFocus(input) {
  const f = input && typeof input === 'object' ? input : {};
  const d = DEFAULT_FOCUS;
  const sites = [];
  for (const raw of Array.isArray(f.sites) ? f.sites : []) {
    const parsed = normalizeDomainInput(String(raw || ''));
    if (parsed && !sites.includes(parsed.domain)) sites.push(parsed.domain);
    if (sites.length >= MAX_FOCUS_SITES) break;
  }
  const days = Array.isArray(f.days)
    ? [...new Set(f.days.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort()
    : [...d.days];
  return {
    enabled: typeof f.enabled === 'boolean' ? f.enabled : d.enabled,
    sites,
    days,
    start: parseHM(f.start) === null ? d.start : String(f.start).trim().padStart(5, '0'),
    end: parseHM(f.end) === null ? d.end : String(f.end).trim().padStart(5, '0'),
  };
}

/** Are focus hours in effect at `date` (local time)? Same day/overnight rules as the schedule. */
export function isFocusActive(focus, date = new Date()) {
  return !!focus && focus.enabled && Array.isArray(focus.sites) && focus.sites.length > 0 && isScheduleActive(focus, date);
}

/** Is `host` one of the focus sites (domain + subdomains)? */
export function isFocusHost(focus, host) {
  return !!host && !!focus && (focus.sites || []).some((d) => hostMatchesDomain(host, d, true));
}

/** DNR rules that block the focus sites (main pages only). */
export function buildFocusDnrRules(sites) {
  return (sites || []).slice(0, MAX_FOCUS_SITES).map((domain, i) => ({
    id: FOCUS_RULE_ID_BASE + i,
    priority: 5, // same as the block list: above the allow-list (site-blocks.js)
    action: { type: 'block' },
    condition: { requestDomains: [domain], resourceTypes: ['main_frame'] },
  }));
}
