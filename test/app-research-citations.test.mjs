// Final round, W6: research citation checks in the app (review M9 and the H1 remainder),
// and the M6 notice when older data was found but not copied. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../src/open-store.mjs';
import * as Store from '../src/store.mjs';
import { createAppServer, legacySkippedNotice, startupLines } from '../src/server.mjs';
import * as L from '../public/logic.js';
import * as V from '../public/views.js';

function tempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
// The page's visible text: tags dropped, entities decoded.
const visible = html => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const chipFor = (html, id) => {
  const match = new RegExp(`<summary class="chip claim-chip ([^"]*)" title="[^"]*">${id}<span class="cite-status">(.*?)</span></summary>`).exec(html);
  assert.ok(match, `a citation chip for ${id}`);
  return { classes: match[1].split(' '), text: visible(match[2]).trim(), html: match[2] };
};
const block = (html, target) => {
  const start = html.indexOf(`id="block-f-${target}`);
  assert.ok(start >= 0, `the ${target} block`);
  const end = html.indexOf('class="answer-block"', start + 1);
  return html.slice(start, end < 0 ? undefined : end);
};
const SKIP_DETAIL = 'Not an HTML or text page (application/pdf), so the excerpt was not checked.';
const checked = '2026-12-05T17:44:00.000Z';
const claim = (id, text, status, detail = '') => ({ id, text, sourceUrls: ['https://northwind.example/about'], excerpt: text.split(' ').slice(0, 4).join(' '), verification: { status, checkedAt: checked, url: 'https://northwind.example/about', detail } });

// A synthetic application whose draft cites a verified, an unchecked, a not-found, a skipped
// and an unreachable claim, saved through the real store.
function seeded(t) {
  const { store } = openStore({ directory: tempDir(t, 'copilot-citations-') });
  t.after(() => store.close());
  const profile = store.createProfile({ name: 'Synthetic student', sectors: ['tech'] });
  store.createApplication(profile.id, { company: 'Northwind Analytics (synthetic)', role: 'Data intern', sector: 'tech', jobDescription: 'Synthetic posting: SQL, dashboards, teamwork.', questions: [{ id: 'q1', text: 'What do you know about our work?', maxWords: 200 }, { id: 'q2', text: 'Why this team?', maxWords: 200 }] });
  const appId = store.getProfile(profile.id).applications[0].id;
  store.saveHostResearch(profile.id, appId, {
    summary: 'Synthetic research for a synthetic company.', host: 'claude', unknowns: [],
    companyFacts: [
      claim('C1', 'Northwind builds open data dashboards for local councils.', 'verified'),
      claim('C2', 'Northwind opened a second office in 2026.', 'unchecked', 'Saved by the assistant; not checked against the page yet.'),
      claim('C3', 'Northwind won a national analytics award last year.', 'not_found', 'The excerpt was not found on the page.'),
      claim('C4', 'Northwind publishes an annual transparency report.', 'skipped', SKIP_DETAIL),
      claim('C5', 'Northwind mentors students through a code club.', 'unreachable', 'Timed out after 8000 ms.'),
    ],
    requirements: [], hiringPriorities: [],
  });
  const answer = 'Synthetic answer: your council dashboards are the kind of open data work I want to learn, and I read about them on your site before applying here.';
  store.saveHostDraft(profile.id, appId, {
    baseDraftId: null, host: 'claude',
    coverLetter: 'Dear Northwind team, synthetic cover letter text that mentions your award and your dashboards for councils in plain words.', coverLetterEvidenceIds: [], coverLetterResearchIds: ['C1', 'C3'],
    answers: [{ questionId: 'q1', text: answer, evidenceIds: [], researchIds: ['C1', 'C2', 'C3', 'C4', 'C5'] }, { questionId: 'q2', text: answer, evidenceIds: [], researchIds: ['C1'] }],
  });
  return { store, profileId: profile.id, appId };
}
const render = (profile, appId) => V.main({ status: {}, profiles: [], profile, route: { view: 'applications', id: appId }, open: new Map(), rows: {}, today: L.localDate(), nowMs: Date.now() });

test('the three research check codes have plain-English labels', () => {
  assert.equal(L.checkLabel('research_not_found'), "A research claim this answer uses wasn't found on its source page — rewrite or cite a verified claim");
  assert.match(L.checkLabel('research_withdrawn'), /no longer saved for this application/);
  assert.match(L.checkLabel('research_unverified'), /not yet confirmed on its source page/);
  for (const code of ['research_not_found', 'research_withdrawn', 'research_unverified']) assert.doesNotMatch(L.checkLabel(code), /_/, code);
});

test('the app blocks review on the same codes as the store contract', () => {
  assert.deepEqual([...L.REVIEW_BLOCKING_CODES], ['placeholder_left', 'evidence_withdrawn', 'role_changed', 'research_not_found', 'research_withdrawn']);
  // Until the store's half lands its list is shorter; it must never block on a code the app lets through.
  for (const code of Store.REVIEW_BLOCKING_CODES) assert.ok(L.REVIEW_BLOCKING_CODES.includes(code), code);
  assert.ok(!L.REVIEW_BLOCKING_CODES.includes('research_unverified'), 'unverified research is an improve check');
  const app = { questions: [{ id: 'q1' }], draft: { checks: [
    { code: 'research_not_found', severity: 'must_fix', target: 'q1', detail: 'Cites C3.' },
    { code: 'research_withdrawn', severity: 'must_fix', target: 'coverLetter', detail: 'Cited C9.' },
    { code: 'research_unverified', severity: 'improve', target: 'q1', detail: 'Cites C2.' },
  ] } };
  assert.deepEqual(L.reviewBlockers(app).map(c => c.code), ['research_not_found', 'research_withdrawn']);
  assert.equal(L.blockerList(app, L.reviewBlockers(app)), "Question 1 (a research claim this answer uses wasn't found on its source page — rewrite or cite a verified claim); Cover letter (cites research that is no longer saved for this application — check the text and cite it again)");
});

test('citationStatus says how each cited claim stands, in words', () => {
  const s = status => L.citationStatus({ verification: { status, detail: status === 'skipped' ? SKIP_DETAIL : 'x' } });
  assert.deepEqual(['verified', 'not_found', 'unchecked', 'unreachable', 'blocked', 'skipped'].map(key => s(key).short), ['Verified', 'Not found on the page', 'Not checked yet', "Couldn't be fetched", "Couldn't be fetched", 'Skipped: not an HTML or text page (application/pdf)']);
  assert.equal(s('skipped').reason, SKIP_DETAIL);
  assert.equal(L.citationStatus({ verification: { status: 'skipped', detail: 'Not checked: the verification time limit was reached.' } }).short, 'Skipped: the verification time limit was reached');
  assert.equal(L.citationStatus({ verification: { status: 'skipped', detail: '' } }).short, 'Skipped');
  assert.equal(L.citationStatus({ verification: { status: 'skipped', detail: 'A very long reason that goes on and on about why the page could not be read today' } }).short.length <= 'Skipped: '.length + 48, true);
  // The must-fix states are flagged; the rest are not.
  assert.deepEqual(['verified', 'not_found', 'unchecked', 'unreachable', 'skipped'].filter(key => s(key).mustFix), ['not_found']);
  assert.equal(L.citationStatus(undefined).mustFix, true, 'a claim no longer in the research');
  assert.equal(L.citationStatus({}).short, 'Not checked yet', 'no verification yet');
  assert.equal(L.citationStatus({ verification: { status: 'some_new_status' } }).short, 'Some new status', 'unknown statuses still read as words');
  assert.equal(L.citationStatus({ inference: true }).short, 'Inferred');
});

test('citation chips show each claim\'s verification in text, with not found standing out', t => {
  const { store, profileId, appId } = seeded(t);
  const html = render(store.getProfile(profileId), appId);
  const q1 = block(html, `q-q1-${appId}`.replace(/[^\w-]/g, '_'));
  const chips = Object.fromEntries(['C1', 'C2', 'C3', 'C4', 'C5'].map(id => [id, chipFor(q1, id)]));
  assert.equal(chips.C1.text, '✓ Verified');
  assert.equal(chips.C2.text, '… Not checked yet');
  assert.equal(chips.C3.text, '✗ Not found on the page');
  assert.equal(chips.C4.text, '– Skipped: not an HTML or text page (application/pdf)');
  assert.equal(chips.C5.text, "! Couldn't be fetched");
  for (const chip of Object.values(chips)) assert.match(chip.html, /^<span aria-hidden="true">/, 'the symbol is decoration; the words carry the meaning');
  assert.ok(chips.C1.classes.includes('verified'));
  assert.ok(chips.C2.classes.includes('neutral') && !chips.C2.classes.includes('must'), 'not checked yet is neutral');
  assert.ok(chips.C5.classes.includes('pending'));
  assert.ok(chips.C3.classes.includes('stale') && chips.C3.classes.includes('must'), 'not found is styled as a must-fix');
  assert.deepEqual(Object.entries(chips).filter(([, chip]) => chip.classes.includes('must')).map(([id]) => id), ['C3']);
  // Opening a chip gives the claim, the full reason and when it was checked.
  const text = visible(q1);
  assert.ok(text.includes('Northwind publishes an annual transparency report.'));
  assert.ok(text.includes(`Skipped — ${SKIP_DETAIL}`));
  assert.ok(text.includes(`Checked ${L.formatDateTime(checked)}.`));
  assert.ok(text.includes('Not found on the page — The excerpt was not found on the page.'));
  // The cover letter shows its own citations; an answer citing only verified research has no warning chip.
  const letter = block(html, `cover-${appId}`.replace(/[^\w-]/g, '_'));
  assert.equal(chipFor(letter, 'C1').text, '✓ Verified');
  assert.equal(chipFor(letter, 'C3').text, '✗ Not found on the page');
  assert.doesNotMatch(block(html, `q-q2-${appId}`.replace(/[^\w-]/g, '_')), /claim-chip (?!verified)/);
});

test('a cited claim that left the research is must-fix, and a letter without citations stays quiet', t => {
  const { store, profileId, appId } = seeded(t);
  const profile = structuredClone(store.getProfile(profileId));
  const app = profile.applications.find(a => a.id === appId);
  app.research.companyFacts = app.research.companyFacts.filter(c => c.id !== 'C3');
  app.draft.coverLetterResearchIds = [];
  const html = render(profile, appId);
  const gone = chipFor(block(html, `q-q1-${appId}`.replace(/[^\w-]/g, '_')), 'C3');
  assert.equal(gone.text, '✗ No longer in the research');
  assert.ok(gone.classes.includes('must'));
  const letter = block(html, `cover-${appId}`.replace(/[^\w-]/g, '_'));
  assert.doesNotMatch(letter, /class="citations"|Cites no confirmed/);
});

test('the review button names a research_not_found answer, matching the store\'s gate', t => {
  const { store, profileId, appId } = seeded(t);
  const profile = structuredClone(store.getProfile(profileId));
  const app = profile.applications.find(a => a.id === appId);
  // The store computes this check (W1); add it here when it has not, as the store will.
  if (!app.draft.checks.some(c => c.code === 'research_not_found' && c.target === 'q1')) app.draft.checks.push({ code: 'research_not_found', severity: 'must_fix', target: 'q1', detail: 'Cites C3 ("Northwind won a national analytics award last year."), whose excerpt wasn\'t found on its source page when it was checked.' });
  const html = render(profile, appId);
  const status = html.slice(html.indexOf('id="status"'));
  assert.match(status, /<button[^>]*data-action="review-application"[^>]*disabled/);
  assert.ok(visible(status).includes("Fix these first: Question 1 (a research claim this answer uses wasn't found on its source page — rewrite or cite a verified claim)"));
  // The check itself shows under the answer with the other must-fix checks.
  assert.ok(visible(block(html, `q-q1-${appId}`.replace(/[^\w-]/g, '_'))).includes("A research claim this answer uses wasn't found on its source page"));
});

test('M6: start-up says when older data was found but not copied; undefined means nothing', t => {
  const from = join(tmpdir(), 'synthetic-old-data');
  const line = `Found older data in ${from}. It was not copied because this data folder already has data. Both were left as they are.`;
  const base = { port: 4317, dataDir: join(tmpdir(), 'synthetic-data'), env: {} };
  assert.ok(startupLines({ ...base, legacySkipped: { from } }).includes(line));
  for (const value of [undefined, null, {}, { from: '' }, { from: 42 }, 'C:\\old']) assert.ok(!startupLines({ ...base, legacySkipped: value }).some(l => l.startsWith('Found older data')), String(value));
  assert.deepEqual(legacySkippedNotice({ from, extra: true }), { from });
  assert.equal(legacySkippedNotice(undefined), null);
  // The server passes the store's value through, with a stubbed openStore.
  const directory = tempDir(t, 'copilot-legacy-');
  const stubbed = createAppServer({ directory, openStore: options => ({ ...openStore(options), legacySkipped: { from } }) });
  t.after(() => stubbed.close());
  assert.deepEqual(stubbed.legacySkipped, { from });
  assert.ok(startupLines({ ...base, legacySkipped: stubbed.legacySkipped }).includes(line));
  const plain = createAppServer({ directory: tempDir(t, 'copilot-legacy-plain-'), openStore: options => { const opened = openStore(options); delete opened.legacySkipped; return opened; } });
  t.after(() => plain.close());
  assert.equal(plain.legacySkipped, null, 'a store without the field reads as null');
});
