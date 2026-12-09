// Sync across computers with chrome.storage.sync (your Google account, when you
// are signed in to Chrome with sync on). Off by default.
//
// What syncs: settings, website rules and your own profiles. Never statistics,
// the activity log, saved links, the PIN lock or site access for link detection.
//
// chrome.storage.sync allows ~8 KB per item and ~100 KB in total, so the data is
// written as JSON split into chunks: stg_meta + stg_c0, stg_c1, …
// Everything above "Chrome glue" is pure and unit-tested.

import { sanitizeSettings } from './defaults.js';
import { sanitizeRule, MAX_RULES } from './whitelist-manager.js';
import { sanitizeProfiles } from './profiles.js';

export const SYNC_VERSION = 1;
export const META_KEY = 'stg_meta';
export const CHUNK_PREFIX = 'stg_c';
const CHUNK_CHARS = 3000; // ≤ ~6 KB serialised even if every character needs escaping
const MAX_TOTAL_BYTES = 95000;

/** Settings fields that stay on each computer. */
const LOCAL_ONLY = ['syncSettings', 'enhancedClickDetection'];

export function syncableSettings(settings) {
  const out = { ...settings };
  for (const k of LOCAL_ONLY) delete out[k];
  return out;
}

/** Small stable hash (djb2) to tell whether anything changed. */
export function hashString(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function payloadOf(settings, rules, profiles) {
  return JSON.stringify({ settings: syncableSettings(settings), rules, profiles });
}

/**
 * Split the data into storage.sync items. Throws a readable error when it is too
 * big for Chrome sync (thousands of rules).
 */
export function packSync({ settings, rules, profiles, device, now = Date.now() }) {
  const payload = payloadOf(settings, rules, profiles);
  const chunks = [];
  for (let i = 0; i < payload.length; i += CHUNK_CHARS) chunks.push(payload.slice(i, i + CHUNK_CHARS));
  const items = {};
  let bytes = 0;
  chunks.forEach((c, i) => {
    items[CHUNK_PREFIX + i] = c;
    bytes += new TextEncoder().encode(JSON.stringify(c)).length + (CHUNK_PREFIX + i).length;
  });
  if (bytes > MAX_TOTAL_BYTES) throw new Error('Too many website rules to sync (Chrome sync allows about 100 KB). Remove some rules.');
  const hash = hashString(payload);
  items[META_KEY] = { v: SYNC_VERSION, device, updatedAt: now, chunks: chunks.length, hash };
  return { items, hash, chunkCount: chunks.length };
}

/** Rebuild and sanitise synced data. Returns null when it is missing or incomplete. */
export function unpackSync(all) {
  const meta = all && all[META_KEY];
  if (!meta || meta.v !== SYNC_VERSION || !Number.isInteger(meta.chunks) || meta.chunks < 1) return null;
  let payload = '';
  for (let i = 0; i < meta.chunks; i++) {
    const c = all[CHUNK_PREFIX + i];
    if (typeof c !== 'string') return null; // still arriving
    payload += c;
  }
  if (hashString(payload) !== meta.hash) return null; // half-written
  let data;
  try {
    data = JSON.parse(payload);
  } catch {
    return null;
  }
  const rules = (Array.isArray(data.rules) ? data.rules : [])
    .slice(0, MAX_RULES)
    .map((r) => sanitizeRule(r))
    .filter(Boolean);
  return { meta, hash: meta.hash, settings: sanitizeSettings(data.settings), rules, profiles: sanitizeProfiles(data.profiles) };
}

// ---- Chrome glue ---------------------------------------------------------------

export async function readSync() {
  try {
    return unpackSync(await chrome.storage.sync.get(null));
  } catch {
    return null;
  }
}

/** Write the packed items and delete chunks left over from a bigger earlier version. */
export async function writeSync(packed) {
  await chrome.storage.sync.set(packed.items);
  const all = await chrome.storage.sync.get(null);
  const stale = Object.keys(all).filter((k) => k.startsWith(CHUNK_PREFIX) && Number(k.slice(CHUNK_PREFIX.length)) >= packed.chunkCount);
  if (stale.length) await chrome.storage.sync.remove(stale);
}
