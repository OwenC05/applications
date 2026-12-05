import test from 'node:test';
import assert from 'node:assert/strict';
import { isPublicHttpUrl, htmlToText, excerptMatches, verifyClaims, USER_AGENT } from '../src/verify.mjs';

const PUBLIC = [{ address: '93.184.215.14', family: 4 }];
const html = body => () => new Response(`<!doctype html><html><head><title>Acme</title></head><body>${body}</body></html>`, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
const redirect = location => () => new Response(null, { status: 302, headers: { location } });
const FIXED_NOW = () => new Date('2026-12-05T10:00:00.000Z');

/** A fake network: routes map URL → response factory; addresses map host → DNS answer. */
function fakeNet(routes, addresses = {}) {
  const calls = []; const lookups = [];
  return {
    calls, lookups,
    lookup: async (host, options) => { lookups.push({ host, options }); if (addresses[host] instanceof Error) throw addresses[host]; return addresses[host] ?? PUBLIC; },
    fetchImpl: async (url, init) => { calls.push({ url, init }); const route = routes[url]; return route ? route(init) : new Response('missing', { status: 404 }); },
  };
}
const claim = (id, url, excerpt) => ({ id, text: 'claim', sourceUrls: Array.isArray(url) ? url : [url], supportExcerpt: excerpt });
const statuses = results => results.map(result => result.status);

test('isPublicHttpUrl allows public http(s) names and rejects everything else', () => {
  for (const url of ['https://www.example.com/careers', 'http://example.co.uk/jobs?id=1#top', 'https://jobs.example.com:8443/x', 'https://example.com./about', new URL('https://example.org/')]) assert.equal(isPublicHttpUrl(url), true, String(url));
  for (const url of [
    'ftp://example.com/file', 'javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,hi', 'https://user:pw@example.com/', 'https://user@example.com/',
    'http://127.0.0.1/', 'http://10.0.0.1/', 'http://8.8.8.8/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[fc00::1]/', 'http://[2606:4700::1111]/',
    'http://localhost:3000/', 'http://LOCALHOST/', 'http://app.localhost/', 'http://printer.local/', 'http://intranet/', 'http://db.internal/', 'http://nas.home.arpa/',
    'not a url', '', null, undefined, 42,
  ]) assert.equal(isPublicHttpUrl(url), false, String(url));
});

test('htmlToText drops non-visible content, decodes entities and collapses whitespace', () => {
  const page = `<!DOCTYPE html><html><head><title>About</title><style>p { color: red }</style>
    <script>var secret = "We value integrity";</script><script type="application/ld+json">{"a":"<p>hidden</p>"}</script></head>
    <body><noscript>Enable JavaScript</noscript><template><p>template text</p></template><!-- a comment -->
    <h1>About&nbsp;Acme</h1><p>Acme&#8217;s graduate scheme &amp; training&#x2014;three&nbsp;&nbsp;rotations&hellip;</p>
    <p title="a > b" data-x='it"s'>Ex<b>am</b>ple<br>next</p><div>3 &lt; 5 and 3 < 5</div><p>Smart &#146;quotes&#147; &unknown; &amp ok</p></body></html>`;
  assert.equal(htmlToText(page), 'About About Acme Acme’s graduate scheme & training—three rotations… Example next 3 < 5 and 3 < 5 Smart ’quotes“ &unknown; & ok');
  assert.equal(htmlToText('<p>one</p><p>two</p>'), 'one two');
  assert.equal(htmlToText('<script>never closed'), '');
  assert.equal(htmlToText('&#0; &#xD800; &#1114112;'), `${String.fromCharCode(0xFFFD)} ${String.fromCharCode(0xFFFD)} ${String.fromCharCode(0xFFFD)}`);
  assert.equal(htmlToText(undefined), '');
  const started = Date.now();
  htmlToText('<a title="'.repeat(50000) + '<p>x'.repeat(50000));
  assert.ok(Date.now() - started < 2000, 'pathological markup stays fast');
});

test('excerptMatches tolerates quotes, dashes, case, whitespace and ellipses', () => {
  const page = htmlToText('<p>At Acme, we’re building the UK’s fastest-growing payments platform — and we hire “curious” graduates every September.</p><p>Training lasts two years.</p>');
  assert.ok(excerptMatches(page, "we're building the UK's fastest-growing payments platform"));
  assert.ok(excerptMatches(page, 'payments platform - and we hire "curious" graduates'));
  assert.ok(excerptMatches(page, 'payments platform – and we hire'));
  assert.ok(excerptMatches(page, 'PAYMENTS   platform\n—\tand WE hire'));
  assert.ok(excerptMatches(page, 'At Acme … graduates every September'));
  assert.ok(excerptMatches(page, 'At Acme ... payments platform [...] Training lasts two years.'));
  assert.ok(excerptMatches(page, '“we hire curious graduates”') === false, 'words must be present');
  assert.ok(excerptMatches(page, '"Training lasts two years."'), 'edge quotes and punctuation are ignored');
  assert.ok(!excerptMatches(page, 'Training lasts … At Acme'), 'ellipsis fragments must appear in order');
  assert.ok(!excerptMatches(page, 'payments platform for banks'));
  assert.ok(excerptMatches(`Hours:${String.fromCharCode(0xA0)}nine to five`, 'Hours: nine to five'), 'non-breaking spaces count as spaces');
  for (const empty of ['', '   ', '…', '...', null, undefined]) assert.equal(excerptMatches(page, empty), false);
});

test('verifyClaims verifies and reports not_found, with safe request options', async () => {
  const net = fakeNet({ 'https://www.example.com/about': html('<p>Acme&#8217;s graduate scheme rotates through three teams.</p>') });
  const results = await verifyClaims([
    claim('fact-1', 'https://WWW.example.com/about', "Acme's graduate scheme rotates through three teams"),
    claim('fact-2', 'https://www.example.com/about', 'Acme pays the highest salaries in London'),
  ], { ...net, now: FIXED_NOW });
  assert.deepEqual(results, [
    { id: 'fact-1', status: 'verified', url: 'https://WWW.example.com/about', checkedAt: '2026-12-05T10:00:00.000Z', detail: 'Excerpt found on the page.' },
    { id: 'fact-2', status: 'not_found', url: 'https://www.example.com/about', checkedAt: '2026-12-05T10:00:00.000Z', detail: 'Page fetched, but the excerpt was not found on it.' },
  ]);
  assert.equal(net.calls.length, 1, 'one fetch for the shared URL');
  const init = net.calls[0].init;
  assert.equal(init.method, 'GET');
  assert.equal(init.redirect, 'manual');
  assert.equal(init.credentials, 'omit');
  assert.deepEqual(Object.keys(init.headers).sort(), ['Accept', 'User-Agent']);
  assert.equal(init.headers['User-Agent'], 'Application-Copilot/0.2 (+local research verification)');
  assert.equal(USER_AGENT, init.headers['User-Agent']);
  assert.ok(init.signal instanceof AbortSignal);
  assert.deepEqual(net.lookups[0], { host: 'www.example.com', options: { all: true, verbatim: true } });
});

test('redirects are followed up to 3 times and every hop is re-checked', async () => {
  const net = fakeNet({
    'https://example.com/a': redirect('/b'),
    'https://example.com/b': redirect('https://www.example.com/c'),
    'https://www.example.com/c': html('<p>Final page with the excerpt text.</p>'),
    'https://example.com/private-ip': redirect('http://10.0.0.5/admin'),
    'https://example.com/private-dns': redirect('https://intranet.example.com/'),
    'https://example.com/loop1': redirect('/loop2'), 'https://example.com/loop2': redirect('/loop3'),
    'https://example.com/loop3': redirect('/loop4'), 'https://example.com/loop4': redirect('/loop5'),
    'https://example.com/three1': redirect('/three2'), 'https://example.com/three2': redirect('/three3'),
    'https://example.com/three3': redirect('/three4'), 'https://example.com/three4': html('<p>Made it after three redirects.</p>'),
    'https://example.com/nowhere': () => new Response(null, { status: 301 }),
    'https://example.com/to-localhost': redirect('http://localhost:8080/'),
  }, { 'intranet.example.com': [{ address: '192.168.1.20', family: 4 }] });
  const results = await verifyClaims([
    claim('ok', 'https://example.com/a', 'Final page with the excerpt'),
    claim('ip', 'https://example.com/private-ip', 'Anything at all here'),
    claim('dns', 'https://example.com/private-dns', 'Anything at all here'),
    claim('loop', 'https://example.com/loop1', 'Anything at all here'),
    claim('three', 'https://example.com/three1', 'Made it after three redirects'),
    claim('nowhere', 'https://example.com/nowhere', 'Anything at all here'),
    claim('local', 'https://example.com/to-localhost', 'Anything at all here'),
  ], net);
  assert.deepEqual(statuses(results), ['verified', 'blocked', 'blocked', 'unreachable', 'verified', 'unreachable', 'blocked']);
  assert.match(results[0].detail, /after redirecting to https:\/\/www\.example\.com\/c/u);
  assert.match(results[1].detail, /Redirected to http:\/\/10\.0\.0\.5\/admin, which was blocked/u);
  assert.match(results[2].detail, /intranet\.example\.com resolves to a private or local network address \(after a redirect\)/u);
  assert.match(results[3].detail, /More than 3 redirects/u);
  assert.ok(!net.calls.some(call => ['10.0.0.5', 'intranet.example.com', 'localhost'].includes(new URL(call.url).hostname)), 'blocked hops are never fetched');
});

test('DNS answers in private, loopback, link-local and unique-local ranges are blocked', async () => {
  const hosts = {
    'ten.example.com': [{ address: '10.20.30.40', family: 4 }], 'loop.example.com': [{ address: '127.0.0.1', family: 4 }],
    'meta.example.com': [{ address: '169.254.169.254', family: 4 }], 'v6loop.example.com': [{ address: '::1', family: 6 }],
    'ula.example.com': [{ address: 'fc00::1', family: 6 }], 'ula2.example.com': [{ address: 'fd12:3456:789a::1', family: 6 }],
    'mapped.example.com': [{ address: '::ffff:10.0.0.1', family: 6 }], 'mapped-hex.example.com': [{ address: '::ffff:7f00:1', family: 6 }],
    'cgnat.example.com': [{ address: '100.64.0.1', family: 4 }], 'linklocal6.example.com': [{ address: 'fe80::1%eth0', family: 6 }],
    'mixed.example.com': [{ address: '93.184.215.14', family: 4 }, { address: '192.168.0.10', family: 4 }],
    'zero.example.com': [{ address: '0.0.0.0', family: 4 }], 'garbage.example.com': [{ address: 'not-an-ip', family: 4 }],
    'public6.example.com': [{ address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 }], 'string.example.com': '93.184.215.14',
  };
  const routes = Object.fromEntries(Object.keys(hosts).map(host => [`https://${host}/`, html('<p>Public page content here.</p>')]));
  const net = fakeNet(routes, hosts);
  const results = await verifyClaims(Object.keys(hosts).map(host => claim(host, `https://${host}/`, 'Public page content here')), net);
  assert.deepEqual(Object.fromEntries(results.map(result => [result.id, result.status])), {
    'ten.example.com': 'blocked', 'loop.example.com': 'blocked', 'meta.example.com': 'blocked', 'v6loop.example.com': 'blocked',
    'ula.example.com': 'blocked', 'ula2.example.com': 'blocked', 'mapped.example.com': 'blocked', 'mapped-hex.example.com': 'blocked',
    'cgnat.example.com': 'blocked', 'linklocal6.example.com': 'blocked', 'mixed.example.com': 'blocked', 'zero.example.com': 'blocked',
    'garbage.example.com': 'blocked', 'public6.example.com': 'verified', 'string.example.com': 'verified',
  });
  assert.deepEqual(net.calls.map(call => call.url).sort(), ['https://public6.example.com/', 'https://string.example.com/']);
});

test('IP-literal, localhost and non-http URLs are blocked without DNS or fetch', async () => {
  const net = fakeNet({});
  const urls = ['http://127.0.0.1/', 'http://10.1.1.1/x', 'http://8.8.8.8/', 'http://[::1]/', 'http://[fd00::5]/', 'http://localhost:4317/api', 'http://dev.localhost/', 'http://box.local/', 'ftp://example.com/', 'https://u:p@example.com/', 'not a url'];
  const results = await verifyClaims(urls.map((url, i) => claim(`c${i}`, url, 'Some excerpt text here')), net);
  assert.deepEqual([...new Set(statuses(results))], ['blocked']);
  assert.deepEqual(results.map(result => result.url), urls);
  assert.equal(net.lookups.length, 0);
  assert.equal(net.calls.length, 0);
});

test('DNS failures and HTTP errors are unreachable', async () => {
  const notFound = Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
  const net = fakeNet({ 'https://example.com/500': () => new Response('oops', { status: 500 }) }, { 'gone.example.com': notFound, 'empty.example.com': [] });
  const results = await verifyClaims([
    claim('dns', 'https://gone.example.com/', 'Some excerpt text here'), claim('none', 'https://empty.example.com/', 'Some excerpt text here'),
    claim('404', 'https://example.com/missing', 'Some excerpt text here'), claim('500', 'https://example.com/500', 'Some excerpt text here'),
  ], net);
  assert.deepEqual(statuses(results), ['unreachable', 'unreachable', 'unreachable', 'unreachable']);
  assert.deepEqual(results.map(result => result.detail), ['Could not look up gone.example.com (ENOTFOUND).', 'Could not look up empty.example.com.', 'HTTP 404.', 'HTTP 500.']);
});

test('oversize bodies are truncated at maxBytes and checked on that prefix only', async () => {
  let cancelled = false;
  const endless = () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('<p>The excerpt is near the start of the page.</p>')); },
    pull(controller) { controller.enqueue(new TextEncoder().encode('<p>filler filler filler filler</p>')); },
    cancel() { cancelled = true; },
  }), { status: 200, headers: { 'content-type': 'text/html' } });
  const net = fakeNet({ 'https://example.com/big': endless, 'https://example.com/big2': endless });
  const results = await verifyClaims([
    claim('early', 'https://example.com/big', 'The excerpt is near the start'),
    claim('late', 'https://example.com/big2', 'text that only appears after the limit'),
  ], { ...net, maxBytes: 200 });
  assert.deepEqual(statuses(results), ['verified', 'not_found']);
  assert.equal(results[1].detail, 'Page fetched, but the excerpt was not found on it. The page is larger than 200 bytes; only the first 200 bytes were checked.');
  assert.ok(cancelled, 'the rest of the body is not downloaded');
});

test('timeouts cover fetch, slow bodies and fetch implementations that ignore the abort signal', async () => {
  const net = fakeNet({
    'https://example.com/hang': () => new Promise(() => {}),
    'https://example.com/abortable': init => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))),
    'https://example.com/slow-body': () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('<p>partial')); } }), { status: 200, headers: { 'content-type': 'text/html' } }),
    'https://example.com/fast': html('<p>Fast page with the words.</p>'),
  });
  const started = Date.now();
  const results = await verifyClaims(['hang', 'abortable', 'slow-body', 'fast'].map(path => claim(path, `https://example.com/${path}`, path === 'fast' ? 'Fast page with the words' : 'Some excerpt text here')), { ...net, timeoutMs: 50 });
  assert.ok(Date.now() - started < 2000);
  assert.deepEqual(statuses(results), ['unreachable', 'unreachable', 'unreachable', 'verified']);
  for (const result of results.slice(0, 3)) assert.equal(result.detail, 'Timed out after 50 ms.');
  const hanging = fakeNet({}, { 'slow-dns.example.com': undefined });
  hanging.lookup = () => new Promise(() => {});
  assert.deepEqual(statuses(await verifyClaims([claim('dns', 'https://slow-dns.example.com/', 'Some excerpt text here')], { ...hanging, timeoutMs: 30 })), ['unreachable']);
});

test('text/plain is checked, binary and non-text types are skipped', async () => {
  let pdfCancelled = false;
  const net = fakeNet({
    'https://example.com/notes.txt': () => new Response('Plain   text\nwith the excerpt inside it.', { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } }),
    'https://example.com/report.pdf': () => new Response(new ReadableStream({ cancel() { pdfCancelled = true; } }), { status: 200, headers: { 'content-type': 'application/pdf' } }),
    'https://example.com/image': () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]), { status: 200 }),
    'https://example.com/untyped': () => new Response('<html><body><p>Untyped html with the excerpt.</p></body></html>', { status: 200 }),
    'https://example.com/latin1': () => new Response(new Uint8Array([0x43, 0x61, 0x66, 0xE9, 0x20, 0x6f, 0x70, 0x65, 0x6e, 0x73, 0x20, 0x64, 0x61, 0x69, 0x6c, 0x79]), { status: 200, headers: { 'content-type': 'text/html; charset=iso-8859-1' } }),
  });
  const results = await verifyClaims([
    claim('txt', 'https://example.com/notes.txt', 'Plain text with the excerpt'), claim('pdf', 'https://example.com/report.pdf', 'Some excerpt text here'),
    claim('png', 'https://example.com/image', 'Some excerpt text here'), claim('untyped', 'https://example.com/untyped', 'Untyped html with the excerpt'),
    claim('latin1', 'https://example.com/latin1', 'Café opens daily'),
  ], net);
  assert.deepEqual(statuses(results), ['verified', 'skipped', 'skipped', 'verified', 'verified']);
  assert.equal(results[1].detail, 'Not an HTML or text page (application/pdf), so the excerpt was not checked.');
  assert.equal(results[2].detail, 'Not an HTML or text page (binary content), so the excerpt was not checked.');
  assert.equal(pdfCancelled, true, 'a skipped body is cancelled, not downloaded');
});

test('a URL shared by many claims is fetched once, fragments included', async () => {
  const net = fakeNet({ 'https://example.com/careers': html('<p>Graduates join one of four teams in London.</p>') });
  const claims = Array.from({ length: 12 }, (_, i) => claim(`c${i}`, i % 2 ? 'https://example.com/careers#teams' : 'https://example.com/careers', i % 3 ? 'Graduates join one of four teams' : 'not on the page at all'));
  const results = await verifyClaims(claims, net);
  assert.equal(net.calls.length, 1);
  assert.equal(net.lookups.length, 1);
  assert.equal(results.length, 12);
  assert.equal(results[1].url, 'https://example.com/careers#teams', 'the claim’s own URL is reported');
  assert.deepEqual(statuses(results).slice(0, 4), ['not_found', 'verified', 'verified', 'not_found']);
});

test('no more than `concurrency` fetches run at once', async () => {
  let inFlight = 0; let peak = 0;
  const routes = {};
  for (let i = 0; i < 10; i++) {
    routes[`https://site${i}.example.com/`] = async () => {
      inFlight++; peak = Math.max(peak, inFlight);
      await new Promise(resolve => setTimeout(resolve, 10));
      inFlight--;
      return html('<p>Shared words on every page.</p>')();
    };
  }
  const net = fakeNet(routes);
  const results = await verifyClaims(Object.keys(routes).map((url, i) => claim(`c${i}`, url, 'Shared words on every page')), { ...net, concurrency: 3 });
  assert.equal(peak, 3);
  assert.equal(net.calls.length, 10);
  assert.deepEqual([...new Set(statuses(results))], ['verified']);
});

test('with several sources the most informative outcome wins', async () => {
  const net = fakeNet({
    'https://example.com/has-it': html('<p>The words are here on this page.</p>'),
    'https://example.com/lacks-it': html('<p>Something else entirely.</p>'),
  });
  const results = await verifyClaims([
    claim('a', ['http://127.0.0.1/', 'https://example.com/has-it'], 'The words are here'),
    claim('b', ['https://example.com/missing', 'https://example.com/lacks-it'], 'The words are here'),
    claim('c', ['http://localhost/', 'https://example.com/missing'], 'The words are here'),
  ], net);
  assert.deepEqual(results.map(result => [result.status, result.url]), [
    ['verified', 'https://example.com/has-it'], ['not_found', 'https://example.com/lacks-it'], ['unreachable', 'https://example.com/missing'],
  ]);
});

test('claims without URLs or usable excerpts are skipped without fetching; maxUrls bounds a call', async () => {
  const net = fakeNet({});
  const results = await verifyClaims([
    { id: 'no-url', sourceUrls: [], supportExcerpt: 'Some excerpt text here' }, { id: 'no-excerpt', sourceUrls: ['https://example.com/'] },
    { id: 'short', sourceUrls: ['https://example.com/'], supportExcerpt: 'London' }, { id: 'dots', sourceUrls: ['https://example.com/'], excerpt: '… …' },
  ], { ...net, now: FIXED_NOW });
  assert.deepEqual(results, [
    { id: 'no-url', status: 'skipped', url: null, checkedAt: '2026-12-05T10:00:00.000Z', detail: 'No source URL to check.' },
    { id: 'no-excerpt', status: 'skipped', url: 'https://example.com/', checkedAt: '2026-12-05T10:00:00.000Z', detail: 'No supporting excerpt to look for.' },
    { id: 'short', status: 'skipped', url: 'https://example.com/', checkedAt: '2026-12-05T10:00:00.000Z', detail: 'Excerpt is too short to verify (under 10 characters).' },
    { id: 'dots', status: 'skipped', url: 'https://example.com/', checkedAt: '2026-12-05T10:00:00.000Z', detail: 'No supporting excerpt to look for.' },
  ]);
  assert.equal(net.calls.length + net.lookups.length, 0);
  const many = fakeNet({});
  const capped = await verifyClaims(Array.from({ length: 5 }, (_, i) => claim(`c${i}`, `https://s${i}.example.com/`, 'Some excerpt text here')), { ...many, maxUrls: 2 });
  assert.deepEqual(statuses(capped), ['unreachable', 'unreachable', 'skipped', 'skipped', 'skipped']);
  assert.equal(many.calls.length, 2);
});

test('verifyClaims never throws, whatever the input or the network does', async () => {
  const net = {
    lookup: async host => { if (host === 'throws.example.com') throw new TypeError('boom'); return PUBLIC; },
    fetchImpl: (url) => {
      if (url.includes('sync')) throw new Error('synchronous failure');
      if (url.includes('reject')) return Promise.reject(new TypeError('fetch failed'));
      if (url.includes('null')) return null;
      if (url.includes('weird')) return { status: 200, headers: {}, text: async () => 'weird body with words' };
      return html('<p>Good page with the expected words.</p>')();
    },
  };
  const results = await verifyClaims([
    claim('sync', 'https://sync.example.com/', 'Some excerpt text here'), claim('reject', 'https://reject.example.com/', 'Some excerpt text here'),
    claim('null', 'https://null.example.com/', 'Some excerpt text here'), claim('dns', 'https://throws.example.com/', 'Some excerpt text here'),
    claim('weird', 'https://weird.example.com/', 'weird body with words'), claim('good', 'https://good.example.com/', 'Good page with the expected words'),
    null, 7, 'text', { id: 'junk', sourceUrls: [null, 5, '  ', 'https://good.example.com/'], supportExcerpt: 'Good page with the expected words' },
  ], net);
  assert.deepEqual(statuses(results), ['unreachable', 'unreachable', 'unreachable', 'unreachable', 'verified', 'verified', 'skipped', 'skipped', 'skipped', 'verified']);
  assert.equal(results[1].detail, 'Could not fetch the page (TypeError).');
  for (const bad of [null, undefined, 'x', 5, {}]) assert.deepEqual(await verifyClaims(bad, net), []);
  assert.deepEqual(statuses(await verifyClaims([claim('x', 'https://good.example.com/', 'Good page with the expected words')], { ...net, timeoutMs: 'soon', concurrency: -3, maxBytes: NaN })), ['verified']);
});
