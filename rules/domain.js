// Pure helpers for URLs, hosts and "sites". No chrome.* calls here, so the
// module can be unit-tested in Node.
//
// A "site" is the registrable domain (eTLD+1), e.g. "news.bbc.co.uk" -> "bbc.co.uk".
// Chrome extensions have no built-in Public Suffix List API, so we ship a compact
// list of common multi-label public suffixes. For anything not on the list we
// fall back to the last two labels. This is an approximation and is documented
// as such in the README.

const MULTI_LABEL_SUFFIXES = new Set([
  // United Kingdom / Commonwealth
  'co.uk', 'org.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'sch.uk', 'ac.uk', 'gov.uk', 'nhs.uk',
  // India
  'co.in', 'net.in', 'org.in', 'firm.in', 'gen.in', 'ind.in', 'ac.in', 'edu.in', 'res.in', 'gov.in', 'nic.in',
  // Australia / NZ
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'id.au', 'co.nz', 'net.nz', 'org.nz', 'govt.nz', 'ac.nz',
  // Asia
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp', 'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn',
  'com.hk', 'org.hk', 'net.hk', 'com.sg', 'edu.sg', 'gov.sg', 'com.my', 'com.ph', 'com.pk', 'com.bd',
  'co.kr', 'or.kr', 'co.id', 'or.id', 'ac.id', 'co.th', 'in.th', 'com.vn', 'com.tw', 'org.tw', 'com.np', 'com.lk',
  // Americas
  'com.br', 'net.br', 'org.br', 'gov.br', 'com.mx', 'org.mx', 'gob.mx', 'com.ar', 'com.co', 'com.pe', 'com.ve', 'com.ec',
  // Europe / Middle East / Africa
  'com.tr', 'org.tr', 'gen.tr', 'com.ua', 'org.ua', 'com.pl', 'net.pl', 'org.pl', 'co.il', 'org.il', 'ac.il',
  'com.sa', 'com.eg', 'co.za', 'org.za', 'web.za', 'com.ng', 'co.ke', 'com.gh',
  // Shared hosting platforms that act as public suffixes (each subdomain is a separate site)
  'github.io', 'gitlab.io', 'netlify.app', 'vercel.app', 'pages.dev', 'workers.dev', 'herokuapp.com',
  'blogspot.com', 'wordpress.com', 'web.app', 'firebaseapp.com', 'appspot.com', 'azurewebsites.net',
  'cloudfront.net', 'onrender.com', 'glitch.me', 'repl.co', 'surge.sh', 'fly.dev',
]);

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** Parse a URL safely. Returns null for empty / invalid input. */
export function safeUrl(url) {
  if (!url || typeof url !== 'string') return null;
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** True for http(s) pages — the only pages websites can open that we evaluate. */
export function isWebUrl(url) {
  const u = safeUrl(url);
  return !!u && (u.protocol === 'http:' || u.protocol === 'https:');
}

/** True for blank placeholder URLs that a new tab shows before it navigates. */
export function isBlankUrl(url) {
  return !url || url === 'about:blank' || url.startsWith('about:blank#') || url === 'about:srcdoc';
}

/** Lower-case host of a web URL, or '' when the URL isn't http(s). */
export function hostOf(url) {
  const u = safeUrl(url);
  if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return '';
  return u.hostname.toLowerCase().replace(/\.$/, '');
}

/** Registrable domain ("site") of a host. "a.b.example.co.uk" -> "example.co.uk". */
export function siteOfHost(host) {
  if (!host) return '';
  host = host.toLowerCase().replace(/\.$/, '');
  if (IPV4.test(host) || host.includes(':') || host.startsWith('[')) return host; // IP address
  const labels = host.split('.');
  if (labels.length <= 2) return host; // "localhost", "example.com"
  const lastTwo = labels.slice(-2).join('.');
  if (MULTI_LABEL_SUFFIXES.has(lastTwo)) return labels.slice(-3).join('.');
  return lastTwo;
}

export function siteOf(url) {
  return siteOfHost(hostOf(url));
}

/** Same registrable domain? Blank/unknown values never match. */
export function isSameSite(urlA, urlB) {
  const a = siteOf(urlA);
  const b = siteOf(urlB);
  return !!a && a === b;
}

/**
 * Normalise what a user typed into a domain rule.
 * Accepts "example.com", "https://www.example.com/path", "*.example.com".
 * Returns { domain, wildcard } or null when the input isn't a usable domain.
 * "www." is kept: it is a real, distinct host. A leading "*." means "subdomains".
 */
export function normalizeDomainInput(input) {
  if (typeof input !== 'string') return null;
  let s = input.trim().toLowerCase();
  if (!s) return null;
  let wildcard = false;
  if (s.startsWith('*.')) {
    wildcard = true;
    s = s.slice(2);
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = 'http://' + s;
  const u = safeUrl(s);
  if (!u || !u.hostname) return null;
  const domain = u.hostname.replace(/\.$/, '');
  // Must look like a hostname: labels of letters/digits/hyphens (punycode allowed), or an IPv4 / localhost.
  const validHost =
    domain === 'localhost' ||
    IPV4.test(domain) ||
    /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(domain);
  if (!validHost) return null;
  return { domain, wildcard };
}

/**
 * Domain-rule matching. Never substring matching:
 *   rule "example.com", includeSubdomains=true  matches example.com, www.example.com, a.b.example.com
 *                                               but NOT badexample.com or example.com.evil.net
 *   rule "example.com", includeSubdomains=false matches example.com only
 */
export function hostMatchesDomain(host, domain, includeSubdomains) {
  if (!host || !domain) return false;
  host = host.toLowerCase();
  domain = domain.toLowerCase();
  if (host === domain) return true;
  return includeSubdomains === true && host.endsWith('.' + domain);
}

/** Strip the fragment so "page#a" and "page#b" compare equal. */
export function urlWithoutHash(url) {
  const u = safeUrl(url);
  if (!u) return url || '';
  u.hash = '';
  return u.href;
}

/** Shorten a URL for display / privacy-reduced logging. */
export function displayUrl(url, max = 120) {
  if (!url) return '';
  return url.length > max ? url.slice(0, max - 1) + '…' : url;
}
