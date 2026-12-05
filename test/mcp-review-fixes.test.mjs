// MCP-level reproductions of review findings M2 (research saved against a role
// that changed during verification) and M5 (research after submission demoted
// the application). Synthetic data and a fake network only. Since the evals (risk 3),
// save_research never fetches: the web checks, and so the M2 race, are in verify_research.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createMcpServer } from '../src/mcp/protocol.mjs';
import { createTools } from '../src/mcp/tools.mjs';
import { openStore } from '../src/open-store.mjs';
import { BrainStore } from '../src/store.mjs';

const CLOCK = () => new Date(2026, 11, 5, 10, 0, 0);
const PUBLIC = [{ address: '93.184.215.14', family: 4 }];
const ABOUT = 'https://northwind.example/about';
const page = body => new Response(`<!doctype html><html><head><title>Northwind</title></head><body>${body}</body></html>`, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });

function harness(t, onFetch = () => {}) {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'copilot-mcp-review-'));
  const { store } = openStore({ directory: dataDir, checkDraft: () => [] });
  t.after(() => { store.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const fetchImpl = async url => { await onFetch(String(url)); return page('<p>Northwind builds route-planning software used by UK councils to schedule bin collections.</p>'); };
  const tools = createTools({ store, dataDir, env: { COPILOT_PORT: '4999', COPILOT_NO_BROWSER: '1' }, fetchImpl, lookup: async () => PUBLIC, clock: CLOCK, appFetch: async () => { throw new TypeError('fetch failed'); } });
  const server = createMcpServer({ name: 'test', version: '0.0.0', tools, log: { write: () => {} } });
  let id = 0;
  const call = async (name, args) => {
    const { result } = await server.handle({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } });
    return result.isError ? { error: result.content[0].text } : result.structuredContent;
  };
  const profile = store.createProfile({ name: 'Synthetic Student', sectors: ['tech'] });
  const app = store.createApplication(profile.id, { company: 'Northwind Synthetic', role: 'Software Intern', sector: 'tech', jobDescription: 'Synthetic posting: build route-planning features. Requirements: experience of Python.', deadline: '2026-12-01', questions: [{ id: 'why', text: 'Why Northwind?' }] }).applications[0];
  return { store, dataDir, call, profile, app };
}
const researchArgs = (applicationId, extra = {}) => ({
  applicationId, host: 'claude',
  summary: 'Northwind builds route-planning software for UK councils.',
  companyFacts: [{ id: 'fact-councils', text: 'Northwind software schedules bin collections for councils.', sourceUrls: [ABOUT], excerpt: 'route-planning software used by UK councils to schedule bin collections' }],
  requirements: [{ id: 'req-python', text: 'Experience of Python.', sourceUrls: ['posting'], excerpt: 'Requirements: experience of Python' }],
  ...extra,
});

test('M2: verify_research records nothing when the role changes while sources are being checked', async t => {
  let second = null;
  const h = harness(t, () => {
    // The student edits the role in the app (another process) mid-verification.
    if (!second) { second = new BrainStore({ directory: h.dataDir }); second.updateApplication(h.profile.id, h.app.id, { company: 'Contoso Synthetic', role: 'Finance Analyst' }); }
  });
  t.after(() => second?.close());
  const saved = await h.call('save_research', researchArgs(h.app.id));
  assert.deepEqual([saved.error, saved.verified, saved.unchecked], [undefined, 1, 1], 'saved without fetching');
  const result = await h.call('verify_research', { applicationId: h.app.id });
  assert.match(result.error ?? '', /The research changed since it was checked; call verify_research again/);
  const after = h.store.getProfile(h.profile.id).applications[0];
  assert.deepEqual([after.company, after.research], ['Contoso Synthetic', null], 'the role change discarded the research; no result was written');

  const retry = await h.call('save_research', researchArgs(h.app.id));
  assert.equal(retry.error, undefined, retry.error);
  const verified = await h.call('verify_research', { applicationId: h.app.id });
  assert.equal(verified.error, undefined, verified.error);
  assert.equal(verified.verified, 2);
});

test('M2: save_research still refuses a save when the role changed since the tool read it', async t => {
  const h = harness(t);
  const original = h.store.saveHostResearch.bind(h.store);
  // Another process edits the role between the tool's read and its write.
  h.store.saveHostResearch = (...args) => {
    const other = new BrainStore({ directory: h.dataDir });
    try { other.updateApplication(h.profile.id, h.app.id, { role: 'Finance Analyst' }); } finally { other.close(); }
    return original(...args);
  };
  const result = await h.call('save_research', researchArgs(h.app.id));
  assert.match(result.error ?? '', /The role changed while sources were being checked; research again\./);
  assert.equal(h.store.getProfile(h.profile.id).applications[0].research, null);
});

test('M5: research after submission keeps the application submitted', async t => {
  const h = harness(t);
  const { store, profile, app } = h;
  store.saveHostDraft(profile.id, app.id, { baseDraftId: null, answers: [{ questionId: 'why', text: 'Synthetic answer.' }] });
  let draftId = store.getProfile(profile.id).applications[0].draft.id;
  store.recordApplication(profile.id, app.id, { status: 'reviewed', eventId: 'e1', expectedDraftId: draftId });
  store.recordApplication(profile.id, app.id, { status: 'submitted', eventId: 'e2', expectedDraftId: draftId });

  const research = await h.call('save_research', researchArgs(app.id));
  assert.equal(research.error, undefined, research.error);
  const submitted = await h.call('list_applications', { filter: 'submitted' });
  assert.deepEqual(submitted.applications.map(item => item.id), [app.id]);
  const workspace = await h.call('get_workspace', {});
  assert.ok(!workspace.nextSteps.some(step => /not marked submitted/.test(step)), workspace.nextSteps.join('\n'));
  const repeat = await h.call('update_application_status', { applicationId: app.id, event: 'submitted' });
  assert.equal(repeat.error, undefined, repeat.error);
  assert.deepEqual(store.getProfile(profile.id).applications[0].history.map(event => event.status), ['reviewed', 'submitted']);
});

test('save_application refuses to overwrite an edit made after it read the application', async t => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'copilot-mcp-review-'));
  const { store } = openStore({ directory: dataDir, checkDraft: () => [] });
  const other = new BrainStore({ directory: dataDir });
  t.after(() => { store.close(); other.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const profile = store.createProfile({ name: 'Synthetic Student', sectors: ['tech'] });
  const app = store.createApplication(profile.id, { company: 'Northwind Synthetic', role: 'Software Intern', sector: 'tech', jobDescription: 'Synthetic posting.', questions: [{ id: 'q1', text: 'Why Northwind?' }] }).applications[0];
  let raced = false;
  // The app edits the questions in another process between the tool's read and its write.
  const racing = new Proxy(store, { get(target, key) {
    if (key === 'updateApplication') return (...args) => { if (!raced) { raced = true; other.updateApplication(profile.id, app.id, { questions: [{ id: 'q1', text: 'Why Northwind?' }, { id: 'q2', text: 'Added in the app.' }] }); } return target.updateApplication(...args); };
    const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value;
  } });
  const tools = createTools({ store: racing, dataDir, env: { COPILOT_PORT: '4999', COPILOT_NO_BROWSER: '1' }, clock: CLOCK, appFetch: async () => { throw new TypeError('fetch failed'); } });
  const server = createMcpServer({ name: 'test', version: '0.0.0', tools, log: { write: () => {} } });
  const { result } = await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'save_application', arguments: { applicationId: app.id, questions: [{ id: 'q1', text: 'Why Northwind?' }, { text: 'From chat.' }] } } });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /The application changed since you read it; read it again and resend\./);
  assert.deepEqual(store.getProfile(profile.id).applications[0].questions.map(q => q.text), ['Why Northwind?', 'Added in the app.'], 'the app edit survives');
});
