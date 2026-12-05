// App changes from the end-to-end evals (docs/evaluation.md §5): idle shutdown (risk 6),
// the `unchecked` verification status, new improve-check labels and AI-policy provenance
// (risk 2). Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { idleExitMinutes, startServer, startupLines } from '../src/server.mjs';
import * as L from '../public/logic.js';
import * as V from '../public/views.js';

const SERVER = resolve(fileURLToPath(new URL('../src/server.mjs', import.meta.url)));
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
function tempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Idle timers the test fires by hand, so no assertion depends on how fast the machine is.
// Only the most recently scheduled callback is pending; clearTimeout cancels it.
function manualTimers() {
  const timers = {
    armed: 0, delays: [], pending: null,
    setTimeout(fn, ms) { const handle = { fn }; timers.armed++; timers.delays.push(ms); timers.pending = handle; return handle; },
    clearTimeout(handle) { if (timers.pending === handle) timers.pending = null; },
    fire() { const handle = timers.pending; assert.ok(handle, 'an idle timer is pending'); timers.pending = null; handle.fn(); }
  };
  return timers;
}
// The server re-arms the timer when a request arrives and again when its response
// closes, which can be just after the client has the response: wait for it.
async function armedAtLeast(timers, count) {
  const deadline = Date.now() + 10000;
  while (timers.armed < count) { assert.ok(Date.now() < deadline, `idle timer armed ${timers.armed} times, expected ${count}`); await sleep(5); }
}

test('idle shutdown: requests keep the app up; it stops once they stop', async t => {
  const timers = manualTimers(); let idle = 0;
  const app = await startServer({ directory: tempDir(t, 'copilot-idle-'), port: 0, idleExitMs: 300, onIdle: () => { idle++; }, idleTimers: timers });
  t.after(() => app.close());
  const port = app.server.address().port; const base = `http://127.0.0.1:${port}`;
  assert.equal(timers.armed, 1, 'the countdown starts when the app listens');
  // Each request, like the open page's polling, restarts the countdown.
  for (let i = 0; i < 3; i++) {
    const before = timers.armed;
    await (await fetch(base + '/api/status')).json();
    await armedAtLeast(timers, before + 2);
  }
  assert.ok(timers.delays.every(ms => ms === 300));
  assert.equal(idle, 0);
  // The countdown ending while a request is still running restarts it instead of stopping.
  const token = /<meta name="copilot-token" content="([0-9a-f]{64})">/.exec(await (await fetch(base + '/')).text())[1];
  let before = timers.armed;
  const held = http.request({ host: '127.0.0.1', port, path: '/api/profiles', method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Copilot-Token': token } });
  const answered = new Promise((ok, reject) => held.on('response', response => { response.resume(); response.on('end', () => ok(response.statusCode)); }).on('error', reject));
  held.write('{"name":"Synthetic student",');
  await armedAtLeast(timers, before + 1);
  before = timers.armed;
  timers.fire();
  assert.equal(idle, 0, 'not idle while a request runs');
  assert.equal(timers.armed, before + 1, 'counting again');
  before = timers.armed;
  held.end('"sectors":["tech"]}');
  assert.equal(await answered, 200);
  await armedAtLeast(timers, before + 1);
  // No requests now: when the countdown ends, the app stops once.
  timers.fire();
  assert.equal(idle, 1);
  assert.equal(timers.pending, null, 'nothing is scheduled after stopping');
  // Without a timeout nothing is ever scheduled.
  const quiet = manualTimers();
  const plain = await startServer({ directory: tempDir(t, 'copilot-idle-plain-'), port: 0, onIdle: () => { throw new Error('must not run'); }, idleTimers: quiet });
  await (await fetch(`http://127.0.0.1:${plain.server.address().port}/api/status`)).json();
  await plain.close();
  assert.equal(quiet.armed, 0);
});

test('idle shutdown: COPILOT_IDLE_EXIT_MINUTES makes the real process exit cleanly with one line', async t => {
  const port = await new Promise((ok, reject) => { const probe = net.createServer().listen(0, '127.0.0.1', () => { const { port: free } = probe.address(); probe.close(() => ok(free)); }).on('error', reject); });
  const env = { ...process.env, COPILOT_DATA_DIR: tempDir(t, 'copilot-idle-data-'), COPILOT_PORT: String(port), COPILOT_IDLE_EXIT_MINUTES: '0.005' };
  delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY; delete env.PORT;
  const child = spawn(process.execPath, [SERVER], { cwd: tempDir(t, 'copilot-idle-cwd-'), env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let out = ''; child.stdout.on('data', chunk => { out += chunk; }); child.stderr.on('data', chunk => { out += chunk; });
  const killer = setTimeout(() => child.kill(), 15000);
  const code = await new Promise(ok => child.on('exit', ok));
  clearTimeout(killer);
  assert.equal(code, 0, out);
  assert.match(out, /It stops after 0\.005 minutes without requests/);
  assert.equal(out.match(/^Stopped after 0\.005 minutes without requests\./gm)?.length, 1, out);
});

test('idle shutdown: the variable is read once, and a bad value keeps the app running', () => {
  assert.deepEqual(idleExitMinutes({}), { minutes: 0 });
  assert.deepEqual(idleExitMinutes({ COPILOT_IDLE_EXIT_MINUTES: ' 120 ' }), { minutes: 120 });
  for (const bad of ['0', '-5', 'soon']) assert.equal(idleExitMinutes({ COPILOT_IDLE_EXIT_MINUTES: bad }).minutes, 0, bad);
  assert.ok(startupLines({ port: 4317, dataDir: '/x', env: { COPILOT_IDLE_EXIT_MINUTES: '120' } }).includes('It stops after 120 minutes without requests; an open workspace page keeps it running.'));
  assert.match(startupLines({ port: 4317, dataDir: '/x', env: { COPILOT_IDLE_EXIT_MINUTES: 'soon' } }).join('\n'), /keeps running until you stop it/);
  assert.ok(!startupLines({ port: 4317, dataDir: '/x', env: {} }).some(line => /stops after/.test(line)));
});

test('research claims not checked yet show a neutral "Not checked yet"; unknown statuses still render', async t => {
  const app = await startServer({ directory: tempDir(t, 'copilot-unchecked-'), port: 0 });
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const token = /<meta name="copilot-token" content="([0-9a-f]{64})">/.exec(await (await fetch(base + '/')).text())[1];
  const profile = await (await fetch(base + '/api/demo', { method: 'POST', headers: { 'X-Copilot-Token': token, 'Content-Type': 'application/json' }, body: '{}' })).json();
  const researched = profile.applications.find(a => a.research?.companyFacts?.length);
  researched.research.companyFacts[0].verification = { status: 'unchecked', checkedAt: '2026-12-05T10:00:00.000Z', url: null, detail: 'Saved; not checked on the web yet.' };
  researched.research.companyFacts[1].verification = { status: 'some_new_status', checkedAt: '2026-12-05T10:00:00.000Z', url: null, detail: 'Synthetic.' };
  const html = V.main({ status: {}, profiles: [], profile, route: { view: 'applications', id: researched.id }, open: new Map(), rows: {}, today: L.localDate(), nowMs: Date.now() });
  assert.match(html, /<span class="badge neutral" title="Saved; not checked on the web yet\."><span aria-hidden="true">…<\/span> Not checked yet<\/span>/);
  assert.match(html, /<span class="badge neutral" title="Synthetic\.">[^]*?Some new status<\/span>/);
});

test('the store\'s new improve checks show with their friendly labels', async t => {
  const app = await startServer({ directory: tempDir(t, 'copilot-new-checks-'), port: 0 });
  t.after(() => app.close());
  const profile = app.store.createProfile({ name: 'Synthetic student', sectors: ['tech'] });
  const created = app.store.createApplication(profile.id, { company: 'Synthetic Co', role: 'Intern', sector: 'tech', jobDescription: 'Synthetic posting.', questions: [{ id: 'why', text: 'Why do you want to work at Synthetic Co?', maxWords: 200 }] });
  const appId = created.applications[0].id;
  app.store.saveHostDraft(profile.id, appId, { baseDraftId: null, coverLetter: '', answers: [{ questionId: 'why', text: 'Last summer I built a small synthetic tool, and I want to keep building tools like it with your team because the work suits me well.', evidenceIds: [], researchIds: [] }] });
  const saved = app.store.getProfile(profile.id);
  const codes = saved.applications[0].draft.checks.map(c => c.code);
  assert.ok(codes.includes('motivation_without_fact') && codes.includes('relative_date'), codes.join(', '));
  const html = V.main({ status: {}, profiles: [], profile: saved, route: { view: 'applications', id: appId }, open: new Map(), rows: {}, today: L.localDate(), nowMs: Date.now() });
  assert.ok(html.includes('No reason from you — say why you want this'));
  assert.ok(html.includes('Use a real date'));
});

test('new improve checks have friendly labels', () => {
  assert.equal(L.checkLabel('motivation_without_fact'), 'No reason from you — say why you want this');
  assert.equal(L.checkLabel('relative_date'), 'Use a real date');
  assert.equal(L.checkLabel('a_future_code'), 'A future code', 'unknown codes are humanised, never blank');
});

function policyApp(aiPolicy) {
  const app = { id: 'a1', company: 'Synthetic Co', role: 'Intern', sector: 'tech', location: '', url: '', companyUrl: '', jobDescription: 'x', questions: [], status: 'draft', outcome: 'none', deadline: '', notes: '', inputRevision: 0, research: null, draft: null, previousDrafts: [], history: [], aiPolicy };
  const profile = { id: 'p1', name: 'Synthetic', brainRevision: 0, memories: [], applications: [app], writingSamples: [], sectors: ['tech'], settings: {} };
  const state = { status: {}, profiles: [], profile, open: new Map(), rows: {}, today: '2026-12-05', nowMs: Date.parse('2026-12-05T12:00:00Z'), appFilter: 'all' };
  return { detail: V.main({ ...state, route: { view: 'applications', id: 'a1' } }), list: V.main({ ...state, route: { view: 'applications', id: '' } }) };
}

test('the AI policy always shows where and when it was checked; "none found" is not a guarantee', () => {
  const none = policyApp({ status: 'none_found', quote: '', url: 'https://example.com/careers/faq', checkedAt: '2026-12-05T09:30:00.000Z' }).detail;
  assert.ok(none.includes('No AI policy found on the pages checked on 5 Dec 2026'));
  assert.match(none, /Source: <a href="https:\/\/example\.com\/careers\/faq" target="_blank" rel="noopener noreferrer">[^]*?<\/a> · checked 5 Dec 2026/);
  // Found in the saved posting.
  const posting = policyApp({ status: 'banned', quote: 'Synthetic: do not use AI.', url: 'posting', checkedAt: '2026-12-04' });
  assert.ok(posting.detail.includes('Source: Saved job posting · checked 4 Dec 2026'));
  assert.match(posting.detail, /class="banner error"[^]*?Source: Saved job posting · checked 4 Dec 2026/);
  assert.match(posting.list, /title="AI-written applications not allowed\. Saved job posting · checked 4 Dec 2026"/);
  assert.match(posting.detail, /<input name="url" type="url"[^>]* value="" [^>]*placeholder="Saved job posting">/);
  // Missing provenance is said plainly; an unsafe link is shown as text, never linked.
  const bare = policyApp({ status: 'none_found', quote: '', url: '', checkedAt: '' }).detail;
  assert.ok(bare.includes('No AI policy found on the pages checked'));
  assert.ok(bare.includes('Where it was checked was not saved') && bare.includes('check date not saved'));
  const unsafe = policyApp({ status: 'allowed', quote: '', url: 'javascript:alert(1)', checkedAt: '2026-12-05' }).detail;
  assert.doesNotMatch(unsafe, /href="javascript:/);
  // Nothing checked: no provenance line.
  assert.doesNotMatch(policyApp({ status: 'unknown', quote: '', url: '', checkedAt: '' }).detail, /policy-source/);
  // Saving the policy form with the link box left empty keeps the posting as the source.
  const saved = { aiPolicy: { status: 'banned', quote: 'Synthetic.', url: 'posting', checkedAt: '2026-12-04' } };
  assert.deepEqual(L.changedApplicationFields(saved, { aiPolicy: { status: 'banned', quote: 'Synthetic.', url: '', checkedAt: '2026-12-04' } }), {});
  assert.equal(L.changedApplicationFields(saved, { aiPolicy: { status: 'conditional', quote: 'Synthetic.', url: '', checkedAt: '2026-12-04' } }).aiPolicy.url, 'posting');
});
