// Unit tests for the 1.3.0 features.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPin, verifyPin, makeRecoveryCode, normalizeRecoveryCode, isRecoveryCodeShaped } from '../../rules/lock.js';
import { policyPatch, policyKeys, applyPolicy, isPolicyControlled } from '../../rules/policy.js';
import { sanitizeSettings, patchSettings, DEFAULT_SETTINGS } from '../../rules/defaults.js';
import {
  dayKey, sanitizeSiteTime, sanitizeUsage, addUsage, usedToday, limitFor, minutesLeft, overLimit, topSites, totals, fmtDuration, MAX_SLICE_MS, KEEP_DAYS,
} from '../../rules/site-time.js';
import {
  CATEGORIES, CATEGORY_IDS, sanitizeCategories, sanitizeAllowList, categoryOf, allowedByList, buildCategoryDnrRules, buildTimeDnrRules, buildAllowListDnrRules,
  CATEGORY_RULE_ID_BASE, TIME_RULE_ID_BASE, ALLOW_RULE_ID_BASE, BLOCK_PRIORITY,
} from '../../rules/site-blocks.js';
import { addSession, removeSession, sanitizeSessions, MAX_SESSION_TABS } from '../../rules/sessions.js';
import { csvCell, logToCsv } from '../../rules/csv.js';
import { findDuplicates, planGroups } from '../../rules/tab-care.js';
import { pickOldestTab } from '../../rules/limit-policy.js';
import { isQuietTime } from '../../rules/schedule.js';
import { buildDnrRules } from '../../rules/whitelist-manager.js';
import { buildFocusDnrRules } from '../../rules/focus.js';
import { siteOf } from '../../rules/domain.js';
import { SAVED_REASONS } from '../../rules/saved.js';

const at = (h, m = 0, day = 8) => new Date(2026, 11, day, h, m).getTime(); // Dec 2026, local time

// ---- 1. recovery code ------------------------------------------------------------------
test('recovery code: 12 unambiguous characters in three groups', () => {
  for (let i = 0; i < 50; i++) {
    const c = makeRecoveryCode();
    assert.match(c, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    assert.ok(!/[01IOL]/.test(c), c);
  }
  assert.notEqual(makeRecoveryCode(), makeRecoveryCode());
});

test('recovery code: typed loosely still matches (case, spaces, dashes)', async () => {
  const code = makeRecoveryCode();
  const h = await hashPin(normalizeRecoveryCode(code));
  const typed = ' ' + code.toLowerCase().replace(/-/g, ' ') + ' ';
  assert.ok(isRecoveryCodeShaped(typed));
  assert.ok(await verifyPin(normalizeRecoveryCode(typed), h));
  assert.ok(!(await verifyPin(normalizeRecoveryCode(makeRecoveryCode()), h)));
  assert.ok(!isRecoveryCodeShaped('1234'));
  assert.ok(!isRecoveryCodeShaped(''));
  assert.ok(!isRecoveryCodeShaped(null));
});

// ---- 2. administrator policy ------------------------------------------------------------
test('policy: keeps only known settings, nested keys by name', () => {
  const p = policyPatch({ settings: { tabLimit: 5, nope: 1, focus: { enabled: true, bogus: 2 }, notifications: 'x', siteTime: { enabled: true } } });
  assert.deepEqual(p, { tabLimit: 5, focus: { enabled: true }, siteTime: { enabled: true } });
  assert.deepEqual(policyKeys(p).sort(), ['focus.enabled', 'siteTime.enabled', 'tabLimit']);
  assert.deepEqual(policyPatch(null), {});
  assert.deepEqual(policyPatch({ tabLimit: 5 }), {}); // must sit under "settings"
});

test('policy: wins over user settings and is sanitised', () => {
  const user = sanitizeSettings({ tabLimit: 20, focus: { enabled: false, sites: ['a.com'] } });
  const out = applyPolicy(user, policyPatch({ settings: { tabLimit: 5, focus: { enabled: true }, blockCategories: ['adult', 'nonsense'] } }));
  assert.equal(out.tabLimit, 5);
  assert.equal(out.focus.enabled, true);
  assert.deepEqual(out.focus.sites, ['a.com']); // untouched part kept
  assert.deepEqual(out.blockCategories, ['adult']);
  assert.equal(applyPolicy(user, {}), user);
});

test('policy: controlled paths', () => {
  const keys = ['tabLimit', 'focus.enabled', 'allowList'];
  assert.ok(isPolicyControlled(keys, 'tabLimit'));
  assert.ok(isPolicyControlled(keys, 'focus.enabled'));
  assert.ok(isPolicyControlled(keys, 'focus')); // part of it
  assert.ok(isPolicyControlled(keys, 'allowList.sites')); // whole object
  assert.ok(!isPolicyControlled(keys, 'focus.sites'));
  assert.ok(!isPolicyControlled(keys, 'tabLimitX'));
  assert.ok(!isPolicyControlled([], 'tabLimit'));
});

// ---- new settings: all off, old data still reads --------------------------------------
test('new settings start off and old settings objects still load', () => {
  const d = sanitizeSettings({});
  assert.equal(d.limitAction, 'block');
  assert.equal(d.autoGroup, false);
  assert.equal(d.trackTime, false);
  assert.deepEqual(d.siteTime, { enabled: false, limits: [] });
  assert.deepEqual(d.allowList, { enabled: false, sites: [] });
  assert.deepEqual(d.blockCategories, []);
  assert.equal(d.quietHours.enabled, false);
  // A 1.2 settings object (none of the new keys) keeps its values.
  const old = sanitizeSettings({ tabLimit: 7, focus: { enabled: true, sites: ['x.com'] } });
  assert.equal(old.tabLimit, 7);
  assert.equal(old.limitAction, 'block');
  assert.equal(sanitizeSettings({ limitAction: 'weird' }).limitAction, 'block');
  assert.equal(sanitizeSettings({ limitAction: 'oldest' }).limitAction, 'oldest');
  assert.ok(DEFAULT_SETTINGS);
});

test('patchSettings merges the new nested objects', () => {
  let s = sanitizeSettings({ siteTime: { enabled: false, limits: [{ domain: 'youtube.com', minutes: 30 }] } });
  s = patchSettings(s, { siteTime: { enabled: true } });
  assert.deepEqual(s.siteTime, { enabled: true, limits: [{ domain: 'youtube.com', minutes: 30 }] });
  s = patchSettings(s, { quietHours: { enabled: true } });
  assert.deepEqual(s.quietHours, { enabled: true, start: '22:00', end: '07:00' });
  s = patchSettings(s, { allowList: { sites: ['https://Wikipedia.org/x', 'bad domain'] } });
  assert.deepEqual(s.allowList, { enabled: false, sites: ['wikipedia.org'] });
});

// ---- 3. daily time limits + 12. insights -------------------------------------------------
test('site time: sanitising limits', () => {
  const st = sanitizeSiteTime({ enabled: true, limits: [{ domain: 'https://www.YouTube.com/watch', minutes: 30 }, { domain: 'youtube.com', minutes: 9 }, { domain: 'x.com', minutes: 0 }, { domain: 'y.com', minutes: 1.5 }, null] });
  assert.equal(st.enabled, true);
  assert.equal(st.limits.length, 1);
  assert.equal(st.limits[0].minutes, 30);
  assert.deepEqual(sanitizeSiteTime(undefined), { enabled: false, limits: [] });
});

test('site time: usage adds up per host, capped per slice, old days dropped', () => {
  const now = at(12);
  let u = addUsage({}, 'www.youtube.com', 60000, now);
  u = addUsage(u, 'm.youtube.com', 30000, now);
  u = addUsage(u, 'www.youtube.com', 10 * 60000, now); // capped
  assert.equal(u.days[dayKey(now)]['www.youtube.com'], 60000 + MAX_SLICE_MS);
  assert.equal(usedToday(u, 'youtube.com', now), 90000 + MAX_SLICE_MS);
  assert.equal(usedToday(u, 'm.youtube.com', now), 30000);
  assert.equal(usedToday(u, 'youtube.com', at(12, 0, 9)), 0); // tomorrow
  const old = { days: { [dayKey(now - KEEP_DAYS * 86400000)]: { 'a.com': 5 }, [dayKey(now)]: { 'b.com': 5, 'c.com': -1, 'd.com': 'x' } } };
  assert.deepEqual(sanitizeUsage(old, now), { days: { [dayKey(now)]: { 'b.com': 5 } } });
  assert.deepEqual(addUsage(u, '', 5, now), u);
});

test('site time: limits, minutes left and over limit', () => {
  const now = at(15);
  const st = sanitizeSiteTime({ enabled: true, limits: [{ domain: 'youtube.com', minutes: 30 }, { domain: 'reddit.com', minutes: 10 }] });
  const u = { days: { [dayKey(now)]: { 'www.youtube.com': 31 * 60000, 'old.reddit.com': 4 * 60000 } } };
  assert.equal(limitFor(st, 'music.youtube.com').domain, 'youtube.com');
  assert.equal(limitFor(st, 'example.com'), null);
  assert.equal(minutesLeft(st, u, 'www.reddit.com', now), 6);
  assert.equal(minutesLeft(st, u, 'www.youtube.com', now), 0);
  assert.equal(minutesLeft(st, u, 'example.com', now), null);
  assert.deepEqual(overLimit(st, u, now), ['youtube.com']);
  assert.deepEqual(overLimit({ ...st, enabled: false }, u, now), []);
  assert.equal(minutesLeft({ ...st, enabled: false }, u, 'www.youtube.com', now), null);
});

test('insights: top sites grouped by site, totals per day, durations', () => {
  const now = at(18);
  const y = now - 86400000;
  const u = { days: { [dayKey(now)]: { 'www.youtube.com': 600000, 'm.youtube.com': 600000, 'docs.google.com': 900000 }, [dayKey(y)]: { 'github.com': 3600000 } } };
  assert.deepEqual(topSites(u, 1, 5, now), [{ site: 'youtube.com', ms: 1200000 }, { site: 'google.com', ms: 900000 }]);
  assert.equal(topSites(u, 7, 1, now)[0].site, 'github.com');
  const tt = totals(u, 7, now);
  assert.equal(tt.perDay.length, 7);
  assert.equal(tt.perDay[6].ms, 2100000);
  assert.equal(tt.perDay[5].ms, 3600000);
  assert.equal(tt.total, 5700000);
  assert.equal(fmtDuration(0), '< 1 min');
  assert.equal(fmtDuration(12 * 60000), '12 min');
  assert.equal(fmtDuration(65 * 60000), '1 h 5 min');
});

// ---- 4. allow-list + 5. categories -------------------------------------------------------
test('categories: sanitised, matched by site and subdomain', () => {
  assert.equal(CATEGORY_IDS.length, 6);
  assert.deepEqual(sanitizeCategories(['social', 'x', 'social', 'adult']), ['social', 'adult']);
  assert.equal(categoryOf(['video'], 'www.youtube.com'), 'video');
  assert.equal(categoryOf(['video'], 'm.youtube.com'), 'video');
  assert.equal(categoryOf(['social'], 'www.youtube.com'), '');
  assert.equal(categoryOf([], 'www.youtube.com'), '');
  assert.equal(categoryOf(['video'], 'notyoutube.com'), '');
  for (const id of CATEGORY_IDS) assert.ok(CATEGORIES[id].label && CATEGORIES[id].sites.length >= 10, id);
});

test('allow-list: only listed sites (and their subdomains) pass when on', () => {
  const a = sanitizeAllowList({ enabled: true, sites: ['wikipedia.org', 'https://khanacademy.org/'] });
  assert.ok(allowedByList(a, 'en.wikipedia.org'));
  assert.ok(allowedByList(a, 'www.khanacademy.org'));
  assert.ok(!allowedByList(a, 'youtube.com'));
  assert.ok(allowedByList({ ...a, enabled: false }, 'youtube.com'));
  assert.ok(!allowedByList({ enabled: true, sites: [] }, 'wikipedia.org'));
});

test('DNR: blocks outrank the allow-list; ids never collide', () => {
  const cat = buildCategoryDnrRules(['social', 'video']);
  assert.equal(cat.length, 2);
  assert.equal(cat[0].id, CATEGORY_RULE_ID_BASE);
  assert.ok(cat.every((r) => r.priority === BLOCK_PRIORITY && r.action.type === 'block' && r.condition.requestDomains.length));
  assert.deepEqual(buildTimeDnrRules([]), []);
  const time = buildTimeDnrRules(['youtube.com', 'youtube.com']);
  assert.equal(time.length, 1);
  assert.equal(time[0].id, TIME_RULE_ID_BASE);
  assert.deepEqual(time[0].condition.requestDomains, ['youtube.com']);
  assert.deepEqual(buildAllowListDnrRules({ enabled: false, sites: ['a.com'] }), []);
  const allow = buildAllowListDnrRules({ enabled: true, sites: ['a.com'] });
  const blockAll = allow.find((r) => r.action.type === 'block');
  const allowA = allow.find((r) => r.action.type === 'allow');
  assert.ok(blockAll.priority < allowA.priority && allowA.priority < BLOCK_PRIORITY);
  assert.equal(buildAllowListDnrRules({ enabled: true, sites: [] }).length, 1); // everything blocked
  const blockList = buildDnrRules([{ domain: 'a.com', kind: 'blocked', includeSubdomains: true }], true);
  const focus = buildFocusDnrRules(['b.com']);
  for (const r of [...blockList, ...focus]) assert.equal(r.priority, BLOCK_PRIORITY);
  const ids = [...blockList, ...focus, ...cat, ...time, ...allow].map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
});

// ---- 6. sessions ---------------------------------------------------------------------------
test('sessions: save web pages only, replace by name, remove', () => {
  const tabs = [{ url: 'https://a.com/', title: 'A', pinned: true }, { url: 'chrome://settings' }, { url: 'https://b.com/x' }];
  const { list, session } = addSession([], { name: '  Project X ', tabs }, 1000);
  assert.equal(session.name, 'Project X');
  assert.equal(session.tabs.length, 2);
  assert.equal(session.tabs[0].pinned, true);
  const again = addSession(list, { name: 'project x', tabs: [{ url: 'https://c.com/' }] }, 2000);
  assert.equal(again.list.length, 1);
  assert.equal(again.list[0].tabs[0].url, 'https://c.com/');
  assert.deepEqual(removeSession(again.list, again.session.id), []);
  assert.throws(() => addSession([], { name: '', tabs }), /name/);
  assert.throws(() => addSession([], { name: 'x', tabs: [{ url: 'chrome://newtab' }] }), /no web pages/);
  const many = Array.from({ length: MAX_SESSION_TABS + 20 }, (_, i) => ({ url: `https://s${i}.com/` }));
  assert.equal(addSession([], { name: 'big', tabs: many }).session.tabs.length, MAX_SESSION_TABS);
  assert.deepEqual(sanitizeSessions([{ name: 'x', tabs: [] }, 'junk', null]), []);
});

// ---- 8. close the oldest tab instead -------------------------------------------------------
test('pickOldestTab: least recently used plain web tab', () => {
  const s = sanitizeSettings({});
  const tabs = [
    { id: 1, windowId: 1, url: 'https://a.com', lastAccessed: 50 },
    { id: 2, windowId: 1, url: 'https://b.com', lastAccessed: 10, pinned: true },
    { id: 3, windowId: 1, url: 'https://c.com', lastAccessed: 20, audible: true },
    { id: 4, windowId: 2, url: 'https://d.com', lastAccessed: 30 },
    { id: 5, windowId: 1, url: 'https://e.com', lastAccessed: 5, active: true },
    { id: 6, windowId: 1, url: 'chrome://settings', lastAccessed: 1 },
  ];
  assert.equal(pickOldestTab(tabs, { settings: s }).id, 4);
  assert.equal(pickOldestTab(tabs, { settings: s, windowId: 1 }).id, 1);
  assert.equal(pickOldestTab(tabs, { settings: s, exclude: new Set([4, 1]) }), null);
  assert.ok(SAVED_REASONS.includes('oldest'));
});

// ---- 9. duplicates + 10. groups ----------------------------------------------------------
test('findDuplicates: keeps the active / pinned / newest copy', () => {
  const tabs = [
    { id: 1, url: 'https://a.com/x#top', lastAccessed: 1 },
    { id: 2, url: 'https://a.com/x', lastAccessed: 5 },
    { id: 3, url: 'https://a.com/x', active: true },
    { id: 4, url: 'https://b.com/', pinned: true },
    { id: 5, url: 'https://b.com/', lastAccessed: 9 },
    { id: 6, url: 'https://b.com/', incognito: true },
    { id: 7, url: 'chrome://newtab' },
    { id: 8, url: 'chrome://newtab' },
  ];
  assert.deepEqual(findDuplicates(tabs).map((t) => t.id).sort(), [1, 2, 5]);
  assert.deepEqual(findDuplicates([]), []);
});

test('planGroups: per window and site, min 2, skips pinned and grouped tabs', () => {
  const tabs = [
    { id: 1, windowId: 1, url: 'https://www.youtube.com/a', groupId: -1 },
    { id: 2, windowId: 1, url: 'https://m.youtube.com/b', groupId: -1 },
    { id: 3, windowId: 2, url: 'https://youtube.com/c', groupId: -1 },
    { id: 4, windowId: 1, url: 'https://a.com', pinned: true },
    { id: 5, windowId: 1, url: 'https://a.com/2', groupId: 7 },
    { id: 6, windowId: 1, url: 'https://a.com/3', groupId: -1 },
  ];
  assert.deepEqual(planGroups(tabs, siteOf), [{ windowId: 1, site: 'youtube.com', tabIds: [1, 2] }]);
  assert.equal(planGroups(tabs, siteOf, 1).length, 3);
});

// ---- 13. quiet hours -----------------------------------------------------------------------
test('quiet hours: across midnight, every day, off by default', () => {
  const q = { enabled: true, start: '22:00', end: '07:00' };
  assert.ok(isQuietTime(q, new Date(at(23))));
  assert.ok(isQuietTime(q, new Date(at(6, 59))));
  assert.ok(!isQuietTime(q, new Date(at(7))));
  assert.ok(!isQuietTime(q, new Date(at(12))));
  assert.ok(!isQuietTime({ ...q, enabled: false }, new Date(at(23))));
  assert.ok(isQuietTime({ enabled: true, start: '13:00', end: '14:00' }, new Date(at(13, 30))));
  assert.ok(!isQuietTime(sanitizeSettings({}).quietHours, new Date(at(23))));
  assert.equal(sanitizeSettings({ quietHours: { enabled: true, start: '9:5x', end: '7:00' } }).quietHours.start, '22:00');
  assert.equal(sanitizeSettings({ quietHours: { enabled: true, start: '9:30', end: '7:00' } }).quietHours.start, '09:30');
});

// ---- 16. CSV export --------------------------------------------------------------------------
test('CSV: header, quoting, formula injection, BOM and CRLF', () => {
  assert.equal(csvCell('plain'), 'plain');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell('+1'), "'+1");
  assert.equal(csvCell('-1'), "'-1");
  assert.equal(csvCell('@x'), "'@x");
  assert.equal(csvCell(null), '');
  const csv = logToCsv([{ t: at(9, 5), action: 'closed', type: 'limit', url: 'https://a.com/?q=1,2', site: 'a.com', sourceSite: 'You', reason: 'limit 5' }], (a) => a.toUpperCase());
  assert.ok(csv.startsWith('﻿Time,Action,Type,Address,Site,Opened by,Reason\r\n'));
  assert.ok(csv.includes('2026-12-08 09:05:00,CLOSED,limit,"https://a.com/?q=1,2",a.com,You,limit 5\r\n'));
  assert.equal(logToCsv([]).split('\r\n').length, 2);
});
