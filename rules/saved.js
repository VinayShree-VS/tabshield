// "Saved for later": links closed by the tab limit (or closed as old tabs, or saved
// from the right-click menu) are kept in a list so you never lose them.
// Newest first. Pure, unit-tested.

import { isWebUrl, siteOf, urlWithoutHash } from './domain.js';

export const MAX_SAVED = 100;
export const SAVED_REASONS = ['limit', 'old', 'menu', 'oldest', 'duplicate'];
/** Only links saved this recently are offered when a tab slot frees up. */
export const QUEUE_MAX_AGE_MS = 12 * 3600 * 1000;

function id(now) {
  return now.toString(36) + Math.random().toString(36).slice(2, 7);
}

export function sanitizeSaved(list) {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    if (!x || !isWebUrl(x.url) || out.some((o) => o.url === x.url)) continue;
    out.push({
      id: typeof x.id === 'string' ? x.id.slice(0, 24) : id(Date.now()),
      url: String(x.url).slice(0, 2048),
      title: typeof x.title === 'string' ? x.title.slice(0, 200) : '',
      site: siteOf(x.url),
      reason: SAVED_REASONS.includes(x.reason) ? x.reason : 'limit',
      t: Number.isFinite(x.t) ? x.t : Date.now(),
    });
    if (out.length >= MAX_SAVED) break;
  }
  return out;
}

/** Add a link (same address saved again moves to the top). Returns a new list. */
export function addSaved(list, { url, title = '', reason = 'limit' }, now = Date.now()) {
  if (!isWebUrl(url)) return list || [];
  const key = urlWithoutHash(url);
  const rest = (list || []).filter((x) => urlWithoutHash(x.url) !== key);
  const item = {
    id: id(now),
    url: String(url).slice(0, 2048),
    title: String(title || '').slice(0, 200),
    site: siteOf(url),
    reason: SAVED_REASONS.includes(reason) ? reason : 'limit',
    t: now,
  };
  return [item, ...rest].slice(0, MAX_SAVED);
}

export function removeSaved(list, ids) {
  const drop = new Set(Array.isArray(ids) ? ids : [ids]);
  return (list || []).filter((x) => !drop.has(x.id));
}

/** The link that waited longest for a free slot (closed by the limit, recently). */
export function nextQueued(list, now = Date.now()) {
  const waiting = (list || []).filter((x) => x.reason === 'limit' && now - x.t <= QUEUE_MAX_AGE_MS);
  return waiting.length ? waiting[waiting.length - 1] : null;
}
