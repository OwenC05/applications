import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import zlib from 'node:zlib';
import { isPublicHttpUrl, htmlToText, excerptMatches, excerptProblem, verifyClaims, httpTransport, USER_AGENT, needsJavaScript, NEEDS_JAVASCRIPT_DETAIL } from '../src/verify.mjs';

const PUBLIC_IP = '93.184.215.14';
const PUBLIC = [{ address: PUBLIC_IP, family: 4 }];
const html = body => () => new Response(`<!doctype html><html><head><title>Acme</title></head><body>${body}</body></html>`, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
const redirect = location => () => new Response(null, { status: 302, headers: { location } });
const FIXED_NOW = () => new Date('2026-12-05T10:00:00.000Z');

/** Resolves a host through the guarded lookup verifyClaims hands its transport, as a socket would. */
const connectThrough = (lookup, url) => new Promise((resolve, reject) => lookup(new URL(url).hostname, { all: true }, (error, addresses) => (error ? reject(error) : resolve(addresses))));

/**
 * A fake network on the `request` seam: routes map URL → Response factory; addresses map
 * host → DNS answer. Each request first resolves through the lookup it is given, like a socket.
 */
function fakeNet(routes, addresses = {}) {
  const calls = []; const lookups = [];
  return {
    calls, lookups,
    lookup: async (host, options) => { lookups.push({ host, options }); if (addresses[host] instanceof Error) throw addresses[host]; return addresses[host] ?? PUBLIC; },
    request: async (url, init) => {
      await connectThrough(init.lookup, url);
      calls.push({ url, init });
      const route = routes[url];
      const response = route ? await route(init) : new Response('missing', { status: 404 });
      return { status: response.status, headers: Object.fromEntries(response.headers), body: response.body };
    },
  };
}
const claim = (id, url, excerpt) => ({ id, text: 'claim', sourceUrls: Array.isArray(url) ? url : [url], supportExcerpt: excerpt });
const statuses = results => results.map(result => result.status);

/**
 * Whether `fn` on pathological input stays fast and linear, or what went wrong (null if fine).
 * Measured in CPU time, which doesn't grow while the process waits for a core on a loaded
 * machine, and as a ratio: 4x the input costs about 4x when linear and 16x when quadratic.
 * Each side repeats until 60 ms of CPU (Windows counts CPU time in ~16 ms ticks) and is the
 * best of up to 3 rounds; a 2 s ceiling per call catches anything slow either way.
 */
function scalingProblem(fn, makeInput, n = 12500) {
  const cpuMs = () => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };
  const perCall = input => {
    const start = cpuMs(); let calls = 0;
    do { fn(input); calls++; } while (cpuMs() - start < 60 && calls < 1000);
    return (cpuMs() - start) / calls;
  };
  const small = makeInput(n); const large = makeInput(4 * n);
  perCall(small); // warm up
  const linear = best => best.large <= Math.max(best.small * 10, best.small + 20);
  let best = { small: Infinity, large: Infinity };
  for (let round = 0; round < 3; round++) {
    best = { small: Math.min(best.small, perCall(small)), large: Math.min(best.large, perCall(large)) };
    if (linear(best)) break;
  }
  if (best.large >= 2000) return `${best.large.toFixed(1)} ms of CPU at ${4 * n}`;
  return linear(best) ? null : `${best.small.toFixed(1)} ms at ${n}, ${best.large.toFixed(1)} ms at ${4 * n}`;
}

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
  assert.equal(scalingProblem(htmlToText, n => '<a title="'.repeat(n) + '<p>x'.repeat(n)), null, 'pathological markup stays fast and linear (review L19)');
});

test('a page that needs JavaScript to show its text is skipped, not not_found (review L23)', async () => {
  const page = markup => () => new Response(markup, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
  const doc = (head, body) => `<!doctype html><html><head><title>Northwind Careers</title>${head}</head><body>${body}</body></html>`;
  const BUNDLE = '<script defer src="/static/js/main.4f2a9c.js"></script>';
  const prose = n => Array.from({ length: n }, (_, i) => `<p>Paragraph ${i + 1}: Northwind plans delivery routes for councils, and graduates join a team in Leeds.</p>`).join('');
  const SKILLS = '<h2>What you bring</h2><p>Experience with JavaScript required. This role requires JavaScript and SQL. JavaScript is required for the front-end work.</p>';
  const net = fakeNet({
    // The review's case: a React-style shell, with nothing in its HTML but a mount point and a noscript message.
    'https://careers.example.com/shell': page(doc(BUNDLE, '<noscript>You need to enable JavaScript to run this app.</noscript><div id="root"></div>')),
    'https://careers.example.com/next': page(doc(`<script id="__NEXT_DATA__" type="application/json">{"props":{}}</script>${BUNDLE}`, '<div id="__next"><p>Loading…</p></div>')),
    // Shell chrome (menus, a cookie notice) that says JavaScript is needed in its visible text.
    'https://careers.example.com/chrome': page(doc(BUNDLE, `<nav>${'<a href="/x">Careers at Northwind</a> '.repeat(20)}</nav><p>Please enable JavaScript to view this page.</p><div id="app"></div>`)),
    'https://careers.example.com/short': page(doc(BUNDLE, '<div id="root"><p>Northwind opened a Leeds office in 2025.</p></div>')),
    'https://www.example.com/static': page(doc('', '<p>Northwind opened a Leeds office in 2025.</p>')),
    // A long, ordinary page: a noscript tracking pixel, a "please enable JavaScript" notice for a widget, and a
    // job posting that names JavaScript as a skill. Its text is all in the HTML.
    'https://www.example.com/long': page(doc(BUNDLE, `<noscript><img src="/pixel.gif" alt=""></noscript>${prose(60)}${SKILLS}<noscript>Please enable JavaScript to see the comments.</noscript>`)),
    // A mid-length posting with scripts that mentions JavaScript only as a skill.
    'https://www.example.com/posting': page(doc(BUNDLE, `${prose(5)}${SKILLS}`)),
  });
  const excerpt = 'Northwind opened a Leeds office in 2025';
  const results = await verifyClaims([
    claim('shell', 'https://careers.example.com/shell', excerpt),
    claim('next', 'https://careers.example.com/next', excerpt),
    claim('chrome', 'https://careers.example.com/chrome', excerpt),
    claim('short', 'https://careers.example.com/short', excerpt),
    claim('static-found', 'https://www.example.com/static', excerpt),
    claim('static-missing', 'https://www.example.com/static', 'Northwind has 400 staff'),
    claim('long', 'https://www.example.com/long', excerpt),
    claim('posting', 'https://www.example.com/posting', excerpt),
    claim('either', ['https://careers.example.com/shell', 'https://www.example.com/static'], 'Northwind has 400 staff'),
    claim('both', ['https://careers.example.com/shell', 'https://careers.example.com/short'], excerpt),
  ], { ...net, now: FIXED_NOW });
  const byId = Object.fromEntries(results.map(result => [result.id, result]));
  for (const id of ['shell', 'next', 'chrome']) {
    assert.deepEqual({ status: byId[id].status, detail: byId[id].detail }, { status: 'skipped', detail: NEEDS_JAVASCRIPT_DETAIL }, id);
  }
  assert.equal(NEEDS_JAVASCRIPT_DETAIL, "The page needs JavaScript to show its text, so the excerpt couldn't be checked. Cite another public page or the posting.");
  assert.equal(byId.short.status, 'verified', 'a short page that holds the excerpt still verifies');
  assert.equal(byId['static-found'].status, 'verified');
  assert.equal(byId['static-missing'].status, 'not_found', 'a short page with no scripts has all its text in the HTML');
  assert.equal(byId.long.status, 'not_found', 'a long page without the excerpt is still not_found');
  assert.equal(byId.posting.status, 'not_found', 'JavaScript named as a skill is not a message to the browser');
  assert.deepEqual([byId.either.status, byId.either.url], ['not_found', 'https://www.example.com/static'], 'not_found outranks skipped across sources');
  assert.deepEqual([byId.both.status, byId.both.url], ['verified', 'https://careers.example.com/short']);
});

test('needsJavaScript: the signals, and linear on pathological markup', () => {
  const words = 'Northwind plans delivery routes for councils across the north of England. '.repeat(4); // about 300 characters
  const cases = [
    ['<script src="/app.js"></script><div id="root"></div>', true],
    ['<noscript>JavaScript required</noscript><div id="app"></div>', true],
    ['<div id="root"></div>', false], // no scripts: an empty static page, nothing to wait for
    [`<p>${words}</p><noscript><p>Please turn on <b>JavaScript</b>.</p></noscript>`, true],
    [`<p>${words}</p><noscripts>JavaScript</noscripts>`, false], // not a noscript element
    [`<p>${words}</p><noscript><img src="/pixel.gif"></noscript>`, false],
    [`<p>${words} JavaScript is disabled in your browser.</p>`, true],
    [`<p>${words} JavaScript must be enabled.</p>`, true],
    [`<p>${words} This site requires JavaScript.</p>`, true],
    [`<p>${words} JavaScript is required to view this page.</p>`, true],
    [`<p>${words} Experience with JavaScript required. The role requires JavaScript.</p>`, false],
    [`<script></script><p>${words.repeat(20)}</p><noscript>Enable JavaScript</noscript>`, false], // long page: its text is there
    // Review L24: ordinary static pages with real text and a JavaScript notice are not shells.
    [`<script src="/comments.js"></script><p>${words.repeat(10)}</p><noscript>Please enable JavaScript to view the comments.</noscript>`, false], // ~3,000-character article
    [`<p>${words.repeat(6)}</p><div class="banner">JavaScript is disabled in your browser.</div>`, false], // ~2,000-character page with a banner
  ];
  for (const [html, expected] of cases) assert.equal(needsJavaScript(html), expected, html.slice(-80));
  assert.equal(needsJavaScript(undefined), false);
  assert.equal(needsJavaScript('<script></script>', 'already computed text'), true, 'takes the text when already computed');

  // Each input starts with about 300 characters of text, so the check reads every noscript
  // block instead of stopping at "almost no text".
  const lead = `<p>${words}</p>`;
  for (const [label, make] of [
    ['unclosed noscript tags', n => lead + '<noscript>'.repeat(n)],
    ['open noscript attributes', n => lead + '<noscript title="'.repeat(n)],
    ['empty noscript blocks', n => lead + '<noscript></noscript>'.repeat(n)],
    ['noscript blocks near the word', n => lead + '<noscript>javascrip</noscript>'.repeat(n)],
    ['nearly a noscript tag', n => lead + '<noscripts>'.repeat(n)],
    ['text near the browser message', n => `<p>${'enable javascrip turn on your '.repeat(Math.ceil(n / 300))}</p>${'<p>'.repeat(n)}`],
  ]) {
    assert.equal(needsJavaScript(make(100)), false, `${label}: reaches the noscript scan and finds nothing`);
    assert.equal(scalingProblem(html => needsJavaScript(html), make), null, label);
  }
});

test('excerptMatches tolerates quotes, dashes, case, whitespace and ellipses', () => {
  const page = htmlToText('<p>At Acme, we’re building the UK’s fastest-growing payments platform — and we hire “curious” graduates every September.</p><p>Training lasts two years.</p>');
  assert.ok(excerptMatches(page, "we're building the UK's fastest-growing payments platform"));
  assert.ok(excerptMatches(page, 'payments platform - and we hire "curious" graduates'));
  assert.ok(excerptMatches(page, 'payments platform – and we hire'));
  assert.ok(excerptMatches(page, 'PAYMENTS   platform\n—\tand WE hire'));
  assert.ok(excerptMatches(page, "we're building the UK's fastest-growing payments platform … graduates every September"));
  assert.ok(excerptMatches(page, "At Acme, we're building the UK's ... payments platform [...] Training lasts two years."), 'a 2-word part of 15+ characters is enough');
  assert.ok(excerptMatches(page, '“we hire curious graduates”') === false, 'words must be present');
  assert.ok(excerptMatches(page, '"Training lasts two years."'), 'edge quotes and punctuation are ignored');
  assert.ok(!excerptMatches(page, "Training lasts two years … At Acme, we're building the UK's"), 'ellipsis fragments must appear in order');
  assert.ok(!excerptMatches(page, 'payments platform for banks'));
  assert.ok(excerptMatches(`Hours:${String.fromCharCode(0xA0)}nine to five`, 'Hours: nine to five'), 'non-breaking spaces count as spaces');
  for (const empty of ['', '   ', '…', '...', null, undefined]) assert.equal(excerptMatches(page, empty), false);
});

test('weak ellipsis excerpts are never matched and are skipped by verifyClaims (review L3)', async () => {
  const page = htmlToText('<p>We are a software team. This is a place for the curious. Our team ships software to the world today.</p><p>We are hiring for the platform team in London.</p>');
  const weak = ['We are … the … team', 'is a … for the', 'software … the … today', 'We are hiring … team in London', 'We are hiring for … the platform team'];
  for (const excerpt of weak) {
    assert.equal(excerptMatches(page, excerpt), false, excerpt);
    assert.match(excerptProblem(excerpt), /^Excerpt too weak to verify: /u, excerpt);
  }
  // Each part has 3 words or 15 characters, and one part has 6 words: strong enough.
  assert.equal(excerptProblem('We are hiring for the platform team … in London'), 'Excerpt too weak to verify: with ellipses, each part needs at least 3 words (or 15 characters) and one part needs at least 6 words. Quote a longer passage.');
  assert.equal(excerptProblem('We are hiring for the platform team … team in London'), null);
  assert.equal(excerptMatches(page, 'We are hiring for the platform team … team in London'), false, 'strong but not on the page in that order');
  assert.equal(excerptMatches(page, 'This is a place for the curious … ships software to the world'), true);
  assert.equal(excerptProblem('London'), 'Excerpt is too short to verify (under 10 characters).');
  assert.equal(excerptProblem('Training lasts two years'), null, 'a single passage needs only 10 characters');
  assert.equal(excerptProblem(''), 'No supporting excerpt to look for.');

  const net = fakeNet({ 'https://www.example.com/': () => new Response(page, { status: 200, headers: { 'content-type': 'text/plain' } }) });
  const results = await verifyClaims(weak.map((excerpt, i) => claim(`w${i}`, 'https://www.example.com/', excerpt)), net);
  assert.deepEqual([...new Set(statuses(results))], ['skipped']);
  assert.match(results[0].detail, /too weak to verify/u);
  assert.equal(net.calls.length, 0, 'weak excerpts are not fetched');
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
  assert.equal(typeof init.lookup, 'function', 'the transport is handed the guarded lookup');
  assert.deepEqual(Object.keys(init.headers).sort(), ['Accept', 'Accept-Encoding', 'User-Agent']);
  assert.equal(init.headers['Accept-Encoding'], 'gzip, deflate, br');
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

// --- Real sockets: node:http transport against a loopback server ------------------------------

/** An HTTP server on 127.0.0.1 that records every connection and request. */
async function loopbackServer(handler) {
  const requests = []; let connections = 0;
  const server = http.createServer((req, res) => { requests.push({ url: req.url, headers: req.headers }); handler(req, res); });
  server.on('connection', () => { connections++; });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port, requests,
    get connections() { return connections; },
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }),
  };
}

/**
 * The real httpTransport, with the test's "public internet" wired up after verify's guarded
 * lookup has approved an answer: PUBLIC_IP is sent to `publicTo` (the loopback server), or
 * refused when `publicTo` is null. Other addresses pass through unchanged, so any private
 * address the guard let through would reach the loopback server. `handed` records every
 * address the guard gave the socket.
 */
function natTransport({ publicTo = '127.0.0.1', handed = [] } = {}) {
  return (url, init) => httpTransport(url, {
    ...init,
    lookup: (host, options, callback) => init.lookup(host, options, (error, address, family) => {
      if (error) return callback(error);
      const list = Array.isArray(address) ? address : [{ address, family }];
      handed.push(...list.map(entry => entry.address));
      if (publicTo === null && list.some(entry => entry.address === PUBLIC_IP)) return callback(Object.assign(new Error(`connect ECONNREFUSED ${PUBLIC_IP} (test: no internet)`), { code: 'ECONNREFUSED' }));
      const mapped = list.map(entry => (entry.address === PUBLIC_IP ? { address: publicTo, family: 4 } : entry));
      return options?.all ? callback(null, mapped) : callback(null, mapped[0].address, mapped[0].family);
    }),
  });
}

test('DNS rebinding: a name that answers public, then private, never reaches the private address (review M4)', async () => {
  const internal = await loopbackServer((req, res) => res.end('<p>Internal admin page with the secret words.</p>'));
  try {
    let answers = 0;
    const rebinding = async () => (answers++ === 0 ? PUBLIC : [{ address: '127.0.0.1', family: 4 }]);
    const handed = [];
    const url = `http://rebind.example.com:${internal.port}/admin`;
    const [result] = await verifyClaims([claim('c', url, 'Internal admin page with the secret words')], { lookup: rebinding, request: natTransport({ publicTo: null, handed }), timeoutMs: 3000 });
    assert.equal(internal.requests.length, 0, 'the loopback server receives no request');
    assert.equal(internal.connections, 0, 'nor any connection');
    assert.deepEqual(handed, [PUBLIC_IP], 'the socket only ever gets the address that was checked');
    assert.equal(answers, 1, 'one resolution per connection: no separate check that a second answer could contradict');
    assert.equal(result.status, 'unreachable');

    const [blocked] = await verifyClaims([claim('d', url, 'Internal admin page with the secret words')], { lookup: async () => [{ address: '127.0.0.1', family: 4 }], request: natTransport({ publicTo: null }) });
    assert.equal(blocked.status, 'blocked');
    assert.equal(blocked.detail, 'rebind.example.com resolves to a private or local network address, so it was not fetched.');
    assert.equal(internal.connections, 0);
  } finally {
    await internal.close();
  }
});

test('DNS rebinding across a redirect: the second hop resolves again, is checked again and is blocked', async () => {
  const server = await loopbackServer((req, res) => {
    if (req.url === '/start') { res.writeHead(302, { location: '/admin' }); res.end(); } else res.end('<p>Internal admin page with the secret words.</p>');
  });
  try {
    let answers = 0;
    const rebinding = async () => (answers++ === 0 ? PUBLIC : [{ address: '127.0.0.1', family: 4 }]);
    const [result] = await verifyClaims([claim('c', `http://rebind.example.com:${server.port}/start`, 'Internal admin page with the secret words')], { lookup: rebinding, request: natTransport() });
    assert.equal(result.status, 'blocked');
    assert.equal(result.detail, 'rebind.example.com resolves to a private or local network address (after a redirect), so it was not fetched.');
    assert.deepEqual(server.requests.map(request => request.url), ['/start'], '/admin is never requested');
  } finally {
    await server.close();
  }
});

test('production default: the built-in fetch is ignored in favour of a pinned node:http connection', async () => {
  const realFetch = globalThis.fetch; const realRequest = http.request;
  let fetched = 0; const seen = [];
  globalThis.fetch = async () => { fetched++; throw new Error('fetch must not be used'); };
  http.request = (url, options) => {
    seen.push(options);
    const req = new EventEmitter();
    req.end = () => process.nextTick(() => req.emit('error', Object.assign(new Error('stubbed'), { code: 'ESTUB' })));
    return req;
  };
  try {
    // tools.mjs passes the built-in fetch as fetchImpl in production: it must not be used.
    const [result] = await verifyClaims([claim('c', 'http://www.example.com/', 'Some excerpt text here')], { fetchImpl: globalThis.fetch, lookup: async () => PUBLIC });
    assert.equal(fetched, 0);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].agent, false, 'no pooled connections');
    assert.equal(typeof seen[0].lookup, 'function', 'the connection resolves only through the guarded lookup');
    assert.equal(seen[0].headers['User-Agent'], USER_AGENT);
    assert.equal(result.detail, 'Could not fetch the page (ESTUB).');
  } finally {
    globalThis.fetch = realFetch; http.request = realRequest;
  }
});

test('real sockets: gzip, deflate and br are decoded; safe headers; one fresh connection per request', async () => {
  const page = Buffer.from('<!doctype html><p>Graduates join one of four engineering teams in Leeds.</p>');
  const server = await loopbackServer((req, res) => {
    const encode = { '/gzip': ['gzip', zlib.gzipSync], '/deflate': ['deflate', zlib.deflateSync], '/br': ['br', zlib.brotliCompressSync] }[req.url];
    if (req.url === '/corrupt') { res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }); res.end('definitely not gzip'); return; }
    if (req.url === '/compress') { res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'compress' }); res.end('x'); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...(encode ? { 'content-encoding': encode[0] } : {}) });
    res.end(encode ? encode[1](page) : page);
  });
  try {
    const base = `http://site.example.com:${server.port}`;
    const paths = ['/plain', '/gzip', '/deflate', '/br', '/corrupt', '/compress'];
    const results = await verifyClaims(paths.map(path => claim(path, `${base}${path}`, 'Graduates join one of four engineering teams')), { lookup: async () => PUBLIC, request: natTransport(), concurrency: 2 });
    assert.deepEqual(statuses(results), ['verified', 'verified', 'verified', 'verified', 'unreachable', 'skipped']);
    assert.match(results[4].detail, /^Could not fetch the page \(Z_DATA_ERROR\)\.$/u);
    assert.equal(results[5].detail, 'The page uses an unsupported content encoding (compress), so the excerpt was not checked.');
    assert.equal(server.requests.length, paths.length);
    assert.equal(server.connections, paths.length, 'agent: false, so no connection is reused');
    for (const { headers } of server.requests) {
      assert.equal(headers['user-agent'], USER_AGENT);
      assert.equal(headers['accept-encoding'], 'gzip, deflate, br');
      assert.equal(headers.host, `site.example.com:${server.port}`);
      assert.equal(headers.cookie, undefined);
      assert.equal(headers.authorization, undefined);
    }
  } finally {
    await server.close();
  }
});

test('real sockets: the byte cap stops the download and the timeout drops a silent server', async () => {
  let bigClosed; const bigDone = new Promise(resolve => { bigClosed = resolve; });
  let hangClosed; const hangDone = new Promise(resolve => { hangClosed = resolve; });
  const server = await loopbackServer((req, res) => {
    if (req.url === '/big') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.write('<p>The excerpt is right at the start of this endless page.</p>');
      const timer = setInterval(() => res.write(`<p>${'filler '.repeat(200)}</p>`), 5);
      res.on('close', () => { clearInterval(timer); bigClosed(); });
    } else req.on('close', hangClosed); // /hang: never answers
  });
  try {
    const base = `http://site.example.com:${server.port}`;
    // Separate calls: the byte cap gets a generous timeout so a loaded machine can't turn
    // "verified" into "unreachable"; the silent server gets a short one so it times out fast.
    const big = await verifyClaims([claim('big', `${base}/big`, 'The excerpt is right at the start of this endless page')],
      { lookup: async () => PUBLIC, request: natTransport(), maxBytes: 4096, timeoutMs: 20000 });
    const hang = await verifyClaims([claim('hang', `${base}/hang`, 'Some excerpt text here')],
      { lookup: async () => PUBLIC, request: natTransport(), maxBytes: 4096, timeoutMs: 300 });
    assert.deepEqual(statuses([...big, ...hang]), ['verified', 'unreachable']);
    assert.equal(hang[0].detail, 'Timed out after 300 ms.');
    await bigDone; // the server saw the client hang up after maxBytes
    await hangDone; // and the timed-out request was torn down
  } finally {
    await server.close();
  }
});

/** A clock for verifyClaims that moves only when the test calls advance(): no sleeping, no scheduler races. */
function fakeClock() {
  let time = 0; let nextId = 1;
  const timers = new Map();
  return {
    now: () => time,
    setTimeout: (fn, ms) => { const id = nextId++; timers.set(id, { due: time + ms, fn }); return id; },
    clearTimeout: id => { timers.delete(id); },
    /** Milliseconds until each pending timer fires. */
    pending: () => [...timers.values()].map(timer => timer.due - time),
    advance(ms) {
      time += ms;
      for (const [id, timer] of [...timers].sort((a, b) => a[1].due - b[1].due)) {
        if (timer.due <= time && timers.has(id)) { timers.delete(id); timer.fn(); }
      }
    },
  };
}
/** Lets queued promise callbacks and I/O run until the condition holds (event-loop turns, not wall time). */
async function until(condition, what) {
  for (let turn = 0; turn < 10000; turn++) {
    if (condition()) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.fail(`never happened: ${what}`);
}

test('the whole call has a time budget; URLs not checked by then are skipped (review L10)', async () => {
  const hang = () => new Promise(() => {});
  const net = fakeNet({
    'https://a.example.com/': html('<p>Shared words on every page.</p>'), 'https://b.example.com/': html('<p>Shared words on every page.</p>'),
    'https://c.example.com/': hang, 'https://d.example.com/': hang, 'https://e.example.com/': hang, 'https://f.example.com/': hang,
  });
  const clock = fakeClock();
  let settled = false;
  const call = verifyClaims(['a', 'b', 'c', 'd', 'e', 'f'].map(host => claim(host, `https://${host}.example.com/`, 'Shared words on every page')), { ...net, concurrency: 2, totalTimeoutMs: 150, clock });
  call.then(() => { settled = true; });
  // a and b answer; the two workers move on to c and d, which hang on what is left of the budget.
  await until(() => net.calls.length === 4 && clock.pending().length === 2, 'c and d in flight');
  assert.deepEqual(clock.pending(), [150, 150]);
  clock.advance(149);
  await until(() => true);
  assert.equal(settled, false, 'nothing gives up before the budget ends');
  clock.advance(1);
  await until(() => settled, 'the call returns once the budget ends');
  const results = await call;
  assert.deepEqual(statuses(results), ['verified', 'verified', 'skipped', 'skipped', 'skipped', 'skipped']);
  for (const result of results.slice(2)) assert.equal(result.detail, 'Not checked: the verification time limit was reached.');
  assert.deepEqual(net.calls.map(call => call.url), ['https://a.example.com/', 'https://b.example.com/', 'https://c.example.com/', 'https://d.example.com/'], 'e and f are never requested');
  assert.deepEqual(clock.pending(), [], 'no timer is left behind');

  // The per-URL timeout still applies inside the budget.
  const slowClock = fakeClock();
  const slowCall = verifyClaims([claim('c', 'https://c.example.com/', 'Shared words on every page')], { ...net, timeoutMs: 50, totalTimeoutMs: 5000, clock: slowClock });
  await until(() => slowClock.pending().length === 1, 'c in flight');
  assert.deepEqual(slowClock.pending(), [50]);
  slowClock.advance(50);
  const [slow] = await slowCall;
  assert.equal(slow.detail, 'Timed out after 50 ms.');
});

test('a spent budget skips later URLs even if the clock reads a moment before the deadline', async () => {
  // A real timer can fire a millisecond before Date.now() reaches the deadline; the next URL
  // must still be skipped rather than started with 1 ms left.
  const hang = () => new Promise(() => {});
  const net = fakeNet({ 'https://c.example.com/': hang, 'https://e.example.com/': hang });
  const clock = fakeClock();
  const early = { ...clock, setTimeout: (fn, ms) => clock.setTimeout(fn, ms - 1) }; // fires 1 ms early
  let settled = false;
  const call = verifyClaims(['c', 'e'].map(host => claim(host, `https://${host}.example.com/`, 'Shared words on every page')), { ...net, concurrency: 1, totalTimeoutMs: 150, clock: early });
  call.then(() => { settled = true; });
  await until(() => net.calls.length === 1 && clock.pending().length === 1, 'c in flight');
  clock.advance(149);
  await until(() => settled || net.calls.length > 1, 'the call returns or requests e');
  assert.deepEqual(net.calls.map(call => call.url), ['https://c.example.com/'], 'e is never requested');
  const results = await call;
  assert.deepEqual(results.map(result => result.detail), ['Not checked: the verification time limit was reached.', 'Not checked: the verification time limit was reached.']);
});
