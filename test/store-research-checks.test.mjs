// Research citation checks (review M9 and the H1 remainder): research_not_found,
// research_withdrawn and research_unverified, computed by the store on every path
// that builds draft checks. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Store from '../src/store.mjs';

const { BrainStore, isDraftCurrent } = Store;
const T = '2026-12-05T10:00:00.000Z';
const fixture = t => {
  const directory = mkdtempSync(join(tmpdir(), 'copilot-research-checks-'));
  const store = new BrainStore({ directory });
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  return store;
};
const unchecked = { status: 'unchecked', checkedAt: T, url: null, detail: 'Saved without checking its page yet.' };
const verified = url => ({ status: 'verified', checkedAt: T, url, detail: 'Excerpt found on the page.' });
const FACT_1 = 'Synthetic Consulting opened a Leeds office for its graduate programme in November 2026.';
const claims = {
  fact1: { id: 'fact-1', text: FACT_1, sourceUrls: ['https://example.com/news'], supportExcerpt: 'We opened a Leeds office.', verification: unchecked },
  fact2: { id: 'fact-2', text: 'Synthetic Consulting advises public bodies.', sourceUrls: ['https://example.com/about'], supportExcerpt: 'We advise public bodies.', verification: verified('https://example.com/about') },
  req1: { id: 'req-1', text: 'Strong teamwork.', sourceUrls: ['posting'], supportExcerpt: 'You will work in small teams.', verification: verified('posting') },
  pri1: { id: 'pri-1', text: 'Inferred: likely to value people who want to grow with the Leeds office.', supportingClaimIds: ['fact-1'], verification: { status: 'skipped', checkedAt: T, url: null, detail: 'No source to check.' } },
  pri2: { id: 'pri-2', text: 'Inferred: likely to value public-sector interest.', supportingClaimIds: ['fact-2', 'req-1'], verification: { status: 'skipped', checkedAt: T, url: null, detail: 'No source to check.' } },
};
const research = (extra = {}) => ({ summary: 'Synthetic consultancy.', companyFacts: [claims.fact1, claims.fact2], requirements: [claims.req1], hiringPriorities: [claims.pri1, claims.pri2], host: 'claude', ...extra });
function setup(t) {
  const store = fixture(t);
  const p = store.createProfile({ name: 'Synthetic Student', sectors: ['consulting'] });
  const a = store.createApplication(p.id, { company: 'Synthetic Consulting', role: 'Analyst Intern', sector: 'consulting', jobDescription: 'Synthetic role. You will work in small teams.', questions: [{ id: 'q1', text: 'Why us?' }, { id: 'q2', text: 'Teamwork?' }] }).applications[0];
  store.saveHostResearch(p.id, a.id, research());
  const app = () => store.getProfile(p.id).applications.find(item => item.id === a.id);
  const save = input => store.saveHostDraft(p.id, a.id, { baseDraftId: app().draft?.id ?? null, ...input });
  let events = 0;
  const record = status => store.recordApplication(p.id, a.id, { status, eventId: `event-${++events}`, expectedDraftId: app().draft.id });
  const verify = (id, verification) => store.updateResearchVerification(p.id, a.id, { researchId: app().research.id, results: [{ id, verification }] });
  return { store, p, a, app, save, record, verify };
}
const research_ = code => check => check.code === code;
const byCode = (checks, code) => checks.filter(research_(code)).map(check => [check.target, check.severity]);
const researchCodes = checks => checks.filter(check => check.code.startsWith('research_')).map(check => [check.target, check.code]);
const notFound = { status: 'not_found', checkedAt: T, url: 'https://example.com/news', detail: 'The excerpt is not on the page.' };

test('the contract constants', () => {
  assert.equal(Store.RESEARCH_NOT_FOUND, 'research_not_found');
  assert.equal(Store.RESEARCH_WITHDRAWN, 'research_withdrawn');
  assert.equal(Store.RESEARCH_UNVERIFIED, 'research_unverified');
  assert.deepEqual(Store.REVIEW_BLOCKING_CODES, ['placeholder_left', 'evidence_withdrawn', 'role_changed', 'research_not_found', 'research_withdrawn']);
  assert.equal(typeof Store.researchChecks, 'function');
});

test('citing an unchecked web claim in q1 and the letter gives improve research_unverified, and reviewed is allowed', t => {
  const { app, save, record } = setup(t);
  save({ coverLetter: 'Dear Synthetic Consulting, ...', coverLetterResearchIds: ['fact-1'], answers: [{ questionId: 'q1', text: 'Your Leeds office.', researchIds: ['fact-1'] }, { questionId: 'q2', text: 'Small teams.', researchIds: ['req-1'] }] });
  const checks = app().draft.checks;
  assert.deepEqual(byCode(checks, 'research_unverified'), [['q1', 'improve'], ['coverLetter', 'improve']]);
  assert.equal(checks.find(check => check.target === 'q1' && check.code === 'research_unverified').detail,
    `Cites research not yet confirmed on its source: fact-1 ("${FACT_1.slice(0, 79)}…", not checked yet). Tell the student, or cite verified claims.`);
  assert.deepEqual(researchCodes(checks).filter(([target]) => target === 'q2'), [], 'a verified "posting" claim triggers nothing');
  record('reviewed');
  assert.equal(app().status, 'reviewed');
});

test('updateResearchVerification finding not_found blocks review on the current draft until it is re-saved without the claim', t => {
  const { store, p, app, save, record, verify } = setup(t);
  save({ coverLetter: 'Dear Synthetic Consulting, ...', coverLetterResearchIds: ['fact-1'], answers: [{ questionId: 'q1', text: 'Your Leeds office.', researchIds: ['fact-1'] }, { questionId: 'q2', text: 'Small teams.', researchIds: ['req-1'] }] });
  const before = app();
  verify('fact-1', notFound);
  const after = app();
  assert.deepEqual([after.draft.id, after.draft.stale, after.inputRevision, after.roleRevision, after.research.id, after.draft.researchId], [before.draft.id, false, before.inputRevision, before.roleRevision, before.research.id, before.draft.researchId], 'same draft, still current');
  assert.equal(isDraftCurrent(store.getProfile(p.id), after), true);
  assert.deepEqual(researchCodes(after.draft.checks), [['q1', 'research_not_found'], ['coverLetter', 'research_not_found']], 'replaces research_unverified');
  assert.deepEqual(byCode(after.draft.checks, 'research_not_found').map(([, severity]) => severity), ['must_fix', 'must_fix']);
  assert.equal(after.draft.checks.find(check => check.code === 'research_not_found').detail,
    `Cites fact-1 ("${FACT_1.slice(0, 79)}…"), whose excerpt wasn't found on its source page when it was checked. Rewrite that part without it, or cite a claim that was verified.`);
  assert.throws(() => record('reviewed'), error => error.status === 422
    && /q1 \(research_not_found\), coverLetter \(research_not_found\)/.test(error.message)
    && ['q1', 'coverLetter'].every(target => error.details.blockingChecks.some(check => check.target === target && check.code === 'research_not_found')));

  save({ coverLetter: 'Dear Synthetic Consulting, ...', coverLetterResearchIds: ['fact-2'], answers: [{ questionId: 'q1', text: 'You advise public bodies.', researchIds: ['fact-2'] }] });
  assert.deepEqual(researchCodes(app().draft.checks), [], 're-saved without the claim');
  record('reviewed');
  // Citing a claim that is already not_found is flagged at once.
  save({ answers: [{ questionId: 'q2', text: 'Leeds again.', researchIds: ['fact-1'] }] });
  assert.deepEqual(researchCodes(app().draft.checks), [['q2', 'research_not_found']]);
});

test('a status that changes to verified removes research_unverified; unchanged results write nothing', t => {
  const { store, p, app, save, verify } = setup(t);
  save({ answers: [{ questionId: 'q1', text: 'Your Leeds office.', researchIds: ['fact-1'] }, { questionId: 'q2', text: 'Small teams.' }] });
  assert.deepEqual(researchCodes(app().draft.checks), [['q1', 'research_unverified']]);
  const draftId = app().draft.id;
  verify('fact-1', verified('https://example.com/news'));
  assert.deepEqual(researchCodes(app().draft.checks), []);
  assert.equal(app().draft.id, draftId);
  const revision = store.getProfile(p.id).revision;
  verify('fact-1', verified('https://example.com/news'));
  assert.equal(store.getProfile(p.id).revision, revision, 'no change, no write');
  verify('fact-1', { status: 'unreachable', checkedAt: T, url: 'https://example.com/news', detail: 'The page could not be reached.' });
  assert.match(app().draft.checks.find(check => check.code === 'research_unverified').detail, /fact-1 \(".*", unreachable: the page could not be reached\)/);
});

test('research re-saved without a cited claim: carried-over q1 and letter get research_withdrawn, and reviewed is refused', t => {
  const { store, p, a, app, save, record } = setup(t);
  save({ coverLetter: 'Dear Synthetic Consulting, your Leeds office ...', coverLetterResearchIds: ['fact-1'], answers: [{ questionId: 'q1', text: 'Your Leeds office.', researchIds: ['fact-1', 'fact-2'] }, { questionId: 'q2', text: 'Small teams.', researchIds: ['req-1'] }] });
  store.saveHostResearch(p.id, a.id, research({ companyFacts: [claims.fact2], hiringPriorities: [claims.pri2] }));
  save({ answers: [{ questionId: 'q2', text: 'Small teams, again.', researchIds: ['req-1'] }] });
  const d = app().draft;
  assert.equal(d.answers[0].text, 'Your Leeds office.'); assert.deepEqual(d.answers[0].researchIds, ['fact-2'], 'the gone id is dropped as before');
  assert.deepEqual(d.coverLetterResearchIds, []);
  assert.ok(d.warnings.some(warning => /q1/.test(warning)) && d.warnings.some(warning => /cover letter/.test(warning)), 'the warnings stay');
  assert.deepEqual(byCode(d.checks, 'research_withdrawn'), [['q1', 'must_fix'], ['coverLetter', 'must_fix']]);
  assert.equal(d.checks.find(check => check.code === 'research_withdrawn').detail, "Cited research that is no longer in this application's research (fact-1). Check the text against the current research and cite it again.");
  assert.throws(() => record('reviewed'), error => error.status === 422 && /q1 \(research_withdrawn\), coverLetter \(research_withdrawn\)/.test(error.message));
  // An edit to that text clears it, as for the other carry-over checks; the letter keeps its own.
  store.updateApplication(p.id, a.id, { expectedDraftId: d.id, draft: { answers: [{ questionId: 'q1', text: 'You advise public bodies.' }] } });
  assert.deepEqual(byCode(app().draft.checks, 'research_withdrawn'), [['coverLetter', 'must_fix']]);
  save({ coverLetter: 'Dear Synthetic Consulting, ...', answers: [] });
  assert.deepEqual(byCode(app().draft.checks, 'research_withdrawn'), []);
  record('reviewed');
});

test('a hiring priority is judged by the claims it rests on', t => {
  const { app, save, verify } = setup(t);
  save({ answers: [{ questionId: 'q1', text: 'Growing with Leeds.', researchIds: ['pri-1'] }, { questionId: 'q2', text: 'Public sector.', researchIds: ['pri-2'] }] });
  let checks = app().draft.checks;
  assert.deepEqual(researchCodes(checks), [['q1', 'research_unverified']], 'pri-2 rests on verified claims; its own "skipped" status is not a gap');
  assert.match(checks.find(check => check.code === 'research_unverified').detail, /: fact-1 \(".*", not checked yet; behind pri-1\)\./);
  verify('fact-1', notFound);
  checks = app().draft.checks;
  assert.deepEqual(researchCodes(checks), [['q1', 'research_not_found']]);
  assert.match(checks[checks.length - 1].detail, /^Cites fact-1 \(".*", behind pri-1\), whose excerpt wasn't found/);
  // Cited directly and through a priority: listed once, as a direct citation.
  save({ answers: [{ questionId: 'q1', text: 'Growing with Leeds.', researchIds: ['fact-1', 'pri-1'] }] });
  checks = app().draft.checks.filter(check => check.code.startsWith('research_'));
  assert.deepEqual(checks.map(check => check.detail), [`Cites fact-1 ("${FACT_1.slice(0, 79)}…"), whose excerpt wasn't found on its source page when it was checked. Rewrite that part without it, or cite a claim that was verified.`]);
});

test('app edits, aiPolicy changes, restores and previews all carry the research checks', t => {
  const { store, p, a, app, save, verify } = setup(t);
  save({ answers: [{ questionId: 'q1', text: 'Your Leeds office.', researchIds: ['fact-1'] }, { questionId: 'q2', text: 'Small teams.' }] });
  const first = app().draft;
  const preview = store.previewHostDraft(p.id, a.id, { answers: [{ questionId: 'q2', text: 'Small teams, again.' }] });
  assert.deepEqual(researchCodes(preview.checks), [['q1', 'research_unverified']], 'check_draft preview');
  save({ answers: [{ questionId: 'q2', text: 'Small teams, again.' }] });
  verify('fact-1', notFound);
  // An app edit keeps the citation, so the check is recomputed, not dropped.
  store.updateApplication(p.id, a.id, { expectedDraftId: app().draft.id, draft: { answers: [{ questionId: 'q1', text: 'Your new office.' }] } });
  assert.deepEqual(researchCodes(app().draft.checks), [['q1', 'research_not_found']]);
  store.updateApplication(p.id, a.id, { aiPolicy: { status: 'banned' } });
  assert.deepEqual(app().draft.checks.map(check => check.code).slice(-2), ['research_not_found', 'ai_policy_banned'], 'policy stays last');
  store.updateApplication(p.id, a.id, { aiPolicy: { status: 'allowed' } });
  // Restoring the first draft (saved while fact-1 was unchecked) recomputes it against today's statuses.
  store.restoreDraft(p.id, a.id, first.id);
  assert.equal(app().draft.id, first.id);
  assert.deepEqual(researchCodes(app().draft.checks), [['q1', 'research_not_found']]);
});

test('an app edit to a draft built on older research keeps its research checks on untouched text', t => {
  const { store, p, a, app, save } = setup(t);
  save({ answers: [{ questionId: 'q1', text: 'Your Leeds office.', researchIds: ['fact-1'] }, { questionId: 'q2', text: 'Small teams.', researchIds: ['fact-1'] }] });
  store.saveHostResearch(p.id, a.id, research({ companyFacts: [claims.fact2], hiringPriorities: [claims.pri2] }));
  assert.equal(isDraftCurrent(store.getProfile(p.id), app()), false);
  store.updateApplication(p.id, a.id, { expectedDraftId: app().draft.id, draft: { answers: [{ questionId: 'q2', text: 'Teams.' }] } });
  assert.deepEqual(researchCodes(app().draft.checks), [['q1', 'research_unverified']], 'q2 was rewritten, q1 was not');
});
