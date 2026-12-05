import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrainStore, SECTORS, findMemory, isDraftCurrent, researchIsCurrent } from '../src/store.mjs';

const fixture = (t, options = {}) => {
  const directory = mkdtempSync(join(tmpdir(), 'copilot-v2-'));
  const store = new BrainStore({ directory, ...options });
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  return { directory, store };
};
const rejected = (fn, status, pattern) => assert.throws(fn, error => error.status === status && (!pattern || pattern.test(error.message)));
const student = (store, sectors = ['tech']) => store.createProfile({ name: 'Synthetic Student', sectors });
const fact = (content, extra = {}) => ({ category: 'project', label: 'Synthetic project', content, ...extra });
const confirmed = (store, id, content) => { const { created } = store.proposeMemories(id, [fact(content)]); return { code: created[0].code, profile: store.reviewMemory(id, created[0].code, { action: 'confirm' }) }; };
const QUESTIONS = [{ id: 'why', text: 'Why do you want to join us?', maxWords: 100 }, { id: 'team', text: 'Describe a time you worked in a team.', maxWords: 150 }];
const job = (store, id, extra = {}) => store.createApplication(id, { company: 'Synthetic Consulting', role: 'Analyst Intern', sector: 'consulting', jobDescription: 'Synthetic role: analyse problems with a team.', questions: QUESTIONS, ...extra }).applications.at(-1);
const research = (extra = {}) => ({
  summary: 'Synthetic consultancy that values teamwork.',
  companyFacts: [{ text: 'Synthetic Consulting advises public bodies.', sourceUrls: ['https://example.com/about'], supportExcerpt: 'We advise public bodies.' }],
  requirements: [{ text: 'Strong teamwork.', sourceUrls: ['https://example.com/jobs/analyst'], excerpt: 'You will work in small teams.' }],
  hiringPriorities: [{ text: 'Collaboration in client teams.', supportingClaimIds: ['fact-1', 'req-1'] }],
  host: 'claude', ...extra
});
const app = (store, profileId, appId) => store.getProfile(profileId).applications.find(a => a.id === appId);
const at = (offsetMs, fn) => { const real = Date.now; const base = real(); Date.now = () => base + offsetMs; try { return fn(); } finally { Date.now = real; } };
const DAY = 86400000;

// ---------------------------------------------------------------------------
// v1 -> v2 upgrade
// ---------------------------------------------------------------------------

const T = '2026-10-01T09:00:00.000Z';
const v1Fixture = () => ({
  version: 1,
  profiles: [
    { id: 'demo-profile', name: 'Demo candidate — synthetic', sectors: ['tech', 'finance'], isDemo: true, cloudConsent: false, writingPreferences: '', revision: 4, brainRevision: 1, createdAt: T, updatedAt: T,
      memories: [{ id: 'demo-memory', category: 'project', label: 'Synthetic demo', content: 'A synthetic demo fact.', status: 'verified', source: { kind: 'demo', label: 'Synthetic fixture; not real experience' }, supersedes: null, createdAt: T, confirmedAt: T }],
      interview: { answers: [], skippedQuestionIds: [], completed: false }, applications: [] },
    { id: 'real-profile', name: 'Synthetic Student', sectors: ['finance'], isDemo: false, cloudConsent: true, writingPreferences: 'Plain and direct.', revision: 9, brainRevision: 3, createdAt: T, updatedAt: T,
      memories: [
        { id: 'mem-old', category: 'Experience', label: 'Describe a project', content: 'Built a synthetic budgeting tool.', status: 'superseded', source: { kind: 'interview', id: 'answer-1', label: 'Describe a project' }, supersedes: null, createdAt: T, confirmedAt: T },
        { id: 'mem-new', category: 'Experience', label: 'Describe a project', content: 'Built and tested a synthetic budgeting tool.', status: 'verified', source: { kind: 'interview', id: 'answer-2', label: 'Describe a project' }, supersedes: 'mem-old', createdAt: T, confirmedAt: T },
        { id: 'mem-pending', category: 'application-answer', label: 'Synthetic Bank: Why us?', content: 'Synthetic reviewed answer.', status: 'pending', source: { kind: 'application', id: 'app-offline', label: 'Reviewed draft draft-offline' }, supersedes: null, createdAt: T, confirmedAt: null },
        { id: 'mem-rejected', category: 'skill', label: 'Skill', content: 'A rejected synthetic claim.', status: 'rejected', source: { kind: 'user' }, supersedes: null, createdAt: T, confirmedAt: null },
        { id: 'mem-user', category: 'skill', label: 'Skill', content: 'Synthetic spreadsheet modelling.', status: 'verified', source: { kind: 'user', label: 'Entered explicitly by this profile' }, supersedes: null, createdAt: T, confirmedAt: T }
      ],
      interview: { answers: [
        { id: 'answer-1', questionId: 'common-project', question: 'Describe a project', section: 'Experience', answer: 'Built a synthetic budgeting tool.', createdAt: T, updatedAt: T },
        { id: 'answer-2', questionId: 'common-project', question: 'Describe a project', section: 'Experience', answer: 'Built and tested a synthetic budgeting tool.', createdAt: T, updatedAt: T }
      ], skippedQuestionIds: ['common-gap'], completed: false },
      applications: [
        { id: 'app-offline', company: 'Synthetic Bank', role: 'Analyst Intern', sector: 'finance', location: 'London', url: 'https://example.com/jobs/1', companyUrl: 'https://example.com', jobDescription: 'Synthetic JD.', questions: [{ id: 'why', text: 'Why us?', maxWords: 150, maxChars: null }], status: 'reviewed', inputRevision: 2, createdAt: T, updatedAt: T,
          research: { mode: 'offline', status: 'not_researched', summary: 'No research.', companyFacts: [], requirements: [], hiringPriorities: [], sources: [], unknowns: [], warnings: ['Offline mode is not company-researched.'], retrievedAt: null, id: 'research-offline', inputRevision: 2 },
          draft: { mode: 'offline', coverLetter: 'Synthetic letter.', answers: [{ questionId: 'why', text: 'Synthetic reviewed answer.', evidenceIds: ['mem-user'], researchIds: [] }], evidenceIds: ['mem-user'], researchIds: [], missingFacts: [], warnings: ['Offline template only.'], id: 'draft-offline', brainRevision: 3, inputRevision: 2, researchId: 'research-offline', createdAt: T, stale: false, humanEdited: true },
          history: [{ eventId: 'review-1', status: 'reviewed', timestamp: T, draftId: 'draft-offline', version: 'draft-offline', coverLetter: 'Synthetic letter.', answers: [{ questionId: 'why', text: 'Synthetic reviewed answer.', evidenceIds: ['mem-user'], researchIds: [] }], evidenceIds: ['mem-user'] }] },
        { id: 'app-cloud', company: 'Synthetic Fund', role: 'Research Intern', sector: 'finance', location: '', url: '', companyUrl: 'https://example.org', jobDescription: 'Synthetic research JD.', questions: [{ id: 'q1', text: 'Why research?', maxWords: null, maxChars: 900 }], status: 'draft', inputRevision: 0, createdAt: T, updatedAt: T,
          research: { mode: 'cloud', status: 'researched', summary: 'Synthetic.', companyFacts: [{ id: 'company-1', text: 'Synthetic fund fact.', sourceUrls: ['https://example.org/about'], supportExcerpt: 'Synthetic excerpt.' }], requirements: [], hiringPriorities: [], sources: [{ url: 'https://example.org/about', title: 'About' }], unknowns: [], warnings: [], retrievedAt: T, id: 'research-cloud', inputRevision: 0 },
          draft: { mode: 'cloud', coverLetter: '', answers: [{ questionId: 'q1', text: 'Synthetic cloud answer.', evidenceIds: ['mem-user'], researchIds: ['company-1'] }], evidenceIds: [], researchIds: ['company-1'], missingFacts: [], warnings: [], id: 'draft-cloud', brainRevision: 2, inputRevision: 0, researchId: 'research-cloud', createdAt: T, stale: true, humanEdited: false,
            quality: { version: 1, status: 'stale', checkedAt: T, rewriteCount: 0, summary: 'Editorial assessment is stale.', questionPlans: [{ questionId: 'q1', kind: 'motivation', approach: 'Synthetic approach.', evidenceIds: ['mem-user'], researchIds: ['company-1'], missingFacts: [] }], issues: [] } },
          history: [] }
      ] }
  ]
});
const sameOldFields = (actual, old, label) => {
  for (const key of Object.keys(old)) assert.equal(JSON.stringify(actual[key]), JSON.stringify(old[key]), `${label}.${key} preserved byte for byte`);
};

test('a v1 file is read as v2, upgraded on first write, and keeps every old field byte for byte', t => {
  const { directory, store } = fixture(t); store.close();
  const file = join(directory, 'state.json'); const old = v1Fixture(); const bytes = JSON.stringify(old, null, 2);
  writeFileSync(file, bytes);
  const reader = new BrainStore({ directory }); t.after(() => reader.close());
  const real = reader.getProfile('real-profile');
  assert.equal(readFileSync(file, 'utf8'), bytes, 'reading never rewrites the file');
  assert.equal(reader.getActiveProfileId(), 'real-profile', 'the first non-demo profile becomes active');
  assert.deepEqual(real.settings, { chatConfirmation: false, spelling: 'auto' }); assert.deepEqual(real.writingSamples, []);
  assert.deepEqual(real.memories.map(m => [m.code, m.confirmedVia]), [['F1', null], ['F2', 'app'], ['F3', null], ['F4', null], ['F5', 'app']]);
  assert.equal(real.lastMemoryCode, 5);
  for (const a of real.applications) { assert.equal(a.deadline, ''); assert.equal(a.outcome, 'none'); assert.equal(a.notes, ''); assert.equal(a.roleRevision, 0); assert.deepEqual(a.previousDrafts, []); }
  assert.equal(reader.getProfile('demo-profile').memories[0].code, 'F1', 'codes are per profile');

  const writer = new BrainStore({ directory }); t.after(() => writer.close());
  writer.setActiveProfile('demo-profile'); // A root-only write: no profile field changes.
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(saved.version, 2); assert.equal(saved.activeProfileId, 'demo-profile');
  old.profiles.forEach((profile, p) => {
    const { memories, applications, ...fields } = profile; const next = saved.profiles[p];
    sameOldFields(next, fields, `profile ${profile.id}`);
    memories.forEach((m, i) => sameOldFields(next.memories[i], m, `memory ${m.id}`));
    applications.forEach((a, i) => {
      const { draft, ...rest } = a;
      sameOldFields(next.applications[i], rest, `application ${a.id}`);
      // Drafts keep every old field and gain roleRevision 0 (the upgraded application's role revision).
      if (draft) { sameOldFields(next.applications[i].draft, draft, `draft of ${a.id}`); assert.equal(next.applications[i].draft.roleRevision, 0); }
      else assert.equal(next.applications[i].draft, draft);
    });
    assert.deepEqual(next.settings, { chatConfirmation: false, spelling: 'auto' });
  });
  assert.equal(reader.getActiveProfileId(), 'demo-profile', 'other instances see the write');
  assert.equal(writer.addMemory('real-profile', fact('A new synthetic fact.')).memories.at(-1).code, 'F6');
});

test('an upgraded v1 file without non-demo profiles has no active profile; corrupt v2 data is rejected, not repaired', t => {
  const { directory, store } = fixture(t); store.close();
  const file = join(directory, 'state.json');
  const old = v1Fixture(); old.profiles = [old.profiles[0]]; writeFileSync(file, JSON.stringify(old));
  const reader = new BrainStore({ directory }); assert.equal(reader.getActiveProfileId(), null); reader.close();
  const corruptions = [
    state => { state.profiles[0].memories[0].code = 'F0'; },
    state => { state.profiles[0].memories.push({ ...state.profiles[0].memories[0], id: 'other' }); }, // duplicate code
    state => { state.profiles[0].memories[0].confirmedVia = null; }, // verified needs a channel
    state => { state.profiles[0].settings.spelling = 'en-AU'; },
    state => { state.profiles[0].sectors = ['astrology']; },
    state => { state.activeProfileId = 'missing-profile'; },
    state => { state.profiles[0].lastMemoryCode = 0; }
  ];
  for (const corrupt of corruptions) {
    const state = { version: 2, activeProfileId: null, profiles: [{ ...old.profiles[0], writingSamples: [], settings: { chatConfirmation: false, spelling: 'auto' }, lastMemoryCode: 1, memories: [{ ...old.profiles[0].memories[0], code: 'F1', confirmedVia: 'app' }] }] };
    const valid = JSON.stringify(state); writeFileSync(file, valid); new BrainStore({ directory }).close();
    corrupt(state); const bytes = JSON.stringify(state); writeFileSync(file, bytes);
    rejected(() => new BrainStore({ directory }), 500); assert.equal(readFileSync(file, 'utf8'), bytes, 'never repaired');
  }
});

// ---------------------------------------------------------------------------
// Sectors, codes and facts
// ---------------------------------------------------------------------------

test('SECTORS is the contract list and both profiles and applications validate against it', t => {
  const { store } = fixture(t);
  assert.deepEqual(SECTORS, ['tech', 'finance', 'consulting', 'engineering', 'law', 'marketing', 'public-sector', 'healthcare', 'research', 'creative', 'other']);
  assert.ok(Object.isFrozen(SECTORS));
  const p = store.createProfile({ name: 'Synthetic', sectors: ['law', 'public-sector', 'law'] }); assert.deepEqual(p.sectors, ['law', 'public-sector']);
  for (const sectors of [['astrology'], [], 'tech', ['Tech']]) rejected(() => store.createProfile({ name: 'Synthetic', sectors }), 400);
  assert.deepEqual(store.updateProfile(p.id, { sectors: ['creative'] }).sectors, ['creative']);
  for (const sector of SECTORS) assert.equal(job(store, p.id, { sector }).sector, sector);
  rejected(() => job(store, p.id, { sector: 'tech ' }), 400);
  const a = job(store, p.id); assert.equal(store.updateApplication(p.id, a.id, { sector: 'other' }).applications.find(x => x.id === a.id).sector, 'other');
  rejected(() => store.updateApplication(p.id, a.id, { sector: 'astrology' }), 400);
});

test('memory codes are sequential per profile, never reused, and accepted wherever a memory id is', t => {
  const { store } = fixture(t); const p = student(store); const other = student(store);
  const { created } = store.proposeMemories(p.id, [fact('First synthetic fact.'), fact('Second synthetic fact.'), fact('Third synthetic fact.')]);
  assert.deepEqual(created.map(c => c.code), ['F1', 'F2', 'F3']);
  assert.equal(store.addMemory(other.id, fact('Other profile fact.')).memories[0].code, 'F1');
  let profile = store.addMemory(p.id, fact('Fourth synthetic fact.')); assert.equal(profile.memories.at(-1).code, 'F4');
  profile = store.deleteMemory(p.id, 'F4');
  assert.equal(store.addMemory(p.id, fact('Fifth synthetic fact.')).memories.at(-1).code, 'F5', 'a deleted code is never reused');
  profile = store.reviewMemory(p.id, 'f1', { action: 'confirm' });
  assert.equal(findMemory(profile, 'F1').status, 'verified'); assert.equal(findMemory(profile, 'F1').confirmedVia, 'app');
  assert.equal(findMemory(profile, created[1].id).code, 'F2'); assert.equal(findMemory(profile, ' f2 ').code, 'F2');
  assert.equal(findMemory(profile, 'F99'), null); assert.equal(findMemory(profile, ''), null); assert.equal(findMemory(profile, 42), null);
  const copy = store.findMemory(profile, 'F1'); copy.content = 'tampered'; assert.notEqual(findMemory(profile, 'F1').content, 'tampered');
  assert.equal(store.findMemory(profile, 'F99'), null);
  profile = store.addMemory(p.id, fact('Corrected first fact.', { supersedes: 'F1' }));
  assert.equal(profile.memories.at(-1).supersedes, created[0].id, 'codes are normalised to UUIDs');
  rejected(() => store.addMemory(p.id, fact('Correction of a pending fact.', { supersedes: 'F2' })), 409);
  rejected(() => store.reviewMemory(other.id, 'F2', { action: 'confirm' }), 404, /not found/); // Codes are scoped to their profile.
  assert.equal(findMemory(store.reviewMemory(other.id, 'F1', { action: 'reject' }), 'F1').content, 'Other profile fact.');
  assert.equal(findMemory(store.getProfile(p.id), 'F1').status, 'verified');
  profile = store.saveInterviewAnswer(p.id, { questionId: 'common-project', question: 'Describe a project', section: 'Experience', answer: 'A synthetic interview answer.' });
  assert.equal(profile.memories.at(-1).code, 'F7'); assert.equal(profile.memories.at(-1).confirmedVia, null);
});

test('proposeMemories skips normalised duplicates of non-rejected facts and validates the whole batch first', t => {
  const { store } = fixture(t); const p = student(store);
  confirmed(store, p.id, 'Built a Synthetic   Tool.');
  const rejectedFact = store.proposeMemories(p.id, [fact('A rejected synthetic claim.')]).created[0];
  store.reviewMemory(p.id, rejectedFact.code, { action: 'reject' });
  const before = store.getProfile(p.id);
  const result = store.proposeMemories(p.id, [
    fact('  built a synthetic\ttool. '), fact('A new synthetic fact.'), fact('a NEW synthetic   fact.'),
    fact('A rejected synthetic claim.'), fact('A correction of a pending fact.', { supersedes: rejectedFact.code }),
    fact('Corrected tool fact.', { supersedes: 'F1', source: { kind: 'cv', label: 'Synthetic CV' } })
  ]);
  assert.deepEqual(result.created.map(c => c.code), ['F3', 'F4', 'F5']);
  assert.deepEqual(result.skipped, [{ index: 0, reason: 'duplicate', existingCode: 'F1' }, { index: 2, reason: 'duplicate', existingCode: 'F3' }, { index: 4, reason: 'supersedes_not_confirmed', existingCode: 'F2' }]);
  assert.equal(result.profile.brainRevision, before.brainRevision, 'pending facts never change the brain');
  assert.ok(result.created.every(c => findMemory(result.profile, c.id).status === 'pending'));
  assert.deepEqual(findMemory(result.profile, 'F5').source, { kind: 'cv', label: 'Synthetic CV' });
  assert.equal(findMemory(result.profile, 'F5').supersedes, findMemory(result.profile, 'F1').id);
  const all = store.proposeMemories(p.id, [fact('A new synthetic fact.')]);
  assert.deepEqual(all.created, []); assert.equal(all.profile.revision, result.profile.revision, 'all skipped writes nothing');
  rejected(() => store.proposeMemories(p.id, [fact('Valid synthetic fact.'), { category: 'x', label: 'x' }]), 400, /Fact 2/);
  rejected(() => store.proposeMemories(p.id, Array.from({ length: 101 }, (_, i) => fact(`Fact ${i}`))), 400);
  rejected(() => store.proposeMemories(p.id, 'not a list'), 400);
  assert.equal(store.getProfile(p.id).memories.length, 5, 'an invalid batch adds nothing');
  assert.deepEqual(store.proposeMemories(p.id, Array.from({ length: 100 }, (_, i) => fact(`Bulk synthetic fact ${i}.`))).created.length, 100);
});

test('reviewMemories confirms and rejects atomically; chat confirmation needs the setting', t => {
  const { store } = fixture(t); const p = student(store);
  const { created } = store.proposeMemories(p.id, [fact('One.'), fact('Two.'), fact('Three.'), fact('Four.')]);
  rejected(() => store.reviewMemories(p.id, [{ memoryId: 'F1', action: 'confirm' }], { via: 'chat' }), 403, /workspace/);
  assert.equal(findMemory(store.getProfile(p.id), 'F1').status, 'pending');
  const settings = store.updateSettings(p.id, { chatConfirmation: true });
  assert.equal(settings.brainRevision, 0); assert.equal(settings.settings.chatConfirmation, true);
  let profile = store.reviewMemories(p.id, [{ memoryId: 'F1', action: 'confirm' }, { memoryId: created[1].id, action: 'reject' }, { memoryId: 'f3', action: 'confirm', content: 'Three, edited by the student.' }], { via: 'chat' });
  assert.deepEqual(profile.memories.map(m => [m.code, m.status, m.confirmedVia]), [['F1', 'verified', 'chat'], ['F2', 'rejected', null], ['F3', 'verified', 'chat'], ['F4', 'pending', null]]);
  assert.equal(findMemory(profile, 'F3').content, 'Three, edited by the student.'); assert.equal(profile.brainRevision, 1, 'one brain bump per batch');
  rejected(() => store.reviewMemories(p.id, [{ memoryId: 'F4', action: 'confirm' }, { memoryId: 'F1', action: 'confirm' }]), 409, /F1 is verified/);
  rejected(() => store.reviewMemories(p.id, [{ memoryId: 'F4', action: 'confirm' }, { memoryId: 'F99', action: 'confirm' }]), 404);
  rejected(() => store.reviewMemories(p.id, [{ memoryId: 'F4', action: 'confirm' }, { memoryId: created[3].id, action: 'reject' }]), 400);
  rejected(() => store.reviewMemories(p.id, [{ memoryId: 'F4', action: 'maybe' }]), 400);
  rejected(() => store.reviewMemories(p.id, []), 400);
  rejected(() => store.reviewMemories(p.id, [{ memoryId: 'F4', action: 'confirm' }], { via: 'email' }), 400);
  assert.equal(findMemory(store.getProfile(p.id), 'F4').status, 'pending', 'a failed batch changes nothing');
  profile = store.proposeMemories(p.id, [fact('One, corrected.', { supersedes: 'F1' })]).profile;
  profile = store.reviewMemories(p.id, [{ memoryId: 'F5', action: 'confirm' }, { memoryId: 'F4', action: 'confirm' }]);
  assert.equal(findMemory(profile, 'F1').status, 'superseded'); assert.equal(findMemory(profile, 'F5').confirmedVia, 'app'); assert.equal(findMemory(profile, 'F4').confirmedVia, 'app');
  store.updateSettings(p.id, { chatConfirmation: false });
  store.proposeMemories(p.id, [fact('Six.')]);
  rejected(() => store.reviewMemories(p.id, [{ memoryId: 'F6', action: 'reject' }], { via: 'chat' }), 403);
});

test('writing samples bump brainRevision and stale drafts; settings do not', t => {
  const { store } = fixture(t); const p = student(store); const { code } = confirmed(store, p.id, 'Synthetic teamwork fact.');
  const a = job(store, p.id);
  let profile = store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: [{ questionId: 'team', text: 'I led a synthetic team.', evidenceIds: [code] }] });
  assert.equal(isDraftCurrent(profile, profile.applications[0]), true);
  profile = store.updateSettings(p.id, { spelling: 'en-GB' });
  assert.equal(profile.brainRevision, 1); assert.equal(profile.settings.spelling, 'en-GB'); assert.equal(isDraftCurrent(profile, profile.applications[0]), true);
  assert.equal(store.updateSettings(p.id, { spelling: 'en-GB' }).revision, profile.revision, 'an unchanged setting writes nothing');
  rejected(() => store.updateSettings(p.id, { spelling: 'en-AU' }), 400); rejected(() => store.updateSettings(p.id, { chatConfirmation: 'yes' }), 400); rejected(() => store.updateSettings(p.id, { theme: 'dark' }), 400);
  profile = store.addWritingSample(p.id, { label: 'Synthetic essay', text: 'I write in short, plain sentences.' });
  const sample = profile.writingSamples[0];
  assert.deepEqual(Object.keys(sample).sort(), ['createdAt', 'id', 'label', 'text']);
  assert.equal(profile.brainRevision, 2); assert.equal(profile.applications[0].draft.stale, true);
  profile = store.saveHostDraft(p.id, a.id, { baseDraftId: profile.applications[0].draft.id, answers: [] });
  profile = store.deleteWritingSample(p.id, sample.id);
  assert.equal(profile.brainRevision, 3); assert.equal(profile.applications[0].draft.stale, true); assert.deepEqual(profile.writingSamples, []);
  rejected(() => store.deleteWritingSample(p.id, sample.id), 404);
  rejected(() => store.addWritingSample(p.id, { label: '', text: 'Text' }), 400); rejected(() => store.addWritingSample(p.id, { label: 'x'.repeat(201), text: 'Text' }), 400);
  rejected(() => store.addWritingSample(p.id, { label: 'Long', text: 'x'.repeat(20001) }), 400);
  for (let i = 0; i < 10; i++) store.addWritingSample(p.id, { label: `Sample ${i}`, text: 'Synthetic sample text.' });
  rejected(() => store.addWritingSample(p.id, { label: 'Eleventh', text: 'Synthetic sample text.' }), 409);
});

// ---------------------------------------------------------------------------
// Applications
// ---------------------------------------------------------------------------

test('updateApplication: role fields discard research, questions/location keep it, deadline/notes/outcome stale nothing', t => {
  const { store } = fixture(t); const p = student(store); const { code } = confirmed(store, p.id, 'Synthetic fact.');
  const created = job(store, p.id, { deadline: '2027-01-31', notes: 'Synthetic note.' });
  assert.equal(created.deadline, '2027-01-31'); assert.equal(created.notes, 'Synthetic note.'); assert.equal(created.outcome, 'none'); assert.equal(created.roleRevision, 0); assert.deepEqual(created.previousDrafts, []);
  assert.equal(job(store, p.id).deadline, '');
  store.saveHostResearch(p.id, created.id, research());
  let profile = store.saveHostDraft(p.id, created.id, { baseDraftId: null, answers: [{ questionId: 'why', text: 'Synthetic answer.', evidenceIds: [code], researchIds: ['fact-1'] }] });
  let a = profile.applications[0]; const researchId = a.research.id;

  profile = store.updateApplication(p.id, a.id, { deadline: '2027-02-15', notes: 'Ask about the synthetic office.', outcome: 'interview' }); a = profile.applications[0];
  assert.deepEqual([a.inputRevision, a.roleRevision, a.research.id, a.draft.stale, a.deadline, a.outcome], [0, 0, researchId, false, '2027-02-15', 'interview']);
  assert.equal(isDraftCurrent(profile, a), true);
  const revision = profile.revision;
  assert.equal(store.updateApplication(p.id, a.id, { company: 'Synthetic Consulting', deadline: '2027-02-15' }).revision, revision, 'unchanged values write nothing');

  profile = store.updateApplication(p.id, a.id, { questions: [...QUESTIONS, { id: 'extra', text: 'Anything else?' }] }); a = profile.applications[0];
  assert.deepEqual([a.inputRevision, a.roleRevision, a.research.id, a.draft.stale], [1, 0, researchId, true]);
  assert.equal(researchIsCurrent(a), true, 'host research stays current after a questions change');
  profile = store.updateApplication(p.id, a.id, { location: 'Leeds' }); a = profile.applications[0];
  assert.deepEqual([a.inputRevision, a.roleRevision, a.research.id], [2, 0, researchId]);

  for (const [field, value] of [['company', 'Other Synthetic Co'], ['role', 'Other role'], ['url', 'https://example.com/other'], ['companyUrl', 'https://example.net'], ['jobDescription', 'Different synthetic JD.'], ['sector', 'law']]) {
    store.saveHostResearch(p.id, a.id, research());
    const before = app(store, p.id, a.id);
    profile = store.updateApplication(p.id, a.id, { [field]: value }); a = profile.applications[0];
    assert.equal(a.research, null, `${field} discards research`); assert.equal(a.inputRevision, before.inputRevision + 1); assert.equal(a.roleRevision, before.roleRevision + 1); assert.equal(a.draft.stale, true);
  }
  for (const patch of [{ deadline: '2027-02-30' }, { deadline: '15/01/2027' }, { deadline: null }, { outcome: 'ghosted' }, { notes: 'x'.repeat(10001) }, { notes: 5 }, { status: 'submitted' }]) rejected(() => store.updateApplication(p.id, a.id, patch), 400);
  assert.equal(store.updateApplication(p.id, a.id, { deadline: '' }).applications[0].deadline, '');
  rejected(() => store.updateApplication(p.id, a.id, { notes: 'x', draft: { coverLetter: 'y' }, expectedDraftId: a.draft.id }), 400);
  rejected(() => job(store, p.id, { outcome: 'hired' }), 400);
});

test('saveHostResearch: default ids, supporting claims, status, verification and currency', t => {
  const { store } = fixture(t); const p = student(store); const a = job(store, p.id);
  let r = store.saveHostResearch(p.id, a.id, research()).applications[0].research;
  assert.equal(r.mode, 'host'); assert.equal(r.status, 'researched'); assert.equal(r.host, 'claude');
  assert.deepEqual([r.companyFacts[0].id, r.requirements[0].id, r.hiringPriorities[0].id], ['fact-1', 'req-1', 'pri-1']);
  assert.equal(r.requirements[0].supportExcerpt, 'You will work in small teams.', 'excerpt is accepted as supportExcerpt');
  assert.equal(r.hiringPriorities[0].inference, true); assert.deepEqual(r.hiringPriorities[0].supportingClaimIds, ['fact-1', 'req-1']);
  assert.equal(r.companyFacts[0].verification.status, 'skipped'); assert.equal(r.companyFacts[0].verification.url, null);
  assert.deepEqual(r.sources, [{ url: 'https://example.com/about', title: 'https://example.com/about' }, { url: 'https://example.com/jobs/analyst', title: 'https://example.com/jobs/analyst' }]);
  assert.deepEqual([r.inputRevision, r.roleRevision], [0, 0]); assert.ok(Date.parse(r.retrievedAt) <= Date.now());
  assert.deepEqual(r.unknowns, []); assert.deepEqual(r.warnings, []);

  const verified = { status: 'verified', checkedAt: '2026-12-01T10:00:00.000Z', url: 'https://example.com/about', detail: 'Excerpt found.' };
  r = store.saveHostResearch(p.id, a.id, research({ companyFacts: [{ id: 'mission', text: 'Synthetic mission.', sourceUrls: ['https://example.com/about'], supportExcerpt: 'Our mission.', verification: verified }, { text: 'Second fact.', sourceUrls: ['https://example.com/x'], supportExcerpt: 'Second.' }], hiringPriorities: [{ text: 'Mission fit.', supportingClaimIds: ['mission'], sourceUrls: [] }], sources: [{ url: 'https://example.com/about', title: 'About us' }], unknowns: ['Team size.'], retrievedAt: '2026-12-01T10:00:00.000Z' })).applications[0].research;
  assert.deepEqual(r.companyFacts.map(c => c.id), ['mission', 'fact-2']); assert.deepEqual(r.companyFacts[0].verification, verified);
  assert.deepEqual(r.sources, [{ url: 'https://example.com/about', title: 'About us' }]); assert.equal(r.retrievedAt, '2026-12-01T10:00:00.000Z');
  assert.equal(store.saveHostResearch(p.id, a.id, research({ requirements: [], hiringPriorities: [{ text: 'Guess.', supportingClaimIds: ['fact-1'] }] })).applications[0].research.status, 'incomplete');
  assert.equal(store.saveHostResearch(p.id, a.id, research({ companyFacts: [], hiringPriorities: [] })).applications[0].research.status, 'incomplete');

  rejected(() => store.saveHostResearch(p.id, a.id, research({ hiringPriorities: [{ text: 'Unsupported.', supportingClaimIds: ['pri-1'] }] })), 422, /pri-1/);
  rejected(() => store.saveHostResearch(p.id, a.id, research({ hiringPriorities: [{ text: 'Unsupported.', supportingClaimIds: ['nope'] }] })), 422, /nope/);
  rejected(() => store.saveHostResearch(p.id, a.id, research({ hiringPriorities: [{ text: 'Unsupported.', supportingClaimIds: [] }] })), 422);
  const invalid = [
    { companyFacts: [{ id: 'req-1', text: 'Clash.', sourceUrls: ['https://example.com'], supportExcerpt: 'x' }] },
    { companyFacts: [{ id: 'x'.repeat(41), text: 'Long id.', sourceUrls: ['https://example.com'], supportExcerpt: 'x' }] },
    { companyFacts: [{ text: 'No source.', sourceUrls: [], supportExcerpt: 'x' }] },
    { companyFacts: [{ text: 'No excerpt.', sourceUrls: ['https://example.com'] }] },
    { companyFacts: [{ text: 'Bad URL.', sourceUrls: ['ftp://example.com'], supportExcerpt: 'x' }] },
    { companyFacts: [{ text: 'Both.', sourceUrls: ['https://example.com'], supportExcerpt: 'x', excerpt: 'y' }] },
    { companyFacts: [{ text: 'Bad check.', sourceUrls: ['https://example.com'], supportExcerpt: 'x', verification: { status: 'probably', checkedAt: '2026-12-01T10:00:00Z', url: null, detail: '' } }] },
    { retrievedAt: new Date(Date.now() + DAY).toISOString() },
    { retrievedAt: 'yesterday' },
    { mode: 'cloud' },
    { status: 'researched' }
  ];
  for (const patch of invalid) rejected(() => store.saveHostResearch(p.id, a.id, research(patch)), 400);

  const current = store.saveHostResearch(p.id, a.id, research()).applications[0];
  assert.equal(researchIsCurrent(current), true);
  assert.equal(at(29 * DAY, () => researchIsCurrent(current)), true);
  assert.equal(at(31 * DAY, () => researchIsCurrent(current)), false, 'older than 30 days');
  assert.equal(researchIsCurrent({ ...current, roleRevision: current.roleRevision + 1 }), false, 'a role change makes host research out of date');
  assert.equal(researchIsCurrent({ ...current, research: null }), false);
  assert.equal(researchIsCurrent({ ...current, research: { mode: 'offline', status: 'not_researched' } }), false);
});

test('updateResearchVerification: changes only verification fields of the current research', t => {
  const { store, directory } = fixture(t); const p = student(store); const a = job(store, p.id);
  const { code } = confirmed(store, p.id, 'I led a synthetic team.');
  const unchecked = { status: 'unchecked', checkedAt: '2026-12-05T10:00:00.000Z', url: null, detail: 'Not checked yet: call verify_research.' };
  store.saveHostResearch(p.id, a.id, research({
    companyFacts: [{ text: 'Synthetic Consulting advises public bodies.', sourceUrls: ['https://example.com/about'], supportExcerpt: 'We advise public bodies.', verification: unchecked }],
    requirements: [{ text: 'Strong teamwork.', sourceUrls: ['https://example.com/jobs/analyst'], excerpt: 'You will work in small teams.', verification: unchecked }],
  }));
  store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: [{ questionId: 'why', text: 'Synthetic answer.', evidenceIds: [code], researchIds: ['fact-1'] }] });
  const before = store.getProfile(p.id); const appBefore = before.applications[0];
  assert.equal(appBefore.research.companyFacts[0].verification.status, 'unchecked', 'unchecked is a valid stored status');
  assert.equal(isDraftCurrent(before, appBefore), true);

  const found = { status: 'verified', checkedAt: '2026-12-05T10:01:00.000Z', url: 'https://example.com/about', detail: 'Excerpt found on the page.' };
  const after = store.updateResearchVerification(p.id, a.id, { researchId: appBefore.research.id, results: [{ id: 'fact-1', verification: found }] });
  const appAfter = after.applications[0];
  assert.deepEqual(appAfter.research.companyFacts[0].verification, found);
  assert.deepEqual(appAfter.research.requirements[0].verification, unchecked, 'claims not in results are untouched');
  const { companyFacts: _f, ...restAfter } = appAfter.research; const { companyFacts: _g, ...restBefore } = appBefore.research;
  assert.deepEqual(restAfter, restBefore, 'research id, status, revisions and other claims are unchanged');
  assert.deepEqual({ ...appAfter.research.companyFacts[0], verification: null }, { ...appBefore.research.companyFacts[0], verification: null });
  assert.deepEqual([after.brainRevision, appAfter.inputRevision, appAfter.roleRevision, appAfter.status, appAfter.updatedAt], [before.brainRevision, appBefore.inputRevision, appBefore.roleRevision, appBefore.status, appBefore.updatedAt]);
  // Only the draft's research checks are recomputed: fact-1 is verified now, req-1 was never cited.
  const researchCodes = draft => draft.checks.filter(check => check.code.startsWith('research_')).map(check => [check.target, check.code]);
  assert.deepEqual([researchCodes(appBefore.draft), researchCodes(appAfter.draft)], [[['why', 'research_unverified']], []]);
  assert.deepEqual({ ...appAfter.draft, checks: null }, { ...appBefore.draft, checks: null }, 'the draft is not made stale');
  assert.equal(isDraftCurrent(after, appAfter), true);
  assert.equal(after.revision, before.revision + 1, 'the change counter moves so the workspace refreshes');
  assert.equal(store.updateResearchVerification(p.id, a.id, { researchId: appBefore.research.id, results: [{ id: 'fact-1', verification: found }] }).revision, after.revision, 'the same result again writes nothing');

  const reopened = new BrainStore({ directory });
  t.after(() => reopened.close());
  assert.deepEqual(reopened.getProfile(p.id).applications[0].research.companyFacts[0].verification, found, 'the stored state validates on load');

  rejected(() => store.updateResearchVerification(p.id, a.id, { researchId: appBefore.research.id, results: [{ id: 'ghost', verification: found }, { id: 'fact-1', verification: found }] }), 422, /Unknown research claim IDs: ghost/);
  assert.throws(() => store.updateResearchVerification(p.id, a.id, { researchId: appBefore.research.id, results: [{ id: 'ghost', verification: found }] }), { status: 422, details: { unknownClaimIds: ['ghost'] } });
  for (const input of [
    { researchId: appBefore.research.id, results: [{ id: 'fact-1', verification: { ...found, status: 'probably' } }] },
    { researchId: appBefore.research.id, results: [{ id: 'fact-1', verification: found }, { id: 'fact-1', verification: found }] },
    { researchId: appBefore.research.id, results: [{ id: 'fact-1' }] },
    { researchId: appBefore.research.id, results: [{ id: 'fact-1', verification: { ...found, extra: 1 } }] },
    { researchId: appBefore.research.id, results: [{ id: 'fact-1', verification: found, text: 'Rewritten.' }] },
    { researchId: appBefore.research.id, results: 'all' },
    { researchId: appBefore.research.id },
    { results: [] },
  ]) rejected(() => store.updateResearchVerification(p.id, a.id, input), 400);
  assert.deepEqual(store.getProfile(p.id).applications[0].research, appAfter.research, 'rejected updates change nothing');

  const replaced = store.saveHostResearch(p.id, a.id, research()).applications[0];
  rejected(() => store.updateResearchVerification(p.id, a.id, { researchId: appBefore.research.id, results: [{ id: 'fact-1', verification: found }] }), 409, /The research changed since it was checked; call verify_research again/);
  store.updateApplication(p.id, a.id, { role: 'Different Synthetic Role' });
  rejected(() => store.updateResearchVerification(p.id, a.id, { researchId: replaced.research.id, results: [{ id: 'fact-1', verification: found }] }), 409, /call verify_research again/);
});

test('saving host research stales the current draft and persists across instances', t => {
  const { store, directory } = fixture(t); const p = student(store); const a = job(store, p.id);
  store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: [] });
  const profile = store.saveHostResearch(p.id, a.id, research());
  assert.equal(profile.applications[0].draft.stale, true);
  const other = new BrainStore({ directory }); t.after(() => other.close());
  assert.deepEqual(other.getProfile(p.id), profile);
});

// ---------------------------------------------------------------------------
// Host drafts
// ---------------------------------------------------------------------------

const hostSetup = (t, options) => {
  const { store, directory } = fixture(t, options); const p = student(store);
  const first = confirmed(store, p.id, 'Synthetic analysis fact.'); const second = confirmed(store, p.id, 'Synthetic teamwork fact.');
  store.proposeMemories(p.id, [fact('Unconfirmed synthetic claim.')]);
  const a = job(store, p.id); store.saveHostResearch(p.id, a.id, research());
  return { store, directory, p: store.getProfile(p.id), a: app(store, p.id, a.id), codes: [first.code, second.code] };
};

test('saveHostDraft guards the base draft and normalises fact codes to UUIDs', t => {
  const { store, p, a } = hostSetup(t);
  const ids = Object.fromEntries(p.memories.map(m => [m.code, m.id]));
  rejected(() => store.saveHostDraft(p.id, a.id, { baseDraftId: 'not-the-current-draft', answers: [] }), 409, /draft changed since you read it/);
  rejected(() => store.saveHostDraft(p.id, a.id, { answers: [] }), 400, /baseDraftId/);
  rejected(() => store.saveHostDraft(p.id, a.id, { baseDraftId: 7, answers: [] }), 400);
  let profile = store.saveHostDraft(p.id, a.id, {
    baseDraftId: null, coverLetter: 'Dear Synthetic Consulting, ...', host: 'claude', missingFacts: ['Grade for second year.'],
    answers: [{ questionId: 'why', text: 'Synthetic motivation.', evidenceIds: ['F1', ids.F2, 'f1'], researchIds: ['fact-1', 'pri-1'] }, { questionId: 'team', text: 'Synthetic teamwork answer.', evidenceIds: [ids.F2], researchIds: [] }],
    critique: { summary: 'Mostly specific.', issues: [{ target: 'why', category: 'specificity', severity: 'improve', detail: 'Name the client sector.' }] }
  });
  const d = profile.applications[0].draft;
  assert.deepEqual(Object.keys(d).sort(), ['answers', 'brainRevision', 'checks', 'coverLetter', 'coverLetterEvidenceIds', 'coverLetterResearchIds', 'createdAt', 'critique', 'evidenceIds', 'host', 'humanEdited', 'id', 'inputRevision', 'missingFacts', 'mode', 'researchId', 'researchIds', 'roleRevision', 'stale', 'warnings'].sort());
  assert.equal(d.mode, 'host'); assert.equal(d.stale, false); assert.equal(d.humanEdited, false); assert.equal(d.host, 'claude');
  assert.deepEqual(d.answers[0].evidenceIds, [ids.F1, ids.F2]); assert.deepEqual(d.evidenceIds, [ids.F1, ids.F2]); assert.deepEqual(d.researchIds, ['fact-1', 'pri-1']);
  assert.deepEqual([d.brainRevision, d.inputRevision, d.researchId], [profile.brainRevision, 0, profile.applications[0].research.id]);
  assert.deepEqual(d.missingFacts, ['Grade for second year.']); assert.equal(d.critique.issues[0].target, 'why');
  // The default checker reports nothing; the store flags the cited research, saved without a check.
  assert.deepEqual(d.checks.map(check => [check.target, check.code, check.severity]), [['why', 'research_unverified', 'improve']]);
  rejected(() => store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: [] }), 409, /draft changed since you read it/);
  profile = store.saveHostDraft(p.id, a.id, { baseDraftId: d.id, answers: [] });
  assert.equal(profile.applications[0].previousDrafts[0].id, d.id);
  for (const critique of [{ summary: 'x', issues: [{ target: 'nope', category: 'x', severity: 'improve', detail: 'x' }] }, { summary: 'x', issues: [{ target: 'why', category: 'x', severity: 'minor', detail: 'x' }] }, { summary: 'x', issues: [], score: 9 }]) {
    rejected(() => store.saveHostDraft(p.id, a.id, { baseDraftId: profile.applications[0].draft.id, answers: [], critique }), 400);
  }
  rejected(() => store.saveHostDraft(p.id, a.id, { baseDraftId: profile.applications[0].draft.id, answers: [{ questionId: 'why', text: 'a' }, { questionId: 'why', text: 'b' }] }), 400);
  rejected(() => store.saveHostDraft(p.id, a.id, { baseDraftId: profile.applications[0].draft.id, answers: [{ questionId: 'why', text: 'a', quality: {} }] }), 400);
});

test('saveHostDraft rejects bad references with one 422 that lists each of them', t => {
  const { store, p, a } = hostSetup(t);
  const error = (() => { try { store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: [{ questionId: 'why', text: 'x', evidenceIds: ['F1', 'F99', 'F3'], researchIds: ['fact-1', 'fact-99'] }, { questionId: 'ghost', text: 'x' }] }); } catch (e) { return e; } })();
  assert.equal(error.status, 422);
  for (const ref of ['F99', 'F3', 'fact-99', 'ghost']) assert.match(error.message, new RegExp(ref));
  assert.match(error.message, /F3 \(pending, not confirmed\)/); assert.match(error.message, /F99 \(no such fact\)/);
  assert.deepEqual(error.details, { unknownQuestionIds: ['ghost'], badEvidenceIds: ['F99', 'F3'], badResearchIds: ['fact-99'] });
  assert.equal(app(store, p.id, a.id).draft, null, 'nothing saved');
  store.saveHostResearch(p.id, a.id, research({ companyFacts: [{ id: 'other', text: 'Other.', sourceUrls: ['https://example.com'], supportExcerpt: 'x' }], hiringPriorities: [] }));
  rejected(() => store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: [{ questionId: 'why', text: 'x', researchIds: ['fact-1'] }] }), 422, /fact-1/);
});

test('partial host saves carry answers over, flagging carried_over only when the base was stale', t => {
  const { store, p, a, codes } = hostSetup(t);
  let profile = store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: [{ questionId: 'why', text: 'First why.', evidenceIds: [codes[0]] }] });
  let d = profile.applications[0].draft;
  assert.deepEqual(d.answers.map(x => [x.questionId, x.text]), [['why', 'First why.'], ['team', '']], 'no base: missing answers are empty');
  assert.equal(d.coverLetter, '');
  profile = store.saveHostDraft(p.id, a.id, { baseDraftId: d.id, coverLetter: 'Synthetic letter.', answers: [{ questionId: 'team', text: 'First team.', evidenceIds: [codes[1]] }] });
  d = profile.applications[0].draft;
  assert.deepEqual(d.answers.map(x => [x.questionId, x.text, x.evidenceIds.length]), [['why', 'First why.', 1], ['team', 'First team.', 1]]);
  assert.deepEqual(d.evidenceIds.length, 2); assert.deepEqual(d.checks, [], 'a current base carries over silently');

  // Superseding the fact cited by "why" makes the base draft stale.
  profile = store.proposeMemories(p.id, [fact('Corrected synthetic analysis fact.', { supersedes: codes[0] })]).profile;
  profile = store.reviewMemories(p.id, [{ memoryId: profile.memories.at(-1).code, action: 'confirm' }]);
  d = profile.applications[0].draft; assert.equal(d.stale, true);
  profile = store.saveHostDraft(p.id, a.id, { baseDraftId: d.id, answers: [{ questionId: 'team', text: 'Rewritten team.', evidenceIds: [codes[1]] }] });
  d = profile.applications[0].draft;
  assert.equal(d.answers[0].text, 'First why.'); assert.deepEqual(d.answers[0].evidenceIds, [], 'citations of superseded facts are dropped');
  assert.match(d.warnings[0], /why/);
  // The carried-over "why" lost a confirmed citation, so it must be re-drafted (review H1).
  assert.deepEqual(d.checks.map(c => [c.target, c.code, c.severity]), [['why', 'carried_over', 'improve'], ['why', 'evidence_withdrawn', 'must_fix'], ['coverLetter', 'carried_over', 'improve']]);
  assert.equal(d.stale, false); assert.equal(isDraftCurrent(profile, profile.applications[0]), true);
});

test('saveHostDraft calls the injected checkDraft and stores its checks before carried_over', t => {
  const calls = [];
  const checkDraft = input => { calls.push(input); return [{ target: 'why', code: 'under_length', severity: 'improve', detail: 'Synthetic: short.', extra: 'dropped' }]; };
  const { store, p, a, codes } = hostSetup(t, { checkDraft });
  const profile = store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: [{ questionId: 'why', text: 'Short.', evidenceIds: [codes[0]] }] });
  assert.equal(calls.length, 1);
  assert.deepEqual(Object.keys(calls[0]).sort(), ['application', 'draft', 'profile']);
  assert.equal(calls[0].application.id, a.id); assert.equal(calls[0].profile.id, p.id); assert.equal(calls[0].draft.answers[0].text, 'Short.');
  assert.deepEqual(calls[0].draft.answers[0].evidenceIds, [p.memories[0].id], 'the checker sees normalised UUIDs');
  assert.deepEqual(profile.applications[0].draft.checks, [{ target: 'why', code: 'under_length', severity: 'improve', detail: 'Synthetic: short.' }]);
  // Human edits re-run the checker on the edited text.
  const edited = store.updateApplication(p.id, a.id, { expectedDraftId: profile.applications[0].draft.id, draft: { answers: [{ questionId: 'why', text: 'A longer, edited synthetic answer.' }] } });
  assert.equal(calls.length, 2); assert.equal(calls[1].draft.answers[0].text, 'A longer, edited synthetic answer.');
  assert.equal(edited.applications[0].draft.humanEdited, true); assert.equal(edited.applications[0].previousDrafts[0].id, profile.applications[0].draft.id);
  // A checker returning malformed checks is a programming error: 500, nothing saved.
  for (const bad of [() => 'nope', () => [{ target: 'why', code: 'Bad Code', severity: 'improve', detail: '' }], () => [{ target: 'why', code: 'x', severity: 'fatal', detail: '' }], () => [null]]) {
    const { store: other, p: q, a: b } = hostSetup(t, { checkDraft: bad });
    rejected(() => other.saveHostDraft(q.id, b.id, { baseDraftId: null, answers: [] }), 500);
    assert.equal(app(other, q.id, b.id).draft, null);
  }
  rejected(() => new BrainStore({ directory: join(tmpdir(), 'copilot-never-created'), checkDraft: 'not a function' }), 400);
});

test('previousDrafts keeps the 5 newest replaced drafts, newest first, across every kind of replacement', t => {
  const { store, p, a } = hostSetup(t);
  const replaced = [];
  let current = null;
  for (let i = 0; i < 7; i++) {
    const profile = store.saveHostDraft(p.id, a.id, { baseDraftId: current, coverLetter: `Letter ${i}.`, answers: [] });
    if (current) replaced.unshift(current);
    current = profile.applications[0].draft.id;
  }
  let a2 = app(store, p.id, a.id);
  assert.deepEqual(a2.previousDrafts.map(d => d.id), replaced.slice(0, 5));
  assert.deepEqual(a2.previousDrafts.map(d => d.coverLetter), ['Letter 5.', 'Letter 4.', 'Letter 3.', 'Letter 2.', 'Letter 1.']);
  // Offline saves and human edits push too.
  const latest = store.getProfile(p.id); a2 = latest.applications[0];
  let profile = store.saveDraft(p.id, a.id, { mode: 'offline', coverLetter: 'Offline.', answers: QUESTIONS.map(q => ({ questionId: q.id, text: '', evidenceIds: [], researchIds: [] })), evidenceIds: [], researchIds: [], missingFacts: [], warnings: [] }, { expectedBrainRevision: latest.brainRevision, expectedInputRevision: a2.inputRevision, expectedResearchId: a2.research.id, expectedDraftId: a2.draft.id, expectedHistoryLength: 0 });
  assert.equal(profile.applications[0].previousDrafts[0].coverLetter, 'Letter 6.'); assert.equal(profile.applications[0].previousDrafts.length, 5);
  profile = store.updateApplication(p.id, a.id, { expectedDraftId: profile.applications[0].draft.id, draft: { coverLetter: 'Edited offline.' } });
  assert.equal(profile.applications[0].previousDrafts[0].coverLetter, 'Offline.');
  // Forgetting a fact erases derived prose, previous drafts included.
  profile = store.deleteMemory(p.id, 'F1');
  assert.deepEqual(profile.applications[0].previousDrafts, []); assert.equal(profile.applications[0].draft, null);
});

test('the cover letter cites facts and research like an answer, and its citations carry over under the same rules', t => {
  const { store, directory, p, a } = hostSetup(t);
  const ids = Object.fromEntries(p.memories.map(m => [m.code, m.id]));
  const letter = 'Dear Synthetic Consulting, I want to advise public bodies.';
  // Checked exactly like an answer's citations, in the same single 422.
  assert.throws(() => store.saveHostDraft(p.id, a.id, { baseDraftId: null, coverLetter: letter, coverLetterEvidenceIds: ['F3', 'F9'], coverLetterResearchIds: ['ghost'], answers: [{ questionId: 'why', text: 'Synthetic.', evidenceIds: ['F8'] }] }),
    { status: 422, details: { unknownQuestionIds: [], badEvidenceIds: ['F8', 'F3', 'F9'], badResearchIds: ['ghost'] } });
  rejected(() => store.saveHostDraft(p.id, a.id, { baseDraftId: null, coverLetterEvidenceIds: ['F1'], answers: [] }), 400, /go with coverLetter/);
  rejected(() => store.previewHostDraft(p.id, a.id, { coverLetterResearchIds: ['fact-1'], answers: [] }), 400, /go with coverLetter/);

  let d = store.saveHostDraft(p.id, a.id, { baseDraftId: null, coverLetter: letter, coverLetterEvidenceIds: ['F1', 'f1'], coverLetterResearchIds: ['fact-1'], answers: [{ questionId: 'why', text: 'Synthetic.', evidenceIds: ['F2'], researchIds: ['req-1'] }] }).applications[0].draft;
  assert.deepEqual([d.coverLetterEvidenceIds, d.coverLetterResearchIds], [[ids.F1], ['fact-1']], 'codes become ids, without duplicates');
  assert.deepEqual([d.evidenceIds, d.researchIds], [[ids.F2, ids.F1], ['req-1', 'fact-1']], 'draft-level citations are the union of the answers\' and the letter\'s');
  // A letter saved without citations cites nothing; a partial save without the letter keeps them.
  d = store.saveHostDraft(p.id, a.id, { baseDraftId: d.id, answers: [{ questionId: 'team', text: 'Synthetic team.' }] }).applications[0].draft;
  assert.deepEqual([d.coverLetter, d.coverLetterEvidenceIds, d.coverLetterResearchIds, d.warnings], [letter, [ids.F1], ['fact-1'], []]);
  assert.ok(!d.checks.some(check => check.target === 'coverLetter' && ['carried_over', 'evidence_withdrawn'].includes(check.code)));

  // Superseding a fact the letter cites: carried over with a must_fix evidence_withdrawn, like an answer.
  const { created } = store.proposeMemories(p.id, [fact('Synthetic analysis fact, revised.', { supersedes: ids.F1 })]);
  store.reviewMemory(p.id, created[0].code, { action: 'confirm' });
  d = store.saveHostDraft(p.id, a.id, { baseDraftId: d.id, answers: [{ questionId: 'team', text: 'Synthetic team, again.' }] }).applications[0].draft;
  assert.equal(d.coverLetter, letter, 'the text is carried over unchanged');
  assert.deepEqual([d.coverLetterEvidenceIds, d.coverLetterResearchIds], [[], ['fact-1']]);
  assert.ok(d.warnings.includes('The carried-over cover letter cited facts or research that are no longer current; those citations were dropped.'));
  const letterChecks = d.checks.filter(check => check.target === 'coverLetter').map(check => `${check.code}:${check.severity}`);
  assert.ok(letterChecks.includes('evidence_withdrawn:must_fix') && letterChecks.includes('carried_over:improve'), letterChecks.join(', '));
  assert.ok(!d.evidenceIds.includes(ids.F1));
  d = store.saveHostDraft(p.id, a.id, { baseDraftId: d.id, coverLetter: letter, coverLetterEvidenceIds: [created[0].code], answers: [] }).applications[0].draft;
  assert.ok(!d.checks.some(check => check.target === 'coverLetter' && check.code === 'evidence_withdrawn'), 're-saving the letter clears it');
  assert.deepEqual(d.coverLetterEvidenceIds, [created[0].id]);

  // A host draft saved before these fields existed still loads, and its letter carries over citing nothing.
  const file = join(directory, 'state.json');
  const state = JSON.parse(readFileSync(file, 'utf8'));
  const stored = state.profiles.find(profile => profile.id === p.id).applications[0].draft;
  delete stored.coverLetterEvidenceIds; delete stored.coverLetterResearchIds;
  writeFileSync(file, JSON.stringify(state));
  const older = new BrainStore({ directory });
  t.after(() => older.close());
  assert.equal(older.getProfile(p.id).applications[0].draft.coverLetterEvidenceIds, undefined);
  d = older.saveHostDraft(p.id, a.id, { baseDraftId: d.id, answers: [] }).applications[0].draft;
  assert.deepEqual([d.coverLetter, d.coverLetterEvidenceIds, d.coverLetterResearchIds, d.warnings], [letter, [], [], []]);
});

test('previewHostDraft returns exactly what a following save stores, without saving', t => {
  let calls = 0;
  const { store, directory, p, a, codes } = hostSetup(t, { checkDraft: ({ draft }) => { calls++; return draft.answers.filter(x => !x.text).map(x => ({ target: x.questionId, code: 'empty_answer', severity: 'must_fix', detail: 'Synthetic: empty.' })); } });
  let profile = store.saveHostDraft(p.id, a.id, { baseDraftId: null, coverLetter: 'Base letter.', answers: [{ questionId: 'why', text: 'Base why.', evidenceIds: [codes[0]] }] });
  store.addWritingSample(p.id, { label: 'Synthetic', text: 'Synthetic sample.' }); // Base becomes stale.
  profile = store.getProfile(p.id);
  const input = { baseDraftId: profile.applications[0].draft.id, answers: [{ questionId: 'team', text: 'New team answer.', evidenceIds: ['f2', codes[1]], researchIds: ['req-1'] }], missingFacts: ['Synthetic gap.'], host: 'chatgpt' };
  const bytes = readFileSync(join(directory, 'state.json'), 'utf8');
  const before = calls;
  const preview = store.previewHostDraft(p.id, a.id, input);
  assert.equal(calls, before + 1); assert.equal(readFileSync(join(directory, 'state.json'), 'utf8'), bytes, 'a preview writes nothing');
  assert.equal(preview.id, null); assert.equal(preview.createdAt, null);
  assert.deepEqual(preview.checks.map(c => c.code), ['carried_over', 'carried_over', 'research_unverified'], 'checker output plus carry-over, then research checks (req-1 was never checked)');
  const { baseDraftId, ...withoutBase } = input;
  const previewWithoutBase = store.previewHostDraft(p.id, a.id, withoutBase);
  const previewOfOlderBase = store.previewHostDraft(p.id, a.id, { ...input, baseDraftId: 'an-older-draft' });
  const saved = store.saveHostDraft(p.id, a.id, input).applications[0].draft;
  const strip = ({ id, createdAt, ...rest }) => rest;
  assert.deepEqual(strip(preview), strip(saved)); assert.deepEqual(strip(previewWithoutBase), strip(saved)); assert.deepEqual(strip(previewOfOlderBase), strip(saved));
  assert.ok(saved.id && saved.createdAt);
  rejected(() => store.previewHostDraft(p.id, a.id, { answers: [{ questionId: 'why', text: 'x', evidenceIds: ['F3'] }] }), 422, /F3/);
  rejected(() => store.previewHostDraft(p.id, a.id, { answers: [], extra: true }), 400);
  rejected(() => store.previewHostDraft(p.id, 'missing-app', { answers: [] }), 404);
});

test('restoreDraft moves a previous draft back, staling it when revisions moved and keeping humanEdited', t => {
  const { store, p, a } = hostSetup(t);
  const first = store.saveHostDraft(p.id, a.id, { baseDraftId: null, coverLetter: 'First.', answers: [] }).applications[0].draft;
  let profile = store.updateApplication(p.id, a.id, { expectedDraftId: first.id, draft: { coverLetter: 'First, edited by hand.' } });
  const edited = profile.applications[0].draft; assert.equal(edited.humanEdited, true);
  const third = store.saveHostDraft(p.id, a.id, { baseDraftId: edited.id, coverLetter: 'Third.', answers: [] }).applications[0].draft;
  profile = store.restoreDraft(p.id, a.id, edited.id);
  let d = profile.applications[0].draft;
  assert.equal(d.id, edited.id); assert.equal(d.coverLetter, 'First, edited by hand.'); assert.equal(d.humanEdited, true); assert.equal(d.stale, false);
  assert.deepEqual(profile.applications[0].previousDrafts.map(x => x.id), [third.id, first.id]);
  assert.equal(profile.applications[0].status, 'draft');
  store.addWritingSample(p.id, { label: 'Synthetic', text: 'Synthetic sample.' });
  profile = store.restoreDraft(p.id, a.id, first.id); d = profile.applications[0].draft;
  assert.equal(d.id, first.id); assert.equal(d.stale, true, 'brain moved since this draft'); assert.equal(d.humanEdited, false);
  assert.deepEqual(profile.applications[0].previousDrafts.map(x => x.id), [edited.id, third.id]);
  rejected(() => store.restoreDraft(p.id, a.id, 'no-such-draft'), 404);
  rejected(() => store.saveHostDraft(p.id, a.id, { baseDraftId: third.id, answers: [] }), 409, /draft changed since you read it/);
});

test('deleteApplication removes the application and its unconfirmed answer candidates only', t => {
  const { store, p, a, codes } = hostSetup(t);
  const keep = job(store, p.id, { company: 'Kept Synthetic Co' });
  let profile = store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: QUESTIONS.map(q => ({ questionId: q.id, text: `Synthetic ${q.id} answer.`, evidenceIds: [codes[0]] })) });
  profile = store.recordApplication(p.id, a.id, { status: 'reviewed', eventId: 'synthetic-review', expectedDraftId: profile.applications[0].draft.id });
  const candidates = profile.memories.filter(m => m.source.kind === 'application');
  assert.equal(candidates.length, 2); assert.deepEqual(candidates.map(m => m.code), ['F4', 'F5']);
  profile = store.reviewMemory(p.id, 'F4', { action: 'confirm' });
  profile = store.deleteApplication(p.id, a.id);
  assert.deepEqual(profile.applications.map(x => x.id), [keep.id]);
  assert.deepEqual(profile.memories.filter(m => m.source.kind === 'application').map(m => m.code), ['F4'], 'a confirmed fact stays');
  rejected(() => store.deleteApplication(p.id, a.id), 404);
});

test('active profile: set on first real profile, never a demo, switchable and cleared on delete', t => {
  const { store } = fixture(t);
  assert.equal(store.getActiveProfileId(), null);
  const demo = store.createProfile({ name: 'Demo', sectors: ['tech'], isDemo: true });
  assert.equal(store.getActiveProfileId(), null, 'a demo is never made the default');
  const first = student(store); assert.equal(store.getActiveProfileId(), first.id);
  const second = student(store); assert.equal(store.getActiveProfileId(), first.id, 'an existing choice is kept');
  const result = store.setActiveProfile(second.id); assert.equal(result.id, second.id); assert.equal(store.getActiveProfileId(), second.id);
  assert.equal(result.revision, second.revision, 'switching does not change the profile');
  rejected(() => store.setActiveProfile('missing'), 404);
  store.deleteProfile(first.id); assert.equal(store.getActiveProfileId(), second.id);
  store.deleteProfile(second.id); assert.equal(store.getActiveProfileId(), null);
  store.setActiveProfile(demo.id); assert.equal(store.getActiveProfileId(), demo.id);
});

test('recordApplication works for host drafts, needing current research only when research exists', t => {
  const { store, p, a, codes } = hostSetup(t);
  const answers = QUESTIONS.map(q => ({ questionId: q.id, text: `Synthetic ${q.id} answer.`, evidenceIds: [codes[1]], researchIds: ['req-1'] }));
  let profile = store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers });
  let d = profile.applications[0].draft;
  rejected(() => at(31 * DAY, () => store.recordApplication(p.id, a.id, { status: 'reviewed', eventId: 'too-old', expectedDraftId: d.id })), 422, /research/);
  profile = store.recordApplication(p.id, a.id, { status: 'reviewed', eventId: 'review-1', expectedDraftId: d.id });
  assert.equal(profile.applications[0].status, 'reviewed');
  profile = store.recordApplication(p.id, a.id, { status: 'submitted', eventId: 'submit-1', expectedDraftId: d.id });
  assert.equal(profile.applications[0].status, 'submitted'); assert.equal(profile.applications[0].history.length, 2);
  assert.equal(store.updateApplication(p.id, a.id, { outcome: 'offer' }).applications[0].status, 'submitted', 'outcome does not reset status');

  // Without research, host drafts record on the usual draft rules.
  const b = job(store, p.id);
  profile = store.saveHostDraft(p.id, b.id, { baseDraftId: null, answers: [{ questionId: 'why', text: 'Only one answer.' }] });
  d = profile.applications.at(-1).draft;
  rejected(() => store.recordApplication(p.id, b.id, { status: 'reviewed', eventId: 'incomplete', expectedDraftId: d.id }), 422, /nonempty/);
  profile = store.saveHostDraft(p.id, b.id, { baseDraftId: d.id, answers: [{ questionId: 'team', text: 'word '.repeat(151) }] });
  d = profile.applications.at(-1).draft;
  rejected(() => store.recordApplication(p.id, b.id, { status: 'reviewed', eventId: 'too-long', expectedDraftId: d.id }), 422, /limit/);
  profile = store.saveHostDraft(p.id, b.id, { baseDraftId: d.id, answers: [{ questionId: 'team', text: 'A synthetic team answer.' }] });
  d = profile.applications.at(-1).draft;
  store.addWritingSample(p.id, { label: 'Synthetic', text: 'Synthetic sample.' });
  rejected(() => store.recordApplication(p.id, b.id, { status: 'reviewed', eventId: 'stale', expectedDraftId: d.id }), 409);
  profile = store.saveHostDraft(p.id, b.id, { baseDraftId: d.id, answers: [] });
  d = profile.applications.at(-1).draft;
  profile = store.recordApplication(p.id, b.id, { status: 'reviewed', eventId: 'fresh', expectedDraftId: d.id });
  assert.equal(profile.applications.at(-1).status, 'reviewed');
  assert.ok(profile.memories.filter(m => m.source.kind === 'application' && m.source.id === b.id).every(m => m.status === 'pending' && /^F\d+$/.test(m.code)));
});

// ---------------------------------------------------------------------------
// Follow-up: publishedAt, posting sources, aiPolicy, interview facts, listProfiles
// ---------------------------------------------------------------------------

test('host research claims keep an optional publishedAt date', t => {
  const { store, directory } = fixture(t); const p = student(store); const a = job(store, p.id);
  const r = store.saveHostResearch(p.id, a.id, research({
    companyFacts: [{ text: 'Synthetic Consulting won a synthetic contract.', sourceUrls: ['https://example.com/news/1'], supportExcerpt: 'We won a contract.', publishedAt: '2026-11-20' }],
    hiringPriorities: [{ text: 'Delivery on new contracts.', supportingClaimIds: ['fact-1'], publishedAt: '' }]
  })).applications[0].research;
  assert.equal(r.companyFacts[0].publishedAt, '2026-11-20');
  assert.equal(r.requirements[0].publishedAt, '', 'defaults to an empty string');
  assert.equal(r.hiringPriorities[0].publishedAt, '');
  for (const publishedAt of ['2026-13-01', '2026-02-30', '20/11/2026', '2026-11-20T10:00:00Z', null, 20261120]) {
    rejected(() => store.saveHostResearch(p.id, a.id, research({ companyFacts: [{ text: 'x', sourceUrls: ['https://example.com'], supportExcerpt: 'x', publishedAt }] })), 400, /publishedAt/);
  }
  const other = new BrainStore({ directory }); t.after(() => other.close());
  assert.equal(other.getProfile(p.id).applications[0].research.companyFacts[0].publishedAt, '2026-11-20', 'preserved on disk');
});

test("'posting' cites the saved job description and is never listed as a URL", t => {
  const { store } = fixture(t); const p = student(store); const a = job(store, p.id);
  const checked = { status: 'verified', checkedAt: '2026-12-05T10:00:00.000Z', url: 'posting', detail: 'Excerpt found in the saved posting.' };
  let r = store.saveHostResearch(p.id, a.id, research({
    requirements: [{ text: 'Teamwork.', sourceUrls: ['posting'], supportExcerpt: 'You will work in small teams.', verification: checked }, { text: 'Excel.', sourceUrls: ['https://example.com/jobs/analyst', 'posting'], supportExcerpt: 'Advanced Excel.' }]
  })).applications[0].research;
  assert.equal(r.status, 'researched', 'a posting-only requirement counts');
  assert.deepEqual(r.requirements[0].sourceUrls, ['posting']); assert.deepEqual(r.requirements[0].verification, checked, 'the tool layer\'s verification is stored as given');
  assert.deepEqual(r.sources, [{ url: 'https://example.com/about', title: 'https://example.com/about' }, { url: null, title: 'Saved job posting' }, { url: 'https://example.com/jobs/analyst', title: 'https://example.com/jobs/analyst' }]);
  assert.ok(r.sources.every(source => source.url !== 'posting'));
  r = store.saveHostResearch(p.id, a.id, research({ sources: [{ url: 'posting', title: 'The advert' }, { url: 'https://example.com/about', title: 'About' }] })).applications[0].research;
  assert.deepEqual(r.sources, [{ url: null, title: 'Saved job posting' }, { url: 'https://example.com/about', title: 'About' }]);
  // Drafts can cite posting-sourced claims like any other.
  const saved = store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: [{ questionId: 'team', text: 'Synthetic.', researchIds: ['req-1'] }] });
  assert.deepEqual(saved.applications[0].draft.researchIds, ['req-1']);
  for (const sourceUrls of [['postings'], ['Posting'], ['ftp://example.com'], []]) rejected(() => store.saveHostResearch(p.id, a.id, research({ companyFacts: [{ text: 'x', sourceUrls, supportExcerpt: 'x' }] })), 400);
  rejected(() => store.saveHostResearch(p.id, a.id, research({ companyFacts: [{ text: 'x', sourceUrls: ['posting'], supportExcerpt: 'x', verification: { ...checked, url: 'job-ad' } }] })), 400);
});

test('aiPolicy: defaults, validation, no revision bumps, and a must_fix check when AI is banned', t => {
  const checkDraft = () => [{ target: 'why', code: 'under_length', severity: 'improve', detail: 'Synthetic.' }];
  const { store } = fixture(t, { checkDraft }); const p = student(store); const { code } = confirmed(store, p.id, 'Synthetic fact.');
  const a = job(store, p.id);
  assert.deepEqual(a.aiPolicy, { status: 'unknown', quote: '', url: '', checkedAt: '' });
  const quoted = job(store, p.id, { aiPolicy: { status: 'conditional', quote: 'You may use AI to check spelling.', url: 'https://example.com/ai-policy', checkedAt: '2026-12-05' } });
  assert.deepEqual(quoted.aiPolicy, { status: 'conditional', quote: 'You may use AI to check spelling.', url: 'https://example.com/ai-policy', checkedAt: '2026-12-05' });
  store.saveHostResearch(p.id, a.id, research());
  let profile = store.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: [{ questionId: 'why', text: 'Synthetic.', evidenceIds: [code] }] });
  let current = profile.applications[0]; const researchId = current.research.id;
  assert.deepEqual(current.draft.checks.map(c => c.code), ['under_length']);

  const banned = { status: 'banned', quote: 'Applications must be written without AI tools.', url: 'https://example.com/faq', checkedAt: '2026-12-05T09:30:00.000Z' };
  profile = store.updateApplication(p.id, a.id, { aiPolicy: banned }); current = profile.applications[0];
  assert.deepEqual(current.aiPolicy, banned);
  assert.deepEqual([current.inputRevision, current.roleRevision, current.research.id, current.draft.stale], [0, 0, researchId, false], 'no revision bump, nothing stale');
  assert.equal(store.updateApplication(p.id, a.id, { aiPolicy: banned }).revision, profile.revision, 'an unchanged policy writes nothing');

  const draftId = current.draft.id;
  const preview = store.previewHostDraft(p.id, a.id, { answers: [] });
  profile = store.saveHostDraft(p.id, a.id, { baseDraftId: draftId, answers: [] });
  const expected = { target: 'draft', code: 'ai_policy_banned', severity: 'must_fix', detail: 'This employer says applications must not be written with AI. Use your own words; the assistant can only give feedback.' };
  assert.deepEqual(profile.applications[0].draft.checks.at(-1), expected, 'appended after the checker');
  assert.deepEqual(preview.checks, profile.applications[0].draft.checks);
  profile = store.updateApplication(p.id, a.id, { expectedDraftId: profile.applications[0].draft.id, draft: { coverLetter: 'Written by me.' } });
  assert.deepEqual(profile.applications[0].draft.checks.at(-1), expected, 'kept after a human edit');
  profile = store.updateApplication(p.id, a.id, { aiPolicy: { status: 'allowed' } });
  assert.deepEqual(profile.applications[0].aiPolicy, { status: 'allowed', quote: '', url: '', checkedAt: '' }, 'missing keys default');
  // A policy stated in the posting itself cites the saved job description, like a research claim.
  const inPosting = { status: 'conditional', quote: 'You may use AI to check spelling only.', url: 'posting', checkedAt: '2026-12-05' };
  assert.deepEqual(store.updateApplication(p.id, a.id, { aiPolicy: inPosting }).applications[0].aiPolicy, inPosting);
  for (const url of ['Posting', 'postings', 'job-ad', 'ftp://example.com']) rejected(() => store.updateApplication(p.id, a.id, { aiPolicy: { ...inPosting, url } }), 400, /Invalid aiPolicy url/);
  profile = store.updateApplication(p.id, a.id, { aiPolicy: { status: 'allowed' } });
  profile = store.saveHostDraft(p.id, a.id, { baseDraftId: profile.applications[0].draft.id, answers: [] });
  assert.equal(profile.applications[0].draft.checks.some(c => c.code === 'ai_policy_banned'), false);

  const invalid = [{ status: 'forbidden' }, { quote: 'x' }, { status: 'banned', quote: 'x'.repeat(1001) }, { status: 'banned', url: 'example.com/ai' }, { status: 'banned', url: 'https://example.com/' + 'x'.repeat(2000) },
    { status: 'banned', checkedAt: 'last week' }, { status: 'banned', checkedAt: '2026-02-30' }, { status: 'banned', note: 'extra' }, 'banned', null];
  for (const aiPolicy of invalid) {
    rejected(() => store.updateApplication(p.id, a.id, { aiPolicy }), 400);
    rejected(() => job(store, p.id, { aiPolicy }), 400);
  }
});

test('early v2 files without aiPolicy or publishedAt read with defaults; invalid values are still rejected', t => {
  const { store, directory } = fixture(t); const p = student(store); const a = job(store, p.id);
  store.saveHostResearch(p.id, a.id, research());
  store.close();
  const file = join(directory, 'state.json'); const state = JSON.parse(readFileSync(file, 'utf8'));
  const app0 = state.profiles[0].applications[0]; delete app0.aiPolicy;
  for (const key of ['companyFacts', 'requirements', 'hiringPriorities']) for (const claim of app0.research[key]) delete claim.publishedAt;
  const bytes = JSON.stringify(state); writeFileSync(file, bytes);
  const reader = new BrainStore({ directory }); t.after(() => reader.close());
  const read = reader.getProfile(p.id).applications[0];
  assert.deepEqual(read.aiPolicy, { status: 'unknown', quote: '', url: '', checkedAt: '' });
  assert.ok(['companyFacts', 'requirements', 'hiringPriorities'].every(key => read.research[key].every(claim => claim.publishedAt === '')));
  assert.equal(readFileSync(file, 'utf8'), bytes, 'reading never rewrites the file');
  reader.updateApplication(p.id, a.id, { notes: 'Synthetic.' });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).profiles[0].applications[0].aiPolicy.status, 'unknown', 'written on the next save');
  const good = readFileSync(file, 'utf8');
  for (const corrupt of [s => { s.profiles[0].applications[0].aiPolicy = { status: 'maybe', quote: '', url: '', checkedAt: '' }; }, s => { delete s.profiles[0].applications[0].aiPolicy.quote; }, s => { s.profiles[0].applications[0].research.companyFacts[0].publishedAt = 'soon'; }, s => { s.profiles[0].applications[0].research.sources.push({ url: null, title: 'Something else' }); }]) {
    const next = JSON.parse(readFileSync(file, 'utf8')); corrupt(next); const broken = JSON.stringify(next); writeFileSync(file, broken);
    rejected(() => new BrainStore({ directory }), 500); assert.equal(readFileSync(file, 'utf8'), broken);
    writeFileSync(file, good);
  }
});

test('a v1 file upgrades applications with the default aiPolicy', t => {
  const { store, directory } = fixture(t); store.close();
  writeFileSync(join(directory, 'state.json'), JSON.stringify(v1Fixture()));
  const reader = new BrainStore({ directory }); t.after(() => reader.close());
  for (const a of reader.getProfile('real-profile').applications) assert.deepEqual(a.aiPolicy, { status: 'unknown', quote: '', url: '', checkedAt: '' });
});

test('saveInterviewAnswer can store atomic facts instead of the whole answer, deduplicated', t => {
  const { store } = fixture(t); const p = student(store); confirmed(store, p.id, 'I organised a synthetic coding club.');
  const input = { questionId: 'common-leadership', question: 'Tell me about leading others', section: 'Leadership', answer: 'I organised a synthetic coding club and ran weekly sessions for 20 students.' };
  const result = store.saveInterviewAnswer(p.id, { ...input, facts: [
    { category: 'leadership', label: 'Coding club', content: 'I  organised a synthetic CODING club.' },
    { category: 'leadership', label: 'Weekly sessions', content: 'I ran weekly sessions for 20 students.' },
    { category: 'leadership', label: 'Weekly sessions (repeat)', content: 'i ran weekly sessions for 20 students.' }
  ] }, { detailed: true });
  const answer = result.profile.interview.answers.at(-1);
  assert.equal(result.answerId, answer.id); assert.equal(answer.answer, input.answer, 'the raw answer is kept');
  assert.deepEqual(result.created.map(c => c.code), ['F2']);
  assert.deepEqual(result.skipped, [{ index: 0, reason: 'duplicate', existingCode: 'F1' }, { index: 2, reason: 'duplicate', existingCode: 'F2' }]);
  const fromAnswer = result.profile.memories.filter(m => m.source.kind === 'interview' && m.source.id === answer.id);
  assert.deepEqual(fromAnswer.map(m => [m.code, m.content, m.status, m.label, m.category]), [['F2', 'I ran weekly sessions for 20 students.', 'pending', 'Weekly sessions', 'leadership']], 'no whole-answer fact, and codes are findable by source id');
  assert.deepEqual(fromAnswer[0].source, { kind: 'interview', id: answer.id, label: input.question });
  assert.equal(result.profile.brainRevision, 1, 'pending facts never change the brain');

  const plain = store.saveInterviewAnswer(p.id, { ...input, questionId: 'common-project', answer: 'A synthetic project answer.' });
  assert.equal(plain.memories.at(-1).content, 'A synthetic project answer.', 'without facts the whole answer is one fact');
  assert.equal(plain.memories.at(-1).code, 'F3');
  const detailedPlain = store.saveInterviewAnswer(p.id, { ...input, questionId: 'common-team', answer: 'A synthetic team answer.' }, { detailed: true });
  assert.deepEqual(detailedPlain.created, [{ id: detailedPlain.profile.memories.at(-1).id, code: 'F4' }]);

  const before = store.getProfile(p.id);
  for (const facts of [[], Array.from({ length: 21 }, (_, i) => ({ category: 'x', label: 'x', content: `Fact ${i}` })), [{ category: 'x', label: 'x' }], [{ category: 'x', label: 'x', content: 'y', source: { kind: 'cv' } }], 'facts']) {
    rejected(() => store.saveInterviewAnswer(p.id, { ...input, facts }), 400);
  }
  assert.deepEqual(store.getProfile(p.id), before, 'an invalid call saves neither the answer nor any fact');
  const all = store.saveInterviewAnswer(p.id, { ...input, facts: [{ category: 'x', label: 'x', content: 'I organised a synthetic coding club.' }] }, { detailed: true });
  assert.deepEqual(all.created, []); assert.equal(all.profile.interview.answers.length, 4, 'the answer is saved even when every fact is a duplicate');
});

test('listProfiles reports which profile is active and each profile\'s settings', t => {
  const { store } = fixture(t);
  const first = student(store); const second = student(store);
  store.updateSettings(second.id, { chatConfirmation: true, spelling: 'en-GB' });
  let list = store.listProfiles();
  assert.deepEqual(list.map(p => [p.id, p.active]), [[first.id, true], [second.id, false]]);
  assert.deepEqual(list[1].settings, { chatConfirmation: true, spelling: 'en-GB' }); assert.deepEqual(list[0].settings, { chatConfirmation: false, spelling: 'auto' });
  assert.equal('memories' in list[0], false);
  store.setActiveProfile(second.id); list = store.listProfiles();
  assert.deepEqual(list.map(p => p.active), [false, true]);
  list[1].settings.spelling = 'tampered'; assert.equal(store.listProfiles()[1].settings.spelling, 'en-GB', 'copies');
});

test('forgetting one atomic interview fact removes the raw answer and its pending siblings, not confirmed ones', t => {
  const { store, directory } = fixture(t); const p = student(store);
  const result = store.saveInterviewAnswer(p.id, { questionId: 'common-project', question: 'Tell me about a project', section: 'Projects', answer: 'Synthetic answer with three facts.', facts: [
    { category: 'project', label: 'A', content: 'Synthetic fact A.' }, { category: 'project', label: 'B', content: 'Synthetic fact B.' }, { category: 'project', label: 'C', content: 'Synthetic fact C.' }
  ] }, { detailed: true });
  assert.deepEqual(result.created.map(c => c.code), ['F1', 'F2', 'F3']);
  store.reviewMemory(p.id, 'F1', { action: 'confirm' });
  const after = store.deleteMemory(p.id, 'F2');
  assert.deepEqual(after.interview.answers, [], 'the raw answer held the forgotten text');
  assert.deepEqual(after.memories.map(m => [m.code, m.status]), [['F1', 'verified']], 'the pending sibling goes; the confirmed one stays');
  const reopened = new BrainStore({ directory }); t.after(() => reopened.close());
  assert.deepEqual(reopened.getProfile(p.id).memories.map(m => m.code), ['F1'], 'the saved state is valid');
  assert.equal(store.addMemory(p.id, fact('Synthetic fact D.')).memories.at(-1).code, 'F4', 'codes are not reused');
});
