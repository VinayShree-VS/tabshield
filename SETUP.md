# TabShield — Setup on another computer

There are two ways to share this project. Pick the one that fits:

| You want to… | Share | Follow |
|---|---|---|
| **Just use** the extension | `dist/tabshield-1.3.0.zip` | Part A (5 minutes, nothing to install) |
| **Develop / test / rebuild** it | The whole project folder (or a Git repository) | Part B |

---

## Part A — Use the extension (any Windows, macOS or Linux computer)

**Requirements:** Google Chrome 121 or newer. Edge, Brave, Opera and Vivaldi also work.

1. Copy `tabshield-1.3.0.zip` to the computer (USB, email, shared drive…).
2. Right-click it → **Extract All…** → extract to a permanent folder, for example
   - Windows: `C:\Extensions\tabshield`
   - macOS / Linux: `~/Extensions/tabshield`

   Chrome loads the extension from this folder every time, so don't delete it or leave it in Downloads.
3. Open Chrome and go to **`chrome://extensions`**.
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
4. Turn on **Developer mode** (top-right switch; in Edge it's in the left sidebar).
5. Click **Load unpacked** and select the extracted folder, the one that contains `manifest.json`.
6. Pin it: puzzle-piece icon → pin **TabShield**.
7. Optional: bring your settings over. Either turn on **Settings → Backup & sync → Sync across computers** on both computers (same Google account, Chrome sync on), or on the old computer go to **Settings → Backup → Export to file** and on the new one **Import from file…**.

Done. See `USER-GUIDE.md` for how to use it.

> **Work or school computers:** if *Developer mode* is greyed out, your administrator blocks unpacked extensions with a policy. Ask IT to allow it, or publish the extension privately through the Chrome Web Store (Part C).

---

## Part B — Development setup

### B1. Requirements

| Tool | Version | Needed for |
|---|---|---|
| Google Chrome | 121+ | Running the extension |
| Node.js | 20 or newer (tested on 24) | Unit tests, e2e tests, icon generator, test site |
| npm | comes with Node | Installing the e2e test tool |
| PowerShell | Windows PowerShell 5.1+ or PowerShell 7 | `npm run package` (builds the ZIP) |
| Git | any | Optional, for version control |

Install Node.js from https://nodejs.org (LTS). Check it in a terminal:

```bash
node --version    # v20.x or newer
npm --version
```

### B2. Get the project

**From a folder or ZIP of the project:** copy the whole project folder, but leave out `node_modules/` and `dist/` (they are rebuilt).

**From Git:**

```bash
git clone <your-repository-url> tabshield
cd tabshield
```

### B3. Install the test tool (once)

The extension itself has **no dependencies**. Only the end-to-end tests need Playwright:

```bash
cd tabshield
npm install                               # installs playwright-core (dev only)
npx playwright-core install chromium      # downloads the Chromium used by the tests (~150 MB)
```

If you skip this, everything except `npm run test:e2e` still works.

### B4. Load it in Chrome while developing

1. Go to `chrome://extensions`, turn on Developer mode, click **Load unpacked**, and select the project folder (the one with `manifest.json`).
2. After every code change, click **↻ reload** on the extension's card. Reload any open pages that use the optional content script too.
3. To see background logs and errors: on the extension card, click **service worker** → Console. In that console, `self.__tabShield` is the running Guard object.

### B5. Commands

```bash
npm test             # unit tests (Node's built-in runner, no install needed)
npm run test:e2e     # end-to-end: real Chromium + the extension + local test sites
npm run test:site    # manual test site at http://a.localhost:8787/ (Ctrl+C to stop)
npm run icons        # regenerate icons/*.png
npm run package      # build dist/tabshield-<version>.zip (needs PowerShell)
```

All tests should pass: **79 unit tests** and **132 end-to-end checks**. A few e2e checks measure timing (for example "closes within 150 ms"); on a busy computer one of them can fail once — run the suite again.

E2E options:
- `SHOTS=<folder>` saves light and dark screenshots of every page.
- `PW_MODULE=<path to playwright-core/index.js>` uses a Playwright installed somewhere else.

```powershell
# Windows PowerShell
$env:SHOTS = "C:\temp\shots"; npm run test:e2e
```

```bash
# macOS / Linux
SHOTS=/tmp/shots npm run test:e2e
```

**Building the ZIP on macOS / Linux** (no PowerShell), from the project folder:

```bash
mkdir -p dist && zip -r dist/tabshield-1.3.0.zip manifest.json background.js \
  popup.* dashboard.* settings.* activity.* blocked.* rules content ui icons _locales README.md USER-GUIDE.md
```

### B6. Manual test site

`npm run test:site` serves a page with buttons for every scenario: tab floods, pop-ups, sign-in window, redirect chain, tab-under. `a.localhost`, `b.localhost`… all point to your own computer but count as different websites, so it works offline.

To simulate floods, allow pop-ups for `a.localhost:8787` in Chrome first: click the pop-up icon in the address bar → **Always allow**.

### B7. Project layout

See `README.md` §7 for the full tree. AI coding agents should read `AGENTS.md` first (`CLAUDE.md` points to it).

---

## Part C — Publishing (optional)

To install on many computers without Developer mode, publish through the Chrome Web Store (a one-time developer fee):

1. Run `npm run package` to build `dist/tabshield-<version>.zip`. Its file paths use forward slashes, as the store requires.
2. Go to https://chrome.google.com/webstore/devconsole → **New item** → upload the ZIP.
3. Choose **Private** (only your Google Workspace domain) or **Unlisted** (anyone with the link).
4. Fill in the privacy section. The extension collects no user data, and README §3 explains every permission.

---

## Troubleshooting setup

| Problem | Fix |
|---|---|
| "Manifest file is missing or unreadable" | You selected the wrong folder. Select the one that directly contains `manifest.json`. |
| `npm test` says "Cannot find module" | Run it from inside the project folder. You need Node 20+. |
| `npm run test:e2e`: "Playwright not found" | Run `npm install` and `npx playwright-core install chromium`, or set `PW_MODULE`. |
| E2E fails to start Chromium | Re-run `npx playwright-core install chromium`. Close other test runs. |
| `a.localhost` does not open | Use Chrome (it resolves `*.localhost` itself), and make sure `npm run test:site` is running. |
| `npm run package` fails on macOS/Linux | Use the `zip` command in B5. |
| Execution-policy error on Windows | The script already uses `-ExecutionPolicy Bypass`. Run it from `npm run package`, not by double-clicking. |
