// Writes managed_schema.json (Chrome policy schema) from the default settings.
// Run: node tools/make-schema.mjs
import { writeFileSync } from 'node:fs';
import { sanitizeSettings } from '../rules/defaults.js';

function schemaOf(v) {
  if (Array.isArray(v)) {
    const first = v[0];
    if (first && typeof first === 'object') return { type: 'array', items: schemaOf(first) };
    return { type: 'array', items: { type: typeof first === 'number' ? 'integer' : 'string' } };
  }
  if (v && typeof v === 'object') {
    const properties = {};
    for (const [k, x] of Object.entries(v)) properties[k] = schemaOf(x);
    return { type: 'object', properties };
  }
  if (typeof v === 'number') return { type: Number.isInteger(v) ? 'integer' : 'number' };
  if (typeof v === 'boolean') return { type: 'boolean' };
  return { type: 'string' };
}

const defaults = sanitizeSettings({});
const settings = schemaOf(defaults);
// Arrays that start empty: give them their item shape.
const P = settings.properties;
if (P.siteTime) P.siteTime.properties.limits = { type: 'array', items: { type: 'object', properties: { domain: { type: 'string' }, minutes: { type: 'integer' } } } };
if (P.allowList) P.allowList.properties.sites = { type: 'array', items: { type: 'string' } };
if (P.focus && P.focus.properties.sites) P.focus.properties.sites = { type: 'array', items: { type: 'string' } };
if (P.blockCategories) P.blockCategories = { type: 'array', items: { type: 'string' } };
const schema = {
  type: 'object',
  properties: {
    settings: { title: 'TabShield settings', description: 'Settings fixed by the administrator. They win over the user\'s choices.', ...settings },
  },
};
writeFileSync(new URL('../managed_schema.json', import.meta.url), JSON.stringify(schema, null, 2) + '\n');
console.log('managed_schema.json:', Object.keys(P).length, 'settings');
