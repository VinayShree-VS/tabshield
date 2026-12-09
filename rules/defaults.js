// Default settings, the settings sanitiser and fixed lists. Pure module.

import { DEFAULT_SCHEDULE, sanitizeSchedule } from './schedule.js';
import { DEFAULT_FOCUS, sanitizeFocus } from './focus.js';
import { DEFAULT_SITE_TIME, sanitizeSiteTime } from './site-time.js';
import { DEFAULT_ALLOW_LIST, sanitizeAllowList, sanitizeCategories } from './site-blocks.js';
import { parseHM } from './schedule.js';

export const MODES = ['strict', 'balanced', 'relaxed'];
export const LANGUAGES = ['auto', 'en', 'hi'];
export const AUTO_OPEN = ['ask', 'auto', 'off'];
export const LIMIT_ACTIONS = ['block', 'oldest'];

export const LIMIT_PRESETS = [3, 5, 10, 15, 20, 0]; // 0 = unlimited
export const MAX_CUSTOM_LIMIT = 500;

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  mode: 'balanced',
  tabLimit: 5, // 0 = unlimited

  // Tab limit behaviour
  countPinnedTabs: true, // pinned tabs are never closed; this only decides whether they use up the limit
  countPopupWindows: true, // tabs in website pop-up windows count toward the limit
  protectActiveTab: true, // never close the tab you are using
  enforceOnUserTabs: false, // also close tabs YOU open (Ctrl+T, bookmarks…) once the limit is reached
  windowTabLimit: 0, // max tabs in any one window; 0 = off
  warnBeforeLimit: true, // badge turns orange when one tab is left, red when full
  limitAction: 'block', // at the limit: 'block' the new tab, or close your 'oldest' (least used) tab instead

  // Links closed by the limit are kept in "Saved for later"
  savedTabs: {
    enabled: true,
    autoOpen: 'ask', // when a slot frees up: 'ask' (notification) | 'auto' (open it) | 'off'
  },

  // Tab care
  sleepTabs: { enabled: false, minutes: 30 }, // unload tabs you haven't used for a while
  oldTabDays: 7, // "old tabs" = not used for this many days
  autoGroup: false, // put tabs of the same site into a tab group automatically

  // Time spent on websites (this computer only) and daily time limits per site
  trackTime: false,
  siteTime: DEFAULT_SITE_TIME,

  // More blocking: ready-made categories, and "only these sites" mode
  blockCategories: [], // e.g. ['social', 'adult']
  allowList: DEFAULT_ALLOW_LIST,

  // Block distracting sites on chosen days and hours
  focus: DEFAULT_FOCUS,

  contextMenu: true, // right-click menu entries
  includeIncognito: true, // also guard private windows (if Chrome allows the extension there)
  syncSettings: false, // sync settings/rules/profiles through your Google account
  weeklySummary: true, // Monday notification with last week's numbers
  language: 'auto', // 'auto' | 'en' | 'hi'

  // Website protection
  windowProtection: true, // evaluate new windows opened by websites
  tabProtection: true, // evaluate new tabs opened by websites (bursts, restricted sites, Strict cross-site rule)
  redirectProtection: true, // close new tabs that bounce through redirect chains
  allowAuthPaymentWindows: true, // always allow known sign-in / payment providers
  autoRestrict: true, // temporarily restrict a site that floods tabs
  restrictMinutes: 10,
  tabUnderProtection: true, // bring your tab back when a site redirects it while opening a new tab
  duplicateTabs: true, // a website opening a page you already have open -> switch to that tab instead

  // A different tab limit on chosen days/hours (see schedule.js)
  schedule: DEFAULT_SCHEDULE,

  // Optional: needs the user to grant site access in Settings
  enhancedClickDetection: false,

  // No notifications during these hours (every day)
  quietHours: { enabled: false, start: '22:00', end: '07:00' },

  notifications: {
    enabled: true,
    limitReached: true,
    blockedTab: true,
    blockedWindow: true,
    siteRestricted: true,
    protectionDisabled: true,
  },

  log: {
    enabled: true,
    fullUrls: true, // false = store only the site (e.g. "example.com")
    maxEntries: 500,
  },

  theme: 'system', // 'system' | 'light' | 'dark'
  startupGraceSeconds: 20,
});

/** Per-mode thresholds used by the protection engine. */
export const MODE_POLICY = Object.freeze({
  strict: {
    burstCount: 2, // 2nd new tab from the same site within burstWindowMs is a burst
    burstWindowMs: 3000,
    redirectHops: 1,
    closeWebsiteWindows: 'all', // every website-opened window unless allowed
    closeCrossSiteTabs: true, // website-opened tabs going to another site
    restrictOnBurst: true,
  },
  balanced: {
    burstCount: 3,
    burstWindowMs: 2500,
    redirectHops: 2,
    closeWebsiteWindows: 'suspicious', // cross-site pop-up windows
    closeCrossSiteTabs: false,
    restrictOnBurst: true,
  },
  relaxed: {
    burstCount: 0, // off
    burstWindowMs: 0,
    redirectHops: 0, // off
    closeWebsiteWindows: 'none',
    closeCrossSiteTabs: false,
    restrictOnBurst: false,
  },
});

export const MODE_INFO = Object.freeze({
  strict: {
    label: 'Strict',
    summary: 'Closes every new window a website opens and cross-site tabs, unless you allow the site.',
  },
  balanced: {
    label: 'Balanced',
    summary: 'Closes suspicious pop-ups, tab floods and redirect chains. Allows normal links.',
  },
  relaxed: {
    label: 'Relaxed',
    summary: 'Allows new windows. Only the tab limit and your block list apply.',
  },
});

/**
 * Well-known sign-in and payment providers. A new window or tab that goes to one
 * of these is treated as a legitimate destination (when allowAuthPaymentWindows
 * is on). Matching includes subdomains. Bank 3-D Secure pages vary per bank and
 * cannot be listed — trust your bank's domain in Website rules if needed.
 */
export const AUTH_PAYMENT_DOMAINS = Object.freeze([
  // Sign-in
  'accounts.google.com', 'login.microsoftonline.com', 'login.live.com', 'login.microsoft.com',
  'appleid.apple.com', 'idmsa.apple.com', 'github.com', 'gitlab.com', 'bitbucket.org',
  'facebook.com', 'login.yahoo.com', 'api.twitter.com', 'x.com', 'linkedin.com',
  'discord.com', 'slack.com', 'zoom.us', 'okta.com', 'auth0.com', 'onelogin.com',
  'duosecurity.com', 'id.atlassian.com', 'amazon.com',
  // Payments
  'paypal.com', 'paypal.me', 'checkout.stripe.com', 'hooks.stripe.com', 'js.stripe.com', 'stripe.com',
  'razorpay.com', 'paytm.com', 'paytm.in', 'payu.in', 'payumoney.com', 'ccavenue.com', 'cashfree.com',
  'billdesk.com', 'phonepe.com', 'instamojo.com', 'pay.google.com', 'pay.amazon.com', 'pay.amazon.in',
  'adyen.com', 'braintreegateway.com', 'squareup.com', 'klarna.com', 'afterpay.com', 'wise.com',
]);

/** Deep-merge stored settings over defaults and clamp every value to a valid range. */
export function sanitizeSettings(input) {
  const s = input && typeof input === 'object' ? input : {};
  const d = DEFAULT_SETTINGS;
  const bool = (v, def) => (typeof v === 'boolean' ? v : def);
  const int = (v, def, min, max) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= min && n <= max ? n : def;
  };
  const n = s.notifications && typeof s.notifications === 'object' ? s.notifications : {};
  const l = s.log && typeof s.log === 'object' ? s.log : {};
  const sv = s.savedTabs && typeof s.savedTabs === 'object' ? s.savedTabs : {};
  const sl = s.sleepTabs && typeof s.sleepTabs === 'object' ? s.sleepTabs : {};
  const q = s.quietHours && typeof s.quietHours === 'object' ? s.quietHours : {};
  return {
    enabled: bool(s.enabled, d.enabled),
    mode: MODES.includes(s.mode) ? s.mode : d.mode,
    tabLimit: int(s.tabLimit, d.tabLimit, 0, MAX_CUSTOM_LIMIT),
    countPinnedTabs: bool(s.countPinnedTabs, d.countPinnedTabs),
    countPopupWindows: bool(s.countPopupWindows, d.countPopupWindows),
    protectActiveTab: bool(s.protectActiveTab, d.protectActiveTab),
    enforceOnUserTabs: bool(s.enforceOnUserTabs, d.enforceOnUserTabs),
    windowTabLimit: int(s.windowTabLimit, d.windowTabLimit, 0, 100),
    warnBeforeLimit: bool(s.warnBeforeLimit, d.warnBeforeLimit),
    limitAction: LIMIT_ACTIONS.includes(s.limitAction) ? s.limitAction : d.limitAction,
    savedTabs: {
      enabled: bool(sv.enabled, d.savedTabs.enabled),
      autoOpen: AUTO_OPEN.includes(sv.autoOpen) ? sv.autoOpen : d.savedTabs.autoOpen,
    },
    sleepTabs: {
      enabled: bool(sl.enabled, d.sleepTabs.enabled),
      minutes: int(sl.minutes, d.sleepTabs.minutes, 5, 1440),
    },
    oldTabDays: int(s.oldTabDays, d.oldTabDays, 1, 365),
    autoGroup: bool(s.autoGroup, d.autoGroup),
    trackTime: bool(s.trackTime, d.trackTime),
    siteTime: sanitizeSiteTime(s.siteTime),
    blockCategories: sanitizeCategories(s.blockCategories),
    allowList: sanitizeAllowList(s.allowList),
    quietHours: {
      enabled: bool(q.enabled, d.quietHours.enabled),
      start: parseHM(q.start) === null ? d.quietHours.start : String(q.start).trim().padStart(5, '0'),
      end: parseHM(q.end) === null ? d.quietHours.end : String(q.end).trim().padStart(5, '0'),
    },
    focus: sanitizeFocus(s.focus),
    contextMenu: bool(s.contextMenu, d.contextMenu),
    includeIncognito: bool(s.includeIncognito, d.includeIncognito),
    syncSettings: bool(s.syncSettings, d.syncSettings),
    weeklySummary: bool(s.weeklySummary, d.weeklySummary),
    language: LANGUAGES.includes(s.language) ? s.language : d.language,
    windowProtection: bool(s.windowProtection, d.windowProtection),
    tabProtection: bool(s.tabProtection, d.tabProtection),
    redirectProtection: bool(s.redirectProtection, d.redirectProtection),
    allowAuthPaymentWindows: bool(s.allowAuthPaymentWindows, d.allowAuthPaymentWindows),
    autoRestrict: bool(s.autoRestrict, d.autoRestrict),
    restrictMinutes: int(s.restrictMinutes, d.restrictMinutes, 1, 1440),
    tabUnderProtection: bool(s.tabUnderProtection, d.tabUnderProtection),
    duplicateTabs: bool(s.duplicateTabs, d.duplicateTabs),
    schedule: sanitizeSchedule(s.schedule),
    enhancedClickDetection: bool(s.enhancedClickDetection, d.enhancedClickDetection),
    notifications: {
      enabled: bool(n.enabled, d.notifications.enabled),
      limitReached: bool(n.limitReached, d.notifications.limitReached),
      blockedTab: bool(n.blockedTab, d.notifications.blockedTab),
      blockedWindow: bool(n.blockedWindow, d.notifications.blockedWindow),
      siteRestricted: bool(n.siteRestricted, d.notifications.siteRestricted),
      protectionDisabled: bool(n.protectionDisabled, d.notifications.protectionDisabled),
    },
    log: {
      enabled: bool(l.enabled, d.log.enabled),
      fullUrls: bool(l.fullUrls, d.log.fullUrls),
      maxEntries: int(l.maxEntries, d.log.maxEntries, 50, 5000),
    },
    theme: ['system', 'light', 'dark'].includes(s.theme) ? s.theme : d.theme,
    startupGraceSeconds: int(s.startupGraceSeconds, d.startupGraceSeconds, 0, 120),
  };
}

/** Apply a partial patch (from the UI) on top of current settings, then sanitise. */
export function patchSettings(current, patch) {
  const p = patch && typeof patch === 'object' ? patch : {};
  return sanitizeSettings({
    ...current,
    ...p,
    notifications: { ...current.notifications, ...(p.notifications || {}) },
    log: { ...current.log, ...(p.log || {}) },
    schedule: { ...current.schedule, ...(p.schedule || {}) },
    savedTabs: { ...current.savedTabs, ...(p.savedTabs || {}) },
    sleepTabs: { ...current.sleepTabs, ...(p.sleepTabs || {}) },
    focus: { ...current.focus, ...(p.focus || {}) },
    siteTime: { ...current.siteTime, ...(p.siteTime || {}) },
    allowList: { ...current.allowList, ...(p.allowList || {}) },
    quietHours: { ...current.quietHours, ...(p.quietHours || {}) },
  });
}
