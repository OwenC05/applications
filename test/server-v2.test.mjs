// HTTP tests for the workspace routes added in contract §7 (task W6). Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/server.mjs';

// The session token comes with the served page, never from /api/status.
const pageToken = async base => /<meta name="copilot-token" content="([0-9a-f]{64})">/.exec(await (await fetch(base + '/')).text())[1];
async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'copilot-v2-'));
  const app = await startServer({ directory, port: 0 });
  t.after(async () => { await app.close(); rmSync(directory, { recursive: true, force: true }); });
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const status = await (await fetch(base + '/api/status')).json();
  const pageTokenValue = await pageToken(base);
  async function raw(path, { method = 'GET', body, headers = {}, token = pageTokenValue } = {}) {
    return fetch(base + path, { method, headers: { ...(token === null ? {} : { 'X-Copilot-Token': token }), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  }
  async function request(path, body, method = body === undefined ? 'GET' : 'POST', options = {}) {
    const response = await raw(path, { method, body, ...options });
    return { status: response.status, body: await response.json() };
  }
  return { ...app, base, status, token: pageTokenValue, raw, request };
}
async function profile(f, name = 'Synthetic student', sectors = ['tech']) {
  const response = await f.request('/api/profiles', { name, sectors });
  assert.equal(response.status, 200);
  return response.body;
}
const job = (extra = {}) => ({ company: 'Synthetic Employer', role: 'Engineering Intern', sector: 'tech', companyUrl: 'https://example.com/', url: 'https://example.com/careers/intern', jobDescription: 'A synthetic role requiring teamwork and clear communication.', questions: [{ id: 'why', text: 'Why this role?', maxWords: 100, maxChars: null }, { id: 'team', text: 'Describe a time you worked in a team.', maxWords: 150, maxChars: null }], ...extra });
async function withApplication(f, extra) {
  const p = await profile(f);
  const created = await f.request('/api/profiles/' + p.id + '/applications', job(extra));
  assert.equal(created.status, 200, JSON.stringify(created.body));
  return { profile: created.body, app: created.body.applications.at(-1), route: '/api/profiles/' + p.id };
}
const hostDraft = (f, profileId, appId, baseDraftId, text) => f.store.saveHostDraft(profileId, appId, { baseDraftId, coverLetter: '', answers: [{ questionId: 'why', text, evidenceIds: [], researchIds: [] }, { questionId: 'team', text: 'Synthetic: I worked in a team.', evidenceIds: [], researchIds: [] }] });

test('new routes require the session token and reject cross-origin and non-JSON requests', async t => {
  const f = await fixture(t);
  const { app, route } = await withApplication(f);
  const routes = [
    ['PUT', '/api/active-profile', { profileId: 'x' }],
    ['GET', route + '/revision'],
    ['POST', route + '/memories/bulk', { items: [{ label: 'L', content: 'C' }] }],
    ['POST', route + '/memories/review', { decisions: [] }],
    ['POST', route + '/cv/parse', { text: 'Skills\nPython' }],
    ['POST', route + '/writing-samples', { label: 'L', text: 'T' }],
    ['DELETE', route + '/writing-samples/nope', {}],
    ['PATCH', route + '/settings', { spelling: 'en-GB' }],
    ['DELETE', route + '/applications/' + app.id, {}],
    ['GET', route + '/applications/' + app.id + '/export?format=text'],
    ['POST', route + '/applications/' + app.id + '/restore', { draftId: 'x' }]
  ];
  for (const [method, path, body] of routes) {
    const noToken = await f.raw(path, { method, body, token: null });
    assert.equal(noToken.status, 403, `${method} ${path} without a token`);
    assert.match((await noToken.json()).error, /token/i);
    const wrong = await f.raw(path, { method, body, token: 'f'.repeat(64) });
    assert.equal(wrong.status, 403, `${method} ${path} with a wrong token`);
    const crossOrigin = await f.raw(path, { method, body, headers: { Origin: 'https://evil.example' } });
    assert.equal(crossOrigin.status, 403, `${method} ${path} cross-origin`);
    const crossSite = await f.raw(path, { method, body, headers: { 'Sec-Fetch-Site': 'cross-site' } });
    assert.equal(crossSite.status, 403, `${method} ${path} cross-site`);
  }
  const notJson = await f.raw('/api/active-profile', { method: 'PUT', headers: { 'Content-Type': 'text/plain' } });
  assert.equal(notJson.status, 415);
  // Nothing above changed the application.
  assert.equal((await f.request(route)).body.applications.length, 1);
});

test('PUT /api/active-profile switches the profile that Claude/ChatGPT use', async t => {
  const f = await fixture(t);
  const first = await profile(f, 'Synthetic first');
  const second = await profile(f, 'Synthetic second');
  assert.equal(f.store.getActiveProfileId(), first.id, 'the first real profile becomes active');
  const switched = await f.request('/api/active-profile', { profileId: second.id }, 'PUT');
  assert.equal(switched.status, 200); assert.deepEqual(switched.body, { activeProfileId: second.id });
  const listed = (await f.request('/api/profiles')).body;
  assert.deepEqual(listed.map(p => [p.name, p.active]), [['Synthetic first', false], ['Synthetic second', true]]);
  assert.ok(listed.every(p => p.settings && typeof p.settings.chatConfirmation === 'boolean'));
  assert.equal((await f.request('/api/active-profile', { profileId: 'no-such-profile' }, 'PUT')).status, 404);
  assert.equal((await f.request('/api/active-profile', {}, 'PUT')).status, 400);
  assert.equal((await f.request('/api/active-profile', { profileId: first.id }, 'POST')).status, 404);
  const status = await (await fetch(f.base + '/api/status')).json();
  assert.equal(status.app, 'application-copilot'); assert.equal(status.dataDir, f.dataDir); assert.equal(typeof status.version, 'string');
});

test('GET /revision is cheap metadata that moves on every saved change', async t => {
  const f = await fixture(t);
  const p = await profile(f); const route = '/api/profiles/' + p.id;
  const before = await f.request(route + '/revision');
  assert.equal(before.status, 200);
  assert.deepEqual(Object.keys(before.body).sort(), ['brainRevision', 'revision', 'updatedAt']);
  assert.equal(before.body.revision, p.revision);
  // A change made by another store instance (as the MCP server would) shows up.
  f.store.addMemory(p.id, { category: 'project', label: 'Synthetic', content: 'Synthetic fact from chat.', source: { kind: 'chat' } });
  const after = (await f.request(route + '/revision')).body;
  assert.equal(after.revision, before.body.revision + 1); assert.equal(after.brainRevision, before.body.brainRevision);
  assert.equal((await f.request('/api/profiles/missing/revision')).status, 404);
});

test('bulk proposals arrive pending, skip duplicates and validate the source', async t => {
  const f = await fixture(t);
  const p = await profile(f); const route = '/api/profiles/' + p.id;
  const items = [{ category: 'skills', label: 'Languages', content: 'Python and SQL (synthetic).' }, { category: 'education', label: 'Degree', content: 'BSc Synthetic Studies.' }, { label: 'Duplicate', content: '  python AND sql (synthetic). ' }];
  const result = await f.request(route + '/memories/bulk', { items, sourceKind: 'cv' });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.created.map(c => c.code), ['F1', 'F2']);
  assert.deepEqual(result.body.skipped, [{ index: 2, reason: 'duplicate', existingCode: 'F1' }]);
  const memories = result.body.profile.memories;
  assert.ok(memories.every(m => m.status === 'pending' && m.source.kind === 'cv' && m.confirmedVia === null));
  assert.equal(memories.find(m => m.code === 'F1').category, 'skills');
  assert.equal((await f.request(route + '/memories/bulk', { items, sourceKind: 'demo' })).status, 400);
  assert.equal((await f.request(route + '/memories/bulk', { items: [] })).status, 400);
  assert.equal((await f.request(route + '/memories/bulk', { items: [{ label: 'No content' }] })).status, 400);
  assert.equal((await f.request(route + '/memories/bulk', { items: Array.from({ length: 101 }, (_, i) => ({ label: 'L', content: 'Fact ' + i })) })).status, 400);
  const manual = await f.request(route + '/memories/bulk', { items: [{ label: 'Typed', content: 'A synthetic fact typed in.' }] });
  assert.equal(manual.body.profile.memories.at(-1).source.kind, 'user');
});

test('bulk review confirms and rejects atomically through the app channel', async t => {
  const f = await fixture(t);
  const p = await profile(f); const route = '/api/profiles/' + p.id;
  const proposed = (await f.request(route + '/memories/bulk', { items: [{ label: 'A', content: 'Synthetic fact A.' }, { label: 'B', content: 'Synthetic fact B.' }, { label: 'C', content: 'Synthetic fact C.' }] })).body;
  const [a, b, c] = proposed.created;
  const reviewed = await f.request(route + '/memories/review', { decisions: [{ memoryId: a.id, action: 'confirm' }, { memoryId: 'F2', action: 'confirm', content: 'Synthetic fact B, corrected.' }, { memoryId: c.id, action: 'reject' }] });
  assert.equal(reviewed.status, 200);
  const byCode = Object.fromEntries(reviewed.body.memories.map(m => [m.code, m]));
  assert.equal(byCode.F1.status, 'verified'); assert.equal(byCode.F1.confirmedVia, 'app');
  assert.equal(byCode.F2.content, 'Synthetic fact B, corrected.');
  assert.equal(byCode.F3.status, 'rejected');
  assert.equal(reviewed.body.brainRevision, proposed.profile.brainRevision + 1);
  // Reviewing an already reviewed fact fails the whole batch.
  const again = await f.request(route + '/memories/review', { decisions: [{ memoryId: a.id, action: 'reject' }] });
  assert.equal(again.status, 409);
  assert.equal((await f.request(route + '/memories/review', { decisions: [{ memoryId: 'F99', action: 'confirm' }] })).status, 404);
  assert.equal((await f.request(route + '/memories/review', { decisions: [{ memoryId: b.id, action: 'maybe' }] })).status, 400);
  assert.equal((await f.request(route + '/memories/review', { decisions: [] })).status, 400);
  assert.equal(b.code, 'F2');
});

test('CV parse previews facts and saves nothing', async t => {
  const f = await fixture(t);
  const p = await profile(f); const route = '/api/profiles/' + p.id;
  const cv = 'Synthetic Student\n\nEducation\nBSc Synthetic Studies, Example University, 2025-2028\n• Modules: algorithms, databases\n\nSkills\nLanguages: Python, SQL';
  const parsed = await f.request(route + '/cv/parse', { text: cv });
  assert.equal(parsed.status, 200);
  assert.ok(parsed.body.facts.length >= 2);
  assert.ok(Array.isArray(parsed.body.warnings));
  assert.ok(parsed.body.facts.every(fact => fact.category && fact.label && fact.content));
  assert.ok(parsed.body.facts.some(fact => /Python, SQL/.test(fact.content)));
  const after = (await f.request(route)).body;
  assert.equal(after.revision, p.revision); assert.deepEqual(after.memories, []);
  assert.equal((await f.request(route + '/cv/parse', { text: '   ' })).status, 400);
  assert.equal((await f.request('/api/profiles/missing/cv/parse', { text: cv })).status, 404);
});

test('writing samples add and delete; settings change without staling drafts', async t => {
  const f = await fixture(t);
  const { profile: p, app, route } = await withApplication(f);
  const added = await f.request(route + '/writing-samples', { label: 'Synthetic essay', text: 'A synthetic paragraph in my own voice.' });
  assert.equal(added.status, 200);
  const sample = added.body.writingSamples[0];
  assert.equal(sample.label, 'Synthetic essay'); assert.equal(added.body.brainRevision, p.brainRevision + 1);
  assert.equal((await f.request(route + '/writing-samples', { label: '', text: 'x' })).status, 400);
  assert.equal((await f.request(route + '/writing-samples/' + 'no-such-sample', {}, 'DELETE')).status, 404);
  const removed = await f.request(route + '/writing-samples/' + encodeURIComponent(sample.id), {}, 'DELETE');
  assert.equal(removed.status, 200); assert.deepEqual(removed.body.writingSamples, []);

  let current = hostDraft(f, p.id, app.id, null, 'Synthetic answer about this role.');
  const draftId = current.applications[0].draft.id;
  const settings = await f.request(route + '/settings', { chatConfirmation: true, spelling: 'en-GB' }, 'PATCH');
  assert.equal(settings.status, 200);
  assert.deepEqual(settings.body.settings, { chatConfirmation: true, spelling: 'en-GB' });
  assert.equal(settings.body.brainRevision, current.brainRevision);
  assert.equal(settings.body.applications[0].draft.id, draftId); assert.equal(settings.body.applications[0].draft.stale, false);
  assert.equal((await f.request(route + '/settings', { spelling: 'en-AU' }, 'PATCH')).status, 400);
  assert.equal((await f.request(route + '/settings', { chatConfirmation: 'yes' }, 'PATCH')).status, 400);
  current = (await f.request(route + '/settings', { chatConfirmation: false }, 'PATCH')).body;
  assert.deepEqual(current.settings, { chatConfirmation: false, spelling: 'en-GB' });
});

test('application tracking fields save without touching research or the draft', async t => {
  const f = await fixture(t);
  const { profile: p, app, route } = await withApplication(f, { deadline: '2026-12-20', notes: 'Synthetic note.' });
  assert.equal(app.deadline, '2026-12-20'); assert.equal(app.notes, 'Synthetic note.'); assert.equal(app.outcome, 'none');
  f.store.saveHostResearch(p.id, app.id, { summary: 'Synthetic research.', companyFacts: [{ text: 'Synthetic fact.', sourceUrls: ['https://example.com/about'], excerpt: 'Synthetic.' }], requirements: [{ text: 'Synthetic requirement.', sourceUrls: ['posting'], excerpt: 'teamwork' }] });
  const drafted = hostDraft(f, p.id, app.id, null, 'Synthetic answer.');
  const before = drafted.applications[0];
  const appRoute = route + '/applications/' + app.id;
  const patched = await f.request(appRoute, { deadline: '2027-01-15', notes: 'Synthetic: phone screen booked.', outcome: 'interview', aiPolicy: { status: 'banned', quote: 'Synthetic: no AI-written applications.', url: 'https://example.com/policy', checkedAt: '2026-12-05' } }, 'PATCH');
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  const after = patched.body.applications[0];
  assert.equal(after.deadline, '2027-01-15'); assert.equal(after.outcome, 'interview'); assert.equal(after.notes, 'Synthetic: phone screen booked.');
  assert.deepEqual(after.aiPolicy, { status: 'banned', quote: 'Synthetic: no AI-written applications.', url: 'https://example.com/policy', checkedAt: '2026-12-05' });
  assert.equal(after.inputRevision, before.inputRevision); assert.equal(after.roleRevision, before.roleRevision);
  assert.equal(after.research.id, before.research.id); assert.equal(after.draft.id, before.draft.id); assert.equal(after.draft.stale, false);
  assert.equal((await f.request(appRoute, { deadline: '' }, 'PATCH')).body.applications[0].deadline, '');
  for (const bad of [{ deadline: '15/01/2027' }, { deadline: '2027-02-30' }, { outcome: 'hired' }, { notes: 'x'.repeat(10001) }, { aiPolicy: { status: 'forbidden' } }, { aiPolicy: { status: 'banned', url: 'javascript:alert(1)' } }, { aiPolicy: { status: 'banned', url: 'https://example.com/a b' } }, { aiPolicy: 'banned' }]) {
    assert.equal((await f.request(appRoute, bad, 'PATCH')).status, 400, JSON.stringify(bad));
  }
  // A host draft saved while the policy says "banned" carries the must-fix check.
  const banned = hostDraft(f, p.id, app.id, after.draft.id, 'Synthetic answer two.');
  assert.ok(banned.applications[0].draft.checks.some(c => c.code === 'ai_policy_banned' && c.severity === 'must_fix'));
});

test('editing a host draft through the existing path re-runs its checks', async t => {
  const f = await fixture(t);
  const { profile: p, app, route } = await withApplication(f);
  const drafted = hostDraft(f, p.id, app.id, null, 'Synthetic [TODO] answer.');
  const draft = drafted.applications[0].draft;
  assert.ok(draft.checks.some(c => c.code === 'placeholder_left' && c.target === 'why'));
  const edited = await f.request(route + '/applications/' + app.id, { expectedDraftId: draft.id, draft: { answers: [{ questionId: 'why', text: 'Synthetic answer without placeholders.' }] } }, 'PATCH');
  assert.equal(edited.status, 200);
  const next = edited.body.applications[0];
  assert.equal(next.draft.humanEdited, true); assert.equal(next.draft.answers.find(a => a.questionId === 'team').text, 'Synthetic: I worked in a team.');
  assert.equal(next.draft.checks.some(c => c.code === 'placeholder_left'), false);
  assert.equal(next.previousDrafts[0].id, draft.id);
  const stale = await f.request(route + '/applications/' + app.id, { expectedDraftId: draft.id, draft: { coverLetter: 'Overwrite attempt.' } }, 'PATCH');
  assert.equal(stale.status, 409);
});

test('restore brings back a previous draft and keeps the replaced one', async t => {
  const f = await fixture(t);
  const { profile: p, app, route } = await withApplication(f);
  const first = hostDraft(f, p.id, app.id, null, 'Synthetic first version.').applications[0].draft;
  const second = hostDraft(f, p.id, app.id, first.id, 'Synthetic second version.').applications[0].draft;
  const appRoute = route + '/applications/' + app.id;
  const restored = await f.request(appRoute + '/restore', { draftId: first.id });
  assert.equal(restored.status, 200);
  const current = restored.body.applications[0];
  assert.equal(current.draft.id, first.id); assert.equal(current.draft.answers[0].text, 'Synthetic first version.');
  assert.deepEqual(current.previousDrafts.map(d => d.id), [second.id]);
  assert.equal((await f.request(appRoute + '/restore', { draftId: 'no-such-draft' })).status, 404);
  assert.equal((await f.request(appRoute + '/restore', {})).status, 400);
});

test('export downloads Markdown or text with a safe attachment filename', async t => {
  const f = await fixture(t);
  const { profile: p, app, route } = await withApplication(f, { company: 'Acme "Synthetic" / Ltd\\..', role: 'Software <Intern>', deadline: '2027-01-15' });
  hostDraft(f, p.id, app.id, null, 'Synthetic answer about this role.');
  const appRoute = route + '/applications/' + app.id + '/export';
  const markdown = await f.raw(appRoute + '?format=markdown');
  assert.equal(markdown.status, 200);
  assert.equal(markdown.headers.get('content-type'), 'text/markdown; charset=utf-8');
  assert.equal(markdown.headers.get('cache-control'), 'no-store');
  assert.equal(markdown.headers.get('x-content-type-options'), 'nosniff');
  const disposition = markdown.headers.get('content-disposition');
  assert.match(disposition, /^attachment; filename="acme-synthetic-ltd-software-intern-\d{4}-\d{2}-\d{2}\.md"$/);
  const body = await markdown.text();
  assert.match(body, /^# Acme "Synthetic"/); assert.match(body, /Synthetic answer about this role\./); assert.match(body, /Deadline:\*\* 2027-01-15/);
  assert.doesNotMatch(body, /<Intern>/, 'raw HTML is neutralised');
  const text = await f.raw(appRoute + '?format=text');
  assert.equal(text.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.match(text.headers.get('content-disposition'), /filename="[a-z0-9-]+\.txt"$/);
  assert.match(await text.text(), /QUESTIONS\n=========/);
  assert.match((await f.raw(appRoute)).headers.get('content-disposition'), /\.md"$/, 'Markdown by default');
  const bad = await f.raw(appRoute + '?format=pdf');
  assert.equal(bad.status, 400); assert.match((await bad.json()).error, /markdown or text/);
  assert.equal((await f.raw(route + '/applications/no-such-app/export')).status, 404);
});

test('DELETE removes the application and its unconfirmed answer proposals', async t => {
  const f = await fixture(t);
  const { profile: p, app, route } = await withApplication(f);
  const other = (await f.request(route + '/applications', job({ company: 'Second Synthetic Employer' }))).body.applications.at(-1);
  const draftId = hostDraft(f, p.id, app.id, null, 'Synthetic reviewed answer.').applications[0].draft.id;
  const reviewed = await f.request(route + '/applications/' + app.id + '/record', { status: 'reviewed', eventId: 'synthetic-review', expectedDraftId: draftId });
  assert.equal(reviewed.status, 200);
  assert.ok(reviewed.body.memories.some(m => m.source.kind === 'application' && m.status === 'pending'));
  const removed = await f.request(route + '/applications/' + app.id, {}, 'DELETE');
  assert.equal(removed.status, 200);
  assert.deepEqual(removed.body.applications.map(a => a.id), [other.id]);
  assert.equal(removed.body.memories.some(m => m.source.kind === 'application'), false);
  assert.equal(removed.body.revision > p.revision, true);
  assert.equal((await f.request(route + '/applications/' + app.id, {}, 'DELETE')).status, 404);
});

test('the synthetic demo shows deadlines, voice, host research and a checked host draft', async t => {
  const f = await fixture(t);
  const real = await profile(f);
  const demo = (await f.request('/api/demo', {})).body;
  assert.equal(demo.isDemo, true); assert.match(demo.name, /synthetic/i);
  assert.equal(f.store.getActiveProfileId(), real.id, 'the demo never becomes the profile tools use');
  assert.ok(demo.memories.every(m => m.source.kind === 'demo'));
  assert.ok(demo.memories.some(m => m.status === 'pending')); assert.ok(demo.memories.some(m => m.status === 'verified'));
  assert.equal(demo.writingSamples.length, 1); assert.match(demo.writingSamples[0].text, /synthetic/i);
  assert.ok(demo.applications.every(a => /synthetic/i.test(a.company) && /^\d{4}-\d{2}-\d{2}$/.test(a.deadline)));
  const researched = demo.applications.find(a => a.research?.mode === 'host');
  assert.ok(researched);
  const statuses = ['companyFacts', 'requirements', 'hiringPriorities'].flatMap(key => researched.research[key].map(c => c.verification.status));
  for (const status of ['verified', 'not_found', 'unreachable', 'skipped']) assert.ok(statuses.includes(status), status);
  assert.ok(researched.research.requirements.some(c => c.sourceUrls.includes('posting')));
  assert.ok(researched.research.companyFacts.some(c => c.publishedAt));
  assert.equal(researched.draft.mode, 'host');
  assert.ok(researched.draft.checks.some(c => c.severity === 'must_fix')); assert.ok(researched.draft.checks.some(c => c.severity === 'improve'));
  assert.equal(researched.draft.stale, false);
  assert.ok(demo.applications.some(a => a.aiPolicy.status === 'banned'));
});
