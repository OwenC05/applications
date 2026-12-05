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
import { isDeepStrictEqual } from 'node:util';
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
  // Removing q1's citation (text untouched) drops the check that was about it.
  store.updateApplication(p.id, a.id, { expectedDraftId: app().draft.id, draft: { answers: [{ questionId: 'q1', text: 'Your Leeds office.', researchIds: [] }] } });
  assert.deepEqual(researchCodes(app().draft.checks), []);
});

// ---------------------------------------------------------------------------
// The final re-check's gaps in the gate: M10, L21 and L22 (store half)
// ---------------------------------------------------------------------------

const blockingOf = error => error.details.blockingChecks.map(check => [check.target, check.code]);

test('M10 (r-recheck3): verification finding a reviewed draft\'s claim not_found reopens it, and submitted is refused with 422', t => {
  const { app, save, record, verify } = setup(t);
  save({ coverLetter: 'Dear Synthetic Consulting, ...', coverLetterResearchIds: ['fact-1'], answers: [{ questionId: 'q1', text: 'Your Leeds office.', researchIds: ['fact-1'] }, { questionId: 'q2', text: 'Small teams.', researchIds: ['req-1'] }] });
  record('reviewed');
  const draftId = app().draft.id;
  verify('fact-1', notFound);
  const after = app();
  assert.equal(after.status, 'draft', 'reopened');
  assert.deepEqual([after.draft.id, after.draft.stale, after.history.map(event => event.status)], [draftId, false, ['reviewed']], 'same draft, still current; history kept');
  assert.throws(() => record('submitted'), error => error.status === 422
    && /^Fix these before recording the application submitted: q1 \(research_not_found\), coverLetter \(research_not_found\)\./.test(error.message)
    && isDeepStrictEqual(blockingOf(error), [['q1', 'research_not_found'], ['coverLetter', 'research_not_found']]));
  assert.deepEqual([app().status, app().history.length], ['draft', 1]);
});

test('M10: verification that adds no blocking check keeps the review; a submitted application stays submitted but cannot be recorded again', t => {
  const { app, save, record, verify } = setup(t);
  save({ answers: [{ questionId: 'q1', text: 'Your Leeds office.', researchIds: ['fact-1'] }, { questionId: 'q2', text: 'Small teams.', researchIds: ['req-1'] }] });
  record('reviewed');
  verify('fact-1', { status: 'unreachable', checkedAt: T, url: 'https://example.com/news', detail: 'The page could not be reached.' });
  assert.equal(app().status, 'reviewed', 'research_unverified is not blocking');
  verify('fact-1', verified('https://example.com/news'));
  assert.equal(app().status, 'reviewed');
  record('submitted');
  verify('fact-1', notFound);
  assert.equal(app().status, 'submitted', 'submission is final for status');
  for (const status of ['reviewed', 'submitted']) assert.throws(() => record(status), error => error.status === 422 && isDeepStrictEqual(blockingOf(error), [['q1', 'research_not_found']]), status);
  assert.deepEqual(app().history.map(event => event.status), ['reviewed', 'submitted']);
});

test('L21: an identical re-save keeps each claim\'s verification; a changed excerpt or source resets it; a fresh posting result stands', t => {
  const { store, p, a, app, save, record, verify } = setup(t);
  const resave = (extra = {}) => store.saveHostResearch(p.id, a.id, research(extra));
  const claim = id => [...app().research.companyFacts, ...app().research.requirements].find(item => item.id === id);
  save({ answers: [{ questionId: 'q1', text: 'Your Leeds office.', researchIds: ['fact-1'] }, { questionId: 'q2', text: 'Small teams.', researchIds: ['req-1'] }] });
  verify('fact-1', notFound);
  // r-recheck2 part D: the same claims again, fact-1 arriving unchecked as save_research sends it.
  resave();
  assert.deepEqual(claim('fact-1').verification, notFound, 'the failed result survives');
  save({ answers: [{ questionId: 'q2', text: 'Small teams, again.', researchIds: ['req-1'] }] });
  assert.deepEqual(researchCodes(app().draft.checks), [['q1', 'research_not_found']], 'q1 is carried over, still blocked');
  assert.throws(() => record('reviewed'), error => error.status === 422);
  // The claim's wording may change; its sources and excerpt decide.
  resave({ companyFacts: [{ ...claims.fact1, text: 'Synthetic Consulting opened a Leeds office.' }, claims.fact2] });
  assert.deepEqual(claim('fact-1').verification, notFound);
  verify('fact-1', verified('https://example.com/news'));
  resave();
  assert.deepEqual(claim('fact-1').verification, verified('https://example.com/news'), 'a verified result is not re-fetched');
  resave({ companyFacts: [{ ...claims.fact1, supportExcerpt: 'We opened an office in Leeds.' }, claims.fact2] });
  assert.deepEqual(claim('fact-1').verification, unchecked, 'a changed excerpt is checked again');
  verify('fact-1', notFound);
  resave({ companyFacts: [{ ...claims.fact1, supportExcerpt: 'We opened an office in Leeds.', sourceUrls: ['https://example.com/press'] }, claims.fact2] });
  assert.deepEqual(claim('fact-1').verification, unchecked, 'a changed source is checked again');
  // A posting claim is checked locally on every save: the fresh result is kept, never the old one.
  resave();
  assert.deepEqual(claim('req-1').verification, verified('posting'), 'a posting claim stays verified');
  verify('req-1', { status: 'not_found', checkedAt: T, url: 'posting', detail: 'Not in the saved posting.' });
  resave();
  assert.deepEqual(claim('req-1').verification, verified('posting'), 'the fresh local result stands');
});

test('L22: removing a failed citation in the app clears research_not_found, also through a priority, and reviewed then succeeds', t => {
  const { store, p, a, app, save, record, verify } = setup(t);
  save({ coverLetter: 'Dear Synthetic Consulting, ...', coverLetterResearchIds: ['fact-1', 'fact-2'], answers: [{ questionId: 'q1', text: 'Your Leeds office and public bodies.', researchIds: ['fact-1', 'fact-2'] }, { questionId: 'q2', text: 'Growing with Leeds.', researchIds: ['pri-1', 'req-1'] }] });
  verify('fact-1', notFound);
  assert.deepEqual(researchCodes(app().draft.checks), [['q1', 'research_not_found'], ['q2', 'research_not_found'], ['coverLetter', 'research_not_found']]);
  // Removing a citation without touching the text: the check follows the citations.
  store.updateApplication(p.id, a.id, { expectedDraftId: app().draft.id, draft: { answers: [{ questionId: 'q1', text: 'Your Leeds office and public bodies.', researchIds: ['fact-2'] }] } });
  assert.deepEqual(researchCodes(app().draft.checks), [['q2', 'research_not_found'], ['coverLetter', 'research_not_found']]);
  store.updateApplication(p.id, a.id, { expectedDraftId: app().draft.id, draft: { coverLetterResearchIds: ['fact-2'], answers: [{ questionId: 'q2', text: 'Small teams.', researchIds: ['req-1'] }] } });
  const d = app().draft;
  assert.deepEqual([d.answers.map(answer => answer.researchIds), d.coverLetterResearchIds, d.researchIds], [[['fact-2'], ['req-1']], ['fact-2'], ['fact-2', 'req-1']], 'the draft-level union is recomputed');
  assert.deepEqual(researchCodes(d.checks), []);
  record('reviewed');
  assert.equal(app().status, 'reviewed');
});

test('L22: a draft edit can only remove citations: adding one is a 422 naming the ids, and nothing is saved', t => {
  const { store, p, a, app, save } = setup(t);
  save({ coverLetter: 'Dear Synthetic Consulting, ...', coverLetterResearchIds: ['fact-1'], answers: [{ questionId: 'q1', text: 'Your Leeds office.', researchIds: ['fact-1'] }, { questionId: 'q2', text: 'Small teams.' }] });
  const before = app().draft;
  const edit = draft => () => store.updateApplication(p.id, a.id, { expectedDraftId: before.id, draft });
  assert.throws(edit({ answers: [{ questionId: 'q1', text: 'Your Leeds office.', researchIds: ['fact-1', 'fact-2'] }, { questionId: 'q2', text: 'Small teams.', researchIds: ['req-1'] }], coverLetterResearchIds: ['ghost'] }),
    error => error.status === 422 && /q1: fact-2; q2: req-1; coverLetter: ghost/.test(error.message) && isDeepStrictEqual(error.details.badResearchIds, ['fact-2', 'req-1', 'ghost']));
  assert.throws(edit({ answers: [{ questionId: 'q1', text: 'Your Leeds office.', researchIds: ['fact-2'] }] }), error => error.status === 422 && /q1: fact-2/.test(error.message), 'a swap adds one');
  assert.throws(edit({ answers: [{ questionId: 'q1', text: 'x', researchIds: 'fact-1' }] }), error => error.status === 400);
  assert.throws(edit({ coverLetterResearchIds: [7] }), error => error.status === 400);
  assert.deepEqual(app().draft, before, 'nothing saved');
  edit({ answers: [{ questionId: 'q1', text: 'Your Leeds office.', researchIds: ['fact-1', 'fact-1'] }] })();
  assert.deepEqual(app().draft.answers[0].researchIds, ['fact-1'], 'the same list again is fine');
});

test('L22: an answer added after the draft was written has no citations: an edit may create it with none', t => {
  const { store, p, a, app, save } = setup(t);
  // A question added after the draft was written has no citations: an edit may create it with none.
  save({ answers: [{ questionId: 'q1', text: 'Your Leeds office.', researchIds: ['fact-1'] }] });
  store.updateApplication(p.id, a.id, { questions: [{ id: 'q1', text: 'Why us?' }, { id: 'q2', text: 'Teamwork?' }, { id: 'q3', text: 'Anything else?' }] });
  assert.throws(() => store.updateApplication(p.id, a.id, { expectedDraftId: app().draft.id, draft: { answers: [{ questionId: 'q3', text: 'More.', researchIds: ['fact-2'] }] } }), error => error.status === 422 && /q3: fact-2/.test(error.message));
  store.updateApplication(p.id, a.id, { expectedDraftId: app().draft.id, draft: { answers: [{ questionId: 'q3', text: 'More.', researchIds: [] }] } });
  assert.deepEqual(app().draft.answers.map(answer => [answer.questionId, answer.researchIds]), [['q1', ['fact-1']], ['q2', []], ['q3', []]]);
});

test('L22: citations are removed only from drafts the assistant saved', t => {
  const { store, p, a, app } = setup(t);
  const current = app();
  store.saveDraft(p.id, a.id, { mode: 'offline', coverLetter: 'Synthetic letter.', answers: [{ questionId: 'q1', text: 'One.', evidenceIds: [], researchIds: ['fact-2'] }, { questionId: 'q2', text: 'Two.', evidenceIds: [], researchIds: [] }], evidenceIds: [], researchIds: ['fact-2'], missingFacts: [], warnings: [] },
    { expectedBrainRevision: store.getProfile(p.id).brainRevision, expectedInputRevision: current.inputRevision, expectedResearchId: current.research.id, expectedDraftId: null, expectedHistoryLength: 0 });
  const offline = app().draft;
  assert.throws(() => store.updateApplication(p.id, a.id, { expectedDraftId: offline.id, draft: { answers: [{ questionId: 'q1', text: 'One.', researchIds: [] }] } }), error => error.status === 422 && /saved by the assistant/.test(error.message));
  assert.throws(() => store.updateApplication(p.id, a.id, { expectedDraftId: offline.id, draft: { coverLetterResearchIds: [] } }), error => error.status === 422);
  store.updateApplication(p.id, a.id, { expectedDraftId: offline.id, draft: { answers: [{ questionId: 'q1', text: 'One, edited.' }] } });
  assert.deepEqual(app().draft.answers[0].researchIds, ['fact-2'], 'text edits work as before');
});
