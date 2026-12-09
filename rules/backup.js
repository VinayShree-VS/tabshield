// Export / import of settings and website rules as a JSON file. Pure, unit-tested.
// Statistics and the activity log are deliberately NOT included (privacy).

import { sanitizeSettings } from './defaults.js';
import { sanitizeRule, upsertRule, MAX_RULES } from './whitelist-manager.js';

// Internal id from the old name (Smart Tab Guard). Kept so every existing backup file still imports.
export const BACKUP_FORMAT = 'smart-tab-guard-backup';
export const BACKUP_VERSION = 1;

export function buildBackup(settings, rules, appVersion, now = Date.now()) {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    appVersion,
    exportedAt: new Date(now).toISOString(),
    settings,
    rules,
  };
}

/**
 * Validate a parsed backup file. Throws a readable Error when it isn't one.
 * Returns { settings, rules, skipped } with everything sanitised.
 */
export function parseBackup(data, now = Date.now()) {
  if (!data || typeof data !== 'object' || data.format !== BACKUP_FORMAT) {
    throw new Error('This is not a TabShield backup file.');
  }
  if (typeof data.version !== 'number' || data.version > BACKUP_VERSION) {
    throw new Error('This backup was made by a newer version of TabShield.');
  }
  const rawRules = Array.isArray(data.rules) ? data.rules.slice(0, MAX_RULES) : [];
  const rules = [];
  let skipped = 0;
  for (const r of rawRules) {
    // Keep temporary rules only if they haven't expired yet.
    const clean = sanitizeRule(r, now);
    if (!clean || (r && r.expiresAt && !clean.expiresAt)) skipped++;
    else rules.push(clean);
  }
  return { settings: sanitizeSettings(data.settings), rules, skipped };
}

/** Merge imported rules into existing ones (imported rule wins for the same domain). */
export function mergeRules(existing, imported) {
  let out = [...(existing || [])];
  for (const r of imported) out = upsertRule(out, r);
  return out;
}
