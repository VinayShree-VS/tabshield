// Unit tests for the 1.2.0 features.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planAdmission, isCountableTab } from '../../rules/limit-policy.js';
import { evaluateTarget } from '../../rules/protection-engine.js';
import { sanitizeRule } from '../../rules/whitelist-manager.js';
import { sanitizeSettings, patchSettings } from '../../rules/defaults.js';
import { sanitizeFocus, isFocusActive, isFocusHost, buildFocusDnrRules, FOCUS_RULE_ID_BASE } from '../../rules/focus.js';
import { BUILTIN_PROFILES, profileMatches, matchingProfileId, sanitizeProfiles, patchFromSettings, restoreAfterProfile } from '../../rules/profiles.js';
import { addSaved, removeSaved, nextQueued, sanitizeSaved, MAX_SAVED, QUEUE_MAX_AGE_MS } from '../../rules/saved.js';
import { findSleepCandidates, findOldTabs } from '../../rules/tab-care.js';
import { weeklySummary, weeklyDue, weekStart, sumDays } from '../../rules/summary.js';
import { dayKey } from '../../rules/statistics.js';
import { hashPin, verifyPin, validatePin, lockoutMs } from '../../rules/lock.js';
import { packSync, unpackSync, META_KEY, CHUNK_PREFIX } from '../../rules/sync.js';
import { t, translateText, resolveLang } from '../../rules/i18n.js';

const base = (extra = {}) => sanitizeSettings({ enabled: true, tabLimit: 0, ...extra });
const meta = (id, extra = {}) => ({ id, admitted: false, origin: 'website', createdAt: 0, ...extra });

// ---- per-window limit ---------------------------------------------------------------
test('window limit: closes a new tab when its window is full, global limit off', () => {
  const tabs = [
    { id: 1, windowId: 10 }, { id: 2, windowId: 10 }, { id: 3, windowId: 20 },
    { id: 4, windowId: 10 }, { id: 5, windowId: 20 },
  ];
  const metas = { 1: { admitted: true }, 2: { admitted: true }, 3: { admitted: true }, 4: meta(4), 5: meta(5) };
  const plan = planAdmission({ tabs, metas, settings: base({ windowTabLimit: 2 }), now: 99999 });
  assert.deepEqual(plan.close, [4]);
  assert.equal(plan.closeCode[4], 'window-limit');
  assert.deepEqual(plan.admit, [5]);
});

test('window limit: global limit wins with code "limit" when both are full', () => {
  const tabs = [{ id: 1, windowId: 1 }, { id: 2, windowId: 1 }];
  const metas = { 1: { admitted: true }, 2: meta(2) };
  const plan = planAdmission({ tabs, metas, settings: base({ tabLimit: 1, windowTabLimit: 1 }), now: 99999 });
  assert.equal(plan.closeCode[2], 'limit');
});

test('window limit: exempt tabs (opened by you, limit-my-tabs off) are kept', () => {
  const tabs = [{ id: 1, windowId: 1 }, { id: 2, windowId: 1 }];
  const metas = { 1: { admitted: true }, 2: meta(2, { origin: 'user' }) };
  const plan = planAdmission({ tabs, metas, settings: base({ windowTabLimit: 1 }), now: 99999 });
  assert.equal(plan.close.length, 0);
  assert.equal(plan.admitOver[0].reason, 'opened by you');
});

// ---- incognito -----------------------------------------------------------------------
test('incognito tabs count only when "guard private windows" is on', () => {
  const tab = { id: 1, incognito: true, url: 'https://a.com/' };
  assert.equal(isCountableTab(tab, base()), true);
  assert.equal(isCountableTab(tab, base({ includeIncognito: false })), false);
});

// ---- per-site rate --------------------------------------------------------------------
test('rate limit: a site may open N new tabs per hour', () => {
  const rule = sanitizeRule({ domain: 'a.com', kind: 'limited', maxPerHour: 2 });
  assert.equal(rule.maxPerHour, 2);
  assert.equal(rule.maxTabs, null, 'a rate alone does not add the default open-tab cap');
  const ctx = (n) => ({ settings: base({ mode: 'relaxed' }), sourceUrl: 'https://a.com/', destUrl: 'https://a.com/x', sourceRule: rule, sourceRecentCount: n });
  assert.equal(evaluateTarget(ctx(1)).action, 'allow');
  assert.equal(evaluateTarget(ctx(2)).code, 'site-rate');
  assert.equal(sanitizeRule({ domain: 'a.com', kind: 'blocked', maxPerHour: 5 }).maxPerHour, null);
  assert.equal(sanitizeRule({ domain: 'a.com', maxPerHour: 0 }).maxPerHour, null);
});

// ---- settings ------------------------------------------------------------------------
test('new settings have defaults and are clamped', () => {
  const s = sanitizeSettings({ windowTabLimit: 999, savedTabs: { autoOpen: 'nope' }, sleepTabs: { minutes: 1 }, language: 'xx', oldTabDays: 0 });
  assert.equal(s.windowTabLimit, 0);
  assert.equal(s.savedTabs.autoOpen, 'ask');
  assert.equal(s.sleepTabs.minutes, 30);
  assert.equal(s.language, 'auto');
  assert.equal(s.oldTabDays, 7);
  assert.equal(s.syncSettings, false);
  const p = patchSettings(s, { focus: { enabled: true }, sleepTabs: { enabled: true } });
  assert.equal(p.focus.enabled, true);
  assert.deepEqual(p.focus.days, [1, 2, 3, 4, 5], 'nested patch keeps the other focus fields');
  assert.equal(p.sleepTabs.minutes, 30);
});

// ---- focus hours ---------------------------------------------------------------------
test('focus: sanitises sites, active only with sites, matches subdomains', () => {
  const f = sanitizeFocus({ enabled: true, sites: ['YouTube.com', 'https://www.reddit.com/r/x', 'not a site', 'youtube.com'], days: [1], start: '09:00', end: '17:00' });
  assert.deepEqual(f.sites, ['youtube.com', 'www.reddit.com']);
  const mon10 = new Date(2026, 11, 7, 10, 0);
  assert.equal(isFocusActive(f, mon10), true);
  assert.equal(isFocusActive(f, new Date(2026, 11, 7, 18, 0)), false);
  assert.equal(isFocusActive({ ...f, sites: [] }, mon10), false);
  assert.equal(isFocusHost(f, 'm.youtube.com'), true);
  assert.equal(isFocusHost(f, 'notyoutube.com'), false);
  const dnr = buildFocusDnrRules(f.sites);
  assert.equal(dnr[0].id, FOCUS_RULE_ID_BASE);
  assert.deepEqual(dnr[0].condition, { requestDomains: ['youtube.com'], resourceTypes: ['main_frame'] });
});

// ---- profiles ------------------------------------------------------------------------
test('profiles: built-ins match settings after applying them', () => {
  for (const p of BUILTIN_PROFILES) {
    const s = patchSettings(base(), p.patch);
    assert.equal(profileMatches(s, p.patch), true, p.id);
    assert.equal(matchingProfileId(s, []), p.id);
  }
  assert.equal(matchingProfileId(base({ tabLimit: 13 }), []), '');
});

test('profiles: custom profile from settings, sanitised, no built-in ids', () => {
  const s = base({ tabLimit: 12, mode: 'strict' });
  const list = sanitizeProfiles([{ id: 'work', name: '  Evening ', patch: patchFromSettings(s) }, { name: '', patch: {} }, null]);
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'Evening');
  assert.notEqual(list[0].id, 'work');
  assert.equal(list[0].patch.tabLimit, 12);
  assert.equal(matchingProfileId(s, list), list[0].id);
});

// ---- saved for later -----------------------------------------------------------------
test('saved: newest first, de-duplicated, capped, oldest limit link is next', () => {
  let list = [];
  list = addSaved(list, { url: 'https://a.com/1' }, 1000);
  list = addSaved(list, { url: 'https://b.com/2', reason: 'old' }, 2000);
  list = addSaved(list, { url: 'https://c.com/3' }, 3000);
  list = addSaved(list, { url: 'https://a.com/1#x' }, 4000); // same page again -> moves to top
  assert.deepEqual(list.map((x) => x.url), ['https://a.com/1#x', 'https://c.com/3', 'https://b.com/2']);
  assert.equal(nextQueued(list, 5000).url, 'https://c.com/3');
  assert.equal(nextQueued(list, 3000 + QUEUE_MAX_AGE_MS + 1).url, 'https://a.com/1#x');
  assert.equal(addSaved(list, { url: 'chrome://settings' }).length, 3);
  list = removeSaved(list, list[0].id);
  assert.equal(list.length, 2);
  for (let i = 0; i < 150; i++) list = addSaved(list, { url: `https://x.com/${i}` }, i);
  assert.equal(list.length, MAX_SAVED);
  assert.equal(sanitizeSaved([{ url: 'javascript:alert(1)' }, { url: 'https://ok.com/' }]).length, 1);
});

// ---- tab care ------------------------------------------------------------------------
test('sleep candidates skip active, pinned, audible, discarded and recent tabs', () => {
  const now = 10 * 3600000;
  const old = now - 60 * 60000;
  const tabs = [
    { id: 1, url: 'https://a.com', lastAccessed: old },
    { id: 2, url: 'https://a.com', lastAccessed: old, active: true },
    { id: 3, url: 'https://a.com', lastAccessed: old, pinned: true },
    { id: 4, url: 'https://a.com', lastAccessed: old, audible: true },
    { id: 5, url: 'https://a.com', lastAccessed: old, discarded: true },
    { id: 6, url: 'https://a.com', lastAccessed: now - 60000 },
    { id: 7, url: 'chrome://settings', lastAccessed: old },
  ];
  assert.deepEqual(findSleepCandidates(tabs, 30, now).map((t) => t.id), [1]);
  assert.deepEqual(findSleepCandidates(tabs, 0, now).map((t) => t.id), [1, 6]);
});

test('old tabs: oldest first, only past the age', () => {
  const day = 86400000;
  const now = 100 * day;
  const tabs = [
    { id: 1, lastAccessed: now - 8 * day },
    { id: 2, lastAccessed: now - 20 * day },
    { id: 3, lastAccessed: now - 2 * day },
    { id: 4, lastAccessed: now - 30 * day, pinned: true },
  ];
  assert.deepEqual(findOldTabs(tabs, 7, now).map((t) => t.id), [2, 1]);
});

// ---- weekly summary -----------------------------------------------------------------
test('weekly summary sums the last complete week and the week before', () => {
  const now = new Date(2026, 11, 14, 10, 0).getTime(); // Monday 14 Dec, 10:00
  const DAY = 86400000;
  const history = {};
  for (let i = 1; i <= 14; i++) history[dayKey(now - i * DAY)] = { blockedTabs: i <= 7 ? 2 : 1, blockedWindows: i === 1 ? 3 : 0 };
  history[dayKey(now)] = { blockedTabs: 100 }; // today is not part of the week
  const log = [
    { t: now - DAY, action: 'closed', sourceSite: 'ads.com' },
    { t: now - DAY, action: 'closed', sourceSite: 'ads.com' },
    { t: now - 2 * DAY, action: 'closed-window', sourceSite: 'pop.com' },
    { t: now - DAY, action: 'closed', sourceSite: 'You' },
  ];
  const s = weeklySummary({ history, log, now });
  assert.equal(s.blocked, 17);
  assert.equal(s.prevBlocked, 7);
  assert.equal(s.topSource, 'ads.com');
  assert.equal(s.topCount, 2);
  assert.equal(sumDays(history, now - DAY, 1).blockedWindows, 3);
});

test('weekly summary is due once a week from Monday 09:00', () => {
  const mon0930 = new Date(2026, 11, 14, 9, 30).getTime();
  const mon0800 = new Date(2026, 11, 14, 8, 0).getTime();
  assert.equal(new Date(weekStart(mon0930)).getDate(), 14);
  assert.equal(new Date(weekStart(mon0800)).getDate(), 7, 'before 09:00 Monday it is still last week');
  assert.equal(weeklyDue(0, mon0930), true);
  assert.equal(weeklyDue(mon0930, mon0930 + 3600000), false);
  assert.equal(weeklyDue(new Date(2026, 11, 10).getTime(), mon0930), true);
});

// ---- settings lock -------------------------------------------------------------------
test('PIN: hash + verify, wrong PIN fails, lockout grows', async () => {
  assert.match(validatePin('12'), /at least/);
  assert.equal(validatePin('1234'), '');
  const lock = await hashPin('1234', 1000);
  assert.notEqual(lock.hash, '1234');
  assert.equal(await verifyPin('1234', lock), true);
  assert.equal(await verifyPin('4321', lock), false);
  assert.equal(await verifyPin('1234', null), false);
  const again = await hashPin('1234', 1000);
  assert.notEqual(again.salt, lock.salt, 'salt is random');
  assert.equal(lockoutMs(4), 0);
  assert.equal(lockoutMs(5), 30000);
  assert.equal(lockoutMs(6), 60000);
  assert.equal(lockoutMs(30), 15 * 60000);
});

// ---- sync ----------------------------------------------------------------------------
test('sync: pack and unpack round trip with chunks under the item quota', () => {
  const settings = base({ tabLimit: 9, syncSettings: true, enhancedClickDetection: true });
  const rules = Array.from({ length: 120 }, (_, i) => sanitizeRule({ domain: `site${i}.example.com`, kind: i % 2 ? 'trusted' : 'blocked', note: 'n'.repeat(40) }));
  const profiles = sanitizeProfiles([{ name: 'Mine', patch: { tabLimit: 4 } }]);
  const packed = packSync({ settings, rules, profiles, device: 'dev1', now: 5 });
  assert.ok(packed.chunkCount > 1);
  for (const [k, v] of Object.entries(packed.items)) {
    assert.ok(new TextEncoder().encode(JSON.stringify(v)).length + k.length < 8192, `${k} fits in 8 KB`);
  }
  const back = unpackSync(packed.items);
  assert.equal(back.settings.tabLimit, 9);
  assert.equal(back.settings.enhancedClickDetection, false, 'local-only fields are not synced');
  assert.equal(back.rules.length, 120);
  assert.equal(back.profiles[0].name, 'Mine');
  assert.equal(back.meta.device, 'dev1');
  const missing = { ...packed.items };
  delete missing[CHUNK_PREFIX + '1'];
  assert.equal(unpackSync(missing), null, 'incomplete data is ignored');
  assert.equal(unpackSync({ [META_KEY]: { v: 99 } }), null);
});

test('sync: refuses data that is too big for Chrome sync', () => {
  const rules = Array.from({ length: 1000 }, (_, i) => sanitizeRule({ domain: `a-very-long-subdomain-name-${i}.example-domain.com`, note: 'x'.repeat(100) }));
  assert.throws(() => packSync({ settings: base(), rules, profiles: [], device: 'd' }), /Too many/);
});

// ---- language ------------------------------------------------------------------------
test('i18n: English passes through, Hindi templates fill numbers', () => {
  assert.equal(resolveLang('auto', 'hi-IN'), 'hi');
  assert.equal(resolveLang('auto', 'en-GB'), 'en');
  assert.equal(resolveLang('en', 'hi'), 'en');
  assert.equal(t('en', 'Tab limit reached ({0})', 5), 'Tab limit reached (5)');
  assert.equal(t('hi', 'No such text {0}', 1), 'No such text 1');
  const hi = t('hi', 'Tab limit reached ({0})', 5);
  assert.notEqual(hi, 'Tab limit reached (5)');
  assert.ok(hi.includes('5'));
  assert.equal(translateText('hi', '3 more tabs allowed.').includes('3'), true);
  assert.notEqual(translateText('hi', '3 more tabs allowed.'), '3 more tabs allowed.');
  assert.equal(translateText('en', 'Settings'), null);
});

test('turning a profile off brings back your own settings, else the defaults', () => {
  const d = sanitizeSettings({});
  const work = BUILTIN_PROFILES.find((p) => p.id === 'work').patch;
  const mine = { tabLimit: 12, windowTabLimit: 0, mode: 'balanced', enforceOnUserTabs: false, focus: { enabled: false }, sleepTabs: { enabled: false } };
  assert.deepEqual(restoreAfterProfile(mine, work, d), mine);
  // nothing saved, or saved settings equal the profile itself -> defaults
  assert.deepEqual(restoreAfterProfile(null, work, d), patchFromSettings(d));
  assert.deepEqual(restoreAfterProfile({ ...work }, work, d), patchFromSettings(d));
  // junk is ignored
  assert.deepEqual(restoreAfterProfile({ tabLimit: 'x', mode: 'nope' }, work, d), patchFromSettings(d));
  // after restoring, the profile no longer matches
  const s = patchSettings(patchSettings(d, work), restoreAfterProfile(mine, work, d));
  assert.equal(profileMatches(s, work), false);
  assert.equal(s.tabLimit, 12);
});
