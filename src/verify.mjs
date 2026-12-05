/**
 * Research verification (contract §4): fetches each cited source once and checks that the
 * quoted excerpt really appears on it. The only module here that does I/O, and only through
 * the injected `request` and `lookup` seams, so tests need no network.
 *
 * Safety: http(s) only; no credentials, IP literals, localhost or local-network names.
 * Each connection is made with `node:http`/`node:https` and a guarded `lookup`: the name is
 * resolved once, every answer is checked, any private, loopback or link-local address
 * blocks the request, and the socket connects only to the checked answer. No connection
 * pool (`agent: false`), so no connection outlives its check. This closes DNS rebinding,
 * where a name answers the check with a public address and the connection with a private
 * one. Every redirect hop is a new, re-checked connection. Requests carry no cookies or
 * credentials, only a descriptive User-Agent.
 */
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { Readable, pipeline } from 'node:stream';
import zlib from 'node:zlib';

/** Sent with every request. Describes the tool; contains no personal data. */
export const USER_AGENT = 'Application-Copilot/0.2 (+local research verification)';

const LOCAL_SUFFIXES = ['localhost', 'local', 'internal', 'home.arpa'];
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 3;
const MIN_EXCERPT_CHARS = 10;
const REPLACEMENT = String.fromCharCode(0xFFFD);
const BUDGET_DETAIL = 'Not checked: the verification time limit was reached.';
// Timeouts and the call's budget run on this clock: monotonic, so a change to the system
// time can't stretch or cut them. Tests inject a fake one to drive time without sleeping.
const SYSTEM_CLOCK = Object.freeze({ now: () => performance.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: handle => clearTimeout(handle) });
const clockOf = clock => (clock && typeof clock.now === 'function' && typeof clock.setTimeout === 'function' && typeof clock.clearTimeout === 'function' ? clock : SYSTEM_CLOCK);
const REQUEST_HEADERS = Object.freeze({
  'User-Agent': USER_AGENT,
  Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1',
  'Accept-Encoding': 'gzip, deflate, br',
});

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
// Pages that need JavaScript (review L23)
// ---------------------------------------------------------------------------

export const NEEDS_JAVASCRIPT_DETAIL = "The page needs JavaScript to show its text, so the excerpt couldn't be checked. Cite another public page or the posting.";
// An app shell (`<div id="root"></div>` and its scripts) has next to no text in its HTML: the
// title, a "Loading…", a cookie notice. A short page with no scripts at all is static, so its
// text is all there and a missing excerpt is still `not_found`. Any page still verifies when
// it holds the excerpt.
const SHELL_CHARS = 200;
const LOADS_SCRIPTS = /<(?:no)?script(?![\p{L}\p{N}_-])/iu;
// A "please enable JavaScript" message marks a page as script-rendered only while its text is
// short enough to be the shell's chrome: a page with real text that says so somewhere (a
// comments widget, a banner) has its text in the HTML, and a missing excerpt there is still
// `not_found` (review L24: 5,000 characters let a short article's comments notice through).
const MESSAGE_PAGE_CHARS = 1000;
const WORD_JAVASCRIPT = /(?<![\p{L}\p{N}_])javascript(?![\p{L}\p{N}_])/iu;
// Visible text speaking to the browser, never about the skill: "JavaScript required" or "This
// role requires JavaScript" in a job posting does not count.
const BROWSER_NEEDS_JAVASCRIPT = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${[
  '(?:enable|turn\\s+on|switch\\s+on|activate|allow)\\s+(?:your\\s+)?javascript',
  'javascript\\s+(?:is\\s+|has\\s+been\\s+|seems\\s+to\\s+be\\s+|appears\\s+to\\s+be\\s+)?(?:disabled|turned\\s+off|switched\\s+off|not\\s+enabled|blocked)',
  'javascript\\s+(?:must|needs\\s+to|has\\s+to|should)\\s+be\\s+(?:enabled|turned\\s+on|switched\\s+on|on)',
  '(?:with|without)\\s+javascript\\s+(?:enabled|turned\\s+on|disabled)',
  '(?:requires?|needs?)\\s+javascript\\s+to\\s+(?:run|view|use|display|show|see|load|access|work|function|continue)',
  'javascript\\s+(?:is\\s+)?(?:required|needed|necessary)\\s+to\\s+(?:run|view|use|display|show|see|load|access|work|function|continue)',
  '(?:browser|page|site|website|web\\s+app|app)\\s+(?:requires|needs)\\s+javascript',
].join('|')})(?![\\p{L}\\p{N}_])`, 'iu');

/** Whether any `<noscript>` block's text mentions JavaScript. One pass over the markup. */
function noscriptMentionsJavaScript(html) {
  const lower = html.toLowerCase();
  let i = 0;
  while (i < lower.length) {
    const open = lower.indexOf('<noscript', i);
    if (open === -1) return false;
    if (/[a-z0-9_-]/u.test(lower[open + 9] ?? '')) { i = open + 9; continue; } // "<noscripts" is another tag
    const start = tagEnd(html, open + 1);
    const close = lower.indexOf('</noscript', start);
    if (WORD_JAVASCRIPT.test(htmlToText(html.slice(start, close === -1 ? html.length : close)))) return true;
    i = close === -1 ? lower.length : close + 10;
  }
  return false;
}

/**
 * Whether an HTML page shows its text only once JavaScript runs: scripts and almost no
 * visible text, or a short page whose `<noscript>` or visible text says JavaScript is needed.
 * Linear-time.
 * @param {string} html
 * @param {string} [text] the page's `htmlToText`, when already computed
 * @returns {boolean}
 */
export function needsJavaScript(html, text) {
  const source = typeof html === 'string' ? html : '';
  const visible = typeof text === 'string' ? text : htmlToText(source);
  if (visible.length >= MESSAGE_PAGE_CHARS) return false;
  if (visible.length < SHELL_CHARS && LOADS_SCRIPTS.test(source)) return true;
  return BROWSER_NEEDS_JAVASCRIPT.test(visible) || noscriptMentionsJavaScript(source);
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
const wordCount = part => part.split(' ').filter(Boolean).length;
const charCount = part => [...part].length;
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
 * Why an excerpt is too weak to verify, or null when it is strong enough. An excerpt needs
 * at least 10 characters. One with ellipses ("We are … the … team") could otherwise match
 * almost any page, so each part between ellipses needs at least 3 words or 15 characters,
 * and at least one part needs 6 words or more.
 * @param {string} excerpt
 * @returns {string|null}
 */
export function excerptProblem(excerpt) {
  const parts = fragments(excerpt);
  if (!parts.length) return 'No supporting excerpt to look for.';
  if (parts.length === 1) return charCount(parts[0]) < MIN_EXCERPT_CHARS ? `Excerpt is too short to verify (under ${MIN_EXCERPT_CHARS} characters).` : null;
  const weakPart = parts.some(part => wordCount(part) < 3 && charCount(part) < 15);
  if (weakPart || !parts.some(part => wordCount(part) >= 6)) {
    return 'Excerpt too weak to verify: with ellipses, each part needs at least 3 words (or 15 characters) and one part needs at least 6 words. Quote a longer passage.';
  }
  return null;
}

/**
 * Whether `excerpt` appears in `pageText`, ignoring case, quote and dash styles, whitespace
 * and edge punctuation. Ellipses in the excerpt may stand for any omitted text: the parts
 * must appear in order. An excerpt that `excerptProblem` rejects (empty, under 10
 * characters, or weak parts around ellipses) never matches.
 * @param {string} pageText
 * @param {string} excerpt
 * @returns {boolean}
 */
export function excerptMatches(pageText, excerpt) {
  if (excerptProblem(excerpt)) return false;
  return containsInOrder(normaliseForMatch(pageText), fragments(excerpt));
}

// ---------------------------------------------------------------------------
// Connecting: a guarded lookup, and the request transports
// ---------------------------------------------------------------------------

/** A lookup that refused the request; `kind` is 'blocked' (private answer) or 'lookup' (no answer). */
class GuardError extends Error {
  constructor(kind, host, message, code) { super(message); this.kind = kind; this.host = host; this.code = code; }
}
function lookupEntries(result) {
  return (Array.isArray(result) ? result : [result]).map(item => {
    const address = typeof item === 'string' ? item : item?.address;
    if (typeof address !== 'string' || !address) return null;
    return { address, family: isIP(address.split('%')[0]) || (item?.family === 6 || item?.family === 'IPv6' ? 6 : 4) };
  }).filter(Boolean);
}

/**
 * Wraps a resolver (`dns.promises.lookup`-shaped) as the callback `lookup` that
 * `net.connect` uses. It resolves the name once per call, rejects the connection if any
 * answer is private or local, and hands the socket only the answers it checked.
 */
function guardedLookup(resolve) {
  return (hostname, options, callback) => {
    if (typeof options === 'function') { callback = options; options = {}; }
    const all = Boolean(options?.all);
    Promise.resolve()
      .then(() => resolve(hostname, { all: true, verbatim: true }))
      .then(result => {
        const entries = lookupEntries(result);
        if (!entries.length) throw new GuardError('lookup', hostname, `Could not look up ${hostname}.`, 'ENOTFOUND');
        if (entries.some(entry => privateAddress(entry.address))) throw new GuardError('blocked', hostname, `${hostname} resolves to a private or local network address.`, 'EBLOCKED');
        return entries;
      }, error => {
        throw new GuardError('lookup', hostname, `Could not look up ${hostname}${error?.code ? ` (${error.code})` : ''}.`, error?.code ?? 'ENOTFOUND');
      })
      .then(
        entries => process.nextTick(() => (all ? callback(null, entries) : callback(null, entries[0].address, entries[0].family))),
        error => process.nextTick(() => callback(error)),
      );
  };
}

/**
 * The default transport: one GET over a fresh connection (`agent: false`) that resolves the
 * host only through the given `lookup`. Resolves to `{ status, headers, body }` with the
 * body still content-encoded. Exported for tests that wrap it; not part of the contract.
 * @param {string} url
 * @param {{ headers: object, lookup: Function, signal: AbortSignal }} init
 */
export function httpTransport(url, { headers, lookup, signal }) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const client = target.protocol === 'https:' ? https : http;
    const req = client.request(target, { method: 'GET', headers, lookup, agent: false, signal }, response => {
      resolve({ status: response.statusCode, headers: response.headers, body: response });
    });
    req.on('error', reject);
    req.end();
  });
}

function headerObject(headers) {
  if (headers && typeof headers.get === 'function' && typeof headers[Symbol.iterator] === 'function') return Object.fromEntries(headers);
  if (!headers || typeof headers !== 'object') return {};
  return Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
}
async function* bodyChunks(response) {
  if (typeof response?.arrayBuffer === 'function') yield new Uint8Array(await response.arrayBuffer());
  else if (typeof response?.text === 'function') yield new TextEncoder().encode(String(await response.text()));
}
/**
 * Adapts a fake `fetch` (test seam kept for older callers). `fetch` resolves names itself,
 * so this path checks DNS first but cannot pin the connection: never pass a real fetch.
 */
function fetchTransport(fetchImpl) {
  return async (url, { headers, lookup, signal }) => {
    await new Promise((resolve, reject) => lookup(new URL(url).hostname, { all: true }, error => (error ? reject(error) : resolve())));
    const { 'Accept-Encoding': _encoding, ...rest } = headers;
    const response = await fetchImpl(url, { method: 'GET', redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer', headers: rest, signal });
    return { status: response?.status, headers: headerObject(response?.headers), body: response?.body ?? bodyChunks(response), decoded: true };
  };
}

// ---------------------------------------------------------------------------
// Fetching one page
// ---------------------------------------------------------------------------

function headerValue(headers, name) {
  const value = headers?.[name];
  return Array.isArray(value) ? String(value[0] ?? '') : value === undefined || value === null ? '' : String(value);
}
function discard(body) {
  try {
    if (typeof body?.destroy === 'function') body.destroy();
    else if (typeof body?.cancel === 'function') body.cancel().catch(() => {});
    else body?.[Symbol.asyncIterator]?.().return?.()?.catch?.(() => {});
  } catch { /* nothing to release */ }
}
const DECODERS = { gzip: () => zlib.createGunzip(), 'x-gzip': () => zlib.createGunzip(), deflate: () => zlib.createInflate(), br: () => zlib.createBrotliDecompress() };

/** Reads at most `maxBytes` of decoded body, then stops the download. */
async function readLimited(body, maxBytes, encoding) {
  let source = body ?? [];
  if (encoding) {
    const decoder = DECODERS[encoding]();
    pipeline(source instanceof Readable ? source : Readable.from(source), decoder, () => {});
    source = decoder;
  }
  const chunks = []; let size = 0; let truncated = false;
  for await (const value of source) {
    const chunk = typeof value === 'string' ? new TextEncoder().encode(value) : value instanceof Uint8Array ? value : new Uint8Array(value);
    if (size + chunk.length > maxBytes) {
      chunks.push(chunk.subarray(0, maxBytes - size)); size = maxBytes; truncated = true;
      break; // leaving the loop destroys or cancels the stream, which stops the download
    }
    chunks.push(chunk); size += chunk.length;
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return { bytes, truncated };
}
function decode(bytes, contentType) {
  const label = /charset\s*=\s*"?([\w.:-]+)/iu.exec(contentType)?.[1] ?? 'utf-8';
  try { return new TextDecoder(label).decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}

/**
 * Fetches one URL with every safety check. Resolves (never rejects) to
 * `{ outcome: 'ok'|'blocked'|'unreachable'|'skipped', detail, text?, redirectedTo?, truncated?, checkedAt }`.
 * The time limit is the per-URL timeout or what is left of the call's budget, if less.
 * Once a budget timer fires the budget is spent: later URLs are skipped without a request,
 * even if the clock reads a moment before the deadline.
 */
async function fetchPage(url, { transport, lookup, timeoutMs, maxBytes, budget, clock, now }) {
  const done = result => ({ ...result, checkedAt: now().toISOString() });
  const remaining = budget.deadline - clock.now();
  if (budget.spent || remaining <= 0) return done({ outcome: 'skipped', detail: BUDGET_DETAIL });
  const byBudget = remaining < timeoutMs;
  const controller = new AbortController();
  const timedOut = byBudget ? { outcome: 'skipped', detail: BUDGET_DETAIL } : { outcome: 'unreachable', detail: `Timed out after ${timeoutMs} ms.` };
  let timer;
  const timeout = new Promise(resolve => {
    timer = clock.setTimeout(() => { if (byBudget) budget.spent = true; controller.abort(); resolve(timedOut); }, byBudget ? remaining : timeoutMs);
  });
  const attempt = async () => {
    let current = url;
    for (let hop = 0; ; hop++) {
      const problem = urlProblem(current);
      if (problem) return { outcome: 'blocked', detail: hop ? `Redirected to ${current}, which was blocked: ${problem}` : problem };
      let response;
      try {
        response = await transport(current, { method: 'GET', headers: { ...REQUEST_HEADERS }, lookup, signal: controller.signal });
      } catch (error) {
        const guard = error instanceof GuardError ? error : error?.cause instanceof GuardError ? error.cause : null;
        if (guard?.kind === 'blocked') return { outcome: 'blocked', detail: `${guard.host} resolves to a private or local network address${hop ? ' (after a redirect)' : ''}, so it was not fetched.` };
        if (guard) return { outcome: 'unreachable', detail: guard.message };
        throw error;
      }
      const status = Number(response?.status);
      const headers = response?.headers ?? {};
      if (REDIRECTS.has(status)) {
        const location = headerValue(headers, 'location');
        discard(response.body);
        if (!location) return { outcome: 'unreachable', detail: `HTTP ${status} redirect without a destination.` };
        if (hop >= MAX_REDIRECTS) return { outcome: 'unreachable', detail: `More than ${MAX_REDIRECTS} redirects.` };
        try { const next = new URL(location, current); next.hash = ''; current = next.href; } catch { return { outcome: 'blocked', detail: 'Redirected to an invalid link.' }; }
        continue;
      }
      if (!(status >= 200 && status < 300)) { discard(response?.body); return { outcome: 'unreachable', detail: `HTTP ${Number.isFinite(status) ? status : 'error'}.` }; }
      const contentType = headerValue(headers, 'content-type').toLowerCase();
      const mime = contentType.split(';')[0].trim();
      const html = mime === 'text/html' || mime === 'application/xhtml+xml';
      if (mime && !html && !mime.startsWith('text/')) { discard(response.body); return { outcome: 'skipped', detail: `Not an HTML or text page (${mime}), so the excerpt was not checked.` }; }
      const encoding = response.decoded ? '' : headerValue(headers, 'content-encoding').trim().toLowerCase().replace(/^identity$/u, '');
      if (encoding && !DECODERS[encoding]) { discard(response.body); return { outcome: 'skipped', detail: `The page uses an unsupported content encoding (${encoding}), so the excerpt was not checked.` }; }
      const { bytes, truncated } = await readLimited(response.body, maxBytes, encoding);
      if (!mime && bytes.subarray(0, 1024).includes(0)) return { outcome: 'skipped', detail: 'Not an HTML or text page (binary content), so the excerpt was not checked.' };
      const raw = decode(bytes, contentType);
      const looksHtml = html || (!mime && /<(?:!doctype|html|head|body|p|div)\b/iu.test(raw.slice(0, 2048)));
      const text = looksHtml ? htmlToText(raw) : raw.replace(/\s+/gu, ' ').trim();
      return { outcome: 'ok', text, needsScript: looksHtml && needsJavaScript(raw, text), redirectedTo: hop ? current : null, truncated };
    }
  };
  try {
    return done(await Promise.race([timeout, attempt()]));
  } catch (error) {
    if (controller.signal.aborted) return done(timedOut);
    const code = error?.code ?? error?.cause?.code;
    return done({ outcome: 'unreachable', detail: `Could not fetch the page${code ? ` (${code})` : error?.name ? ` (${error.name})` : ''}.` });
  } finally {
    clock.clearTimeout(timer);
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
 * is fetched at most once: GET, no cookies or credentials, gzip/deflate/br decoded, at most
 * 3 redirects, each hop a fresh connection to a checked address (see the module header).
 * Each URL has a timeout covering DNS, redirects and body; bodies over `maxBytes` are cut
 * off and checked on what was read, as the detail says. The whole call has a time budget
 * (`totalTimeoutMs`): URLs not checked by then are `skipped`. Never throws.
 *
 * A claim is `{ id, sourceUrls: [url], supportExcerpt }` (`excerpt` is also accepted). With
 * several URLs the most informative outcome wins: verified, then not_found, unreachable,
 * skipped, blocked. Claims with no URL or an excerpt that `excerptProblem` rejects are
 * `skipped` without fetching. A page that needs JavaScript to show its text (`needsJavaScript`)
 * and lacks the excerpt is `skipped` with `NEEDS_JAVASCRIPT_DETAIL`, not `not_found`.
 *
 * Seams for tests: `lookup` (a `dns.promises.lookup`-shaped resolver) and `request`
 * (`httpTransport`-shaped: `(url, { method, headers, lookup, signal })` resolving to
 * `{ status, headers, body }`, which must connect only through the `lookup` it is given).
 * `fetchImpl` is an older seam for fake `fetch` functions; the built-in `fetch` is ignored
 * because it would resolve the name again. `clock` (`{ now(): ms, setTimeout, clearTimeout }`,
 * monotonic `performance.now` by default) runs the timeouts and the budget, so a test can
 * advance time instead of sleeping; `now` only dates the results.
 *
 * @param {object[]} claims
 * @param {{ request?: Function, fetchImpl?: Function, lookup?: Function, timeoutMs?: number,
 *   totalTimeoutMs?: number, maxBytes?: number, concurrency?: number, maxUrls?: number,
 *   now?: () => Date, clock?: { now: () => number, setTimeout: Function, clearTimeout: Function } }} [options]
 *   `totalTimeoutMs` defaults to 45000; `maxUrls` (default 50) bounds distinct URLs per call.
 * @returns {Promise<{id: *, status: 'verified'|'not_found'|'unreachable'|'blocked'|'skipped', url: string|null, checkedAt: string, detail: string}[]>}
 */
export async function verifyClaims(claims, {
  request, fetchImpl, lookup = dns.promises.lookup, timeoutMs = 10000, totalTimeoutMs = 45000,
  maxBytes = 3_000_000, concurrency = 4, maxUrls = 50, now = () => new Date(), clock,
} = {}) {
  const timing = clockOf(clock);
  const startedAt = timing.now();
  const transport = typeof request === 'function' ? request
    : typeof fetchImpl === 'function' && fetchImpl !== globalThis.fetch ? fetchTransport(fetchImpl)
      : httpTransport;
  const options = {
    transport, lookup: guardedLookup(typeof lookup === 'function' ? lookup : dns.promises.lookup), now,
    timeoutMs: clamp(timeoutMs, 1, 120000, 10000), maxBytes: clamp(maxBytes, 1, 50_000_000, 3_000_000),
    clock: timing, budget: { deadline: startedAt + clamp(totalTimeoutMs, 1, 600000, 45000), spent: false },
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
    const weak = excerptProblem(excerpt);
    if (weak) return { id, skip: weak, url: urls[0] };
    return { id, urls, parts: fragments(excerpt) };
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
          // A script-rendered page lacks the excerpt because its text isn't in the HTML, not
          // because the excerpt is wrong: that is not checked, rather than not found (review L23).
          candidate = found
            ? { status: 'verified', detail: `Excerpt found on the page${moved}.` }
            : page.needsScript ? { status: 'skipped', detail: NEEDS_JAVASCRIPT_DETAIL }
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
