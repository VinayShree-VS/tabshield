import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BurstTracker, assessRedirects, evaluateTarget } from '../../rules/protection-engine.js';
import { MODE_POLICY, sanitizeSettings } from '../../rules/defaults.js';
import { buildDnrRules, matchRule, sanitizeRule } from '../../rules/whitelist-manager.js';

const S = (over = {}) => sanitizeSettings(over);
const base = (over = {}) => ({
  settings: S(),
  isWindow: false,
  windowType: 'normal',
  sourceUrl: 'https://movies.example/watch',
  destUrl: 'https://ads.net/landing',
  sourceRule: null,
  destRule: null,
  sourceRestricted: false,
  userIntent: false,
  sourceOpenCount: 0,
  final: false,
  ...over,
});

test('balanced: cross-site popup window is closed', () => {
  const r = evaluateTarget(base({ isWindow: true, windowType: 'popup' }));
  assert.equal(r.action, 'close');
  assert.equal(r.code, 'suspicious-popup');
});

test('balanced: same-site popup and normal cross-site window are allowed', () => {
  assert.equal(evaluateTarget(base({ isWindow: true, windowType: 'popup', destUrl: 'https://chat.movies.example/' })).action, 'allow');
  assert.equal(evaluateTarget(base({ isWindow: true, windowType: 'normal' })).action, 'allow');
});

test('balanced: ordinary cross-site tab is allowed', () => {
  assert.equal(evaluateTarget(base()).action, 'allow');
});

test('strict: website window closed, sign-in window allowed', () => {
  const strict = S({ mode: 'strict' });
  assert.equal(evaluateTarget(base({ settings: strict, isWindow: true })).code, 'strict-window');
  const r = evaluateTarget(base({ settings: strict, isWindow: true, windowType: 'popup', destUrl: 'https://accounts.google.com/o/oauth2' }));
  assert.equal(r.action, 'allow');
  assert.equal(r.code, 'auth-payment');
  const off = S({ mode: 'strict', allowAuthPaymentWindows: false });
  assert.equal(evaluateTarget(base({ settings: off, isWindow: true, destUrl: 'https://accounts.google.com/' })).action, 'close');
});

test('strict: cross-site tab closed, same-site tab allowed', () => {
  const strict = S({ mode: 'strict' });
  assert.equal(evaluateTarget(base({ settings: strict })).code, 'strict-cross-site-tab');
  assert.equal(evaluateTarget(base({ settings: strict, destUrl: 'https://www.movies.example/next' })).action, 'allow');
});

test('blank destination waits, then final decision', () => {
  const strict = S({ mode: 'strict' });
  assert.equal(evaluateTarget(base({ settings: strict, isWindow: true, destUrl: 'about:blank' })).action, 'wait');
  assert.equal(evaluateTarget(base({ settings: strict, isWindow: true, destUrl: 'about:blank', final: true })).action, 'close');
  assert.equal(evaluateTarget(base({ isWindow: true, windowType: 'popup', destUrl: 'about:blank', final: true })).action, 'allow');
});

test('relaxed allows windows but still honours the block list', () => {
  const relaxed = S({ mode: 'relaxed' });
  assert.equal(evaluateTarget(base({ settings: relaxed, isWindow: true, windowType: 'popup' })).action, 'allow');
  const blocked = sanitizeRule({ domain: 'ads.net', kind: 'blocked' });
  assert.equal(evaluateTarget(base({ settings: relaxed, destRule: blocked })).code, 'blocked-destination');
});

test('trusted source may open windows; user intent beats strict', () => {
  const strict = S({ mode: 'strict' });
  const trusted = sanitizeRule({ domain: 'movies.example', kind: 'trusted' });
  assert.equal(evaluateTarget(base({ settings: strict, isWindow: true, sourceRule: trusted })).action, 'allow');
  const tabsOnly = sanitizeRule({ domain: 'movies.example', kind: 'trusted', allowWindows: false });
  assert.equal(evaluateTarget(base({ settings: strict, isWindow: true, sourceRule: tabsOnly })).action, 'close');
  assert.equal(evaluateTarget(base({ settings: strict, userIntent: true })).action, 'allow');
});

test('per-site allowance', () => {
  const limited = sanitizeRule({ domain: 'movies.example', kind: 'limited', maxTabs: 3 });
  assert.equal(evaluateTarget(base({ sourceRule: limited, sourceOpenCount: 2 })).action, 'allow');
  assert.equal(evaluateTarget(base({ sourceRule: limited, sourceOpenCount: 3 })).code, 'site-cap');
});

test('restricted source: cross-site closed, same-site allowed', () => {
  assert.equal(evaluateTarget(base({ sourceRestricted: true })).code, 'restricted-source');
  assert.equal(evaluateTarget(base({ sourceRestricted: true, destUrl: 'https://movies.example/2' })).action, 'allow');
});

test('disabled allows everything', () => {
  assert.equal(evaluateTarget(base({ settings: S({ enabled: false, mode: 'strict' }), isWindow: true })).action, 'allow');
});

test('burst tracker: balanced keeps the first tab, closes the rest', () => {
  const b = new BurstTracker();
  const p = MODE_POLICY.balanced;
  assert.equal(b.record('x.com', 1, 0, p).burst, false);
  assert.equal(b.record('x.com', 2, 100, p).burst, false);
  const r = b.record('x.com', 3, 200, p);
  assert.equal(r.burst, true);
  assert.deepEqual(r.tabIds, [2, 3]);
  // outside the window: no burst
  const b2 = new BurstTracker();
  b2.record('x.com', 1, 0, p);
  b2.record('x.com', 2, 3000, p);
  assert.equal(b2.record('x.com', 3, 6000, p).burst, false);
  assert.equal(new BurstTracker().record('x.com', 1, 0, MODE_POLICY.relaxed).burst, false);
});

test('redirect chain assessment', () => {
  const chain = [
    { site: 'a.com', redirect: false },
    { site: 'b.com', redirect: true },
    { site: 'c.com', redirect: true },
  ];
  assert.equal(assessRedirects(chain, 'balanced'), true);
  assert.equal(assessRedirects(chain.slice(0, 2), 'balanced'), false);
  assert.equal(assessRedirects(chain.slice(0, 2), 'strict'), true);
  assert.equal(assessRedirects(chain, 'relaxed'), false);
  assert.equal(assessRedirects([{ site: 'a.com' }, { site: 'a.com', redirect: true }], 'strict'), false);
});

test('rule matching: most specific wins, expired ignored', () => {
  const now = 1000;
  const rules = [
    sanitizeRule({ domain: 'example.com', kind: 'trusted' }, now),
    sanitizeRule({ domain: 'ads.example.com', kind: 'blocked' }, now),
    { ...sanitizeRule({ domain: 'old.com', kind: 'trusted' }, now), expiresAt: 500 },
  ];
  assert.equal(matchRule(rules, 'www.example.com', now).kind, 'trusted');
  assert.equal(matchRule(rules, 'x.ads.example.com', now).kind, 'blocked');
  assert.equal(matchRule(rules, 'notexample.com', now), null);
  assert.equal(matchRule(rules, 'old.com', now), null);
});

test('DNR rules for the block list', () => {
  const rules = [
    sanitizeRule({ domain: 'ads.net', kind: 'blocked' }),
    sanitizeRule({ domain: 'only.this.org', kind: 'blocked', includeSubdomains: false }),
    sanitizeRule({ domain: 'good.com', kind: 'trusted' }),
  ];
  const dnr = buildDnrRules(rules, true);
  assert.equal(dnr.length, 2);
  assert.deepEqual(dnr[0].condition.requestDomains, ['ads.net']);
  assert.ok(new RegExp(dnr[1].condition.regexFilter).test('https://only.this.org/x'));
  assert.ok(!new RegExp(dnr[1].condition.regexFilter).test('https://a.only.this.org/x'));
  assert.equal(buildDnrRules(rules, false).length, 0);
});
