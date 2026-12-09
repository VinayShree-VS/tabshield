import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isScheduleActive, effectiveLimit, sanitizeSchedule, parseHM } from '../../rules/schedule.js';
import { buildBackup, parseBackup, mergeRules } from '../../rules/backup.js';
import { isTabUnder } from '../../rules/protection-engine.js';
import { sanitizeRule } from '../../rules/whitelist-manager.js';
import { sanitizeSettings, patchSettings } from '../../rules/defaults.js';

// Local-time dates: 2026-12-07 is a Monday.
const at = (day, hh, mm = 0) => new Date(2026, 11, 6 + day, hh, mm); // day 0 = Sunday 6 Dec

test('parseHM', () => {
  assert.equal(parseHM('09:30'), 570);
  assert.equal(parseHM('9:05'), 545);
  assert.equal(parseHM('24:00'), null);
  assert.equal(parseHM('x'), null);
});

test('schedule: daytime window on weekdays', () => {
  const s = sanitizeSchedule({ enabled: true, days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00', tabLimit: 3 });
  assert.equal(isScheduleActive(s, at(1, 9, 0)), true);
  assert.equal(isScheduleActive(s, at(1, 17, 59)), true);
  assert.equal(isScheduleActive(s, at(1, 18, 0)), false);
  assert.equal(isScheduleActive(s, at(1, 8, 59)), false);
  assert.equal(isScheduleActive(s, at(0, 12, 0)), false); // Sunday
  assert.equal(effectiveLimit(sanitizeSettings({ tabLimit: 10, schedule: s }), at(1, 10)), 3);
  assert.equal(effectiveLimit(sanitizeSettings({ tabLimit: 10, schedule: s }), at(1, 20)), 10);
});

test('schedule: overnight window and whole day', () => {
  const night = sanitizeSchedule({ enabled: true, days: [5], start: '22:00', end: '06:00' }); // Friday night
  assert.equal(isScheduleActive(night, at(5, 23)), true);
  assert.equal(isScheduleActive(night, at(6, 5, 59)), true); // Saturday early morning
  assert.equal(isScheduleActive(night, at(6, 6)), false);
  assert.equal(isScheduleActive(night, at(5, 5)), false); // Friday early morning belongs to Thursday
  const allDay = sanitizeSchedule({ enabled: true, days: [0, 6], start: '00:00', end: '00:00' });
  assert.equal(isScheduleActive(allDay, at(6, 15)), true);
  assert.equal(isScheduleActive(allDay, at(3, 15)), false);
  assert.equal(isScheduleActive({ ...allDay, enabled: false }, at(6, 15)), false);
});

test('patchSettings merges nested schedule', () => {
  const s = sanitizeSettings({});
  const next = patchSettings(s, { schedule: { enabled: true } });
  assert.equal(next.schedule.enabled, true);
  assert.equal(next.schedule.start, '09:00');
});

test('backup round trip, validation and merge', () => {
  const rules = [sanitizeRule({ domain: 'youtube.com', kind: 'trusted' }), sanitizeRule({ domain: 'ads.net', kind: 'blocked' })];
  const backup = buildBackup(sanitizeSettings({ tabLimit: 7, mode: 'strict' }), rules, '1.1.0');
  const parsed = parseBackup(JSON.parse(JSON.stringify(backup)));
  assert.equal(parsed.settings.tabLimit, 7);
  assert.equal(parsed.settings.mode, 'strict');
  assert.equal(parsed.rules.length, 2);
  assert.throws(() => parseBackup({ hello: 1 }), /not a TabShield backup/);
  assert.throws(() => parseBackup({ ...backup, version: 99 }), /newer version/);
  const expired = parseBackup({ ...backup, rules: [{ domain: 'x.com', kind: 'trusted', expiresAt: 1 }, { domain: '%%%' }] });
  assert.equal(expired.rules.length, 0);
  assert.equal(expired.skipped, 2);
  const merged = mergeRules([sanitizeRule({ domain: 'youtube.com', kind: 'blocked' })], parsed.rules);
  assert.equal(merged.length, 2);
  assert.equal(merged.find((r) => r.domain === 'youtube.com').kind, 'trusted');
});

test('per-site mode on rules', () => {
  assert.equal(sanitizeRule({ domain: 'movies.example', kind: 'limited', mode: 'strict' }).mode, 'strict');
  assert.equal(sanitizeRule({ domain: 'movies.example', kind: 'limited', mode: 'strict' }).maxTabs, null);
  assert.equal(sanitizeRule({ domain: 'movies.example', kind: 'limited' }).maxTabs, 3);
  assert.equal(sanitizeRule({ domain: 'x.com', kind: 'blocked', mode: 'strict' }).mode, null);
  assert.equal(sanitizeRule({ domain: 'x.com', kind: 'trusted', mode: 'bogus' }).mode, null);
});

test('tab-under detection', () => {
  const opener = { t: 1000, site: 'movies.example', url: 'https://movies.example/watch' };
  const ad = { url: 'https://ads.net/x', transitionType: 'link', transitionQualifiers: ['client_redirect'] };
  assert.equal(isTabUnder({ opener, commit: ad, now: 1500, mode: 'balanced' }), true);
  assert.equal(isTabUnder({ opener, commit: ad, now: 5000, mode: 'balanced' }), false); // too late
  assert.equal(isTabUnder({ opener, commit: ad, now: 1500, mode: 'relaxed' }), false);
  assert.equal(isTabUnder({ opener, commit: { ...ad, transitionType: 'typed' }, now: 1500, mode: 'balanced' }), false);
  assert.equal(isTabUnder({ opener, commit: { ...ad, transitionQualifiers: ['forward_back'] }, now: 1500, mode: 'strict' }), false);
  assert.equal(isTabUnder({ opener, commit: { ...ad, url: 'https://www.movies.example/next' }, now: 1500, mode: 'strict' }), false);
  assert.equal(isTabUnder({ opener, commit: { ...ad, url: 'https://checkout.stripe.com/pay' }, now: 1500, mode: 'strict' }), false);
});
