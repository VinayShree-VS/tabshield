// Settings set by an administrator (Chrome policy -> chrome.storage.managed).
// A parent or IT department can fix settings through Windows Group Policy, the
// registry or the Google Admin console; those values win over the user's own
// choices, the PIN, profiles, backups and sync. Pure, unit-tested.
//
// Policy format (see managed_schema.json):  { "settings": { "tabLimit": 5, "focus": { "enabled": true } } }

import { patchSettings, sanitizeSettings } from './defaults.js';

const NESTED = ['notifications', 'log', 'schedule', 'savedTabs', 'sleepTabs', 'focus', 'siteTime', 'allowList', 'quietHours'];

/** The policy's settings patch, keeping only keys that exist in our settings. */
export function policyPatch(managed) {
  const src = managed && typeof managed === 'object' && managed.settings && typeof managed.settings === 'object' ? managed.settings : {};
  const known = sanitizeSettings({});
  const out = {};
  for (const [k, v] of Object.entries(src)) {
    if (!(k in known) || v === undefined || v === null) continue;
    if (NESTED.includes(k)) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      const inner = {};
      for (const [k2, v2] of Object.entries(v)) if (k2 in known[k] && v2 !== undefined && v2 !== null) inner[k2] = v2;
      if (Object.keys(inner).length) out[k] = inner;
    } else out[k] = v;
  }
  return out;
}

/** Paths the administrator controls, e.g. ['tabLimit', 'focus.enabled', 'blockCategories']. */
export function policyKeys(patch) {
  const keys = [];
  for (const [k, v] of Object.entries(patch || {})) {
    if (NESTED.includes(k)) for (const k2 of Object.keys(v)) keys.push(`${k}.${k2}`);
    else keys.push(k);
  }
  return keys;
}

/** Settings with the policy laid over them. */
export function applyPolicy(settings, patch) {
  return patch && Object.keys(patch).length ? patchSettings(settings, patch) : settings;
}

/** Does the administrator control this setting path (or the whole object it belongs to)? */
export function isPolicyControlled(keys, path) {
  return (keys || []).some((k) => k === path || path.startsWith(k + '.') || k.startsWith(path + '.'));
}
