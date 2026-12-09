// Profiles: switch several settings at once (Work, Study, Free, or your own).
// A profile is a partial settings patch over PROFILE fields only. Pure, unit-tested.

import { makeId } from './whitelist-manager.js';

export const MAX_PROFILES = 20;

/** The settings a profile controls. Nested fields are written as { focus: { enabled } }. */
export const BUILTIN_PROFILES = Object.freeze([
  {
    id: 'work',
    name: 'Work',
    builtin: true,
    patch: { tabLimit: 8, windowTabLimit: 0, mode: 'strict', enforceOnUserTabs: false, focus: { enabled: true }, sleepTabs: { enabled: true } },
  },
  {
    id: 'study',
    name: 'Study',
    builtin: true,
    patch: { tabLimit: 5, windowTabLimit: 0, mode: 'balanced', enforceOnUserTabs: true, focus: { enabled: true }, sleepTabs: { enabled: false } },
  },
  {
    id: 'free',
    name: 'Free',
    builtin: true,
    patch: { tabLimit: 0, windowTabLimit: 0, mode: 'relaxed', enforceOnUserTabs: false, focus: { enabled: false }, sleepTabs: { enabled: false } },
  },
]);

/** Take the profile fields from the current settings. */
export function patchFromSettings(s) {
  return {
    tabLimit: s.tabLimit,
    windowTabLimit: s.windowTabLimit,
    mode: s.mode,
    enforceOnUserTabs: s.enforceOnUserTabs,
    focus: { enabled: !!(s.focus && s.focus.enabled) },
    sleepTabs: { enabled: !!(s.sleepTabs && s.sleepTabs.enabled) },
  };
}

export function sanitizeProfile(p) {
  if (!p || typeof p !== 'object') return null;
  const name = String(p.name || '').trim().slice(0, 30);
  if (!name || !p.patch || typeof p.patch !== 'object') return null;
  const src = p.patch;
  const patch = {};
  const int = (v, max) => (Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= max ? Number(v) : undefined);
  if (int(src.tabLimit, 500) !== undefined) patch.tabLimit = int(src.tabLimit, 500);
  if (int(src.windowTabLimit, 100) !== undefined) patch.windowTabLimit = int(src.windowTabLimit, 100);
  if (['strict', 'balanced', 'relaxed'].includes(src.mode)) patch.mode = src.mode;
  if (typeof src.enforceOnUserTabs === 'boolean') patch.enforceOnUserTabs = src.enforceOnUserTabs;
  if (src.focus && typeof src.focus.enabled === 'boolean') patch.focus = { enabled: src.focus.enabled };
  if (src.sleepTabs && typeof src.sleepTabs.enabled === 'boolean') patch.sleepTabs = { enabled: src.sleepTabs.enabled };
  return { id: typeof p.id === 'string' && p.id && !isBuiltinId(p.id) ? p.id.slice(0, 40) : makeId(), name, builtin: false, patch };
}

/** Clean list of the user's own profiles (built-in ones are never stored). */
export function sanitizeProfiles(list) {
  const out = [];
  for (const p of Array.isArray(list) ? list : []) {
    const clean = sanitizeProfile(p);
    if (clean && !out.some((x) => x.id === clean.id)) out.push(clean);
    if (out.length >= MAX_PROFILES) break;
  }
  return out;
}

export function isBuiltinId(id) {
  return BUILTIN_PROFILES.some((p) => p.id === id);
}

export function allProfiles(custom) {
  return [...BUILTIN_PROFILES, ...sanitizeProfiles(custom)];
}

/** Do the current settings equal everything this profile sets? */
export function profileMatches(settings, patch) {
  if (!settings || !patch) return false;
  return Object.entries(patch).every(([k, v]) => {
    if (v && typeof v === 'object') return Object.entries(v).every(([k2, v2]) => settings[k] && settings[k][k2] === v2);
    return settings[k] === v;
  });
}

/** Id of the first profile that matches the current settings, or ''. */
export function matchingProfileId(settings, custom) {
  const hit = allProfiles(custom).find((p) => profileMatches(settings, p.patch));
  return hit ? hit.id : '';
}

/**
 * What to put back when the active profile is turned off: the settings you had before
 * you chose a profile (`saved`), or, when there are none or they equal the profile
 * itself, the default values of the profile fields.
 */
export function restoreAfterProfile(saved, activePatch, defaults) {
  const clean = saved && sanitizeProfile({ name: 'restore', patch: saved });
  const own = clean && Object.keys(clean.patch).length ? clean.patch : null;
  if (own && !(activePatch && profileMatches(withPatch(defaults, own), activePatch))) return own;
  return patchFromSettings(defaults);
}

/** Settings `s` with a profile patch laid over them (nested fields merged). */
export function withPatch(s, patch) {
  const out = { ...s };
  for (const [k, v] of Object.entries(patch || {})) out[k] = v && typeof v === 'object' ? { ...(s && s[k]), ...v } : v;
  return out;
}
