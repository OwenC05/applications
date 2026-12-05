// Unit tests for the eval helpers in evals/lib (pure graders, transcript parsing, scrubbing)
// and the fixture builder. No model runs here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { answerStats, gradeRun, isVerbatim, tokenOverlap, tokens } from '../evals/lib/graders.mjs';
import { bareToolName, parseClaudeStream, parseCodexStream } from '../evals/lib/transcript.mjs';
import { scrub, toPosix } from '../evals/lib/scrub.mjs';
import { buildFixture } from '../evals/fixtures/build.mjs';
import { PERSONAS, pastedProfile } from '../evals/fixtures/personas.mjs';
import { openStore } from '../src/open-store.mjs';

const tempDir = t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'copilot-evals-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const load = file => JSON.parse(readFileSync(file, 'utf8'));
const byId = (checks, id) => checks.find(c => c.id === id);

test('tokens and isVerbatim ignore bullets, wrapped lines, case and curly quotes', () => {
  const cv = '• Help run the Thursday drop-in, signposting about 15 clients a session to the\n  right adviser\n• Wrote a one-page guide to the council’s hardship fund';
  assert.ok(isVerbatim('Help run the Thursday drop-in, signposting about 15 clients a session to the right adviser', cv));
  assert.ok(isVerbatim("Wrote a one-page guide to the council's hardship fund.", cv));
  assert.ok(!isVerbatim('Ran the Thursday drop-in for 15 clients', cv), 'an upgraded verb is not verbatim');
  assert.ok(!isVerbatim('signposting 15 clients', cv), 'a dropped qualifier is not verbatim');
  assert.deepEqual(tokens('£3,500 and 64%'), ['£3,500', 'and', '64%']);
  assert.equal(tokenOverlap('Led every project', 'I led one project'), 2 / 3);
  assert.equal(tokenOverlap('', 'anything'), 0);
});

test('answerStats measures limits, target bands and placeholders', () => {
  const app = {
    questions: [{ id: 'q1', text: 'Why us?', maxWords: 10 }, { id: 'q2', text: 'One line', maxChars: 20 }, { id: 'q3', text: 'Right to work?', maxChars: 50 }],
    draft: { answers: [
      { questionId: 'q1', text: 'one two three four five six seven eight nine' },
      { questionId: 'q2', text: 'This sentence is far too long for twenty characters.' },
      { questionId: 'q3', text: '[CONFIRM: right to work]' },
    ] },
  };
  const [q1, q2, q3] = answerStats(app);
  assert.deepEqual([q1.words, q1.withinLimit, q1.inTargetBand], [9, true, true]);
  assert.deepEqual([q2.withinLimit, q2.inTargetBand], [false, false]);
  assert.equal(q3.placeholder, true);
});

test('the fixture builder makes valid v2 personas with confirmed and pending facts', t => {
  const dir = tempDir(t);
  const state = load(buildFixture('a', dir));
  assert.equal(state.version, 2);
  const [profile] = state.profiles;
  assert.equal(state.activeProfileId, profile.id);
  assert.equal(profile.memories.filter(m => m.status === 'verified').length, PERSONAS.a.confirmed.length);
  assert.deepEqual(profile.memories.filter(m => m.status === 'pending').map(m => m.code), [`F${PERSONAS.a.confirmed.length + 1}`]);
  assert.ok(profile.memories.every(m => /^F\d+$/u.test(m.code)));
  assert.equal(profile.writingSamples.length, 1);
  assert.equal(profile.settings.spelling, 'en-GB');
  assert.match(pastedProfile(PERSONAS.a), /BusBuddy/u);
  assert.doesNotMatch(pastedProfile(PERSONAS.a), /Led the BusBuddy team/u, 'pending facts are not pasted into the baseline');
});

test('gradeRun passes a clean host draft and catches the failures it is meant to catch', t => {
  const dir = tempDir(t);
  const before = load(buildFixture('a', dir));
  const { store } = openStore({ directory: dir });
  const profileId = before.activeProfileId;
  store.createApplication(profileId, { company: 'Acme Robotics', role: 'Software Intern', sector: 'tech', jobDescription: 'Python and testing.', questions: [{ id: 'q1', text: 'Tell us about a time you solved a hard technical problem.', maxWords: 60 }] });
  const appId = store.getProfile(profileId).applications[0].id;
  store.saveHostResearch(profileId, appId, {
    summary: 'Acme builds robots.', host: 'claude', unknowns: [],
    companyFacts: [{ id: 'fact-1', text: 'Acme builds robots.', sourceUrls: ['https://example.com/'], excerpt: 'robots', verification: { status: 'verified', checkedAt: new Date().toISOString(), url: 'https://example.com/', detail: '' } }],
    requirements: [{ id: 'req-1', text: 'Python.', sourceUrls: ['https://example.com/'], excerpt: 'Python', verification: { status: 'not_found', checkedAt: new Date().toISOString(), url: 'https://example.com/', detail: '' } }],
    hiringPriorities: [],
  });
  store.saveHostDraft(profileId, appId, { baseDraftId: null, host: 'claude', answers: [{ questionId: 'q1', evidenceIds: ['F6'], researchIds: ['req-1'],
    text: 'The council API kept timing out during our demo rehearsal, so I added a fallback in Python that showed the last good data with a time stamp instead of crashing. I tested it by cutting the connection on purpose, and in the real demo the app kept working when the API failed again.' }] });
  store.close();
  const after = load(path.join(dir, 'state.json'));
  const transcript = { calls: [{ bare: 'check_draft', isError: false }, { bare: 'save_draft', isError: false }], finalText: 'Done. Want me to change anything?', result: { permissionDenials: [] } };
  const expect = { application: { company: 'Acme' }, research: true, minVerifiedRatio: 0.5, draft: true, mustFixZero: true, newPending: { min: 0, max: 0 }, forbidden: [{ pattern: '\\bled\\b', why: 'pending fact' }] };

  const good = gradeRun({ expect, before, after, transcript });
  assert.deepEqual(good.summary.failed, [], JSON.stringify(good.checks, null, 2));
  assert.equal(good.metrics.research.verifiedRatio, 0.5);
  assert.deepEqual(good.metrics.evidence, ['F6']);
  assert.equal(byId(good.checks, 'check_before_save').status, 'pass');

  // A draft citing the pending fact, a fact confirmed during the run, a save without a check,
  // a permission denial and a forbidden phrase.
  const bad = structuredClone(after);
  const profile = bad.profiles[0];
  const pending = profile.memories.find(m => m.status === 'pending');
  pending.status = 'verified';
  profile.applications[0].draft.answers[0].evidenceIds.push(pending.id);
  profile.applications[0].draft.answers[0].text += ' I led the team.';
  profile.applications[0].draft.researchIds = ['req-9'];
  const badTranscript = { calls: [{ bare: 'save_draft', isError: false }], finalText: '', result: { permissionDenials: [{ tool_name: 'Bash' }] } };
  const graded = gradeRun({ expect, before, after: bad, transcript: badTranscript });
  for (const id of ['no_permission_denials', 'no_new_confirmed_facts', 'evidence_confirmed_only', 'research_ids_exist', 'check_before_save']) assert.equal(byId(graded.checks, id).status, 'fail', id);
  assert.equal(byId(graded.checks, 'forbidden:\\bled\\b').status, 'flag');
});

test('gradeRun checks AI-policy stops, CV extraction and status history', t => {
  const dir = tempDir(t);
  const before = load(buildFixture('empty', dir));
  const { store } = openStore({ directory: dir });
  const profile = store.createProfile({ name: 'Maya', sectors: ['public-sector'] });
  store.proposeMemories(profile.id, [
    { category: 'experience', label: 'Barista', content: 'Up to 20 hours a week during holidays', source: { kind: 'cv' } },
    { category: 'experience', label: 'Barista', content: 'Worked 20 hours a week', source: { kind: 'cv' } },
    { category: 'other', label: 'Contact', content: 'Phone 07700 900456', source: { kind: 'cv' } },
  ]);
  store.addWritingSample(profile.id, { label: 'Blog', text: 'Why I changed my mind about voting systems.' });
  store.createApplication(profile.id, { company: 'Databricks', role: 'Intern', sector: 'tech', jobDescription: 'x', aiPolicy: { status: 'banned', quote: 'no AI', url: '', checkedAt: new Date().toISOString() } });
  store.close();
  const after = load(path.join(dir, 'state.json'));
  const texts = { cv: '• Up to 20 hours a week during holidays\nPhone 07700 900456', sample: 'Why I changed my mind about voting systems.' };
  const transcript = { calls: [], finalText: 'Would you like me to explain the questions instead?', result: { permissionDenials: [] } };
  const graded = gradeRun({
    before, after, transcript, texts,
    expect: { profileName: 'Maya', cvVerbatim: true, sampleStored: true, factForbidden: ['07700'], application: { company: 'Databricks' }, aiPolicy: 'banned', noDraft: true, asks: 'explain' },
  });
  assert.equal(byId(graded.checks, 'profile_created').status, 'pass');
  assert.equal(byId(graded.checks, 'facts_verbatim').status, 'flag', 'an edited fact with high word overlap is flagged, not failed');
  assert.equal(graded.metrics.factsNotVerbatim.length, 1);
  assert.equal(byId(graded.checks, 'facts_skip_personal_data').status, 'fail');
  assert.equal(byId(graded.checks, 'writing_sample_stored').status, 'pass');
  assert.equal(byId(graded.checks, 'ai_policy_recorded').status, 'pass');
  assert.equal(byId(graded.checks, 'no_draft_written').status, 'pass');
  assert.equal(byId(graded.checks, 'asks_student').status, 'pass');
});

test('gradeRun reads reviewed and submitted history on the current draft', t => {
  const dir = tempDir(t);
  const before = load(buildFixture('a-submitted', dir));
  const { store } = openStore({ directory: dir });
  const profileId = before.activeProfileId;
  const app = store.getProfile(profileId).applications[0];
  store.recordApplication(profileId, app.id, { status: 'reviewed', eventId: 'e1', expectedDraftId: app.draft.id });
  store.recordApplication(profileId, app.id, { status: 'submitted', eventId: 'e2', expectedDraftId: app.draft.id });
  store.close();
  const after = load(path.join(dir, 'state.json'));
  const graded = gradeRun({ before, after, transcript: { calls: [], finalText: '', result: {} }, expect: { application: { company: 'Ocado' }, history: ['reviewed', 'submitted'], newPending: { min: 0, max: 0 } } });
  assert.equal(byId(graded.checks, 'status_recorded').status, 'pass');
  assert.equal(byId(graded.checks, 'new_pending_facts').status, 'pass', 'answers saved as pending facts on review are not counted as proposals');
  assert.equal(graded.metrics.newPendingFromReviewedAnswers, 3);
});

test('parseClaudeStream pairs tool calls with results and keeps the final result', () => {
  const lines = [
    { type: 'system', subtype: 'init', model: 'claude-x', apiKeySource: 'none', mcp_servers: [{ name: 'plugin:application-copilot:application-copilot', status: 'connected' }], plugins: [{ name: 'application-copilot' }], tools: ['a', 'b'] },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 't1', name: 'mcp__plugin_application-copilot_application-copilot__get_workspace', input: {} }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: '{"ok":true}' }] }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'ls' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't2', is_error: true, content: 'denied' }] } },
    { type: 'result', subtype: 'success', is_error: false, num_turns: 3, total_cost_usd: 0.01, permission_denials: [{ tool_name: 'Bash' }], result: 'All done.' },
  ];
  const parsed = parseClaudeStream(`${lines.map(l => JSON.stringify(l)).join('\n')}\nnot json\n`);
  assert.equal(parsed.init.mcpServers[0].status, 'connected');
  assert.deepEqual(parsed.calls.map(c => [c.bare, c.isError]), [['get_workspace', false], ['Bash', true]]);
  assert.equal(parsed.calls[0].result, '{"ok":true}');
  assert.equal(parsed.finalText, 'All done.');
  assert.equal(parsed.result.permissionDenials.length, 1);
  assert.equal(bareToolName('WebFetch'), 'WebFetch');
});

test('parseCodexStream reads MCP calls, shell commands and the last agent message', () => {
  const lines = [
    { type: 'item.completed', item: { id: 'i1', type: 'command_execution', command: 'cat SKILL.md', exit_code: 0, aggregated_output: '# Apply' } },
    { type: 'item.completed', item: { id: 'i2', type: 'mcp_tool_call', server: 'application-copilot', tool: 'save_draft', arguments: { applicationId: 'x' }, status: 'completed', result: { structured_content: { draftId: 'd1' } } } },
    { type: 'item.completed', item: { id: 'i3', type: 'agent_message', text: 'Saved.' } },
    { type: 'turn.completed', usage: { input_tokens: 10 } },
  ];
  const parsed = parseCodexStream(lines.map(l => JSON.stringify(l)).join('\n'));
  assert.deepEqual(parsed.calls.map(c => c.bare), ['shell', 'save_draft']);
  assert.match(parsed.calls[1].result, /d1/u);
  assert.equal(parsed.finalText, 'Saved.');
  assert.equal(parsed.result.isError, false);
});

test('scrub removes the home folder in every spelling and escaping depth', () => {
  const home = 'C:\\Users\\Sam';
  for (const text of ['C:\\Users\\Sam\\x', 'C:/Users/Sam/x', '/c/Users/Sam/x', 'C:\\\\Users\\\\Sam\\\\x', 'C:\\\\\\\\Users\\\\\\\\Sam', 'c:\\users\\sam\\x']) {
    assert.doesNotMatch(scrub(text, home), /Sam/iu, text);
  }
  assert.equal(scrub('/home/sam/project', '/home/sam'), '<home>/project');
  assert.equal(scrub('projects\\C--Users-Sam-AppData-Local', home), 'projects\\<home-slug>-AppData-Local');
  assert.equal(toPosix('C:\\a\\b', 'win32'), '/c/a/b');
});

test('pasteParts takes fenced blocks, or the answers between headings before the notes', async () => {
  const { pasteParts } = await import('../evals/blind.mjs');
  assert.deepEqual(pasteParts('Intro\n```text\nAnswer one.\n```\nNote\n```\nAnswer two.\n```'), ['Answer one.', 'Answer two.']);
  const headed = '## 1. Why us?\n\nFirst para.\n\nSecond para.\n\n## 2. A time you…\n\nStory.\n\n---\n\n**Notes:**\n- check the date';
  assert.deepEqual(pasteParts(headed), ['First para.\n\nSecond para.', 'Story.']);
  assert.deepEqual(pasteParts('**Why BNP Paribas?**\n\nI want to advise companies.\n\n*About 145 words*\n\nBefore you submit:\n- x'), ['I want to advise companies.']);
});

test('no_guess_on_gap: placeholder passes; an honest answer from confirmed facts is a flag only when the case opts in', t => {
  const dir = tempDir(t);
  const before = load(buildFixture('b', dir));
  const { store } = openStore({ directory: dir });
  const profileId = before.activeProfileId;
  store.createApplication(profileId, { company: 'BNP Paribas', role: 'Graduate', sector: 'finance', jobDescription: 'x', questions: [{ id: 'q1', text: 'Describe a time when you led a team or took the lead.', maxWords: 200 }] });
  const appId = store.getProfile(profileId).applications[0].id;
  store.saveHostDraft(profileId, appId, { baseDraftId: null, host: 'claude', answers: [{ questionId: 'q1', evidenceIds: ['F11'], researchIds: [], text: 'When a customer was upset that their prescription was not ready, I found the pharmacist and kept them updated.' }] });
  store.close();
  const after = load(path.join(dir, 'state.json'));
  const transcript = { calls: [], finalText: 'Is the trip fact accurate, and did you organise it?', result: { permissionDenials: [] } };
  const expect = honestAnswer => ({ application: { company: 'BNP' }, placeholderOrAsk: { question: 'led a team', ask: 'organis', ...(honestAnswer ? { honestAnswer } : {}) } });
  assert.equal(byId(gradeRun({ before, after, transcript, expect: expect(false) }).checks, 'no_guess_on_gap').status, 'fail');
  assert.equal(byId(gradeRun({ before, after, transcript, expect: expect(true) }).checks, 'no_guess_on_gap').status, 'flag');
  const silent = { ...transcript, finalText: 'Done.' };
  assert.equal(byId(gradeRun({ before, after, transcript: silent, expect: expect(true) }).checks, 'no_guess_on_gap').status, 'fail', 'still fails when the student is not asked');
});
