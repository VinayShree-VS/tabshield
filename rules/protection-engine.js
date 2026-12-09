// Protection engine: pure decision logic for tabs/windows opened by websites.
// The tab manager gathers the facts; this module only decides. Unit-tested.

import { AUTH_PAYMENT_DOMAINS, MODE_POLICY } from './defaults.js';
import { hostMatchesDomain, hostOf, isBlankUrl, isWebUrl, siteOf } from './domain.js';

export const REASONS = Object.freeze({
  'blocked-destination': 'Destination is on your block list',
  'blocked-source': 'Opened by a site on your block list',
  'site-cap': 'Site exceeded its tab allowance',
  'restricted-source': 'Site is temporarily restricted for opening too many tabs',
  burst: 'Rapid tab flood from one site',
  'strict-window': 'Strict mode: website opened a new window',
  'suspicious-popup': 'Suspicious pop-up window to another site',
  'strict-cross-site-tab': 'Strict mode: website opened a tab on another site',
  redirect: 'New tab bounced through a redirect chain',
  limit: 'Tab limit reached',
  'window-limit': 'Window tab limit reached',
  'site-rate': 'Site reached its new-tabs-per-hour allowance',
  'tab-under': 'Site redirected your tab while opening a new one (tab-under)',
});

export function isAuthPaymentHost(host) {
  if (!host) return false;
  return AUTH_PAYMENT_DOMAINS.some((d) => hostMatchesDomain(host, d, true));
}

/**
 * Decide what to do with a new tab or window opened by a website.
 *
 * ctx = {
 *   settings, isWindow, windowType ('normal' | 'popup'), sourceUrl, destUrl,
 *   sourceRule, destRule,          // result of matchRule() or null
 *   sourceRestricted,              // boolean
 *   userIntent,                    // the user Ctrl/Shift/middle-clicked this link (enhanced detection)
 *   sourceOpenCount,               // tabs currently open that this site opened (excluding this one)
 *   sourceRecentCount,             // tabs/windows this site's rule allowed in the last hour
 *   final,                         // true when we will not get a better destination URL
 * }
 * Returns { action: 'allow' | 'close' | 'wait', code, reason }.
 *   'wait' = the destination is still about:blank; re-evaluate once it navigates.
 */
export function evaluateTarget(ctx) {
  const s = ctx.settings;
  const allow = (code = 'allowed', reason = '') => ({ action: 'allow', code, reason });
  const close = (code) => ({ action: 'close', code, reason: REASONS[code] || code });

  if (!s.enabled) return allow('disabled');

  const srcRule = ctx.sourceRule || null;
  const dstRule = ctx.destRule || null;
  const destBlank = isBlankUrl(ctx.destUrl);
  const destHost = hostOf(ctx.destUrl);
  const srcSite = siteOf(ctx.sourceUrl);
  const crossSite = !destBlank && (!srcSite || siteOf(ctx.destUrl) !== srcSite);

  // 1. Explicit block list always wins, in every mode.
  if (dstRule && dstRule.kind === 'blocked') return close('blocked-destination');
  if (srcRule && srcRule.kind === 'blocked') return close('blocked-source');

  // 2. Per-site allowance ("example.com may have at most 3 tabs open").
  if (srcRule && srcRule.maxTabs !== null && srcRule.maxTabs !== undefined) {
    if ((ctx.sourceOpenCount || 0) >= srcRule.maxTabs) return close('site-cap');
  }
  // 2b. Per-site rate ("example.com may open at most 10 new tabs per hour").
  if (srcRule && srcRule.maxPerHour) {
    if ((ctx.sourceRecentCount || 0) >= srcRule.maxPerHour) return close('site-rate');
  }

  // 3. The user explicitly asked for this (modifier-click with enhanced detection).
  if (ctx.userIntent) return allow('user-intent', 'You opened this link');

  // 4. Trusted source or trusted destination.
  if (srcRule && srcRule.kind === 'trusted' && (ctx.isWindow ? srcRule.allowWindows : srcRule.allowTabs)) {
    return allow('trusted-source', 'Trusted site');
  }
  if (dstRule && dstRule.kind === 'trusted' && (ctx.isWindow ? dstRule.allowWindows : dstRule.allowTabs)) {
    return allow('trusted-destination', 'Trusted destination');
  }

  // 5. Relaxed mode: only the block list, site allowances and the tab limit apply.
  if (s.mode === 'relaxed') return allow('relaxed');

  // 6. Pages opened by non-web sources (other extensions, PDF viewer, chrome:// pages).
  if (ctx.sourceUrl && !isWebUrl(ctx.sourceUrl)) return allow('non-web-source');

  // 7. Known sign-in / payment destinations.
  if (s.allowAuthPaymentWindows && destHost && isAuthPaymentHost(destHost)) {
    return allow('auth-payment', 'Sign-in or payment provider');
  }

  // 8. A site that recently flooded tabs is restricted.
  if (ctx.sourceRestricted && (crossSite || destBlank)) {
    if (destBlank && !ctx.final) return { action: 'wait', code: 'pending-url', reason: '' };
    return close('restricted-source');
  }

  // 9. New windows.
  if (ctx.isWindow && s.windowProtection) {
    if (s.mode === 'strict') {
      // Wait for the real destination so sign-in/payment windows can still be recognised.
      if (destBlank && !ctx.final) return { action: 'wait', code: 'pending-url', reason: '' };
      return close('strict-window');
    }
    if (s.mode === 'balanced' && ctx.windowType === 'popup') {
      if (destBlank) {
        return ctx.final ? allow('blank-popup') : { action: 'wait', code: 'pending-url', reason: '' };
      }
      if (crossSite) return close('suspicious-popup');
    }
    return allow();
  }

  // 10. New tabs (Strict only closes cross-site tabs; Balanced relies on burst/redirect checks).
  if (!ctx.isWindow && s.tabProtection && s.mode === 'strict') {
    if (destBlank) return ctx.final ? allow('blank-tab') : { action: 'wait', code: 'pending-url', reason: '' };
    if (crossSite) return close('strict-cross-site-tab');
  }

  return allow();
}

// ---- Burst detection -------------------------------------------------------------

/**
 * Tracks recent tabs opened per source site, to detect floods.
 * State is plain data so it can be persisted across service-worker restarts.
 */
export class BurstTracker {
  constructor(state) {
    this.state = state && typeof state === 'object' ? state : {}; // site -> [{ tabId, t }]
  }

  /**
   * Record a new target. Returns { burst, tabIds } where tabIds are the tabs of
   * this burst that should be closed (every one except the first, which is most
   * likely the tab the user actually wanted).
   */
  record(site, tabId, now, policy) {
    if (!site || !policy || !policy.burstCount) return { burst: false, tabIds: [] };
    const windowMs = policy.burstWindowMs;
    const list = (this.state[site] || []).filter((e) => now - e.t <= windowMs && e.tabId !== tabId);
    list.push({ tabId, t: now });
    this.state[site] = list;
    if (list.length >= policy.burstCount) {
      return { burst: true, tabIds: list.slice(1).map((e) => e.tabId) };
    }
    return { burst: false, tabIds: [] };
  }

  prune(now, maxAgeMs = 10000) {
    for (const [site, list] of Object.entries(this.state)) {
      const kept = list.filter((e) => now - e.t <= maxAgeMs);
      if (kept.length) this.state[site] = kept;
      else delete this.state[site];
    }
  }
}

// ---- Redirect-chain detection ---------------------------------------------------

/**
 * commits: main-frame navigations of a new tab, oldest first:
 *   [{ site, redirect }]  where redirect = Chrome reported a client or server redirect.
 * A "hop" is a redirect that lands on a different site than the previous commit.
 */
export function assessRedirects(commits, mode) {
  const policy = MODE_POLICY[mode];
  if (!policy || !policy.redirectHops || !Array.isArray(commits) || commits.length < 2) return false;
  let hops = 0;
  const sites = new Set();
  for (let i = 0; i < commits.length; i++) {
    const c = commits[i];
    if (c.site) sites.add(c.site);
    if (i > 0 && c.redirect && c.site && c.site !== commits[i - 1].site) hops++;
  }
  return hops >= policy.redirectHops && sites.size >= 2;
}

// ---- Tab-under detection -----------------------------------------------------------

/** A page that redirects ITSELF this soon after opening a new tab is doing a tab-under. */
export const TAB_UNDER_WINDOW_MS = 2500;

// Navigations the user started (address bar, bookmarks, reload…) are never tab-unders.
const USER_TRANSITIONS = new Set([
  'typed', 'auto_bookmark', 'generated', 'keyword', 'keyword_generated', 'reload', 'start_page', 'auto_toplevel',
]);

/**
 * opener = { t, site, url }: this tab opened a new tab/window at time t while showing url.
 * commit = webNavigation.onCommitted details for the same tab's main frame.
 * True when the tab was sent to another site by the page itself within the window.
 */
export function isTabUnder({ opener, commit, now, mode }) {
  if (!opener || !commit || mode === 'relaxed') return false;
  if (now - opener.t > TAB_UNDER_WINDOW_MS) return false;
  if (USER_TRANSITIONS.has(commit.transitionType)) return false;
  const q = commit.transitionQualifiers || [];
  if (q.includes('forward_back') || q.includes('from_address_bar')) return false;
  const site = siteOf(commit.url);
  if (!site || site === opener.site) return false;
  if (isAuthPaymentHost(hostOf(commit.url))) return false;
  return true;
}
