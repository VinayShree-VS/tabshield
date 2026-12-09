// The Guard: wires Chrome events to the pure policies.
//
// Every event is processed through ONE serialized queue (run()), so ten tabs
// opened in the same millisecond are handled one after another against a fresh
// tabs snapshot — no races, no double closes. Tracking state lives in
// chrome.storage.session so a sleeping/restarted service worker picks up where
// it left off; the browser restarting starts a fresh session.
//
// Loop safety: the guard only closes tabs. It creates a tab solely when the user
// clicks "Reopen" (marked as opened by the user), and it navigates a tab only to
// bring it back from a tab-under redirect (once per opener event).

import { MODE_POLICY, patchSettings, DEFAULT_SETTINGS, sanitizeSettings } from './defaults.js';
import { hostOf, isWebUrl, siteOf, urlWithoutHash, isBlankUrl, hostMatchesDomain } from './domain.js';
import { planAdmission, isCountableTab, pickOldestTab } from './limit-policy.js';
import {
  BurstTracker,
  REASONS,
  assessRedirects,
  evaluateTarget,
  isAuthPaymentHost,
  isTabUnder,
  TAB_UNDER_WINDOW_MS,
} from './protection-engine.js';
import {
  isRestricted,
  matchRule,
  pruneExpiredRules,
  pruneRestrictions,
  sanitizeRule,
  syncDnrRules,
  upsertRule,
} from './whitelist-manager.js';
import { WindowTracker, closeWebsiteWindow } from './window-manager.js';
import { Statistics } from './statistics.js';
import { Notifier } from './notifier.js';
import { ClickIntents, hasIntentPermission, syncIntentScript } from './click-intent.js';
import { effectiveLimit, isScheduleActive } from './schedule.js';
import { buildBackup, mergeRules, parseBackup } from './backup.js';
import { isFocusActive, isFocusHost } from './focus.js';
import { addUsage, minutesLeft, overLimit, sanitizeUsage, topSites, totals, usedToday, limitFor, fmtDuration, dayKey } from './site-time.js';
import { allowedByList, buildAllowListDnrRules, buildCategoryDnrRules, buildTimeDnrRules, categoryOf, CATEGORIES } from './site-blocks.js';
import { addSession, removeSession, sanitizeSessions } from './sessions.js';
import { applyPolicy, policyKeys, policyPatch } from './policy.js';
import { allProfiles, matchingProfileId, patchFromSettings, sanitizeProfile, sanitizeProfiles, isBuiltinId, BUILTIN_PROFILES, restoreAfterProfile } from './profiles.js';
import { addSaved, nextQueued, removeSaved, sanitizeSaved } from './saved.js';
import { findDuplicates, findOldTabs, findSleepCandidates, planGroups } from './tab-care.js';
import { weeklyDue, weeklySummary } from './summary.js';
import { hashPin, isRecoveryCodeShaped, isValidLock, lockoutMs, makeRecoveryCode, normalizeRecoveryCode, UNLOCK_MS, validatePin, verifyPin } from './lock.js';
import { packSync, readSync, writeSync, META_KEY, payloadOf, hashString } from './sync.js';
import { MENU, setupMenus } from './context-menu.js';
import { resolveLang, t } from './i18n.js';
import {
  getLocal,
  getSession,
  loadRestrictions,
  loadRules,
  loadSettings,
  saveRestrictions,
  saveRules,
  saveSettings,
  setLocal,
  setSession,
} from './storage-manager.js';

const CLASSIFY_DELAY_MS = 400; // wait this long for "opened by a website" before deciding "opened by you"
const WAIT_URL_MS = 3000; // how long to wait for an about:blank window to navigate
const TRACK_COMMITS_MS = 15000; // watch new tabs for redirect chains this long
const ALLOW_TOKEN_MS = 10000;
const STATE_VERSION = 1;
const SAFE_ALLOW_CODES = new Set(['user-intent', 'trusted-source', 'trusted-destination', 'auth-payment', 'disabled']);
const LIMIT_CODES = new Set(['limit', 'window-limit']);
const HOUR = 3600000;
const SLOT_OFFER_GAP_MS = 60000;
// Requests that only read data; everything else needs the PIN when settings are locked.
// unlock / recoverPin are how you get past the lock, so they must work while locked.
const READ_ONLY = new Set(['getState', 'getLog', 'exportData', 'getOldTabs', 'unlock', 'recoverPin']);
const TIME_SAVE_MS = 60000; // write time usage to storage at most once a minute
const TIME_WARN_MIN = 5; // '5 minutes left' notice
const LOCKED = 'LOCKED';

export const ALARMS = Object.freeze({
  maintenance: 'stg-maintenance',
  resume: 'stg-resume',
  schedule: 'stg-schedule',
  sleep: 'stg-sleep',
  weekly: 'stg-weekly',
  time: 'stg-time',
  focusTimer: 'stg-focus-timer',
});

export class Guard {
  constructor() {
    this.settings = sanitizeSettings(DEFAULT_SETTINGS);
    this.rules = [];
    this.restrictions = {};
    this.pausedUntil = 0;
    this.stats = new Statistics();
    this.notifier = new Notifier();
    this.intents = new ClickIntents();
    this.metas = {};
    this.windows = new WindowTracker();
    this.burst = new BurstTracker();
    this.openers = new Map(); // tabId -> { t, site, url }: tab just opened a new tab/window (tab-under watch)
    this.activeByWindow = new Map(); // windowId -> { current, previous } tab ids, to return you to your tab
    this.graceUntil = 0;
    this.closing = new Set();
    this.allowTokens = [];
    this.saved = []; // "Saved for later" links (storage.local)
    this.customProfiles = []; // the user's own profiles (storage.local)
    this.profileRestore = null; // your own settings from before a profile was chosen
    this.lock = null; // PIN hash (storage.local)
    this.unlockedUntil = 0;
    this.pinFailures = 0;
    this.pinBlockedUntil = 0;
    this.siteOpens = {}; // ruleId -> [timestamps] of tabs a rate-limited site opened (last hour)
    this.focusOn = false;
    this.focusByTimer = false; // focus blocking is on because of the focus timer (not the hours)
    this.focusTimerUntil = 0; // one-click focus session end (storage.local)
    this.sessions = []; // saved windows (storage.local)
    this.policy = {}; // settings fixed by an administrator (chrome.storage.managed)
    this.policyKeys = [];
    this.usage = { days: {} }; // time spent per site (storage.local)
    this.usageSavedAt = 0;
    this.timeCur = null; // { host, since }: the site you are looking at right now
    this.timeBlocked = []; // domains whose daily time is used up (blocked until tomorrow)
    this.timeWarned = {}; // domain -> day: '5 minutes left' shown
    this.idleState = 'active';
    this.groupTimer = null;
    this.lastSavedBySource = {}; // site -> time: a flood saves only its first link
    this.lastSlotOffer = 0;
    this.deviceId = '';
    this.syncState = { lastHash: '', lastAt: 0, error: '' };
    this.syncTimer = null;
    this.tail = Promise.resolve();
    this.readyPromise = null;
    this.badgeTimer = null;
  }

  // ---- lifecycle -----------------------------------------------------------------

  ready() {
    if (!this.readyPromise) this.readyPromise = this.init();
    return this.readyPromise;
  }

  async init() {
    this.settings = await loadSettings();
    this.rules = await loadRules();
    this.restrictions = pruneRestrictions(await loadRestrictions());
    const local = await getLocal(['pausedUntil', 'saved', 'profiles', 'profileRestore', 'lock', 'deviceId', 'syncState', 'lastWeeklyAt', 'sessions', 'usage', 'focusTimerUntil', 'timeWarned']);
    this.pausedUntil = Number(local.pausedUntil) > Date.now() ? Number(local.pausedUntil) : 0;
    this.saved = sanitizeSaved(local.saved);
    this.customProfiles = sanitizeProfiles(local.profiles);
    this.profileRestore = local.profileRestore && typeof local.profileRestore === 'object' ? local.profileRestore : null;
    this.lock = isValidLock(local.lock) ? local.lock : null;
    this.sessions = sanitizeSessions(local.sessions);
    this.usage = sanitizeUsage(local.usage);
    this.focusTimerUntil = Number(local.focusTimerUntil) > Date.now() ? Number(local.focusTimerUntil) : 0;
    this.timeWarned = local.timeWarned && typeof local.timeWarned === 'object' ? local.timeWarned : {};
    await this.loadPolicy();
    try {
      if (chrome.idle) {
        chrome.idle.setDetectionInterval(300);
        this.idleState = await chrome.idle.queryState(300);
      }
    } catch {
      /* ignore */
    }
    this.syncState = { lastHash: '', lastAt: 0, error: '', ...(local.syncState || {}) };
    this.deviceId = typeof local.deviceId === 'string' && local.deviceId ? local.deviceId : Math.random().toString(36).slice(2, 12);
    if (!local.deviceId) await setLocal({ deviceId: this.deviceId });
    // First run: the first weekly summary comes next Monday, not right away.
    if (!local.lastWeeklyAt) await setLocal({ lastWeeklyAt: Date.now() });
    await this.stats.load(this.settings);
    this.notifier.setSettings(this.settings);
    try {
      for (const t of await chrome.tabs.query({ active: true })) {
        if (!this.activeByWindow.has(t.windowId)) this.activeByWindow.set(t.windowId, { current: t.id, previous: null });
      }
    } catch {
      /* ignore */
    }
    const saved = await getSession('guard', null);
    if (saved && saved.v === STATE_VERSION) {
      // Service worker restarted within the same browser session.
      this.metas = saved.metas || {};
      this.windows = new WindowTracker(saved.windows);
      this.burst = new BurstTracker(saved.burst);
      this.graceUntil = saved.graceUntil || 0;
      this.siteOpens = saved.siteOpens || {};
      this.unlockedUntil = saved.unlockedUntil || 0;
      this.pinFailures = saved.pinFailures || 0;
      this.pinBlockedUntil = saved.pinBlockedUntil || 0;
      this.focusOn = !!saved.focusOn;
      this.focusByTimer = !!saved.focusByTimer;
      this.timeCur = saved.timeCur || null;
      this.timeBlocked = Array.isArray(saved.timeBlocked) ? saved.timeBlocked : [];
    } else {
      // New session: browser start, or the extension was installed/updated/reloaded.
      // Every tab that exists now is "existing" and is never closed by the limit.
      await this.baseline();
      // Restored tabs may still be arriving; treat tabs nobody "opened" as restored for a moment.
      this.graceUntil = Date.now() + this.settings.startupGraceSeconds * 1000;
      await this.persist();
    }
  }

  async baseline() {
    const wins = await chrome.windows.getAll({ populate: true });
    this.windows = new WindowTracker();
    this.windows.baseline(wins);
    this.metas = {};
    for (const w of wins) {
      for (const t of w.tabs || []) {
        this.metas[t.id] = { id: t.id, windowId: t.windowId, createdAt: 0, origin: 'existing', admitted: true };
      }
    }
  }

  persist() {
    return setSession({
      guard: {
        v: STATE_VERSION,
        metas: this.metas,
        windows: this.windows.state,
        burst: this.burst.state,
        graceUntil: this.graceUntil,
        siteOpens: this.siteOpens,
        unlockedUntil: this.unlockedUntil,
        pinFailures: this.pinFailures,
        pinBlockedUntil: this.pinBlockedUntil,
        focusOn: this.focusOn,
        focusByTimer: this.focusByTimer,
        timeCur: this.timeCur,
        timeBlocked: this.timeBlocked,
      },
    });
  }

  /** Serialize work. Returns the task's result; failures are logged and don't stop the queue. */
  run(label, fn) {
    const result = this.tail.then(() => this.ready()).then(fn);
    this.tail = result
      .catch((err) => console.error(`[TabShield] ${label} failed:`, err))
      .then(() => this.persist());
    return result;
  }

  fire(label, fn) {
    this.run(label, fn).catch(() => {});
  }

  // ---- effective settings (pause + schedule) ---------------------------------------

  isPaused(now = Date.now()) {
    return this.pausedUntil > now;
  }

  /** Settings as they apply right now: paused = disabled, schedule may change the limit. */
  effective(now = Date.now()) {
    const s = this.settings;
    return { ...s, enabled: s.enabled && !this.isPaused(now), tabLimit: effectiveLimit(s, new Date(now)) };
  }

  /** Mode for tabs/windows opened by a site: its own rule's mode, else the global mode. */
  modeFor(sourceRule, s = this.settings) {
    return (sourceRule && sourceRule.mode) || s.mode;
  }

  /** Interface language for notifications and menus ('en' | 'hi'). */
  get lang() {
    let ui = 'en';
    try {
      ui = chrome.i18n.getUILanguage();
    } catch {
      /* ignore */
    }
    return resolveLang(this.settings.language, ui);
  }

  /** Are focus hours (or a focus session) blocking sites right now? (Not while paused or switched off.) */
  focusActive(now = Date.now()) {
    if (!this.effective(now).enabled) return false;
    return isFocusActive(this.settings.focus, new Date(now)) || this.focusTimerActive(now);
  }

  focusTimerActive(now = Date.now()) {
    return this.focusTimerUntil > now && this.settings.focus.sites.length > 0;
  }

  /** "17:00": when the current focus blocking ends (the later of the hours and the timer). */
  focusUntilText(now = Date.now()) {
    const hm = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    const scheduled = isFocusActive(this.settings.focus, new Date(now));
    if (this.focusTimerActive(now) && !scheduled) return hm(this.focusTimerUntil);
    return this.settings.focus.end;
  }

  // ---- Chrome event entry points ------------------------------------------------

  onWindowCreated(win) {
    const at = Date.now();
    this.fire('window-created', async () => this.windows.created(win, at));
  }

  onWindowRemoved(windowId) {
    this.fire('window-removed', async () => this.windows.removed(windowId));
  }

  onTabCreated(tab) {
    const at = Date.now(); // event time, not processing time
    this.fire('tab-created', async () => {
      const meta = this.metas[tab.id] || { id: tab.id, origin: 'pending', admitted: false, createdAt: at, commits: [] };
      meta.windowId = tab.windowId;
      meta.createdAt = Math.min(meta.createdAt || at, at);
      meta.openerTabId = tab.openerTabId;
      meta.incognito = !!tab.incognito;
      if (!meta.destUrl) meta.destUrl = tab.pendingUrl || tab.url || '';
      const w = await this.windows.classifyTab(tab, meta.createdAt);
      meta.isWindowRoot = w.isRoot;
      meta.windowType = w.type;
      if (meta.origin === 'pending' && this.consumeAllowToken(meta.destUrl)) meta.origin = 'extension';
      // Fast path: when the limit applies to every new tab anyway, don't wait to find out who opened it.
      if (meta.origin === 'pending' && (await this.canDecideNow(tab, meta))) meta.origin = 'user';
      this.metas[tab.id] = meta;
      if (meta.origin === 'pending') {
        setTimeout(() => this.fire('classify', () => this.resolvePending(tab.id)), CLASSIFY_DELAY_MS);
      }
      await this.reconcile();
    });
  }

  onNavigationTarget(d) {
    const at = Date.now();
    this.fire('nav-target', async () => {
      let meta = this.metas[d.tabId];
      if (!meta) {
        // Navigation-target event arrived before tabs.onCreated.
        meta = { id: d.tabId, origin: 'pending', admitted: false, createdAt: at, commits: [] };
        this.metas[d.tabId] = meta;
      }
      if (meta.origin !== 'pending' && meta.origin !== 'user') return; // existing / restored / reopened by us
      meta.origin = 'website';
      meta.sourceTabId = d.sourceTabId;
      meta.destUrl = d.url || meta.destUrl || '';
      let src = '';
      try {
        src = (await chrome.tabs.get(d.sourceTabId)).url || '';
      } catch {
        /* source tab already closed */
      }
      meta.sourceUrl = src;
      meta.sourceSite = siteOf(src);
      if (isWebUrl(src)) this.openers.set(d.sourceTabId, { t: at, site: meta.sourceSite, url: src });
      meta.userIntent = this.intents.match(d.sourceTabId, d.url, at);
      const srcRule = matchRule(this.rules, hostOf(src));
      meta.bypassLimit = !!(srcRule && srcRule.kind === 'trusted' && srcRule.bypassLimit);
      meta.commits = isWebUrl(meta.destUrl)
        ? [{ site: siteOf(meta.destUrl), host: hostOf(meta.destUrl), redirect: false }]
        : [];
      if (meta.windowId === undefined) {
        try {
          const tab = await chrome.tabs.get(d.tabId);
          meta.windowId = tab.windowId;
          meta.incognito = !!tab.incognito;
          const w = await this.windows.classifyTab(tab, meta.createdAt);
          meta.isWindowRoot = w.isRoot;
          meta.windowType = w.type;
        } catch {
          delete this.metas[d.tabId];
          return;
        }
      }
      await this.evaluate(meta, false);
      if (meta.evaluation === 'allowed') await this.switchIfDuplicate(meta);
      await this.reconcile();
    });
  }

  onCommitted(d) {
    if (d.frameId !== 0) return;
    const at = Date.now();
    this.fire('committed', async () => {
      await this.checkTabUnder(d, at);
      const meta = this.metas[d.tabId];
      if (!meta || meta.origin !== 'website' || meta.evaluation === 'closed') return;
      if (at - meta.createdAt > TRACK_COMMITS_MS || !isWebUrl(d.url)) return;
      const q = d.transitionQualifiers || [];
      const redirect = q.includes('client_redirect') || q.includes('server_redirect');
      meta.commits = (meta.commits || []).concat({ site: siteOf(d.url), host: hostOf(d.url), redirect }).slice(-10);
      meta.destUrl = d.url;
      if (!this.effective(at).enabled) return;
      if (meta.evaluation === 'waiting') {
        await this.evaluate(meta, false);
        return;
      }
      if (meta.evaluation !== 'allowed') return;
      const destRule = matchRule(this.rules, hostOf(d.url));
      if (destRule && destRule.kind === 'blocked') {
        await this.closeTarget(meta, 'blocked-destination');
        return;
      }
      if (!this.settings.redirectProtection || SAFE_ALLOW_CODES.has(meta.allowCode)) return;
      if (destRule && destRule.kind === 'trusted') return;
      if (meta.commits.some((c) => isAuthPaymentHost(c.host))) return; // sign-in flows redirect a lot
      if (meta.sourceSite && meta.commits[meta.commits.length - 1].site === meta.sourceSite) return;
      if (assessRedirects(meta.commits, meta.mode || this.settings.mode)) await this.closeTarget(meta, 'redirect');
    });
  }

  onTabRemoved(tabId) {
    this.onTimeEvent();
    this.fire('tab-removed', async () => {
      const closedByUs = this.closing.has(tabId);
      const wasCounted = !!this.metas[tabId];
      delete this.metas[tabId];
      this.closing.delete(tabId);
      if (!closedByUs && wasCounted) await this.offerFreeSlot();
      this.openers.delete(tabId);
      this.intents.forgetTab(tabId);
      this.scheduleBadge();
    });
  }

  /** Remember the tab you were on in each window (memory only; best effort). */
  onTabActivated({ tabId, windowId }) {
    const e = this.activeByWindow.get(windowId);
    if (!e || e.current !== tabId) this.activeByWindow.set(windowId, { current: tabId, previous: e ? e.current : null });
    this.onTimeEvent();
  }

  /** A tab changed address or finished loading: time tracking and automatic grouping. */
  onTabUpdated(tabId, changeInfo, tab) {
    if (changeInfo.url || changeInfo.audible !== undefined) this.onTimeEvent();
    if (changeInfo.url || changeInfo.status === 'complete') this.scheduleAutoGroup(tab && tab.windowId);
  }

  onWindowFocusChanged() {
    this.onTimeEvent();
  }

  onIdleStateChanged(state) {
    this.idleState = state;
    this.onTimeEvent();
  }

  onPolicyChanged() {
    this.fire('policy', async () => {
      await this.loadPolicy();
      await this.applySettings({});
    });
  }

  onTabReplaced(addedTabId, removedTabId) {
    this.fire('tab-replaced', async () => {
      const m = this.metas[removedTabId];
      if (m) this.metas[addedTabId] = { ...m, id: addedTabId };
      delete this.metas[removedTabId];
    });
  }

  onStartup() {
    this.fire('startup', async () => {
      this.graceUntil = Math.max(this.graceUntil, Date.now() + this.settings.startupGraceSeconds * 1000);
    });
  }

  onAlarm(name) {
    if (name === ALARMS.maintenance) this.fire('maintenance', () => this.maintenance());
    else if (name === ALARMS.resume) this.fire('resume', () => this.resumeIfDue());
    else if (name === ALARMS.schedule) {
      this.scheduleBadge();
      this.fire('focus-check', () => this.checkFocus());
    } else if (name === ALARMS.sleep) this.fire('sleep', () => this.sleepIdle(this.settings.sleepTabs.minutes, false));
    else if (name === ALARMS.weekly) this.fire('weekly', () => this.maybeWeeklySummary());
    else if (name === ALARMS.time) this.fire('time', () => this.timeTick(true));
    else if (name === ALARMS.focusTimer) this.fire('focus-timer-end', () => this.endFocusTimer());
  }

  onCommand(command, tab) {
    this.fire(`command:${command}`, () => this.handleCommand(command, tab));
  }

  // ---- decisions -----------------------------------------------------------------

  /**
   * With "Also limit tabs I open myself" on, a new tab is limited whoever opened it, so the
   * 400 ms "was it you or a website?" wait can be skipped and an excess tab closed at once.
   * Not during the startup grace period (restored tabs), and not for tabs opened by a
   * trusted site that may ignore the limit.
   */
  async canDecideNow(tab, meta) {
    const now = Date.now();
    const eff = this.effective(now);
    if (!eff.enabled || !eff.enforceOnUserTabs || (eff.tabLimit === 0 && !eff.windowTabLimit) || now < this.graceUntil || tab.pinned) return false;
    if (tab.incognito && !eff.includeIncognito) return false;
    if (typeof tab.openerTabId === 'number') {
      try {
        const opener = await chrome.tabs.get(tab.openerTabId);
        const rule = matchRule(this.rules, hostOf(opener.url), now);
        if (rule && rule.kind === 'trusted' && rule.bypassLimit) return false;
        if (isWebUrl(opener.url)) {
          meta.sourceUrl = opener.url;
          meta.sourceSite = siteOf(opener.url);
        }
      } catch {
        /* opener already gone */
      }
    }
    return true;
  }

  /** Before closing the tab you are looking at, switch back to the tab you were on before it. */
  async returnToPreviousTab(meta) {
    const e = this.activeByWindow.get(meta.windowId);
    if (!e || e.current !== meta.id || e.previous === null || e.previous === undefined || this.closing.has(e.previous)) return;
    try {
      await chrome.tabs.update(e.previous, { active: true });
    } catch {
      /* previous tab is gone; Chrome picks a neighbour */
    }
  }

  async resolvePending(tabId) {
    const meta = this.metas[tabId];
    if (!meta || meta.origin !== 'pending') return;
    meta.origin = Date.now() < this.graceUntil ? 'restored' : 'user';
    await this.reconcile();
  }

  /** Protection checks for a tab or window opened by a website. */
  async evaluate(meta, final) {
    const now = Date.now();
    const eff = this.effective(now);
    if (!eff.enabled || meta.evaluation === 'closed' || !this.metas[meta.id]) return;
    if (meta.incognito && !eff.includeIncognito) return;
    const sourceRule = matchRule(this.rules, hostOf(meta.sourceUrl), now);
    const destRule = matchRule(this.rules, hostOf(meta.destUrl), now);
    const mode = this.modeFor(sourceRule, eff);
    const s = { ...eff, mode };
    meta.mode = mode;
    const policy = MODE_POLICY[mode];
    const isWindow = !!meta.isWindowRoot && s.windowProtection;
    const crossOrBlank = isBlankUrl(meta.destUrl) || siteOf(meta.destUrl) !== meta.sourceSite;

    // Flood detection: only cross-site (or still blank) targets, never trusted sources,
    // never links the user explicitly opened. Done once per tab.
    if (
      !meta.burstChecked &&
      policy.burstCount &&
      (s.tabProtection || s.windowProtection) &&
      meta.sourceSite &&
      crossOrBlank &&
      !meta.userIntent &&
      !(sourceRule && sourceRule.kind === 'trusted') &&
      !(s.allowAuthPaymentWindows && isAuthPaymentHost(hostOf(meta.destUrl)))
    ) {
      meta.burstChecked = true;
      const r = this.burst.record(meta.sourceSite, meta.id, meta.createdAt || now, policy);
      if (r.burst) {
        for (const id of r.tabIds) {
          const m = this.metas[id];
          if (m && m.evaluation !== 'closed') await this.closeTarget(m, 'burst');
        }
        if (policy.restrictOnBurst && s.autoRestrict && !isRestricted(this.restrictions, meta.sourceSite, now)) {
          await this.restrictSite(meta.sourceSite, 'Opened too many tabs at once');
        }
        if (meta.evaluation === 'closed') return;
      }
    }

    const sourceOpenCount = Object.values(this.metas).filter(
      (m) => m.id !== meta.id && m.origin === 'website' && m.sourceSite === meta.sourceSite && m.evaluation !== 'closed',
    ).length;

    const decision = evaluateTarget({
      settings: s,
      isWindow,
      windowType: meta.windowType,
      sourceUrl: meta.sourceUrl,
      destUrl: meta.destUrl,
      sourceRule,
      destRule,
      sourceRestricted: isRestricted(this.restrictions, meta.sourceSite, now),
      userIntent: !!meta.userIntent,
      sourceOpenCount,
      sourceRecentCount: this.recentOpens(sourceRule, now),
      final,
    });

    if (decision.action === 'wait') {
      meta.evaluation = 'waiting';
      meta.waitSince = meta.waitSince || now;
      setTimeout(
        () =>
          this.fire('final-eval', async () => {
            const m = this.metas[meta.id];
            if (m && m.evaluation === 'waiting') await this.evaluate(m, true);
          }),
        WAIT_URL_MS,
      );
    } else if (decision.action === 'close') {
      await this.closeTarget(meta, decision.code);
    } else {
      meta.evaluation = 'allowed';
      meta.allowCode = decision.code;
      if (sourceRule && sourceRule.maxPerHour && !meta.rateCounted) {
        meta.rateCounted = true;
        (this.siteOpens[sourceRule.id] ||= []).push(now);
      }
    }
  }

  /** How many new tabs/windows a rate-limited site's rule allowed in the last hour. */
  recentOpens(rule, now = Date.now()) {
    if (!rule || !rule.maxPerHour) return 0;
    const list = (this.siteOpens[rule.id] || []).filter((x) => now - x < HOUR);
    this.siteOpens[rule.id] = list;
    return list.length;
  }

  /**
   * Tab-under: the page that just opened a new tab sends ITSELF to another site.
   * Bring the tab back to the page you were on.
   */
  async checkTabUnder(d, at) {
    const opener = this.openers.get(d.tabId);
    if (!opener) return;
    if (at - opener.t > TAB_UNDER_WINDOW_MS) {
      this.openers.delete(d.tabId);
      return;
    }
    const s = this.effective(at);
    if (!s.enabled || !s.tabUnderProtection) return;
    const rule = matchRule(this.rules, hostOf(opener.url), at);
    if (rule && rule.kind === 'trusted') return;
    if (!isTabUnder({ opener, commit: d, now: at, mode: this.modeFor(rule, s) })) return;
    this.openers.delete(d.tabId); // act once; our own navigation back must not trigger again
    try {
      await chrome.tabs.update(d.tabId, { url: opener.url });
    } catch {
      return; // tab gone
    }
    const adSite = siteOf(d.url);
    this.stats.increment('tabUnders');
    this.stats.addLog({
      type: 'tab',
      action: 'restored',
      url: d.url,
      source: opener.url,
      reason: `${REASONS['tab-under']}; returned to ${opener.site}`,
    });
    this.notifier.notify({
      kind: 'blockedTab',
      key: `tabunder:${opener.site}`,
      actions: [
        { title: `Block ${adSite}`, action: 'block', site: adSite },
        { title: `Allow ${opener.site} for 1 hour`, action: 'trust', site: opener.site, minutes: 60 },
      ],
      build: () => ({
        title: 'Your tab was taken back',
        message: `${opener.site} tried to send your tab to ${adSite} while opening a new tab.`,
      }),
    });
  }

  /** A website opened a page that is already open: close the copy, switch to the original. */
  async switchIfDuplicate(meta) {
    if (!this.settings.duplicateTabs || meta.userIntent || !isWebUrl(meta.destUrl)) return;
    const target = urlWithoutHash(meta.destUrl);
    let tabs = [];
    try {
      tabs = await chrome.tabs.query({});
    } catch {
      return;
    }
    const original = tabs.find(
      (t) => t.id !== meta.id && !this.closing.has(t.id) && !!t.incognito === !!meta.incognito && t.url && urlWithoutHash(t.url) === target,
    );
    if (!original) return;
    meta.evaluation = 'closed';
    this.closing.add(meta.id);
    try {
      if (meta.isWindowRoot) await closeWebsiteWindow(meta.windowId, meta.id, this.metas);
      else await chrome.tabs.remove(meta.id);
      await chrome.tabs.update(original.id, { active: true });
      await chrome.windows.update(original.windowId, { focused: true });
    } catch {
      /* either tab may already be gone */
    }
    this.stats.increment('duplicates');
    this.stats.addLog({
      type: 'tab',
      action: 'switched',
      url: meta.destUrl,
      source: meta.sourceUrl,
      reason: 'Page was already open — switched to the existing tab',
    });
  }

  /** Close a website tab/window, then record + notify. Returns true if something closed. */
  async closeTarget(meta, code, detail = '') {
    meta.evaluation = 'closed';
    this.closing.add(meta.id);
    const reason = (REASONS[code] || code) + (detail ? ` (${detail})` : '');
    let closed = null;
    if (meta.isWindowRoot) {
      closed = await closeWebsiteWindow(meta.windowId, meta.id, this.metas);
    } else {
      await this.returnToPreviousTab(meta);
      try {
        await chrome.tabs.remove(meta.id);
        closed = 'tab';
      } catch {
        closed = null; // already gone
      }
    }
    if (!closed) {
      this.closing.delete(meta.id);
      return false;
    }
    const isWin = closed === 'window';
    const isLimit = LIMIT_CODES.has(code);
    const priv = !!meta.incognito; // never record addresses from private windows
    this.stats.increment(isWin ? 'blockedWindows' : 'blockedTabs');
    if (isLimit) this.stats.increment('limitHits');
    this.stats.addLog({
      type: isLimit ? 'limit' : isWin ? 'window' : 'tab',
      action: isWin ? 'closed-window' : 'closed',
      url: priv ? '' : meta.destUrl,
      source: priv ? '' : meta.sourceUrl,
      site: priv ? 'Private window' : '',
      sourceSite: priv ? 'Private window' : meta.origin === 'website' || meta.sourceSite ? meta.sourceSite : 'You',
      reason,
    });
    if (isLimit && !priv) await this.saveClosedLink(meta);
    this.notifyBlocked(meta, isWin, code);
    this.scheduleBadge();
    return true;
  }

  notifyBlocked(meta, isWin, code) {
    const L = this.lang;
    const priv = !!meta.incognito;
    const site = priv ? '' : meta.sourceSite || (meta.origin === 'website' ? t(L, 'a website') : '');
    const isLimit = LIMIT_CODES.has(code);
    const kind = isLimit ? 'limitReached' : isWin ? 'blockedWindow' : 'blockedTab';
    const eff = this.effective();
    const limit = code === 'window-limit' ? eff.windowTabLimit : eff.tabLimit;
    const saved = isLimit && !priv && isWebUrl(meta.destUrl) && this.settings.savedTabs.enabled;
    const actions = [];
    if (!priv && isWebUrl(meta.destUrl)) actions.push({ title: t(L, saved ? 'Open anyway' : 'Reopen'), action: 'reopen', url: meta.destUrl });
    if (!priv && meta.sourceSite) actions.push({ title: t(L, 'Allow {0} for 1 hour', meta.sourceSite), action: 'trust', site: meta.sourceSite, minutes: 60 });
    else actions.push({ title: t(L, 'Open dashboard'), action: 'dashboard' });
    this.notifier.notify({
      kind,
      key: `${kind}:${site}`,
      actions,
      build: (count) => {
        if (isLimit) {
          const closed = count > 1 ? t(L, 'Closed {0} new tabs.', count) : t(L, 'Closed a new tab.');
          const by = site ? ' ' + t(L, 'Opened by {0}.', site) : '';
          const tail = saved ? t(L, 'The link is in "Saved for later".') : t(L, 'Close a tab or raise the limit to open more.');
          return {
            title: t(L, code === 'window-limit' ? 'Window tab limit reached ({0})' : 'Tab limit reached ({0})', limit),
            message: `${closed}${by} ${tail}`,
          };
        }
        const what = isWin
          ? count > 1 ? t(L, 'Blocked {0} new windows', count) : t(L, 'Blocked a new window')
          : count > 1 ? t(L, 'Blocked {0} new tabs', count) : t(L, 'Blocked a new tab');
        return {
          title: site ? `${what} · ${site}` : what,
          message: t(L, REASONS[code] || 'Blocked by TabShield'),
        };
      },
    });
  }

  async restrictSite(site, reason) {
    if (!site) return;
    const until = Date.now() + this.settings.restrictMinutes * 60000;
    this.restrictions = { ...pruneRestrictions(this.restrictions), [site]: { until, reason } };
    await saveRestrictions(this.restrictions);
    this.stats.increment('restrictions');
    this.stats.addLog({ type: 'site', action: 'restricted', url: '', site, sourceSite: site, reason: `${reason}; restricted for ${this.settings.restrictMinutes} min` });
    this.notifier.notify({
      kind: 'siteRestricted',
      key: `restricted:${site}`,
      actions: [
        { title: 'Lift restriction', action: 'lift', site },
        { title: `Trust ${site}`, action: 'trust', site, minutes: null },
      ],
      build: () => ({
        title: `${site} is temporarily restricted`,
        message: `It opened too many tabs at once. New tabs and windows it opens to other sites will be closed for ${this.settings.restrictMinutes} minutes.`,
      }),
    });
  }

  /** Apply the global tab limit to pending tabs (see limit-policy.js). */
  async reconcile() {
    const now = Date.now();
    // Recover work whose timer was lost when the service worker slept.
    for (const m of Object.values(this.metas)) {
      if (m.origin === 'pending' && now - m.createdAt > CLASSIFY_DELAY_MS + 250) {
        m.origin = now < this.graceUntil ? 'restored' : 'user';
      }
      if (m.evaluation === 'waiting' && now - (m.waitSince || now) > WAIT_URL_MS + 1000) await this.evaluate(m, true);
    }
    const eff = this.effective(now);
    const { tabs } = await this.snapshot();
    const plan = planAdmission({ tabs, metas: this.metas, settings: eff, closing: this.closing, now });
    for (const id of plan.admit) if (this.metas[id]) this.metas[id].admitted = true;
    for (const { id, reason } of plan.admitOver) {
      const m = this.metas[id];
      if (!m) continue;
      m.admitted = true;
      this.onAdmittedOverLimit(m, reason, plan.admittedCount, eff.tabLimit);
    }
    let removed = 0;
    for (const id of plan.close) {
      const m = this.metas[id];
      const code = plan.closeCode[id] || 'limit';
      if (!m) continue;
      // "Close the oldest tab instead": make room by closing your least-used tab, keep the new one.
      if (eff.limitAction === 'oldest' && (await this.makeRoomFor(m, code, tabs, plan, eff))) {
        removed++;
        continue;
      }
      await this.closeTarget(m, code, code === 'window-limit' ? `${eff.windowTabLimit} per window` : `limit ${eff.tabLimit}`);
      removed++;
    }
    this.updateBadge(plan.total - removed);
  }

  /** Close the least recently used tab so the new tab `meta` can stay. True when done. */
  async makeRoomFor(meta, code, tabs, plan, eff) {
    const exclude = new Set([...this.closing, ...plan.close, meta.id]);
    // Never the page that opened the new tab: you were just using it.
    if (typeof meta.openerTabId === 'number') exclude.add(meta.openerTabId);
    if (typeof meta.sourceTabId === 'number') exclude.add(meta.sourceTabId);
    for (const t of tabs) {
      const m = this.metas[t.id];
      if (m && !m.admitted) exclude.add(t.id); // only tabs that already hold a slot
    }
    const victim = pickOldestTab(tabs, { exclude, windowId: code === 'window-limit' ? meta.windowId : null, settings: eff });
    if (!victim) return false;
    this.closing.add(victim.id);
    try {
      await chrome.tabs.remove(victim.id);
    } catch {
      this.closing.delete(victim.id);
      return false;
    }
    meta.admitted = true;
    const priv = !!victim.incognito;
    if (!priv && this.settings.savedTabs.enabled) await this.setSaved(addSaved(this.saved, { url: victim.url, title: victim.title, reason: 'oldest' }));
    const limitText = code === 'window-limit' ? `${eff.windowTabLimit} per window` : `limit ${eff.tabLimit}`;
    this.stats.increment('limitHits');
    this.stats.addLog({
      type: 'limit',
      action: 'closed-oldest',
      url: priv ? '' : victim.url,
      site: priv ? 'Private window' : '',
      sourceSite: 'You',
      reason: `Closed your least-used tab to make room for a new one (${limitText})`,
    });
    const L = this.lang;
    const name = priv ? t(L, 'a tab') : siteOf(victim.url) || victim.title || '';
    this.notifier.notify({
      kind: 'limitReached',
      key: 'limit:oldest',
      actions: !priv && isWebUrl(victim.url) ? [{ title: t(L, 'Reopen'), action: 'reopen', url: victim.url }] : [],
      build: (count) => ({
        title: t(L, 'Made room for your new tab'),
        message:
          count > 1
            ? t(L, 'Closed {0} tabs you had not used for a while.', count)
            : t(L, 'Closed {0}, which you had not used for a while.', name) + (this.settings.savedTabs.enabled && !priv ? ' ' + t(L, 'The link is in "Saved for later".') : ''),
      }),
    });
    return true;
  }

  onAdmittedOverLimit(meta, reason, count, limit) {
    this.stats.addLog({
      type: 'limit',
      action: 'kept',
      url: meta.destUrl,
      source: meta.sourceUrl,
      sourceSite: meta.origin === 'website' ? meta.sourceSite : 'You',
      reason: `Over the limit (${count}/${limit}) but kept: ${reason}`,
    });
    this.notifier.notify({
      kind: 'limitReached',
      key: 'limit:over',
      actions: [{ title: 'Open dashboard', action: 'dashboard' }],
      build: () => ({
        title: `Tab limit reached: ${count} of ${limit}`,
        message: `Kept a tab (${reason}). New tabs opened by websites will be closed until you are below ${limit} tabs.`,
      }),
    });
  }

  // ---- pause -----------------------------------------------------------------------

  async pause(minutes) {
    const m = Number(minutes) || 0;
    const wasPaused = this.isPaused();
    this.pausedUntil = m > 0 ? Date.now() + Math.min(m, 24 * 60) * 60000 : 0;
    await setLocal({ pausedUntil: this.pausedUntil });
    await chrome.alarms.clear(ALARMS.resume);
    if (this.pausedUntil) {
      chrome.alarms.create(ALARMS.resume, { when: this.pausedUntil });
      this.stats.addLog({ type: 'system', action: 'paused', reason: `Protection paused for ${m} min` });
    } else if (wasPaused) {
      this.stats.addLog({ type: 'system', action: 'resumed', reason: 'Protection resumed' });
    }
    // Tabs opened while paused are kept: the planner admits everything while disabled.
    await this.reconcile();
    await this.checkFocus();
    return this.pausedUntil;
  }

  async resumeIfDue() {
    if (this.pausedUntil && !this.isPaused()) {
      this.pausedUntil = 0;
      await setLocal({ pausedUntil: 0 });
      this.stats.addLog({ type: 'system', action: 'resumed', reason: 'Pause ended — protection resumed' });
      this.notifier.notify({
        kind: 'info',
        key: 'resumed',
        build: () => ({ title: t(this.lang, 'TabShield resumed'), message: t(this.lang, 'Protection is active again.') }),
      });
    }
    await this.reconcile();
    await this.checkFocus();
  }

  async syncScheduleAlarm() {
    const s = this.settings;
    await this.ensureAlarm(ALARMS.schedule, s.schedule.enabled || s.focus.enabled, { periodInMinutes: 1 });
    await this.ensureAlarm(ALARMS.sleep, s.sleepTabs.enabled, { periodInMinutes: 5, delayInMinutes: 1 });
    await this.ensureAlarm(ALARMS.weekly, s.weeklySummary, { periodInMinutes: 60, delayInMinutes: 2 });
    await this.ensureAlarm(ALARMS.time, this.timeEnabled(), { periodInMinutes: 1 });
  }

  async ensureAlarm(name, wanted, info) {
    const existing = await chrome.alarms.get(name);
    if (wanted && !existing) await chrome.alarms.create(name, info);
    else if (!wanted && existing) await chrome.alarms.clear(name);
  }

  // ---- focus hours -------------------------------------------------------------------

  /** Block list + (while focus hours are on) the focus sites, as declarativeNetRequest rules. */
  async syncDnr() {
    const s = this.settings;
    const extra = s.enabled
      ? [...buildCategoryDnrRules(s.blockCategories), ...buildTimeDnrRules(this.timeBlocked), ...buildAllowListDnrRules(s.allowList)]
      : [];
    await syncDnrRules(this.rules, s.enabled, this.focusOn ? s.focus.sites : [], extra);
  }

  /** Switch focus blocking on/off when its hours start or end (checked every minute). */
  async checkFocus(force = false) {
    const now = Date.now();
    const on = this.focusActive(now);
    const was = this.focusOn;
    if (on === was && !force) return;
    this.focusOn = on;
    await this.syncDnr();
    if (on === was) return;
    const f = this.settings.focus;
    const L = this.lang;
    const byTimer = on && this.focusTimerActive(now) && !isFocusActive(f, new Date(now));
    const endedTimer = !on && this.focusByTimer;
    this.focusByTimer = byTimer;
    const until = this.focusUntilText(now);
    this.stats.addLog({
      type: 'system',
      action: on ? 'focus-on' : 'focus-off',
      reason: on
        ? `${byTimer ? 'Focus session' : 'Focus hours'} started: ${f.sites.length} site(s) blocked until ${until}`
        : endedTimer ? 'Focus session ended' : 'Focus hours ended',
    });
    this.notifier.notify({
      kind: 'info',
      key: 'focus',
      build: () =>
        on
          ? { title: t(L, byTimer ? 'Focus session started' : 'Focus hours started'), message: t(L, '{0} distracting sites are blocked until {1}.', f.sites.length, until) }
          : endedTimer
            ? { title: t(L, 'Focus session done'), message: t(L, 'Time for a short break. Your focus sites can be opened again.') }
            : { title: t(L, 'Focus hours ended'), message: t(L, 'Your focus sites can be opened again.') },
    });
  }

  // ---- one-click focus session -------------------------------------------------------

  async startFocusTimer(minutes) {
    const m = Math.round(Number(minutes));
    if (!(m >= 5 && m <= 240)) throw new Error('Choose between 5 and 240 minutes.');
    if (!this.settings.focus.sites.length) throw new Error('Add the sites to block first: Settings → Focus hours.');
    this.focusTimerUntil = Date.now() + m * 60000;
    await setLocal({ focusTimerUntil: this.focusTimerUntil });
    await chrome.alarms.create(ALARMS.focusTimer, { when: this.focusTimerUntil });
    this.stats.addLog({ type: 'system', action: 'focus-timer', reason: `Focus session for ${m} min` });
    await this.checkFocus(true);
    return this.focusTimerUntil;
  }

  async stopFocusTimer() {
    this.focusTimerUntil = 0;
    await setLocal({ focusTimerUntil: 0 });
    await chrome.alarms.clear(ALARMS.focusTimer);
    await this.checkFocus(true);
    return 0;
  }

  async endFocusTimer() {
    if (this.focusTimerUntil > Date.now()) return; // a newer session is running
    this.focusTimerUntil = 0;
    await setLocal({ focusTimerUntil: 0 });
    await this.checkFocus(true);
  }

  // ---- time spent on sites + daily time limits ------------------------------------------

  timeEnabled() {
    return !!(this.settings.trackTime || this.settings.siteTime.enabled);
  }

  onTimeEvent() {
    if (!this.timeEnabled()) return;
    this.fire('time-event', () => this.timeTick(false));
  }

  /** The web page you are looking at right now (focused window, not idle unless it plays sound), or null. */
  async timeCurrent(at) {
    if (!this.timeEnabled()) return null;
    let win;
    try {
      win = await chrome.windows.getLastFocused();
    } catch {
      return null;
    }
    if (!win || !win.focused || win.incognito) return null;
    const [tab] = await chrome.tabs.query({ active: true, windowId: win.id });
    if (!tab || !isWebUrl(tab.url)) return null;
    if (this.idleState !== 'active' && !tab.audible) return null;
    return { host: hostOf(tab.url), since: at };
  }

  /** Count the time since the last check for the site being looked at, then see what is on now. */
  async timeTick(fromAlarm, at = Date.now()) {
    const cur = this.timeCur;
    if (cur && cur.host && at > cur.since) {
      this.usage = addUsage(this.usage, cur.host, at - cur.since, at);
    }
    this.timeCur = await this.timeCurrent(at);
    if (fromAlarm || at - this.usageSavedAt >= TIME_SAVE_MS) {
      this.usageSavedAt = at;
      await setLocal({ usage: this.usage });
    }
    await this.checkTimeLimits(at);
  }

  /** Block sites whose daily time is used up (and unblock at midnight); warn 5 minutes before. */
  async checkTimeLimits(now = Date.now()) {
    const st = this.settings.siteTime;
    const over = this.settings.enabled ? overLimit(st, this.usage, now) : [];
    const changed = over.length !== this.timeBlocked.length || over.some((d) => !this.timeBlocked.includes(d));
    const newly = over.filter((d) => !this.timeBlocked.includes(d));
    this.timeBlocked = over;
    if (changed) await this.syncDnr();
    const L = this.lang;
    const today = dayKey(now);
    for (const d of newly) {
      this.stats.addLog({ type: 'site', action: 'time-up', site: d, sourceSite: d, reason: `Daily time for ${d} is used up` });
      this.notifier.notify({
        kind: 'info',
        key: `time-up:${d}`,
        build: () => ({ title: t(L, "Time's up for {0}", d), message: t(L, 'You used your daily time on this site. It opens again tomorrow.') }),
      });
      await this.showBlockedOnOpenTabs(d, 'time');
    }
    if (!this.settings.enabled || !st.enabled) return;
    for (const l of st.limits) {
      if (this.timeWarned[l.domain] === today || over.includes(l.domain)) continue;
      const left = l.minutes - usedToday(this.usage, l.domain, now) / 60000;
      if (left > 0 && left <= TIME_WARN_MIN && l.minutes > TIME_WARN_MIN) {
        this.timeWarned = { ...this.timeWarned, [l.domain]: today };
        await setLocal({ timeWarned: this.timeWarned });
        this.notifier.notify({
          kind: 'info',
          key: `time-warn:${l.domain}`,
          build: () => ({ title: t(L, '{0} minutes left on {1}', Math.ceil(left), l.domain), message: t(L, 'After that the site is blocked until tomorrow.') }),
        });
      }
    }
  }

  /** Show our "blocked" page in open tabs of `domain` (not in private windows). */
  async showBlockedOnOpenTabs(domain, reason) {
    for (const tab of await chrome.tabs.query({})) {
      const host = hostOf(tab.url);
      if (!host || tab.incognito || !hostMatchesDomain(host, domain, true)) continue;
      const q = new URLSearchParams({ reason, site: host });
      await chrome.tabs.update(tab.id, { url: chrome.runtime.getURL(`blocked.html?${q}`) }).catch(() => {});
    }
  }

  /** Why our rules block `host` right now ('' = not ours). Same order as the DNR priorities. */
  blockReasonFor(host) {
    const s = this.settings;
    const r = matchRule(this.rules, host);
    if (r && r.kind === 'blocked') return { reason: 'rule' };
    if (s.enabled && this.timeBlocked.some((d) => hostMatchesDomain(host, d, true))) return { reason: 'time' };
    const cat = s.enabled ? categoryOf(s.blockCategories, host) : '';
    if (cat) return { reason: 'category', category: cat };
    if (this.focusOn && isFocusHost(s.focus, host)) return { reason: 'focus' };
    if (s.enabled && !allowedByList(s.allowList, host)) return { reason: 'allowlist' };
    return null;
  }

  /** A page blocked by our rules failed to load: show our explanation page instead of Chrome's error. */
  onNavError(d) {
    if (d.frameId !== 0 || !/ERR_BLOCKED_BY_CLIENT/.test(d.error || '')) return;
    this.fire('nav-error', async () => {
      const host = hostOf(d.url);
      if (!host) return;
      const why = this.blockReasonFor(host);
      if (!why) return; // blocked by something else (another extension)
      const reason = why.reason;
      try {
        const tab = await chrome.tabs.get(d.tabId);
        if (tab.incognito) return; // extension pages can't be shown in private windows
      } catch {
        return;
      }
      const q = new URLSearchParams({ reason, site: host });
      if (reason === 'focus') q.set('until', this.focusUntilText());
      if (why.category) q.set('category', why.category);
      await chrome.tabs.update(d.tabId, { url: chrome.runtime.getURL(`blocked.html?${q}`) }).catch(() => {});
    });
  }

  // ---- keyboard shortcuts ----------------------------------------------------------

  async handleCommand(command, tab) {
    if (command === 'search-tabs') {
      // Only looks at your tabs, so it works while settings are locked.
      await setSession({ openSearch: Date.now() });
      try {
        await chrome.action.openPopup();
      } catch {
        this.notifier.notify({
          kind: 'info',
          key: 'cmd-search',
          build: () => ({ title: t(this.lang, 'Search your tabs'), message: t(this.lang, 'Click the TabShield icon in the toolbar to search your open tabs.') }),
        });
      }
      return;
    }
    if (this.isLocked()) return this.notifyLocked();
    if (command === 'toggle-pause') {
      if (this.isPaused()) {
        await this.pause(0);
        this.notifier.notify({ kind: 'info', key: 'cmd-pause', build: () => ({ title: 'Protection resumed', message: 'TabShield is active again.' }) });
      } else {
        await this.pause(15);
        this.notifier.notify({
          kind: 'info',
          key: 'cmd-pause',
          build: () => ({ title: 'Protection paused for 15 minutes', message: 'Press the shortcut again to resume now.' }),
        });
      }
    } else if (command === 'allow-current-site') {
      let url = tab && tab.url;
      if (!url) {
        const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        url = active && active.url;
      }
      const site = siteOf(url);
      if (!site) {
        this.notifier.notify({ kind: 'info', key: 'cmd-allow', build: () => ({ title: 'Nothing to allow', message: 'This page is not a website.' }) });
        return;
      }
      await this.trustSite(site, 60);
      this.notifier.notify({
        kind: 'info',
        key: 'cmd-allow',
        build: () => ({ title: `${site} allowed for 1 hour`, message: 'It may open tabs and windows freely until then.' }),
      });
    }
  }

  // ---- tabs snapshot + badge ---------------------------------------------------

  async snapshot() {
    const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['normal', 'popup'] });
    const tabs = [];
    for (const w of wins) for (const t of w.tabs || []) tabs.push({ ...t, windowType: w.type });
    return { wins, tabs };
  }

  countTabs(tabs) {
    return tabs.filter((t) => !this.closing.has(t.id) && isCountableTab(t, this.settings)).length;
  }

  scheduleBadge() {
    clearTimeout(this.badgeTimer);
    this.badgeTimer = setTimeout(async () => {
      try {
        await this.ready();
        const { tabs } = await this.snapshot();
        this.updateBadge(this.countTabs(tabs));
      } catch {
        /* ignore */
      }
    }, 150);
  }

  updateBadge(total) {
    const s = this.settings;
    const eff = this.effective();
    const paused = s.enabled && this.isPaused();
    const text = !s.enabled ? 'OFF' : paused ? 'II' : total > 999 ? '999+' : String(total);
    let color = '#64748b';
    const lim = eff.tabLimit;
    const oneLeft = lim > 0 && total === lim - 1;
    if (eff.enabled) {
      if (lim === 0) color = '#0f6a83';
      else if (s.warnBeforeLimit) color = total >= lim ? '#dc2626' : oneLeft ? '#d97706' : '#16a34a';
      else color = total < lim ? '#16a34a' : total === lim ? '#d97706' : '#dc2626';
    }
    const L = this.lang;
    const limitText = lim === 0 ? t(L, 'no limit') : t(L, 'limit {0}', lim);
    let title = `TabShield — ${t(L, '{0} tabs', total)} (${limitText}${isScheduleActive(s.schedule) ? ', ' + t(L, 'schedule') : ''})`;
    if (oneLeft && eff.enabled) title += ` — ${t(L, '1 tab left')}`;
    if (this.focusOn) title += ` — ${t(L, 'focus hours')}`;
    if (!s.enabled) title = `TabShield — ${t(L, 'protection is off')}`;
    else if (paused) title = `TabShield — ${t(L, 'paused until {0}', new Date(this.pausedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}`;
    try {
      chrome.action.setBadgeText({ text });
      chrome.action.setBadgeBackgroundColor({ color });
      if (chrome.action.setBadgeTextColor) chrome.action.setBadgeTextColor({ color: '#ffffff' });
      chrome.action.setTitle({ title });
    } catch {
      /* ignore */
    }
  }

  // ---- reopen tokens -------------------------------------------------------------

  consumeAllowToken(url) {
    const now = Date.now();
    this.allowTokens = this.allowTokens.filter((t) => now - t.t < ALLOW_TOKEN_MS);
    const target = urlWithoutHash(url);
    const i = this.allowTokens.findIndex((t) => t.url === target);
    if (i === -1) return false;
    this.allowTokens.splice(i, 1);
    return true;
  }

  async reopen(url, active = true) {
    if (!isWebUrl(url)) throw new Error('Only web pages can be reopened.');
    this.allowTokens.push({ url: urlWithoutHash(url), t: Date.now() });
    await chrome.tabs.create({ url, active });
  }

  // ---- maintenance ---------------------------------------------------------------

  async maintenance() {
    const now = Date.now();
    const before = this.rules.length;
    const hadBlocked = this.rules.some((r) => r.kind === 'blocked' && r.expiresAt && r.expiresAt <= now);
    this.rules = pruneExpiredRules(this.rules, now);
    if (this.rules.length !== before) await saveRules(this.rules);
    if (hadBlocked) await this.syncDnr();
    for (const [id, list] of Object.entries(this.siteOpens)) {
      const kept = list.filter((x) => now - x < HOUR);
      if (kept.length) this.siteOpens[id] = kept;
      else delete this.siteOpens[id];
    }
    const pruned = pruneRestrictions(this.restrictions, now);
    if (Object.keys(pruned).length !== Object.keys(this.restrictions).length) {
      this.restrictions = pruned;
      await saveRestrictions(pruned);
    }
    if (this.pausedUntil && !this.isPaused(now)) await this.resumeIfDue();
    const { wins, tabs } = await this.snapshot();
    const allWins = await chrome.windows.getAll();
    const tabIds = new Set(tabs.map((t) => t.id));
    for (const id of Object.keys(this.metas)) if (!tabIds.has(Number(id))) delete this.metas[id];
    this.windows.prune(new Set(allWins.map((w) => w.id).concat(wins.map((w) => w.id))));
    this.burst.prune(now);
    for (const [id, o] of this.openers) if (now - o.t > TAB_UNDER_WINDOW_MS) this.openers.delete(id);
    this.stats.rollover();
    await this.stats.flush();
    await this.syncScheduleAlarm();
    await this.checkFocus();
    await this.checkTimeLimits(now);
    if (this.settings.syncSettings) await this.syncUpload();
    this.updateBadge(this.countTabs(tabs));
  }

  // ---- UI API -----------------------------------------------------------------------

  async getState() {
    await this.ready();
    const { wins, tabs } = await this.snapshot();
    const now = Date.now();
    const eff = this.effective(now);
    let active = null;
    try {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (tab) {
        const host = hostOf(tab.url);
        const site = siteOf(tab.url);
        active = {
          url: tab.url || '',
          host,
          site,
          rule: host ? matchRule(this.rules, host, now) : null,
          siteRule: site ? this.rules.find((r) => r.domain === site && r.includeSubdomains) || null : null,
          restricted: site ? this.restrictions[site] || null : null,
        };
      }
    } catch {
      /* no window */
    }
    const lastClosed =
      this.stats.log.find(
        (e) => (e.action === 'closed' || e.action === 'closed-window') && isWebUrl(e.url) && now - e.t < 10 * 60000,
      ) || null;
    return {
      settings: this.settings,
      stats: this.stats.snapshot(),
      total: this.countTabs(tabs),
      limit: eff.tabLimit,
      baseLimit: this.settings.tabLimit,
      scheduleActive: isScheduleActive(this.settings.schedule, new Date(now)),
      pausedUntil: this.isPaused(now) ? this.pausedUntil : 0,
      windowCount: wins.filter((w) => w.type === 'normal').length,
      popupWindowCount: wins.filter((w) => w.type === 'popup').length,
      windows: wins.map((w) => ({
        id: w.id,
        type: w.type,
        focused: w.focused,
        incognito: w.incognito,
        tabs: (w.tabs || []).filter((t) => isCountableTab({ ...t, windowType: w.type }, this.settings)).length,
        pinned: (w.tabs || []).filter((t) => t.pinned).length,
      })),
      rules: this.rules,
      restrictions: pruneRestrictions(this.restrictions, now),
      active,
      lastClosed,
      enhancedGranted: await hasIntentPermission(),
      saved: this.saved,
      profiles: allProfiles(this.customProfiles),
      profileId: matchingProfileId(this.settings, this.customProfiles),
      profileCanRestore: !!this.profileRestore,
      focusActive: this.focusOn,
      lock: { set: !!this.lock, unlocked: !!this.lock && !this.isLocked(now), hasRecovery: !!(this.lock && this.lock.recovery) },
      policyKeys: this.policyKeys,
      focusTimerUntil: this.focusTimerActive(now) ? this.focusTimerUntil : 0,
      focusUntil: this.focusOn ? this.focusUntilText(now) : '',
      sessions: this.sessions.map((x) => ({ id: x.id, name: x.name, t: x.t, count: x.tabs.length, sites: [...new Set(x.tabs.map((tb) => siteOf(tb.url)))].slice(0, 4) })),
      duplicates: findDuplicates(tabs.filter((x) => !x.incognito || this.settings.includeIncognito)).length,
      groupsSupported: !!chrome.tabGroups,
      time: this.timeSummary(active && active.host, now),
      sync: this.syncState,
      incognitoAllowed: await new Promise((r) => chrome.extension.isAllowedIncognitoAccess(r)).catch(() => false),
      sleeping: tabs.filter((t) => t.discarded).length,
      oldTabs: findOldTabs(tabs.filter((t) => !t.incognito), this.settings.oldTabDays, now).length,
      lang: this.lang,
      graceRemaining: Math.max(0, this.graceUntil - now),
      version: chrome.runtime.getManifest().version,
    };
  }

  /** Time spent: today's top sites, the week, and the time left on the site you are looking at. */
  timeSummary(host, now = Date.now()) {
    const st = this.settings.siteTime;
    const week = totals(this.usage, 7, now);
    return {
      tracking: this.timeEnabled(),
      today: topSites(this.usage, 1, 6, now),
      todayTotal: week.perDay[week.perDay.length - 1].ms,
      week: week.perDay,
      weekTop: topSites(this.usage, 7, 5, now),
      limits: st.limits.map((l) => ({ ...l, usedMs: usedToday(this.usage, l.domain, now), blocked: this.timeBlocked.includes(l.domain) })),
      activeLeft: host ? minutesLeft(st, this.usage, host, now) : null,
      activeLimit: host && st.enabled ? limitFor(st, host) : null,
    };
  }

  // ---- administrator policy ----------------------------------------------------------

  async loadPolicy() {
    let managed = {};
    try {
      if (chrome.storage.managed) managed = await chrome.storage.managed.get(null);
    } catch {
      managed = {}; // no policy schema or not managed
    }
    this.setPolicy(managed);
  }

  /** Use an administrator policy object ({ settings: {...} }). Also a test hook. */
  setPolicy(managed) {
    this.policy = policyPatch(managed);
    this.policyKeys = policyKeys(this.policy);
    this.settings = applyPolicy(this.settings, this.policy);
  }

  async applySettings(patch, opts = {}) {
    const before = this.settings;
    // An administrator's policy always wins over the change.
    this.settings = applyPolicy(patchSettings(before, patch), this.policy);
    await saveSettings(this.settings);
    this.stats.setSettings(this.settings);
    this.notifier.setSettings(this.settings);
    if (before.enabled !== this.settings.enabled) {
      this.stats.addLog({
        type: 'system',
        action: this.settings.enabled ? 'enabled' : 'disabled',
        reason: this.settings.enabled ? 'Protection turned on' : 'Protection turned off',
      });
      if (!this.settings.enabled) {
        this.notifier.notify({
          kind: 'protectionDisabled',
          key: 'disabled',
          build: () => ({
            title: 'TabShield is off',
            message: 'Websites can open tabs and windows freely until you turn protection back on.',
          }),
        });
      }
    }
    if (before.enhancedClickDetection !== this.settings.enhancedClickDetection) {
      const granted = await syncIntentScript(this.settings.enhancedClickDetection);
      if (this.settings.enhancedClickDetection && !granted) {
        this.settings = patchSettings(this.settings, { enhancedClickDetection: false });
        await saveSettings(this.settings);
      }
    }
    await this.syncScheduleAlarm();
    if (before.trackTime !== this.settings.trackTime || before.siteTime.enabled !== this.settings.siteTime.enabled) {
      this.timeCur = this.timeEnabled() ? await this.timeCurrent(Date.now()) : null;
    }
    this.timeBlocked = this.settings.enabled ? overLimit(this.settings.siteTime, this.usage) : [];
    await this.checkFocus(true);
    if (before.contextMenu !== this.settings.contextMenu || before.language !== this.settings.language) {
      await setupMenus(this.settings.contextMenu, this.lang).catch(() => {});
    }
    if (!before.syncSettings && this.settings.syncSettings && !opts.fromSync) await this.enableSync();
    else this.scheduleSyncUpload();
    if (!before.autoGroup && this.settings.autoGroup) this.scheduleAutoGroup(null);
    await this.reconcile();
    return this.settings;
  }

  async resetSettings() {
    return this.applySettings({ ...DEFAULT_SETTINGS, enhancedClickDetection: false, syncSettings: this.settings.syncSettings, language: this.settings.language });
  }

  async saveRuleList(rules) {
    this.rules = rules;
    await saveRules(rules);
    await this.syncDnr();
    this.scheduleSyncUpload();
  }

  async addRule(input) {
    const rule = sanitizeRule(input);
    if (!rule) throw new Error('Enter a valid domain, for example example.com');
    await this.saveRuleList(upsertRule(this.rules, rule));
    if (rule.kind === 'trusted') await this.liftRestriction(siteOf('https://' + rule.domain), true);
    return rule;
  }

  async removeRule(id) {
    await this.saveRuleList(this.rules.filter((r) => r.id !== id));
  }

  async trustSite(site, minutes) {
    const expiresAt = minutes ? Date.now() + minutes * 60000 : null;
    const existing = this.rules.find((r) => r.domain === site && r.includeSubdomains);
    return this.addRule({
      ...(existing && existing.kind !== 'blocked' ? { maxTabs: existing.maxTabs, mode: existing.mode } : {}),
      domain: site,
      includeSubdomains: true,
      kind: 'trusted',
      allowTabs: true,
      allowWindows: true,
      expiresAt,
      note: minutes ? `Allowed for ${minutes >= 60 ? minutes / 60 + ' h' : minutes + ' min'}` : '',
    });
  }

  async blockSite(site) {
    return this.addRule({ domain: site, includeSubdomains: true, kind: 'blocked' });
  }

  /** Set (or clear with mode=null) the protection mode for one site. */
  async setSiteMode(site, mode) {
    if (!siteOf('https://' + site) && !hostOf('https://' + site)) throw new Error('Not a website');
    const existing = this.rules.find((r) => r.domain === site && r.includeSubdomains);
    if (existing && existing.kind === 'blocked') throw new Error(`${site} is blocked; unblock it first.`);
    if (!mode) {
      if (!existing) return null;
      if (existing.kind === 'limited' && (existing.maxTabs === null || existing.maxTabs === undefined)) {
        await this.removeRule(existing.id);
        return null;
      }
      return this.addRule({ ...existing, mode: null });
    }
    if (existing) return this.addRule({ ...existing, mode });
    return this.addRule({ domain: site, includeSubdomains: true, kind: 'limited', maxTabs: null, mode });
  }

  async liftRestriction(site, silent = false) {
    if (!site || !this.restrictions[site]) return;
    const next = { ...this.restrictions };
    delete next[site];
    this.restrictions = next;
    await saveRestrictions(next);
    if (!silent) this.stats.addLog({ type: 'site', action: 'lifted', site, sourceSite: site, reason: 'Restriction lifted by you' });
  }

  async importBackup(data, replaceRules) {
    const parsed = parseBackup(data);
    // Never switch on site access from a file: that needs the user's own permission grant.
    const settings = { ...parsed.settings, enhancedClickDetection: this.settings.enhancedClickDetection };
    await this.saveRuleList(replaceRules ? parsed.rules : mergeRules(this.rules, parsed.rules));
    await this.applySettings(settings);
    this.stats.addLog({ type: 'system', action: 'imported', reason: `Imported settings and ${parsed.rules.length} website rule(s)` });
    return { rules: parsed.rules.length, skipped: parsed.skipped };
  }

  async handleMessage(msg) {
    const p = msg.payload || {};
    switch (msg.type) {
      case 'getState':
        return this.getState();
      case 'getLog':
        await this.ready();
        return this.stats.log;
      case 'exportData':
        await this.ready();
        return buildBackup(this.settings, this.rules, chrome.runtime.getManifest().version);
      case 'getOldTabs':
        await this.ready();
        return this.getOldTabs(Number(p.days) || 0);
      default:
        return this.run(`ui:${msg.type}`, async () => {
          // With a PIN set, changes need an unlock first (the page asks for the PIN and retries).
          if (!READ_ONLY.has(msg.type) && msg.type !== 'lockNow' && this.isLocked()) throw new Error(LOCKED);
          switch (msg.type) {
            case 'unlock':
              return this.unlock(p.pin);
            case 'recoverPin':
              return this.recoverPin(p.code);
            case 'startFocusTimer':
              return this.startFocusTimer(p.minutes);
            case 'stopFocusTimer':
              return this.stopFocusTimer();
            case 'saveSession':
              return this.saveSession(p);
            case 'openSession':
              return this.openSession(String(p.id || ''));
            case 'deleteSession':
              return this.deleteSession(String(p.id || ''));
            case 'closeDuplicates':
              return this.closeDuplicates();
            case 'groupTabs':
              return this.groupBySite(null);
            case 'ungroupTabs':
              return this.ungroupAll();
            case 'clearTimeToday':
              return this.clearTimeUsage();
            case 'lockNow':
              this.unlockedUntil = 0;
              return true;
            case 'setPin':
              return this.setPin(p.pin);
            case 'removePin':
              return this.removePin();
            case 'openSaved':
              return this.openSaved(String(p.id || ''));
            case 'removeSaved':
              await this.setSaved(removeSaved(this.saved, Array.isArray(p.ids) ? p.ids.map(String) : [String(p.id || '')]));
              return true;
            case 'clearSaved':
              await this.setSaved([]);
              return true;
            case 'sleepNow':
              return this.sleepIdle(0, true);
            case 'closeTabs':
              return this.closeTabs(Array.isArray(p.ids) ? p.ids : []);
            case 'applyProfile':
              return this.applyProfile(String(p.id || ''));
            case 'clearProfile':
              return this.clearProfile();
            case 'saveProfile':
              return this.saveProfile(String(p.name || ''));
            case 'deleteProfile':
              return this.deleteProfile(String(p.id || ''));
            case 'syncNow':
              if (!this.settings.syncSettings) throw new Error('Turn on sync first.');
              await this.syncDownload();
              await this.syncUpload(true);
              return this.syncState;
            case 'setSettings':
              return this.applySettings(p);
            case 'resetSettings':
              return this.resetSettings();
            case 'resetStats':
              this.stats.resetStats();
              await this.stats.flush();
              return true;
            case 'clearLog':
              this.stats.clearLog();
              await this.stats.flush();
              return true;
            case 'addRule':
              return this.addRule(p);
            case 'removeRule':
              return this.removeRule(String(p.id || ''));
            case 'trustSite':
              return this.trustSite(String(p.site || ''), p.minutes ? Number(p.minutes) : null);
            case 'blockSite':
              return this.blockSite(String(p.site || ''));
            case 'blockSites':
              for (const site of (Array.isArray(p.sites) ? p.sites : []).slice(0, 50)) await this.blockSite(String(site));
              return true;
            case 'setSiteMode':
              return this.setSiteMode(String(p.site || ''), p.mode || null);
            case 'liftRestriction':
              return this.liftRestriction(String(p.site || ''));
            case 'reopen':
              return this.reopen(String(p.url || ''));
            case 'weeklyNow':
              return this.maybeWeeklySummary(true);
            case 'pause':
              return this.pause(Number(p.minutes) || 0);
            case 'importData':
              return this.importBackup(p.data, !!p.replaceRules);
            case 'syncIntent':
              return this.applySettings({ enhancedClickDetection: !!p.enabled });
            default:
              throw new Error(`Unknown request: ${msg.type}`);
          }
        });
    }
  }

  async handleNotificationAction(action) {
    if (!action) return;
    if (action.action === 'dashboard') {
      await chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
      return;
    }
    if (this.isLocked()) {
      this.notifyLocked();
      return;
    }
    if (action.action === 'openSaved') await this.run('notif:open-saved', () => this.openSaved(action.id));
    else if (action.action === 'unblock') await this.run('notif:unblock', () => this.unblockSite(action.site));
    else if (action.action === 'reopen') await this.run('notif:reopen', () => this.reopen(action.url));
    else if (action.action === 'trust') await this.run('notif:trust', () => this.trustSite(action.site, action.minutes));
    else if (action.action === 'block') await this.run('notif:block', () => this.blockSite(action.site));
    else if (action.action === 'lift') await this.run('notif:lift', () => this.liftRestriction(action.site));
  }

  // ---- saved for later -------------------------------------------------------------

  async setSaved(list) {
    this.saved = list;
    await setLocal({ saved: list });
  }

  /** Keep a link the limit closed. A flood from one site saves only its first link. */
  async saveClosedLink(meta) {
    if (!this.settings.savedTabs.enabled || !isWebUrl(meta.destUrl)) return;
    const now = Date.now();
    if (meta.origin === 'website' && meta.sourceSite) {
      const last = this.lastSavedBySource[meta.sourceSite] || 0;
      this.lastSavedBySource[meta.sourceSite] = now;
      if (now - last < 3000) return;
    }
    await this.setSaved(addSaved(this.saved, { url: meta.destUrl, reason: 'limit' }, now));
  }

  async openSaved(id, active = true) {
    const item = this.saved.find((x) => x.id === id);
    if (!item) throw new Error('That saved link is no longer in the list.');
    await this.setSaved(removeSaved(this.saved, id));
    await this.reopen(item.url, active);
    return item;
  }

  /** You closed a tab: if a link is waiting and there is room now, open it or offer it. */
  async offerFreeSlot() {
    const cfg = this.settings.savedTabs;
    if (!cfg.enabled || cfg.autoOpen === 'off') return;
    const now = Date.now();
    const item = nextQueued(this.saved, now);
    if (!item) return;
    const eff = this.effective(now);
    if (!eff.enabled) return;
    const { tabs } = await this.snapshot();
    if (eff.tabLimit && this.countTabs(tabs) >= eff.tabLimit) return;
    if (cfg.autoOpen === 'auto') {
      await this.openSaved(item.id, false);
      this.stats.addLog({ type: 'limit', action: 'opened-saved', url: item.url, reason: 'A tab slot became free, so your saved link was opened' });
      return;
    }
    if (now - this.lastSlotOffer < SLOT_OFFER_GAP_MS) return;
    this.lastSlotOffer = now;
    const L = this.lang;
    this.notifier.notify({
      kind: 'info',
      key: 'slot-free',
      actions: [
        { title: t(L, 'Open {0}', item.site), action: 'openSaved', id: item.id },
        { title: t(L, 'Show saved links'), action: 'dashboard' },
      ],
      build: () => ({ title: t(L, 'A tab slot is free'), message: t(L, 'Open the link you saved? {0}', item.title || item.url) }),
    });
  }

  // ---- right-click menu ------------------------------------------------------------

  onMenuClick(info, tab) {
    this.fire(`menu:${info.menuItemId}`, () => this.handleMenu(info, tab));
  }

  async handleMenu(info, tab) {
    const L = this.lang;
    if (this.isLocked()) return this.notifyLocked();
    const id = info.menuItemId;
    const info2 = (title, message, actions = []) => this.notifier.notify({ kind: 'info', key: `menu:${id}`, actions, build: () => ({ title, message }) });
    if (id === MENU.openLink) {
      if (!isWebUrl(info.linkUrl)) return;
      // Registered like "Reopen": the limit lets this one tab through.
      this.allowTokens.push({ url: urlWithoutHash(info.linkUrl), t: Date.now() });
      const props = { url: info.linkUrl, active: false };
      if (tab && tab.id >= 0) Object.assign(props, { windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id });
      await chrome.tabs.create(props);
    } else if (id === MENU.saveLink) {
      if (!isWebUrl(info.linkUrl) || (tab && tab.incognito)) return; // never store private-window links
      await this.setSaved(addSaved(this.saved, { url: info.linkUrl, title: info.selectionText || '', reason: 'menu' }));
      info2(t(L, 'Link saved for later'), siteOf(info.linkUrl));
    } else if (id === MENU.trust || id === MENU.block) {
      const site = siteOf(info.pageUrl || (tab && tab.url) || '');
      if (!site) return;
      if (id === MENU.trust) {
        await this.trustSite(site, 60);
        info2(t(L, '{0} allowed for 1 hour', site), t(L, 'It may open tabs and windows freely until then.'));
      } else {
        await this.blockSite(site);
        info2(t(L, '{0} is blocked', site), t(L, 'Its pages will not load. Reload this tab to see it.'), [{ title: t(L, 'Undo'), action: 'unblock', site }]);
      }
    }
  }

  async unblockSite(site) {
    const rule = this.rules.find((r) => r.domain === site && r.kind === 'blocked');
    if (rule) await this.removeRule(rule.id);
  }

  // ---- sleeping tabs + old tabs ------------------------------------------------------

  /** Unload tabs you haven't used for `minutes` (0 = every other tab now). */
  async sleepIdle(minutes, manual) {
    if (!manual && !this.settings.sleepTabs.enabled) return 0;
    let n = 0;
    for (const tab of findSleepCandidates(await chrome.tabs.query({}), minutes)) {
      if (tab.incognito && !this.settings.includeIncognito) continue;
      try {
        if (await chrome.tabs.discard(tab.id)) n++;
      } catch {
        /* tab gone or can't be discarded */
      }
    }
    if (n) {
      this.stats.increment('slept', n);
      this.stats.addLog({ type: 'system', action: 'slept', reason: manual ? `Put ${n} tab(s) to sleep` : `Put ${n} tab(s) to sleep (unused for ${minutes} min)` });
    }
    return n;
  }

  async getOldTabs(days) {
    const tabs = (await chrome.tabs.query({})).filter((t) => !t.incognito);
    return findOldTabs(tabs, days || this.settings.oldTabDays).map((t) => ({
      id: t.id,
      title: t.title || '',
      url: t.url || '',
      lastAccessed: t.lastAccessed,
      discarded: !!t.discarded,
    }));
  }

  /** Close tabs you chose (old tabs); their links go to "Saved for later". */
  async closeTabs(ids) {
    let n = 0;
    let list = this.saved;
    for (const raw of ids.slice(0, 500)) {
      let tab;
      try {
        tab = await chrome.tabs.get(Number(raw));
      } catch {
        continue;
      }
      if (tab.pinned || tab.incognito) continue;
      if (isWebUrl(tab.url)) list = addSaved(list, { url: tab.url, title: tab.title, reason: 'old' });
      this.closing.add(tab.id);
      try {
        await chrome.tabs.remove(tab.id);
        n++;
      } catch {
        this.closing.delete(tab.id);
      }
    }
    await this.setSaved(list);
    if (n) this.stats.addLog({ type: 'system', action: 'closed-old', reason: `Closed ${n} old tab(s); their links are in Saved for later` });
    return n;
  }

  // ---- profiles ----------------------------------------------------------------------

  async applyProfile(id) {
    const p = allProfiles(this.customProfiles).find((x) => x.id === id);
    if (!p) throw new Error('Profile not found.');
    // Coming from your own settings: keep them, so turning the profile off brings them back.
    // Switching from one profile to another keeps the earlier restore point.
    if (!matchingProfileId(this.settings, this.customProfiles) || !this.profileRestore) {
      this.profileRestore = patchFromSettings(this.settings);
      await setLocal({ profileRestore: this.profileRestore });
    }
    await this.applySettings(p.patch);
    this.stats.addLog({ type: 'system', action: 'profile', reason: `Profile "${p.name}" applied` });
    return p;
  }

  /** Turn the active profile off: your settings from before it are put back. */
  async clearProfile() {
    const activeId = matchingProfileId(this.settings, this.customProfiles);
    const active = allProfiles(this.customProfiles).find((x) => x.id === activeId);
    if (!active) return null;
    const patch = restoreAfterProfile(this.profileRestore, active.patch, DEFAULT_SETTINGS);
    this.profileRestore = null;
    await setLocal({ profileRestore: null });
    await this.applySettings(patch);
    this.stats.addLog({ type: 'system', action: 'profile-off', reason: `Profile "${active.name}" turned off` });
    return active;
  }

  async saveProfile(name) {
    const clean = sanitizeProfile({ name, patch: patchFromSettings(this.settings) });
    if (!clean) throw new Error('Enter a name for the profile.');
    const lower = clean.name.toLowerCase();
    if (BUILTIN_PROFILES.some((b) => b.name.toLowerCase() === lower)) throw new Error('That name belongs to a built-in profile.');
    const list = this.customProfiles.filter((p) => p.name.toLowerCase() !== lower); // same name = replace
    if (list.length >= 20) throw new Error('You can keep up to 20 profiles.');
    await this.setProfiles([...list, clean]);
    return clean;
  }

  async deleteProfile(id) {
    if (isBuiltinId(id)) throw new Error('Built-in profiles cannot be deleted.');
    await this.setProfiles(this.customProfiles.filter((p) => p.id !== id));
  }

  async setProfiles(list) {
    this.customProfiles = sanitizeProfiles(list);
    await setLocal({ profiles: this.customProfiles });
    this.scheduleSyncUpload();
  }

  // ---- settings lock (PIN) -----------------------------------------------------------

  isLocked(now = Date.now()) {
    return !!this.lock && this.unlockedUntil <= now;
  }

  notifyLocked() {
    const L = this.lang;
    this.notifier.notify({
      kind: 'info',
      key: 'locked',
      build: () => ({ title: t(L, 'Settings are locked'), message: t(L, 'Open TabShield and enter your PIN to change this.') }),
    });
  }

  async unlock(pin) {
    if (!this.lock) return true;
    const now = Date.now();
    if (now < this.pinBlockedUntil) {
      throw new Error(`Too many wrong PINs. Try again in ${Math.ceil((this.pinBlockedUntil - now) / 1000)} seconds.`);
    }
    if (await verifyPin(String(pin ?? ''), this.lock)) {
      this.pinFailures = 0;
      this.pinBlockedUntil = 0;
      this.unlockedUntil = now + UNLOCK_MS;
      return true;
    }
    this.pinFailures++;
    this.pinBlockedUntil = now + lockoutMs(this.pinFailures);
    throw new Error('Wrong PIN.');
  }

  /** Set (or change) the PIN. Returns a new recovery code, shown once for the user to write down. */
  async setPin(pin) {
    const err = validatePin(pin);
    if (err) throw new Error(err);
    const recoveryCode = makeRecoveryCode();
    this.lock = { ...(await hashPin(String(pin))), recovery: await hashPin(normalizeRecoveryCode(recoveryCode)) };
    await setLocal({ lock: this.lock });
    this.unlockedUntil = Date.now() + UNLOCK_MS;
    this.stats.addLog({ type: 'system', action: 'locked', reason: 'Settings PIN set' });
    return { recoveryCode };
  }

  async removePin(reason = 'Settings PIN removed') {
    this.lock = null;
    this.unlockedUntil = 0;
    await chrome.storage.local.remove('lock');
    this.stats.addLog({ type: 'system', action: 'unlocked', reason });
    return true;
  }

  /** Forgot the PIN: the recovery code removes it. Wrong codes count like wrong PINs. */
  async recoverPin(code) {
    if (!this.lock) return true;
    const now = Date.now();
    if (now < this.pinBlockedUntil) {
      throw new Error(`Too many wrong tries. Try again in ${Math.ceil((this.pinBlockedUntil - now) / 1000)} seconds.`);
    }
    if (!this.lock.recovery) throw new Error('This PIN was set before recovery codes existed, so it has no code.');
    if (isRecoveryCodeShaped(code) && (await verifyPin(normalizeRecoveryCode(code), this.lock.recovery))) {
      this.pinFailures = 0;
      this.pinBlockedUntil = 0;
      return this.removePin('Settings PIN removed with the recovery code');
    }
    this.pinFailures++;
    this.pinBlockedUntil = now + lockoutMs(this.pinFailures);
    throw new Error('Wrong recovery code.');
  }

  // ---- sync across computers ---------------------------------------------------------

  scheduleSyncUpload(delay = 2000) {
    if (!this.settings.syncSettings) return;
    clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => this.fire('sync-up', () => this.syncUpload()), delay);
  }

  async setSyncState(patch) {
    this.syncState = { ...this.syncState, ...patch };
    await setLocal({ syncState: this.syncState });
  }

  async syncUpload(force = false) {
    if (!this.settings.syncSettings) return;
    const hash = hashString(payloadOf(this.settings, this.rules, this.customProfiles));
    if (!force && hash === this.syncState.lastHash) return;
    try {
      const packed = packSync({ settings: this.settings, rules: this.rules, profiles: this.customProfiles, device: this.deviceId });
      await writeSync(packed);
      await this.setSyncState({ lastHash: packed.hash, lastAt: Date.now(), error: '' });
    } catch (err) {
      await this.setSyncState({ error: String((err && err.message) || err) });
    }
  }

  onSyncChanged(changes) {
    const meta = changes[META_KEY] && changes[META_KEY].newValue;
    if (!meta || meta.device === this.deviceId) return;
    this.fire('sync-in', () => this.syncDownload());
  }

  async syncDownload() {
    if (!this.settings.syncSettings) return false;
    const remote = await readSync();
    if (!remote || remote.hash === this.syncState.lastHash || remote.meta.device === this.deviceId) return false;
    await this.applyRemote(remote, false);
    return true;
  }

  /** Use synced data. merge=true (turning sync on): keep this computer's rules/profiles too. */
  async applyRemote(remote, merge) {
    this.customProfiles = merge ? sanitizeProfiles([...this.customProfiles, ...remote.profiles]) : remote.profiles;
    await setLocal({ profiles: this.customProfiles });
    this.rules = merge ? mergeRules(this.rules, remote.rules) : remote.rules;
    await saveRules(this.rules);
    await this.applySettings(
      { ...remote.settings, syncSettings: true, enhancedClickDetection: this.settings.enhancedClickDetection },
      { fromSync: true },
    );
    await this.setSyncState({ lastHash: remote.hash, lastAt: Date.now(), error: '' });
    this.stats.addLog({ type: 'system', action: 'synced', reason: 'Settings and rules updated from your other computer' });
  }

  /** Sync was just turned on: take what the account already has (merged), then upload. */
  async enableSync() {
    const remote = await readSync();
    if (remote && remote.meta.device !== this.deviceId) await this.applyRemote(remote, true);
    await this.syncUpload(true);
  }

  // ---- weekly summary ----------------------------------------------------------------

  async maybeWeeklySummary(force = false) {
    if (!this.settings.weeklySummary && !force) return null;
    const now = Date.now();
    const { lastWeeklyAt } = await getLocal('lastWeeklyAt');
    if (!force && !weeklyDue(Number(lastWeeklyAt) || 0, now)) return null;
    await setLocal({ lastWeeklyAt: now });
    const sum = weeklySummary({ history: this.stats.snapshot().history, log: this.stats.log, now });
    const tabs = (await chrome.tabs.query({})).filter((x) => !x.incognito);
    const old = findOldTabs(tabs, this.settings.oldTabDays, now).length;
    if (!sum.blocked && !old && !force) return sum;
    const L = this.lang;
    const parts = [t(L, '{0} tabs and windows blocked (week before: {1}).', sum.blocked, sum.prevBlocked)];
    if (sum.topSource) parts.push(t(L, 'Most blocked: {0} ({1}).', sum.topSource, sum.topCount));
    if (old) parts.push(t(L, '{0} tabs unused for {1}+ days.', old, this.settings.oldTabDays));
    const topTime = this.settings.trackTime ? topSites(this.usage, 7, 1, now)[0] : null;
    if (topTime) parts.push(t(L, 'Most time: {0} ({1}).', topTime.site, fmtDuration(topTime.ms)));
    this.notifier.notify({
      kind: 'info',
      key: 'weekly',
      actions: [{ title: t(L, 'Open dashboard'), action: 'dashboard' }],
      build: () => ({ title: t(L, 'Your week with TabShield'), message: parts.join(' ') }),
    });
    return sum;
  }

  // ---- sessions ----------------------------------------------------------------------

  async setSessions(list) {
    this.sessions = list;
    await setLocal({ sessions: list });
  }

  /** Save every web page of a window (default: the last focused one) under a name; close them if asked. */
  async saveSession({ name, windowId, close }) {
    let win;
    try {
      win = typeof windowId === 'number' ? await chrome.windows.get(windowId) : await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    } catch {
      throw new Error('That window is closed.');
    }
    if (win.incognito) throw new Error('Pages in private windows are never saved.');
    const tabs = await chrome.tabs.query({ windowId: win.id });
    const { list, session } = addSession(this.sessions, { name, tabs });
    await this.setSessions(list);
    this.stats.addLog({ type: 'system', action: 'session-saved', reason: `Saved ${session.tabs.length} tab(s) as "${session.name}"` });
    if (close) {
      const ids = tabs.filter((tb) => isWebUrl(tb.url)).map((tb) => tb.id);
      for (const id of ids) this.closing.add(id);
      try {
        await chrome.tabs.remove(ids);
      } catch {
        for (const id of ids) this.closing.delete(id);
      }
    }
    return { id: session.id, name: session.name, count: session.tabs.length };
  }

  /** Open a saved session in a new window. Its tabs are opened by you, so the tab limit lets them through. */
  async openSession(id) {
    const session = this.sessions.find((x) => x.id === id);
    if (!session) throw new Error('That session is no longer saved.');
    const now = Date.now();
    for (const tb of session.tabs) this.allowTokens.push({ url: urlWithoutHash(tb.url), t: now });
    const win = await chrome.windows.create({ url: session.tabs.map((tb) => tb.url), focused: true });
    const created = (win && win.tabs) || [];
    for (let i = 0; i < created.length && i < session.tabs.length; i++) {
      if (session.tabs[i].pinned) await chrome.tabs.update(created[i].id, { pinned: true }).catch(() => {});
    }
    this.stats.addLog({ type: 'system', action: 'session-opened', reason: `Opened session "${session.name}" (${session.tabs.length} tab(s))` });
    return { name: session.name, count: session.tabs.length };
  }

  async deleteSession(id) {
    await this.setSessions(removeSession(this.sessions, id));
    return true;
  }

  // ---- duplicates + tab groups ---------------------------------------------------------

  /** Close every duplicate tab that is already open (one of each page stays). */
  async closeDuplicates() {
    const tabs = (await chrome.tabs.query({})).filter((tb) => !tb.incognito || this.settings.includeIncognito);
    let n = 0;
    for (const tab of findDuplicates(tabs)) {
      this.closing.add(tab.id);
      try {
        await chrome.tabs.remove(tab.id);
        n++;
      } catch {
        this.closing.delete(tab.id);
      }
    }
    if (n) {
      this.stats.increment('duplicates', n);
      this.stats.addLog({ type: 'system', action: 'closed-duplicates', reason: `Closed ${n} duplicate tab(s)` });
    }
    return n;
  }

  scheduleAutoGroup(windowId) {
    if (!this.settings.autoGroup || !chrome.tabGroups) return;
    clearTimeout(this.groupTimer);
    this.groupTimer = setTimeout(() => this.fire('auto-group', () => this.groupBySite(windowId)), 1500);
  }

  /** Put tabs of the same site into one named tab group (per window). Returns how many tabs moved. */
  async groupBySite(windowId) {
    if (!chrome.tabGroups) throw new Error('Tab groups are not available in this browser.');
    const query = typeof windowId === 'number' ? { windowId } : {};
    const tabs = (await chrome.tabs.query(query)).filter((tb) => !tb.incognito || this.settings.includeIncognito);
    const existing = new Map(); // windowId|site -> groupId
    for (const g of await chrome.tabGroups.query(query)) if (g.title) existing.set(`${g.windowId}|${g.title}`, g.id);
    let moved = 0;
    const rest = [];
    for (const tb of tabs) {
      const site = siteOf(tb.url);
      const gid = existing.get(`${tb.windowId}|${site}`);
      if (gid !== undefined && tb.groupId === -1 && !tb.pinned && isWebUrl(tb.url)) {
        await chrome.tabs.group({ groupId: gid, tabIds: [tb.id] }).catch(() => {});
        moved++;
      } else rest.push(tb);
    }
    for (const g of planGroups(rest, siteOf, 2)) {
      try {
        const gid = await chrome.tabs.group({ tabIds: g.tabIds, createProperties: { windowId: g.windowId } });
        await chrome.tabGroups.update(gid, { title: g.site });
        moved += g.tabIds.length;
      } catch {
        /* tabs changed meanwhile */
      }
    }
    return moved;
  }

  async ungroupAll() {
    if (!chrome.tabGroups) return 0;
    const ids = (await chrome.tabs.query({})).filter((tb) => tb.groupId !== -1).map((tb) => tb.id);
    if (ids.length) await chrome.tabs.ungroup(ids).catch(() => {});
    return ids.length;
  }

  /** Forget today's time (all sites): unblocks sites whose time was used up. */
  async clearTimeUsage() {
    const key = dayKey(Date.now());
    const days = { ...this.usage.days };
    delete days[key];
    this.usage = { days };
    this.timeWarned = {};
    await setLocal({ usage: this.usage, timeWarned: {} });
    await this.checkTimeLimits();
    this.stats.addLog({ type: 'system', action: 'time-reset', reason: "Today's time spent was reset" });
    return true;
  }
}
