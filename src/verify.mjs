/**
 * Research verification (contract §4): fetches each cited source once and checks that the
 * quoted excerpt really appears on it. The only module here that does I/O, and only through
 * the injected `fetchImpl` and `lookup`, so tests never touch the network.
 *
 * Safety: http(s) only; no credentials, IP literals, localhost or local-network names; every
 * DNS answer and every redirect hop is checked, and private or link-local addresses are
 * blocked. Requests carry no cookies or credentials, only a descriptive User-Agent.
 * Residual risk: `fetch` resolves the hostname again itself, so a DNS server that answers
 * differently a moment later (DNS rebinding) is not fully excluded; the pre-check removes
 * the ordinary cases.
 */
import dns from 'node:dns';
import { isIP } from 'node:net';

/** Sent with every request. Describes the tool; contains no personal data. */
export const USER_AGENT = 'Application-Copilot/0.2 (+local research verification)';

const LOCAL_SUFFIXES = ['localhost', 'local', 'internal', 'home.arpa'];
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 3;
const MIN_EXCERPT_CHARS = 10;
const REPLACEMENT = String.fromCharCode(0xFFFD);

/** Why a URL may not be fetched, or null when it is a public http(s) URL. */
function urlProblem(value) {
  let url;
  try { url = value instanceof URL ? value : new URL(String(value)); } catch { return 'Not a valid web link.'; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'Only http and https links are checked.';
  if (url.username || url.password) return 'Links containing a user name or password are not fetched.';
  let host = url.hostname.toLowerCase();
  if (host.startsWith('[') || isIP(host)) return 'Links to a raw IP address are not fetched.';
  if (host.endsWith('.')) host = host.slice(0, -1);
  if (!host.includes('.')) return 'Single-label host names (no dot) are not fetched.';
  if (LOCAL_SUFFIXES.some(suffix => host === suffix || host.endsWith(`.${suffix}`))) return 'Local-network host names are not fetched.';
  return null;
}

/**
 * True for http/https URLs on a public-looking host name: no credentials, no IP literal,
 * not localhost, *.localhost, *.local, *.internal, *.home.arpa or a single-label name.
 * Synchronous: DNS is checked separately by verifyClaims.
 * @param {string|URL} url
 * @returns {boolean}
 */
export function isPublicHttpUrl(url) {
  return urlProblem(url) === null;
}

function parseIPv4(address) {
  const parts = address.split('.');
  if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/u.test(part) || Number(part) > 255)) return null;
  return parts.map(Number);
}
function privateIPv4([a, b, c]) {
  return a === 0 || a === 10 || a === 127 || a >= 224 // this network, private, loopback, multicast/reserved
    || (a === 100 && b >= 64 && b <= 127) // carrier-grade NAT
    || (a === 169 && b === 254) // link-local, including cloud metadata
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19))
    || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113);
}
function parseIPv6(input) {
  let address = input.replace(/^\[|\]$/gu, '').split('%')[0].toLowerCase();
  // A trailing dotted IPv4 ("::ffff:10.0.0.1") becomes two hex words first.
  const dotted = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/u.exec(address);
  if (dotted) {
    const v4 = parseIPv4(dotted[2]);
    if (!v4) return null;
    address = `${dotted[1]}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = address.split('::');
  if (halves.length > 2) return null;
  const words = half => (half ? half.split(':') : []).map(word => (/^[0-9a-f]{1,4}$/u.test(word) ? parseInt(word, 16) : NaN));
  const head = words(halves[0]);
  const rest = halves.length === 2 ? words(halves[1]) : [];
  if (halves.length === 2 && head.length + rest.length > 7) return null;
  const result = halves.length === 2 ? [...head, ...Array(8 - head.length - rest.length).fill(0), ...rest] : head;
  return result.length === 8 && result.every(Number.isInteger) ? result : null;
}
function privateIPv6(w) {
  const embedded = (high, low) => privateIPv4([high >> 8, high & 255, low >> 8, low & 255]);
  if (w.slice(0, 6).every(word => word === 0)) return true; // ::, ::1 and deprecated IPv4-compatible
  if (w.slice(0, 5).every(word => word === 0) && w[5] === 0xFFFF) return embedded(w[6], w[7]); // IPv4-mapped
  if (w[0] === 0x64 && w[1] === 0xFF9B && w.slice(2, 6).every(word => word === 0)) return embedded(w[6], w[7]); // NAT64
  if (w[0] === 0x2002) return embedded(w[1], w[2]); // 6to4
  return (w[0] & 0xFE00) === 0xFC00 // unique local fc00::/7
    || (w[0] & 0xFFC0) === 0xFE80 || (w[0] & 0xFFC0) === 0xFEC0 // link-local, old site-local
    || (w[0] & 0xFF00) === 0xFF00 // multicast
    || (w[0] === 0x2001 && w[1] === 0x0DB8) // documentation
    || (w[0] === 0x2001 && w[1] === 0) // Teredo tunnels
    || (w[0] === 0x0100 && w[1] === 0 && w[2] === 0 && w[3] === 0); // discard
}
/** True for loopback, private, link-local, reserved and unparseable addresses. */
function privateAddress(address) {
  const text = String(address ?? '');
  if (isIP(text) === 4) return privateIPv4(parseIPv4(text));
  if (isIP(text.split('%')[0]) === 6) { const words = parseIPv6(text); return !words || privateIPv6(words); }
  return true;
}

// ---------------------------------------------------------------------------
// HTML to text
// ---------------------------------------------------------------------------

const SKIP_CONTENT = new Set(['script', 'style', 'noscript', 'template']);
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'data', 'dfn', 'em', 'font', 'i', 'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr']);
const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', ndash: '–', mdash: '—', minus: '−',
  lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»', lsaquo: '‹', rsaquo: '›', hellip: '…',
  bull: '•', middot: '·', copy: '©', reg: '®', trade: '™', pound: '£', euro: '€', yen: '¥', cent: '¢', sect: '§', para: '¶', deg: '°',
  times: '×', divide: '÷', plusmn: '±', frac12: '½', frac14: '¼', frac34: '¾', shy: '', zwnj: '', zwj: '', lrm: '', rlm: '',
  aacute: 'á', agrave: 'à', acirc: 'â', auml: 'ä', atilde: 'ã', aring: 'å', aelig: 'æ', ccedil: 'ç', eacute: 'é', egrave: 'è', ecirc: 'ê',
  euml: 'ë', iacute: 'í', igrave: 'ì', icirc: 'î', iuml: 'ï', ntilde: 'ñ', oacute: 'ó', ograve: 'ò', ocirc: 'ô', ouml: 'ö', otilde: 'õ',
  oslash: 'ø', uacute: 'ú', ugrave: 'ù', ucirc: 'û', uuml: 'ü', yacute: 'ý', szlig: 'ß', Aacute: 'Á', Agrave: 'À', Auml: 'Ä', Ccedil: 'Ç',
  Eacute: 'É', Egrave: 'È', Ouml: 'Ö', Uuml: 'Ü', Ntilde: 'Ñ', Oslash: 'Ø', AElig: 'Æ',
};
// Numeric references in 128–159 mean Windows-1252 characters, as browsers decode them.
const CP1252 = { 128: '€', 130: '‚', 132: '„', 133: '…', 134: '†', 135: '‡', 139: '‹', 145: '‘', 146: '’', 147: '“', 148: '”', 149: '•', 150: '–', 151: '—', 153: '™', 155: '›' };

function decodeEntities(text) {
  return text.replace(/&(#[0-9]{1,8}|#[xX][0-9a-fA-F]{1,7}|[A-Za-z][A-Za-z0-9]{1,31});?/gu, (whole, body) => {
    if (body[0] !== '#') return Object.hasOwn(ENTITIES, body) ? ENTITIES[body] : whole;
    const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    if (CP1252[code]) return CP1252[code];
    if (!code || code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF)) return REPLACEMENT;
    return String.fromCodePoint(code);
  });
}

/** Index just past the `>` that closes a tag opened at `start`, honouring quoted attributes. */
function tagEnd(html, start) {
  let quote = null;
  for (let i = start; i < html.length; i++) {
    const char = html[i];
    if (quote) { if (char === quote) quote = null; } else if (char === '"' || char === "'") quote = char; else if (char === '>') return i + 1;
  }
  return html.length;
}

/**
 * Visible text of an HTML document: drops script, style, noscript and template content and
 * comments, removes tags (block tags become spaces, inline tags vanish so words stay whole),
 * decodes entities and collapses whitespace. Linear-time; never throws.
 * @param {string} html
 * @returns {string}
 */
export function htmlToText(html) {
  const source = typeof html === 'string' ? html : '';
  const lower = source.toLowerCase();
  const out = [];
  let i = 0;
  while (i < source.length) {
    const lt = source.indexOf('<', i);
    if (lt === -1) { out.push(decodeEntities(source.slice(i))); break; }
    out.push(decodeEntities(source.slice(i, lt)));
    if (source.startsWith('<!--', lt)) { const end = source.indexOf('-->', lt + 4); i = end === -1 ? source.length : end + 3; out.push(' '); continue; }
    if (lower.startsWith('<![cdata[', lt)) { const end = source.indexOf(']]>', lt); i = end === -1 ? source.length : end + 3; out.push(' '); continue; }
    const next = source[lt + 1] ?? '';
    const closing = next === '/';
    const nameMatch = /^[a-z][a-z0-9-]*/u.exec(lower.slice(lt + (closing ? 2 : 1), lt + 40));
    if (!nameMatch && next !== '!' && next !== '?') { out.push('<'); i = lt + 1; continue; }
    const end = tagEnd(source, lt + 1);
    const name = nameMatch?.[0] ?? '';
    if (!closing && SKIP_CONTENT.has(name)) {
      const close = lower.indexOf(`</${name}`, end);
      i = close === -1 ? source.length : tagEnd(source, close + 2);
      out.push(' ');
      continue;
    }
    out.push(INLINE.has(name) ? '' : ' ');
    i = end;
  }
  return out.join('').replace(/\s+/gu, ' ').trim();
}

// ---------------------------------------------------------------------------
// Excerpt matching
// ---------------------------------------------------------------------------

const INVISIBLE = new RegExp(`[${String.fromCharCode(0xAD, 0x200B, 0x200C, 0x200D, 0x2060)}]`, 'gu');
function normaliseForMatch(text) {
  return String(text ?? '').normalize('NFKC').replace(INVISIBLE, '').toLowerCase()
    .replace(/[‘’‚‛′`´‹›]/gu, "'").replace(/[“”„‟″«»]/gu, '"').replace(/[‐‑‒–—―−﹘﹣]/gu, '-')
    .replace(/\s+/gu, ' ').replace(/ ?- ?/gu, '-').trim();
}
const EDGE = /^[\s"'.,;:!?()[\]-]+|[\s"'.,;:!?()[\]-]+$/gu;
/** Excerpt fragments split at ellipses ("…", "...", "[…]", "(...)"), normalised, edges trimmed. */
function fragments(excerpt) {
  return normaliseForMatch(excerpt).split(/\s*(?:[[(]\s*\.{3,}\s*[\])]|\.{3,})\s*/u).map(part => part.replace(EDGE, '')).filter(Boolean);
}
function containsInOrder(page, parts) {
  let from = 0;
  for (const part of parts) {
    const at = page.indexOf(part, from);
    if (at === -1) return false;
    from = at + part.length;
  }
  return parts.length > 0;
}

/**
 * Whether `excerpt` appears in `pageText`, ignoring case, quote and dash styles, whitespace
 * and edge punctuation. Ellipses in the excerpt may stand for any omitted text: the parts
 * must appear in order. An empty excerpt never matches.
 * @param {string} pageText
 * @param {string} excerpt
 * @returns {boolean}
 */
export function excerptMatches(pageText, excerpt) {
  return containsInOrder(normaliseForMatch(pageText), fragments(excerpt));
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

function lookupAddresses(result) {
  const list = Array.isArray(result) ? result : [result];
  return list.map(item => (typeof item === 'string' ? item : item?.address)).filter(item => item !== undefined && item !== null);
}
function header(response, name) {
  try { return typeof response?.headers?.get === 'function' ? response.headers.get(name) : null; } catch { return null; }
}
async function discard(response) {
  try { await response?.body?.cancel?.(); } catch { /* nothing to release */ }
}
async function readLimited(response, maxBytes) {
  const body = response.body;
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    const chunks = []; let size = 0; let truncated = false;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      if (size + chunk.length > maxBytes) {
        chunks.push(chunk.subarray(0, maxBytes - size)); size = maxBytes; truncated = true;
        try { await reader.cancel(); } catch { /* already closed */ }
        break;
      }
      chunks.push(chunk); size += chunk.length;
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return { bytes, truncated };
  }
  const buffer = typeof response.arrayBuffer === 'function' ? new Uint8Array(await response.arrayBuffer()) : new TextEncoder().encode(String(await response.text?.() ?? ''));
  return { bytes: buffer.subarray(0, maxBytes), truncated: buffer.length > maxBytes };
}
function decode(bytes, contentType) {
  const label = /charset\s*=\s*"?([\w.:-]+)/iu.exec(contentType)?.[1] ?? 'utf-8';
  try { return new TextDecoder(label).decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}

/**
 * Fetches one URL with every safety check. Resolves (never rejects) to
 * `{ outcome: 'ok'|'blocked'|'unreachable'|'skipped', detail, text?, redirectedTo?, truncated?, checkedAt }`.
 */
async function fetchPage(url, { fetchImpl, lookup, timeoutMs, maxBytes, now }) {
  const done = result => ({ ...result, checkedAt: now().toISOString() });
  const controller = new AbortController();
  let timer;
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => { controller.abort(); resolve({ outcome: 'unreachable', detail: `Timed out after ${timeoutMs} ms.` }); }, timeoutMs);
  });
  const attempt = async () => {
    let current = url;
    for (let hop = 0; ; hop++) {
      const problem = urlProblem(current);
      if (problem) return { outcome: 'blocked', detail: hop ? `Redirected to ${current}, which was blocked: ${problem}` : problem };
      const host = new URL(current).hostname;
      let addresses;
      try { addresses = lookupAddresses(await lookup(host, { all: true, verbatim: true })); } catch (error) {
        return { outcome: 'unreachable', detail: `Could not look up ${host}${error?.code ? ` (${error.code})` : ''}.` };
      }
      if (!addresses.length) return { outcome: 'unreachable', detail: `Could not look up ${host}.` };
      if (addresses.some(privateAddress)) return { outcome: 'blocked', detail: `${host} resolves to a private or local network address${hop ? ' (after a redirect)' : ''}, so it was not fetched.` };
      const response = await fetchImpl(current, {
        method: 'GET', redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal,
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1' },
      });
      const status = Number(response?.status);
      if (REDIRECTS.has(status)) {
        const location = header(response, 'location');
        await discard(response);
        if (!location) return { outcome: 'unreachable', detail: `HTTP ${status} redirect without a destination.` };
        if (hop >= MAX_REDIRECTS) return { outcome: 'unreachable', detail: `More than ${MAX_REDIRECTS} redirects.` };
        try { const next = new URL(location, current); next.hash = ''; current = next.href; } catch { return { outcome: 'blocked', detail: 'Redirected to an invalid link.' }; }
        continue;
      }
      if (!(status >= 200 && status < 300)) { await discard(response); return { outcome: 'unreachable', detail: `HTTP ${Number.isFinite(status) ? status : 'error'}.` }; }
      const contentType = (header(response, 'content-type') ?? '').toLowerCase();
      const mime = contentType.split(';')[0].trim();
      const html = mime === 'text/html' || mime === 'application/xhtml+xml';
      if (mime && !html && !mime.startsWith('text/')) { await discard(response); return { outcome: 'skipped', detail: `Not an HTML or text page (${mime}), so the excerpt was not checked.` }; }
      const { bytes, truncated } = await readLimited(response, maxBytes);
      if (!mime && bytes.subarray(0, 1024).includes(0)) return { outcome: 'skipped', detail: 'Not an HTML or text page (binary content), so the excerpt was not checked.' };
      const raw = decode(bytes, contentType);
      const looksHtml = html || (!mime && /<(?:!doctype|html|head|body|p|div)\b/iu.test(raw.slice(0, 2048)));
      return { outcome: 'ok', text: looksHtml ? htmlToText(raw) : raw.replace(/\s+/gu, ' ').trim(), redirectedTo: hop ? current : null, truncated };
    }
  };
  try {
    return done(await Promise.race([timeout, attempt()]));
  } catch (error) {
    return done(controller.signal.aborted
      ? { outcome: 'unreachable', detail: `Timed out after ${timeoutMs} ms.` }
      : { outcome: 'unreachable', detail: `Could not fetch the page${error?.code ? ` (${error.code})` : error?.name ? ` (${error.name})` : ''}.` });
  } finally {
    clearTimeout(timer);
  }
}

async function runPool(items, limit, worker) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const index = next++; await worker(items[index]); }
  }));
}

const RANK = { verified: 5, not_found: 4, unreachable: 3, skipped: 2, blocked: 1 };
const clamp = (value, low, high, fallback) => (Number.isFinite(value) ? Math.min(high, Math.max(low, Math.floor(value))) : fallback);

/**
 * Verifies research claims against their sources. Each distinct URL (ignoring #fragments)
 * is fetched at most once, with GET, no cookies or credentials, at most 3 redirects (each
 * re-checked), DNS answers checked for private addresses, a per-URL timeout covering DNS,
 * redirects and body, and bodies over `maxBytes` truncated (checked on the first
 * `maxBytes` bytes only, as the detail says). Never throws.
 *
 * A claim is `{ id, sourceUrls: [url], supportExcerpt }` (`excerpt` is also accepted). With
 * several URLs the most informative outcome wins: verified, then not_found, unreachable,
 * skipped, blocked. Claims with no URL, no excerpt or an excerpt under 10 characters are
 * `skipped` without fetching.
 *
 * @param {object[]} claims
 * @param {{ fetchImpl?: Function, lookup?: Function, timeoutMs?: number, maxBytes?: number,
 *   concurrency?: number, maxUrls?: number, now?: () => Date }} [options]
 *   `maxUrls` (default 50) bounds distinct URLs per call; the rest are `skipped`.
 * @returns {Promise<{id: *, status: 'verified'|'not_found'|'unreachable'|'blocked'|'skipped', url: string|null, checkedAt: string, detail: string}[]>}
 */
export async function verifyClaims(claims, { fetchImpl = globalThis.fetch, lookup = dns.promises.lookup, timeoutMs = 10000, maxBytes = 3_000_000, concurrency = 4, maxUrls = 50, now = () => new Date() } = {}) {
  const options = {
    fetchImpl, lookup, now,
    timeoutMs: clamp(timeoutMs, 1, 120000, 10000), maxBytes: clamp(maxBytes, 1, 50_000_000, 3_000_000),
  };
  const limit = clamp(concurrency, 1, 16, 4);
  const urlCap = clamp(maxUrls, 1, 1000, 50);
  const stamp = () => { try { return now().toISOString(); } catch { return new Date().toISOString(); } };
  const list = Array.isArray(claims) ? claims : [];

  const keyOf = raw => { try { const url = new URL(raw); url.hash = ''; return url.href; } catch { return `invalid:${raw}`; } };
  const plans = list.map(claim => {
    if (!claim || typeof claim !== 'object') return { id: null, skip: 'Not a claim object.', url: null };
    const id = claim.id ?? null;
    const urls = [...new Set((Array.isArray(claim.sourceUrls) ? claim.sourceUrls : []).filter(url => typeof url === 'string' && url.trim()).map(url => url.trim()))];
    const excerpt = typeof claim.supportExcerpt === 'string' ? claim.supportExcerpt : typeof claim.excerpt === 'string' ? claim.excerpt : '';
    if (!urls.length) return { id, skip: 'No source URL to check.', url: null };
    const parts = fragments(excerpt);
    if (!parts.length) return { id, skip: 'No supporting excerpt to look for.', url: urls[0] };
    if (parts.join('').length < MIN_EXCERPT_CHARS) return { id, skip: `Excerpt is too short to verify (under ${MIN_EXCERPT_CHARS} characters).`, url: urls[0] };
    return { id, urls, parts };
  });

  const pages = new Map();
  const queue = [];
  for (const plan of plans) for (const url of plan.urls ?? []) {
    const key = keyOf(url);
    if (pages.has(key)) continue;
    if (queue.length >= urlCap) { pages.set(key, { outcome: 'skipped', detail: `Too many sources in one request (limit ${urlCap}); this link was not checked.`, checkedAt: stamp() }); continue; }
    pages.set(key, null);
    queue.push({ key, url });
  }
  await runPool(queue, limit, async ({ key, url }) => {
    let page;
    try { page = await fetchPage(key.startsWith('invalid:') ? url : key, options); } catch { page = { outcome: 'unreachable', detail: 'Could not fetch the page.', checkedAt: stamp() }; }
    if (page.outcome === 'ok') page.normalised = normaliseForMatch(page.text);
    pages.set(key, page);
  });

  return plans.map(plan => {
    try {
      if (plan.skip) return { id: plan.id, status: 'skipped', url: plan.url, checkedAt: stamp(), detail: plan.skip };
      let best = null;
      for (const url of plan.urls) {
        const page = pages.get(keyOf(url));
        let candidate;
        if (page.outcome === 'ok') {
          const found = containsInOrder(page.normalised, plan.parts);
          const moved = page.redirectedTo ? ` (after redirecting to ${page.redirectedTo})` : '';
          candidate = found
            ? { status: 'verified', detail: `Excerpt found on the page${moved}.` }
            : { status: 'not_found', detail: `Page fetched${moved}, but the excerpt was not found on it.${page.truncated ? ` The page is larger than ${options.maxBytes} bytes; only the first ${options.maxBytes} bytes were checked.` : ''}` };
        } else candidate = { status: page.outcome, detail: page.detail };
        if (!best || RANK[candidate.status] > RANK[best.status]) best = { ...candidate, url, checkedAt: page.checkedAt };
      }
      return { id: plan.id, status: best.status, url: best.url, checkedAt: best.checkedAt, detail: best.detail };
    } catch {
      return { id: plan.id ?? null, status: 'unreachable', url: plan.urls?.[0] ?? null, checkedAt: stamp(), detail: 'Could not check this claim.' };
    }
  });
}
