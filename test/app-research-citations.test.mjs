// Final round, W6: research citation checks in the app (review M9 and the H1 remainder),
// and the M6 notice when older data was found but not copied. The checks and legacySkipped
// come from the real store and openStore. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../src/open-store.mjs';
import * as Store from '../src/store.mjs';
import { createAppServer, legacySkippedNotice, startServer, startupLines } from '../src/server.mjs';
import * as L from '../public/logic.js';
import * as V from '../public/views.js';

const TOKEN_META = /<meta name="copilot-token" content="([0-9a-f]{64})">/;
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
const block = (html, target, appId) => {
  const start = html.indexOf(`id="block-f-${target === 'coverLetter' ? 'cover' : `q-${target}`}-${appId}`.replace(/[^\w"=-]/g, '_'));
  assert.ok(start >= 0, `the ${target} block`);
  const end = html.indexOf('class="answer-block"', start + 1);
  return html.slice(start, end < 0 ? undefined : end);
};
const SKIP_DETAIL = 'Not an HTML or text page (application/pdf), so the excerpt was not checked.';
const NOT_FOUND = "A research claim this answer uses wasn't found on its source page — rewrite or cite a verified claim";
const checked = '2026-12-05T17:44:00.000Z';
const verification = (status, detail = '') => ({ status, checkedAt: checked, url: 'https://northwind.example/about', detail });
const claim = (id, text, status, detail) => ({ id, text, sourceUrls: ['https://northwind.example/about'], excerpt: text.split(' ').slice(0, 4).join(' '), verification: verification(status, detail) });

// The running app, with a synthetic draft whose first answer cites a verified, an unchecked,
// a not-found, a skipped and an unreachable claim, and whose cover letter cites the
// verified and the not-found one. Saved through the real store, which adds its checks.
async function seeded(t) {
  const app = await startServer({ directory: tempDir(t, 'copilot-citations-'), port: 0 });
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const token = TOKEN_META.exec(await (await fetch(base + '/')).text())[1];
  const request = async (path, body) => {
    const response = await fetch(base + path, { method: 'POST', headers: { 'X-Copilot-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const { store } = app;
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
  return { store, profileId: profile.id, appId, request, route: `/api/profiles/${profile.id}/applications/${appId}` };
}
const render = (profile, appId) => V.main({ status: {}, profiles: [], profile, route: { view: 'applications', id: appId }, open: new Map(), rows: {}, today: L.localDate(), nowMs: Date.now() });
const statusSection = html => html.slice(html.indexOf('id="status"'));
const reviewDisabled = html => /<button[^>]*data-action="review-application"[^>]*disabled/.test(statusSection(html));

test('the three research check codes have plain-English labels', () => {
  assert.equal(L.checkLabel('research_not_found'), NOT_FOUND);
  assert.match(L.checkLabel('research_withdrawn'), /no longer saved for this application/);
  assert.match(L.checkLabel('research_unverified'), /not yet confirmed on its source page/);
  for (const code of [Store.RESEARCH_NOT_FOUND, Store.RESEARCH_WITHDRAWN, Store.RESEARCH_UNVERIFIED]) assert.doesNotMatch(L.checkLabel(code), /_/, code);
});

test('the app blocks review on exactly the store\'s codes', () => {
  assert.deepEqual([...L.REVIEW_BLOCKING_CODES], [...Store.REVIEW_BLOCKING_CODES]);
  assert.ok(L.REVIEW_BLOCKING_CODES.includes('research_not_found') && L.REVIEW_BLOCKING_CODES.includes('research_withdrawn'));
  assert.ok(!L.REVIEW_BLOCKING_CODES.includes('research_unverified'), 'unverified research is an improve check');
  const app = { questions: [{ id: 'q1' }], draft: { checks: [{ code: 'research_withdrawn', severity: 'must_fix', target: 'coverLetter', detail: 'Cited C9.' }] } };
  assert.equal(L.blockerList(app, L.reviewBlockers(app)), 'Cover letter (cites research that is no longer saved for this application — check the text and cite it again)');
});

test('citationStatus says how each cited claim stands, in words', () => {
  const s = status => L.citationStatus({ verification: { status, detail: status === 'skipped' ? SKIP_DETAIL : 'x' } });
  assert.deepEqual(['verified', 'not_found', 'unchecked', 'unreachable', 'blocked', 'skipped'].map(key => s(key).short), ['Verified', 'Not found on the page', 'Not checked yet', "Couldn't be fetched", "Couldn't be fetched", 'Skipped: not an HTML or text page (application/pdf)']);
  assert.equal(s('skipped').reason, SKIP_DETAIL);
  assert.equal(L.citationStatus({ verification: { status: 'skipped', detail: 'Not checked: the verification time limit was reached.' } }).short, 'Skipped: the verification time limit was reached');
  assert.equal(L.citationStatus({ verification: { status: 'skipped', detail: '' } }).short, 'Skipped');
  assert.ok(L.citationStatus({ verification: { status: 'skipped', detail: 'A very long reason that goes on and on about why the page could not be read today' } }).short.length <= 'Skipped: '.length + 48);
  // The must-fix states are flagged; the rest are not.
  assert.deepEqual(['verified', 'not_found', 'unchecked', 'unreachable', 'skipped'].filter(key => s(key).mustFix), ['not_found']);
  assert.equal(L.citationStatus(undefined).mustFix, true, 'a claim no longer in the research');
  assert.equal(L.citationStatus({}).short, 'Not checked yet', 'no verification yet');
  assert.equal(L.citationStatus({ verification: { status: 'some_new_status' } }).short, 'Some new status', 'unknown statuses still read as words');
  assert.equal(L.citationStatus({ inference: true }).short, 'Inferred');
});

test('the store\'s research checks show above the chips, and each chip says how its claim stands', async t => {
  const { store, profileId, appId } = await seeded(t);
  const profile = store.getProfile(profileId);
  const checks = profile.applications[0].draft.checks;
  const codes = target => checks.filter(c => c.target === target && c.code.startsWith('research_')).map(c => c.code).sort();
  assert.deepEqual(codes('q1'), ['research_not_found', 'research_unverified']);
  assert.deepEqual(codes('coverLetter'), ['research_not_found']);
  assert.deepEqual(codes('q2'), [], 'only verified research cited');
  const html = render(profile, appId);
  const q1 = block(html, 'q1', appId);
  const text = visible(q1);
  // The must-fix check, with the store's detail naming C3, sits above the chips.
  assert.ok(text.indexOf(NOT_FOUND) >= 0 && text.indexOf(NOT_FOUND) < text.indexOf('Research C1'), 'the check comes before the chips');
  assert.match(text, /Must fix .*wasn't found on its source page — rewrite or cite a verified claim.*C3/);
  assert.match(q1, /<ul class="check-list"><li class="check-item must">/, 'must-fix checks are listed first, as the store appends its own');
  assert.ok(text.indexOf('Cites research not yet confirmed on its source page') < text.indexOf('Research C1'));
  const chips = Object.fromEntries(['C1', 'C2', 'C3', 'C4', 'C5'].map(id => [id, chipFor(q1, id)]));
  assert.equal(chips.C1.text, '✓ Verified');
  assert.equal(chips.C2.text, '… Not checked yet');
  assert.equal(chips.C3.text, '✗ Not found on the page');
  assert.equal(chips.C4.text, '– Skipped: not an HTML or text page (application/pdf)');
  assert.equal(chips.C5.text, "! Couldn't be fetched");
  for (const chip of Object.values(chips)) assert.match(chip.html, /^<span aria-hidden="true">/, 'the symbol is decoration; the words carry the meaning');
  assert.ok(chips.C1.classes.includes('verified'));
  assert.ok(chips.C2.classes.includes('neutral'), 'not checked yet is neutral');
  assert.ok(chips.C5.classes.includes('pending'));
  assert.ok(chips.C3.classes.includes('stale'), 'not found uses the must-fix red');
  assert.deepEqual(Object.entries(chips).filter(([, chip]) => chip.classes.includes('must')).map(([id]) => id), ['C3']);
  // Opening a chip gives the claim, the full reason and when it was checked.
  assert.ok(text.includes('Northwind publishes an annual transparency report.'));
  assert.ok(text.includes(`Skipped — ${SKIP_DETAIL}`));
  assert.ok(text.includes(`Checked ${L.formatDateTime(checked)}.`));
  assert.ok(text.includes('Not found on the page — The excerpt was not found on the page.'));
  // The cover letter shows its own check and citations; an answer citing only verified research has no warning.
  const letter = block(html, 'coverLetter', appId);
  assert.ok(visible(letter).indexOf(NOT_FOUND) < visible(letter).indexOf('Research C1'));
  assert.equal(chipFor(letter, 'C3').text, '✗ Not found on the page');
  assert.doesNotMatch(block(html, 'q2', appId), /claim-chip (?!verified)|research_|Must fix/);
});

test('a cited claim that left the research is must-fix, and a letter without citations stays quiet', async t => {
  const { store, profileId, appId } = await seeded(t);
  const profile = structuredClone(store.getProfile(profileId));
  const app = profile.applications.find(a => a.id === appId);
  app.research.companyFacts = app.research.companyFacts.filter(c => c.id !== 'C3');
  app.draft.coverLetterResearchIds = [];
  const html = render(profile, appId);
  const gone = chipFor(block(html, 'q1', appId), 'C3');
  assert.equal(gone.text, '✗ No longer in the research');
  assert.ok(gone.classes.includes('must'));
  assert.doesNotMatch(block(html, 'coverLetter', appId), /class="citations"|Cites no confirmed/);
});

test('review is refused, in the page and by the server, until the not-found claim is fixed', async t => {
  const { store, profileId, appId, request, route } = await seeded(t);
  let profile = store.getProfile(profileId);
  let app = profile.applications[0];
  const draftId = app.draft.id;
  const expected = "Question 1 (a research claim this answer uses wasn't found on its source page — rewrite or cite a verified claim); Cover letter (a research claim this answer uses wasn't found on its source page — rewrite or cite a verified claim)";
  // The page: the button is disabled and says which answers to fix.
  let html = render(profile, appId);
  assert.ok(reviewDisabled(html));
  assert.ok(visible(statusSection(html)).includes(`Fix these first: ${expected}.`));
  // The server: a 422 whose blockingChecks name the same answers, which the app turns into the same list.
  const refused = await request(`${route}/record`, { status: 'reviewed', eventId: 'synthetic-review-1', expectedDraftId: draftId });
  assert.equal(refused.status, 422);
  const blocking = refused.body.details.blockingChecks;
  assert.deepEqual(blocking.map(c => `${c.target}|${c.code}`).sort(), ['coverLetter|research_not_found', 'q1|research_not_found']);
  assert.equal(L.blockerList(app, blocking), expected);
  // verify_research finds C3 after all: the store replaces the checks on the same draft, and review goes through.
  store.updateResearchVerification(profileId, appId, { researchId: app.research.id, results: [{ id: 'C3', verification: verification('verified') }] });
  profile = store.getProfile(profileId); app = profile.applications[0];
  assert.equal(app.draft.id, draftId, 'the draft stays current');
  assert.ok(!app.draft.checks.some(c => c.code === 'research_not_found'));
  html = render(profile, appId);
  assert.equal(chipFor(block(html, 'q1', appId), 'C3').text, '✓ Verified');
  assert.ok(!reviewDisabled(html));
  const reviewed = await request(`${route}/record`, { status: 'reviewed', eventId: 'synthetic-review-2', expectedDraftId: draftId });
  assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body));
});

test('M6: start-up says when the real openStore found older data it did not copy', t => {
  const root = tempDir(t, 'copilot-legacy-');
  const options = { env: { XDG_DATA_HOME: join(root, 'xdg'), APPDATA: join(root, 'xdg') }, platform: process.platform, homedir: root };
  // An older folder with a profile, and a data folder the student already used.
  const older = join(root, 'older-data');
  const old = openStore({ directory: older }); old.store.createProfile({ name: 'Synthetic older profile', sectors: ['tech'] }); old.store.close();
  const used = openStore({ ...options, legacyDir: join(root, 'no-such-folder') }); used.store.createProfile({ name: 'Synthetic current profile', sectors: ['tech'] }); used.store.close();
  const app = createAppServer({ openStore: opened => openStore({ ...opened, ...options, legacyDir: older }) });
  t.after(() => app.close());
  assert.deepEqual(app.legacySkipped, { from: older });
  const lines = startupLines({ port: 4317, dataDir: app.dataDir, migrated: app.migrated, legacySkipped: app.legacySkipped, env: {} });
  assert.ok(lines.includes(`Found older data in ${older}. It was not copied because this data folder already has data. Both were left as they are.`), lines.join('\n'));
  // No older data, or a value without a folder, prints nothing.
  const plain = createAppServer({ directory: tempDir(t, 'copilot-legacy-plain-') });
  t.after(() => plain.close());
  assert.equal(plain.legacySkipped, null);
  for (const value of [undefined, null, {}, { from: '' }, { from: 42 }, 'C:\\old']) {
    assert.equal(legacySkippedNotice(value), null, String(value));
    assert.ok(!startupLines({ port: 4317, dataDir: app.dataDir, legacySkipped: value, env: {} }).some(l => l.startsWith('Found older data')), String(value));
  }
});
