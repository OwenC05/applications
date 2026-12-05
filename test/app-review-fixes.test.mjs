// The app-side review fixes (docs/review-2026-12.md, App pass): forms send only what
// changed (M7), the session token comes with the page (M8), one set of input limits
// (L12), the input-revision guard (L13), answers for new questions (L4), review
// blockers, start-up lines (L11) and the wording the brief fixes. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIMITS as SERVER_LIMITS, startServer, startupLines } from '../src/server.mjs';
import { createMcpServer } from '../src/mcp/protocol.mjs';
import { createTools } from '../src/mcp/tools.mjs';
import { probeApp } from '../src/mcp/launcher.mjs';
import * as L from '../public/logic.js';
import * as V from '../public/views.js';

const TOKEN_META = /<meta name="copilot-token" content="([0-9a-f]{64})">/;

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'copilot-app-fixes-'));
  const app = await startServer({ directory, port: 0 });
  t.after(async () => { await app.close(); rmSync(directory, { recursive: true, force: true }); });
  const port = app.server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const token = TOKEN_META.exec(await (await fetch(base + '/')).text())[1];
  async function request(path, body, method = body === undefined ? 'GET' : 'POST') {
    const response = await fetch(base + path, { method, headers: { 'X-Copilot-Token': token, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
  }
  const profile = (await request('/api/profiles', { name: 'Synthetic student', sectors: ['tech'] })).body;
  return { ...app, port, base, token, request, profile, route: `/api/profiles/${profile.id}` };
}
// The MCP tools on the app's own store, through the real protocol layer.
function mcp(app) {
  const offline = async () => { throw new Error('No network in this test.'); };
  const tools = createTools({ store: app.store, dataDir: app.dataDir, env: { COPILOT_NO_BROWSER: '1' }, fetchImpl: offline, appFetch: offline, clock: () => new Date('2026-12-05T10:00:00Z') });
  const server = createMcpServer({ name: 'test', version: '0.0.0', tools, log: { write() {} } });
  let id = 0;
  return {
    tools,
    async call(name, args) {
      const response = await server.handle({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } });
      assert.ok(!response.result.isError, `${name}: ${response.result.content?.[0]?.text}`);
      return response.result.structuredContent;
    }
  };
}
// What the job form submits for an application when the student changes only `changes`:
// each control holds the saved value, a textarea returns LF line endings, and the form
// trims (public/app.js applicationFields/questionsFrom).
function jobForm(app, changes = {}) {
  const field = value => String(value ?? '').replace(/\r\n?/g, '\n').trim();
  return {
    company: field(app.company), role: field(app.role), sector: app.sector, location: field(app.location), url: field(app.url), companyUrl: field(app.companyUrl),
    jobDescription: field(app.jobDescription), questions: app.questions.map(q => ({ id: q.id, text: field(q.text), maxWords: q.maxWords, maxChars: q.maxChars })), ...changes
  };
}

test('M7 reproduction: saving only a new location keeps research made through the plugin', async t => {
  const f = await fixture(t); const tools = mcp(f);
  // 1. The assistant saves values as the model wrote them.
  const saved = await tools.call('save_application', {
    profileId: f.profile.id, company: 'Northwind Analytics (synthetic)', role: 'Software Engineering Intern', sector: 'tech',
    companyUrl: 'https://northwind.example', jobDescription: 'Synthetic posting.\r\nBuild route-planning tools.\n',
    questions: [{ id: 'q1', text: 'Why do you want this internship?  ', maxWords: 200 }]
  });
  const appId = saved.application.id;
  // 2. Research, saved without checking sources.
  await tools.call('save_research', {
    profileId: f.profile.id, applicationId: appId, host: 'claude', verify: false, summary: 'Synthetic summary of the employer.',
    companyFacts: [{ text: 'Northwind builds route-planning software (synthetic).', sourceUrls: ['https://northwind.example/about'], excerpt: 'route-planning software' }],
    requirements: [{ text: 'Programming experience (synthetic).', sourceUrls: ['posting'], excerpt: 'Build route-planning tools' }]
  });
  const before = f.store.getProfile(f.profile.id).applications.find(a => a.id === appId);
  assert.ok(before.research); assert.equal(before.roleRevision, 0);

  // 3. The student changes only the location. The form sends only that field.
  const changed = L.changedApplicationFields(before, jobForm(before, { location: 'Leeds' }));
  assert.deepEqual(changed, { location: 'Leeds' });
  const response = await f.request(`${f.route}/applications/${appId}`, { ...changed, expectedInputRevision: before.inputRevision }, 'PATCH');
  assert.equal(response.status, 200);
  const after = response.body.applications.find(a => a.id === appId);
  assert.equal(after.location, 'Leeds');
  assert.equal(after.research?.id, before.research.id, 'research kept');
  assert.equal(after.roleRevision, 0);
  assert.equal(after.companyUrl, 'https://northwind.example', 'the link is stored as the assistant wrote it');
  assert.equal(after.jobDescription, before.jobDescription);

  // An older page that still sends every field keeps the research too: the server drops
  // fields equal to the saved value once normalised.
  const full = await f.request(`${f.route}/applications/${appId}`, jobForm(after, { location: 'Leeds (hybrid)' }), 'PATCH');
  assert.equal(full.status, 200);
  const again = full.body.applications.find(a => a.id === appId);
  assert.equal(again.location, 'Leeds (hybrid)'); assert.equal(again.research?.id, before.research.id); assert.equal(again.roleRevision, 0);
  assert.equal(again.questions[0].text, 'Why do you want this internship?  ', 'an unchanged question is not rewritten');
  // A real role change still discards the research, as the form warns.
  const role = await f.request(`${f.route}/applications/${appId}`, { companyUrl: 'https://northwind.example/careers', expectedInputRevision: again.inputRevision }, 'PATCH');
  assert.equal(role.body.applications.find(a => a.id === appId).research, null);
});

test('changedApplicationFields compares as the controls normalise', () => {
  const saved = {
    company: 'Synthetic Ltd ', role: 'Analyst', sector: 'finance', location: '', url: 'https://jobs.example/42', companyUrl: 'https://Example.com',
    jobDescription: 'Line one.\r\nLine two.\n', deadline: '', notes: 'Call back\r\n',
    questions: [{ id: 'q1', text: 'Why us? ', maxWords: 100, maxChars: null }],
    aiPolicy: { status: 'allowed', quote: 'You may use AI tools. ', url: 'https://example.com/ai', checkedAt: '2026-12-05T10:00:00.000Z' }
  };
  const same = { company: 'Synthetic Ltd', role: ' Analyst', sector: 'finance', location: '', url: 'https://jobs.example/42', companyUrl: 'https://example.com/', jobDescription: 'Line one.\nLine two.', questions: [{ id: 'q1', text: 'Why us?', maxWords: 100, maxChars: null }], deadline: '', notes: 'Call back' };
  assert.deepEqual(L.changedApplicationFields(saved, same), {});
  // Limits typed into a number box arrive as text.
  assert.deepEqual(L.changedApplicationFields(saved, { questions: [{ id: 'q1', text: 'Why us?', maxWords: '100', maxChars: '' }] }), {});
  assert.deepEqual(L.changedApplicationFields(saved, { ...same, location: ' Leeds ', notes: 'Call back\nThen email.' }), { location: 'Leeds', notes: 'Call back\nThen email.' });
  const added = [...same.questions, { id: 'q-new', text: 'A new question?', maxWords: null, maxChars: 500 }];
  assert.deepEqual(L.changedApplicationFields(saved, { questions: added }), { questions: added });
  assert.deepEqual(Object.keys(L.changedApplicationFields(saved, { companyUrl: 'https://example.org/' })), ['companyUrl']);
  // The AI policy is one object: unchanged parts keep their saved values, including the full check time.
  assert.deepEqual(L.changedApplicationFields(saved, { aiPolicy: { status: 'allowed', quote: 'You may use AI tools.', url: 'https://example.com/ai', checkedAt: '2026-12-05' } }), {});
  assert.deepEqual(L.changedApplicationFields(saved, { aiPolicy: { status: 'banned', quote: 'You may use AI tools.', url: 'https://example.com/ai', checkedAt: '2026-12-05' } }),
    { aiPolicy: { status: 'banned', quote: 'You may use AI tools. ', url: 'https://example.com/ai', checkedAt: '2026-12-05T10:00:00.000Z' } });
  assert.deepEqual(L.changedApplicationFields({ aiPolicy: undefined }, { aiPolicy: { status: 'unknown', quote: '', url: '', checkedAt: '' } }), {});
});

test('M8: /api/status has no token; the page carries it and is never cached', async t => {
  const f = await fixture(t);
  const status = await (await fetch(f.base + '/api/status')).json();
  assert.deepEqual(Object.keys(status).sort(), ['app', 'dataDir', 'provider', 'version']);
  for (const path of ['/', '/index.html']) {
    const page = await fetch(f.base + path);
    assert.equal(page.headers.get('cache-control'), 'no-store', path);
    assert.equal(TOKEN_META.exec(await page.text())[1], f.token, path);
  }
  assert.equal((await fetch(f.base + '/app.js')).headers.get('cache-control'), 'no-cache');
  assert.equal((await fetch(f.base + '/', { method: 'HEAD' })).status, 200);
  // The page's token authenticates; the plugin's probe still recognises the app.
  assert.equal((await f.request('/api/profiles')).status, 200);
  const probe = await probeApp({ port: f.port });
  assert.equal(probe.state, 'running'); assert.equal(probe.info.dataDir, f.dataDir);
  // The Settings page says what the switch does not protect.
  const html = V.main({ status, profiles: [], profile: f.store.getProfile(f.profile.id), route: { view: 'settings', id: '' }, open: new Map(), rows: {} });
  assert.ok(html.includes('This controls what Claude or ChatGPT can confirm through the plugin; programs running on your computer as you can always change your data folder.'));
});

test('L12: one set of limits, the same as the store and the MCP tools', async t => {
  assert.deepEqual({ ...L.LIMITS }, {
    questions: 100, questionId: 200, questionText: 10000, questionLimit: 100000,
    company: 1000, role: 1000, jobDescription: 100000, location: 4000, url: 4000,
    notes: 10000, policyQuote: 1000, policyUrl: 2000,
    answers: 100, answer: 100000, coverLetter: 100000
  });
  assert.equal(SERVER_LIMITS, L.LIMITS, 'the server validates with the same table');
  const f = await fixture(t);
  // The MCP schema states the same numbers.
  const tool = Object.fromEntries(mcp(f).tools.map(item => [item.name, item])).save_application.inputSchema.properties;
  assert.equal(tool.company.maxLength, L.LIMITS.company); assert.equal(tool.role.maxLength, L.LIMITS.role);
  assert.equal(tool.jobDescription.maxLength, L.LIMITS.jobDescription); assert.equal(tool.location.maxLength, L.LIMITS.location);
  assert.equal(tool.url.maxLength, L.LIMITS.url); assert.equal(tool.companyUrl.maxLength, L.LIMITS.url); assert.equal(tool.notes.maxLength, L.LIMITS.notes);
  assert.equal(tool.questions.maxItems, L.LIMITS.questions);
  assert.equal(tool.questions.items.properties.id.maxLength, L.LIMITS.questionId); assert.equal(tool.questions.items.properties.text.maxLength, L.LIMITS.questionText);
  assert.equal(tool.questions.items.properties.maxWords.maximum, L.LIMITS.questionLimit);
  assert.equal(tool.aiPolicy.properties.quote.maxLength, L.LIMITS.policyQuote); assert.equal(tool.aiPolicy.properties.url.maxLength, L.LIMITS.policyUrl);

  // The server accepts an application at every limit (the store does too) and refuses one past any of them.
  const url = 'https://example.com/' + 'a'.repeat(L.LIMITS.url - 20);
  const atMax = {
    company: 'C'.repeat(L.LIMITS.company), role: 'R'.repeat(L.LIMITS.role), sector: 'tech', location: 'L'.repeat(L.LIMITS.location), url, companyUrl: url,
    jobDescription: 'J'.repeat(L.LIMITS.jobDescription),
    questions: Array.from({ length: L.LIMITS.questions }, (_, i) => ({ id: String(i).padStart(L.LIMITS.questionId, 'q'), text: 'Q'.repeat(L.LIMITS.questionText), maxWords: L.LIMITS.questionLimit, maxChars: L.LIMITS.questionLimit }))
  };
  const created = await f.request(`${f.route}/applications`, atMax);
  assert.equal(created.status, 200, created.body.error);
  const app = created.body.applications[0];
  assert.equal(app.questions.length, L.LIMITS.questions); assert.equal(app.url, url);
  const over = [
    ['company', 'C'.repeat(L.LIMITS.company + 1)], ['role', 'R'.repeat(L.LIMITS.role + 1)], ['location', 'L'.repeat(L.LIMITS.location + 1)],
    ['url', url + 'a'], ['jobDescription', 'J'.repeat(L.LIMITS.jobDescription + 1)],
    ['questions', [...atMax.questions, { id: 'one-more', text: 'Q' }]],
    ['questions', [{ id: 'q'.repeat(L.LIMITS.questionId + 1), text: 'Q' }]],
    ['questions', [{ id: 'q1', text: 'Q'.repeat(L.LIMITS.questionText + 1) }]],
    ['questions', [{ id: 'q1', text: 'Q', maxWords: L.LIMITS.questionLimit + 1 }]]
  ];
  for (const [key, value] of over) assert.equal((await f.request(`${f.route}/applications`, { ...atMax, [key]: value })).status, 400, `${key} past its limit`);
  // The store's own limits are the same: one past is refused there as well.
  for (const [key, value] of over) assert.throws(() => f.store.createApplication(f.profile.id, { ...atMax, [key]: value }), error => error.status === 400, `store: ${key}`);
  // Links follow MCP's rule, local ones included, kept as typed.
  for (const link of ['http://localhost:3000/job', 'https://northwind.example']) assert.equal((await f.request(`${f.route}/applications/${app.id}`, { url: link }, 'PATCH')).body.applications[0].url, link);
  // Draft edits accept the full answer length (prose: the checks are slow on very long runs without spaces).
  const prose = n => 'Synthetic words for the limit test. '.repeat(Math.ceil(n / 36)).slice(0, n);
  f.store.saveHostDraft(f.profile.id, app.id, { baseDraftId: null, coverLetter: 'Synthetic.', answers: [{ questionId: app.questions[0].id, text: 'Synthetic answer.', evidenceIds: [], researchIds: [] }] });
  const draftId = f.store.getProfile(f.profile.id).applications[0].draft.id;
  const edit = await f.request(`${f.route}/applications/${app.id}`, { expectedDraftId: draftId, draft: { coverLetter: prose(L.LIMITS.coverLetter), answers: [{ questionId: app.questions[0].id, text: prose(L.LIMITS.answer) }] } }, 'PATCH');
  assert.equal(edit.status, 200, edit.body.error);
  assert.equal(edit.body.applications[0].draft.coverLetter.length, L.LIMITS.coverLetter);
});

test('L13: every application PATCH can name the input revision it was based on', async t => {
  const f = await fixture(t);
  const app = (await f.request(`${f.route}/applications`, { company: 'Synthetic Co', role: 'Intern', sector: 'tech', jobDescription: 'Synthetic posting.', questions: [{ id: 'q1', text: 'Why?' }] })).body.applications[0];
  // Another writer (the plugin) adds a question.
  f.store.updateApplication(f.profile.id, app.id, { questions: [...app.questions, { id: 'q2', text: 'What next?', maxWords: null, maxChars: null }] });
  const stale = await f.request(`${f.route}/applications/${app.id}`, { notes: 'Synthetic note.', expectedInputRevision: app.inputRevision }, 'PATCH');
  assert.equal(stale.status, 409);
  assert.match(stale.body.error, /changed since you read it/);
  assert.equal(f.store.getProfile(f.profile.id).applications[0].notes, '', 'nothing saved');
  const current = f.store.getProfile(f.profile.id).applications[0];
  assert.equal((await f.request(`${f.route}/applications/${app.id}`, { notes: 'Synthetic note.', expectedInputRevision: current.inputRevision }, 'PATCH')).status, 200);
  for (const bad of [-1, 1.5, '1', null]) assert.equal((await f.request(`${f.route}/applications/${app.id}`, { notes: 'x', expectedInputRevision: bad }, 'PATCH')).status, 400, String(bad));
});

test('L13: question rows keep the student\'s additions and removals when the list changes elsewhere', () => {
  const saved = [{ id: 'q1' }, { id: 'q2' }];
  assert.deepEqual(L.questionRowIds(saved, undefined), ['q1', 'q2']);
  const rows = { added: ['q-new'], removed: ['q1'] };
  assert.deepEqual(L.questionRowIds(saved, rows), ['q2', 'q-new']);
  // The plugin adds q3 and removes q2 meanwhile.
  assert.deepEqual(L.questionRowIds([{ id: 'q1' }, { id: 'q3' }], rows), ['q3', 'q-new']);
  assert.deepEqual(L.questionRowIds([], { added: ['a', 'b'], removed: ['a'] }), ['b']);
});

test('L4 and review blockers: answer a new question here; review is refused while a blocking check is open', async t => {
  const f = await fixture(t);
  const app = (await f.request(`${f.route}/applications`, { company: 'Synthetic Co', role: 'Intern', sector: 'tech', jobDescription: 'Synthetic posting.', questions: [{ id: 'why', text: 'Why us?' }] })).body.applications[0];
  f.store.saveHostDraft(f.profile.id, app.id, { baseDraftId: null, coverLetter: 'Dear [Company name], synthetic.', answers: [{ questionId: 'why', text: 'Synthetic answer about this role.', evidenceIds: [], researchIds: [] }] });
  // A question added after the draft was written: the draft form shows a normal box for it.
  f.store.updateApplication(f.profile.id, app.id, { questions: [{ id: 'why', text: 'Why us?', maxWords: null, maxChars: null }, { id: 'next', text: 'What next?', maxWords: null, maxChars: null }] });
  let profile = f.store.getProfile(f.profile.id);
  const html = V.main({ status: {}, profiles: [], profile, route: { view: 'applications', id: app.id }, open: new Map(), rows: {}, today: L.localDate(), nowMs: Date.now() });
  assert.match(html, /<textarea id="f-q-next-[^"]+"[^>]*data-target="next">/);
  assert.doesNotMatch(html, /so the draft has no answer for it/);
  const current = profile.applications[0];
  const answered = await f.request(`${f.route}/applications/${app.id}`, { expectedDraftId: current.draft.id, expectedInputRevision: current.inputRevision, draft: { answers: [{ questionId: 'next', text: 'Synthetic answer to the new question.' }] } }, 'PATCH');
  assert.equal(answered.status, 200, answered.body.error);
  assert.equal(answered.body.applications[0].draft.answers.find(a => a.questionId === 'next')?.text, 'Synthetic answer to the new question.');

  // A fresh draft whose cover letter still has a placeholder: review is refused with the checks to fix.
  f.store.saveHostDraft(f.profile.id, app.id, { baseDraftId: answered.body.applications[0].draft.id, coverLetter: 'Dear [Company name], synthetic.', answers: ['why', 'next'].map(questionId => ({ questionId, text: 'Synthetic answer about this role.', evidenceIds: [], researchIds: [] })) });
  profile = f.store.getProfile(f.profile.id);
  const draft = profile.applications[0].draft;
  assert.equal(L.draftIsStale(profile, profile.applications[0]), false);
  assert.ok(L.reviewBlockers(profile.applications[0]).some(c => c.code === 'placeholder_left' && c.target === 'coverLetter'));
  const status = V.main({ status: {}, profiles: [], profile, route: { view: 'applications', id: app.id }, open: new Map(), rows: {}, today: L.localDate(), nowMs: Date.now() });
  assert.match(status, /Fix these first: Cover letter \(placeholder left in\)/);
  const refused = await f.request(`${f.route}/applications/${app.id}/record`, { status: 'reviewed', eventId: 'synthetic-event-1', expectedDraftId: draft.id });
  assert.equal(refused.status, 422);
  assert.deepEqual(refused.body.details.blockingChecks, [{ target: 'coverLetter', code: 'placeholder_left' }]);
  assert.equal(L.blockerList(profile.applications[0], refused.body.details.blockingChecks), 'Cover letter (placeholder left in)');
});

test('L14: a new version that arrived while open blocks review until dismissed, naming its time and author', () => {
  const draft = { id: 'd2', mode: 'host', host: 'claude', createdAt: '2026-12-05T14:07:00', humanEdited: false, stale: false, brainRevision: 0, inputRevision: 0, researchId: null, coverLetter: 'Synthetic.', answers: [], checks: [] };
  const app = { id: 'a1', company: 'Synthetic Co', role: 'Intern', sector: 'tech', location: '', url: '', companyUrl: '', jobDescription: 'x', questions: [], status: 'draft', outcome: 'none', deadline: '', notes: '', inputRevision: 0, research: null, draft, previousDrafts: [], history: [], aiPolicy: { status: 'unknown', quote: '', url: '', checkedAt: '' } };
  const profile = { id: 'p1', name: 'Synthetic', brainRevision: 0, memories: [], applications: [app], writingSamples: [], sectors: ['tech'], settings: {} };
  const state = { status: {}, profiles: [], profile, route: { view: 'applications', id: 'a1' }, open: new Map(), rows: {}, today: '2026-12-05', nowMs: Date.parse('2026-12-05T15:00:00'), newVersions: new Map([['a1', { draftId: 'd2', createdAt: draft.createdAt, from: L.draftWriter(draft) }]]) };
  const html = V.main(state);
  assert.ok(html.includes('A new version arrived at 14:07 from Claude — read it again before marking it reviewed'));
  assert.match(html, /data-action="review-application"[^>]* disabled/);
  assert.match(html, /data-action="submit-application"[^>]* disabled/);
  const dismissed = V.main({ ...state, newVersions: new Map() });
  assert.doesNotMatch(dismissed, /A new version arrived/);
  assert.doesNotMatch(dismissed, /data-action="review-application"[^>]* disabled/);
  assert.equal(L.formatTime('2026-12-05T09:05:00'), '09:05');
  assert.equal(L.draftAuthor(draft), 'Claude');
  assert.equal(L.draftAuthor({ ...draft, host: 'chatgpt', humanEdited: true }), 'ChatGPT, then edited by you');
  assert.equal(L.draftAuthor({ mode: 'cloud' }), 'in-app AI');
});

test('L5 and labels: forgetting clears drafts only for confirmed facts; new check codes have labels', () => {
  assert.equal(L.forgetClearsDrafts({ status: 'verified' }), true);
  assert.equal(L.forgetClearsDrafts({ status: 'superseded' }), true);
  assert.equal(L.forgetClearsDrafts({ status: 'pending', confirmedAt: null }), false);
  assert.equal(L.forgetClearsDrafts({ status: 'rejected', confirmedAt: null }), false);
  assert.equal(L.exportsFolder('C:\\Users\\synthetic\\AppData\\Roaming\\application-copilot'), 'C:\\Users\\synthetic\\AppData\\Roaming\\application-copilot\\exports\\');
  assert.equal(L.exportsFolder('/home/synthetic/.local/share/application-copilot/'), '/home/synthetic/.local/share/application-copilot/exports/');
  assert.equal(L.checkLabel('evidence_withdrawn'), 'A fact this answer used was corrected or removed — re-draft it');
  assert.equal(L.checkLabel('role_changed'), 'Written for an earlier version of this role');
});

test('L11: start-up names the data folder and port, and warns when variables point elsewhere', () => {
  const plain = startupLines({ port: 4317, dataDir: '/synthetic/data', env: {} });
  assert.ok(plain.includes('Data folder: /synthetic/data')); assert.ok(plain.includes('Port: 4317'));
  const warning = 'Claude/ChatGPT use the default folder and port unless the same variables are set where they run.';
  assert.ok(!plain.includes(warning));
  for (const name of ['COPILOT_DATA_DIR', 'COPILOT_PORT', 'PORT']) assert.ok(startupLines({ port: 4317, dataDir: '/x', env: { [name]: '1' } }).includes(warning), name);
  assert.ok(!startupLines({ port: 4317, dataDir: '/x', env: { PORT: '  ' } }).includes(warning), 'blank counts as unset, as resolvePort treats it');
});
