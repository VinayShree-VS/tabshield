# TabShield — rules for AI coding agents

Chrome extension, **Manifest V3**, plain JavaScript (ES modules), no build step, no runtime
dependencies. It enforces a global tab limit across all windows and closes unwanted
tabs/windows that websites open (pop-ups, floods, redirect chains, tab-unders).
Everything runs locally; nothing is ever sent to a server.

Read this file fully before changing code. Humans: see `README.md`, `USER-GUIDE.md`, `SETUP.md`.

## 1. Before you change anything

1. Read `README.md` §2 (how it works) and §6 (known limitations).
2. Read the module you will touch **and** its unit tests in `tests/unit/`.
3. Make the smallest correct change. Keep decision logic **pure** (see §3).
4. Verify (§6). Do not report a feature as working unless a test or a real run shows it.

## 2. Architecture

```text
background.js            service worker entry: registers ALL listeners synchronously at top level
rules/tab-manager.js     Guard class: serialized event queue, tracking state, Chrome glue, UI API
rules/limit-policy.js    PURE  global-limit admission planner (planAdmission)
rules/protection-engine.js PURE  mode decisions (evaluateTarget), BurstTracker, assessRedirects, isTabUnder
rules/schedule.js        PURE  time-based limit (isScheduleActive, effectiveLimit)
rules/backup.js          PURE  export/import format (buildBackup, parseBackup, mergeRules)
rules/whitelist-manager.js PURE rules + matching + restrictions + DNR rule building; syncDnrRules is the only Chrome call
rules/domain.js          PURE  URL / host / site (eTLD+1 approximation) helpers
rules/defaults.js        PURE  DEFAULT_SETTINGS, sanitizeSettings, patchSettings, MODE_POLICY, AUTH_PAYMENT_DOMAINS
rules/window-manager.js  new-window detection (WindowTracker) + closeWebsiteWindow
rules/statistics.js      counters, 30-day history, activity log (batched writes)
rules/notifier.js        grouped/throttled notifications with button actions
rules/click-intent.js    optional enhanced link detection (permission + content-script registration)
rules/storage-manager.js chrome.storage wrapper
rules/focus.js           PURE  focus hours: sanitizeFocus, isFocusActive, buildFocusDnrRules (ids from 100000)
rules/profiles.js        PURE  built-in + custom profiles (patch over PROFILE fields), matchingProfileId
rules/saved.js           PURE  "Saved for later" list (addSaved, nextQueued)
rules/tab-care.js        PURE  findSleepCandidates, findOldTabs (tab.lastAccessed)
rules/summary.js         PURE  weekly summary + weeklyDue
rules/lock.js            PURE+WebCrypto  PIN hash/verify, lockout
rules/sync.js            chrome.storage.sync: packSync/unpackSync are PURE; readSync/writeSync are glue
rules/context-menu.js    right-click menu (setupMenus)
rules/i18n.js, i18n-hi.js PURE  t(lang, text, ...args) + translateText (templates with {0})
rules/policy.js          PURE  administrator policy: policyPatch(managed), policyKeys, applyPolicy, isPolicyControlled
rules/site-time.js       PURE  time spent per host per day (addUsage, usedToday, topSites, totals) + daily limits (overLimit, minutesLeft)
rules/site-blocks.js     PURE  CATEGORIES, allow-list; DNR rules: categories 110000+, used-up time 120000, allow-list 130000+
rules/sessions.js        PURE  saved windows (addSession, removeSession, sanitizeSessions)
rules/csv.js             PURE  activity log -> CSV (formula-injection safe)
managed_schema.json      Chrome policy schema; regenerate with `node tools/make-schema.mjs` after adding a setting
ui/i18n-dom.js           translates pages in place (MutationObserver); tr() for strings in code
ui/components.js         own dropdown, time picker, number stepper, search field, tooltip; auto-enhances
                         every <select>, time/number/search input (native element stays hidden as the
                         source of truth: keep reading .value and listening to change). data-native opts out.
blocked.*                page shown when focus hours / the block list stop a site (onErrorOccurred)
_locales/                extension name + description (en, hi)
content/click-intent.js  optional content script (only registered when the user grants access)
ui/                      theme.css (tokens, light+dark), theme-boot.js, ui.js (helpers, icons, send())
popup.* dashboard.* settings.* activity.*   UI pages (no framework)
tests/unit/              node --test, pure modules only
tests/e2e/run-e2e.mjs    Playwright: real Chromium + the real extension + local *.localhost sites
tests/manual/serve.mjs   manual test site (http://a.localhost:8787/)
tools/                   make-icons.mjs, package.ps1
```

Data flow: Chrome event → `Guard.on*()` → `run()` queue → pure policy decides → Guard closes
tabs / updates storage → UI pages re-read via `send('getState')` and `chrome.storage.onChanged`.

UI pages never mutate state directly. They call `send(type, payload)` (ui/ui.js) →
`Guard.handleMessage()`. Add new UI actions there; mutating actions go through `this.run()`.

## 3. Invariants — do not break these

- **Listeners at top level.** Every `chrome.*.addListener` lives in `background.js`, registered
  synchronously, or Chrome can't wake the worker for it.
- **One serialized queue.** All event handling goes through `Guard.run()` / `Guard.fire()`.
  Never decide from a stale snapshot; take `this.snapshot()` inside the task.
- **Only close, never create.** The guard creates a tab only for an explicit user action
  (Reopen, opening a saved link, the "Open link (ignore limit)" menu, or "Saved for later" auto-open
  when a slot is free — all registered with an allow token so the limit admits them). It navigates a
  tab only to undo a tab-under (once per opener event) or to show blocked.html after
  ERR_BLOCKED_BY_CLIENT on a host our own rules block. Anything else risks infinite loops.
- **Auto-open only on a real free slot:** `offerFreeSlot()` runs only when a counted tab is closed
  by someone other than the guard (`closing` set) and the count is below the limit.
- **Settings lock:** `handleMessage` throws `LOCKED` for every non-read-only request while locked;
  commands, menu clicks and notification buttons check `isLocked()` too. ui.js `send()` asks for
  the PIN and retries once. New mutating features must not bypass this.
- **Private windows:** never log or save URLs from incognito tabs (`meta.incognito`), never open
  extension pages in them, and never switch duplicates across normal/private windows.
- **Sync:** only settings (minus `syncSettings`, `enhancedClickDetection`), rules and custom profiles.
  Uploads are skipped when the payload hash equals `syncState.lastHash` (prevents ping-pong).
- **Translations:** write UI text in English; add the Hindi to `rules/i18n-hi.js` with the exact
  English as key. Sentences with numbers use `{0}` templates; build them in code with the same
  wording (or `tr()`), otherwise they stay English. Mark URLs/domains `data-no-i18n`.
- **Existing tabs are never closed by the limit.** Only PENDING new tabs, decided in tab-id
  order. Lowering the limit must not close tabs (`limit-policy.js`).
- **Fast path:** with `enforceOnUserTabs` on, `canDecideNow()` classifies a new tab immediately (no 400 ms wait) so an excess tab closes in ~30–60 ms. Keep its exemptions (startup grace, pinned, trusted bypass-limit opener). `returnToPreviousTab()` runs before closing a foreground tab. An e2e check asserts < 150 ms.
- **Never auto-close:** pinned tabs; the active tab (unless it is < 5 s old and website-opened);
  tabs the user opened (unless `enforceOnUserTabs`); restored tabs; reopened tabs.
- **Pure logic stays pure.** Files marked PURE above must not reference `chrome` at module top
  level and must stay importable by Node for tests.
- **Settings shape:** every new setting goes in `DEFAULT_SETTINGS` *and* `sanitizeSettings`
  (nested objects also in `patchSettings`). Stored data is untrusted — always sanitise.
- **`effective()` vs `settings`:** use `this.effective()` for anything that depends on
  pause or schedule (enabled flag, tab limit). Use `this.settings` for raw preferences.
- **Per-site mode:** use `this.modeFor(sourceRule)`, not `settings.mode`, when deciding about
  tabs/windows a site opened.
- **Domain matching** only via `hostMatchesDomain` / `matchRule`. Never substring matching.
- **Privacy:** no network requests, no remote code, no analytics, CSP `script-src 'self'`.
  Don't add permissions casually; every permission must be explained in README §3.
- **UI:** colours only from CSS variables in `ui/theme.css` (light and dark must both work);
  every page handles loading, empty and error states; escape all dynamic text with `escapeHtml`.
- **Honesty:** Chrome cannot veto a tab before creation. Don't claim otherwise in UI or docs.

## 4. MV3 / tooling gotchas (learned the hard way)

- `import()` is **not allowed** inside a service worker. Use static imports only.
- Timers (`setTimeout`) die with the worker. Anything time-critical must also be recovered
  in `reconcile()` (see the stale `pending` / `waiting` handling) or use `chrome.alarms`.
- `chrome.storage.session` survives worker restarts but not browser restarts. Tracking state
  lives there; user data lives in `chrome.storage.local`.
- Chrome's own pop-up blocker allows ONE `window.open` per click. The e2e suite launches
  Chromium with `--disable-popup-blocking` to simulate ad floods.
- `*.localhost` hosts resolve to 127.0.0.1 and are distinct "sites" — use them for tests.
- When scripting edits with JS `String.prototype.replace`, `$$` in the replacement becomes `$`
  (special pattern). Use a function replacement or the Edit tool.
- Windows PowerShell 5.1 `Compress-Archive` writes backslash paths; `tools/package.ps1`
  uses `ZipFile` with forward slashes — keep it that way.

## 5. Adding a feature (checklist)

1. Pure decision → `rules/*.js` pure module + unit test in `tests/unit/`.
2. Setting → `defaults.js` (DEFAULT_SETTINGS, sanitizeSettings, patchSettings if nested).
3. Chrome glue → `Guard` in `tab-manager.js`; listener (if new event) in `background.js`.
4. UI → page `.html/.js/.css`; use `data-setting="path"` for simple toggles in Settings.
   Add Hindi for new text in `rules/i18n-hi.js`. Mutating requests are PIN-gated automatically.
5. Activity log action → label in `dashboard.js` `ACTION_META` and `activity.js` `ACTIONS`.
6. E2E scenario → `tests/e2e/run-e2e.mjs`.
7. Docs → `README.md` (feature + limitations), `USER-GUIDE.md` (how to use it).
8. Bump `version` in `manifest.json` and `package.json`.

## 6. Verification (all must pass)

```bash
npm test                 # unit tests (Node 20+)
npm run test:e2e         # real Chromium with the extension (needs playwright-core + its Chromium)
npm run package          # builds dist/tabshield-<version>.zip (Windows PowerShell)
```

If `playwright-core` isn't installed locally, set `PW_MODULE` to its `index.js`.
For UI changes also look at screenshots: `SHOTS=<folder> npm run test:e2e` writes light/dark
screenshots of every page.

## Blocking priorities (declarativeNetRequest)

Block list, focus sites, categories and used-up time limits are all priority 5 (`BLOCK_PRIORITY`).
Allow-list mode adds an allow rule (3) for the listed sites and a block-everything rule (2).
Keep new block rules at 5 so a blocked site is never let through by the allow-list.
`Guard.blockReasonFor(host)` must list the reasons in the same order; `blocked.js` shows the matching text.

## New settings

Every new setting must default to *off* (existing users see no change), be sanitised in `defaults.js`
(nested objects merged in `patchSettings`), get a policy entry (regenerate `managed_schema.json`),
and be reset in the e2e `reset()`.

