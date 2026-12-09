// End-to-end tests: loads the real extension into Chromium (Playwright) and
// drives real tabs/windows. Sites are simulated with *.localhost hosts, which
// Chrome resolves to this machine: a.localhost, b.localhost… are different sites.
//
// Needs Playwright (playwright-core) and its Chromium. Point PW_MODULE at it if it
// isn't resolvable from here, e.g.
//   PW_MODULE="C:/path/to/node_modules/playwright-core/index.js" npm run test:e2e

import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

async function loadPlaywright() {
  if (process.env.PW_MODULE) return (await import(pathToFileURL(process.env.PW_MODULE).href)).default;
  const require = createRequire(import.meta.url);
  for (const name of ['playwright-core', 'playwright']) {
    try {
      return require(name);
    } catch {
      /* try next */
    }
  }
  throw new Error('Playwright not found. Set PW_MODULE to playwright-core/index.js');
}

// ---- tiny test web server ------------------------------------------------------
function startServer() {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (u.pathname === '/hop') {
      const to = u.searchParams.get('to') || '/page';
      res.end(`<!doctype html><title>hop</title><script>location.replace(${JSON.stringify(to)})</script>`);
      return;
    }
    res.end(`<!doctype html><title>${req.headers.host}${u.pathname}</title><h1>${req.headers.host}</h1>
      <a id="ext" target="_blank" href="${u.searchParams.get('link') || '#'}">link</a>`);
  });
  return new Promise((resolve) => server.listen(0, () => resolve(server)));
}

// ---- helpers ---------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
const results = [];

function check(name, cond, detail = '') {
  if (cond) passed++;
  else failed++;
  results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  console.log(results[results.length - 1]);
}

async function main() {
  const pw = await loadPlaywright();
  const server = await startServer();
  const port = server.address().port;
  const site = (h, p = '/page') => `http://${h}.localhost:${port}${p}`;
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stg-e2e-'));

  const context = await pw.chromium.launchPersistentContext(userDir, {
    headless: true,
    channel: 'chromium',
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--disable-popup-blocking'],
  });

  try {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });

    const guardCall = (type, payload) =>
      sw.evaluate(([t, p]) => self.__tabShield.handleMessage({ type: t, payload: p }), [type, payload]);
    const webTabs = () =>
      sw.evaluate(async () => {
        const tabs = await chrome.tabs.query({});
        return tabs
          .filter((t) => !(t.url || t.pendingUrl || '').startsWith('chrome-extension://'))
          .map((t) => ({ id: t.id, url: t.url || t.pendingUrl, windowId: t.windowId, pinned: t.pinned }));
      });
    const windowsInfo = () => sw.evaluate(async () => (await chrome.windows.getAll()).map((w) => ({ id: w.id, type: w.type })));
    // Wait until the tab count stops changing.
    async function settle(ms = 1500) {
      let last = -1;
      let stableSince = Date.now();
      const start = Date.now();
      while (Date.now() - start < 15000) {
        const n = (await webTabs()).length + (await windowsInfo()).length * 1000;
        if (n !== last) {
          last = n;
          stableSince = Date.now();
        } else if (Date.now() - stableSince >= ms) return;
        await sleep(150);
      }
    }

    await sw.evaluate(() => self.__tabShield.ready());

    // Fresh state for each scenario: one source page on a.localhost.
    async function reset(settings) {
      await sw.evaluate(async () => {
        const g = self.__tabShield;
        g.graceUntil = 0;
        await g.pause(0);
        g.openers.clear();
        g.restrictions = {};
        g.saved = [];
        g.siteOpens = {};
        g.profileRestore = null;
        g.focusTimerUntil = 0;
        g.timeBlocked = [];
        g.timeCur = null;
        g.usage = { days: {} };
        g.sessions = [];
        if (Object.keys(g.policy).length) g.setPolicy({});
        await chrome.alarms.clear('stg-focus-timer');
        if (g.lock) await g.removePin();
        await chrome.storage.local.set({ restrictions: {}, saved: [], profileRestore: null, focusTimerUntil: 0, usage: { days: {} }, sessions: [], timeWarned: {} });
        for (const r of g.rules) await g.removeRule(r.id);
        const keep = (await chrome.windows.getAll({ populate: true }))[0];
        for (const w of await chrome.windows.getAll()) if (w.id !== keep.id) await chrome.windows.remove(w.id).catch(() => {});
        const tabs = await chrome.tabs.query({ windowId: keep.id });
        for (const t of tabs.slice(1)) await chrome.tabs.remove(t.id).catch(() => {});
      });
      await settle(600);
      await guardCall('setSettings', {
        enabled: true,
        tabLimit: 0,
        mode: 'balanced',
        enforceOnUserTabs: false,
        protectActiveTab: true,
        windowProtection: true,
        tabProtection: true,
        redirectProtection: true,
        autoRestrict: true,
        tabUnderProtection: true,
        duplicateTabs: true,
        schedule: { enabled: false },
        windowTabLimit: 0,
        warnBeforeLimit: true,
        savedTabs: { enabled: true, autoOpen: 'off' },
        focus: { enabled: false },
        sleepTabs: { enabled: false },
        syncSettings: false,
        language: 'en',
        includeIncognito: true,
        limitAction: 'block',
        autoGroup: false,
        trackTime: false,
        siteTime: { enabled: false, limits: [] },
        blockCategories: [],
        allowList: { enabled: false, sites: [] },
        quietHours: { enabled: false },
        ...settings,
      });
      const pages = context.pages();
      const page = pages[0] || (await context.newPage());
      await page.goto(site('a', '/page?src=1'));
      await sw.evaluate(() => {
        // The source tab was opened by the test harness; count it as an existing tab.
        const g = self.__tabShield;
        for (const m of Object.values(g.metas)) m.admitted = true;
        g.burst.state = {};
      });
      await settle(600);
      return page;
    }

    const openFromPage = (page, urls, features) =>
      page.evaluate(([list, f]) => list.forEach((u) => window.open(u, '_blank', f || '')), [urls, features]);

    // 1. Global tab limit, same-site flood (Relaxed: limit only)
    {
      const page = await reset({ tabLimit: 5, mode: 'relaxed' });
      await openFromPage(page, Array.from({ length: 10 }, (_, i) => site('a', `/page?n=${i}`)));
      await settle();
      const tabs = await webTabs();
      check('Limit 5: 1 tab + 10 opened at once -> exactly 5 remain', tabs.length === 5, `${tabs.length} tabs`);
      const urls = tabs.map((t) => t.url);
      check('Limit keeps the OLDEST new tabs (n=0..3), closes the newest', [0, 1, 2, 3].every((i) => urls.some((u) => u.endsWith(`n=${i}`))), urls.join(' '));
      const st = await guardCall('getState');
      check('Statistics count the closed tabs', st.stats.today.blockedTabs >= 6, `blockedTabs=${st.stats.today.blockedTabs}`);
    }

    // 2. Limit across multiple windows
    {
      const page = await reset({ tabLimit: 5, mode: 'relaxed' });
      await sw.evaluate(async (u) => {
        await chrome.windows.create({ url: [u + '?w2a', u + '?w2b'] });
      }, site('b'));
      await settle();
      await sw.evaluate(() => {
        for (const m of Object.values(self.__tabShield.metas)) m.admitted = true;
      });
      await openFromPage(page, Array.from({ length: 6 }, (_, i) => site('a', `/page?m=${i}`)));
      await settle();
      const tabs = await webTabs();
      const wins = new Set(tabs.map((t) => t.windowId));
      check('Limit counts tabs across windows (3 existing in 2 windows + 6 new -> 5)', tabs.length === 5 && wins.size === 2, `${tabs.length} tabs in ${wins.size} windows`);
    }

    // 3. Balanced: cross-site flood -> burst detection keeps the first tab and restricts the site
    {
      const page = await reset({ mode: 'balanced' });
      await openFromPage(page, Array.from({ length: 8 }, (_, i) => site('b', `/page?ad=${i}`)));
      await settle();
      const tabs = await webTabs();
      check('Balanced: 8 cross-site tabs at once -> only the first survives', tabs.length === 2, `${tabs.length} tabs: ${tabs.map((t) => t.url).join(' ')}`);
      const st = await guardCall('getState');
      check('Flooding site gets temporarily restricted', !!st.restrictions['a.localhost'], JSON.stringify(Object.keys(st.restrictions)));
    }

    // 4. Balanced: same-site tabs are not treated as a flood
    {
      const page = await reset({ mode: 'balanced' });
      await openFromPage(page, [site('a', '/page?s=1'), site('a', '/page?s=2'), site('a', '/page?s=3')]);
      await settle();
      check('Balanced: 3 same-site tabs are allowed', (await webTabs()).length === 4);
    }

    // 5. Balanced: cross-site pop-up window closed, same-site pop-up allowed, normal link tab allowed
    {
      const page = await reset({ mode: 'balanced' });
      await openFromPage(page, [site('b', '/page?popup=1')], 'width=400,height=300');
      await settle();
      let wins = await windowsInfo();
      check('Balanced: cross-site pop-up window is closed', wins.length === 1 && (await webTabs()).length === 1, `${wins.length} windows`);
      await openFromPage(page, [site('a', '/page?own-popup=1')], 'width=400,height=300');
      await settle();
      wins = await windowsInfo();
      check('Balanced: same-site pop-up window is allowed', wins.length === 2, `${wins.length} windows`);
      await sw.evaluate(() => { self.__tabShield.burst.state = {}; });
      await openFromPage(page, [site('c', '/page?link=1')]);
      await settle();
      check('Balanced: a single cross-site tab is allowed', (await webTabs()).some((t) => t.url.includes('link=1')));
    }

    // 6. Strict: website windows and cross-site tabs closed; same-site tab allowed; trusted site allowed
    {
      const page = await reset({ mode: 'strict' });
      await openFromPage(page, [site('a', '/page?win=1')], 'width=500,height=400');
      await settle();
      check('Strict: even a same-site window is closed', (await windowsInfo()).length === 1);
      await openFromPage(page, [site('b', '/page?x=1')]);
      await settle();
      check('Strict: cross-site tab is closed', (await webTabs()).length === 1);
      await sw.evaluate(() => { self.__tabShield.burst.state = {}; });
      await openFromPage(page, [site('a', '/page?same=1')]);
      await settle();
      check('Strict: same-site tab is allowed', (await webTabs()).length === 2);
      await guardCall('addRule', { domain: 'a.localhost', kind: 'trusted' });
      await openFromPage(page, [site('b', '/page?trusted=1')], 'width=500,height=400');
      await settle();
      check('Strict: trusted site may open a cross-site window', (await windowsInfo()).length === 2);
    }

    // 7. Block list (declarativeNetRequest + closing), works even in Relaxed
    {
      const page = await reset({ mode: 'relaxed' });
      await guardCall('blockSite', { site: 'evil.localhost' });
      const dnr = await sw.evaluate(() => chrome.declarativeNetRequest.getDynamicRules());
      check('Block list creates a declarativeNetRequest rule', dnr.length === 1 && dnr[0].condition.requestDomains[0] === 'evil.localhost');
      await openFromPage(page, [site('evil', '/page?x=1')]);
      await settle();
      check('Relaxed: tab to a blocked site is closed', (await webTabs()).length === 1);
    }

    // 8. Redirect chain
    {
      const page = await reset({ mode: 'balanced' });
      const chain = site('b', `/hop?to=${encodeURIComponent(site('c', `/hop?to=${encodeURIComponent(site('d', '/page?landing=1'))}`))}`);
      await openFromPage(page, [chain]);
      await settle(2500);
      check('Balanced: new tab that bounces b -> c -> d is closed', (await webTabs()).length === 1, (await webTabs()).map((t) => t.url).join(' '));
      await sw.evaluate(() => { self.__tabShield.burst.state = {}; });
      await openFromPage(page, [site('b', `/hop?to=${encodeURIComponent(site('b', '/page?same-site-redirect=1'))}`)]);
      await settle(2000);
      check('Balanced: same-site redirect is allowed', (await webTabs()).length === 2);
    }

    // 9. Tabs opened by the user / extension (no website opener) are kept over the limit
    {
      await reset({ tabLimit: 1, mode: 'relaxed' });
      await sw.evaluate(() => chrome.tabs.create({ url: 'about:blank' }));
      await settle();
      check('User-opened tab is kept over the limit (default)', (await webTabs()).length === 2);
      await guardCall('setSettings', { enforceOnUserTabs: true });
      await sw.evaluate(() => chrome.tabs.create({ url: 'about:blank', active: false }));
      await settle();
      check('With "limit my own tabs" on, an extra user tab is closed', (await webTabs()).length === 2);
      const fast = await sw.evaluate(async () => {
        const [you] = await chrome.tabs.query({ url: '*://a.localhost/*' });
        await chrome.tabs.update(you.id, { active: true });
        await new Promise((r) => setTimeout(r, 150));
        const nt = await chrome.tabs.create({ url: 'chrome://newtab/', active: true });
        const t0 = performance.now();
        for (;;) {
          try { await chrome.tabs.get(nt.id); } catch { break; }
          if (performance.now() - t0 > 3000) break;
          await new Promise((r) => setTimeout(r, 2));
        }
        const ms = Math.round(performance.now() - t0);
        await new Promise((r) => setTimeout(r, 100));
        const [active] = await chrome.tabs.query({ active: true, windowId: you.windowId });
        return { ms, back: active.id === you.id };
      });
      check('Your own excess tab closes fast (< 150 ms) and you return to your tab', fast.ms < 150 && fast.back, JSON.stringify(fast));
    }

    // 10. Pinned tabs are never closed; disabling protection stops everything
    {
      const page = await reset({ tabLimit: 2, mode: 'relaxed' });
      await sw.evaluate(async () => {
        const [t] = await chrome.tabs.query({});
        await chrome.tabs.update(t.id, { pinned: true });
      });
      await openFromPage(page, [site('a', '/page?p=1'), site('a', '/page?p=2'), site('a', '/page?p=3')]);
      await settle();
      const tabs = await webTabs();
      check('Pinned source tab survives; limit 2 applied to new tabs', tabs.length === 2 && tabs.some((t) => t.pinned));
      await guardCall('setSettings', { enabled: false });
      await openFromPage(page, [site('b', '/page?off=1'), site('b', '/page?off=2')], 'width=300,height=300');
      await settle();
      check('Protection off: nothing is closed', (await webTabs()).length === 4);
      await sw.evaluate(async () => {
        const [t] = await chrome.tabs.query({ pinned: true });
        if (t) await chrome.tabs.update(t.id, { pinned: false });
      });
    }

    // 13. Tab-under: page opens a new tab and redirects itself to an ad -> taken back
    {
      const page = await reset({ mode: 'balanced' });
      const ad = site('ads', '/page?tabunder=1');
      await page.evaluate(([content, adUrl]) => {
        window.open(content);
        location.href = adUrl;
      }, [site('a', '/page?video=1'), ad]);
      await settle(2000);
      const tabs = await webTabs();
      check('Tab-under: your tab is taken back to the original site', tabs.some((t) => t.url.includes('src=1')) && !tabs.some((t) => t.url.includes('tabunder')), tabs.map((t) => t.url).join(' '));
      const st = await guardCall('getState');
      check('Tab-under is counted in statistics', st.stats.today.tabUnders >= 1);
      // Relaxed mode leaves it alone
      const p2 = await reset({ mode: 'relaxed' });
      await p2.evaluate(([content, adUrl]) => { window.open(content); location.href = adUrl; }, [site('a', '/page?video=2'), ad]);
      await settle(2000);
      check('Relaxed: no tab-under correction', (await webTabs()).some((t) => t.url.includes('tabunder')));
    }

    // 14. Duplicate page -> switch to the open tab
    {
      const page = await reset({ mode: 'balanced' });
      await openFromPage(page, [page.url()]);
      await settle();
      check('Duplicate: opening an already-open page switches instead', (await webTabs()).length === 1);
      await guardCall('setSettings', { duplicateTabs: false });
      await openFromPage(page, [page.url()]);
      await settle();
      check('Duplicate switching can be turned off', (await webTabs()).length === 2);
    }

    // 15. Pause
    {
      const page = await reset({ mode: 'balanced' });
      await guardCall('pause', { minutes: 5 });
      await openFromPage(page, [site('b', '/page?paused=1')], 'width=400,height=300');
      await settle();
      check('Paused: a cross-site pop-up is not closed', (await windowsInfo()).length === 2);
      await guardCall('pause', { minutes: 0 });
      await openFromPage(page, [site('b', '/page?resumed=1')], 'width=400,height=300');
      await settle();
      check('Resumed: cross-site pop-ups are closed again', (await windowsInfo()).length === 2);
    }

    // 16. Per-site mode: global Balanced, Strict for a.localhost only
    {
      const page = await reset({ mode: 'balanced' });
      await guardCall('setSiteMode', { site: 'a.localhost', mode: 'strict' });
      await openFromPage(page, [site('b', '/page?persite=1')]);
      await settle();
      check('Per-site Strict closes a cross-site tab while global mode is Balanced', (await webTabs()).length === 1);
      await guardCall('setSiteMode', { site: 'a.localhost', mode: null });
      const st = await guardCall('getState');
      check('Clearing the per-site mode removes the rule', st.rules.length === 0);
      await sw.evaluate(() => { self.__tabShield.burst.state = {}; });
      await openFromPage(page, [site('b', '/page?persite=2')]);
      await settle();
      check('Back to Balanced: cross-site tab allowed', (await webTabs()).length === 2);
    }

    // 17. Schedule overrides the limit
    {
      const page = await reset({ mode: 'relaxed', tabLimit: 0, schedule: { enabled: true, days: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '00:00', tabLimit: 2 } });
      const st = await guardCall('getState');
      check('Schedule active: effective limit is the scheduled one', st.scheduleActive && st.limit === 2 && st.baseLimit === 0);
      await openFromPage(page, [site('a', '/page?sch=1'), site('a', '/page?sch=2'), site('a', '/page?sch=3')]);
      await settle();
      check('Schedule limit 2 is enforced', (await webTabs()).length === 2);
    }

    // 18. Backup export / import
    {
      await reset({ mode: 'strict', tabLimit: 7 });
      await guardCall('addRule', { domain: 'youtube.com', kind: 'trusted' });
      const backup = await guardCall('exportData');
      check('Export contains settings and rules', backup.format === 'smart-tab-guard-backup' && backup.settings.tabLimit === 7 && backup.rules.length === 1);
      await guardCall('setSettings', { tabLimit: 20, mode: 'relaxed' });
      await guardCall('removeRule', { id: backup.rules[0].id });
      const res = await guardCall('importData', { data: backup, replaceRules: false });
      const st = await guardCall('getState');
      check('Import restores settings and rules', res.rules === 1 && st.settings.tabLimit === 7 && st.settings.mode === 'strict' && st.rules.length === 1);
      let threw = false;
      try { await guardCall('importData', { data: { nope: 1 } }); } catch { threw = true; }
      check('Import rejects a file that is not a backup', threw);
    }

    // 19. Saved for later + automatic reopen when a slot frees up
    {
      const page = await reset({ tabLimit: 2, mode: 'relaxed', savedTabs: { enabled: true, autoOpen: 'auto' } });
      await openFromPage(page, [site('a', '/page?q=1'), site('a', '/page?q=2')]);
      await settle();
      let st = await guardCall('getState');
      check('Limit-closed link is kept in Saved for later', st.saved.length === 1 && st.saved[0].url.includes('q=2'), JSON.stringify(st.saved.map((x) => x.url)));
      await sw.evaluate(async () => {
        const t = (await chrome.tabs.query({})).find((x) => (x.url || '').includes('q=1'));
        await chrome.tabs.remove(t.id);
      });
      await settle();
      const tabs = await webTabs();
      st = await guardCall('getState');
      check('Closing a tab opens the saved link automatically', tabs.length === 2 && tabs.some((t) => t.url.includes('q=2')) && st.saved.length === 0, tabs.map((t) => t.url).join(' '));
    }

    // 20. Per-window tab limit
    {
      const page = await reset({ tabLimit: 0, mode: 'relaxed', windowTabLimit: 2 });
      await openFromPage(page, [site('a', '/page?w=1'), site('a', '/page?w=2'), site('a', '/page?w=3')]);
      await settle();
      check('Per-window limit 2: the window keeps only 2 tabs', (await webTabs()).length === 2, `${(await webTabs()).length} tabs`);
      const log = await guardCall('getLog');
      check('Per-window closes are logged as "window limit"', log.some((e) => /Window tab limit/.test(e.reason)));
    }

    // 21. Per-site rate limit
    {
      const page = await reset({ mode: 'relaxed' });
      await guardCall('addRule', { domain: 'a.localhost', kind: 'limited', maxPerHour: 2 });
      for (let i = 0; i < 3; i++) {
        await openFromPage(page, [site('a', `/page?rate=${i}`)]);
        await settle(800);
      }
      check('Per-site rate 2 per hour: the third new tab is closed', (await webTabs()).length === 3, `${(await webTabs()).length} tabs`);
    }

    // 22. Right-click menu actions
    {
      await reset({ tabLimit: 1, mode: 'relaxed', enforceOnUserTabs: true });
      await sw.evaluate(async (url) => {
        const tab = (await chrome.tabs.query({})).find((x) => (x.url || '').includes('a.localhost'));
        await self.__tabShield.handleMenu({ menuItemId: 'stg-open-link', linkUrl: url }, tab);
      }, site('b', '/page?menu=1'));
      await settle();
      check('Right-click "Open link (ignore tab limit)" opens it at the limit', (await webTabs()).some((t) => t.url.includes('menu=1')));
      await sw.evaluate(async () => {
        const tab = (await chrome.tabs.query({})).find((x) => (x.url || '').includes('a.localhost'));
        await self.__tabShield.handleMenu({ menuItemId: 'stg-block-site', pageUrl: 'http://c.localhost/x' }, tab);
      });
      const st = await guardCall('getState');
      check('Right-click "Block this site" adds a block rule', st.rules.some((r) => r.domain === 'c.localhost' && r.kind === 'blocked'));
    }

    // 23. Sleeping tabs
    {
      const page = await reset({ mode: 'relaxed' });
      await openFromPage(page, [site('a', '/page?zz=1'), site('a', '/page?zz=2')]);
      await settle();
      await page.bringToFront();
      await sw.evaluate(async () => {
        const t = (await chrome.tabs.query({})).find((x) => (x.url || '').includes('src=1'));
        await chrome.tabs.update(t.id, { active: true });
      });
      await sleep(300);
      const n = await guardCall('sleepNow');
      const asleep = await sw.evaluate(async () => (await chrome.tabs.query({ discarded: true })).length);
      check('"Sleep other tabs now" unloads background tabs', n >= 1 && asleep >= 1, `slept=${n} discarded=${asleep}`);
      check('Sleeping tabs stay open (count unchanged)', (await webTabs()).length === 3);
    }

    // 24. Old tabs -> Saved for later
    {
      const page = await reset({ mode: 'relaxed' });
      await openFromPage(page, [site('a', '/page?old=1')]);
      await settle();
      const old = await guardCall('getOldTabs', { days: 1 });
      const id = (await webTabs()).find((t) => t.url.includes('old=1')).id;
      const n = await guardCall('closeTabs', { ids: [id] });
      const st = await guardCall('getState');
      check('Fresh tabs are not "old"; closing a tab keeps its link', Array.isArray(old) && old.length === 0 && n === 1 && st.saved.some((x) => x.url.includes('old=1') && x.reason === 'old'));
    }

    // 25. Profiles
    {
      await reset({ mode: 'balanced', tabLimit: 5 });
      await guardCall('applyProfile', { id: 'free' });
      let st = await guardCall('getState');
      check('Profile "Free" switches limit and mode at once', st.settings.tabLimit === 0 && st.settings.mode === 'relaxed' && st.profileId === 'free');
      await guardCall('setSettings', { tabLimit: 13 });
      const p = await guardCall('saveProfile', { name: 'Mine' });
      st = await guardCall('getState');
      check('Your own profile is saved and recognised', st.profileId === p.id && st.profiles.some((x) => x.name === 'Mine'));
      await guardCall('deleteProfile', { id: p.id });
      // Turning a profile off brings your own settings back (also after switching profiles)
      await guardCall('setSettings', { tabLimit: 7, mode: 'balanced', enforceOnUserTabs: false, focus: { enabled: false }, sleepTabs: { enabled: false } });
      await guardCall('applyProfile', { id: 'work' });
      await guardCall('applyProfile', { id: 'study' });
      st = await guardCall('getState');
      const studyOn = st.profileId === 'study' && st.settings.tabLimit === 5;
      await guardCall('clearProfile');
      st = await guardCall('getState');
      check('Turning a profile off restores your own settings', studyOn && st.profileId === '' && st.settings.tabLimit === 7 && st.settings.mode === 'balanced', `${st.profileId} ${st.settings.tabLimit} ${st.settings.mode}`);
      // …by clicking the active chip again in the pop-up
      {
        const extId = sw.url().split('/')[2];
        const pop = await context.newPage();
        await pop.goto(`chrome-extension://${extId}/popup.html`);
        await sleep(800);
        await pop.locator('#profile-chips [data-profile="study"]').click();
        await sleep(700);
        const pressed = await pop.locator('#profile-chips [data-profile="study"]').getAttribute('aria-pressed');
        await pop.locator('#profile-chips [data-profile="study"]').click();
        await sleep(700);
        st = await guardCall('getState');
        const after = await pop.locator('#profile-chips [data-profile="study"]').getAttribute('aria-pressed');
        check('Pop-up: clicking the active profile again turns it off', pressed === 'true' && after === 'false' && st.profileId === '' && st.settings.tabLimit === 7, `${pressed}/${after} ${st.profileId} ${st.settings.tabLimit}`);
        await pop.close();
        // …and with "Turn off" in Settings
        const set = await context.newPage();
        await set.goto(`chrome-extension://${extId}/settings.html`);
        await sleep(800);
        await set.locator('[data-apply-profile="work"]').click();
        await sleep(700);
        await set.locator('[data-clear-profile]').click();
        await sleep(700);
        st = await guardCall('getState');
        check('Settings: "Turn off" on the active profile restores your settings', st.profileId === '' && st.settings.tabLimit === 7 && (await set.locator('[data-clear-profile]').count()) === 0, `${st.profileId} ${st.settings.tabLimit}`);
        await set.close();
      }
    }

    // 26. Focus hours
    {
      const page = await reset({ mode: 'relaxed', focus: { enabled: true, sites: ['focus.localhost'], days: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '00:00' } });
      let dnr = await sw.evaluate(() => chrome.declarativeNetRequest.getDynamicRules());
      check('Focus hours add a blocking rule for the site', dnr.some((r) => (r.condition.requestDomains || [])[0] === 'focus.localhost'));
      await page.goto(site('focus', '/page')).catch(() => {});
      await sleep(1500);
      const urls = await sw.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.url));
      check('A focus site shows the "Focus time" page', urls.some((u) => (u || '').includes('/blocked.html?reason=focus')), urls.join(' '));
      await guardCall('setSettings', { focus: { enabled: false } });
      dnr = await sw.evaluate(() => chrome.declarativeNetRequest.getDynamicRules());
      check('Turning focus hours off removes the rule', !dnr.some((r) => (r.condition.requestDomains || [])[0] === 'focus.localhost'));
    }

    // 27. Sync across computers (chrome.storage.sync)
    {
      await reset({ mode: 'balanced', tabLimit: 6 });
      await guardCall('setSettings', { syncSettings: true });
      const items = await sw.evaluate(() => chrome.storage.sync.get(null));
      check('Turning on sync writes settings to chrome.storage.sync', !!items.stg_meta && items.stg_meta.chunks >= 1);
      // Simulate another computer changing the tab limit to 13.
      await sw.evaluate(async () => {
        const all = await chrome.storage.sync.get(null);
        let p = '';
        for (let i = 0; i < all.stg_meta.chunks; i++) p += all['stg_c' + i];
        const data = JSON.parse(p);
        data.settings.tabLimit = 13;
        const s = JSON.stringify(data);
        let h = 5381;
        for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
        const out = { stg_meta: { v: 1, device: 'other-computer', updatedAt: Date.now(), chunks: Math.ceil(s.length / 3000), hash: (h >>> 0).toString(36) } };
        for (let i = 0; i * 3000 < s.length; i++) out['stg_c' + i] = s.slice(i * 3000, (i + 1) * 3000);
        await chrome.storage.sync.set(out);
      });
      await sleep(1500);
      const st = await guardCall('getState');
      check('A change made on another computer arrives through sync', st.settings.tabLimit === 13 && st.settings.syncSettings === true, `limit=${st.settings.tabLimit}`);
      await guardCall('setSettings', { syncSettings: false });
      await sw.evaluate(() => chrome.storage.sync.clear());
    }

    // 28. Settings lock (PIN)
    {
      await reset({});
      await guardCall('setPin', { pin: '2468' });
      await guardCall('lockNow');
      let locked = false;
      try {
        await guardCall('setSettings', { tabLimit: 9 });
      } catch (e) {
        locked = /LOCKED/.test(e.message);
      }
      check('With a PIN, settings cannot be changed while locked', locked);
      let wrong = false;
      try {
        await guardCall('unlock', { pin: '0000' });
      } catch {
        wrong = true;
      }
      await guardCall('unlock', { pin: '2468' });
      await guardCall('setSettings', { tabLimit: 9 });
      const st = await guardCall('getState');
      check('A wrong PIN is refused; the right PIN unlocks', wrong && st.settings.tabLimit === 9 && st.lock.set);
      await guardCall('removePin');
    }

    // 29. Badge warns one tab before the limit
    {
      const page = await reset({ tabLimit: 3, mode: 'relaxed' });
      await openFromPage(page, [site('a', '/page?warn=1')]);
      await settle();
      await sleep(400);
      const color = await sw.evaluate(() => chrome.action.getBadgeBackgroundColor({}));
      check('Badge turns orange when one tab is left', JSON.stringify(color) === '[217,119,6,255]', JSON.stringify(color));
    }

    // 30. PIN recovery code
    {
      await reset({});
      const res = await guardCall('setPin', { pin: '1357' });
      check('Setting a PIN gives a recovery code', /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test((res && res.recoveryCode) || ''), JSON.stringify(res));
      await guardCall('lockNow');
      let wrong = '';
      try {
        await guardCall('recoverPin', { code: 'AAAA-BBBB-CCCC' });
      } catch (e) {
        wrong = e.message;
      }
      // recoverPin works while locked (it is how you get past the lock); typed loosely
      await guardCall('recoverPin', { code: ' ' + res.recoveryCode.toLowerCase().replace(/-/g, ' ') });
      const st = await guardCall('getState');
      check('A wrong code is refused; the right code removes the PIN', /Wrong recovery code/.test(wrong) && !st.lock.set, wrong);
      // A PIN set before recovery codes existed
      await guardCall('setPin', { pin: '1357' });
      await sw.evaluate(async () => {
        const g = self.__tabShield;
        delete g.lock.recovery;
        await chrome.storage.local.set({ lock: g.lock });
      });
      let old = '';
      try {
        await guardCall('recoverPin', { code: 'AAAA-BBBB-CCCC' });
      } catch (e) {
        old = e.message;
      }
      check('An older PIN without a code says so', /before recovery codes/.test(old), old);
      await sw.evaluate(() => self.__tabShield.removePin());
    }

    // 31. Administrator policy (chrome.storage.managed)
    {
      await reset({ tabLimit: 8 });
      await sw.evaluate(async () => {
        const g = self.__tabShield;
        g.setPolicy({ settings: { tabLimit: 4, blockCategories: ['adult'], focus: { enabled: true } } });
        await g.applySettings({});
      });
      await guardCall('setSettings', { tabLimit: 12, blockCategories: [] });
      const st = await guardCall('getState');
      check('Policy settings win over the user\'s changes', st.settings.tabLimit === 4 && st.settings.blockCategories.join() === 'adult', `limit=${st.settings.tabLimit} cats=${st.settings.blockCategories}`);
      check('Policy keys are reported to the pages', ['tabLimit', 'blockCategories', 'focus.enabled'].every((k) => st.policyKeys.includes(k)), st.policyKeys.join());
      const extId = sw.url().split('/')[2];
      const ui = await context.newPage();
      await ui.goto(`chrome-extension://${extId}/settings.html`);
      await sleep(900);
      const view = await ui.evaluate(() => ({
        box: !document.querySelector('#policy-box').hidden,
        chip: document.querySelector('#limit-chips button').disabled,
        cat: document.querySelector('[data-cat="adult"]').disabled,
        focus: document.querySelector('[data-setting="focus.enabled"]').disabled,
        free: document.querySelector('[data-setting="sleepTabs.enabled"]').disabled,
        note: !!document.querySelector('.policy-lock'),
      }));
      check('Settings page marks and disables administrator settings only', view.box && view.chip && view.cat && view.focus && !view.free && view.note, JSON.stringify(view));
      if (process.env.SHOTS) {
        await ui.setViewportSize({ width: 1280, height: 900 });
        await ui.screenshot({ path: path.join(process.env.SHOTS, 'policy.png') });
      }
      await ui.close();
      await sw.evaluate(async () => {
        const g = self.__tabShield;
        g.setPolicy({});
        await g.applySettings({ blockCategories: [], focus: { enabled: false } });
      });
      const after = await guardCall('getState');
      check('Without a policy everything can be changed again', after.policyKeys.length === 0 && after.settings.blockCategories.length === 0);
    }

    // 32. Block by category
    {
      await reset({ blockCategories: ['video'] });
      const dnr = await sw.evaluate(() => chrome.declarativeNetRequest.getDynamicRules());
      const rule = dnr.find((r) => r.id === 110000);
      check('A blocked category adds one rule with its sites', !!rule && rule.condition.requestDomains.includes('youtube.com') && rule.priority === 5);
      const why = await sw.evaluate(() => self.__tabShield.blockReasonFor('m.youtube.com'));
      check('Blocked page knows the category', why && why.reason === 'category' && why.category === 'video', JSON.stringify(why));
      await guardCall('setSettings', { enabled: false });
      const off = await sw.evaluate(() => chrome.declarativeNetRequest.getDynamicRules());
      check('Protection off removes the category rule', !off.some((r) => r.id === 110000));
      await guardCall('setSettings', { enabled: true, blockCategories: [] });
    }

    // 33. Allow-list mode
    {
      const page = await reset({ allowList: { enabled: true, sites: ['a.localhost', 'allowed.localhost'] } });
      await page.goto(site('allowed', '/page')).catch(() => {});
      await sleep(800);
      const ok = page.url();
      await page.goto(site('other', '/page')).catch(() => {});
      await sleep(1500);
      const urls = await sw.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.url));
      check('Allow-list: a listed site opens', ok.includes('allowed.localhost'), ok);
      check('Allow-list: any other site shows the blocked page', urls.some((u) => (u || '').includes('/blocked.html?reason=allowlist')), urls.join(' '));
      await guardCall('setSettings', { allowList: { enabled: false } });
      const dnr = await sw.evaluate(() => chrome.declarativeNetRequest.getDynamicRules());
      check('Turning the allow-list off removes its rules', !dnr.some((r) => r.id >= 130000));
    }

    // 34. Daily time limit
    {
      const page = await reset({ siteTime: { enabled: true, limits: [{ domain: 'time.localhost', minutes: 1 }] } });
      await page.goto(site('time', '/page')).catch(() => {});
      await sleep(500);
      await sw.evaluate(async () => {
        const g = self.__tabShield;
        const d = new Date();
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        g.usage = { days: { [key]: { 'time.localhost': 61000 } } };
        await g.run('test-time', () => g.checkTimeLimits());
      });
      await sleep(1200);
      const urls = await sw.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.url));
      const dnr = await sw.evaluate(() => chrome.declarativeNetRequest.getDynamicRules());
      check('Used-up time: the open tab shows "Time\'s up"', urls.some((u) => (u || '').includes('/blocked.html?reason=time')), urls.join(' '));
      check('Used-up time: the site is blocked until tomorrow', dnr.some((r) => r.id === 120000 && r.condition.requestDomains.includes('time.localhost')));
      const st = await guardCall('getState');
      const lim = st.time.limits[0];
      check('Overview/settings get used and blocked time per limit', lim && lim.blocked && lim.usedMs >= 60000, JSON.stringify(lim));
      await guardCall('clearTimeToday');
      const dnr2 = await sw.evaluate(() => chrome.declarativeNetRequest.getDynamicRules());
      check("Resetting today's time unblocks the site", !dnr2.some((r) => r.id === 120000));
    }

    // 35. Time spent (insights)
    {
      await reset({ trackTime: true });
      const st0 = await guardCall('getState');
      const alarm = await sw.evaluate(() => chrome.alarms.get('stg-time'));
      await sw.evaluate(async () => {
        const g = self.__tabShield;
        g.timeCur = { host: 'www.track.localhost', since: Date.now() - 30000 };
        await g.run('test-time', () => g.timeTick(true));
      });
      const st = await guardCall('getState');
      const top = st.time.today.find((x) => /track/.test(x.site));
      check('Time tracking counts time on a site and has a minute alarm', st0.time.tracking && !!alarm && top && top.ms >= 29000, JSON.stringify(st.time.today));
      await guardCall('setSettings', { trackTime: false });
      const off = await sw.evaluate(() => chrome.alarms.get('stg-time'));
      check('Turning tracking off stops the alarm', !off);
    }

    // 36. Close the oldest tab instead
    {
      const page = await reset({ tabLimit: 3, mode: 'relaxed', limitAction: 'oldest' });
      await openFromPage(page, [site('a', '/page?o=1')]);
      await settle();
      await openFromPage(page, [site('a', '/page?o=2')]);
      await settle();
      await openFromPage(page, [site('a', '/page?o=new')]);
      await settle();
      const tabs = await webTabs();
      const urls = tabs.map((t) => t.url).join(' ');
      check('Limit full + "oldest": the new tab stays, 3 tabs remain', tabs.length === 3 && urls.includes('o=new'), urls);
      check('…and the least-used tab was closed instead (never the page that opened it)', !urls.includes('o=1') && urls.includes('src=1'), urls);
      const st = await guardCall('getState');
      check('Its link is saved for later', st.saved.some((x) => x.reason === 'oldest' && x.url.includes('o=1')));
      const log = await guardCall('getLog');
      check('The log says "Oldest tab closed"', log.some((e) => e.action === 'closed-oldest'));
    }

    // 37. Close duplicates now
    {
      await reset({ duplicateTabs: false });
      await sw.evaluate(async (u) => {
        for (let i = 0; i < 3; i++) await chrome.tabs.create({ url: u, active: false });
      }, site('dup', '/same'));
      await settle();
      const st = await guardCall('getState');
      const n = await guardCall('closeDuplicates');
      await settle();
      const left = (await webTabs()).filter((t) => t.url.includes('dup.localhost'));
      check('Duplicates are counted and closed, one copy stays', st.duplicates === 2 && n === 2 && left.length === 1, `dups=${st.duplicates} closed=${n} left=${left.length}`);
    }

    // 38. Tab groups by site
    {
      await reset({});
      await sw.evaluate(async (urls) => {
        for (const u of urls) await chrome.tabs.create({ url: u, active: false });
      }, [site('g', '/1'), site('g', '/2'), site('h', '/1')]);
      await settle();
      const moved = await guardCall('groupTabs');
      const groups = await sw.evaluate(() => chrome.tabGroups.query({}));
      check('Group by site makes named tab groups', moved >= 2 && groups.length >= 1 && groups.every((g) => !!g.title), `moved=${moved} ${groups.map((g) => g.title)}`);
      await guardCall('ungroupTabs');
      const after = await sw.evaluate(() => chrome.tabGroups.query({}));
      check('Ungroup all removes them', after.length === 0);
    }

    // 39. One-click focus session
    {
      const page = await reset({ focus: { enabled: false, sites: [] } });
      let err = '';
      try {
        await guardCall('startFocusTimer', { minutes: 25 });
      } catch (e) {
        err = e.message;
      }
      check('A focus session needs focus sites first', /Add the sites/.test(err), err);
      await guardCall('setSettings', { focus: { sites: ['timer.localhost'] } });
      await guardCall('startFocusTimer', { minutes: 25 });
      const st = await guardCall('getState');
      const alarm = await sw.evaluate(() => chrome.alarms.get('stg-focus-timer'));
      check('Focus session blocks the focus sites (focus hours off)', st.focusActive && st.focusTimerUntil > Date.now() && !!alarm);
      await page.goto(site('timer', '/page')).catch(() => {});
      await sleep(1500);
      const urls = await sw.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.url));
      check('A focus-session site shows the focus page', urls.some((u) => (u || '').includes('/blocked.html?reason=focus')), urls.join(' '));
      await guardCall('stopFocusTimer');
      const st2 = await guardCall('getState');
      const dnr = await sw.evaluate(() => chrome.declarativeNetRequest.getDynamicRules());
      check('Stopping the session unblocks the sites', !st2.focusActive && !dnr.some((r) => (r.condition.requestDomains || []).includes('timer.localhost')));
      // The session ending on its own: a break reminder is logged
      await guardCall('startFocusTimer', { minutes: 5 });
      await sw.evaluate(async () => {
        const g = self.__tabShield;
        g.focusTimerUntil = Date.now() - 1;
        await g.run('test-focus-end', () => g.endFocusTimer());
      });
      const log = await guardCall('getLog');
      check('When a session ends, focus ends with a break notice', log.some((e) => e.action === 'focus-off' && /Focus session ended/.test(e.reason)));
      await guardCall('setSettings', { focus: { sites: [] } });
    }

    // 40. Quiet hours
    {
      await reset({ notifications: { enabled: true }, quietHours: { enabled: true, start: '00:00', end: '00:00' } });
      const quiet = await sw.evaluate(() => self.__tabShield.notifier.enabled('info'));
      await guardCall('setSettings', { quietHours: { enabled: false } });
      const loud = await sw.evaluate(() => self.__tabShield.notifier.enabled('info'));
      check('Quiet hours silence notifications; off brings them back', quiet === false && loud === true, `${quiet} ${loud}`);
    }

    // 41. Sessions
    {
      await reset({});
      const winId = await sw.evaluate(async (urls) => (await chrome.windows.create({ url: urls })).id, [site('s1'), site('s2', '/x')]);
      await settle();
      const saved = await guardCall('saveSession', { name: 'Project X', windowId: winId, close: true });
      await settle();
      const leftInWin = (await webTabs()).filter((t) => t.windowId === winId).length;
      check('Save a window as a session (and close its tabs)', saved.count === 2 && leftInWin === 0, `${JSON.stringify(saved)} left=${leftInWin}`);
      await guardCall('setSettings', { tabLimit: 2, enforceOnUserTabs: true });
      const st = await guardCall('getState');
      const opened = await guardCall('openSession', { id: st.sessions[0].id });
      await settle();
      const tabs = await webTabs();
      check('Open a session: all its tabs come back, even over the limit', opened.count === 2 && tabs.some((t) => t.url.includes('s1.localhost')) && tabs.some((t) => t.url.includes('s2.localhost')), tabs.map((t) => t.url).join(' '));
      await guardCall('deleteSession', { id: st.sessions[0].id });
      check('Delete a session', (await guardCall('getState')).sessions.length === 0);
    }

    // 42. Tab search (pop-up + shortcut)
    {
      await reset({});
      await sw.evaluate((u) => chrome.tabs.create({ url: u, active: false }), site('findme', '/page'));
      await settle();
      // Headless Chrome has no toolbar, so record the "open the pop-up" call instead of making it.
      const cmd = await sw.evaluate(async () => {
        const real = chrome.action.openPopup;
        let opened = false;
        try {
          chrome.action.openPopup = async () => {
            opened = true;
          };
          await self.__tabShield.handleCommand('search-tabs');
        } finally {
          chrome.action.openPopup = real;
        }
        return { opened, flag: (await chrome.storage.session.get('openSearch')).openSearch };
      });
      check('The search shortcut opens the pop-up ready to search', cmd.opened && cmd.flag > 0, JSON.stringify(cmd));
      const extId = sw.url().split('/')[2];
      const ui = await context.newPage();
      await ui.setViewportSize({ width: 372, height: 760 });
      await ui.goto(`chrome-extension://${extId}/popup.html`);
      await sleep(700);
      await ui.fill('#tab-search', 'findme');
      await sleep(400);
      const hits = await ui.locator('.tab-hit').count();
      const text = await ui.locator('#tab-results').innerText();
      check('Pop-up tab search finds open tabs by address or title', hits === 1 && /findme/.test(text), `${hits} hits`);
      if (process.env.SHOTS) {
        await ui.fill('#tab-search', 'localhost');
        await sleep(400);
        await ui.screenshot({ path: path.join(process.env.SHOTS, 'popup-search.png') });
      }
      await ui.close();
      await sw.evaluate(() => chrome.storage.session.remove('openSearch'));
    }

    // 43. Activity log CSV export
    {
      const extId = sw.url().split('/')[2];
      const ui = await context.newPage();
      await ui.goto(`chrome-extension://${extId}/activity.html`);
      await sleep(900);
      const [dl] = await Promise.all([ui.waitForEvent('download', { timeout: 5000 }), ui.click('#export-csv')]);
      const file = await dl.path();
      const csv = fs.readFileSync(file, 'utf8');
      check('Export CSV downloads the log as a spreadsheet file', dl.suggestedFilename().endsWith('.csv') && csv.startsWith('\uFEFFTime,Action,Type,Address,Site,Opened by,Reason') && csv.split('\r\n').length > 2, dl.suggestedFilename());
      await ui.close();
    }

    // 44. First-run setup wizard
    {
      await reset({ tabLimit: 5, blockCategories: [] });
      const extId = sw.url().split('/')[2];
      const ui = await context.newPage();
      const errors = [];
      ui.on('pageerror', (e) => errors.push(e.message));
      await ui.setViewportSize({ width: 1280, height: 900 });
      await ui.goto(`chrome-extension://${extId}/dashboard.html#welcome`);
      await ui.waitForSelector('dialog.wizard[open]', { timeout: 5000 });
      if (process.env.SHOTS) await ui.screenshot({ path: path.join(process.env.SHOTS, 'wizard-1.png') });
      await ui.click('[data-who="child"]');
      await ui.click('[data-wiz="next"]');
      await ui.click('[data-wlimit="10"]');
      await ui.click('[data-action="oldest"]');
      if (process.env.SHOTS) await ui.screenshot({ path: path.join(process.env.SHOTS, 'wizard-2.png') });
      await ui.click('[data-wiz="next"]');
      await ui.click('[data-wcat="gaming"]');
      if (process.env.SHOTS) await ui.screenshot({ path: path.join(process.env.SHOTS, 'wizard-3.png') });
      await ui.click('[data-wiz="next"]');
      await ui.waitForURL(/settings\.html#lock/, { timeout: 5000 }).catch(() => {});
      const st = await guardCall('getState');
      check('Setup wizard saves the choices', st.settings.tabLimit === 10 && st.settings.limitAction === 'oldest' && ['adult', 'gaming'].every((c) => st.settings.blockCategories.includes(c)), JSON.stringify({ l: st.settings.tabLimit, a: st.settings.limitAction, c: st.settings.blockCategories }));
      check('For a child it goes on to set a PIN', /settings\.html#lock/.test(ui.url()) && errors.length === 0, ui.url() + errors.join(' | '));
      // Skipping changes nothing
      await guardCall('setSettings', { tabLimit: 5, blockCategories: [], limitAction: 'block' });
      await ui.goto(`chrome-extension://${extId}/dashboard.html#welcome`);
      await ui.waitForSelector('dialog.wizard[open]', { timeout: 5000 });
      await ui.click('[data-wiz="skip"]');
      await sleep(300);
      const st2 = await guardCall('getState');
      const open = await ui.locator('dialog.wizard[open]').count();
      check('Skipping the wizard keeps the defaults', open === 0 && st2.settings.tabLimit === 5 && st2.settings.blockCategories.length === 0);
      await ui.close();
    }

    // 45. Settings page: new sections work with the mouse
    {
      await reset({});
      const extId = sw.url().split('/')[2];
      const ui = await context.newPage();
      const errors = [];
      ui.on('pageerror', (e) => errors.push(e.message));
      await ui.setViewportSize({ width: 1280, height: 900 });
      await ui.goto(`chrome-extension://${extId}/settings.html#blocking`);
      await sleep(900);
      await ui.click('[data-cat="social"]');
      await sleep(500);
      await ui.fill('#time-site', 'youtube.com');
      await ui.click('#time-form button[type=submit]');
      await sleep(500);
      // Allow-list with no sites asks first; cancelling keeps it off.
      await ui.click('#blocking .switch');
      await ui.waitForSelector('dialog.confirm[open]', { timeout: 3000 });
      await ui.click('dialog.confirm button[value=cancel]');
      await sleep(400);
      const st = await guardCall('getState');
      check('Settings: category, time limit and allow-list safety prompt', st.settings.blockCategories.includes('social') && st.settings.siteTime.enabled && st.settings.siteTime.limits.some((l) => l.domain === 'youtube.com' && l.minutes === 30) && !st.settings.allowList.enabled && errors.length === 0, JSON.stringify({ c: st.settings.blockCategories, t: st.settings.siteTime, a: st.settings.allowList.enabled, errors }));
      if (process.env.SHOTS) {
        for (const theme of ['light', 'dark']) {
          await ui.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
          await sleep(600);
          await ui.locator('#blocking').screenshot({ path: path.join(process.env.SHOTS, `blocking-${theme}.png`) });
          await ui.locator('#time').screenshot({ path: path.join(process.env.SHOTS, `time-${theme}.png`) });
        }
      }
      await guardCall('setSettings', { blockCategories: [], siteTime: { enabled: false, limits: [] } });
      // Forgot PIN? from the unlock box
      const { recoveryCode } = await guardCall('setPin', { pin: '9753' });
      await guardCall('lockNow');
      await ui.reload();
      await sleep(900);
      await ui.click('[data-setting="trackTime"]');
      await ui.waitForSelector('dialog.confirm[open] .prompt-alt', { timeout: 3000 });
      await ui.click('dialog.confirm .prompt-alt');
      await ui.waitForSelector('dialog.confirm[open] input[name=v]', { timeout: 3000 });
      await sleep(200);
      if (process.env.SHOTS) await ui.screenshot({ path: path.join(process.env.SHOTS, 'recovery-prompt.png') });
      await ui.fill('dialog.confirm[open] input[name=v]', recoveryCode);
      await ui.click('dialog.confirm[open] button[value=ok]');
      await sleep(900);
      const st2 = await guardCall('getState');
      check('"Forgot PIN?" with the recovery code removes the PIN and the change goes through', !st2.lock.set && st2.settings.trackTime === true, JSON.stringify({ lock: st2.lock, track: st2.settings.trackTime }));
      await guardCall('setSettings', { trackTime: false });
      await ui.close();
    }

    // 46. Edit an existing website rule
    {
      await reset({});
      const until = Date.now() + 3600000;
      const orig = await guardCall('addRule', { domain: 'edit.localhost', kind: 'trusted', includeSubdomains: true, expiresAt: until });
      await guardCall('addRule', { domain: 'other.localhost', kind: 'blocked', includeSubdomains: true });
      const extId = sw.url().split('/')[2];
      const ui = await context.newPage();
      const errors = [];
      ui.on('pageerror', (e) => errors.push(e.message));
      await ui.setViewportSize({ width: 1280, height: 900 });
      await ui.goto(`chrome-extension://${extId}/settings.html#rules`);
      await sleep(900);
      const rows = await ui.locator('[data-edit-rule]').count();
      check('Every rule has an Edit button', rows === 2, `${rows}`);
      await ui.click(`[data-edit-rule="${orig.id}"]`);
      await sleep(300);
      const form = await ui.evaluate(() => ({
        domain: document.querySelector('#r-domain').value,
        kind: document.querySelector('#r-kind').value,
        dur: document.querySelector('#r-duration').value,
        btn: document.querySelector('#rule-submit').textContent.trim(),
        banner: !document.querySelector('#rule-editing').hidden,
      }));
      check('Edit fills the form with the rule', form.domain === 'edit.localhost' && form.kind === 'trusted' && form.dur === 'keep' && form.btn === 'Save changes' && form.banner, JSON.stringify(form));
      if (process.env.SHOTS) await ui.locator('#rules').screenshot({ path: path.join(process.env.SHOTS, 'rule-edit.png') });
      // Cancel leaves the rule alone
      await ui.fill('#r-max', '9');
      await ui.click('#rule-cancel');
      await sleep(300);
      let st = await guardCall('getState');
      const after = st.rules.find((r) => r.id === orig.id);
      const reset1 = await ui.evaluate(() => document.querySelector('#rule-submit').textContent.trim());
      check('Cancel keeps the rule and empties the form', after && after.maxTabs === null && reset1 === 'Add rule', `${JSON.stringify(after)} ${reset1}`);
      // Change type to Custom with a tab cap; expiry is kept
      await ui.click(`[data-edit-rule="${orig.id}"]`);
      await sleep(300);
      await ui.evaluate(() => {
        const k = document.querySelector('#r-kind');
        k.value = 'limited';
        k.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await ui.fill('#r-max', '4');
      await ui.click('#rule-submit');
      await sleep(700);
      st = await guardCall('getState');
      const upd = st.rules.filter((r) => r.domain === 'edit.localhost');
      check('Save changes updates the same rule (no duplicate), keeps its end time', upd.length === 1 && upd[0].id === orig.id && upd[0].kind === 'limited' && upd[0].maxTabs === 4 && upd[0].expiresAt === orig.expiresAt, JSON.stringify(upd));
      // Renaming onto another rule's domain asks before replacing it
      await ui.click(`[data-edit-rule="${orig.id}"]`);
      await sleep(300);
      await ui.fill('#r-domain', 'other.localhost');
      await ui.click('#rule-submit');
      await ui.waitForSelector('dialog.confirm[open]', { timeout: 3000 });
      await ui.click('dialog.confirm button[value=cancel]');
      await sleep(300);
      st = await guardCall('getState');
      check('Changing to a domain that has a rule asks first (cancel = nothing changes)', st.rules.length === 2 && st.rules.some((r) => r.domain === 'other.localhost' && r.kind === 'blocked') && errors.length === 0, JSON.stringify(st.rules.map((r) => r.domain)) + errors.join(' | '));
      await ui.close();
    }

    // 11. Service-worker restart recovery: state is persisted in storage.session
    {
      const page = await reset({ tabLimit: 3, mode: 'relaxed' });
      await openFromPage(page, [site('a', '/page?r=1')]);
      await settle();
      // Simulate a restart: drop all in-memory state and run the startup path again.
      const recovered = await sw.evaluate(async () => {
        const g = self.__tabShield;
        await g.tail;
        g.metas = {};
        g.graceUntil = 12345;
        g.readyPromise = null;
        await g.ready();
        return { metas: Object.keys(g.metas).length, admitted: Object.values(g.metas).filter((m) => m.admitted).length };
      });
      check('A restarted worker restores tab tracking from session storage', recovered.metas >= 2 && recovered.admitted >= 2, JSON.stringify(recovered));
      await openFromPage(page, [site('a', '/page?r=2'), site('a', '/page?r=3'), site('a', '/page?r=4')]);
      await settle();
      check('After the restart the limit still holds (3)', (await webTabs()).length === 3, `${(await webTabs()).length} tabs`);
    }

    // 12. Activity log + UI pages render without errors
    {
      const st = await guardCall('getLog');
      check('Activity log has entries with reasons', st.length > 0 && st.every((e) => typeof e.reason === 'string'));
      const extId = sw.url().split('/')[2];
      for (const p of ['popup.html', 'dashboard.html', 'settings.html', 'activity.html', 'blocked.html?reason=focus&site=youtube.com&until=17:00']) {
        const ui = await context.newPage();
        const errors = [];
        ui.on('pageerror', (e) => errors.push(e.message));
        ui.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
        await ui.goto(`chrome-extension://${extId}/${p}`);
        await sleep(900);
        const hasError = await ui.locator('#error:not([hidden])').count();
        check(`${p} renders without errors`, errors.length === 0 && hasError === 0, errors.join(' | '));
        if (process.env.SHOTS) {
          for (const theme of ['light', 'dark']) {
            await ui.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
            await ui.setViewportSize(p === 'popup.html' ? { width: 372, height: 760 } : { width: 1280, height: 900 });
            await sleep(600); // let colour transitions finish
            await ui.screenshot({ path: path.join(process.env.SHOTS, `${p.replace(/\.html.*/, '')}-${theme}.png`), fullPage: p !== 'popup.html' });
          }
        }
        await ui.close();
      }
      // Own controls (dropdown, time picker, stepper) save settings like the built-in ones did
      {
        const ui = await context.newPage();
        const errors = [];
        ui.on('pageerror', (e) => errors.push(e.message));
        await ui.goto(`chrome-extension://${extId}/settings.html`);
        await sleep(900);
        const natives = await ui.evaluate(() => ({
          selects: document.querySelectorAll('select').length,
          shown: [...document.querySelectorAll('select, input[type=time], input[type=number]')].filter((e) => !e.hidden && !e.closest('.stepper')).length,
          triggers: document.querySelectorAll('.cs-trigger').length,
        }));
        check('Every dropdown/time field uses our own control', natives.selects > 0 && natives.shown === 0 && natives.triggers === natives.selects, JSON.stringify(natives));
        // Dropdown by keyboard: focus, open, move down, Enter
        const sleepSel = ui.locator('select[data-setting="sleepTabs.minutes"]');
        const before = (await guardCall('getState')).settings.sleepTabs.minutes;
        const trig = ui.locator('.cs:has(select[data-setting="sleepTabs.minutes"]) .cs-trigger');
        await trig.focus();
        await ui.keyboard.press('Enter');
        await sleep(200);
        const listOpen = await ui.locator('.cs-panel[role=listbox]').count();
        await ui.keyboard.press('ArrowDown');
        await ui.keyboard.press('Enter');
        await sleep(500);
        const after = (await guardCall('getState')).settings.sleepTabs.minutes;
        check('Own dropdown opens a listbox and saves the choice', listOpen === 1 && after !== before && String(after) === (await sleepSel.inputValue()), `${before} → ${after}`);
        // Dropdown by mouse
        await ui.locator('.cs:has(select[data-setting="oldTabDays"]) .cs-trigger').click();
        await sleep(200);
        await ui.locator('.cs-panel [role=option]', { hasText: '30' }).first().click();
        await sleep(500);
        check('Own dropdown saves a mouse choice', (await guardCall('getState')).settings.oldTabDays === 30);
        // Time picker (the fields are active while focus hours are on)
        await guardCall('setSettings', { focus: { enabled: true } });
        await sleep(700);
        await ui.locator('.tp:has(#focus-start) .tp-trigger').click();
        await sleep(200);
        const tp = ui.locator('.tp-panel');
        await tp.locator('.tp-col').first().locator('.tp-cell', { hasText: '07' }).click();
        await tp.locator('.tp-col').nth(1).locator('.tp-cell', { hasText: '45' }).click();
        await sleep(500);
        const focusStart = (await guardCall('getState')).settings.focus.start;
        check('Own time picker saves the time', focusStart === '07:45' && (await ui.locator('.tp:has(#focus-start) .tp-value').innerText()) === '07:45', focusStart);
        // Stepper
        await ui.locator('#r-max').fill('2');
        await ui.locator('.stepper:has(#r-max) .stepper-btn').last().click();
        check('Number stepper steps the value', (await ui.locator('#r-max').inputValue()) === '3');
        // A value set by code shows on the control
        await guardCall('setSettings', { sleepTabs: { minutes: 240 } });
        await sleep(700);
        check('Own dropdown follows changes made elsewhere', /4/.test(await trig.innerText()), await trig.innerText());
        // Every list opens fully inside the window: normal, short window at the page bottom, zoomed
        const offscreen = [];
        for (const [vw, vh, zoom] of [[1280, 900, 1], [1366, 560, 1], [1600, 900, 1.5]]) {
          await ui.setViewportSize({ width: vw, height: vh });
          await ui.evaluate((z) => (document.body.style.zoom = z === 1 ? '' : String(z)), zoom);
          const n = await ui.locator('.cs-trigger').count();
          for (let i = 0; i < n; i++) {
            const tg = ui.locator('.cs-trigger').nth(i);
            if (!(await tg.isVisible())) continue;
            await tg.scrollIntoViewIfNeeded();
            if (!(await tg.click({ timeout: 1000 }).then(() => true, () => false))) continue; // inside a switched-off section
            await sleep(250);
            const r = await ui.evaluate(() => {
              const p = document.querySelector('.cs-panel');
              const sel = p && p.querySelector('[aria-selected=true]');
              if (!p) return { ok: false, why: 'no list' };
              const b = p.getBoundingClientRect();
              const s = sel && sel.getBoundingClientRect();
              const inWin = b.top >= 0 && b.bottom <= innerHeight + 1 && b.left >= 0 && b.right <= innerWidth + 1;
              const selVisible = !sel || (s.top >= b.top - 1 && s.bottom <= b.bottom + 1);
              return { ok: inWin && selVisible, why: `${Math.round(b.top)}-${Math.round(b.bottom)} of ${innerHeight}, selected visible ${selVisible}` };
            });
            const name = await tg.evaluate((t) => { const s = t.parentElement.querySelector('select'); return s.dataset.setting || s.id; });
            if (!r.ok) offscreen.push(`${name}@${vw}x${vh}z${zoom}: ${r.why}`);
            await ui.keyboard.press('Escape');
            await sleep(200);
          }
        }
        await ui.evaluate(() => (document.body.style.zoom = ''));
        await ui.setViewportSize({ width: 1280, height: 900 });
        check('Every dropdown list (Language included) opens fully on screen with its choice visible', offscreen.length === 0, offscreen.join(' | '));
        check('Settings page has no errors after using own controls', errors.length === 0, errors.join(' | '));
        if (process.env.SHOTS) {
          await ui.setViewportSize({ width: 1280, height: 900 });
          await ui.locator('.cs:has(select[data-setting="sleepTabs.minutes"]) .cs-trigger').scrollIntoViewIfNeeded();
          await ui.locator('.cs:has(select[data-setting="sleepTabs.minutes"]) .cs-trigger').click();
          await sleep(300);
          await ui.screenshot({ path: path.join(process.env.SHOTS, 'dropdown-open.png') });
          await ui.keyboard.press('Escape');
          await ui.locator('.tp:has(#focus-end) .tp-trigger').click();
          await sleep(300);
          await ui.screenshot({ path: path.join(process.env.SHOTS, 'timepicker-open.png') });
        }
        await ui.close();
        await guardCall('setSettings', { sleepTabs: { minutes: 30 }, oldTabDays: 7, focus: { start: '09:00', enabled: false } });
      }
      // Menu: sidebar ⇄ sticky top bar, and the theme buttons in it
      {
        const ui = await context.newPage();
        const errors = [];
        ui.on('pageerror', (e) => errors.push(e.message));
        await ui.setViewportSize({ width: 1280, height: 800 });
        await ui.goto(`chrome-extension://${extId}/dashboard.html`);
        await sleep(900);
        const geo = () =>
          ui.evaluate(() => {
            const sb = document.querySelector('#sidebar').getBoundingClientRect();
            const main = document.querySelector('.main').getBoundingClientRect();
            return { layout: document.documentElement.dataset.layout, sbW: Math.round(sb.width), sbH: Math.round(sb.height), mainLeft: Math.round(main.left), mainW: Math.round(main.width) };
          });
        const first = await geo();
        check('The menu shows as a top bar by default', first.layout === 'top' && first.sbW >= 1200, JSON.stringify(first));
        await ui.locator('.sb-toggle').click();
        await sleep(700);
        const side = await geo();
        await ui.reload();
        await sleep(800);
        check('Sidebar choice is remembered after a reload', (await geo()).layout === 'side');
        await ui.locator('.sb-toggle').click();
        await sleep(700);
        const top = await geo();
        check('Menu toggle turns the sidebar into a top bar and the content widens', side.layout === 'side' && side.sbW < 300 && top.layout === 'top' && top.sbW >= 1200 && top.sbH < 120 && top.mainLeft > side.mainLeft - 300, `${JSON.stringify(side)} → ${JSON.stringify(top)}`);
        await ui.evaluate(() => window.scrollTo(0, 600));
        await sleep(200);
        const stuck = await ui.evaluate(() => Math.round(document.querySelector('#sidebar').getBoundingClientRect().top));
        check('Top bar stays at the top while scrolling', stuck === 0, `top=${stuck}`);
        if (process.env.SHOTS) {
          await ui.evaluate(() => window.scrollTo(0, 0));
          for (const theme of ['light', 'dark']) {
            await ui.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
            await sleep(500);
            await ui.screenshot({ path: path.join(process.env.SHOTS, `topbar-${theme}.png`) });
          }
        }
        // With the top bar, each page's content sits in the middle (equal space left and right)
        const offCentre = [];
        for (const pg of ['dashboard.html', 'settings.html', 'activity.html']) {
          for (const vw of [1280, 1600, 1920]) {
            await ui.setViewportSize({ width: vw, height: 900 });
            await ui.goto(`chrome-extension://${extId}/${pg}`);
            await sleep(800);
            const g = await ui.evaluate(() => {
              let l = Infinity;
              let r = -Infinity;
              const parts = [...document.querySelectorAll('.main > *, .sections > *')].filter((e) => e.offsetParent && !e.classList.contains('sections'));
              for (const e of parts) {
                const b = e.getBoundingClientRect();
                l = Math.min(l, b.left);
                r = Math.max(r, b.right);
              }
              return { left: Math.round(l), right: Math.round(document.documentElement.clientWidth - r), cardRight: Math.round(document.documentElement.clientWidth - Math.max(...[...document.querySelectorAll('.card')].filter((c) => c.offsetParent).map((c) => c.getBoundingClientRect().right))) };
            });
            if (Math.abs(g.left - g.right) > 4 || Math.abs(g.left - g.cardRight) > 4) offCentre.push(`${pg}@${vw}: ${JSON.stringify(g)}`);
          }
        }
        await ui.setViewportSize({ width: 1280, height: 800 });
        check('With the top bar every page is centred (content and cards)', offCentre.length === 0, offCentre.join(' | '));
        await ui.goto(`chrome-extension://${extId}/activity.html`);
        await sleep(700);
        check('Top bar choice is remembered on other pages', (await geo()).layout === 'top');
        // Theme buttons save the setting
        await ui.locator('.theme-switch [data-theme-choice="dark"]').click();
        await sleep(700);
        const dark = { attr: await ui.evaluate(() => document.documentElement.dataset.theme), saved: (await guardCall('getState')).settings.theme, pressed: await ui.locator('.theme-switch [data-theme-choice="dark"]').getAttribute('aria-pressed') };
        check('Theme buttons in the menu switch and save the theme', dark.attr === 'dark' && dark.saved === 'dark' && dark.pressed === 'true', JSON.stringify(dark));
        await ui.locator('.sb-toggle').click();
        await sleep(700);
        check('Toggle again brings the sidebar back', (await geo()).layout === 'side');
        await ui.locator('.theme-switch [data-theme-choice="system"]').click();
        await sleep(500);
        check('Menu toggle and theme buttons cause no errors', errors.length === 0, errors.join(' | '));
        await ui.close();
      }
      // Hindi interface
      await guardCall('setSettings', { language: 'hi' });
      for (const p of ['popup.html', 'settings.html', 'dashboard.html']) {
        const ui = await context.newPage();
        const errors = [];
        ui.on('pageerror', (e) => errors.push(e.message));
        await ui.goto(`chrome-extension://${extId}/${p}`);
        await sleep(1000);
        const text = await ui.evaluate(() => document.body.innerText);
        check(`${p} in Hindi`, /टैब/.test(text) && errors.length === 0, errors.join(' | '));
        if (process.env.SHOTS) {
          await ui.setViewportSize(p === 'popup.html' ? { width: 372, height: 760 } : { width: 1280, height: 900 });
          await ui.screenshot({ path: path.join(process.env.SHOTS, `${p.replace('.html', '')}-hi.png`), fullPage: p !== 'popup.html' });
        }
        await ui.close();
      }
      await guardCall('setSettings', { language: 'en' });
    }
  } finally {
    await context.close();
    server.close();
    fs.rmSync(userDir, { recursive: true, force: true });
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
