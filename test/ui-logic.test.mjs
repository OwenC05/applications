// Unit tests for the workspace UI's pure helpers (public/logic.js). Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../public/logic.js';

const TODAY = '2026-12-05';
const NOW = Date.parse('2026-12-05T12:00:00Z');
const daysAgo = n => new Date(NOW - n * 86400000).toISOString();

test('counters count words and characters the way the checks do', () => {
  assert.equal(L.countWords('  Synthetic   answer\nwith  four words '), 5);
  assert.equal(L.countWords(''), 0);
  assert.equal(L.countWords(null), 0);
  // Characters are code points, so an emoji counts once.
  assert.equal(L.countChars('ab😀'), 3);
  const info = L.counterInfo('one two three four', { maxWords: 3, maxChars: 10 });
  assert.deepEqual(info, { words: 4, chars: 18, maxWords: 3, maxChars: 10, overWords: 1, overChars: 8, over: true, empty: false });
  assert.equal(L.counterText(info), '4 / 3 words · 18 / 10 characters · 1 word over the limit · 8 characters over the limit');
  const plain = L.counterInfo('', { maxWords: null, maxChars: 0 });
  assert.equal(plain.empty, true);
  assert.equal(plain.maxChars, null, 'a zero or missing limit is no limit');
  assert.equal(L.counterText(L.counterInfo('word '.repeat(1200), { maxWords: 2000 })), '1,200 / 2,000 words · 6,000 characters');
});

test('due badges mark overdue, three-day, seven-day and closed deadlines', () => {
  const badge = (deadline, closed = false) => L.dueBadge(deadline, { today: TODAY, closed });
  assert.deepEqual(badge('2026-12-03'), { level: 'overdue', days: -2, text: 'Overdue by 2 days' });
  assert.equal(badge('2026-12-04').text, 'Overdue by 1 day');
  assert.deepEqual(badge('2026-12-05'), { level: 'urgent', days: 0, text: 'Due today' });
  assert.equal(badge('2026-12-06').text, 'Due tomorrow');
  assert.deepEqual(badge('2026-12-08'), { level: 'urgent', days: 3, text: 'Due in 3 days' });
  assert.deepEqual(badge('2026-12-09'), { level: 'soon', days: 4, text: 'Due in 4 days' });
  assert.equal(badge('2026-12-12').level, 'soon');
  assert.deepEqual(badge('2026-12-13'), { level: 'later', days: 8, text: 'Due 13 Dec 2026' });
  assert.deepEqual(badge('2026-12-01', true), { level: 'done', days: -4, text: 'Deadline 1 Dec 2026' });
  assert.equal(badge(''), null);
  assert.equal(badge('5 Dec'), null);
  // Month and year boundaries count whole calendar days.
  assert.equal(L.daysUntil('2027-01-01', '2026-12-31'), 1);
  assert.equal(L.daysUntil('2027-03-01', '2027-02-28'), 1);
});

test('applications filter into active and submitted and sort by deadline', () => {
  const apps = [
    { id: 'a', company: 'A', deadline: '', status: 'draft', updatedAt: daysAgo(1) },
    { id: 'b', company: 'B', deadline: '2026-12-20', status: 'reviewed' },
    { id: 'c', company: 'C', deadline: '2026-12-07', status: 'submitted' },
    { id: 'd', company: 'D', deadline: '2026-12-01', status: 'draft', outcome: 'rejected' },
    { id: 'e', company: 'E', deadline: '2026-12-07', status: 'draft', outcome: 'interview' },
    { id: 'f', company: 'F', status: 'draft', updatedAt: daysAgo(0) }
  ];
  assert.deepEqual(L.filterApplications(apps, 'active').map(a => a.id), ['a', 'b', 'e', 'f']);
  assert.deepEqual(L.filterApplications(apps, 'submitted').map(a => a.id), ['c']);
  assert.equal(L.filterApplications(apps, 'all').length, 6);
  assert.deepEqual(L.sortByDeadline(apps).map(a => a.id), ['d', 'c', 'e', 'b', 'f', 'a'], 'blank deadlines last, newest first');
  assert.deepEqual(L.filterApplications(null), []);
});

function host(extra = {}) {
  const profile = { brainRevision: 4 };
  const app = {
    id: 'app-1', company: 'Example — synthetic', role: 'Intern', inputRevision: 2, roleRevision: 1,
    questions: [{ id: 'why', text: 'Why?', maxWords: 5 }, { id: 'team', text: 'Team?', maxChars: 10 }],
    research: { id: 'r1', mode: 'host', status: 'researched', retrievedAt: daysAgo(2), roleRevision: 1 },
    draft: { id: 'd1', brainRevision: 4, inputRevision: 2, researchId: 'r1', answers: [], checks: [] },
    ...extra
  };
  return { profile, app };
}

test('draft state is none, stale, needs work or ready', () => {
  const { profile, app } = host();
  assert.deepEqual(L.draftState(profile, { ...app, draft: null }), { state: 'none', mustFix: 0, improve: 0, label: 'No draft' });
  assert.equal(L.draftState(profile, app).state, 'ready');
  const checks = [{ target: 'why', code: 'placeholder_left', severity: 'must_fix' }, { target: 'team', code: 'under_length', severity: 'improve' }];
  assert.deepEqual(L.draftState(profile, { ...app, draft: { ...app.draft, checks } }), { state: 'needs_work', mustFix: 1, improve: 1, label: 'Needs work · 1 must fix' });
  // Any of: the store's flag, new facts or voice, a changed job, or newer research.
  for (const change of [{ draft: { ...app.draft, stale: true } }, { draft: { ...app.draft, brainRevision: 3 } }, { inputRevision: 3 }, { research: { ...app.research, id: 'r2' } }]) {
    assert.equal(L.draftState(profile, { ...app, ...change }).state, 'stale');
  }
  assert.equal(L.draftState(profile, { ...app, draft: { ...app.draft, checks, stale: true } }).mustFix, 1, 'stale drafts still report checks');
});

test('older drafts without stored checks get the mechanical must-fix checks', () => {
  const { app } = host();
  const legacy = { ...app, draft: { ...app.draft, checks: undefined, answers: [{ questionId: 'why', text: 'one two three four five six' }] } };
  const checks = L.draftChecks(legacy);
  assert.deepEqual(checks.map(c => [c.target, c.code, c.severity]), [['why', 'over_word_limit', 'must_fix'], ['team', 'missing_question', 'must_fix']]);
  assert.match(checks[0].detail, /Cut at least 1/);
  const empty = { ...legacy, draft: { ...legacy.draft, answers: [{ questionId: 'why', text: ' ' }, { questionId: 'team', text: 'eleven char' }] } };
  assert.deepEqual(L.draftChecks(empty).map(c => c.code), ['empty_answer', 'over_char_limit']);
  assert.deepEqual(L.checkCounts(L.draftChecks(empty)), { mustFix: 2, improve: 0 });
  assert.deepEqual(L.checksFor(L.draftChecks(empty), 'team').map(c => c.code), ['over_char_limit']);
});

test('research state counts verified sourced claims and goes out of date', () => {
  const claim = (status, sourceUrls = ['https://example.com/a']) => ({ text: 'Synthetic.', sourceUrls, verification: status ? { status } : undefined });
  const { app } = host();
  const research = { ...app.research, companyFacts: [claim('verified'), claim('not_found')], requirements: [claim('verified', ['posting'])], hiringPriorities: [claim(null, [])] };
  const current = { ...app, research };
  assert.deepEqual(L.researchState(current, NOW), { state: 'researched', verified: 2, total: 3, label: 'Researched · 2/3 verified' });
  assert.equal(L.researchState({ ...current, roleRevision: 2 }, NOW).state, 'outdated', 'the job changed');
  assert.equal(L.researchState({ ...current, research: { ...research, retrievedAt: daysAgo(31) } }, NOW).label, 'Research out of date · 2/3 verified');
  assert.equal(L.researchState({ ...current, research: { ...research, status: 'partial' } }, NOW).state, 'incomplete');
  assert.equal(L.researchState({ ...app, research: null }, NOW).label, 'Not researched');
  assert.equal(L.researchState({ ...app, research: { mode: 'offline' } }, NOW).state, 'none');
  const cloud = { ...app, research: { mode: 'cloud', status: 'researched', inputRevision: 2, retrievedAt: daysAgo(8) } };
  assert.equal(L.researchState(cloud, NOW).state, 'outdated', 'cloud research lasts a week');
  assert.deepEqual(L.claimSources(claim('verified', ['posting', 'https://example.com/b'])), [{ url: null, label: 'Saved job posting' }, { url: 'https://example.com/b', label: 'https://example.com/b' }]);
});

test('labels cover the follow-up check codes and fall back to readable text', () => {
  assert.equal(L.checkLabel('ai_policy_banned'), 'Employer bans AI-written applications');
  assert.equal(L.checkLabel('carried_over'), 'Carried over from an older draft');
  assert.equal(L.checkLabel('some_new_code'), 'Some new code');
  assert.equal(L.VERIFICATION_LABELS.skipped, 'Not checked');
  assert.equal(L.VERIFICATION_LABELS.not_found, 'Excerpt not found');
  assert.equal(L.AI_POLICY_BANNED_MESSAGE, 'This employer says applications must not be written with AI — write your own answers; use the assistant only for feedback if the policy allows');
  assert.equal(L.sourceLabel('cv'), 'CV');
  assert.equal(L.sourceLabel(undefined), 'Added by you');
  assert.deepEqual(L.SECTORS.slice(0, 2), ['tech', 'finance']);
  assert.equal(L.SECTORS.length, 11);
});

test('facts filter by source, category and every search word', () => {
  const memories = [
    { id: 'u1', code: 'F1', label: 'Synthetic Python project', content: 'Built a data pipeline', category: 'project', source: { kind: 'cv' } },
    { id: 'u2', code: 'F2', label: 'Synthetic society', content: 'Treasurer of a coding society', category: 'leadership', source: { kind: 'chat' } },
    { id: 'u3', code: 'F12', label: 'No source', content: 'Python tutor', category: 'project' }
  ];
  assert.deepEqual(L.factFilterOptions(memories), { sources: ['chat', 'cv', 'manual'], categories: ['leadership', 'project'] });
  assert.deepEqual(L.filterFacts(memories, { source: 'cv' }).map(m => m.code), ['F1']);
  assert.deepEqual(L.filterFacts(memories, { category: 'project' }).map(m => m.code), ['F1', 'F12']);
  assert.deepEqual(L.filterFacts(memories, { query: 'PYTHON pipeline' }).map(m => m.code), ['F1']);
  assert.deepEqual(L.filterFacts(memories, { query: 'f12' }).map(m => m.code), ['F12']);
  assert.equal(L.findFact(memories, 'f2').id, 'u2');
  assert.equal(L.findFact(memories, 'u3').code, 'F12');
  assert.equal(L.findFact(memories, 'F9'), null);
  assert.equal(L.findFact(memories, ''), null);
});

test('next actions list pending facts, deadlines, must-fix and stale drafts, and a missing sample', () => {
  const { app } = host();
  const profile = {
    brainRevision: 4,
    memories: [{ status: 'pending' }, { status: 'pending' }, { status: 'verified' }],
    writingSamples: [],
    applications: [
      { ...app, id: 'late', company: 'Late', role: 'Analyst', deadline: '2026-12-04', draft: null },
      { ...app, id: 'fix', company: 'Fix', role: 'Intern', deadline: '2026-12-11', draft: { ...app.draft, checks: [{ target: 'why', severity: 'must_fix', code: 'placeholder_left' }] } },
      { ...app, id: 'old', company: 'Old', deadline: '2027-02-01', draft: { ...app.draft, brainRevision: 1 } },
      { ...app, id: 'sent', company: 'Sent', status: 'submitted', deadline: '2026-12-05', draft: null }
    ]
  };
  const actions = L.nextActions(profile, { today: TODAY, nowMs: NOW });
  assert.deepEqual(actions.map(a => a.kind), ['pending_facts', 'due', 'due', 'must_fix', 'stale', 'writing_sample']);
  assert.equal(actions[0].text, 'Confirm 2 proposed facts so drafts can use them');
  assert.deepEqual([actions[1].text, actions[1].level, actions[1].href], ['Late — Analyst: overdue by 1 day', 'urgent', '#applications/late']);
  assert.equal(actions[2].level, 'soon');
  assert.equal(actions[3].text, 'Fix 1 must-fix check in the Fix draft');
  assert.ok(!actions.some(a => a.href === '#applications/sent'), 'submitted applications need nothing');
  assert.deepEqual(L.nextActions({ ...profile, memories: [], applications: [], writingSamples: [{}] }, { today: TODAY, nowMs: NOW }), []);
  assert.deepEqual(L.nextActions(null), []);
});

test('the merge rule keeps unsaved edits and flags fields changed elsewhere', () => {
  assert.equal(L.mergeField({ base: 'old', mine: 'new', theirs: 'new' }), 'clean');
  assert.equal(L.mergeField({ base: 'old', mine: 'mine', theirs: 'old' }), 'keep');
  assert.equal(L.mergeField({ base: 'old', mine: 'mine', theirs: 'theirs' }), 'conflict');
  const edits = new Map([
    ['draft:a|answer:why', { base: 'v1', value: 'my edit' }],
    ['draft:a|answer:team', { base: 'v1', value: 'my edit' }],
    ['draft:a|coverLetter', { base: 'v1', value: 'same' }],
    ['draft:a|answer:gone', { base: 'v1', value: 'my edit' }]
  ]);
  const theirs = new Map([['draft:a|answer:why', 'v1'], ['draft:a|answer:team', 'v2 from Claude'], ['draft:a|coverLetter', 'same']]);
  assert.deepEqual(L.mergeEdits(edits, theirs), {
    keep: ['draft:a|answer:why', 'draft:a|answer:team'],
    conflicts: ['draft:a|answer:team'],
    clean: ['draft:a|coverLetter'],
    dropped: ['draft:a|answer:gone']
  });
  assert.equal(L.revisionChanged({ revision: 3 }, { revision: 4 }), true);
  assert.equal(L.revisionChanged({ revision: 4 }, { revision: 4 }), false);
  assert.equal(L.revisionChanged(null, { revision: 4 }), false);
});

test('routes, the default profile and download names are parsed safely', () => {
  assert.deepEqual(L.parseHash('#applications/abc%2Fdef'), { view: 'applications', id: 'abc/def' });
  assert.deepEqual(L.parseHash('#opportunities'), { view: 'applications', id: '', newApplication: true });
  assert.deepEqual(L.parseHash('#nowhere'), { view: 'overview', id: '' });
  assert.deepEqual(L.parseHash('#brain/%E0%A4%A'), { view: 'brain', id: '' }, 'bad escapes are ignored');
  assert.deepEqual(L.parseHash(''), { view: 'overview', id: '' });
  const profiles = [{ id: 'demo', isDemo: true }, { id: 'real' }, { id: 'other' }];
  assert.equal(L.defaultProfileId([...profiles, { id: 'act', active: true }], 'real'), 'act', 'the active profile wins');
  assert.equal(L.defaultProfileId(profiles, 'other'), 'other');
  assert.equal(L.defaultProfileId(profiles, 'deleted'), null, 'two real profiles and nothing stored: ask');
  assert.equal(L.defaultProfileId([{ id: 'demo', isDemo: true }, { id: 'real' }], null), 'real');
  assert.equal(L.defaultProfileId([], null), null);
  assert.equal(L.dispositionFileName('attachment; filename="example-synthetic-intern-2026-12-05.md"'), 'example-synthetic-intern-2026-12-05.md');
  assert.equal(L.dispositionFileName('attachment; filename="../secret.md"'), null);
  assert.equal(L.dispositionFileName('attachment; filename="a b.md"'), null);
  assert.equal(L.dispositionFileName(null), null);
});
