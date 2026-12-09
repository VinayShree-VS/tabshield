// More ways to block sites, all with declarativeNetRequest like the block list:
//   - ready-made category lists (Social, Video, Gaming, Shopping, News, Adult)
//   - allow-list mode: only the sites you list may open
//   - daily time limits that are used up for today
// Pure, unit-tested.
//
// Rule priorities (higher wins; for equal priority Chrome prefers "allow" over "block"):
//   5  blocks: block list, focus sites, categories, used-up time limits
//   3  allow-list: the allowed sites
//   2  allow-list: everything else (http/https pages)
// So a site you blocked stays blocked even if it is on the allow-list.

import { normalizeDomainInput, hostMatchesDomain } from './domain.js';

export const BLOCK_PRIORITY = 5;
export const CATEGORY_RULE_ID_BASE = 110000;
export const TIME_RULE_ID_BASE = 120000;
export const ALLOW_RULE_ID_BASE = 130000;
export const MAX_ALLOW_SITES = 300;

export const CATEGORIES = Object.freeze({
  social: {
    label: 'Social media',
    sites: ['facebook.com', 'instagram.com', 'x.com', 'twitter.com', 'tiktok.com', 'snapchat.com', 'reddit.com', 'pinterest.com', 'tumblr.com', 'threads.net', 'linkedin.com', 'quora.com', 'sharechat.com', 'moj.com', 'koo.in'],
  },
  video: {
    label: 'Video & streaming',
    sites: ['youtube.com', 'netflix.com', 'primevideo.com', 'hotstar.com', 'jiocinema.com', 'twitch.tv', 'vimeo.com', 'dailymotion.com', 'sonyliv.com', 'zee5.com', 'mxplayer.in', 'disneyplus.com', 'hulu.com'],
  },
  gaming: {
    label: 'Games',
    sites: ['roblox.com', 'miniclip.com', 'poki.com', 'crazygames.com', 'friv.com', 'epicgames.com', 'steampowered.com', 'store.steampowered.com', 'ea.com', 'minecraft.net', 'chess.com', 'agame.com', 'y8.com', 'kongregate.com', 'itch.io'],
  },
  shopping: {
    label: 'Shopping',
    sites: ['amazon.in', 'amazon.com', 'flipkart.com', 'myntra.com', 'meesho.com', 'ajio.com', 'nykaa.com', 'snapdeal.com', 'ebay.com', 'aliexpress.com', 'temu.com', 'shein.com', 'etsy.com'],
  },
  news: {
    label: 'News',
    sites: ['news.google.com', 'timesofindia.indiatimes.com', 'ndtv.com', 'hindustantimes.com', 'indianexpress.com', 'thehindu.com', 'bbc.com', 'cnn.com', 'news.yahoo.com', 'aajtak.in', 'bhaskar.com', 'news18.com'],
  },
  adult: {
    label: 'Adult content',
    sites: ['pornhub.com', 'xvideos.com', 'xnxx.com', 'xhamster.com', 'redtube.com', 'youporn.com', 'spankbang.com', 'onlyfans.com', 'chaturbate.com', 'stripchat.com', 'livejasmin.com', 'brazzers.com', 'tube8.com', 'eporner.com', 'beeg.com'],
  },
});

export const CATEGORY_IDS = Object.keys(CATEGORIES);

export function sanitizeCategories(list) {
  return [...new Set((Array.isArray(list) ? list : []).filter((c) => CATEGORY_IDS.includes(c)))];
}

export const DEFAULT_ALLOW_LIST = Object.freeze({ enabled: false, sites: [] });

export function sanitizeAllowList(input) {
  const a = input && typeof input === 'object' ? input : {};
  const sites = [];
  for (const raw of Array.isArray(a.sites) ? a.sites : []) {
    const parsed = normalizeDomainInput(String(raw || ''));
    const d = parsed && parsed.domain.replace(/^www\./, ''); // www.site.com means the whole site
    if (d && !sites.includes(d)) sites.push(d);
    if (sites.length >= MAX_ALLOW_SITES) break;
  }
  return { enabled: typeof a.enabled === 'boolean' ? a.enabled : DEFAULT_ALLOW_LIST.enabled, sites };
}

/** Which category blocks `host` (first match), or ''. */
export function categoryOf(categories, host) {
  for (const id of sanitizeCategories(categories)) if (CATEGORIES[id].sites.some((d) => hostMatchesDomain(host, d, true))) return id;
  return '';
}

/** Is `host` allowed by an active allow-list? (true when allow-list mode is off) */
export function allowedByList(allowList, host) {
  if (!allowList || !allowList.enabled) return true;
  return (allowList.sites || []).some((d) => hostMatchesDomain(host, d, true));
}

/** DNR rules: one per chosen category (a rule can list many domains). */
export function buildCategoryDnrRules(categories) {
  return sanitizeCategories(categories).map((id, i) => ({
    id: CATEGORY_RULE_ID_BASE + i,
    priority: BLOCK_PRIORITY,
    action: { type: 'block' },
    condition: { requestDomains: [...CATEGORIES[id].sites], resourceTypes: ['main_frame'] },
  }));
}

/** DNR rules for sites whose daily time is used up. */
export function buildTimeDnrRules(domains) {
  const list = [...new Set(domains || [])];
  return list.length
    ? [{ id: TIME_RULE_ID_BASE, priority: BLOCK_PRIORITY, action: { type: 'block' }, condition: { requestDomains: list, resourceTypes: ['main_frame'] } }]
    : [];
}

/** DNR rules for allow-list mode: allow the listed sites, block every other web page. */
export function buildAllowListDnrRules(allowList) {
  if (!allowList || !allowList.enabled) return [];
  const rules = [
    { id: ALLOW_RULE_ID_BASE, priority: 2, action: { type: 'block' }, condition: { regexFilter: '^https?://', resourceTypes: ['main_frame'] } },
  ];
  if (allowList.sites && allowList.sites.length) {
    rules.push({
      id: ALLOW_RULE_ID_BASE + 1,
      priority: 3,
      action: { type: 'allow' },
      condition: { requestDomains: [...allowList.sites], resourceTypes: ['main_frame'] },
    });
  }
  return rules;
}
