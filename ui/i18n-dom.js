// Translates the extension's pages in place. Every text node, placeholder, title
// and aria-label is looked up in rules/i18n.js; a MutationObserver translates
// content the page renders later. English needs no work (it is the source).

import { resolveLang, t, translateText } from '../rules/i18n.js';

const ATTRS = ['placeholder', 'title', 'aria-label'];
const SKIP = 'script, style, textarea, code, kbd, input, [data-no-i18n]';
let lang = 'en';
let observer = null;

function uiLanguage() {
  try {
    return chrome.i18n.getUILanguage();
  } catch {
    return navigator.language || 'en';
  }
}

function translateNode(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    const parent = node.parentElement;
    if (!parent || parent.closest(SKIP)) return;
    const raw = node.nodeValue;
    const key = raw.trim();
    if (!key || key.length > 600) return;
    const hi = translateText(lang, key);
    if (hi && hi !== key) node.nodeValue = raw.replace(key, hi);
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE || node.closest(SKIP)) return;
  translateAttrs(node);
  for (const el of node.querySelectorAll('[placeholder], [title], [aria-label]')) if (!el.closest(SKIP) || el.tagName === 'INPUT') translateAttrs(el);
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walker.nextNode()) texts.push(walker.currentNode);
  texts.forEach(translateNode);
}

function translateAttrs(el) {
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    const hi = v && translateText(lang, v.trim());
    if (hi && hi !== v) el.setAttribute(a, hi);
  }
}

function start() {
  document.documentElement.lang = lang;
  const title = translateText(lang, document.title);
  if (title) document.title = title;
  if (document.body) translateNode(document.body);
  if (observer || !document.body) return;
  observer = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'childList') m.addedNodes.forEach(translateNode);
      else if (m.type === 'characterData') translateNode(m.target);
      else if (m.type === 'attributes') translateAttrs(m.target);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}

/** Called once when ui.js loads: use the language cached from the last visit. */
export function initI18n() {
  let pref = 'auto';
  try {
    pref = localStorage.getItem('stg-lang') || 'auto';
  } catch {
    /* ignore */
  }
  lang = resolveLang(pref, uiLanguage());
  if (lang !== 'en') start();
}

/** Apply the language from settings ('auto' | 'en' | 'hi'). */
export function setLanguage(pref) {
  try {
    localStorage.setItem('stg-lang', pref);
  } catch {
    /* ignore */
  }
  const next = resolveLang(pref, uiLanguage());
  if (next === lang) return;
  if (lang !== 'en') {
    location.reload(); // the page was translated in place; reload to get the original text back
    return;
  }
  lang = next;
  start();
}

/** Translate a string in code (toasts, dialogs): tr('Saved'), tr('{0} tabs', n). */
export function tr(text, ...args) {
  return t(lang, text, ...args);
}

export function currentLang() {
  return lang;
}
