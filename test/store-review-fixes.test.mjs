// Reproductions of the December 2026 review findings in the store (H1, M2, M3,
// M5, L1, L4, L5) and the aiPolicy re-check on the current draft. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Store from '../src/store.mjs';

const { BrainStore } = Store;

const fixture = (t, options = {}) => {
  const directory = mkdtempSync(join(tmpdir(), 'copilot-review-'));
  const store = new BrainStore({ directory, ...options });
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  return { directory, store };
};
const rejected = (fn, status, pattern) => assert.throws(fn, error => error.status === status && (!pattern || pattern.test(error.message)));
const student = store => store.createProfile({ name: 'Synthetic Student', sectors: ['tech'] });
const fact = (content, extra = {}) => ({ category: 'project', label: 'Synthetic project', content, ...extra });
const confirm = (store, id, content, extra) => { const { created } = store.proposeMemories(id, [fact(content, extra)]); store.reviewMemory(id, created[0].code, { action: 'confirm' }); return created[0].code; };
const QUESTIONS = [{ id: 'why', text: 'Why do you want to join us?', maxWords: 100 }, { id: 'team', text: 'Describe a time you worked in a team.', maxWords: 150 }];
const job = (store, id, extra = {}) => store.createApplication(id, { company: 'Synthetic Consulting', role: 'Analyst Intern', sector: 'consulting', jobDescription: 'Synthetic role: analyse problems with a team.', questions: QUESTIONS, ...extra }).applications.at(-1);
const research = (extra = {}) => ({
  summary: 'Synthetic consultancy that values teamwork.',
  companyFacts: [{ text: 'Synthetic Consulting advises public bodies.', sourceUrls: ['https://example.com/about'], supportExcerpt: 'We advise public bodies.' }],
  requirements: [{ text: 'Strong teamwork.', sourceUrls: ['https://example.com/jobs/analyst'], supportExcerpt: 'You will work in small teams.' }],
  host: 'claude', ...extra
});
const app = (store, profileId, appId) => store.getProfile(profileId).applications.find(a => a.id === appId);
const checksOf = (store, profileId, appId) => app(store, profileId, appId).draft.checks;
const codesFor = (checks, target) => checks.filter(check => check.target === target).map(check => check.code);
let events = 0;
const record = (store, profileId, appId, status) => store.recordApplication(profileId, appId, { status, eventId: `event-${++events}`, expectedDraftId: app(store, profileId, appId).draft.id });

// ---------------------------------------------------------------------------
// H1: carried-over answers whose evidence or role changed
// ---------------------------------------------------------------------------

test('H1: a carried-over answer citing a superseded fact keeps its text but gets a must_fix evidence_withdrawn check', t => {
  const { store } = fixture(t); const p = student(store);
  const grade = confirm(store, p.id, 'My predicted classification is a 2:2.');
  const rota = confirm(store, p.id, 'I organised a volunteer rota for 12 people.');
  const a = job(store, p.id);
  store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: [{ questionId: 'why', text: 'I am on track for a 2:2.', evidenceIds: [grade] }, { questionId: 'team', text: 'I organised a rota.', evidenceIds: [rota] }] });
  const first = confirm(store, p.id, 'My predicted classification is a First.', { supersedes: grade });
  const firstAgain = confirm(store, p.id, 'My predicted classification is a First with honours.', { supersedes: first });
  store.saveHostDraft(p.id, a.id, { baseDraftId: app(store, p.id, a.id).draft.id, answers: [{ questionId: 'team', text: 'I organised a rota for 12 volunteers.', evidenceIds: [rota] }] });
  const draft = app(store, p.id, a.id).draft;
  assert.equal(draft.answers[0].text, 'I am on track for a 2:2.', 'the text is carried over unchanged');
  assert.deepEqual(draft.answers[0].evidenceIds, []);
  const withdrawn = draft.checks.find(check => check.code === 'evidence_withdrawn');
  assert.deepEqual({ ...withdrawn, detail: undefined }, { target: 'why', code: 'evidence_withdrawn', severity: 'must_fix', detail: undefined });
  assert.equal(withdrawn.detail, `${grade} was replaced by ${firstAgain}; re-draft this answer from current facts.`, 'names the lost code and its current replacement');
  assert.deepEqual(codesFor(draft.checks, 'team').filter(code => code === 'evidence_withdrawn'), [], 'the re-saved answer is clean');

  assert.throws(() => record(store, p.id, a.id, 'reviewed'), error => error.status === 422 && /why \(evidence_withdrawn\)/.test(error.message) && error.details.blockingChecks.some(check => check.target === 'why' && check.code === 'evidence_withdrawn'));
  // An edit to another answer keeps the check; editing this answer clears it.
  store.updateApplication(p.id, a.id, { expectedDraftId: draft.id, draft: { answers: [{ questionId: 'team', text: 'I organised a rota for twelve volunteers.' }] } });
  assert.deepEqual(codesFor(checksOf(store, p.id, a.id), 'why').filter(code => code === 'evidence_withdrawn'), ['evidence_withdrawn']);
  store.updateApplication(p.id, a.id, { expectedDraftId: app(store, p.id, a.id).draft.id, draft: { answers: [{ questionId: 'why', text: 'I am on track for a First with honours.' }] } });
  assert.ok(!checksOf(store, p.id, a.id).some(check => check.code === 'evidence_withdrawn'));
  record(store, p.id, a.id, 'reviewed');
  assert.equal(app(store, p.id, a.id).status, 'reviewed');
});

test('H1: re-saving the answer clears evidence_withdrawn, and a fact still confirmed never triggers it', t => {
  const { store } = fixture(t); const p = student(store);
  const grade = confirm(store, p.id, 'My predicted classification is a 2:2.');
  const rota = confirm(store, p.id, 'I organised a volunteer rota for 12 people.');
  const a = job(store, p.id);
  store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: [{ questionId: 'why', text: 'A 2:2.', evidenceIds: [grade] }, { questionId: 'team', text: 'A rota.', evidenceIds: [rota] }] });
  const first = confirm(store, p.id, 'My predicted classification is a First.', { supersedes: grade });
  store.saveHostDraft(p.id, a.id, { baseDraftId: app(store, p.id, a.id).draft.id, answers: [{ questionId: 'why', text: 'A First.', evidenceIds: [first] }] });
  const checks = checksOf(store, p.id, a.id);
  assert.ok(!checks.some(check => check.code === 'evidence_withdrawn'), 'the rota fact is still confirmed, and why was re-saved');
  assert.deepEqual(codesFor(checks, 'team'), ['carried_over'], 'the stale carry-over is still flagged as improve');
});

test('H1: an answer carried over from a draft written for an older role gets must_fix role_changed', t => {
  const { store } = fixture(t); const p = student(store); const rota = confirm(store, p.id, 'I organised a volunteer rota for 12 people.');
  const a = job(store, p.id);
  store.saveHostDraft(p.id, a.id, { baseDraftId: null, coverLetter: 'Dear Synthetic Consulting, ...', answers: [{ questionId: 'why', text: 'Consulting suits me.' }, { questionId: 'team', text: 'A rota.', evidenceIds: [rota] }] });
  store.updateApplication(p.id, a.id, { questions: [...QUESTIONS, { id: 'extra', text: 'Anything else?' }] });
  store.saveHostDraft(p.id, a.id, { baseDraftId: app(store, p.id, a.id).draft.id, answers: [{ questionId: 'extra', text: 'No.' }] });
  assert.ok(!checksOf(store, p.id, a.id).some(check => check.code === 'role_changed'), 'a question change is not a role change');

  store.updateApplication(p.id, a.id, { company: 'Other Synthetic Bank', role: 'Finance Analyst' });
  store.saveHostDraft(p.id, a.id, { baseDraftId: app(store, p.id, a.id).draft.id, answers: [{ questionId: 'team', text: 'I organised a rota for 12 people.', evidenceIds: [rota] }] });
  const checks = checksOf(store, p.id, a.id);
  const changed = checks.filter(check => check.code === 'role_changed');
  assert.deepEqual(changed.map(check => [check.target, check.severity]), [['why', 'must_fix'], ['extra', 'must_fix'], ['coverLetter', 'must_fix']]);
  assert.match(changed[0].detail, /^The role details (.*) changed after this was written; re-draft it for the current role.$/);
  rejected(() => record(store, p.id, a.id, 'reviewed'), 422, /why \(role_changed\).*extra \(role_changed\).*coverLetter \(role_changed\)/);
  store.saveHostDraft(p.id, a.id, { baseDraftId: app(store, p.id, a.id).draft.id, coverLetter: 'Dear Other Synthetic Bank, ...', answers: [{ questionId: 'why', text: 'Finance suits me.' }, { questionId: 'extra', text: 'No.' }] });
  assert.ok(!checksOf(store, p.id, a.id).some(check => check.code === 'role_changed'), 'carrying over from a draft for the current role is fine');
  record(store, p.id, a.id, 'reviewed');
});

test('H1: reviewed (and, since M10, submitted) is refused while placeholder_left is open; submitted still needs reviewed', t => {
  let placeholder = true;
  const checkDraft = ({ draft }) => placeholder ? [{ target: 'why', code: 'placeholder_left', severity: 'must_fix', detail: 'Contains a placeholder ([COMPANY]).' }] : [];
  const { store } = fixture(t, { checkDraft }); const p = student(store); const a = job(store, p.id);
  store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: [{ questionId: 'why', text: 'I want to join [COMPANY].' }, { questionId: 'team', text: 'A rota.' }] });
  assert.throws(() => record(store, p.id, a.id, 'reviewed'), error => error.status === 422 && /why \(placeholder_left\)/.test(error.message) && /Fix these before/.test(error.message));
  assert.throws(() => record(store, p.id, a.id, 'submitted'), error => error.status === 422 && /^Fix these before recording the application submitted: why \(placeholder_left\)/.test(error.message) && error.details.blockingChecks.some(check => check.target === 'why' && check.code === 'placeholder_left'));
  placeholder = false;
  store.saveHostDraft(p.id, a.id, { baseDraftId: app(store, p.id, a.id).draft.id, answers: [{ questionId: 'why', text: 'I want to join Synthetic Consulting.' }] });
  rejected(() => record(store, p.id, a.id, 'submitted'), 409, /Review this exact draft/);
  record(store, p.id, a.id, 'reviewed'); record(store, p.id, a.id, 'submitted');
  assert.equal(app(store, p.id, a.id).status, 'submitted');
});

// ---------------------------------------------------------------------------
// M2: research saved against a role that changed during verification
// ---------------------------------------------------------------------------

test('M2: saveHostResearch refuses with 409 when the role or input revision moved since the caller read it', t => {
  const { store, directory } = fixture(t); const p = student(store); const a = job(store, p.id);
  const expected = { expectedRoleRevision: a.roleRevision, expectedInputRevision: a.inputRevision };
  const other = new BrainStore({ directory }); t.after(() => other.close());
  other.updateApplication(p.id, a.id, { company: 'Other Synthetic Bank' });
  rejected(() => store.saveHostResearch(p.id, a.id, research(), expected), 409, /^The role changed while sources were being checked; research again\.$/);
  assert.equal(app(store, p.id, a.id).research, null, 'nothing saved');
  const fresh = app(store, p.id, a.id);
  other.updateApplication(p.id, a.id, { questions: [QUESTIONS[0]] });
  rejected(() => store.saveHostResearch(p.id, a.id, research(), { expectedRoleRevision: fresh.roleRevision, expectedInputRevision: fresh.inputRevision }), 409, /role changed/);
  const now = app(store, p.id, a.id);
  const saved = store.saveHostResearch(p.id, a.id, research(), { expectedRoleRevision: now.roleRevision, expectedInputRevision: now.inputRevision }).applications[0].research;
  assert.equal(saved.roleRevision, 1);
  assert.ok(store.saveHostResearch(p.id, a.id, research()).applications[0].research, 'both guards are optional');
  for (const bad of [{ expectedRoleRevision: '1' }, { expectedInputRevision: -1 }, { extra: 1 }]) rejected(() => store.saveHostResearch(p.id, a.id, research(), bad), 400);
});

// ---------------------------------------------------------------------------
// M3: a long question must not make the application impossible to record
// ---------------------------------------------------------------------------

test('M3: reviewing an answer to a 10,000-character question works and truncates the fact label', t => {
  const { store } = fixture(t); const p = student(store);
  const long = `Tell us about yourself. ${'Please be detailed. '.repeat(600)}`.slice(0, 10000);
  assert.equal(long.length, 10000);
  const a = job(store, p.id, { questions: [{ id: 'long', text: long }] });
  store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: [{ questionId: 'long', text: 'A synthetic answer.' }] });
  const profile = record(store, p.id, a.id, 'reviewed');
  const label = profile.memories.at(-1).label;
  assert.equal(Store.MAX_LABEL_LENGTH, 1000);
  assert.equal(label.length, 1000);
  assert.ok(label.startsWith('Synthetic Consulting: Tell us about yourself.') && label.endsWith('…'));
  record(store, p.id, a.id, 'submitted');
});

// ---------------------------------------------------------------------------
// M5: submission is final for status
// ---------------------------------------------------------------------------

test('M5: research, edits and new drafts after submission never demote status or touch history', t => {
  const { store } = fixture(t); const p = student(store); const a = job(store, p.id);
  store.saveHostResearch(p.id, a.id, research());
  store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: [{ questionId: 'why', text: 'Synthetic.' }, { questionId: 'team', text: 'Synthetic.' }] });
  record(store, p.id, a.id, 'reviewed'); record(store, p.id, a.id, 'submitted');
  const submitted = app(store, p.id, a.id); const history = submitted.history;
  const unchanged = () => { const now = app(store, p.id, a.id); assert.equal(now.status, 'submitted'); assert.deepEqual(now.history, history); return now; };

  store.saveHostResearch(p.id, a.id, research({ summary: 'Interview prep research.' }));
  assert.equal(unchanged().draft.stale, true, 'new research may stale the working draft');
  store.saveResearch(p.id, a.id, { mode: 'offline', status: 'offline', summary: 'Offline.' }, { expectedInputRevision: app(store, p.id, a.id).inputRevision });
  unchanged();
  store.updateApplication(p.id, a.id, { questions: [...QUESTIONS, { id: 'extra', text: 'Anything else?' }] });
  store.updateApplication(p.id, a.id, { role: 'Senior Analyst Intern' });
  unchanged();
  store.saveHostDraft(p.id, a.id, { baseDraftId: app(store, p.id, a.id).draft.id, answers: [{ questionId: 'why', text: 'Revised.' }, { questionId: 'team', text: 'Revised.' }, { questionId: 'extra', text: 'No.' }] });
  store.updateApplication(p.id, a.id, { expectedDraftId: app(store, p.id, a.id).draft.id, draft: { coverLetter: 'Edited.' } });
  store.restoreDraft(p.id, a.id, app(store, p.id, a.id).previousDrafts[0].id);
  unchanged();

  // A later re-submission is recorded after a fresh review; status stays submitted throughout.
  store.saveHostDraft(p.id, a.id, { baseDraftId: app(store, p.id, a.id).draft.id, answers: [{ questionId: 'why', text: 'Resent.' }, { questionId: 'team', text: 'Resent.' }, { questionId: 'extra', text: 'No.' }] });
  rejected(() => record(store, p.id, a.id, 'submitted'), 409, /Review this exact draft/);
  record(store, p.id, a.id, 'reviewed');
  assert.equal(app(store, p.id, a.id).status, 'submitted');
  record(store, p.id, a.id, 'submitted');
  const final = app(store, p.id, a.id);
  assert.deepEqual(final.history.map(event => event.status), ['reviewed', 'submitted', 'reviewed', 'submitted']);
  assert.deepEqual(final.history.slice(0, 2), history, 'the first submission is untouched');
});

// ---------------------------------------------------------------------------
// L1, L4, L5
// ---------------------------------------------------------------------------

test('L1: a source title derived from a long URL is truncated, not rejected', t => {
  const { store } = fixture(t); const p = student(store); const a = job(store, p.id);
  const url = `https://example.com/${'a'.repeat(1500)}`;
  const saved = store.saveHostResearch(p.id, a.id, research({ companyFacts: [{ text: 'Synthetic.', sourceUrls: [url], supportExcerpt: 'Synthetic excerpt.' }] })).applications[0].research;
  const source = saved.sources.find(item => item.url === url);
  assert.equal(source.title.length, 1000);
  assert.ok(url.startsWith(source.title.slice(0, -1)) && source.title.endsWith('…'));
  assert.deepEqual(saved.companyFacts[0].sourceUrls, [url], 'the URL itself is kept whole');
  rejected(() => store.saveHostResearch(p.id, a.id, research({ sources: [{ url, title: 'x'.repeat(1001) }] })), 400, /source title/);
});

test('L4: editing an answer for a question with no entry yet creates it; an unknown question id is 422', t => {
  const { store } = fixture(t); const p = student(store); const a = job(store, p.id);
  store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: [{ questionId: 'why', text: 'Synthetic.' }, { questionId: 'team', text: 'Synthetic.' }] });
  store.updateApplication(p.id, a.id, { questions: [QUESTIONS[0], { id: 'extra', text: 'Anything else?' }, QUESTIONS[1]] });
  const before = app(store, p.id, a.id).draft;
  assert.equal(before.answers.some(answer => answer.questionId === 'extra'), false);
  store.updateApplication(p.id, a.id, { expectedDraftId: before.id, draft: { answers: [{ questionId: 'extra', text: 'Typed in the app.' }] } });
  const after = app(store, p.id, a.id).draft;
  assert.deepEqual(after.answers.map(answer => answer.questionId), ['why', 'extra', 'team'], 'in question order');
  assert.deepEqual(after.answers[1], { questionId: 'extra', text: 'Typed in the app.', evidenceIds: [], researchIds: [] });
  rejected(() => store.updateApplication(p.id, a.id, { expectedDraftId: after.id, draft: { answers: [{ questionId: 'nope', text: 'x' }] } }), 422, /nope/);
  rejected(() => store.updateApplication(p.id, a.id, { expectedDraftId: after.id, draft: { answers: [{ questionId: 'why', text: 'x' }, { questionId: 'why', text: 'y' }] } }), 400);
});

test('L5: deleting a pending or rejected fact keeps drafts and history; a confirmed or superseded one clears them', t => {
  const { store } = fixture(t); const p = student(store); const a = job(store, p.id);
  const old = confirm(store, p.id, 'Synthetic fact that will be corrected.');
  const current = confirm(store, p.id, 'Synthetic corrected fact.', { supersedes: old });
  store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: [{ questionId: 'why', text: 'Synthetic.', evidenceIds: [current] }, { questionId: 'team', text: 'Synthetic.' }] });
  record(store, p.id, a.id, 'reviewed');
  const { created } = store.proposeMemories(p.id, [fact('Synthetic pending fact.'), fact('Synthetic rejected fact.')]);
  store.reviewMemory(p.id, created[1].code, { action: 'reject' });
  const kept = app(store, p.id, a.id);
  store.deleteMemory(p.id, created[0].code); store.deleteMemory(p.id, created[1].code);
  const after = app(store, p.id, a.id);
  assert.deepEqual([after.draft, after.history, after.status], [kept.draft, kept.history, 'reviewed'], 'nothing could have cited them');
  record(store, p.id, a.id, 'submitted'); // The kept draft is still current.
  store.deleteMemory(p.id, old);
  const cleared = app(store, p.id, a.id);
  assert.deepEqual([cleared.draft, cleared.history.length, cleared.status], [null, 0, 'submitted'], 'a superseded fact was once citable; submission stays final');
});

// ---------------------------------------------------------------------------
// aiPolicy changes re-check the current draft
// ---------------------------------------------------------------------------

test('changing aiPolicy to or from banned re-applies the policy check to the current host draft', t => {
  const { store } = fixture(t); const p = student(store); const a = job(store, p.id);
  store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: [{ questionId: 'why', text: 'Synthetic.' }, { questionId: 'team', text: 'Synthetic.' }] });
  const before = app(store, p.id, a.id);
  store.updateApplication(p.id, a.id, { aiPolicy: { status: 'banned', quote: 'Do not use AI.' } });
  let now = app(store, p.id, a.id);
  assert.deepEqual(now.draft.checks.filter(check => check.code === 'ai_policy_banned').map(check => [check.target, check.severity]), [['draft', 'must_fix']]);
  assert.deepEqual([now.draft.id, now.draft.stale, now.inputRevision, now.roleRevision, now.status], [before.draft.id, false, before.inputRevision, before.roleRevision, 'draft'], 'same draft, nothing stale');
  store.updateApplication(p.id, a.id, { aiPolicy: { status: 'banned', quote: 'Applications must be your own work.' } });
  assert.equal(app(store, p.id, a.id).draft.checks.filter(check => check.code === 'ai_policy_banned').length, 1, 'never duplicated');
  store.updateApplication(p.id, a.id, { aiPolicy: { status: 'conditional' } });
  now = app(store, p.id, a.id);
  assert.ok(!now.draft.checks.some(check => check.code === 'ai_policy_banned'));
  assert.deepEqual(now.draft, before.draft, 'back to exactly the original draft');
});

// ---------------------------------------------------------------------------
// updateApplication guards against edits made since the caller read it
// ---------------------------------------------------------------------------

test('updateApplication refuses with 409 when expectedInputRevision is stale', t => {
  const { store, directory } = fixture(t); const p = student(store); const a = job(store, p.id);
  const other = new BrainStore({ directory }); t.after(() => other.close());
  other.updateApplication(p.id, a.id, { questions: [QUESTIONS[1]] });
  rejected(() => store.updateApplication(p.id, a.id, { questions: QUESTIONS, expectedInputRevision: a.inputRevision }), 409, /^The application changed since you read it; read it again and resend\.$/);
  rejected(() => store.updateApplication(p.id, a.id, { notes: 'x', expectedInputRevision: a.inputRevision }), 409, /changed since you read it/);
  assert.deepEqual(app(store, p.id, a.id).questions.map(q => q.id), ['team'], 'the other edit survives');
  const current = app(store, p.id, a.id).inputRevision;
  const updated = store.updateApplication(p.id, a.id, { questions: QUESTIONS, expectedInputRevision: current }).applications[0];
  assert.equal(updated.inputRevision, current + 1);
  assert.equal(store.updateApplication(p.id, a.id, { notes: 'Synthetic note.' }).applications[0].notes, 'Synthetic note.', 'the guard is optional');
  for (const bad of ['1', -1, 1.5, null]) rejected(() => store.updateApplication(p.id, a.id, { notes: 'y', expectedInputRevision: bad }), 400);
});
