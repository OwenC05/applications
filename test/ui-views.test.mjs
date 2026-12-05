// Renders the workspace views (public/views.js) from real store data: the synthetic demo
// and an application with hostile text. Checks wording the brief fixes and that stored
// text is always escaped. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/server.mjs';
import * as V from '../public/views.js';
import * as L from '../public/logic.js';

async function demoState(t) {
  const directory = mkdtempSync(join(tmpdir(), 'copilot-ui-views-'));
  const app = await startServer({ directory, port: 0 });
  t.after(async () => { await app.close(); rmSync(directory, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const token = /<meta name="copilot-token" content="([0-9a-f]{64})">/.exec(await (await fetch(`${base}/`)).text())[1];
  const response = await fetch(`${base}/api/demo`, { method: 'POST', headers: { 'X-Copilot-Token': token, 'Content-Type': 'application/json' }, body: '{}' });
  const demo = await response.json();
  const state = {
    status: { provider: { configured: false }, dataDir: directory }, profiles: app.store.listProfiles(), profile: app.store.getProfile(demo.id),
    interview: null, today: L.localDate(), nowMs: Date.now(), open: new Map(), rows: {}, appFilter: 'active',
    factFilter: { source: 'all', category: 'all', query: '' }, cv: { preview: null, selected: new Set() }, route: { view: 'overview', id: '' }
  };
  const render = (view, id = '') => V.main({ ...state, route: { view, id } });
  const find = company => state.profile.applications.find(a => a.company.startsWith(company));
  return { app, state, render, find };
}

test('every view renders for the synthetic demo and the nav marks the current page', async t => {
  const { state, render } = await demoState(t);
  for (const view of L.VIEWS) assert.ok(render(view).length > 200, view);
  for (const a of state.profile.applications) assert.match(render('applications', a.id), new RegExp(`<h1[^>]*>${V.esc(a.role)}</h1>`));
  assert.match(render('applications', 'missing'), /Application not found/);
  const nav = V.nav({ ...state, route: { view: 'brain', id: '' } });
  assert.match(nav, /<a href="#brain" class="active" aria-current="page">/);
  assert.match(nav, /2 facts to confirm/);
  assert.match(V.profileOptions(state), /Demo candidate — synthetic · demo/);
  assert.match(V.profileNote(state), /Synthetic demo/);
  assert.match(V.main({ ...state, profile: null }), /Create your workspace/);
});

test('the overview lists next actions and copyable example prompts', async t => {
  const { render } = await demoState(t);
  const html = render('overview');
  assert.match(html, /Confirm 2 proposed facts so drafts can use them/);
  assert.match(html, /overdue by 1 day/);
  assert.match(html, /Fix 1 must-fix check in the Example Technology — synthetic draft/);
  assert.match(html, /How to use with Claude or ChatGPT/);
  assert.equal((html.match(/data-action="copy-text"/g) ?? []).length, V.EXAMPLE_PROMPTS.length);
});

test('the application list shows due, draft, research and AI-policy badges', async t => {
  const { render } = await demoState(t);
  const html = render('applications');
  assert.match(html, /Overdue by 1 day/);
  assert.match(html, /Due in 2 days/);
  assert.match(html, /Needs work · 1 must fix/);
  assert.match(html, /Researched · 2\/4 verified/);
  assert.match(html, /No AI writing/);
  assert.match(html, /aria-pressed="true"[^>]*>Active/);
  // Deadline order: overdue consulting, then technology, then capital.
  const order = ['Example Consulting', 'Example Technology', 'Example Capital'].map(name => html.indexOf(name));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test('research shows verification badges, the saved posting and publication dates', async t => {
  const { render, find } = await demoState(t);
  const html = render('applications', find('Example Technology').id);
  for (const label of ['Verified', 'Excerpt not found', 'Unreachable', 'Inferred']) assert.ok(html.includes(label), label);
  assert.match(html, /Source: Saved job posting/);
  assert.match(html, /Published \d{1,2} [A-Z][a-z]{2} \d{4}/);
  assert.match(html, /<a href="https:\/\/example\.com\/about" target="_blank" rel="noopener noreferrer">/);
  // The draft: answer boxes keyed for edit tracking, labelled checks and F-code citations.
  assert.match(html, /data-field="draft:[^"|]+\|answer:motivation"/);
  assert.match(html, /Must fix<\/span>\s*<strong>Placeholder left in/);
  assert.match(html, /data-action="copy-field"[^>]*aria-label="Copy answer to question 1"/);
  assert.match(html, /<details class="cite"/);
  assert.match(html, /data-counter="draft:[^"]+\|coverLetter"/);
});

test('a banned AI policy shows the exact banner and the check label', async t => {
  const { app, state, find } = await demoState(t);
  const capital = find('Example Capital');
  const html = V.main({ ...state, route: { view: 'applications', id: capital.id } });
  assert.ok(html.includes(L.AI_POLICY_BANNED_MESSAGE));
  assert.ok(html.includes('This employer says applications must not be written with AI — write your own answers; use the assistant only for feedback if the policy allows'));
  // A host draft saved for it carries the store's must-fix check, shown with a friendly label.
  app.store.saveHostDraft(state.profile.id, capital.id, { baseDraftId: null, coverLetter: '', answers: capital.questions.map(q => ({ questionId: q.id, text: 'Synthetic answer written for the test.', evidenceIds: [], researchIds: [] })) });
  const profile = app.store.getProfile(state.profile.id);
  const withDraft = V.main({ ...state, profile, route: { view: 'applications', id: capital.id } });
  assert.match(withDraft, /Employer bans AI-written applications/);
});

test('stored text is escaped everywhere it is shown', async t => {
  const { app, state } = await demoState(t);
  const evil = '<img src=x onerror="alert(1)">';
  app.store.createApplication(state.profile.id, {
    company: `${evil} Ltd`, role: '<script>alert(2)</script>', sector: 'tech', location: '"><b>x</b>', url: 'https://example.com/job',
    jobDescription: 'Synthetic.', questions: [{ id: 'q1', text: `Why ${evil}?`, maxWords: 100 }], notes: '</textarea><script>alert(3)</script>'
  });
  const appId = app.store.getProfile(state.profile.id).applications.find(a => a.company.startsWith('<img')).id;
  app.store.proposeMemories(state.profile.id, [{ category: 'skills', label: evil, content: '<svg onload=alert(4)>', source: { kind: 'user', label: evil } }]);
  const profile = app.store.getProfile(state.profile.id);
  const views = [...L.VIEWS.map(view => V.main({ ...state, profile, route: { view, id: '' } })), V.main({ ...state, profile, route: { view: 'applications', id: appId } }), V.nav({ ...state, profile }), V.profileOptions({ ...state, profile })];
  for (const html of views) {
    assert.doesNotMatch(html, /<img src=x|<script>alert|<svg onload|<b>x<\/b>|<\/textarea><script>/);
  }
  assert.match(views.at(-3), /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt; Ltd/);
  assert.equal(V.safeUrl('javascript:alert(1)'), null);
  assert.equal(V.safeUrl('data:text/html,x'), null);
  assert.equal(V.safeUrl('https://example.com/a b'), 'https://example.com/a%20b');
});
