// Thin wrapper over chrome.storage.
//
// storage.local   (persists across browser restarts; stays on this computer)
//   settings      user settings (see defaults.js)
//   rules         website rules (whitelist / limits / block list)
//   restrictions  temporary site restrictions { site: { until, reason } }
//   stats         counters (today + all time)
//   log           activity log entries (newest first)
//
// storage.session (in memory only; survives service-worker restarts, cleared when
//                  the browser closes or the extension reloads)
//   guard         tab/window tracking state used by the tab manager
//   notifCtx      context for notification buttons

import { DEFAULT_SETTINGS, sanitizeSettings } from './defaults.js';
import { sanitizeRule } from './whitelist-manager.js';

export async function getLocal(keys) {
  return chrome.storage.local.get(keys);
}

export async function setLocal(items) {
  return chrome.storage.local.set(items);
}

export async function getSession(key, fallback) {
  try {
    const res = await chrome.storage.session.get(key);
    return res[key] === undefined ? fallback : res[key];
  } catch {
    return fallback;
  }
}

export async function setSession(items) {
  try {
    await chrome.storage.session.set(items);
  } catch (err) {
    console.warn('[TabShield] session storage write failed:', err);
  }
}

export async function loadSettings() {
  const { settings } = await getLocal('settings');
  return sanitizeSettings(settings || DEFAULT_SETTINGS);
}

export async function saveSettings(settings) {
  await setLocal({ settings: sanitizeSettings(settings) });
}

export async function loadRules() {
  const { rules } = await getLocal('rules');
  return Array.isArray(rules) ? rules.map((r) => sanitizeRule(r)).filter(Boolean) : [];
}

export async function saveRules(rules) {
  await setLocal({ rules });
}

export async function loadRestrictions() {
  const { restrictions } = await getLocal('restrictions');
  return restrictions && typeof restrictions === 'object' ? restrictions : {};
}

export async function saveRestrictions(restrictions) {
  await setLocal({ restrictions });
}
