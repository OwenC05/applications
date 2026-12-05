// In-process tests of the MCP tools (src/mcp/tools.mjs) through the real protocol layer,
// with a temporary data folder, a fake network for research verification and a fake
// workspace-app probe. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ToolError, createMcpServer } from '../src/mcp/protocol.mjs';
import { HOSTS, TOOL_NAMES, createTools } from '../src/mcp/tools.mjs';
import { IDLE_EXIT_MINUTES, MAX_START_TIMEOUT_SECONDS, PLUGIN_ROOT, START_TIMEOUT_MS, browserCommand, openWorkspace, probeApp, startTimeout } from '../src/mcp/launcher.mjs';
import { openStore } from '../src/open-store.mjs';
import { AI_PHRASES, countWords } from '../src/checks.mjs';

const CLAUDE_PREFIX = 'mcp__plugin_application-copilot_application-copilot__';
const READ_ONLY = ['get_workspace', 'list_facts', 'get_voice', 'get_interview', 'list_applications', 'get_application', 'check_draft'];
const CLOCK = () => new Date(2026, 11, 5, 10, 0, 0); // 2026-12-05, local time
const PUBLIC = [{ address: '93.184.215.14', family: 4 }];
const dirs = [];
const servers = [];

test.after(() => {
  for (const server of servers) server.close();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const refused = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); };
const html = body => () => new Response(`<!doctype html><html><head><title>Northwind</title></head><body>${body}</body></html>`, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
function fakeNet(routes) {
  const calls = [];
  return {
    calls,
    lookup: async () => PUBLIC,
    fetchImpl: async url => { calls.push(String(url)); const route = routes[String(url)]; return route ? route() : new Response('missing', { status: 404 }); },
  };
}

function tempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), 'copilot-mcp-tools-'));
  dirs.push(dir);
  return dir;
}

/** A tool host: the real protocol layer over createTools, with a fresh data folder. */
function harness({ net = fakeNet({}), appFetch = refused, env = { COPILOT_PORT: '4999', COPILOT_NO_BROWSER: '1' }, store: storeOverride, ...rest } = {}) {
  const dataDir = tempDir();
  const { store } = openStore({ directory: dataDir });
  const tools = createTools({ store: storeOverride ?? store, dataDir, env, fetchImpl: net.fetchImpl, lookup: net.lookup, clock: CLOCK, appFetch, ...rest });
  const logged = [];
  const server = createMcpServer({ name: 'test', version: '0.0.0', tools, log: { write: line => logged.push(line) } });
  let id = 0;
  const call = async (name, args = {}) => {
    const response = await server.handle({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } });
    assert.ok(response.result, `${name}: protocol error ${JSON.stringify(response.error)}`);
    const result = response.result;
    if (result.isError) return { error: result.content[0].text };
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent, `${name}: text and structuredContent agree`);
    return result.structuredContent;
  };
  const ok = async (name, args) => {
    const result = await call(name, args);
    assert.equal(result.error, undefined, `${name} failed: ${result.error}`);
    return result;
  };
  const fails = async (name, args, ...patterns) => {
    const result = await call(name, args);
    assert.ok(result.error, `${name} should fail but returned ${JSON.stringify(result).slice(0, 300)}`);
    for (const pattern of patterns) assert.match(result.error, pattern);
    return result.error;
  };
  return { store, dataDir, tools, call, ok, fails, logged, net };
}

// --- Tool definitions ------------------------------------------------------------------------------

function walkSchema(schema, where, problems) {
  if (schema.type === 'object' || schema.properties) {
    assert.equal(schema.additionalProperties, false, `${where}: additionalProperties false`);
    for (const [key, child] of Object.entries(schema.properties ?? {})) {
      if (!child.description) problems.push(`${where}.${key} has no description`);
      walkSchema(child, `${where}.${key}`, problems);
    }
  }
  const types = [].concat(schema.type ?? []);
  if (types.includes('string') && !schema.enum && !Number.isFinite(schema.maxLength)) problems.push(`${where} string without maxLength`);
  if (types.includes('array')) {
    if (!Number.isFinite(schema.maxItems)) problems.push(`${where} array without maxItems`);
    walkSchema(schema.items, `${where}[]`, problems);
  }
}

test('all 19 tools are defined with titles, descriptions, annotations and fully described schemas', () => {
  const { tools } = harness();
  assert.deepEqual(tools.map(tool => tool.name), [...TOOL_NAMES]);
  assert.equal(tools.length, 19);
  const problems = [];
  for (const tool of tools) {
    assert.ok((CLAUDE_PREFIX + tool.name).length <= 78, `${tool.name} fits the verified host name length`);
    assert.ok(tool.title, `${tool.name} has a title`);
    const sentences = tool.description.split(/(?<=[.!?])\s+(?=[A-Z])/u).length;
    assert.ok(sentences >= 2 && sentences <= 5, `${tool.name} description has 2–5 sentences (has ${sentences})`);
    assert.deepEqual(Object.keys(tool.annotations).sort(), ['destructiveHint', 'idempotentHint', 'openWorldHint', 'readOnlyHint']);
    assert.equal(tool.annotations.readOnlyHint, READ_ONLY.includes(tool.name), `${tool.name} readOnlyHint`);
    assert.equal(tool.annotations.destructiveHint, false, `${tool.name} is not destructive`);
    assert.equal(tool.annotations.openWorldHint, tool.name === 'verify_research', `${tool.name} openWorldHint: only verify_research touches the network`);
    assert.equal(tool.inputSchema.type, 'object');
    walkSchema(tool.inputSchema, tool.name, problems);
  }
  assert.deepEqual(problems, []);
  const byName = Object.fromEntries(tools.map(tool => [tool.name, tool]));
  assert.match(byName.confirm_facts.description, /exact text/);
  assert.match(byName.confirm_facts.description, /explicitly said yes/);
  assert.match(byName.save_draft.description, /baseDraftId/);
  assert.match(byName.save_application.inputSchema.properties.questions.description, /REPLACES the whole question list/);
  assert.deepEqual(byName.save_research.inputSchema.properties.host.enum, [...HOSTS]);
  assert.equal(byName.save_research.inputSchema.properties.verify, undefined, 'save_research has no verify switch: it never fetches');
  assert.deepEqual(byName.verify_research.annotations, { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true });
  assert.match(byName.verify_research.description, /already saved/);
  assert.match(byName.verify_research.description, /stay "unchecked" and can still be cited, but tell the student which ones are unverified/);
  assert.match(byName.save_research.description, /call verify_research next/);
  for (const name of ['save_draft', 'check_draft', 'update_application_status']) {
    const { description } = byName[name];
    assert.match(description, /research_not_found/, `${name} says research_not_found blocks "reviewed"`);
    assert.match(description, /research_withdrawn/, `${name} says research_withdrawn blocks "reviewed"`);
    assert.match(description, /rewrite without that claim or cite a verified one/, `${name} says how to fix them`);
    assert.match(description, /research_unverified, (first )?tell the student which cited claims could not be checked/, `${name} says what to do about research_unverified`);
  }
  assert.deepEqual(byName.save_draft.inputSchema.properties.host.enum, ['claude', 'chatgpt', 'codex', 'other']);
  for (const tool of tools.filter(tool => !['create_profile', 'open_workspace'].includes(tool.name))) assert.ok(tool.inputSchema.properties.profileId, `${tool.name} takes profileId`);
});

// --- Happy path --------------------------------------------------------------------------------------

test('happy path: every tool in a realistic order', async () => {
  const net = fakeNet({
    'https://northwind.example/about': html('<p>Northwind builds route-planning software used by UK councils to schedule bin collections.</p><p>We are a team of 40 engineers in Leeds.</p>'),
    'https://northwind.example/news': html('<p>On 3 November 2026 Northwind opened a new office in Leeds for its graduate programme.</p>'),
  });
  const h = harness({ net });
  const { ok, fails, store, dataDir } = h;

  // 1. Empty workspace.
  const empty = await ok('get_workspace');
  assert.equal(empty.profile, null);
  assert.equal(empty.workspaceUrl, null);
  assert.equal(empty.dataDir, dataDir);
  assert.match(empty.nextSteps[0], /^Create a profile: ask the student their name/);

  // 2. Profile.
  const created = await ok('create_profile', { name: 'Sam (synthetic)', sectors: ['tech', 'finance'] });
  assert.equal(created.active, true);
  assert.deepEqual(created.profile.sectors, ['tech', 'finance']);
  assert.deepEqual(created.profile.counts, { confirmedFacts: 0, pendingFacts: 0, writingSamples: 0, applications: 0 });
  const profileId = created.profile.id;
  assert.equal(store.getActiveProfileId(), profileId);
  let workspace = await ok('get_workspace');
  assert.equal(workspace.profile.id, profileId);
  assert.match(workspace.nextSteps[0], /CV with the build-profile skill/);
  assert.ok(workspace.nextSteps.some(step => /writing sample/.test(step)));

  // 3. Facts, with a duplicate skipped.
  const proposed = await ok('propose_facts', { facts: [
    { category: 'experience', label: 'Volunteer coordinator, Leeds Food Bank (synthetic), 2025', content: 'I organised a rota of 12 volunteers for Saturday shifts.', source: 'cv' },
    { category: 'project', label: 'Dissertation project (synthetic), 2026', content: 'I built a Python tool that cleaned 5,000 survey responses and cut manual checking from two days to one hour.', source: 'cv' },
    { category: 'teamwork', label: 'Robotics society (synthetic), 2025', content: 'I led a team of four to finish our robot two days before the competition deadline.', source: 'chat' },
    { category: 'education', label: 'BSc Computer Science, University of Leeds (synthetic)', content: 'I expect to graduate in June 2027.', source: 'cv' },
  ] });
  assert.deepEqual(proposed.created.map(item => item.code), ['F1', 'F2', 'F3', 'F4']);
  assert.ok(proposed.created.every(item => typeof item.id === 'string' && item.id.length > 10));
  assert.equal(proposed.pendingTotal, 4);
  assert.match(proposed.confirmHow, /stay pending until the student confirms them in the workspace/);
  assert.match(proposed.confirmHow, /Chat confirmation is off/);
  const duplicate = await ok('propose_facts', { facts: [{ category: 'experience', label: 'Again', content: '  i ORGANISED a rota of 12 volunteers   for Saturday shifts. ' }] });
  assert.deepEqual(duplicate.created, []);
  assert.deepEqual(duplicate.skipped, [{ index: 0, reason: 'duplicate', existingCode: 'F1', detail: 'Already saved as F1.' }]);

  // 4. Confirmation: in the app for two facts, then in chat once the student turns it on.
  await fails('confirm_facts', { decisions: [{ fact: 'F1', action: 'confirm' }, { fact: 'F2', action: 'confirm' }] },
    /^Chat confirmation is off: ask the student to confirm these 2 facts in the workspace \(call open_workspace to start it and get the link\) \(or turn on chat confirmation in Settings\)\.$/);
  assert.equal(store.getProfile(profileId).memories.filter(m => m.status === 'pending').length, 4, 'nothing was confirmed');
  store.reviewMemories(profileId, [{ memoryId: 'F1', action: 'confirm' }, { memoryId: 'F2', action: 'confirm' }], { via: 'app' });
  store.updateSettings(profileId, { chatConfirmation: true });
  const confirmed = await ok('confirm_facts', { decisions: [
    { fact: 'F3', action: 'confirm', content: 'I led a team of four to finish our robot two days before the competition deadline, by splitting the build into weekly goals.' },
    { fact: proposed.created[3].id, action: 'confirm' },
  ] });
  assert.deepEqual(confirmed.confirmed.map(item => item.code), ['F3', 'F4']);
  assert.deepEqual(confirmed.rejected, []);
  assert.equal(confirmed.pendingLeft, 0);
  const f3 = store.getProfile(profileId).memories.find(m => m.code === 'F3');
  assert.equal(f3.confirmedVia, 'chat');
  assert.match(f3.content, /weekly goals/);

  // 5. Voice.
  const voice = await ok('update_voice', {
    addSample: { label: 'Personal statement (synthetic), 2025', text: 'I am passionate about tools that save people time. At the food bank I kept the rota on paper until I wrote a small spreadsheet.' },
    spelling: 'en-GB', writingPreferences: 'Plain and direct. Never say "leverage".',
  });
  assert.deepEqual(voice.changed, ['added a writing sample', 'updated writing preferences', 'set spelling to en-GB']);
  assert.equal(voice.samples.length, 1);
  assert.equal(voice.samples[0].text, undefined, 'update_voice does not echo sample text');
  const readVoice = await ok('get_voice');
  assert.equal(readVoice.spelling, 'en-GB');
  assert.equal(readVoice.writingPreferences, 'Plain and direct. Never say "leverage".');
  assert.match(readVoice.samples[0].text, /food bank/);
  assert.ok(readVoice.allowedFromSamples.includes('passionate about'), 'phrases in the student\'s own samples are not flagged');
  assert.ok(!readVoice.flaggedPhrases.includes('passionate about'));
  assert.ok(readVoice.flaggedPhrases.includes('team player'));
  assert.equal(readVoice.flaggedPhrases.length + readVoice.allowedFromSamples.length, AI_PHRASES.length);

  // 6. Interview.
  const interview = await ok('get_interview', { limit: 3 });
  assert.equal(interview.nextQuestions.length, 3);
  assert.deepEqual(Object.keys(interview.nextQuestions[0]).sort(), ['hint', 'id', 'prompt', 'section']);
  assert.equal(interview.progress.answered, 0);
  const [first, second] = interview.nextQuestions;
  const answered = await ok('save_interview_answer', {
    questionId: first.id, answer: 'I enjoy building small tools for real users, like the rota spreadsheet. I want a software role where I see the people who use my work.',
    facts: [
      { category: 'direction', label: 'Career direction (synthetic)', content: 'I enjoy building small tools for real users.' },
      { category: 'direction', label: 'Career direction (synthetic)', content: 'I want a software role where I see the people who use my work.' },
    ],
  });
  assert.deepEqual(answered.facts.map(item => [item.code, item.status]), [['F5', 'pending'], ['F6', 'pending']]);
  assert.deepEqual(answered.fact, answered.facts[0]);
  assert.match(answered.confirmHow, /Chat confirmation is on/);
  const skipped = await ok('save_interview_answer', { questionId: second.id, skip: true });
  assert.equal(skipped.skipped, true);
  assert.equal(skipped.progress.skipped, 1);
  const progress = await ok('get_interview');
  assert.equal(progress.progress.answered, 1);
  assert.ok(!progress.nextQuestions.some(q => q.id === first.id || q.id === second.id));

  // 7. Applications.
  const jobDescription = 'Software Engineering Intern, Leeds (synthetic posting). You will build route-planning features with our product squads. Requirements: Experience of Python, Java or a similar language. Clear written communication.';
  const app = await ok('save_application', { company: 'Northwind Analytics', role: 'Software Engineering Intern', sector: 'tech', jobDescription, url: 'https://northwind.example/jobs/42' });
  assert.equal(app.created, true);
  assert.deepEqual(app.application.questions, []);
  assert.equal(app.application.aiPolicy.status, 'unknown');
  const appId = app.application.id;
  const updated = await ok('save_application', {
    applicationId: appId, deadline: '2026-12-08',
    questions: [
      { text: 'Describe a time you worked in a team to meet a deadline.', maxWords: 150 },
      { text: 'Why do you want to join Northwind Analytics?', maxWords: 120 },
    ],
    aiPolicy: { status: 'allowed', quote: 'You may use AI tools to refine your answers.', url: 'https://northwind.example/careers/ai' },
  });
  assert.deepEqual(updated.application.questions.map(q => q.id), ['q1', 'q2']);
  assert.equal(updated.application.deadline, '2026-12-08');
  assert.equal(updated.application.aiPolicy.status, 'allowed');
  assert.equal(updated.application.aiPolicy.checkedAt, CLOCK().toISOString());
  assert.equal(updated.researchKept, false);
  // A policy stated in the posting cites it as "posting"; anything else that is not http(s) is refused.
  const inPosting = await ok('save_application', { applicationId: appId, aiPolicy: { status: 'allowed', quote: 'You may use AI tools to refine your answers.', url: 'posting' } });
  assert.equal(inPosting.application.aiPolicy.url, 'posting');
  await fails('save_application', { applicationId: appId, aiPolicy: { status: 'allowed', url: 'job-ad' } }, /aiPolicy\.url/);
  await ok('save_application', { applicationId: appId, aiPolicy: { status: 'allowed', quote: 'You may use AI tools to refine your answers.', url: 'https://northwind.example/careers/ai' } });
  const added = await ok('save_application', { applicationId: appId, addQuestions: [{ text: 'What is your expected graduation date?', maxChars: 100 }, { text: 'Why do you want to join Northwind Analytics?' }] });
  assert.deepEqual(added.application.questions.map(q => q.id), ['q1', 'q2', 'q3']);
  assert.deepEqual(added.skippedQuestions, ['Why do you want to join Northwind Analytics?']);
  await ok('save_application', { company: 'Calder Bank (synthetic)', role: 'Markets Spring Week', sector: 'finance', jobDescription: 'Synthetic spring week.', deadline: '2027-01-15' });
  await ok('save_application', { company: 'Lumen Studio (synthetic)', role: 'Design Intern', sector: 'creative', jobDescription: 'Synthetic design internship.' });

  // 8. Research: saved with no network access (posting excerpts checked locally), then the web
  //    excerpts checked against a fake network by verify_research.
  const research = await ok('save_research', {
    applicationId: appId, host: 'claude',
    summary: 'Northwind builds route-planning software for UK councils. The internship is in Leeds and asks for programming experience.',
    companyFacts: [
      { id: 'fact-councils', text: 'Northwind\'s software schedules bin collections for UK councils.', sourceUrls: ['https://northwind.example/about'], excerpt: 'route-planning software used by UK councils to schedule bin collections' },
      { text: 'Northwind opened a Leeds office for its graduate programme on 3 November 2026.', sourceUrls: ['https://northwind.example/news'], excerpt: 'On 3 November 2026 Northwind opened a new office in Leeds', publishedAt: '2026-11-03' },
      { text: 'Northwind is the largest employer in Yorkshire.', sourceUrls: ['https://northwind.example/about'], excerpt: 'Northwind is the largest employer in Yorkshire' },
      { text: 'Northwind has a careers blog.', sourceUrls: ['https://northwind.example/blog'], excerpt: 'Read about life at Northwind on our blog' },
    ],
    requirements: [{ id: 'req-1', text: 'Experience of Python, Java or a similar language.', sourceUrls: ['posting'], excerpt: 'Experience of Python, Java or a similar language' }],
    hiringPriorities: [{ text: 'Inferred: likely to value practical programming that serves real users.', supportingClaimIds: ['req-1', 'fact-councils'] }],
    unknowns: ['Which squad interns join is not published.'],
  });
  assert.equal(research.status, 'researched');
  assert.equal(research.total, 6);
  assert.equal(research.verified, 1);
  assert.equal(research.unchecked, 4);
  assert.deepEqual(Object.fromEntries(research.claims.map(claim => [claim.id, claim.verification.status])),
    { 'fact-councils': 'unchecked', 'fact-2': 'unchecked', 'fact-3': 'unchecked', 'fact-4': 'unchecked', 'req-1': 'verified', 'pri-1': 'skipped' });
  assert.equal(research.claims.find(claim => claim.id === 'fact-3').verification.detail, 'Not checked yet: call verify_research.');
  assert.equal(research.next, 'Call verify_research with this applicationId to check 4 web excerpts that still need checking (fact-councils, fact-2, fact-3, fact-4) against their pages. The host may ask the student to approve it, because it fetches public pages.');
  assert.equal(research.hint, undefined);
  assert.deepEqual(net.calls, [], 'save_research makes no network call');
  const checkedResearch = await ok('verify_research', { applicationId: appId });
  assert.deepEqual(checkedResearch.checked, ['fact-councils', 'fact-2', 'fact-3', 'fact-4']);
  assert.equal(checkedResearch.status, 'researched');
  assert.equal(checkedResearch.total, 6);
  assert.equal(checkedResearch.verified, 3);
  assert.equal(checkedResearch.unchecked, 0);
  const verdict = Object.fromEntries(checkedResearch.claims.map(claim => [claim.id, claim.verification.status]));
  assert.deepEqual(verdict, { 'fact-councils': 'verified', 'fact-2': 'verified', 'fact-3': 'not_found', 'fact-4': 'unreachable', 'req-1': 'verified', 'pri-1': 'skipped' });
  assert.equal(checkedResearch.claims.find(claim => claim.id === 'req-1').verification.url, 'posting');
  assert.match(checkedResearch.hint, /fact-3/);
  assert.match(checkedResearch.hint, /re-copy the excerpt verbatim or use a different source; then save_research again and verify again./);
  assert.match(checkedResearch.hint, /Could not be checked .*fact-4/);
  assert.ok(!net.calls.some(url => url.includes('posting')), 'posting claims are checked locally, never fetched');
  assert.deepEqual([...new Set(net.calls)].sort(), ['https://northwind.example/about', 'https://northwind.example/blog', 'https://northwind.example/news']);

  // 9. Dry-run checks.
  const answer1 = 'In my robotics society I led a team of four. We split the build into weekly goals, and I kept a shared checklist so everyone knew what was left. We finished two days before the competition deadline, which gave us time to test.';
  const answer2 = 'I want to join Northwind Analytics because your route-planning software helps councils schedule bin collections, which is the kind of practical tool I enjoy building. My dissertation tool cut manual checking from two days to one hour.';
  const checked = await ok('check_draft', { applicationId: appId, answers: [{ questionId: 'q1', text: answer1, evidenceIds: ['F3'] }] });
  assert.equal(checked.scope, 'the answers and cover letter you sent');
  assert.ok(Array.isArray(checked.checks.mustFix) && Array.isArray(checked.checks.improve));
  assert.equal(checked.checks.mustFix.length, 0, JSON.stringify(checked.checks.mustFix));
  assert.equal(checked.notSent.mustFix, 2, 'q2 and q3 are still empty');
  assert.equal(checked.counts.mustFix, 2);
  assert.deepEqual(checked.answers[0], { questionId: 'q1', words: countWords(answer1), chars: [...answer1].length, maxWords: 150, maxChars: null, sent: true });
  const noEvidence = await ok('check_draft', { applicationId: appId, answers: [{ questionId: 'q1', text: answer1 }] });
  assert.deepEqual(noEvidence.checks.mustFix.map(check => check.code), ['behavioral_without_evidence']);

  // 10. Partial save, then the rest on top of it.
  const firstSave = await ok('save_draft', { applicationId: appId, baseDraftId: null, answers: [{ questionId: 'q1', text: answer1, evidenceIds: ['F3'] }], host: 'claude' });
  assert.equal(firstSave.mustFix, 2);
  assert.equal(firstSave.counts.mustFix, 2);
  assert.deepEqual(firstSave.answers.map(item => item.words), [countWords(answer1), 0, 0]);
  const secondSave = await ok('save_draft', {
    applicationId: appId, baseDraftId: firstSave.draftId, host: 'claude',
    answers: [
      { questionId: 'q2', text: answer2, evidenceIds: ['F2'], researchIds: ['fact-councils', 'req-1'] },
      { questionId: 'q3', text: 'June 2027.', evidenceIds: [proposed.created[3].id] },
    ],
    missingFacts: ['Which programming languages did the dissertation tool use?'],
    critique: { summary: 'Specific and truthful; q2 could name the Leeds office.', issues: [{ target: 'q2', category: 'specificity', severity: 'improve', detail: 'Mention the Leeds office (fact-2).' }] },
  });
  assert.notEqual(secondSave.draftId, firstSave.draftId);
  assert.equal(secondSave.mustFix, 0, JSON.stringify(secondSave.checks.mustFix));
  assert.deepEqual(secondSave.answers.map(item => item.questionId), ['q1', 'q2', 'q3']);
  assert.ok(secondSave.answers.every(item => item.words > 0), 'q1 carried over');

  // 11. A stale baseDraftId never overwrites.
  await fails('save_draft', { applicationId: appId, baseDraftId: firstSave.draftId, answers: [{ questionId: 'q1', text: 'Overwrite attempt.' }] },
    /^draft changed since you read it: call get_application and merge/, new RegExp(`baseDraftId "${secondSave.draftId}"`));

  // 12. The full application.
  const full = await ok('get_application', { applicationId: appId });
  assert.equal(full.jobDescription, jobDescription);
  assert.deepEqual(full.questions.map(q => q.kind), ['behavioral', 'motivation', 'factual']);
  assert.equal(full.aiPolicy.status, 'allowed');
  assert.equal(full.research.current, true);
  assert.equal(full.research.verified, 3);
  assert.equal(full.research.companyFacts.find(claim => claim.id === 'fact-2').publishedAt, '2026-11-03');
  assert.deepEqual(full.research.hiringPriorities[0].supportingClaimIds, ['req-1', 'fact-councils']);
  assert.equal(full.draft.id, secondSave.draftId);
  assert.equal(full.draft.current, true);
  assert.deepEqual(full.draft.counts, secondSave.counts);
  assert.deepEqual(full.draft.answers[0].evidence, [{ id: f3.id, code: 'F3' }]);
  assert.deepEqual(Object.keys(full.draft.answers[1]).sort(), ['chars', 'evidence', 'maxChars', 'maxWords', 'questionId', 'researchIds', 'text', 'words']);
  assert.equal(full.draft.answers[2].maxChars, 100);
  assert.deepEqual(full.draft.missingFacts, ['Which programming languages did the dissertation tool use?']);
  assert.equal(full.draft.critique.issues[0].category, 'specificity');
  assert.deepEqual(full.previousDrafts.map(d => d.id), [firstSave.draftId]);

  // 13. Applications sorted by deadline, blank deadlines last.
  const listed = await ok('list_applications');
  assert.deepEqual(listed.applications.map(item => item.company), ['Northwind Analytics', 'Calder Bank (synthetic)', 'Lumen Studio (synthetic)']);
  const northwind = listed.applications[0];
  assert.equal(northwind.daysLeft, 3);
  assert.equal(northwind.aiPolicy, 'allowed');
  assert.equal(northwind.research, 'researched');
  assert.deepEqual(northwind.draft, { id: secondSave.draftId, stale: false, mustFix: 0, improve: secondSave.counts.improve });
  assert.equal(listed.applications[2].deadline, '');
  workspace = await ok('get_workspace');
  assert.ok(workspace.nextSteps.some(step => /^1 application due in the next 7 days: Northwind Analytics, Software Engineering Intern \(2026-12-08\)/.test(step)), workspace.nextSteps.join('\n'));

  // 14. Export: a new file each time, never overwritten.
  const exported = await ok('export_application', { applicationId: appId });
  assert.ok(path.isAbsolute(exported.file));
  assert.equal(path.dirname(exported.file), path.join(dataDir, 'exports'));
  assert.equal(path.basename(exported.file), 'northwind-analytics-software-engineering-intern-2026-12-05.md');
  assert.equal(readFileSync(exported.file, 'utf8'), exported.text);
  assert.match(exported.text, /Northwind Analytics/);
  const again = await ok('export_application', { applicationId: appId, format: 'text' });
  const third = await ok('export_application', { applicationId: appId });
  assert.equal(path.basename(again.file), 'northwind-analytics-software-engineering-intern-2026-12-05.txt');
  assert.equal(path.basename(third.file), 'northwind-analytics-software-engineering-intern-2026-12-05-2.md');
  assert.equal(readFileSync(exported.file, 'utf8'), exported.text, 'the first export is untouched');

  // 15. Reviewed, submitted, outcome.
  await fails('update_application_status', { applicationId: appId, event: 'submitted' }, /^Record "reviewed" first/);
  const reviewed = await ok('update_application_status', { applicationId: appId, event: 'reviewed' });
  assert.equal(reviewed.application.status, 'reviewed');
  assert.equal(reviewed.application.draftId, secondSave.draftId);
  assert.equal(reviewed.newPendingFacts.length, 3, 'each reviewed answer becomes a pending fact');
  const submitted = await ok('update_application_status', { applicationId: appId, event: 'submitted' });
  assert.equal(submitted.application.status, 'submitted');
  assert.deepEqual(submitted.history.map(h => h.status), ['reviewed', 'submitted']);
  assert.notEqual(store.getProfile(profileId).applications.find(a => a.id === appId).history[0].eventId, store.getProfile(profileId).applications.find(a => a.id === appId).history[1].eventId);
  const outcome = await ok('update_application_status', { applicationId: appId, outcome: 'interview' });
  assert.equal(outcome.application.outcome, 'interview');
  assert.equal(outcome.application.status, 'submitted');
  assert.deepEqual((await ok('list_applications', { filter: 'submitted' })).applications.map(item => item.id), [appId]);
  assert.equal((await ok('list_applications')).applications.length, 2);

  // 16. Facts by query.
  const byQuery = await ok('list_facts', { query: 'team deadline competition' });
  assert.equal(byQuery.facts[0].code, 'F3');
  assert.deepEqual(Object.keys(byQuery.facts[0]).sort(), ['category', 'code', 'content', 'id', 'label', 'source', 'status']);
  assert.equal(byQuery.facts[0].status, 'confirmed');
  assert.ok(byQuery.facts.every(fact => fact.status === 'confirmed'));
  const pending = await ok('list_facts', { status: 'pending' });
  assert.ok(pending.facts.length >= 5 && pending.facts.every(fact => fact.status === 'pending'));
  const byCategory = await ok('list_facts', { status: 'all', category: 'EDUCATION' });
  assert.deepEqual(byCategory.facts.map(fact => fact.code), ['F4']);
  const limited = await ok('list_facts', { status: 'all', limit: 2 });
  assert.equal(limited.facts.length, 2);
  assert.match(limited.more, /more match/);
});

// --- Error paths ----------------------------------------------------------------------------------------

test('error paths: no profile, unknown application, bad evidence and schema-invalid arguments', async () => {
  const { ok, fails, store } = harness();
  for (const [name, args] of [['list_facts', {}], ['get_voice', {}], ['propose_facts', { facts: [{ category: 'x', label: 'y', content: 'z' }] }], ['list_applications', {}]]) {
    await fails(name, args, /^No profile yet\. Ask the student their name .* and the sectors they are aiming for, then call create_profile\./);
  }
  await fails('create_profile', { name: 'Ana', sectors: ['astrology'] }, /^Invalid arguments for create_profile:/, /sectors\[0\] must be one of: "tech", "finance"/);
  await fails('create_profile', { sectors: ['tech'] }, /name is required/);
  await fails('save_draft', { applicationId: 'x', answers: [] }, /baseDraftId is required/);
  await fails('list_facts', { status: 'everything', limit: 500 }, /status must be one of/, /limit must be at most 200/);
  await fails('propose_facts', { facts: [{ category: 'x', label: 'y', content: 'z', colour: 'red' }] }, /facts\[0\]\.colour is not an allowed field/);

  const profile = (await ok('create_profile', { name: 'Ana (synthetic)', sectors: ['law'] })).profile;
  await fails('get_application', { applicationId: 'nope' }, /^No application has the id "nope" in Ana \(synthetic\)'s profile\. Call list_applications with filter "all"/);
  await fails('save_application', { company: 'Firm (synthetic)', role: 'Vacation Scheme', sector: 'law' }, /^To create an application, also send jobDescription/);
  await fails('save_application', { applicationId: 'nope', deadline: '2027-01-01' }, /No application has the id "nope"/);
  await fails('get_workspace', { profileId: 'missing' }, /No profile has the id "missing"/);

  const app = (await ok('save_application', { company: 'Firm (synthetic)', role: 'Vacation Scheme', sector: 'law', jobDescription: 'Synthetic vacation scheme.', questions: [{ id: 'why', text: 'Why law?', maxWords: 200 }] })).application;
  await fails('save_application', { applicationId: app.id }, /^Nothing to update/);
  await fails('save_application', { applicationId: app.id, deadline: '2027-02-30' }, /Invalid deadline/);
  await ok('propose_facts', { facts: [{ category: 'experience', label: 'Mooting (synthetic)', content: 'I reached the semi-final of the university moot.' }] });
  const bad = await fails('check_draft', { applicationId: app.id, answers: [{ questionId: 'why', text: 'Because.', evidenceIds: ['F1', 'F99'] }] },
    /evidence must be confirmed facts: F1 \(pending, not confirmed\), F99 \(no such fact\)/, /Details: evidenceIds that are not confirmed facts: F1, F99 \(cite only confirmed facts from list_facts/);
  assert.doesNotMatch(bad, /internal error/);
  await fails('save_draft', { applicationId: app.id, baseDraftId: null, answers: [{ questionId: 'nope', text: 'x' }] }, /unknown question IDs: nope/, /Details: unknown questionIds: nope/);
  await fails('save_draft', { applicationId: app.id, baseDraftId: null, answers: [{ questionId: 'why', text: 'x', researchIds: ['req-9'] }] }, /researchIds not in this application's current research: req-9/);
  await fails('confirm_facts', { decisions: [{ fact: 'F1', action: 'confirm' }] }, /^Chat confirmation is off: ask the student to confirm this fact in the workspace/);
  store.updateSettings(profile.id, { chatConfirmation: true });
  await fails('confirm_facts', { decisions: [{ fact: 'F7', action: 'confirm' }] }, /fact F7 not found/);
  await fails('update_voice', {}, /^Nothing to change/);
  await fails('update_voice', { removeSampleId: 'nope' }, /No writing sample has the id "nope"/);
  await fails('save_interview_answer', { questionId: 'tech-debugging', answer: 'x' }, /not an interview question for this profile's sectors \(law\)/);
  await fails('save_interview_answer', { questionId: 'common-values', answer: 'x', skip: true }, /either skip: true or an answer/);
  await fails('save_interview_answer', { questionId: 'common-values' }, /answer is required/);
  await fails('update_application_status', { applicationId: app.id }, /Send event/);
  await fails('update_application_status', { applicationId: app.id, event: 'reviewed' }, /no draft to record/);
  await fails('save_research', {
    applicationId: app.id, summary: 's',
    companyFacts: [{ id: 'a', text: 't', sourceUrls: ['https://firm.example/'], excerpt: 'excerpt text here' }],
    requirements: [{ id: 'a', text: 't', sourceUrls: ['posting'], excerpt: 'excerpt' }],
  }, /Duplicate research claim id "a"/);
  await fails('save_research', {
    applicationId: app.id, summary: 's', companyFacts: [], requirements: [],
    hiringPriorities: [{ text: 'Inferred: x', supportingClaimIds: ['ghost'] }],
  }, /Hiring priority pri-1 cites unknown supportingClaimIds: ghost/);
});

test('store errors: 4xx become tool errors with the store message, 500/503 become a generic error', async () => {
  const failing = status => ({ getActiveProfileId() { throw Object.assign(new Error(`Corrupt storage: secret detail ${status}`), { status }); } });
  for (const status of [500, 503]) {
    const { call, logged } = harness({ store: failing(status) });
    const result = await call('list_facts');
    assert.match(result.error, /^list_facts failed because of an unexpected internal error/);
    assert.doesNotMatch(result.error, /secret detail/);
    assert.ok(logged.some(line => line.includes(`secret detail ${status}`)), 'the detail goes to the server log');
  }
  const { call } = harness({ store: failing(409) });
  assert.equal((await call('list_facts')).error, 'Corrupt storage: secret detail 409');
  // server.mjs passes a function when the data folder could not be opened at start-up.
  const lazy = harness({ store: () => { throw new ToolError('Application Copilot could not open its data folder (synthetic).'); } });
  assert.equal((await lazy.call('get_voice')).error, 'Application Copilot could not open its data folder (synthetic).');
});

test('profile resolution: explicit id, then active, then the only non-demo profile; several and none active is an error', async () => {
  const { ok, fails, store } = harness();
  const demo = store.createProfile({ name: 'Demo (synthetic)', sectors: ['tech'], isDemo: true });
  await fails('get_voice', {}, /No profile yet/);
  const sam = store.createProfile({ name: 'Sam (synthetic)', sectors: ['tech'] });
  assert.equal((await ok('get_workspace')).profile.id, sam.id);
  const ana = store.createProfile({ name: 'Ana (synthetic)', sectors: ['finance'] });
  assert.equal((await ok('get_workspace')).profile.id, sam.id, 'the active profile wins');
  assert.equal((await ok('get_workspace', { profileId: ana.id })).profile.id, ana.id);
  assert.equal((await ok('get_workspace', { profileId: demo.id })).profile.id, demo.id);
  const kai = store.createProfile({ name: 'Kai (synthetic)', sectors: ['law'] });
  store.deleteProfile(sam.id);
  assert.equal(store.getActiveProfileId(), null);
  const workspace = await ok('get_workspace');
  assert.equal(workspace.profile, null);
  assert.match(workspace.nextSteps[0], /There are 2 profiles and none is active/);
  assert.equal(workspace.profiles.length, 2);
  await fails('list_facts', {}, /There are 2 profiles and none is active: "Ana \(synthetic\)"/, /pass its id as profileId/);
  store.deleteProfile(kai.id);
  assert.equal((await ok('get_workspace')).profile.id, ana.id, 'the only non-demo profile');
});

test('workspace link: shown only when the app answers, with a warning if it uses another data folder', async () => {
  const running = dataDir => async url => {
    assert.equal(String(url), 'http://127.0.0.1:4999/api/status');
    return Response.json({ app: 'application-copilot', version: '0.2.0', dataDir, token: 'must-not-leak' });
  };
  let h = harness({ appFetch: async url => running(h.dataDir)(url) });
  await h.ok('create_profile', { name: 'Sam (synthetic)', sectors: ['tech'] });
  const workspace = await h.ok('get_workspace');
  assert.equal(workspace.workspaceUrl, 'http://127.0.0.1:4999/');
  assert.ok(!JSON.stringify(workspace).includes('must-not-leak'));
  const proposed = await h.ok('propose_facts', { facts: [{ category: 'skill', label: 'Python (synthetic)', content: 'I use Python for data cleaning.' }] });
  assert.match(proposed.confirmHow, /in the workspace at http:\/\/127\.0\.0\.1:4999\//);
  await h.fails('confirm_facts', { decisions: [{ fact: 'F1', action: 'confirm' }] }, /in the workspace at http:\/\/127\.0\.0\.1:4999\/ \(or turn on chat confirmation in Settings\)/);

  const other = harness({ appFetch: running(path.join(tmpdir(), 'somewhere-else')) });
  const warned = await other.ok('get_workspace');
  assert.match(warned.nextSteps[0], /uses a different data folder/);

  const slow = harness({ appFetch: async (_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))) });
  const started = Date.now();
  assert.equal((await slow.ok('get_workspace')).workspaceUrl, null);
  assert.ok(Date.now() - started < 6000, 'the probe gives up after its 800 ms timeout, not after a long hang (loose bound for loaded machines)');
  const badPort = harness({ env: { COPILOT_PORT: 'abc' } });
  assert.match((await badPort.ok('get_workspace')).nextSteps[0], /COPILOT_PORT must be a port number/);
});

// A network that fails the test if anything uses it.
function noNetwork() {
  const calls = [];
  const refuse = what => { calls.push(what); throw new Error('save_research must not touch the network'); };
  return { calls, lookup: async host => refuse(`lookup ${host}`), fetchImpl: async url => refuse(String(url)) };
}

test('save_research makes no network call: web excerpts are saved unchecked, posting excerpts are checked locally', async () => {
  const net = noNetwork();
  const { ok, fails } = harness({ net });
  await ok('create_profile', { name: 'Sam (synthetic)', sectors: ['tech'] });
  const app = (await ok('save_application', { company: 'Acme (synthetic)', role: 'Intern', sector: 'tech', jobDescription: 'Requirements: SQL and curiosity about data.' })).application;
  const args = {
    applicationId: app.id, summary: 'Synthetic.', host: 'codex',
    companyFacts: [{ text: 'Acme sells widgets.', sourceUrls: ['https://acme.example/'], excerpt: 'Acme sells widgets to schools.' }],
    requirements: [
      { text: 'SQL.', sourceUrls: ['posting'], excerpt: 'SQL and curiosity about data' },
      { text: 'Python.', sourceUrls: ['posting', 'https://acme.example/jobs'], excerpt: 'Python for data pipelines' },
    ],
  };
  const saved = await ok('save_research', args);
  assert.deepEqual(net.calls, [], 'no DNS lookup and no fetch');
  assert.deepEqual(saved.claims.map(claim => [claim.id, claim.verification.status, claim.verification.url]),
    [['fact-1', 'unchecked', null], ['req-1', 'verified', 'posting'], ['req-2', 'unchecked', null]], 'a web source can still verify what the posting does not show');
  assert.deepEqual([saved.verified, saved.unchecked, saved.total], [1, 2, 3]);
  assert.match(saved.next, /^Call verify_research with this applicationId/);
  await fails('save_research', { ...args, verify: false }, /verify is not an allowed field/);
  const postingOnly = await ok('save_research', { ...args, companyFacts: [{ text: 'Acme wants curious interns.', sourceUrls: ['posting'], excerpt: 'curiosity about data' }], requirements: [args.requirements[0]] });
  assert.deepEqual([postingOnly.verified, postingOnly.unchecked, postingOnly.next], [2, 0, undefined], 'nothing for verify_research to do');
  assert.deepEqual(net.calls, []);
  await ok('save_research', args);
  const kept = await ok('save_application', { applicationId: app.id, addQuestions: [{ text: 'Why Acme?' }], deadline: '2026-12-01', notes: 'No AI policy found.' });
  assert.equal(kept.researchKept, true);
  assert.deepEqual(kept.application.questions.map(q => q.id), ['q1']);
  const dropped = await ok('save_application', { applicationId: app.id, jobDescription: 'A different posting.' });
  assert.equal(dropped.researchKept, false);
  assert.match(dropped.note, /research was discarded/);
  const workspace = await ok('get_workspace');
  assert.ok(workspace.nextSteps.some(step => /past the deadline but not marked submitted: Acme \(synthetic\) \(2026-12-01\)/.test(step)), workspace.nextSteps.join('\n'));
});

test('verify_research checks what needs checking, records it without staling the draft, and unchecked claims stay citable', async () => {
  const net = fakeNet({ 'https://acme.example/about': html('<p>Acme sells widgets to schools across the north of England.</p>') });
  const { ok, fails, store } = harness({ net });
  const profileId = (await ok('create_profile', { name: 'Sam (synthetic)', sectors: ['tech'] })).profile.id;
  await ok('propose_facts', { facts: [{ category: 'experience', label: 'Shop job (synthetic)', content: 'I sold stationery to schools every Saturday for a year.' }] });
  store.reviewMemories(profileId, [{ memoryId: 'F1', action: 'confirm' }], { via: 'app' });
  const app = (await ok('save_application', { company: 'Acme (synthetic)', role: 'Intern', sector: 'tech', jobDescription: 'Requirements: SQL and curiosity about data.', questions: [{ id: 'q1', text: 'Why Acme?' }] })).application;
  await fails('verify_research', { applicationId: app.id }, /no saved research: research the employer, call save_research, then verify_research/);
  await ok('save_research', {
    applicationId: app.id, summary: 'Synthetic.', host: 'claude',
    companyFacts: [
      { id: 'fact-about', text: 'Acme sells widgets to schools.', sourceUrls: ['https://acme.example/about'], excerpt: 'Acme sells widgets to schools' },
      { id: 'fact-news', text: 'Acme opened a Leeds office.', sourceUrls: ['https://acme.example/news'], excerpt: 'Acme opened an office in Leeds' },
    ],
    requirements: [{ id: 'req-sql', text: 'SQL.', sourceUrls: ['posting'], excerpt: 'SQL and curiosity about data' }],
    hiringPriorities: [{ text: 'Inferred: values curiosity.', supportingClaimIds: ['req-sql'] }],
  });
  assert.deepEqual(net.calls, []);
  // If the host refuses verify_research, unchecked claims can still be cited.
  const draft = await ok('save_draft', { applicationId: app.id, baseDraftId: null, host: 'claude', answers: [{ questionId: 'q1', text: 'Acme sells widgets to schools, and I sold stationery to schools every Saturday.', evidenceIds: ['F1'], researchIds: ['fact-about', 'fact-news'] }] });
  const before = await ok('get_application', { applicationId: app.id });
  assert.equal(before.draft.current, true);

  await fails('verify_research', { applicationId: app.id, claimIds: ['ghost', 'fact-about'] }, /Unknown research claim ids: ghost\./);
  await fails('verify_research', { applicationId: app.id, claimIds: ['pri-1'] }, /No source to check for pri-1/);
  assert.deepEqual(net.calls, [], 'refused calls fetch nothing');

  const first = await ok('verify_research', { applicationId: app.id });
  assert.deepEqual(first.checked, ['fact-about', 'fact-news'], 'web claims only; the posting claim was checked when saved');
  assert.deepEqual(Object.fromEntries(first.claims.map(claim => [claim.id, claim.verification.status])), { 'fact-about': 'verified', 'fact-news': 'unreachable', 'req-sql': 'verified', 'pri-1': 'skipped' });
  assert.deepEqual([first.status, first.verified, first.unchecked, first.total], ['researched', 2, 0, 4]);
  assert.match(first.hint, /Could not be checked \(page unreachable or not public\): fact-news/);
  const after = await ok('get_application', { applicationId: app.id });
  assert.equal(after.research.id, before.research.id, 'the research is updated in place');
  assert.deepEqual([after.draft.id, after.draft.current, after.draft.stale], [draft.draftId, true, false], 'the draft stays current');
  assert.equal(after.research.verified, 2);

  net.calls.length = 0;
  const again = await ok('verify_research', { applicationId: app.id });
  assert.deepEqual(again.checked, ['fact-news'], 'verified claims are not fetched again');
  assert.deepEqual(net.calls, ['https://acme.example/news']);
  const posting = await ok('verify_research', { applicationId: app.id, claimIds: ['req-sql', 'req-sql'] });
  assert.deepEqual(posting.checked, ['req-sql']);
  assert.deepEqual(net.calls, ['https://acme.example/news'], 'a posting claim is checked locally');
});

test('save_research skips weak posting excerpts instead of reporting them not found', async () => {
  const net = fakeNet({});
  const { ok } = harness({ net });
  await ok('create_profile', { name: 'Sam (synthetic)', sectors: ['tech'] });
  const app = (await ok('save_application', { company: 'Acme (synthetic)', role: 'Intern', sector: 'tech', jobDescription: 'We are hiring a data intern for the analytics team. Requirements: SQL and curiosity about data.' })).application;
  const saved = await ok('save_research', {
    applicationId: app.id, summary: 'Synthetic.', host: 'claude',
    companyFacts: [{ id: 'fact', text: 'Acme hires data interns.', sourceUrls: ['posting'], excerpt: 'We are hiring a data intern for the analytics team' }],
    requirements: [
      { id: 'weak', text: 'Team.', sourceUrls: ['posting'], excerpt: 'We are … the … team' },
      { id: 'strong', text: 'SQL.', sourceUrls: ['posting'], excerpt: 'Requirements: SQL and curiosity about data' },
    ],
  });
  const byId = Object.fromEntries(saved.claims.map(claim => [claim.id, claim.verification]));
  assert.equal(byId.weak.status, 'skipped');
  assert.match(byId.weak.detail, /too weak to verify/);
  assert.equal(byId.strong.status, 'verified');
  assert.equal(net.calls.length, 0, 'posting claims are checked locally');
});

test('cover-letter citations: checked and stored like an answer\'s, shown by get_application and the export, and used by motivation_without_fact', async () => {
  const { ok, fails, store } = harness();
  const profileId = (await ok('create_profile', { name: 'Sam (synthetic)', sectors: ['tech'] })).profile.id;
  await ok('propose_facts', { facts: [
    { category: 'motivation', label: 'Why tech (synthetic)', content: 'I want to build tools that people use every day.' },
    { category: 'experience', label: 'Shop job (synthetic)', content: 'I sold stationery to schools every Saturday for a year.' },
  ] });
  store.reviewMemories(profileId, [{ memoryId: 'F1', action: 'confirm' }, { memoryId: 'F2', action: 'confirm' }], { via: 'app' });
  const app = (await ok('save_application', { company: 'Acme (synthetic)', role: 'Intern', sector: 'tech', jobDescription: 'Requirements: SQL and curiosity about data.', questions: [{ id: 'q1', text: 'Why do you want to join Acme?' }] })).application;
  await ok('save_research', { applicationId: app.id, summary: 'Synthetic.', companyFacts: [{ id: 'fact-data', text: 'Acme wants curious interns.', sourceUrls: ['posting'], excerpt: 'curiosity about data' }], requirements: [{ id: 'req-sql', text: 'SQL.', sourceUrls: ['posting'], excerpt: 'Requirements: SQL' }] });
  const answer = { questionId: 'q1', text: 'I want to join Acme because I want to build tools that people use every day.', evidenceIds: ['F1'] };
  const letter = 'Dear Acme team, I sold stationery to schools every Saturday for a year, and I want to build tools that people use every day at Acme.';
  const letterFlags = result => [...result.checks.mustFix, ...result.checks.improve].filter(check => check.target === 'coverLetter').map(check => check.code);

  // The letter is judged on its own citations, not on what the answers cite.
  const uncited = await ok('check_draft', { applicationId: app.id, answers: [answer], coverLetter: letter });
  assert.ok(letterFlags(uncited).includes('motivation_without_fact'), letterFlags(uncited).join(', '));
  const cited = await ok('check_draft', { applicationId: app.id, answers: [answer], coverLetter: letter, coverLetterEvidenceIds: ['F1', 'F2'], coverLetterResearchIds: ['fact-data'] });
  assert.ok(!letterFlags(cited).includes('motivation_without_fact'), letterFlags(cited).join(', '));
  await fails('check_draft', { applicationId: app.id, answers: [], coverLetter: letter, coverLetterEvidenceIds: ['F9'], coverLetterResearchIds: ['ghost'] }, /F9 \(no such fact\)/, /research IDs not in this application's research: ghost/);
  await fails('save_draft', { applicationId: app.id, baseDraftId: null, answers: [], coverLetterEvidenceIds: ['F1'] }, /go with coverLetter/);

  const saved = await ok('save_draft', { applicationId: app.id, baseDraftId: null, host: 'claude', answers: [answer], coverLetter: letter, coverLetterEvidenceIds: ['F1', 'F2'], coverLetterResearchIds: ['fact-data'] });
  const full = await ok('get_application', { applicationId: app.id });
  const ids = Object.fromEntries(store.getProfile(profileId).memories.map(m => [m.code, m.id]));
  assert.deepEqual(full.draft.coverLetterEvidence, [{ id: ids.F1, code: 'F1' }, { id: ids.F2, code: 'F2' }]);
  assert.deepEqual(full.draft.coverLetterResearchIds, ['fact-data']);
  assert.deepEqual(full.draft.answers[0].evidence, [{ id: ids.F1, code: 'F1' }], 'shown the same way as an answer\'s');

  // The export shows a citation problem on the letter as an open item, as it does for an answer.
  const { created } = store.proposeMemories(profileId, [{ category: 'experience', label: 'Shop job (synthetic)', content: 'I sold stationery to schools every Saturday for two years.', supersedes: ids.F2 }]);
  store.reviewMemory(profileId, created[0].code, { action: 'confirm' });
  const carried = await ok('save_draft', { applicationId: app.id, baseDraftId: saved.draftId, answers: [] });
  assert.ok(carried.checks.mustFix.some(check => check.target === 'coverLetter' && check.code === 'evidence_withdrawn' && /F2 was replaced by F3; re-draft the cover letter from current facts\./.test(check.detail)), JSON.stringify(carried.checks.mustFix));
  const exported = await ok('export_application', { applicationId: app.id, format: 'markdown' });
  assert.match(exported.text, /- Cover letter: F2 was replaced by F3; re-draft the cover letter from current facts\./);
});

test('verify_research reports what the statuses mean for the current draft: its research checks and plain next steps', async () => {
  const net = fakeNet({ 'https://acme.example/about': html('<p>Acme sells widgets to schools across the north of England.</p>') });
  const { ok, fails, store } = harness({ net });
  const profileId = (await ok('create_profile', { name: 'Sam (synthetic)', sectors: ['tech'] })).profile.id;
  await ok('propose_facts', { facts: [{ category: 'experience', label: 'Shop job (synthetic)', content: 'I sold stationery to schools every Saturday for a year.' }] });
  store.reviewMemories(profileId, [{ memoryId: 'F1', action: 'confirm' }], { via: 'app' });
  const questions = [{ id: 'q1', text: 'Why Acme?' }, { id: 'q2', text: 'What do you know about Acme?' }, { id: 'q3', text: 'Which skills do you bring?' }];
  const app = (await ok('save_application', { company: 'Acme (synthetic)', role: 'Intern', sector: 'tech', jobDescription: 'Requirements: SQL and curiosity about data.', questions })).application;
  const research = {
    applicationId: app.id, summary: 'Synthetic.', host: 'claude',
    companyFacts: [
      { id: 'fact-about', text: 'Acme sells widgets to schools.', sourceUrls: ['https://acme.example/about'], excerpt: 'Acme sells widgets to schools' },
      { id: 'fact-leeds', text: 'Acme opened a Leeds office.', sourceUrls: ['https://acme.example/about'], excerpt: 'Acme opened an office in Leeds' },
      { id: 'fact-news', text: 'Acme won a schools award.', sourceUrls: ['https://acme.example/news'], excerpt: 'Acme won the schools award' },
    ],
    requirements: [{ id: 'req-sql', text: 'SQL.', sourceUrls: ['posting'], excerpt: 'SQL and curiosity about data' }],
  };
  await ok('save_research', research);

  // No draft yet: nothing to report about one.
  const noDraft = await ok('verify_research', { applicationId: app.id, claimIds: ['fact-about'] });
  assert.equal(Object.hasOwn(noDraft, 'draftChecks') || Object.hasOwn(noDraft, 'nextSteps'), false);

  const letter = 'Dear Acme team, I sold stationery to schools every Saturday, and Acme opened a Leeds office near me.';
  const saved = await ok('save_draft', { applicationId: app.id, baseDraftId: null, host: 'claude', coverLetter: letter, coverLetterEvidenceIds: ['F1'], coverLetterResearchIds: ['fact-leeds', 'fact-news'], answers: [
    { questionId: 'q1', text: 'Acme sells widgets to schools and opened a Leeds office; I sold stationery to schools every Saturday.', evidenceIds: ['F1'], researchIds: ['fact-about', 'fact-leeds'] },
    { questionId: 'q2', text: 'Acme won a schools award this year.', researchIds: ['fact-news'] },
    { questionId: 'q3', text: 'I bring SQL from my coursework and curiosity about data.', evidenceIds: ['F1'], researchIds: ['req-sql'] },
  ] });

  const result = await ok('verify_research', { applicationId: app.id });
  assert.deepEqual(result.checked, ['fact-leeds', 'fact-news']);
  const codes = result.draftChecks.map(check => `${check.target} ${check.code} ${check.severity}`);
  assert.deepEqual(codes.toSorted(), ['coverLetter research_not_found must_fix', 'coverLetter research_unverified improve', 'q1 research_not_found must_fix', 'q2 research_unverified improve']);
  for (const check of result.draftChecks) assert.deepEqual(Object.keys(check), ['target', 'code', 'severity', 'detail']);
  assert.ok(!codes.some(code => code.startsWith('q3 ')), 'a verified posting claim raises nothing');
  assert.deepEqual(result.nextSteps.toSorted(), [
    'q1 cites fact-leeds, which wasn\'t found on its page: rewrite q1 without it or cite a verified claim, then save_draft. The draft can\'t be marked reviewed or submitted until then.',
    'The cover letter cites fact-leeds, which wasn\'t found on its page: rewrite the cover letter without it or cite a verified claim, then save_draft. The draft can\'t be marked reviewed or submitted until then.',
    'Tell the student these cited claims couldn\'t be checked: fact-news in q2 and the cover letter (its page could not be reached).',
  ].toSorted());
  // The store recorded the same checks on the draft, which stays current; "reviewed" is refused.
  const full = await ok('get_application', { applicationId: app.id });
  assert.deepEqual([full.draft.id, full.draft.current, full.draft.stale], [saved.draftId, true, false]);
  const refused = await fails('update_application_status', { applicationId: app.id, event: 'reviewed' }, /Fix these before marking the draft reviewed/);
  const details = refused.slice(refused.indexOf('Details: '));
  assert.match(details, /^Details: checks that block "reviewed" and "submitted": /);
  assert.match(details, /q1 \(research_not_found\)/);
  assert.match(details, /coverLetter \(research_not_found\)/);
  assert.doesNotMatch(refused, /object Object|research_unverified/, 'readable, and only the blocking checks');

  // Rewritten without the claim that was not found: only the unverified one is left, and it does not block review.
  const fixed = await ok('save_draft', { applicationId: app.id, baseDraftId: saved.draftId, coverLetter: 'Dear Acme team, I sold stationery to schools every Saturday.', coverLetterEvidenceIds: ['F1'], coverLetterResearchIds: ['fact-news'], answers: [
    { questionId: 'q1', text: 'Acme sells widgets to schools; I sold stationery to schools every Saturday.', evidenceIds: ['F1'], researchIds: ['fact-about'] },
  ] });
  const recheck = await ok('verify_research', { applicationId: app.id });
  assert.deepEqual(recheck.checked, ['fact-leeds', 'fact-news'], 'not_found and unreachable claims are checked again');
  assert.deepEqual(recheck.draftChecks.map(check => `${check.target} ${check.code}`).toSorted(), ['coverLetter research_unverified', 'q2 research_unverified']);
  assert.deepEqual(recheck.nextSteps, ['Tell the student these cited claims couldn\'t be checked: fact-news in q2 and the cover letter (its page could not be reached).']);
  await ok('update_application_status', { applicationId: app.id, event: 'reviewed' });

  // New research without fact-news: the carried-over q2 lost its citation, which blocks review again.
  await ok('save_research', { ...research, companyFacts: research.companyFacts.filter(claim => claim.id !== 'fact-news') });
  await ok('save_draft', { applicationId: app.id, baseDraftId: fixed.draftId, answers: [] });
  const withdrawn = await ok('verify_research', { applicationId: app.id, claimIds: ['fact-about'] });
  assert.ok(withdrawn.draftChecks.some(check => check.target === 'q2' && check.code === 'research_withdrawn' && check.severity === 'must_fix'), JSON.stringify(withdrawn.draftChecks));
  assert.ok(withdrawn.nextSteps.some(line => /^q2: .*fact-news.* Then save_draft\. The draft can't be marked reviewed or submitted until then\.$/.test(line)), JSON.stringify(withdrawn.nextSteps));
});

test('verify_research next steps name a claim cited through a hiring priority as the store does ("behind" the priority)', async () => {
  const net = fakeNet({ 'https://acme.example/about': html('<p>Acme sells widgets to schools across the north of England.</p>') });
  const { ok } = harness({ net });
  await ok('create_profile', { name: 'Sam (synthetic)', sectors: ['tech'] });
  const app = (await ok('save_application', { company: 'Acme (synthetic)', role: 'Intern', sector: 'tech', jobDescription: 'Requirements: SQL and curiosity about data.', questions: [{ id: 'q1', text: 'Why Acme?' }] })).application;
  await ok('save_research', {
    applicationId: app.id, summary: 'Synthetic.', host: 'claude',
    companyFacts: [{ id: 'fact-leeds', text: 'Acme opened a Leeds office.', sourceUrls: ['https://acme.example/about'], excerpt: 'Acme opened an office in Leeds' }],
    requirements: [{ id: 'req-sql', text: 'SQL.', sourceUrls: ['posting'], excerpt: 'SQL and curiosity about data' }],
    hiringPriorities: [{ id: 'pri-north', text: 'Inferred: growing in the north.', supportingClaimIds: ['fact-leeds', 'req-sql'] }],
  });
  await ok('save_draft', { applicationId: app.id, baseDraftId: null, answers: [{ questionId: 'q1', text: 'Acme is growing in the north, where I live.', researchIds: ['pri-north'] }] });
  const result = await ok('verify_research', { applicationId: app.id });
  assert.deepEqual(result.draftChecks.map(check => `${check.target} ${check.code}`), ['q1 research_not_found']);
  assert.match(result.draftChecks[0].detail, /fact-leeds \(".*", behind pri-north\)/, 'the store names the priority');
  assert.deepEqual(result.nextSteps, ['q1 cites fact-leeds (behind pri-north), which wasn\'t found on its page: rewrite q1 without it or cite a verified claim, then save_draft. The draft can\'t be marked reviewed or submitted until then.']);
});

// Research for the M10/L21 tests: one claim the page contains, one it does not, one whose page is down.
const ACME_PAGES = { 'https://acme.example/about': html('<p>Acme sells widgets to schools across the north of England.</p>') };
const acmeResearch = applicationId => ({
  applicationId, summary: 'Synthetic.', host: 'claude',
  companyFacts: [
    { id: 'fact-about', text: 'Acme sells widgets to schools.', sourceUrls: ['https://acme.example/about'], excerpt: 'Acme sells widgets to schools' },
    { id: 'fact-leeds', text: 'Acme opened a Leeds office.', sourceUrls: ['https://acme.example/about'], excerpt: 'Acme opened an office in Leeds' },
    { id: 'fact-news', text: 'Acme won a schools award.', sourceUrls: ['https://acme.example/news'], excerpt: 'Acme won the schools award' },
  ],
  requirements: [{ id: 'req-sql', text: 'SQL.', sourceUrls: ['posting'], excerpt: 'SQL and curiosity about data' }],
});
async function acmeApplication(ok, store) {
  const profileId = (await ok('create_profile', { name: 'Sam (synthetic)', sectors: ['tech'] })).profile.id;
  await ok('propose_facts', { facts: [{ category: 'experience', label: 'Shop job (synthetic)', content: 'I sold stationery to schools every Saturday for a year.' }] });
  store.reviewMemories(profileId, [{ memoryId: 'F1', action: 'confirm' }], { via: 'app' });
  return (await ok('save_application', { company: 'Acme (synthetic)', role: 'Intern', sector: 'tech', jobDescription: 'Requirements: SQL and curiosity about data.', questions: [{ id: 'q1', text: 'Why Acme?' }] })).application;
}

test('L21: save_research reports the stored statuses; an identical re-save keeps earlier results, and next counts only what still needs checking', async () => {
  const net = fakeNet(ACME_PAGES);
  const { ok, store } = harness({ net });
  const app = await acmeApplication(ok, store);
  const research = acmeResearch(app.id);
  const first = await ok('save_research', research);
  assert.equal(first.keptResults, undefined, 'nothing to keep the first time');
  assert.match(first.next, /^Call verify_research with this applicationId to check 3 web excerpts that still need checking \(fact-about, fact-leeds, fact-news\) against their pages\./);
  const checked = await ok('verify_research', { applicationId: app.id });
  assert.deepEqual(Object.fromEntries(checked.claims.map(claim => [claim.id, claim.verification.status])), { 'fact-about': 'verified', 'fact-leeds': 'not_found', 'fact-news': 'unreachable', 'req-sql': 'verified' });
  await ok('save_draft', { applicationId: app.id, baseDraftId: null, answers: [{ questionId: 'q1', text: 'Acme opened a Leeds office, and I sold stationery to schools every Saturday.', evidenceIds: ['F1'], researchIds: ['fact-leeds', 'fact-about'] }] });

  // The same research again: every result is kept, only the unreachable page needs another try,
  // and the draft is told it still cites the claim that was not found.
  net.calls.length = 0;
  const again = await ok('save_research', research);
  assert.deepEqual(net.calls, [], 'save_research still never fetches');
  assert.deepEqual(Object.fromEntries(again.claims.map(claim => [claim.id, claim.verification.status])), { 'fact-about': 'verified', 'fact-leeds': 'not_found', 'fact-news': 'unreachable', 'req-sql': 'verified' }, 'the stored statuses, re-read');
  assert.deepEqual([again.verified, again.unchecked], [2, 0]);
  assert.deepEqual(again.keptResults, ['fact-about', 'fact-leeds', 'fact-news']);
  assert.equal(again.next, 'Call verify_research with this applicationId to check the web excerpt that still needs checking (fact-news) against its page. The host may ask the student to approve it, because it fetches public pages. The draft still cites fact-leeds (in q1), which wasn\'t found on its page when last checked: rewrite that part without it or cite verified claims, or fix the excerpt or source and save_research again.');

  // A changed excerpt is a new claim to check; the claim the page contains stays verified.
  const fixed = await ok('save_research', { ...research, companyFacts: research.companyFacts.map(claim => (claim.id === 'fact-leeds' ? { ...claim, excerpt: 'across the north of England' } : claim)) });
  assert.equal(fixed.claims.find(claim => claim.id === 'fact-leeds').verification.status, 'unchecked');
  assert.deepEqual(fixed.keptResults, ['fact-about', 'fact-news']);
  assert.equal(fixed.next, 'Call verify_research with this applicationId to check 2 web excerpts that still need checking (fact-leeds, fact-news) against their pages. The host may ask the student to approve it, because it fetches public pages.');
});

test('M10: verification that finds a cited claim missing moves a reviewed application back to draft, and next steps say so', async () => {
  const net = fakeNet(ACME_PAGES);
  const { ok, fails, store } = harness({ net });
  const app = await acmeApplication(ok, store);
  await ok('save_research', acmeResearch(app.id));
  const saved = await ok('save_draft', { applicationId: app.id, baseDraftId: null, answers: [{ questionId: 'q1', text: 'Acme opened a Leeds office, and I sold stationery to schools every Saturday.', evidenceIds: ['F1'], researchIds: ['fact-leeds'] }] });
  assert.ok(saved.checks.improve.some(check => check.target === 'q1' && check.code === 'research_unverified'), 'unchecked: does not block review');
  await ok('update_application_status', { applicationId: app.id, event: 'reviewed' });

  const result = await ok('verify_research', { applicationId: app.id });
  assert.equal(result.applicationStatus, 'draft');
  assert.deepEqual(result.draftChecks.map(check => `${check.target} ${check.code}`), ['q1 research_not_found']);
  assert.deepEqual(result.nextSteps, ['The application went back to draft because q1 cites fact-leeds, which wasn\'t found on its page. Rewrite q1 without it or cite a verified claim, save_draft, then review again.']);
  assert.equal((await ok('get_application', { applicationId: app.id })).status, 'draft');
  // It can be neither reviewed nor submitted until q1 is fixed.
  const refused = await fails('update_application_status', { applicationId: app.id, event: 'reviewed' }, /Details: checks that block "reviewed" and "submitted": q1 \(research_not_found\)/);
  assert.doesNotMatch(refused, /object Object/);
  // "submitted" gets the same refusal as "reviewed" (the store checks blocking checks first), not "review first".
  const notSent = await fails('update_application_status', { applicationId: app.id, event: 'submitted' }, /^Fix these before recording the application submitted: q1 \(research_not_found\)\./, /Details: checks that block "reviewed" and "submitted": q1 \(research_not_found\)\.$/);
  assert.doesNotMatch(notSent, /object Object|Record "reviewed" first/);

  // Checked again with nothing new: no reopening to report, and the usual wording.
  const again = await ok('verify_research', { applicationId: app.id, claimIds: ['fact-leeds'] });
  assert.equal(again.applicationStatus, undefined);
  assert.deepEqual(again.nextSteps, ['q1 cites fact-leeds, which wasn\'t found on its page: rewrite q1 without it or cite a verified claim, then save_draft. The draft can\'t be marked reviewed or submitted until then.']);
});

test('M10: a submitted application stays submitted when a cited claim turns out missing; next steps do not ask for a review', async () => {
  const net = fakeNet(ACME_PAGES);
  const { ok, store } = harness({ net });
  const app = await acmeApplication(ok, store);
  await ok('save_research', acmeResearch(app.id));
  await ok('save_draft', { applicationId: app.id, baseDraftId: null, answers: [{ questionId: 'q1', text: 'Acme opened a Leeds office, and I sold stationery to schools every Saturday.', evidenceIds: ['F1'], researchIds: ['fact-leeds'] }] });
  await ok('update_application_status', { applicationId: app.id, event: 'reviewed' });
  await ok('update_application_status', { applicationId: app.id, event: 'submitted' });
  const result = await ok('verify_research', { applicationId: app.id });
  assert.equal(result.applicationStatus, undefined);
  assert.equal((await ok('get_application', { applicationId: app.id })).status, 'submitted');
  assert.deepEqual(result.nextSteps, ['q1 cites fact-leeds, which wasn\'t found on its page. The application was already submitted, so tell the student; fix this before reusing the text.']);
});

test('L20: a refused "reviewed" names each blocking check as target (code), never [object Object]', async () => {
  const { ok, fails } = harness();
  await ok('create_profile', { name: 'Sam (synthetic)', sectors: ['tech'] });
  const app = (await ok('save_application', { company: 'Acme (synthetic)', role: 'Intern', sector: 'tech', jobDescription: 'Synthetic posting.', questions: [{ id: 'q1', text: 'Why do you want to join Acme?' }] })).application;
  await ok('save_draft', { applicationId: app.id, baseDraftId: null, answers: [{ questionId: 'q1', text: 'I want to join [Company] because I like building tools.' }], coverLetter: 'Dear Acme team, [TODO: say why].' });
  const error = await fails('update_application_status', { applicationId: app.id, event: 'reviewed' }, /Details: checks that block "reviewed" and "submitted": /);
  assert.doesNotMatch(error, /object Object/);
  const details = error.slice(error.indexOf('Details: '));
  assert.match(details, /q1 \(placeholder_left\)/);
  assert.match(details, /coverLetter \(placeholder_left\)/);
});

test('check_draft for a cover letter only, and for the whole saved draft', async () => {
  const { ok } = harness();
  await ok('create_profile', { name: 'Sam (synthetic)', sectors: ['tech'] });
  const app = (await ok('save_application', { company: 'Acme (synthetic)', role: 'Intern', sector: 'tech', jobDescription: 'Synthetic.', questions: [{ id: 'q1', text: 'Tell us about yourself.', maxWords: 100 }] })).application;
  const letter = 'I am writing to express my interest in the internship. I am a team player.';
  const checked = await ok('check_draft', { applicationId: app.id, coverLetter: letter, answers: [] });
  assert.deepEqual(new Set(checked.checks.improve.map(check => check.target)), new Set(['coverLetter']));
  assert.ok(checked.checks.improve.some(check => check.code === 'generic_opening'));
  assert.ok(checked.checks.improve.some(check => check.code === 'ai_phrase' && /team player/.test(check.detail)));
  assert.deepEqual(checked.coverLetter, { words: 15, chars: letter.length });
  assert.equal(checked.notSent.mustFix, 1);
  const saved = await ok('save_draft', { applicationId: app.id, baseDraftId: null, coverLetter: letter, answers: [] });
  const whole = await ok('check_draft', { applicationId: app.id, answers: [] });
  assert.equal(whole.scope, 'the current saved draft');
  assert.deepEqual(whole.counts, saved.counts);
  assert.equal(whole.notSent, undefined);
});

test('get_voice and check_draft agree: a phrase in allowedFromSamples is not flagged, a phrase outside the samples is', async () => {
  const { ok } = harness();
  await ok('create_profile', { name: 'Sam (synthetic)', sectors: ['tech'] });
  await ok('update_voice', { addSample: { label: 'Blog (synthetic)', text: 'I am deeply passionate about rowing, and I am a team player at the club.' } });
  const voice = await ok('get_voice');
  assert.ok(voice.allowedFromSamples.includes('deeply passionate'));
  assert.ok(voice.allowedFromSamples.includes('team player'));
  assert.ok(voice.flaggedPhrases.includes('results-driven'));
  const app = (await ok('save_application', { company: 'Acme (synthetic)', role: 'Intern', sector: 'tech', jobDescription: 'Synthetic.', questions: [{ id: 'q1', text: 'Tell us about yourself.', maxWords: 100 }] })).application;
  const checked = await ok('check_draft', { applicationId: app.id, answers: [{ questionId: 'q1', text: 'I am deeply passionate about rowing and a team player. I am also results-driven at work.' }] });
  const phraseChecks = checked.checks.improve.filter(check => check.code === 'ai_phrase').map(check => check.detail);
  assert.equal(phraseChecks.length, 1, phraseChecks.join('\n'));
  assert.match(phraseChecks[0], /"results-driven"/);
});

// --- Question ids (review M1): answers stay with their questions -------------------------------------------

const MOTIVATION = 'I want to join Northwind because its route-planning team publishes its design reviews, and I enjoy clear technical writing.';
const TEAMWORK = 'In my robotics society I led a team of four and we finished our robot two days before the competition deadline.';

// The reviewer's setup: two questions created without ids (q1, q2), then a saved answer for each.
async function draftedApplication() {
  const h = harness();
  const profileId = (await h.ok('create_profile', { name: 'Sam (synthetic)', sectors: ['tech'] })).profile.id;
  await h.ok('propose_facts', { facts: [{ category: 'teamwork', label: 'Robotics society (synthetic)', content: 'I led a team of four to finish our robot two days before the competition deadline.' }] });
  h.store.reviewMemories(profileId, [{ memoryId: 'F1', action: 'confirm' }], { via: 'app' });
  const app = (await h.ok('save_application', { company: 'Northwind (synthetic)', role: 'Intern', sector: 'tech', jobDescription: 'Synthetic posting.', questions: [{ text: 'Why Northwind?' }, { text: 'Team?' }] })).application;
  assert.deepEqual(app.questions.map(q => q.id), ['q1', 'q2']);
  const saved = await h.ok('save_draft', { applicationId: app.id, baseDraftId: null, host: 'claude', answers: [{ questionId: 'q1', text: MOTIVATION }, { questionId: 'q2', text: TEAMWORK, evidenceIds: ['F1'] }] });
  return { ...h, app, draftId: saved.draftId };
}

// Each non-empty saved answer, keyed by the text of the question it is stored under.
async function answersByQuestion(ok, applicationId) {
  const full = await ok('get_application', { applicationId });
  const questionText = new Map(full.questions.map(q => [q.id, q.text]));
  return Object.fromEntries(full.draft.answers.filter(answer => answer.text).map(answer => [questionText.get(answer.questionId), answer.text]));
}

test('M1: inserting a new first question without ids keeps every answer on its own question', async () => {
  const { ok, app, draftId } = await draftedApplication();
  const replaced = await ok('save_application', { applicationId: app.id, questions: [{ text: 'Right to work?' }, { text: 'Why Northwind?' }, { text: 'Team?' }] });
  assert.deepEqual(replaced.application.questions.map(q => [q.id, q.text]), [['q3', 'Right to work?'], ['q1', 'Why Northwind?'], ['q2', 'Team?']]);
  assert.deepEqual(await answersByQuestion(ok, app.id), { 'Why Northwind?': MOTIVATION, 'Team?': TEAMWORK });
  // The reviewer's step 4: a partial save of the new question carries the others over unchanged.
  await ok('save_draft', { applicationId: app.id, baseDraftId: draftId, host: 'claude', answers: [{ questionId: 'q3', text: 'I am a British citizen.' }] });
  assert.deepEqual(await answersByQuestion(ok, app.id), { 'Right to work?': 'I am a British citizen.', 'Why Northwind?': MOTIVATION, 'Team?': TEAMWORK });
});

test('M1: reversing the question order without ids keeps every answer on its own question', async () => {
  const { ok, app, draftId } = await draftedApplication();
  const reversed = await ok('save_application', { applicationId: app.id, questions: [{ text: 'Team?' }, { text: 'Why Northwind?' }] });
  assert.deepEqual(reversed.application.questions.map(q => [q.id, q.text]), [['q2', 'Team?'], ['q1', 'Why Northwind?']]);
  assert.deepEqual(await answersByQuestion(ok, app.id), { 'Why Northwind?': MOTIVATION, 'Team?': TEAMWORK });
  await ok('save_draft', { applicationId: app.id, baseDraftId: draftId, host: 'claude', coverLetter: 'Dear Northwind team,', answers: [] });
  assert.deepEqual(await answersByQuestion(ok, app.id), { 'Why Northwind?': MOTIVATION, 'Team?': TEAMWORK });
  // Reordering with the ids from get_application is the same.
  const withIds = await ok('save_application', { applicationId: app.id, questions: [{ id: 'q1', text: 'Why Northwind?' }, { id: 'q2', text: 'Team?' }] });
  assert.deepEqual(withIds.application.questions.map(q => q.id), ['q1', 'q2']);
  assert.deepEqual(await answersByQuestion(ok, app.id), { 'Why Northwind?': MOTIVATION, 'Team?': TEAMWORK });
});

test('M1: an explicit id wins, text matches ignore case and spacing, and a retired id is never reused', async () => {
  const { ok, store, app, draftId } = await draftedApplication();
  // Editing a question's text with its id keeps the id; a matching text without an id is matched loosely.
  const edited = await ok('save_application', { applicationId: app.id, questions: [{ id: 'q1', text: 'Why do you want to join Northwind?' }, { text: '  TEAM? ' }] });
  assert.deepEqual(edited.application.questions.map(q => q.id), ['q1', 'q2']);
  // Retire the answered q2, save a draft without it, then add a question: it gets q3, never q2.
  await ok('save_application', { applicationId: app.id, questions: [{ id: 'q1', text: 'Why Northwind?' }] });
  const next = await ok('save_draft', { applicationId: app.id, baseDraftId: draftId, host: 'claude', answers: [{ questionId: 'q1', text: MOTIVATION }] });
  const stored = store.getProfile(store.getActiveProfileId()).applications.find(item => item.id === app.id);
  assert.equal(stored.draft.id, next.draftId);
  assert.deepEqual(stored.draft.answers.map(answer => answer.questionId), ['q1'], 'q2 now appears only in an earlier draft');
  const added = await ok('save_application', { applicationId: app.id, addQuestions: [{ text: 'Where did you hear about us?' }] });
  assert.deepEqual(added.application.questions.map(q => q.id), ['q1', 'q3']);
  // A question without an id cannot take an id another question claims explicitly: it gets a new one.
  const claimed = await ok('save_application', { applicationId: app.id, questions: [{ id: 'q1', text: 'Why Northwind?' }, { id: 'q3', text: 'How did you find us?' }, { text: 'Where did you hear about us?' }] });
  assert.deepEqual(claimed.application.questions.map(q => q.id), ['q1', 'q3', 'q4']);
  // An id number too large to count on is not counted on, and generation still ends.
  const large = await ok('save_application', { applicationId: app.id, addQuestions: [{ id: 'q99999999999999999999', text: 'Anything else?' }, { text: 'Graduation date?' }] });
  assert.deepEqual(large.application.questions.map(q => q.id), ['q1', 'q3', 'q4', 'q99999999999999999999', 'q5']);
});

// --- Launcher ---------------------------------------------------------------------------------------------

function listen(handler) {
  return new Promise(resolve => {
    const server = http.createServer(handler);
    servers.push(server);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

test('open_workspace refuses to start a second app when another program holds the port', async () => {
  const port = await listen((_req, res) => { res.setHeader('content-type', 'application/json'); res.end('{"hello":"world"}'); });
  const { fails } = harness({ appFetch: globalThis.fetch, env: { COPILOT_PORT: String(port), COPILOT_NO_BROWSER: '1' } });
  await fails('open_workspace', {}, new RegExp(`^Port ${port} is used by another program \\(it answered HTTP 200\\)`), /COPILOT_PORT/);
  assert.deepEqual(await probeApp({ port }), { state: 'other', detail: 'it answered HTTP 200' });
});

test('open_workspace starts the app detached with the same data folder, waits, and opens the browser without a shell', async () => {
  const spawned = [];
  let up = false;
  const spawnImpl = (command, args, options) => {
    spawned.push({ command, args, options });
    const child = new EventEmitter();
    child.pid = 4242;
    child.unref = () => { child.unrefed = true; };
    if (command === process.execPath) setTimeout(() => { up = true; }, 50);
    queueMicrotask(() => child.emit('spawn'));
    return child;
  };
  const dataDir = tempDir();
  const appFetch = async () => (up ? Response.json({ app: 'application-copilot', version: '0.2.0', dataDir }) : refused());
  const env = { COPILOT_PORT: '4999', SystemRoot: 'C:\\Windows' };
  const result = await openWorkspace({ dataDir, env, fetchImpl: appFetch, spawnImpl, platform: 'win32', pollMs: 20 });
  assert.deepEqual(result, { url: 'http://127.0.0.1:4999/', started: true, pid: 4242, browserOpened: true, dataDir });
  const [app, browser] = spawned;
  assert.equal(app.command, process.execPath);
  assert.deepEqual(app.args, [path.join(PLUGIN_ROOT, 'src', 'server.mjs')]);
  assert.equal(app.options.cwd, PLUGIN_ROOT);
  assert.equal(app.options.detached, true);
  assert.equal(app.options.stdio, 'ignore');
  assert.equal(app.options.windowsHide, true);
  assert.equal(app.options.shell, false);
  assert.equal(app.options.env.COPILOT_DATA_DIR, dataDir);
  assert.equal(app.options.env.COPILOT_PORT, '4999');
  assert.equal(app.options.env.COPILOT_IDLE_EXIT_MINUTES, String(IDLE_EXIT_MINUTES), 'the app it starts exits after 120 idle minutes');
  assert.equal(IDLE_EXIT_MINUTES, 120);
  assert.deepEqual([browser.command, browser.args], ['C:\\Windows\\System32\\rundll32.exe', ['url.dll,FileProtocolHandler', 'http://127.0.0.1:4999/']]);
  assert.equal(browser.options.shell, false);

  spawned.length = 0;
  const again = await openWorkspace({ dataDir, env: { ...env, COPILOT_NO_BROWSER: '1' }, fetchImpl: appFetch, spawnImpl, platform: 'win32' });
  assert.deepEqual(again, { url: 'http://127.0.0.1:4999/', started: false, browserOpened: false, dataDir });
  assert.equal(spawned.length, 0, 'already running: nothing spawned, no browser');
  await openWorkspace({ dataDir, env, open: false, fetchImpl: appFetch, spawnImpl });
  assert.equal(spawned.length, 0, 'open: false opens no browser');

  up = false;
  const dies = (command, args, options) => { const child = spawnImpl(command, args, options); setTimeout(() => child.emit('exit', 1, null), 10); return child; };
  await assert.rejects(openWorkspace({ dataDir, env, fetchImpl: async () => refused(), spawnImpl: dies, pollMs: 20, startTimeoutMs: 2000 }), /stopped while starting \(exit code 1\)/);

  // A value the student set in the environment wins over the default.
  spawned.length = 0; up = false;
  await openWorkspace({ dataDir, env: { ...env, COPILOT_IDLE_EXIT_MINUTES: '30', COPILOT_NO_BROWSER: '1' }, fetchImpl: appFetch, spawnImpl, pollMs: 20 });
  assert.equal(spawned[0].options.env.COPILOT_IDLE_EXIT_MINUTES, '30');
});

test('L19: COPILOT_START_TIMEOUT_SECONDS sets how long open_workspace waits for the app; anything invalid keeps 8 s', async () => {
  assert.equal(START_TIMEOUT_MS, 8000);
  assert.equal(startTimeout({}), START_TIMEOUT_MS);
  assert.equal(startTimeout({ COPILOT_START_TIMEOUT_SECONDS: '30' }), 30000);
  assert.equal(startTimeout({ COPILOT_START_TIMEOUT_SECONDS: ' 2 ' }), 2000);
  assert.equal(startTimeout({ COPILOT_START_TIMEOUT_SECONDS: String(MAX_START_TIMEOUT_SECONDS) }), MAX_START_TIMEOUT_SECONDS * 1000);
  for (const value of ['', '0', '-5', '1.5', '2e1', 'abc', String(MAX_START_TIMEOUT_SECONDS + 1), '30s']) {
    assert.equal(startTimeout({ COPILOT_START_TIMEOUT_SECONDS: value }), START_TIMEOUT_MS, JSON.stringify(value));
  }
  // Wired through: an app that never answers is given up on after the configured second (the message
  // reports the deadline used; no wall-clock assertion, see L19).
  const never = () => { const child = new EventEmitter(); child.pid = 4243; child.unref = () => {}; return child; };
  await assert.rejects(
    openWorkspace({ dataDir: tempDir(), env: { COPILOT_PORT: '4999', COPILOT_NO_BROWSER: '1', COPILOT_START_TIMEOUT_SECONDS: '1' }, fetchImpl: async () => refused(), spawnImpl: never, pollMs: 20 }),
    /did not answer on http:\/\/127\.0\.0\.1:4999\/ within 1 second\. It may still be starting/);
});

test('browserCommand uses the platform opener with the URL as a plain argument', () => {
  const url = 'http://127.0.0.1:4317/';
  assert.deepEqual(browserCommand(url, { platform: 'darwin', env: {} }), { command: 'open', args: [url] });
  assert.deepEqual(browserCommand(url, { platform: 'linux', env: {} }), { command: 'xdg-open', args: [url] });
  assert.deepEqual(browserCommand(url, { platform: 'win32', env: { SYSTEMROOT: 'D:\\Win' } }), { command: 'D:\\Win\\System32\\rundll32.exe', args: ['url.dll,FileProtocolHandler', url] });
});

test('probeApp: nothing listening is "none"; the app is recognised by its marker', async () => {
  const port = await listen((_req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ app: 'application-copilot', version: '9.9.9', dataDir: '/x', token: 't' })); });
  assert.deepEqual(await probeApp({ port }), { state: 'running', info: { version: '9.9.9', dataDir: '/x' } });
  const closed = await listen(() => {});
  await new Promise(resolve => servers.at(-1).close(resolve));
  assert.deepEqual(await probeApp({ port: closed }), { state: 'none' });
  assert.ok(existsSync(path.join(PLUGIN_ROOT, 'src', 'server.mjs')), 'PLUGIN_ROOT is the repository root');
});
