# TabShield

A Chrome extension (Manifest V3) that puts **you** in control of new tabs and windows:

- **Global tab limit** across *all* Chrome windows (3 / 5 / 10 / 15 / 20 / unlimited / custom 1–500; default 5).
- **New-window protection**: closes ad pop-up windows that websites open.
- **Flood and redirect protection**: catches a site opening many tabs at once, or a tab bouncing through redirect chains.
- **Website rules**: trusted sites, per-site tab caps, **per-site protection mode**, a block list, temporary exceptions, and **suggested blocks** learned from your own log.
- **Tab-under protection**: when a site opens a new tab and redirects the tab you were on to an ad, your tab is taken back.
- **Duplicate-page switching**: a site opening a page you already have open switches you to that tab instead.
- **Pause** for 5 / 15 / 60 minutes, **tab-limit schedule** (e.g. 5 tabs Mon–Fri 9–18), **keyboard shortcuts**, a **quick Reopen** bar.
- **Backup**: export/import settings and rules as a file, to move them to another computer.
- **Dashboard** with a 7-day chart.
- **Activity log, statistics and notifications**, all stored only on your computer.
- Light and dark themes. No account, no server, no remote code.

> **What it can and cannot do.** Chrome does not let any extension stop a website from *creating* a tab or window. TabShield watches Chrome's events and closes unwanted tabs/windows as soon as they appear, usually within a few hundred milliseconds. The page may flash briefly. Pages on your **block list** are stopped from loading at all (via `declarativeNetRequest`).

---

> **Docs:** `USER-GUIDE.md` (how to use it, step by step) · `SETUP.md` (install/develop on another computer) · `AGENTS.md` (rules for AI coding agents).

## 1. Installation

1. Unzip `tabshield-1.3.0.zip` (or use this folder directly).
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top-right).
4. Click **Load unpacked** and select the folder that contains `manifest.json`.
5. Pin it: puzzle-piece icon → pin **TabShield**. The badge shows your live tab count (green = room left, amber = at the limit, red = over it, `OFF` = disabled).

A welcome page opens on first install. Tabs you already have open are **never** closed.

Requires Chrome 121 or newer (also works in Edge, Brave and other Chromium browsers).

---

## 2. How it works

### 2.1 Who opened a tab?

| Signal (Chrome API) | Meaning |
|---|---|
| `webNavigation.onCreatedNavigationTarget` fires for the new tab | A **web page** opened it (`window.open`, `target=_blank`, Ctrl/middle/Shift-click). |
| No such event within 400 ms | **You** opened it (Ctrl+T, Ctrl+N, bookmark, address bar, another app, "Reopen closed tab"). |
| First tab of a window created in the same moment | It is a **new window**; `windows.Window.type` says whether it is a `popup`. |
| Created during the first 20 s of a browser session with no opener | A **restored** tab; never closed. |

**Limitation:** without page access, Chrome reports *your* Ctrl/middle/Shift-click on a link exactly like a script calling `window.open()`. The optional **Enhanced link detection** (Settings → Website protection) fixes this. A 40-line content script reports genuine (`isTrusted`) modifier clicks and link context-menu use, and matching tabs are then treated as yours. It reads nothing else and is off unless you grant access.

### 2.2 Global tab limit

- Counts tabs in every normal window, plus pop-up windows (configurable). Extension pages are not counted, and pinned tabs can be excluded.
- New tabs are decided **strictly in creation order** against a fresh snapshot of all tabs, inside a single serialized queue. When 10 tabs appear at once with 3 slots free, the first 3 stay and the other 7 close. That is the same result as if they had arrived one by one, so simultaneous tabs cannot cause races.
- Only **new** tabs can be closed. Existing, restored and already-accepted tabs never are, even if you lower the limit.
- **Never closed automatically**: pinned tabs, the tab you are using (Active-tab protection), tabs you open yourself (unless you turn on *Also limit tabs I open myself*), and new tabs from a trusted site marked *Ignore global limit*. Such tabs are kept over the limit and you get a "limit reached" notification.
- A tab a website pushed to the front less than 5 seconds ago is **not** treated as "the tab you are using". Otherwise a foreground ad tab could never be closed.

### 2.3 Protection modes

| | Strict | Balanced (default) | Relaxed |
|---|---|---|---|
| Global tab limit | ✔ | ✔ | ✔ |
| Block list, per-site caps | ✔ | ✔ | ✔ |
| New windows opened by websites | Closed unless allowed | Cross-site **pop-up** windows closed | Allowed |
| Tabs opened by websites to another site | Closed unless allowed | Allowed | Allowed |
| Tab flood from one site | 2+ cross-site tabs in 3 s | 3+ cross-site tabs in 2.5 s | Off |
| Redirect chain in a new tab | 1+ cross-site hop | 2+ cross-site hops | Off |
| Site that flooded gets restricted | ✔ | ✔ | – |
| Tab-under (your tab redirected while a new one opens) | Taken back | Taken back | Off |

Always allowed in Strict and Balanced:
- trusted sites (Website rules);
- sign-in and payment providers (Google, Microsoft, Apple, PayPal, Stripe, Razorpay, Paytm, PayU, CCAvenue, Cashfree, BillDesk, PhonePe and others; see `rules/defaults.js`);
- links you clicked when Enhanced link detection is on.

For a flood, the **first** tab is kept (most likely the one you wanted) and the rest are closed. The site is then **restricted** for 10 minutes (configurable): anything it opens on another site is closed. Same-site tabs never count as a flood.

A pop-up that starts as `about:blank` is held for up to 3 seconds until its real address is known, so sign-in windows are recognised correctly.

### 2.4 Website rules (whitelist / custom / block list)

| Type | Effect |
|---|---|
| **Trusted** | Its new tabs (*May open tabs*) and/or windows (*May open windows*) skip the suspicious-activity checks. Optional *Ignore global limit* and *Max open tabs*. |
| **Custom** | Not trusted. Its own **protection mode** for what it opens (e.g. Strict on a streaming site while the rest is Balanced) and/or at most *N* tabs it opened may be open at once (e.g. `example.com` = 3). Also settable from the pop-up. |
| **Blocked** | Its pages cannot load (`declarativeNetRequest` rule), and anything it opens is closed. |

Each rule can be permanent or temporary (1 h, 24 h, 7 days). Temporary rules expire on their own. The pop-up's **Allow this website** creates a temporary or permanent *Trusted* rule.

**Domain matching** is done by domain, never by substring:
- `example.com` with *Include subdomains* matches `example.com`, `www.example.com` and `a.b.example.com`, but never `badexample.com` or `example.com.evil.net`.
- Without *Include subdomains* only `example.com` itself matches. Typing `*.example.com` is the same as ticking *Include subdomains*.
- When several rules match, the most specific (longest) domain wins.
- "Same site" uses the registrable domain (`news.bbc.co.uk` → `bbc.co.uk`). This is approximated with a built-in list of common multi-part suffixes (`co.uk`, `co.in`, `com.au`, `github.io`…) because Chrome offers extensions no public-suffix API.

### 2.5 More protections and controls

- **Tab-under:** if a page sends *itself* to another site within 2.5 s of opening a new tab, the tab is navigated back to the page you were on. Your own navigations (address bar, bookmarks, back/forward, reload) are never touched; trusted sites and Relaxed mode are exempt.
- **Duplicate pages:** a website-opened tab whose address (ignoring `#…`) is already open in another tab is closed and you are switched to the existing tab.
- **Pause:** 5/15/60 min from the pop-up or **Alt+Shift+P** (15 min). Everything opened while paused is kept. A `chrome.alarms` alarm ends the pause, even across restarts. The block list stays active.
- **Schedule:** a second tab limit on chosen days and hours, including overnight ranges. The badge and the limit switch automatically (checked every minute while a schedule is on).
- **Shortcuts:** Alt+Shift+G open pop-up, Alt+Shift+P pause/resume, Alt+Shift+A allow the current site for 1 hour, Alt+Shift+S search your open tabs. Change them at `chrome://extensions/shortcuts`.
- **Backup:** Settings → Backup exports settings and rules to JSON. Import validates the file, skips expired or invalid rules, and never turns on site access by itself.

### 2.6 Added in 1.2

- **Saved for later.** A link closed by the tab limit (global or per window) is kept in a list (pop-up and Overview). When you close a tab and there is room again, the extension asks with a notification, opens the link in the background, or does nothing (Settings → Tab limit). Only links saved in the last 12 hours are offered. A flood from one site saves only its first link.
- **Warning before the limit.** The badge turns orange when one tab is left and red when the limit is full.
- **"Limit my own tabs too"** switch in the pop-up.
- **Right-click menu** (`contextMenus`): *Open link in new tab (ignore tab limit)*, *Save link for later*, *Trust this site for 1 hour*, *Block this site* (with Undo).
- **Sleep idle tabs:** `chrome.tabs.discard` after 15 min–4 h without use, never the active, pinned or audible tab. Overview has *Sleep other tabs now*.
- **Profiles:** Work (8 tabs, Strict, focus hours, sleeping tabs), Study (5 tabs, Balanced, limits your own tabs, focus hours), Free (no limit, Relaxed), plus up to 20 of your own. A profile sets: tab limit, tabs per window, mode, "limit my own tabs", focus hours on/off, sleeping tabs on/off. Click the active profile again (or **Turn off** in Settings) to switch it off: the settings you had before you chose a profile come back.
- **Focus hours:** block chosen sites on chosen days and hours with declarativeNetRequest. A blocked page is replaced by a short "Focus time" page (`blocked.html`); pages on your block list get a "Site blocked" page the same way. Pausing protection pauses focus hours.
- **Tabs per window:** an optional limit per window in addition to the global limit.
- **Per-site rate:** a rule can allow at most N new tabs/windows per hour (counted per rule; resets when Chrome restarts).
- **Old tabs:** Overview lists tabs not used for N days (Chrome's `lastAccessed`) and closes them; their links go to Saved for later.
- **Sync across computers** (off by default): settings, website rules and your profiles through `chrome.storage.sync` (your Google account's Chrome sync). Never statistics, the log, saved links or the PIN. Turning it on uses data already synced from another computer and merges website rules.
- **Private windows:** incognito tabs are guarded when Chrome allows the extension there; *Guard private windows too* can switch that off. Addresses from private windows are never logged or saved.
- **Settings lock:** a PIN (PBKDF2-SHA-256, salted, 150 000 iterations; only the hash is stored). While locked, every change, pause, profile, shortcut, menu action and notification button needs the PIN; an unlock lasts 10 minutes; after 5 wrong PINs there is a growing wait.
- **Weekly summary:** a Monday notification with last week's blocked tabs and windows, the week before, the worst site and the number of old tabs.
- **Hindi interface:** Settings → Appearance → Language (Automatic / English / हिन्दी). Pages are translated in place from `rules/i18n-hi.js`.
- **Own controls and refreshed design:** every dropdown, time field, number field, search box, checkbox and tooltip is drawn by the extension (`ui/components.js`) instead of the browser, with full keyboard support (arrows, Home/End, type-to-find, Esc), smooth animations that switch off with the system's *reduce motion* setting, and matching light and dark styles.
- **Top bar or sidebar:** the menu is a sticky top bar by default, with the page content centred; the button next to the logo turns it into a sidebar and back again; the choice is remembered on this computer. The menu also has System / Light / Dark theme buttons. Narrow windows always use the top bar.

### 2.7 Added in 1.3

Every new option starts **off**; nothing changes for existing users until they turn it on. Old backups and synced settings still load (missing options get their defaults).

- **PIN recovery code.** Setting or changing the PIN shows a one-time code (`XXXX-XXXX-XXXX`, no look-alike characters). Only its salted hash is stored, like the PIN. *Forgot PIN?* in the PIN box takes the code and removes the PIN; wrong codes count toward the same growing wait as wrong PINs. PINs set before 1.3 have no code (Settings says so; changing the PIN creates one).
- **Administrator policy.** IT or a parent can fix settings with Chrome policy (`chrome.storage.managed`, schema in `managed_schema.json`): `{ "settings": { "tabLimit": 5, "blockCategories": ["adult"] } }`. Policy values win over the user, profiles, backups and sync; those controls are disabled and marked *Set by your administrator*. Policy can also be changed while the browser runs.
- **Block sites by category.** Built-in lists (no downloads): Social media, Video & streaming, Games, Shopping, News, Adult content. One declarativeNetRequest rule per category.
- **Allow-list mode.** Only the listed sites (and their subdomains) open; every other web page is blocked. Turning it on with an empty list asks first. Your block list still wins.
- **Daily time limits.** e.g. youtube.com 30 min a day. Time counts only while the site is in the active tab of the focused window, not while you are idle (5 min, `chrome.idle`) unless the tab plays sound, and never in private windows. A notice comes 5 minutes before; then the site is blocked until midnight (open tabs show a *Time's up* page). *Reset today's time* needs the PIN when settings are locked.
- **Time spent (insights).** Optional (*Track time spent*): Overview shows today's top sites and the week's total; the weekly summary names the site with the most time. Only host names and minutes are stored, locally, for 14 days.
- **Close the oldest tab instead.** Settings → Tab limit → *When the limit is full*. The new tab stays; the least recently used tab is closed and saved for later. Never the pinned, audible or active tab, and never the page that opened the new tab.
- **Close duplicates now** and **tab groups.** Overview → Old tabs card: close all duplicate tabs (one copy stays), *Group by site* / *Ungroup all*. Optional automatic grouping (Settings → Tab care) groups a site's tabs once a window has 2 or more of them.
- **Sessions.** Save every web page of a window under a name (optionally closing them), and open them again in a new window. Session tabs are opened by you, so the tab limit lets them through. Up to 30 sessions × 100 tabs.
- **Tab search.** Search box at the top of the pop-up (title or address, arrows + Enter); **Alt+Shift+S** opens the pop-up ready to type. Works while settings are locked.
- **One-click focus session.** *Focus now: 25 / 50 min* in the pop-up blocks your focus sites even outside focus hours; a *Focus session done — time for a short break* notification ends it.
- **Quiet hours.** No pop-up notifications between two times every day; the log still records everything.
- **First-run setup.** After installing, Overview opens a 3-step setup (who uses the computer, tab limit and what to do when full, categories). "A child" pre-selects Adult content and goes on to set a PIN. *Skip* keeps the defaults.
- **Activity log → CSV.** *Export CSV* downloads the events shown (filter and search applied) for Excel or Google Sheets; cells that look like formulas are neutralised.

Blocking priorities (declarativeNetRequest): block list, focus sites, categories and used-up time limits share priority 5; the allow-list's allowed sites are 3 and its "everything else" rule is 2. So a blocked site stays blocked even when it is on the allow-list.

### 2.8 Reliability

- All events run through one serialized queue, and each decision uses a fresh `windows.getAll` snapshot.
- Tracking state is saved in `chrome.storage.session`. When Chrome stops the idle service worker and starts it again, it resumes where it left off. Lost timers are recovered on the next event.
- **No polling.** Everything is event-driven. A single `chrome.alarms` alarm every 15 minutes removes expired rules and restrictions.
- **No loops.** The extension only ever *closes* tabs. The only tab it creates is when you click **Reopen**, and that tab is marked as yours.
- Closing a tab that has already gone is handled quietly. Storage writes for stats and the log are batched (one write per burst).

---

## 3. Permissions, and why each is needed

| Permission | Why |
|---|---|
| `tabs` | Read tab addresses, count tabs across windows, close unwanted tabs. |
| `webNavigation` | Know that a **website** opened a tab (`onCreatedNavigationTarget`) and see redirects (`onCommitted`). |
| `storage` | Save settings, rules, statistics and the log locally. |
| `notifications` | "Blocked a pop-up window", "Tab limit reached"… (can be turned off). |
| `alarms` | 15-minute maintenance; a 1-minute check while a schedule, focus hours or time tracking is on; the end of a focus session; a 5-minute check while sleeping tabs is on; an hourly weekly-summary check. |
| `declarativeNetRequest` | Stop pages on **your block list**, your **focus sites**, the **categories** you chose, sites whose **daily time** is used up, and (allow-list mode) every site not on your allow-list. Nothing else is blocked. |
| `contextMenus` | The right-click entries (can be turned off in Settings). |
| `idle` | Stop counting time on sites while you are away from the computer (only used when time tracking or daily time limits are on). |
| `tabGroups` | Name the tab groups made by *Group by site*. |
| *Optional* `scripting` + access to `http(s)://*/*` | Only for **Enhanced link detection**, requested only when you turn it on, and removable at any time. |

Chrome will warn that the extension can "read your browsing history" (from `tabs`/`webNavigation`) and "block content on any page" (from `declarativeNetRequest`). No data leaves your computer.

---

## 4. Privacy

- No server, no analytics, no remote scripts (CSP: `script-src 'self'`).
- Settings, rules, statistics and the activity log are kept in `chrome.storage.local` in your Chrome profile. Tracking state is kept in `chrome.storage.session` (memory only).
- The log keeps the newest 500 events. You can store only site names instead of full addresses, turn the log off, or clear it at any time. Uninstalling the extension deletes everything.
- Time tracking (off by default) keeps only host names and minutes per day, for 14 days, in `chrome.storage.local`. Private windows are never counted.
- No content script runs unless you enable Enhanced link detection. Even then it reads only the address of a link you click.

---

## 5. Testing

### Automated

```bash
npm test          # 79 unit tests: domains, tab-limit planner (global + per window), protection engine, rules, DNR, schedule, backup, tab-under, focus, profiles, saved links, tab care, weekly summary, PIN + recovery code, sync, Hindi, policy, time limits, categories, allow-list, sessions, close-oldest, duplicates, groups, quiet hours, CSV
npm run test:e2e  # 132 end-to-end checks in real Chromium with the extension loaded (needs Playwright, see SETUP.md)
```

The end-to-end suite starts a local web server and uses `a.localhost`, `b.localhost`… as separate sites. It covers:

| Scenario | Result |
|---|---|
| Limit 5, 10 tabs opened at once | Exactly 5 remain; the oldest new ones are kept |
| Limit across 2 windows | Counts all windows |
| Balanced: 8 cross-site tabs at once | First kept, 7 closed, site restricted |
| Balanced: 3 same-site tabs | All allowed |
| Balanced: cross-site / same-site pop-up | Closed / allowed |
| Strict: website window, cross-site tab, same-site tab, trusted site | Closed / closed / allowed / allowed |
| Block list | DNR rule created; tab closed in Relaxed mode |
| Redirect chain b→c→d; same-site redirect | Closed / allowed |
| Tab opened by the user over the limit | Kept by default; closed with "limit my own tabs" |
| Pinned tab; protection off | Never closed; nothing closed |
| Service-worker restart | State restored from session storage; limit still enforced |
| Tab-under (Balanced / Relaxed) | Tab taken back / left alone |
| Page already open | Switched to the existing tab; can be turned off |
| Pause, then resume | Nothing closed while paused; protection back afterwards |
| Per-site Strict while global is Balanced | Cross-site tab closed; clearing restores Balanced |
| Schedule limit 2 vs base unlimited | Scheduled limit enforced |
| Backup export → import; invalid file | Settings and rules restored; invalid file rejected |
| All four pages | Render without console errors |

If Playwright is not installed next to this folder, point the runner at it:

```powershell
$env:PW_MODULE = "C:\path\to\node_modules\playwright-core\index.js"; npm run test:e2e
```

### Manual test plan

Run `npm run test:site` and open **http://a.localhost:8787/**. To simulate floods, allow pop-ups for that page first (Chrome's own blocker allows one pop-up per click). Then check:

1. **Five-tab limit**: set the limit to 5 with 1 tab open → "Open 10 tabs on the same site" → 5 tabs remain; one grouped notification.
2. **Multiple windows**: 3 tabs in window 1 and 2 in window 2 → any website tab is closed; the badge shows 5.
3. **Rapid tab creation** (Balanced): "Open 10 tabs on another site" → 1 survives; a.localhost is restricted (see Settings → Exceptions).
4. **New windows**: cross-site pop-up is closed (Balanced). Same-site pop-up stays in Balanced and is closed in Strict.
5. **Payment / sign-in window**: the accounts.google.com window stays open in all modes.
6. **Pinned tabs**: pin a tab, lower the limit to 1 → nothing pinned is ever closed.
7. **Active tab**: at the limit, press Ctrl+T → the new tab is kept and you get a "limit reached" notice.
8. **Whitelist**: Allow this website (pop-up) → repeat step 3 → nothing is closed.
9. **Ctrl+click / middle-click**: Strict mode closes the cross-site link tab. Turn on Enhanced link detection, reload, repeat → kept.
10. **Legitimate downloads**: downloading a file does not open a tab, so it is unaffected. A download page opened in a new tab follows the normal rules. Use **Reopen** in the notification or the Activity log if something you wanted was closed.
11. **Browser restart**: restore a session with more tabs than the limit → all restored tabs stay.
12. **Service-worker restart**: `chrome://serviceworker-internals` → Stop the worker → open tabs → the limit still holds.
13. **Redirects**: "Open a tab that bounces b → c → d" → closed (Balanced/Strict).

---

## 6. Known limitations (Manifest V3)

- **Close, not prevent.** Chrome provides no API to veto a tab or window before it exists. Unwanted ones are closed right after creation, and the page may flash or start loading. Only block-list domains are stopped before loading.
  With *Also limit tabs I open myself* on, an excess tab is closed in about 30–60 ms (measured), and you are switched back to the tab you were on first. With it off, tabs nobody can attribute yet wait up to ~400 ms while the extension checks whether a website or you opened them.
- **Link clicks vs scripts.** Without Enhanced link detection, your own Ctrl/middle/Shift-click on a link to another site counts as "website-opened". In Strict mode, or over the limit, such tabs can be closed. Use **Reopen**, trust the site, or enable Enhanced link detection.
- **Tab-under** detection uses timing (the page leaves for another site within 2.5 s of opening a tab). A real redirect you wanted at that moment can be taken back; trust the site to stop that.
- **Focus hours** don't close tabs that are already open on a focus site; reloading them shows the "Focus time" page. Focus starts and ends within a minute of the set time.
- **Old tabs and sleeping tabs** rely on Chrome's "last used" time (`lastAccessed`, Chrome 121+). Sleeping a tab reloads it when you return to it.
- **Settings lock** is not security: anyone who can open `chrome://extensions` can remove the extension, unless an administrator policy prevents it. A forgotten PIN means reinstalling.
- **Sync** needs Chrome sync to be on. Chrome sync allows about 100 KB, so very large rule lists can't be synced (you get a message).
- **Hindi** covers the interface and notifications; a few rare messages and stored log reasons from before 1.2 may stay in English.
- Payment pages of **individual banks** (3-D Secure) can't all be listed. Trust your bank's domain if its window is closed in Strict/Balanced.
- "Same site" uses a built-in suffix list rather than the full Public Suffix List, so rare suffixes fall back to "last two labels".
- During the first 20 seconds of a browser session, tabs without a website opener are treated as restored and kept.
- Incognito windows are covered only if you allow the extension in incognito (`chrome://extensions` → Details).
- It does not detect advertisements by content. It acts only on behaviour (new windows, floods, redirects) and your rules.

---

## 7. Project structure

```text
tabshield/
├── manifest.json            MV3 manifest (minimal permissions)
├── managed_schema.json      Chrome policy schema (made by tools/make-schema.mjs)
├── background.js            service worker: registers listeners, routes messages
├── rules/
│   ├── tab-manager.js       the Guard: serialized event queue, tracking, decisions, UI API
│   ├── limit-policy.js      pure global-limit admission planner
│   ├── protection-engine.js pure mode/flood/redirect decisions
│   ├── window-manager.js    new-window detection and closing
│   ├── whitelist-manager.js website rules, restrictions, DNR block rules
│   ├── statistics.js        counters + activity log (batched writes)
│   ├── notifier.js          grouped, throttled notifications with action buttons
│   ├── click-intent.js      optional enhanced link detection (background side)
│   ├── storage-manager.js   chrome.storage wrapper
│   ├── defaults.js          default settings, validation, mode thresholds
│   └── domain.js            URL / domain / site helpers
│   ├── schedule.js          pure tab-limit schedule
│   ├── backup.js            pure export/import format
│   ├── focus.js             pure focus hours (+ DNR rules)
│   ├── profiles.js          pure profiles (built-in + yours)
│   ├── saved.js             pure "Saved for later" list
│   ├── tab-care.js          pure sleeping / old tab selection
│   ├── summary.js           pure weekly summary
│   ├── lock.js              PIN hashing (Web Crypto)
│   ├── sync.js              chrome.storage.sync packing (pure) + glue
│   ├── context-menu.js      right-click menu
│   ├── i18n.js, i18n-hi.js  languages (English source, Hindi dictionary)
│   ├── policy.js            pure administrator policy (chrome.storage.managed)
│   ├── site-time.js         pure time spent + daily time limits
│   ├── site-blocks.js       pure categories + allow-list (+ DNR rules)
│   ├── sessions.js          pure saved windows
│   ├── csv.js               pure activity log -> CSV
├── content/click-intent.js  optional content script (only when enabled)
├── ui/                      shared theme (light/dark), components, helpers
├── popup.*  dashboard.*  settings.*  activity.*  blocked.* (focus / blocked page)
├── _locales/en, _locales/hi extension name and description
├── icons/                   generated by tools/make-icons.mjs
├── tests/unit/              Node unit tests
├── tests/e2e/               Playwright end-to-end tests
├── tests/manual/serve.mjs   offline test site for manual checks
├── tools/                   icon generator, ZIP packager
├── AGENTS.md / CLAUDE.md    rules for AI coding agents
├── USER-GUIDE.md            step-by-step guide for users
└── SETUP.md                 setup on another computer
```

Build the ZIP: `npm run package` → `dist/tabshield-1.3.0.zip`.
