// Website rules: trusted sites (whitelist), per-site tab caps, block list,
// temporary exceptions and temporary restrictions.
//
// Everything above the "Chrome glue" line is pure and unit-tested.

import { hostMatchesDomain, normalizeDomainInput } from './domain.js';
import { MODES } from './defaults.js';
import { buildFocusDnrRules } from './focus.js';

export const RULE_KINDS = ['trusted', 'limited', 'blocked'];
export const MAX_RULES = 1000;

/**
 * Validate a rule coming from the UI or storage. Returns a clean rule or null.
 *
 * kind "trusted": may open tabs (allowTabs) and/or windows (allowWindows) without
 *                 the suspicious-activity checks; bypassLimit lets its new tabs
 *                 exceed the global limit; maxTabs optionally caps its open tabs.
 * kind "limited": ("Custom" in the UI) not trusted; optional maxTabs cap and/or its own mode.
 * maxPerHour:     optional cap on NEW tabs/windows this site may open per hour (trusted/limited).
 * mode:           optional per-site protection mode (strict/balanced/relaxed) used for
 *                 tabs and windows THIS site opens, instead of the global mode.
 * kind "blocked": pages on this domain are blocked from loading
 *                 (declarativeNetRequest) and new tabs/windows to or from it are closed.
 */
export function sanitizeRule(input, now = Date.now()) {
  if (!input || typeof input !== 'object') return null;
  const parsed = normalizeDomainInput(String(input.domain || ''));
  if (!parsed) return null;
  const kind = RULE_KINDS.includes(input.kind) ? input.kind : 'trusted';
  const includeSubdomains = parsed.wildcard ? true : input.includeSubdomains !== false;
  let maxTabs = input.maxTabs === null || input.maxTabs === undefined || input.maxTabs === '' ? null : Number(input.maxTabs);
  if (maxTabs !== null && !(Number.isInteger(maxTabs) && maxTabs >= 0 && maxTabs <= 100)) maxTabs = null;
  const mode = kind !== 'blocked' && MODES.includes(input.mode) ? input.mode : null;
  let maxPerHour = input.maxPerHour === null || input.maxPerHour === undefined || input.maxPerHour === '' ? null : Number(input.maxPerHour);
  if (maxPerHour !== null && !(Number.isInteger(maxPerHour) && maxPerHour >= 1 && maxPerHour <= 500)) maxPerHour = null;
  if (kind === 'blocked') maxPerHour = null;
  if (kind === 'limited' && maxTabs === null && !mode && !maxPerHour) maxTabs = 3;
  let expiresAt = input.expiresAt === null || input.expiresAt === undefined ? null : Number(input.expiresAt);
  if (expiresAt !== null && !(Number.isFinite(expiresAt) && expiresAt > now)) expiresAt = null;
  return {
    id: typeof input.id === 'string' && input.id ? input.id.slice(0, 40) : makeId(),
    domain: parsed.domain,
    includeSubdomains,
    kind,
    allowTabs: kind === 'trusted' ? input.allowTabs !== false : false,
    allowWindows: kind === 'trusted' ? input.allowWindows !== false : false,
    bypassLimit: kind === 'trusted' ? input.bypassLimit === true : false,
    maxTabs: kind === 'blocked' ? null : maxTabs,
    maxPerHour,
    mode,
    expiresAt,
    note: typeof input.note === 'string' ? input.note.slice(0, 120) : '',
    createdAt: Number.isFinite(input.createdAt) ? input.createdAt : now,
  };
}

export function makeId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

export function isRuleActive(rule, now = Date.now()) {
  return !!rule && (rule.expiresAt === null || rule.expiresAt > now);
}

/**
 * Most specific active rule for a host: longest domain wins; at equal length an
 * exact-host rule beats a subdomain rule. Returns null if no rule matches.
 */
export function matchRule(rules, host, now = Date.now()) {
  if (!host || !Array.isArray(rules)) return null;
  let best = null;
  for (const r of rules) {
    if (!isRuleActive(r, now)) continue;
    if (!hostMatchesDomain(host, r.domain, r.includeSubdomains)) continue;
    if (
      !best ||
      r.domain.length > best.domain.length ||
      (r.domain.length === best.domain.length && !r.includeSubdomains && best.includeSubdomains)
    ) {
      best = r;
    }
  }
  return best;
}

/**
 * Insert or replace a rule for the same domain + subdomain scope. Returns a new array.
 */
export function upsertRule(rules, rule) {
  const list = (rules || []).filter(
    (r) => r.id !== rule.id && !(r.domain === rule.domain && r.includeSubdomains === rule.includeSubdomains),
  );
  list.push(rule);
  return list.slice(-MAX_RULES);
}

export function pruneExpiredRules(rules, now = Date.now()) {
  return (rules || []).filter((r) => isRuleActive(r, now));
}

// ---- Temporary restrictions (site -> { until, reason }) -------------------------

export function isRestricted(restrictions, site, now = Date.now()) {
  const r = restrictions && site ? restrictions[site] : null;
  return !!r && r.until > now;
}

export function pruneRestrictions(restrictions, now = Date.now()) {
  const out = {};
  for (const [site, r] of Object.entries(restrictions || {})) {
    if (r && r.until > now) out[site] = r;
  }
  return out;
}

// ---- declarativeNetRequest rules for the block list ----------------------------

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Build DNR dynamic rules for active "blocked" website rules. */
export function buildDnrRules(rules, enabled, now = Date.now()) {
  if (!enabled) return [];
  const out = [];
  let id = 1;
  for (const r of rules || []) {
    if (r.kind !== 'blocked' || !isRuleActive(r, now)) continue;
    const condition = { resourceTypes: ['main_frame', 'sub_frame'] };
    if (r.includeSubdomains) {
      condition.requestDomains = [r.domain]; // matches the domain and all its subdomains
    } else {
      condition.regexFilter = `^https?://${escapeRegex(r.domain)}(:[0-9]+)?([/?#]|$)`;
    }
    out.push({ id: id++, priority: 5, action: { type: 'block' }, condition }); // 5: above the allow-list (site-blocks.js)
  }
  return out;
}

// ---- Chrome glue ---------------------------------------------------------------

/**
 * Replace all dynamic DNR rules with the block list (+ focus sites while focus hours are on)
 * + `extra` rules (categories, used-up time limits, allow-list; see site-blocks.js).
 */
export async function syncDnrRules(rules, enabled, focusSites = [], extra = []) {
  if (!chrome.declarativeNetRequest) return;
  try {
    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: existing.map((r) => r.id),
      addRules: buildDnrRules(rules, enabled).concat(buildFocusDnrRules(focusSites), extra),
    });
  } catch (err) {
    console.warn('[TabShield] DNR sync failed:', err);
  }
}
