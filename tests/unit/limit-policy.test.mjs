import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planAdmission, FRESH_TAB_MS } from '../../rules/limit-policy.js';
import { sanitizeSettings } from '../../rules/defaults.js';

const NOW = 1_000_000;
const settings = (over = {}) => sanitizeSettings({ tabLimit: 5, ...over });

function world(existing, newTabs) {
  const tabs = [];
  const metas = {};
  let id = 1;
  for (let i = 0; i < existing; i++, id++) {
    tabs.push({ id, windowType: 'normal', pinned: false, active: i === 0, url: 'https://a.com/' });
    metas[id] = { admitted: true, origin: 'existing', createdAt: 0 };
  }
  for (const n of newTabs) {
    tabs.push({ id, windowType: n.windowType || 'normal', pinned: !!n.pinned, active: !!n.active, url: n.url || 'https://ads.net/' });
    metas[id] = { admitted: false, origin: n.origin || 'website', createdAt: n.createdAt ?? NOW, userIntent: !!n.userIntent, bypassLimit: !!n.bypassLimit };
    id++;
  }
  return { tabs, metas };
}

test('5-tab limit: 5 existing + 10 website tabs -> all 10 closed', () => {
  const { tabs, metas } = world(5, Array.from({ length: 10 }, () => ({})));
  const plan = planAdmission({ tabs, metas, settings: settings(), now: NOW });
  assert.equal(plan.close.length, 10);
  assert.deepEqual(plan.close, [6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  assert.equal(plan.admit.length, 0);
});

test('3 existing + 10 simultaneous tabs -> first 2 admitted, last 8 closed (order preserved)', () => {
  const { tabs, metas } = world(3, Array.from({ length: 10 }, () => ({})));
  const plan = planAdmission({ tabs: tabs.reverse(), metas, settings: settings(), now: NOW });
  assert.deepEqual(plan.admit, [4, 5]);
  assert.deepEqual(plan.close, [6, 7, 8, 9, 10, 11, 12, 13]);
});

test('existing tabs above a lowered limit are never closed', () => {
  const { tabs, metas } = world(8, []);
  const plan = planAdmission({ tabs, metas, settings: settings({ tabLimit: 3 }), now: NOW });
  assert.equal(plan.close.length, 0);
  assert.equal(plan.total, 8);
});

test('tab the user opened is kept over the limit by default, closed when enforcement is on', () => {
  const { tabs, metas } = world(5, [{ origin: 'user', active: true }]);
  let plan = planAdmission({ tabs, metas, settings: settings(), now: NOW });
  assert.deepEqual(plan.admitOver, [{ id: 6, reason: 'opened by you' }]);
  plan = planAdmission({ tabs, metas, settings: settings({ enforceOnUserTabs: true }), now: NOW });
  assert.deepEqual(plan.close, [6]);
});

test('fresh website tab that grabbed focus is not protected as "active"', () => {
  const { tabs, metas } = world(5, [{ active: true, createdAt: NOW - 100 }]);
  const plan = planAdmission({ tabs, metas, settings: settings(), now: NOW });
  assert.deepEqual(plan.close, [6]);
});

test('older active tab is protected', () => {
  const { tabs, metas } = world(5, [{ active: true, createdAt: NOW - FRESH_TAB_MS - 1 }]);
  const plan = planAdmission({ tabs, metas, settings: settings(), now: NOW });
  assert.deepEqual(plan.admitOver, [{ id: 6, reason: 'active tab' }]);
});

test('pinned tabs are never closed; can be excluded from the count', () => {
  const { tabs, metas } = world(5, [{ pinned: true }]);
  let plan = planAdmission({ tabs, metas, settings: settings(), now: NOW });
  assert.deepEqual(plan.admitOver, [{ id: 6, reason: 'pinned' }]);
  tabs[0].pinned = true; // an existing pinned tab
  plan = planAdmission({ tabs, metas, settings: settings({ countPinnedTabs: false }), now: NOW });
  assert.equal(plan.total, 4);
});

test('pending (unclassified) tab blocks later decisions to keep order', () => {
  const { tabs, metas } = world(4, [{ origin: 'pending' }, {}, {}]);
  const plan = planAdmission({ tabs, metas, settings: settings(), now: NOW });
  assert.equal(plan.waiting, true);
  assert.equal(plan.admit.length + plan.close.length, 0);
});

test('extension pages and popups (when not counted) are excluded', () => {
  const { tabs, metas } = world(5, [{ url: 'chrome-extension://abc/dashboard.html', origin: 'user' }, { windowType: 'popup' }]);
  const plan = planAdmission({ tabs, metas, settings: settings({ countPopupWindows: false }), now: NOW });
  assert.equal(plan.total, 5);
  assert.equal(plan.close.length, 0);
});

test('unlimited and disabled admit everything', () => {
  const { tabs, metas } = world(5, [{}, {}]);
  assert.equal(planAdmission({ tabs, metas, settings: settings({ tabLimit: 0 }), now: NOW }).close.length, 0);
  assert.equal(planAdmission({ tabs, metas, settings: settings({ enabled: false }), now: NOW }).close.length, 0);
});

test('trusted bypassLimit and restored tabs are kept', () => {
  const { tabs, metas } = world(5, [{ bypassLimit: true }, { origin: 'restored' }]);
  const plan = planAdmission({ tabs, metas, settings: settings(), now: NOW });
  assert.deepEqual(plan.admitOver.map((x) => x.reason), ['trusted site', 'restored session']);
});

test('tabs being closed do not count', () => {
  const { tabs, metas } = world(5, [{}]);
  const plan = planAdmission({ tabs, metas, settings: settings(), closing: new Set([1]), now: NOW });
  assert.deepEqual(plan.admit, [6]);
});
