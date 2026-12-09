// Interface language: English (built in) and Hindi. Pure, unit-tested.
//
// Strings are written in English in the code. t(lang, text, ...args) returns the
// Hindi version when there is one; {0}, {1}… are filled with args. Pages are
// translated automatically by ui/i18n-dom.js, which looks every visible text up
// here — sentences with numbers match the {0} templates.

import { HI } from './i18n-hi.js';

export const SUPPORTED = ['en', 'hi'];

/** 'auto' follows Chrome's own language. */
export function resolveLang(pref, uiLang = 'en') {
  if (pref === 'en' || pref === 'hi') return pref;
  return String(uiLang || '').toLowerCase().startsWith('hi') ? 'hi' : 'en';
}

const fill = (s, args) => (args.length ? s.replace(/\{(\d)\}/g, (m, i) => (args[i] === undefined ? m : String(args[i]))) : s);

export function t(lang, text, ...args) {
  const tpl = (lang === 'hi' && HI[text]) || text;
  return fill(tpl, args);
}

// Templates ("{0} more tabs allowed.") compiled to regular expressions, longest first.
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PATTERNS = Object.keys(HI)
  .filter((k) => /\{\d\}/.test(k))
  .sort((a, b) => b.length - a.length)
  .map((k) => {
    const order = [...k.matchAll(/\{(\d)\}/g)].map((m) => Number(m[1]));
    const re = new RegExp('^' + esc(k).replace(/\\\{\d\\\}/g, '(.+?)') + '$', 's');
    return { re, order, hi: HI[k] };
  });

/** Hindi for a whole English text (exact or template match), or null. */
export function translateText(lang, text) {
  if (lang !== 'hi' || !text) return null;
  if (HI[text]) return HI[text];
  for (const p of PATTERNS) {
    const m = p.re.exec(text);
    if (!m) continue;
    const args = [];
    p.order.forEach((n, i) => {
      const v = m[i + 1];
      // Translate parts too ("Unlimited", "limit 5"); parts are shorter, so this ends.
      args[n] = HI[v] || (v.length < text.length && translateText(lang, v)) || v;
    });
    return fill(p.hi, args);
  }
  return null;
}
