# TabShield — User Guide

Step-by-step instructions for using TabShield in Chrome. No technical knowledge needed.

---

## 1. Install it (one time)

1. Unzip **`tabshield-1.3.0.zip`** into a folder you will keep, for example
   `C:\Extensions\tabshield`. Don't delete or move this folder later: Chrome loads the extension from it.
   Already installed under the old name (Smart Tab Guard)? Keep your existing folder and unzip the new version over it — moving to a new folder would start with empty settings.
2. Open Chrome and type **`chrome://extensions`** in the address bar, then press Enter.
3. Turn on **Developer mode** (switch at the top-right).
4. Click **Load unpacked**.
5. Select the folder from step 1 (the one that contains `manifest.json`) and click **Select Folder**.
6. A welcome page opens. TabShield is now active.

**Pin it to the toolbar** so you can always see it:

7. Click the **puzzle-piece icon** at the top-right of Chrome.
8. Click the **pin** next to **TabShield**.

The shield icon now shows a number: how many tabs you have open.

| Badge | Meaning |
|---|---|
| Green number | Below your tab limit |
| Amber number | Exactly at your limit; new website tabs will be closed |
| Red number | Above your limit (your own tabs are kept) |
| `II` | Protection is paused |
| `OFF` | Protection is switched off |

---

## 2. The pop-up (click the shield icon)

| Part | What it does |
|---|---|
| **Switch at the top** | Turns protection on or off. |
| **Last closed … Reopen** | Appears for 10 minutes after something was closed. One click brings it back. |
| **Current tabs 4 / 5** | Your tabs across *all* windows, and your limit. |
| **Pause protection: 5 min / 15 min / 1 hour** | Lets everything open freely for a while, then protection turns back on by itself. |
| **Blocked today** | How many tabs and windows were stopped today. |
| **Tab limit** | Pick 3, 5, 10, 15, 20 or Unlimited, or type your own number and press **Set**. |
| **Protection mode** | Strict, Balanced or Relaxed (see section 3). |
| **This website** | Allow the site you are on, lift a restriction, or give it its own mode. |
| **Dashboard / Activity / Settings** | Open the full pages. |
| **↻ (bottom-right)** | Reset today's counters. |

---

## 3. Choose a protection mode

| Mode | Use it when |
|---|---|
| **Strict** | You visit streaming, movie or download sites a lot. Every new window a website opens is closed, and so are tabs it opens on other sites, unless you allow the site. |
| **Balanced** (default) | Everyday browsing. Closes suspicious pop-up windows, floods of tabs, redirect chains and tab-unders. Normal links work. |
| **Relaxed** | You only want the tab limit. Only the limit and your block list apply. |

**Best of both: give risky sites their own mode.**

1. Open the streaming site.
2. Click the shield icon.
3. At the bottom of the **This website** card, set **Protection mode for this site** to **Strict**.

Now that site is Strict while everything else stays Balanced. Choose **Global (default)** to undo it.

---

## 4. Set your tab limit

1. Click the shield icon.
2. Under **Tab limit**, click a number, or type one into **Custom** and press **Set**.

How the limit works:
- It counts tabs in **all** your Chrome windows together.
- When the limit is full, new tabs opened **by websites** are closed straight away. The newest go first.
- Tabs you already have are **never** closed, even if you lower the limit.
- Tabs **you** open (Ctrl+T, bookmarks, typing an address) are kept, and you get a "limit reached" notice. To make the limit apply to your own tabs too, turn on **Settings → Global tab limit → Also limit tabs I open myself**.
- **Pinned tabs** are never closed. Right-click a tab and choose **Pin** to protect it.

### Different limit at different times (schedule)

1. Open **Settings → Tab-limit schedule**.
2. Turn on **Use a schedule**.
3. Click the **days**, set **From** and **Until**, and choose the **Tab limit then**.

Example: Mon–Fri, 09:00–18:00, 5 tabs. In the evening your normal limit applies again. If **Until** is earlier than **From**, the schedule runs overnight.

---

## 5. Allow a website you trust

**Quick way, from the pop-up:**

1. Open the website.
2. Click the shield icon.
3. In **This website**, pick **For 1 hour**, **For 24 hours** or **Always**.
4. Click **Allow this website**.

**Keyboard:** press **Alt+Shift+A** on any website to allow it for 1 hour.

**Full control (Settings → Website rules):**

1. Type the domain, for example `youtube.com`.
2. Set **Type** to **Trusted**.
3. Tick what it may do: **May open tabs**, **May open windows**, and **Ignore global limit** if needed.
4. Choose a **Duration**.
5. Click **Add rule**.

---

## 6. Block a website

**From Settings:**

1. Open **Settings → Website rules**.
2. Type the domain, for example `badads.com`.
3. Set **Type** to **Blocked**.
4. Choose a **Duration** (Always, 1 hour, 24 hours or 7 days).
5. Click **Add rule**, then **Block** to confirm.

**From the Activity log:** click the red **Block** button next to any closed tab.

**From the Dashboard:** the **Suggested blocks** card lists sites that unwanted tabs kept going to. Click **Block**, or **Block all suggested**.

A blocked site:
- cannot load at all, even if you type its address yourself;
- has every tab or window it opens closed;
- has every tab or window that goes to it closed.

Tips:
- Block the **ad domain**, not the streaming site itself, or you won't be able to watch there. The **Address** column in the Activity log shows where the ad tab was going.
- To **unblock**, go to Settings → Website rules and click **✕** next to the rule.

---

## 7. Limit how many tabs one site may have

1. Open **Settings → Website rules**.
2. Type the domain.
3. Set **Type** to **Custom**.
4. Enter **Max open tabs**, for example `3`.
5. Click **Add rule**.

That site can never have more than 3 tabs it opened at the same time.

---

## 8. If something you wanted was closed

Use any of these:
- Click **Reopen** in the notification.
- Click **Reopen** in the pop-up's **Last closed** bar.
- Open **Activity log** and click **↺** next to the entry.

To stop it happening again, allow the site (section 5) or press **Alt+Shift+P** to pause protection for 15 minutes.

**Ctrl+click or middle-click links being closed in Strict mode?** Chrome can't tell your click from an ad script. Fix it:

1. Open **Settings → Website protection**.
2. Next to **Enhanced link detection**, click **Grant access & enable** and accept Chrome's prompt.
3. Reload your open pages.

---

## 9. Other protections (on by default)

| Protection | What you'll notice |
|---|---|
| **Tab-under protection** | A site opens your video in a new tab and sends the tab you were on to an ad. Your tab comes straight back to where you were. |
| **Switch to already-open pages** | A site opens a page you already have open. Chrome switches to your existing tab instead of opening a copy. |
| **Flood protection** | A site opens many tabs at once. Only the first is kept, and the site is restricted for 10 minutes. |
| **Redirect protection** | A new tab bounces through several sites. It is closed. |
| **Sign-in and payment windows** | Google, Microsoft, Apple, PayPal, Stripe, Razorpay, Paytm and similar windows are always allowed. |

Each one can be turned off in **Settings → Website protection**.

---

## 10. Keyboard shortcuts

| Keys | Action |
|---|---|
| **Alt+Shift+G** | Open the TabShield pop-up |
| **Alt+Shift+P** | Pause protection for 15 minutes (press again to resume) |
| **Alt+Shift+A** | Allow the current website for 1 hour |
| **Alt+Shift+S** | Search your open tabs |

To change them, go to **Settings → Keyboard shortcuts → Change shortcuts**, or open `chrome://extensions/shortcuts`.

---

## 11. Dashboard and Activity log

**Dashboard** (pop-up → Dashboard):
- today's numbers;
- a **7-day chart** (hover a bar for details);
- recent activity;
- your protection settings at a glance;
- tabs per window;
- the sites causing the most trouble;
- **Suggested blocks**.

**Activity log** (pop-up → Activity):
- every closed or kept tab, with time, address, which site opened it, and why;
- filters (Tabs, Windows, Tab limit, Sites) and a search box;
- per entry: **↺** Reopen, **Trust** the site that opened it, **Block** where it was going;
- **Clear log** to delete everything.

---

## 12. Move your settings to another computer

1. On the old computer, go to **Settings → Backup → Export to file**. A `.json` file is saved to your Downloads folder.
2. Install TabShield on the new computer (section 1).
3. Go to **Settings → Backup → Import from file…** and pick the file.
4. Tick **Replace my current rules** if you don't want the two sets merged.

Backups contain settings and website rules only, never your history or the activity log.

---

## 13. Privacy

- Nothing leaves your computer. There is no account, no server and no tracking.
- Settings, rules, statistics and the log are stored only in your Chrome profile.
- In **Settings → Privacy** you can store only site names instead of full addresses, or turn the log off.
- Uninstalling the extension deletes all of its data.

---

## 14. Updating or removing

**Update** to a newer version:
1. Replace the files in your extension folder with the new ones.
2. Open `chrome://extensions`.
3. Click the **↻ reload** arrow on the TabShield card.

Your settings are kept.

**Remove:** go to `chrome://extensions`, then TabShield → **Remove**.

---

## 15. New in version 1.2

### Saved for later
When the tab limit closes a link, it is not lost: the pop-up shows **Saved for later**. Click **Open** to open it (this one ignores the limit), or **✕** to drop it. When you close a tab and there is room again, you get a notification **"A tab slot is free"** with an **Open** button. To open it automatically instead: **Settings → Tab limit → When you close a tab → Open it automatically**.

### Warning before the limit
The number on the shield turns **orange** when one tab is left and **red** when the limit is full. Turn it off in **Settings → Tab limit → Warn before the limit**.

### Limit my own tabs (in the pop-up)
The pop-up's **Tab limit** section has a switch **Limit my own tabs too**. On: Ctrl+T, bookmarks and typed addresses are also closed at the limit (and saved for later).

### Right-click menu
- On a link: **Open link in new tab (ignore tab limit)** and **Save link for later**.
- On a page: **Trust this site for 1 hour** and **Block this site** (the notification has **Undo**).
Turn the menu off in **Settings → Keyboard shortcuts & right-click menu**.

### Profiles
Pop-up → **Profile**: **Work**, **Study** or **Free** changes the limit, mode and more in one click. To make your own: set things the way you like, then **Settings → Profiles → Save current settings as a profile**. "Custom" means your settings don't match any profile. To stop using a profile, click it again in the pop-up (it shows a small ×) or press **Turn off** next to it in Settings — the settings you had before you picked a profile come back.

### Focus hours (block distracting sites at set times)
1. **Settings → Focus hours** → turn on **Use focus hours**.
2. Pick the days and **From / Until** times.
3. Add sites (or click the **Quick add** buttons, e.g. youtube.com).
During those hours the sites show a **Focus time** page. Pausing protection also pauses focus hours.

### Tabs per window
**Settings → Tab limit → Tabs per window** — for example 5 tabs in each window, on top of the total limit.

### New-tabs-per-hour for a site
**Settings → Website rules** → Type **Custom** → **Max new tabs per hour**, e.g. 10. After 10 new tabs in an hour, that site's further new tabs are closed.

### Sleeping and old tabs
- **Settings → Tab care → Sleep idle tabs**: tabs you haven't used for 30 minutes (your choice) are unloaded to save memory. They stay in the tab bar and reload when clicked. **Overview → Sleep other tabs now** does it immediately.
- **Overview → Old tabs** lists tabs unused for 7+ days (choose 1–30). **Close** or **Close all** — their links go to **Saved for later**.

### Sync across computers
**Settings → Backup & sync → Sync across computers** (on each computer, same Google account, Chrome sync on). Settings, website rules and profiles stay the same everywhere.

### Private (incognito) windows
Chrome only lets extensions into incognito if you allow it: **Settings → Private windows → Open extension details → Allow in Incognito**. Private-window addresses are never logged or saved.

### Settings lock (PIN)
**Settings → Settings lock → Set a PIN** (twice). From then on, changing anything — settings, rules, pause, profiles, "allow" buttons — asks for the PIN, and stays unlocked for 10 minutes. **Lock now** locks right away. When you set the PIN you get a **recovery code** — write it down (see *New in version 1.3*). Note: anyone who can open `chrome://extensions` can still remove the extension.

### Weekly summary
Every Monday morning a notification shows last week's numbers. **Settings → Notifications → Weekly summary → Show it now** to see it immediately.

### Hindi
**Settings → Appearance → Language → हिन्दी**. "Automatic" follows Chrome's own language.

---

## 16. New in version 1.3

Everything below is **off** until you turn it on, so nothing changes by itself after the update.

### First-run setup
Right after installing, the Overview page asks three questions: who uses the computer (*Just me*, *A child*, *Work or study*), how many tabs at most and what to do when the limit is full, and which kinds of sites to block. Choosing *A child* also takes you to set a PIN. **Skip, keep the defaults** closes it.

### Forgot your PIN? Recovery code
When you set or change the PIN, you are shown a **recovery code** like `K7QF-3MXP-9TBA` once. Write it down or click **Copy** and keep it safe. If you forget the PIN, click **Forgot PIN?** in the PIN box, type the code (capital letters, spaces and dashes don't matter) and the PIN is removed. Then set a new PIN — you get a new code.

### Block whole kinds of sites
**Settings → Block sites**: click a card — *Social media*, *Video & streaming*, *Games*, *Shopping*, *News* or *Adult content* — to block those sites at any time. Click again to allow them.

### Allow-list mode (only chosen sites open)
**Settings → Block sites → Allow-list mode**. Add the sites that may open (for example `wikipedia.org`, `khanacademy.org`); every other website shows *Not on the allow-list*. Sites you blocked stay blocked even if they are on the list.

### Daily time limits
**Settings → Time on websites**: type a site, choose minutes a day, **Add**. You get a notice 5 minutes before the time is used up; then the site is blocked until midnight. The pop-up shows how much time is left on the site you are on. Time only counts while the site is in front of you — not while you are away from the computer (unless it plays sound), and never in private windows.

### Time spent
**Settings → Time on websites → Track time spent** (or **Track time spent** on the Overview). The Overview then shows today's top sites and this week's total, and the weekly summary names the site you spent the most time on. Only site names and minutes are kept, on this computer, for 14 days.

### Close the oldest tab instead
**Settings → Tab limit → When the limit is full → Close my oldest tab instead**. When the limit is full, the new tab stays and the tab you haven't used for the longest time is closed; its link goes to *Saved for later*.

### Duplicates and tab groups
On the Overview's *Old tabs* card: **Close duplicates now** (one copy of each page stays), **Group by site** (tabs of the same site go into a named tab group) and **Ungroup all**. **Settings → Tab care → Group tabs by site automatically** does the grouping for you.

### Sessions (save a whole window)
Pop-up → **Save this window**, or Overview → *Sessions* (tick **Close the tabs** to close them too). Later click **Open** next to the session: all its tabs come back in a new window, even if that goes over your tab limit.

### Search your open tabs
Type in the search box at the top of the pop-up, or press **Alt+Shift+S**. Use the arrow keys and **Enter** to jump to a tab.

### Focus now (one click)
Pop-up → **Focus now: 25 min / 50 min** blocks your focus sites (Settings → Focus hours) right away, even outside focus hours. When the time is up you get a *Focus session done — time for a short break* notification. **Stop** ends it early.

### Quiet hours
**Settings → Notifications → Quiet hours**: no pop-up notifications between two times every day (for example 22:00–07:00). The activity log still records everything.

### Export the activity log
**Activity log → Export CSV** saves the events you see (after any filter or search) as a file for Excel or Google Sheets.

### Settings set by an administrator
At work or school, settings can be fixed by an administrator. They are greyed out and marked *Set by your administrator*.

---

## 17. Troubleshooting

| Problem | Fix |
|---|---|
| An ad page flashes before it closes | Expected: Chrome lets extensions close tabs, not stop them being created. Block the ad's domain to stop it loading at all. |
| A login or payment window was closed | Allow the site (section 5), or add your bank's domain as **Trusted**. |
| My own Ctrl+click tab was closed | Enable **Enhanced link detection** (section 8), or use Balanced mode. |
| The limit doesn't close my own new tabs | That's the default. Turn on **Also limit tabs I open myself**. |
| After restarting Chrome I have more tabs than the limit | Restored tabs are always kept on purpose. New website tabs are still limited. |
| The badge is orange | One tab left before the limit. Red means the limit is full. |
| "Settings are locked" | Enter your PIN. Forgot it? Click **Forgot PIN?** and enter your recovery code. No code (PIN set before 1.3)? Reinstall the extension. |
| A site shows "Focus time" | Focus hours are on. Change them in **Settings → Focus hours**, or pause protection. |
| A site shows "Time's up for today" | Its daily time limit is used up. It opens again after midnight, or **Settings → Time on websites → Reset today's time**. |
| A site shows "Not on the allow-list" | Allow-list mode is on. Add the site in **Settings → Block sites**, or turn allow-list mode off. |
| A setting is greyed out with "Set by your administrator" | Your organisation or a parent fixed it with a Chrome policy. Only they can change it. |
| Sync does nothing | Chrome sync must be on (Chrome menu → your profile → Sync) on both computers, with the same account. |
| The badge shows `II` | Protection is paused. Click the shield icon, then **Resume now**. |
| Shortcuts don't work | Another extension may use the same keys. Change them at `chrome://extensions/shortcuts`. |
| "Developer mode extensions" warning on start-up | Normal for extensions loaded from a folder. Click **Keep**. |
