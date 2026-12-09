// Sessions: save every tab of a window under a name ("Project X"), close them,
// and open them all again later. Kept in chrome.storage.local. Pure, unit-tested.

import { isWebUrl } from './domain.js';

export const MAX_SESSIONS = 30;
export const MAX_SESSION_TABS = 100;

const newId = (now) => 's' + now.toString(36) + Math.random().toString(36).slice(2, 6);

function cleanTabs(tabs) {
  const out = [];
  for (const t of Array.isArray(tabs) ? tabs : []) {
    if (!t || !isWebUrl(t.url)) continue;
    out.push({ url: String(t.url).slice(0, 2048), title: typeof t.title === 'string' ? t.title.slice(0, 200) : '', pinned: !!t.pinned });
    if (out.length >= MAX_SESSION_TABS) break;
  }
  return out;
}

export function sanitizeSessions(list) {
  const out = [];
  for (const s of Array.isArray(list) ? list : []) {
    if (!s || typeof s !== 'object') continue;
    const name = String(s.name || '').trim().slice(0, 40);
    const tabs = cleanTabs(s.tabs);
    if (!name || !tabs.length) continue;
    out.push({ id: typeof s.id === 'string' && s.id ? s.id.slice(0, 24) : newId(Date.now()), name, t: Number.isFinite(s.t) ? s.t : Date.now(), tabs });
    if (out.length >= MAX_SESSIONS) break;
  }
  return out;
}

/** Add a session (newest first). A session with the same name is replaced. Throws on bad input. */
export function addSession(list, { name, tabs }, now = Date.now()) {
  const clean = String(name || '').trim().slice(0, 40);
  if (!clean) throw new Error('Enter a name for the session.');
  const kept = cleanTabs(tabs);
  if (!kept.length) throw new Error('This window has no web pages to save.');
  const rest = sanitizeSessions(list).filter((s) => s.name.toLowerCase() !== clean.toLowerCase());
  if (rest.length >= MAX_SESSIONS) throw new Error(`You can keep up to ${MAX_SESSIONS} sessions. Delete one first.`);
  const session = { id: newId(now), name: clean, t: now, tabs: kept };
  return { list: [session, ...rest], session };
}

export function removeSession(list, id) {
  return sanitizeSessions(list).filter((s) => s.id !== id);
}
