// The Application Copilot MCP tools (contract §5), built on the shared core: the store
// (src/store.mjs), the draft checks, export and research verification. Each tool is
// `{ name, title, description, inputSchema, annotations, handler }` as src/mcp/protocol.mjs
// expects. The protocol layer validates arguments against inputSchema before a handler runs.
//
// Error policy:
// - Problems the model or the student can fix throw ToolError with a message saying exactly
//   what to do next. Store errors with status 400, 403, 404, 409 or 422 become ToolErrors
//   carrying the store's message (and, for 422, its `details`).
// - Anything else (store status 500/503, bugs) is rethrown; the protocol layer logs it and
//   returns a generic error.
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ToolError } from './protocol.mjs';
import { AI_POLICY_STATUSES, OUTCOMES, POSTING_SOURCE, RESEARCH_NOT_FOUND, RESEARCH_UNVERIFIED, RESEARCH_WITHDRAWN, SECTORS, SPELLINGS, findMemory, isDraftCurrent, researchIsCurrent } from '../store.mjs';
import { AI_PHRASES, checkDraft, classifyQuestion, countChars, countWords, phrasesInSamples } from '../checks.mjs';
import { exportApplication, exportFileName } from '../export.mjs';
import { excerptMatches, excerptProblem, verifyClaims } from '../verify.mjs';
import { getInterviewProgress, getInterviewQuestions } from '../interview.mjs';
import { exportsDir, resolvePort } from '../paths.mjs';
import { PLUGIN_ROOT, PROBE_TIMEOUT_MS, appUrl, dataDirWarning, openWorkspace, probeApp } from './launcher.mjs';

export const TOOL_NAMES = Object.freeze([
  'get_workspace', 'create_profile', 'list_facts', 'propose_facts', 'confirm_facts', 'get_voice', 'update_voice',
  'get_interview', 'save_interview_answer', 'list_applications', 'get_application', 'save_application',
  'save_research', 'verify_research', 'check_draft', 'save_draft', 'export_application', 'update_application_status', 'open_workspace',
]);
export const HOSTS = Object.freeze(['claude', 'chatgpt', 'codex', 'other']);

const USER_FIXABLE = new Set([400, 403, 404, 409, 422]);
const SAMPLE_PREVIEW_CHARS = 6000;
const DUE_SOON_DAYS = 7;
const RANK = { verified: 5, not_found: 4, unreachable: 3, skipped: 2, blocked: 1 };
const STATUS_NAME = { verified: 'confirmed', pending: 'pending', rejected: 'rejected', superseded: 'superseded' };
const STOPWORDS = new Set(['the', 'and', 'for', 'you', 'your', 'with', 'our', 'are', 'this', 'that', 'will', 'from', 'have', 'has', 'not', 'but', 'can', 'any', 'who', 'how', 'what', 'why']);
const NO_PROFILE = 'No profile yet. Ask the student their name (a first name is fine) and the sectors they are aiming for, then call create_profile. Nothing can be saved until a profile exists.';
const DETAIL_TEXT = {
  badEvidenceIds: ['evidenceIds that are not confirmed facts', 'cite only confirmed facts from list_facts; a pending fact must be confirmed by the student first, otherwise drop the claim it supports'],
  badResearchIds: ['researchIds not in this application\'s current research', 'use claim ids from get_application research, or save research first'],
  unknownQuestionIds: ['unknown questionIds', 'use the question ids from get_application'],
  badSupportingClaimIds: ['unknown supportingClaimIds', 'name companyFacts or requirements ids from this same save'],
  unknownClaimIds: ['unknown research claim ids', 'use claim ids from get_application research'],
  blockingChecks: ['checks that block "reviewed" and "submitted"', ''],
};

// ---------------------------------------------------------------------------
// Schema pieces

const str = (description, maxLength, extra = {}) => ({ type: 'string', minLength: 1, maxLength, description, ...extra });
const PROFILE_ID = str('Profile id. Omit it to use the active profile (the usual case).', 200);
const APPLICATION_ID = str('The application id, from list_applications or save_application.', 200);
const HOST_FIELD = { type: 'string', enum: [...HOSTS], description: 'Which assistant did this work: claude, chatgpt, codex or other.' };
const DATE = '^\\d{4}-\\d{2}-\\d{2}$';
const URL_PATTERN = '^https?://\\S+$';
const SOURCE_URL = { type: 'string', minLength: 1, maxLength: 2000, pattern: '^(posting|https?://\\S+)$', description: 'A public http(s) URL of the page the excerpt is on, or "posting" for the job description saved with this application.' };
const LIMIT = label => ({ type: ['integer', 'null'], minimum: 1, maximum: 100000, description: `${label} limit stated on the form; omit or null when there is none.` });
const QUESTION = {
  type: 'object',
  properties: {
    id: str('The question id (q1, q2…). When you resend or edit an existing question, keep its id from get_application. Omit it for a new question to have one generated; a question sent without an id keeps the id of the existing question with the same text.', 200),
    text: str('The question, word for word as the form asks it.', 10000),
    maxWords: LIMIT('Word'),
    maxChars: LIMIT('Character (including spaces)'),
  },
  required: ['text'],
  additionalProperties: false,
};
const ANSWER = {
  type: 'object',
  properties: {
    questionId: str('The question id from get_application.', 200),
    text: { type: 'string', maxLength: 100000, description: 'The answer exactly as it should be pasted into the form.' },
    evidenceIds: { type: 'array', maxItems: 50, items: str('A confirmed fact code (F12) or fact id.', 200), description: 'The confirmed facts this answer relies on, as codes (F12) or ids.' },
    researchIds: { type: 'array', maxItems: 50, items: str('A research claim id, e.g. req-1.', 40), description: 'The research claim ids this answer relies on.' },
  },
  required: ['questionId', 'text'],
  additionalProperties: false,
};
// The cover letter's own citations, checked like an answer's. They go with coverLetter.
const LETTER_EVIDENCE = { type: 'array', maxItems: 50, items: str('A confirmed fact code (F12) or fact id.', 200), description: 'The confirmed facts the cover letter relies on, as codes (F12) or ids. Send them with coverLetter; cite a motivation or interest fact for why the student wants this job.' };
const LETTER_RESEARCH = { type: 'array', maxItems: 50, items: str('A research claim id, e.g. fact-1.', 40), description: 'The research claim ids the cover letter relies on. Send them with coverLetter.' };
const claimSchema = ({ priority = false } = {}) => ({
  type: 'object',
  properties: {
    id: str(`Unique claim id, at most 40 characters (default ${priority ? 'pri' : 'fact or req'}-<n>). Keep ids stable when you update research, because drafts cite them.`, 40),
    text: str(priority ? 'Your inference, starting "Inferred:", about what the role is likely to value.' : 'One plain, checkable statement the source supports. Include the date for anything time-bound.', 4000),
    sourceUrls: { type: 'array', minItems: priority ? 0 : 1, maxItems: 10, items: SOURCE_URL, description: 'Where the excerpt can be found: public http(s) URLs, or "posting" for the saved job description.' },
    excerpt: { type: 'string', minLength: priority ? 0 : 1, maxLength: 1000, description: 'A short passage (ideally under 300 characters) copied verbatim from the source that supports the text. It is checked against the page.' },
    publishedAt: { type: 'string', maxLength: 10, pattern: DATE, description: 'Publication date (YYYY-MM-DD) for news or announcements.' },
    ...(priority ? { supportingClaimIds: { type: 'array', minItems: 1, maxItems: 20, items: str('A companyFacts or requirements id from this save.', 40), description: 'The company-fact or requirement ids this inference rests on.' } } : {}),
  },
  required: priority ? ['text', 'supportingClaimIds'] : ['text', 'sourceUrls', 'excerpt'],
  additionalProperties: false,
});
const objectSchema = (properties, required = [], description) => ({ type: 'object', ...(description ? { description } : {}), properties, ...(required.length ? { required } : {}), additionalProperties: false });

const READ_ONLY = Object.freeze({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
const writes = ({ idempotent = false, openWorld = false } = {}) => ({ readOnlyHint: false, destructiveHint: false, idempotentHint: idempotent, openWorldHint: openWorld });

// ---------------------------------------------------------------------------
// Small helpers

const plural = (count, word, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;
const localDate = date => {
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
const nonEmpty = value => typeof value === 'string' && value.trim() !== '';

// One item of an error's details list: a check as "target (code)", other objects as compact JSON.
function detailItem(value) {
  if (value === null || typeof value !== 'object') return String(value);
  if (typeof value.target === 'string' && typeof value.code === 'string') return `${value.target} (${value.code})`;
  return JSON.stringify(value);
}

function detailsText(details) {
  if (!details || typeof details !== 'object') return '';
  const parts = [];
  for (const [key, values] of Object.entries(details)) {
    if (!Array.isArray(values) || !values.length) continue;
    const [label, fix] = DETAIL_TEXT[key] ?? [key, ''];
    parts.push(`${label}: ${values.map(detailItem).join(', ')}${fix ? ` (${fix})` : ''}`);
  }
  return parts.length ? ` Details: ${parts.join('; ')}.` : '';
}

/** Turns a user-fixable store error into a ToolError; anything else passes through unchanged. */
function asToolError(error) {
  if (error instanceof ToolError || !USER_FIXABLE.has(error?.status)) return error;
  return new ToolError(`${String(error.message || 'The request was rejected.')}${detailsText(error.details)}`);
}
function run(action) {
  try { return action(); } catch (error) { throw asToolError(error); }
}

const memoryCode = (profile, id) => profile.memories.find(m => m.id === id)?.code ?? null;
const factRef = (profile, id) => ({ id, code: memoryCode(profile, id) });
function factOut(profile, m) {
  return {
    id: m.id, code: m.code, category: m.category, label: m.label, content: m.content,
    status: STATUS_NAME[m.status] ?? m.status, source: m.source?.kind ?? null,
    ...(m.supersedes ? { supersedes: memoryCode(profile, m.supersedes) } : {}),
  };
}

function interviewProgress(profile) {
  const { total, answered, skipped, remaining, percent, completed } = getInterviewProgress(profile);
  return { answered, skipped, remaining, total, percent, completed };
}
function profileSummary(profile) {
  const count = status => profile.memories.filter(m => m.status === status).length;
  const progress = getInterviewProgress(profile);
  return {
    id: profile.id, name: profile.name, sectors: profile.sectors,
    counts: { confirmedFacts: count('verified'), pendingFacts: count('pending'), writingSamples: profile.writingSamples.length, applications: profile.applications.length },
    settings: { ...profile.settings },
    interview: { answered: progress.answered, skipped: progress.skipped, total: progress.total },
  };
}

function groupChecks(checks) {
  const grouped = { mustFix: [], improve: [] };
  for (const check of checks) (check.severity === 'must_fix' ? grouped.mustFix : grouped.improve).push({ target: check.target, code: check.code, detail: check.detail });
  return grouped;
}
const checkCounts = checks => ({ mustFix: checks.filter(c => c.severity === 'must_fix').length, improve: checks.filter(c => c.severity !== 'must_fix').length });
const draftChecks = (profile, app, draft) => (Array.isArray(draft.checks) ? draft.checks : checkDraft({ application: app, draft, profile }));
function answerCounts(app, draft, sent = null) {
  return app.questions.map(question => {
    const text = draft?.answers?.find(answer => answer.questionId === question.id)?.text ?? '';
    return {
      questionId: question.id, words: countWords(text), chars: countChars(text), maxWords: question.maxWords ?? null, maxChars: question.maxChars ?? null,
      ...(sent ? { sent: sent.has(question.id) } : {}),
    };
  });
}
const coverLetterCounts = text => (nonEmpty(text) ? { words: countWords(text), chars: countChars(text) } : null);
// The cover-letter fields of a draft input, leaving out those not sent.
const letterInput = fields => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

function claimOut(claim) {
  return {
    id: claim.id, text: claim.text, sourceUrls: claim.sourceUrls ?? [], excerpt: claim.supportExcerpt ?? claim.excerpt ?? '',
    publishedAt: claim.publishedAt ?? '',
    verification: claim.verification ? { status: claim.verification.status, url: claim.verification.url ?? null, detail: claim.verification.detail ?? '' } : null,
    ...(Array.isArray(claim.supportingClaimIds) ? { supportingClaimIds: claim.supportingClaimIds } : {}),
  };
}
const claimLists = research => ['companyFacts', 'requirements', 'hiringPriorities'].flatMap(key => (Array.isArray(research?.[key]) ? research[key] : []));
const hasWebSource = claim => (claim.sourceUrls ?? []).some(url => url !== POSTING_SOURCE);

// Research verification happens in two steps. save_research never touches the network: it checks
// "posting" excerpts against the saved job description and saves web excerpts as unchecked.
// verify_research (the only open-world tool) then checks web excerpts against their live pages.
const UNCHECKED_DETAIL = 'Not checked yet: call verify_research.';
const RECHECK = new Set(['unchecked', 'not_found', 'unreachable']);
// What save_research's `next` counts as still needing verify_research: never checked, or a page that
// could not be reached. A kept not_found needs a new excerpt or source, not another fetch.
const NEEDS_VERIFY = new Set(['unchecked', 'unreachable']);

/** A "posting" excerpt checked against the job description saved with the application. */
function postingVerdict(jobDescription, excerpt, checkedAt) {
  const text = excerpt.trim();
  const weak = excerptProblem(text);
  if (weak) return { status: 'skipped', url: POSTING_SOURCE, checkedAt, detail: weak };
  if (excerptMatches(jobDescription, text)) return { status: 'verified', url: POSTING_SOURCE, checkedAt, detail: 'Excerpt found in the job posting saved with this application.' };
  return { status: 'not_found', url: POSTING_SOURCE, checkedAt, detail: 'The excerpt is not in the job posting saved with this application.' };
}

/** The verdict save_research stores: a posting match is final; a web source waits for verify_research. */
function localVerdict(jobDescription, claim, checkedAt) {
  const posting = claim.sourceUrls.includes(POSTING_SOURCE) ? postingVerdict(jobDescription, claim.excerpt, checkedAt) : null;
  const web = hasWebSource(claim);
  if (posting && (posting.status === 'verified' || !web)) return posting;
  if (web) return { status: 'unchecked', url: null, checkedAt, detail: UNCHECKED_DETAIL };
  return { status: 'skipped', url: null, checkedAt, detail: 'No source to check.' };
}

/** Claims as the research tools return them, with what to do about each problem. */
function researchResult(research, { retry }) {
  const claims = claimLists(research).map(claim => ({ id: claim.id, verification: { status: claim.verification.status, url: claim.verification.url, detail: claim.verification.detail } }));
  const byStatus = status => claims.filter(claim => claim.verification.status === status).map(claim => claim.id);
  const hints = [];
  if (byStatus('not_found').length) hints.push(`Not found on the source: ${byStatus('not_found').join(', ')}. For each, re-copy the excerpt verbatim or use a different source; ${retry}`);
  const unreachable = [...byStatus('unreachable'), ...byStatus('blocked')];
  if (unreachable.length) hints.push(`Could not be checked (page unreachable or not public): ${unreachable.join(', ')}. Prefer another public page for the same fact; otherwise tell the student these were not checked automatically.`);
  if (research.status === 'incomplete') hints.push('Research is incomplete: it needs at least one company fact and one requirement.');
  return { claims, verified: byStatus('verified').length, unchecked: byStatus('unchecked').length, hint: hints.join(' ') };
}

// What the research's verification statuses mean for the current draft. The store computes the
// research_* checks (researchChecks) and keeps them in draft.checks; this reads them and words the
// next steps. Claims are resolved as the store resolves them: a cited fact or requirement directly,
// a cited hiring priority through the sourced claims it rests on (supportingClaimIds).
const RESEARCH_CHECK_CODES = Object.freeze([RESEARCH_WITHDRAWN, RESEARCH_NOT_FOUND, RESEARCH_UNVERIFIED]);
const UNVERIFIED_WORDS = { unchecked: 'not checked yet', unreachable: 'its page could not be reached', blocked: 'its site blocked the check', skipped: 'skipped' };
const joinAnd = items => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const BLOCKS_REVIEW = 'then save_draft. The draft can\'t be marked reviewed or submitted until then.';

/** The sourced claims a target cites, each once: `{ id, status, via }`, via naming the priorities it was cited through. */
function citedSourcedClaims(research, ids) {
  const list = key => (Array.isArray(research?.[key]) ? research[key] : []);
  const sourced = new Map([...list('companyFacts'), ...list('requirements')].map(claim => [claim.id, claim]));
  const priorities = new Map(list('hiringPriorities').map(claim => [claim.id, claim]));
  const cited = new Map();
  const entry = id => cited.get(id) ?? cited.set(id, { id, status: sourced.get(id).verification?.status, direct: false, via: [] }).get(id);
  for (const ref of ids ?? []) {
    if (sourced.has(ref)) { entry(ref).direct = true; continue; }
    for (const id of priorities.get(ref)?.supportingClaimIds ?? []) {
      if (!sourced.has(id)) continue;
      const item = entry(id);
      if (!item.via.includes(ref)) item.via.push(ref);
    }
  }
  return [...cited.values()].map(({ id, status, direct, via }) => ({ id, status, via: direct ? [] : via }));
}

/**
 * save_research's word on cited claims that are (still) not_found: an identical re-save keeps that
 * result (L21), so the draft goes on citing a claim whose excerpt is not on its page. [] when none.
 */
function citedNotFoundNote(app) {
  const draft = app.draft;
  if (!draft) return [];
  const targets = [...(draft.answers ?? []).map(answer => [answer.questionId, answer.text, answer.researchIds]), ['coverLetter', draft.coverLetter, draft.coverLetterResearchIds]];
  const where = new Map();
  for (const [target, text, ids] of targets) {
    if (!nonEmpty(text)) continue;
    for (const claim of citedSourcedClaims(app.research, ids)) {
      if (claim.status !== 'not_found') continue;
      const list = where.get(claim.id) ?? [];
      list.push(target === 'coverLetter' ? 'the cover letter' : target);
      where.set(claim.id, list);
    }
  }
  if (!where.size) return [];
  const one = where.size === 1;
  return [`The draft still cites ${[...where].map(([id, targets]) => `${id} (in ${joinAnd(targets)})`).join(', ')}, which ${one ? 'wasn\'t' : 'weren\'t'} found on ${one ? 'its page' : 'their pages'} when last checked: rewrite ${one ? 'that part' : 'those parts'} without ${one ? 'it' : 'them'} or cite verified claims, or fix the excerpt or source and save_research again.`];
}

/**
 * `{ draftChecks, nextSteps }` for the application's current draft, or null when it has none.
 * `reopened`: this verification found a blocking problem in a reviewed application, so the store
 * moved it back to draft (review M10). A submitted application stays submitted.
 */
function researchDraftReport(profile, app, { reopened = false } = {}) {
  const draft = app.draft;
  if (!draft) return null;
  const submitted = app.status === 'submitted';
  const checks = draftChecks(profile, app, draft).filter(check => RESEARCH_CHECK_CODES.includes(check.code))
    .map(({ target, code, severity, detail }) => ({ target, code, severity, detail }));
  const cited = target => citedSourcedClaims(app.research, target === 'coverLetter' ? draft.coverLetterResearchIds : draft.answers?.find(answer => answer.questionId === target)?.researchIds);
  const subject = target => (target === 'coverLetter' ? 'The cover letter' : target);
  const object = target => (target === 'coverLetter' ? 'the cover letter' : target);
  const named = claim => (claim.via.length ? `${claim.id} (behind ${claim.via.join(', ')})` : claim.id);
  const byCode = code => checks.filter(check => check.code === code);
  const nextSteps = [];
  // What to do once the text is fixed depends on where the application stands.
  const afterFix = reopened ? 'Then save_draft and review again.'
    : submitted ? 'The application was already submitted, so tell the student; fix this before reusing the text.'
      : 'Then save_draft. The draft can\'t be marked reviewed or submitted until then.';
  // Blocking first: withdrawn and not-found citations, one line per answer or letter.
  for (const check of byCode(RESEARCH_WITHDRAWN)) nextSteps.push(`${subject(check.target)}: ${check.detail} ${afterFix}`);
  for (const check of byCode(RESEARCH_NOT_FOUND)) {
    const claims = cited(check.target).filter(claim => claim.status === 'not_found');
    if (!claims.length) { nextSteps.push(`${subject(check.target)}: ${check.detail} ${afterFix}`); continue; }
    const one = claims.length === 1;
    const what = `${object(check.target)} cites ${joinAnd(claims.map(named))}, which ${one ? 'wasn\'t' : 'weren\'t'} found on ${one ? 'its page' : 'their pages'}`;
    const fix = `rewrite ${object(check.target)} without ${one ? 'it' : 'them'} or cite a verified claim`;
    if (reopened) nextSteps.push(`The application went back to draft because ${what}. ${fix.charAt(0).toUpperCase()}${fix.slice(1)}, save_draft, then review again.`);
    else if (submitted) nextSteps.push(`${subject(check.target)}${what.slice(object(check.target).length)}. ${afterFix}`);
    else nextSteps.push(`${subject(check.target)}${what.slice(object(check.target).length)}: ${fix}, ${BLOCKS_REVIEW}`);
  }
  // Then one line for the student about every unverified claim, wherever it is cited.
  const unverified = new Map();
  const unexplained = [];
  for (const check of byCode(RESEARCH_UNVERIFIED)) {
    const claims = cited(check.target).filter(claim => Object.hasOwn(UNVERIFIED_WORDS, claim.status));
    if (!claims.length) { unexplained.push(`${subject(check.target)}: ${check.detail}`); continue; }
    for (const claim of claims) {
      const item = unverified.get(claim.id) ?? { status: claim.status, targets: [] };
      item.targets.push(object(check.target));
      unverified.set(claim.id, item);
    }
  }
  if (unverified.size) nextSteps.push(`Tell the student these cited claims couldn't be checked: ${[...unverified].map(([id, { status, targets }]) => `${id} in ${joinAnd(targets)} (${UNVERIFIED_WORDS[status]})`).join('; ')}.`);
  nextSteps.push(...unexplained);
  return { draftChecks: checks, nextSteps };
}

function applicationListItem(profile, app, today) {
  const draft = app.draft;
  const counts = draft ? checkCounts(draftChecks(profile, app, draft)) : null;
  return {
    id: app.id, company: app.company, role: app.role, sector: app.sector, deadline: app.deadline,
    daysLeft: app.deadline ? daysBetween(today, app.deadline) : null,
    status: app.status, outcome: app.outcome, questionCount: app.questions.length,
    research: app.research ? app.research.status ?? null : null,
    researchCurrent: researchIsCurrent(app),
    draft: draft ? { id: draft.id, stale: !isDraftCurrent(profile, app), mustFix: counts.mustFix, improve: counts.improve } : null,
    aiPolicy: app.aiPolicy?.status ?? 'unknown',
    updatedAt: app.updatedAt,
  };
}
const questionsOut = app => app.questions.map(q => ({ id: q.id, text: q.text, maxWords: q.maxWords ?? null, maxChars: q.maxChars ?? null }));

// Draft answers are keyed by question id, so a question must keep its id for as long as it exists,
// and an id that any answer was saved under must never be handed to another question.
const questionKey = text => text.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase();
const GENERATED_ID = /^q(\d{1,9})$/u;

/**
 * Every question id the application still records: its questions, and the answers in its draft,
 * earlier drafts and review history. An id that was removed before any answer used it leaves no
 * trace and may be generated again; no answer can move, because none was ever stored under it.
 */
function usedQuestionIds(app) {
  if (!app) return [];
  const answers = [app.draft, ...(app.previousDrafts ?? []), ...(app.history ?? [])].flatMap(item => item?.answers ?? []);
  return [...app.questions.map(q => q.id), ...answers.map(answer => answer.questionId)];
}

/**
 * The question list save_application stores. `replace` (the questions field) replaces the list and
 * `add` (addQuestions) appends, skipping texts already listed. A question keeps an existing id:
 * an explicit id first, otherwise the id of the unclaimed existing question with the same
 * normalised text. Every other question gets q<n> after the highest n the application records
 * (usedQuestionIds), so inserting, reordering or removing questions never moves an answer.
 */
function buildQuestions({ replace, add, app }) {
  const current = app?.questions ?? [];
  const list = replace ?? current;
  const claimed = new Set(list.map(q => q.id).filter(Boolean));
  const byText = new Map();
  for (const q of current) {
    const key = questionKey(q.text);
    if (!claimed.has(q.id) && !byText.has(key)) byText.set(key, q.id);
  }
  const matched = list.map(q => {
    if (q.id) return q;
    const key = questionKey(q.text);
    const id = byText.get(key);
    if (!id) return q;
    byText.delete(key);
    return { ...q, id };
  });
  const known = new Set(matched.map(q => questionKey(q.text)));
  const skipped = [];
  const additions = (add ?? []).filter(q => {
    const key = questionKey(q.text);
    if (known.has(key)) { skipped.push(q.text); return false; }
    known.add(key);
    return true;
  });
  const all = [...matched, ...additions];
  const taken = new Set([...usedQuestionIds(app), ...all.map(q => q.id).filter(Boolean)]);
  let n = 0;
  for (const id of taken) n = Math.max(n, Number(GENERATED_ID.exec(id)?.[1] ?? 0));
  const questions = all.map(q => {
    let id = q.id;
    if (!id) {
      do { n += 1; id = `q${n}`; } while (taken.has(id));
      taken.add(id);
    }
    return { id, text: q.text, maxWords: q.maxWords ?? null, maxChars: q.maxChars ?? null };
  });
  return { questions, skipped };
}

function queryTerms(query) {
  return [...new Set((query.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter(term => !STOPWORDS.has(term)))];
}

// ---------------------------------------------------------------------------

/**
 * Builds the 19 tools over one store. Everything is injectable for tests:
 * - `store`: a BrainStore, or a function returning one (opened lazily; may throw ToolError);
 * - `dataDir`: the folder the store uses (exports go to `<dataDir>/exports`);
 * - `env`: for COPILOT_PORT/PORT and COPILOT_NO_BROWSER;
 * - `fetchImpl`, `lookup`: research verification (src/verify.mjs);
 * - `appFetch`: the quick status probe of the local workspace app;
 * - `clock`: "now" for deadlines, file names and verification timestamps;
 * - `pluginRoot`, `spawnImpl`, `platform`: open_workspace.
 */
export function createTools({
  store, dataDir, env = process.env, fetchImpl = globalThis.fetch, lookup, clock = () => new Date(),
  appFetch = globalThis.fetch, pluginRoot = PLUGIN_ROOT, spawnImpl, platform = process.platform,
} = {}) {
  if (typeof dataDir !== 'string' || !dataDir) throw new TypeError('createTools needs the dataDir the store uses.');
  if (!store) throw new TypeError('createTools needs a store.');
  const getStore = () => (typeof store === 'function' ? store() : store);
  const now = () => { const value = clock(); return value instanceof Date && Number.isFinite(value.getTime()) ? value : new Date(); };

  // Explicit profileId, else the active profile, else the only non-demo profile.
  function resolveProfile(s, profileId) {
    if (profileId !== undefined) {
      try { return s.getProfile(profileId); } catch (error) {
        if (error?.status === 404) throw new ToolError(`No profile has the id "${profileId}". Omit profileId to use the active profile, or call get_workspace.`);
        throw asToolError(error);
      }
    }
    const { active, own } = run(() => ({ active: s.getActiveProfileId(), own: s.listProfiles().filter(p => !p.isDemo) }));
    if (active) return run(() => s.getProfile(active));
    if (own.length === 1) return run(() => s.getProfile(own[0].id));
    if (own.length > 1) throw new ToolError(`There are ${own.length} profiles and none is active: ${own.map(p => `"${p.name}" (${p.id})`).join(', ')}. Ask the student which one is theirs and pass its id as profileId.`);
    throw new ToolError(NO_PROFILE);
  }
  const context = profileId => { const s = getStore(); return { s, profile: resolveProfile(s, profileId) }; };
  function findApp(profile, applicationId) {
    const app = profile.applications.find(item => item.id === applicationId);
    if (!app) throw new ToolError(`No application has the id "${applicationId}" in ${profile.name}'s profile. Call list_applications with filter "all" to find the right id.`);
    return app;
  }

  async function workspace() {
    let port;
    try { port = resolvePort(env); } catch (error) { return { url: null, problem: `${error.message} The workspace link cannot be found until it is fixed.` }; }
    const probe = await probeApp({ port, fetchImpl: appFetch, timeoutMs: PROBE_TIMEOUT_MS });
    if (probe.state !== 'running') return { url: null };
    return { url: appUrl(port), warning: dataDirWarning(probe.info, dataDir) };
  }
  const workspacePlace = url => (url ? `in the workspace at ${url}` : 'in the workspace (call open_workspace to start it and get the link)');
  async function confirmHow(profile, codes) {
    const { url } = await workspace();
    const which = codes.length ? ` (${codes.join(', ')})` : '';
    if (profile.settings.chatConfirmation) {
      return `Chat confirmation is on: show the student the exact text of each pending fact${which}, ask for an explicit yes, then call confirm_facts. They can also confirm them ${workspacePlace(url)}.`;
    }
    return `These facts${which} stay pending until the student confirms them ${workspacePlace(url)}, using the review queue. Chat confirmation is off; the student can turn it on in the workspace Settings.`;
  }

  function nextSteps(profile, { url, today }) {
    const steps = [];
    const summary = profileSummary(profile);
    const { confirmedFacts, pendingFacts, writingSamples } = summary.counts;
    if (confirmedFacts + pendingFacts === 0) steps.push('Add the student\'s CV with the build-profile skill: ask them to paste it, then propose_facts with atomic facts in their own words.');
    if (pendingFacts) {
      steps.push(profile.settings.chatConfirmation
        ? `${plural(pendingFacts, 'fact is', 'facts are')} waiting for confirmation: call open_workspace for the review queue, or (chat confirmation is on) show each fact's exact text and call confirm_facts after an explicit yes.`
        : `${plural(pendingFacts, 'fact is', 'facts are')} waiting for confirmation: call open_workspace so the student can confirm them${url ? ` at ${url}` : ''}.`);
    }
    if (confirmedFacts + pendingFacts > 0 && confirmedFacts < 10 && summary.interview.answered === 0) steps.push('Run a short profile interview (get_interview, then save_interview_answer) to add examples with real detail.');
    if (!writingSamples) steps.push('Add a writing sample to improve voice: ask for something the student wrote themselves (a past cover letter or personal statement), then update_voice with addSample.');
    const open = profile.applications.filter(app => app.status !== 'submitted' && app.outcome === 'none');
    const due = open.filter(app => app.deadline && app.deadline >= today && daysBetween(today, app.deadline) <= DUE_SOON_DAYS).sort((a, b) => a.deadline.localeCompare(b.deadline));
    if (due.length) steps.push(`${plural(due.length, 'application', 'applications')} due in the next ${DUE_SOON_DAYS} days: ${due.slice(0, 3).map(app => `${app.company}, ${app.role} (${app.deadline})`).join('; ')}${due.length > 3 ? '; …' : ''}.`);
    const overdue = open.filter(app => app.deadline && app.deadline < today);
    if (overdue.length) steps.push(`${plural(overdue.length, 'application is', 'applications are')} past the deadline but not marked submitted: ${overdue.slice(0, 3).map(app => `${app.company} (${app.deadline})`).join('; ')}. Ask whether it was submitted (update_application_status).`);
    const stale = open.filter(app => app.draft && !isDraftCurrent(profile, app));
    if (stale.length) steps.push(`${plural(stale.length, 'draft is', 'drafts are')} out of date because facts, role details or research changed: ${stale.slice(0, 3).map(app => app.company).join(', ')}. Re-check before submitting.`);
    if (!profile.applications.length) steps.push('No applications yet: when the student shares a job, save it with save_application (apply-to-job skill).');
    if (!steps.length) steps.push('Ready: ask which application to work on (apply-to-job) or which cover letter to write (write-cover-letter).');
    return steps;
  }

  // verify_research: "posting" sources are checked against the saved job description locally;
  // real URLs go to verifyClaims. With several sources the most informative wins.
  async function verifyAll(app, claims) {
    const stamp = now().toISOString();
    const web = claims.map(c => ({ id: c.id, sourceUrls: c.sourceUrls.filter(url => url !== POSTING_SOURCE), supportExcerpt: c.excerpt })).filter(c => c.sourceUrls.length);
    const results = web.length ? await verifyClaims(web, { fetchImpl, ...(lookup ? { lookup } : {}), now }) : [];
    const byId = new Map(results.map(result => [result.id, result]));
    return new Map(claims.map(claim => {
      const candidates = [];
      if (byId.has(claim.id)) candidates.push(byId.get(claim.id));
      if (claim.sourceUrls.includes(POSTING_SOURCE)) candidates.push(postingVerdict(app.jobDescription, claim.excerpt, stamp));
      if (!candidates.length) candidates.push({ status: 'skipped', url: null, checkedAt: stamp, detail: 'No source to check.' });
      const best = candidates.reduce((a, b) => (RANK[b.status] > RANK[a.status] ? b : a));
      return [claim.id, { status: best.status, checkedAt: best.checkedAt ?? stamp, url: best.url ?? null, detail: String(best.detail ?? '').slice(0, 4000) }];
    }));
  }

  // -------------------------------------------------------------------------

  const tools = [
    {
      name: 'get_workspace',
      title: 'Get the student\'s workspace',
      description: 'Read the student\'s Application Copilot workspace: profile, counts of confirmed and pending facts, writing samples, interview progress, settings (including chatConfirmation and spelling) and concrete, ordered nextSteps. Call this first in any conversation about job applications. workspaceUrl is the link to the local workspace app when it is running, otherwise null (open_workspace starts it). If profile is null, ask the student their name and target sectors and call create_profile.',
      inputSchema: objectSchema({ profileId: PROFILE_ID }),
      annotations: READ_ONLY,
      handler: async ({ profileId }) => {
        const s = getStore();
        const status = await workspace();
        let profile = null;
        let problem = null;
        try { profile = resolveProfile(s, profileId); } catch (error) {
          if (!(error instanceof ToolError) || profileId !== undefined) throw error;
          problem = error.message;
        }
        const today = localDate(now());
        const steps = [];
        if (status.warning) steps.push(status.warning);
        if (status.problem) steps.push(status.problem);
        if (!profile) steps.push(problem === NO_PROFILE ? 'Create a profile: ask the student their name and the sectors they are aiming for, then call create_profile.' : problem);
        else steps.push(...nextSteps(profile, { url: status.url, today }));
        const others = s.listProfiles().filter(p => !p.isDemo);
        return {
          dataDir,
          workspaceUrl: status.url,
          profile: profile ? profileSummary(profile) : null,
          nextSteps: steps,
          ...(others.length > 1 ? { profiles: others.map(p => ({ id: p.id, name: p.name, active: p.active })) } : {}),
        };
      },
    },
    {
      name: 'create_profile',
      title: 'Create the student\'s profile',
      description: 'Create the student\'s profile and make it the active one. Ask the student first for the name to use (a first name is fine) and the sectors they are aiming for. Call it only when get_workspace shows no profile; never create a second profile for the same student.',
      inputSchema: objectSchema({
        name: str('The name the student wants to use, e.g. their first name.', 200),
        sectors: { type: 'array', minItems: 1, maxItems: SECTORS.length, items: { type: 'string', enum: [...SECTORS] }, description: `The sectors the student is aiming for: ${SECTORS.join(', ')}.` },
      }, ['name', 'sectors']),
      annotations: writes(),
      handler: ({ name, sectors }) => {
        if (!name.trim()) throw new ToolError('name must not be blank: ask the student what name to use.');
        const s = getStore();
        const created = run(() => s.createProfile({ name: name.trim(), sectors }));
        const profile = run(() => s.setActiveProfile(created.id));
        return {
          profile: profileSummary(profile),
          active: true,
          nextSteps: ['Ask the student to paste their CV (and something they wrote themselves) and use the build-profile skill to propose facts.'],
        };
      },
    },
    {
      name: 'list_facts',
      title: 'List facts about the student',
      description: 'List facts about the student. By default only confirmed facts, the only ones you may use as evidence; cite them by code (F12). Pass query with 3–8 keywords from a question or requirement to rank the most relevant facts first, and category to filter. Use status "all" before proposing facts, to avoid duplicates.',
      inputSchema: objectSchema({
        profileId: PROFILE_ID,
        status: { type: 'string', enum: ['confirmed', 'pending', 'all'], description: 'confirmed (default): usable as evidence. pending: waiting for the student. all: every fact, including rejected and superseded ones.' },
        query: str('Keywords to rank facts by, e.g. "team deadline budget committee". Facts matching none of them are left out.', 500),
        category: str('Only facts in this category (case-insensitive), e.g. "experience".', 200),
        limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Most facts to return (default 50, at most 200).' },
      }),
      annotations: READ_ONLY,
      handler: ({ profileId, status = 'confirmed', query, category, limit = 50 }) => {
        const { profile } = context(profileId);
        const wanted = { confirmed: 'verified', pending: 'pending', all: null }[status];
        let items = profile.memories.map((m, index) => ({ m, index })).filter(({ m }) => !wanted || m.status === wanted);
        if (category) items = items.filter(({ m }) => m.category.toLowerCase() === category.trim().toLowerCase());
        const terms = query ? queryTerms(query) : [];
        if (terms.length) {
          items = items.map(item => ({ ...item, score: terms.filter(term => `${item.m.category} ${item.m.label} ${item.m.content}`.toLowerCase().includes(term)).length }))
            .filter(item => item.score > 0).sort((a, b) => b.score - a.score || a.index - b.index);
        }
        const facts = items.slice(0, limit).map(({ m }) => factOut(profile, m));
        const result = { status, facts, total: items.length };
        if (items.length > facts.length) result.more = `${items.length - facts.length} more match: raise limit (at most 200) or narrow the query.`;
        if (query && !terms.length) result.note = 'The query had no usable keywords (words of 3+ letters), so it was ignored.';
        else if (terms.length && !items.length) result.note = 'No fact matches these keywords. Try other keywords, or list without a query.';
        const pending = profile.memories.filter(m => m.status === 'pending').length;
        if (status === 'confirmed' && pending) result.pendingNote = `${plural(pending, 'more fact is', 'more facts are')} pending; they cannot be cited until the student confirms them.`;
        return result;
      },
    },
    {
      name: 'propose_facts',
      title: 'Propose facts for the student to confirm',
      description: 'Save new facts about the student as pending, for the student to confirm. Each fact is one atomic, true statement in the student\'s own words, from what they wrote or said (CV, a document, this chat, an interview); never infer, embellish or invent. Pending facts cannot be cited until confirmed, and confirmHow says how the student confirms them. Duplicates of existing facts are skipped; to correct a confirmed fact, propose the new version with supersedes set to the old code.',
      inputSchema: objectSchema({
        profileId: PROFILE_ID,
        facts: {
          type: 'array', minItems: 1, maxItems: 100, description: 'The facts to propose, at most 100 per call.',
          items: objectSchema({
            category: str('A short category, e.g. education, experience, project, leadership, skill, award, eligibility.', 200),
            label: str('Where the fact comes from: role, organisation and dates, e.g. "Barista, Café Nero, 2024–25".', 1000),
            content: str('One atomic fact in the student\'s own words.', 4000),
            source: { type: 'string', enum: ['cv', 'chat', 'document', 'interview'], description: 'Where you got it (default chat).' },
            supersedes: str('Code (F12) or id of the confirmed fact this one corrects or updates.', 200),
          }, ['category', 'label', 'content']),
        },
      }, ['facts']),
      annotations: writes({ idempotent: true }),
      handler: async ({ profileId, facts }) => {
        const { s, profile } = context(profileId);
        const items = facts.map(fact => ({
          category: fact.category, label: fact.label, content: fact.content,
          source: { kind: fact.source ?? 'chat', label: 'Proposed by the assistant; confirm before use' },
          ...(fact.supersedes ? { supersedes: fact.supersedes } : {}),
        }));
        const result = run(() => s.proposeMemories(profile.id, items));
        const skipped = result.skipped.map(item => ({
          index: item.index, reason: item.reason, existingCode: item.existingCode,
          detail: item.reason === 'duplicate' ? `Already saved as ${item.existingCode}.` : `supersedes must name a confirmed fact${item.existingCode ? ` (${item.existingCode} is not confirmed)` : ' (not found)'}.`,
        }));
        return {
          created: result.created,
          skipped,
          pendingTotal: result.profile.memories.filter(m => m.status === 'pending').length,
          confirmHow: await confirmHow(result.profile, result.created.map(item => item.code)),
        };
      },
    },
    {
      name: 'confirm_facts',
      title: 'Confirm or reject pending facts (chat)',
      description: 'Confirm or reject pending facts on the student\'s behalf, in chat. Use it only when chat confirmation is on (get_workspace settings.chatConfirmation) AND you have shown the student the exact text of each fact in this conversation (or your edited text, sent as content) and they explicitly said yes. Never call it on your own judgement or on an implied yes. Confirmed facts become evidence for drafts; rejected facts are never used. When chat confirmation is off, it returns the workspace link: send the student there instead.',
      inputSchema: objectSchema({
        profileId: PROFILE_ID,
        decisions: {
          type: 'array', minItems: 1, maxItems: 100, description: 'One decision per pending fact the student answered.',
          items: objectSchema({
            fact: str('The fact code (F12) or id.', 200),
            action: { type: 'string', enum: ['confirm', 'reject'], description: 'confirm only after an explicit yes to the exact text; reject when the student says it is wrong or unwanted.' },
            content: str('Corrected text the student explicitly approved, replacing the fact\'s content.', 4000),
          }, ['fact', 'action']),
        },
      }, ['decisions']),
      annotations: writes(),
      handler: async ({ profileId, decisions }) => {
        const { s, profile } = context(profileId);
        if (profile.settings.chatConfirmation !== true) {
          const { url } = await workspace();
          const count = decisions.length;
          throw new ToolError(`Chat confirmation is off: ask the student to confirm ${count === 1 ? 'this fact' : `these ${count} facts`} ${url ? `in the workspace at ${url}` : 'in the workspace (call open_workspace to start it and get the link)'} (or turn on chat confirmation in Settings).`);
        }
        const updated = run(() => s.reviewMemories(profile.id, decisions.map(d => ({ memoryId: d.fact, action: d.action, ...(d.content !== undefined ? { content: d.content } : {}) })), { via: 'chat' }));
        const out = { confirmed: [], rejected: [] };
        for (const decision of decisions) {
          const m = findMemory(updated, decision.fact);
          if (m) (decision.action === 'confirm' ? out.confirmed : out.rejected).push({ id: m.id, code: m.code });
        }
        return { ...out, pendingLeft: updated.memories.filter(m => m.status === 'pending').length };
      },
    },
    {
      name: 'get_voice',
      title: 'Get the student\'s writing voice',
      description: 'Read how the student writes: their writing preferences, spelling setting (en-GB, en-US or auto) and writing samples. Call it before drafting and mirror the samples\' vocabulary, sentence length and tone. flaggedPhrases lists the stock phrases check_draft will flag, so avoid them; phrases that appear in the student\'s own samples are not flagged and are listed in allowedFromSamples.',
      inputSchema: objectSchema({ profileId: PROFILE_ID }),
      annotations: READ_ONLY,
      handler: ({ profileId }) => {
        const { profile } = context(profileId);
        // The same list checkDraft uses, so get_voice and check_draft can never disagree.
        const allowed = new Set(phrasesInSamples(profile));
        return {
          writingPreferences: profile.writingPreferences,
          spelling: profile.settings.spelling,
          samples: profile.writingSamples.map(sample => {
            const chars = countChars(sample.text);
            return chars > SAMPLE_PREVIEW_CHARS
              ? { id: sample.id, label: sample.label, text: [...sample.text].slice(0, SAMPLE_PREVIEW_CHARS).join(''), chars, truncated: true }
              : { id: sample.id, label: sample.label, text: sample.text, chars };
          }),
          flaggedPhrases: AI_PHRASES.map(entry => entry.label).filter(label => !allowed.has(label)),
          allowedFromSamples: [...allowed],
        };
      },
    },
    {
      name: 'update_voice',
      title: 'Update the student\'s writing voice',
      description: 'Change how drafts should sound: add a writing sample (text the student wrote themselves, such as a past cover letter or personal statement), remove a sample, set spelling, or save writing preferences in the student\'s own words. Send at least one field. Changing samples or preferences marks existing drafts as out of date. Never write or paraphrase a sample yourself.',
      inputSchema: objectSchema({
        profileId: PROFILE_ID,
        writingPreferences: { type: 'string', maxLength: 10000, description: 'Tone and style preferences in the student\'s words, e.g. words to avoid, how formal to sound. Replaces the current text; an empty string clears it.' },
        spelling: { type: 'string', enum: [...SPELLINGS], description: 'en-GB, en-US, or auto (follow the employer).' },
        addSample: objectSchema({
          label: str('What it is and when, e.g. "Cover letter, Boots, 2024".', 200),
          text: str('The student\'s own writing, exactly as they wrote it.', 20000),
        }, ['label', 'text'], 'A writing sample to add: something the student wrote themselves (at most 10 samples).'),
        removeSampleId: str('Id of a writing sample to delete (from get_voice).', 200),
      }),
      annotations: writes(),
      handler: ({ profileId, writingPreferences, spelling, addSample, removeSampleId }) => {
        if (writingPreferences === undefined && spelling === undefined && addSample === undefined && removeSampleId === undefined) {
          throw new ToolError('Nothing to change: send writingPreferences, spelling, addSample or removeSampleId.');
        }
        const { s, profile } = context(profileId);
        let current = profile;
        const changed = [];
        if (removeSampleId !== undefined) {
          if (!current.writingSamples.some(sample => sample.id === removeSampleId)) throw new ToolError(`No writing sample has the id "${removeSampleId}". Call get_voice for the sample ids.`);
          current = run(() => s.deleteWritingSample(current.id, removeSampleId));
          changed.push('removed a writing sample');
        }
        if (addSample !== undefined) {
          try { current = s.addWritingSample(current.id, addSample); } catch (error) {
            if (error?.status === 409) throw new ToolError(`${error.message}: call update_voice with removeSampleId (ids from get_voice), then add the new sample.`);
            throw asToolError(error);
          }
          changed.push('added a writing sample');
        }
        if (writingPreferences !== undefined && writingPreferences !== current.writingPreferences) {
          current = run(() => s.updateProfile(current.id, { writingPreferences }));
          changed.push('updated writing preferences');
        }
        if (spelling !== undefined && spelling !== current.settings.spelling) {
          current = run(() => s.updateSettings(current.id, { spelling }));
          changed.push(`set spelling to ${spelling}`);
        }
        const brainChanged = current.brainRevision !== profile.brainRevision;
        return {
          changed,
          writingPreferences: current.writingPreferences,
          spelling: current.settings.spelling,
          samples: current.writingSamples.map(sample => ({ id: sample.id, label: sample.label, chars: countChars(sample.text) })),
          ...(brainChanged && profile.applications.some(app => app.draft) ? { note: 'Existing drafts are now marked out of date; re-check them before submitting.' } : {}),
        };
      },
    },
    {
      name: 'get_interview',
      title: 'Get profile-interview questions',
      description: 'Get the student\'s profile-interview progress and the next unanswered questions (id, section, prompt, hint), chosen for their sectors. Use it to draw out examples with real detail: situation, what the student did themselves, the result and what they learned. Ask one question at a time in your own words, then save the answer with save_interview_answer.',
      inputSchema: objectSchema({
        profileId: PROFILE_ID,
        limit: { type: 'integer', minimum: 1, maximum: 10, description: 'How many next questions to return (default 5, at most 10).' },
      }),
      annotations: READ_ONLY,
      handler: ({ profileId, limit = 5 }) => {
        const { profile } = context(profileId);
        const questions = getInterviewQuestions(profile.sectors);
        const answered = new Set(profile.interview.answers.map(answer => answer.questionId));
        const skipped = new Set(profile.interview.skippedQuestionIds);
        const open = questions.filter(q => !answered.has(q.id) && !skipped.has(q.id));
        const revisit = questions.filter(q => skipped.has(q.id) && !answered.has(q.id));
        const list = (open.length ? open : revisit).slice(0, limit).map(({ id, section, prompt, hint }) => ({ id, section, prompt, hint }));
        return {
          progress: interviewProgress(profile),
          nextQuestions: list,
          ...(!open.length ? { note: revisit.length ? 'Every question is answered or skipped; these are skipped ones the student could revisit.' : 'Every interview question is answered.' } : {}),
        };
      },
    },
    {
      name: 'save_interview_answer',
      title: 'Save a profile-interview answer',
      description: 'Save the student\'s answer to a profile-interview question, or record that they skipped it (skip: true). The answer, or the atomic facts you split it into (facts: 1–20, each in the student\'s own words), become pending facts the student must confirm; save only what the student actually said and agreed. Returns the pending fact codes.',
      inputSchema: objectSchema({
        profileId: PROFILE_ID,
        questionId: str('The question id from get_interview.', 200),
        answer: str('The student\'s answer in their own words, as they agreed it.', 20000),
        skip: { type: 'boolean', description: 'true to record that the student skipped this question (send no answer).' },
        facts: {
          type: 'array', minItems: 1, maxItems: 20, description: 'Optional: the answer split into atomic facts, in the student\'s own words. Saved as pending facts instead of one fact holding the whole answer.',
          items: objectSchema({
            category: str('A short category, e.g. experience, leadership.', 200),
            label: str('Role, organisation and dates the fact belongs to.', 1000),
            content: str('One atomic fact in the student\'s own words.', 4000),
          }, ['category', 'label', 'content']),
        },
      }, ['questionId']),
      annotations: writes(),
      handler: async ({ profileId, questionId, answer, skip, facts }) => {
        const { s, profile } = context(profileId);
        const question = getInterviewQuestions(profile.sectors).find(q => q.id === questionId);
        if (!question) throw new ToolError(`"${questionId}" is not an interview question for this profile's sectors (${profile.sectors.join(', ')}). Use an id from get_interview.`);
        if (skip === true) {
          if (answer !== undefined || facts !== undefined) throw new ToolError('Send either skip: true or an answer, not both.');
          const updated = run(() => s.setInterviewProgress(profile.id, { skippedQuestionIds: [...new Set([...profile.interview.skippedQuestionIds, questionId])] }));
          return { skipped: true, questionId, progress: interviewProgress(updated) };
        }
        if (!nonEmpty(answer)) throw new ToolError('answer is required: send the student\'s answer in their own words, or skip: true if they want to skip this question.');
        const result = run(() => s.saveInterviewAnswer(profile.id, { questionId, question: question.prompt, section: question.section, answer, ...(facts ? { facts } : {}) }, { detailed: true }));
        const created = result.created.map(item => ({ ...item, status: 'pending' }));
        return {
          fact: created[0] ?? null,
          facts: created,
          ...(result.skipped.length ? { skippedFacts: result.skipped.map(item => ({ index: item.index, reason: item.reason, existingCode: item.existingCode })) } : {}),
          progress: interviewProgress(result.profile),
          confirmHow: await confirmHow(result.profile, created.map(item => item.code)),
        };
      },
    },
    {
      name: 'list_applications',
      title: 'List the student\'s applications',
      description: 'List the student\'s job applications with deadline, days left, status, outcome, research status, draft state (out-of-date flag, must-fix and improve counts) and AI policy. Sorted by deadline, soonest first, blank deadlines last. Check it before save_application, so you update an existing application instead of creating a duplicate.',
      inputSchema: objectSchema({
        profileId: PROFILE_ID,
        filter: { type: 'string', enum: ['active', 'all', 'submitted'], description: 'active (default): not yet submitted and no outcome. submitted: recorded as submitted. all: everything.' },
      }),
      annotations: READ_ONLY,
      handler: ({ profileId, filter = 'active' }) => {
        const { profile } = context(profileId);
        const today = localDate(now());
        const keep = { active: app => app.status !== 'submitted' && app.outcome === 'none', submitted: app => app.status === 'submitted', all: () => true }[filter];
        const applications = profile.applications.filter(keep)
          .sort((a, b) => (a.deadline ? 0 : 1) - (b.deadline ? 0 : 1) || a.deadline.localeCompare(b.deadline) || String(b.updatedAt).localeCompare(String(a.updatedAt)))
          .map(app => applicationListItem(profile, app, today));
        return { filter, applications, ...(filter !== 'all' && applications.length < profile.applications.length ? { hiddenByFilter: profile.applications.length - applications.length } : {}) };
      },
    },
    {
      name: 'get_application',
      title: 'Get one application in full',
      description: 'Read one application in full: the job description, questions (ids, kinds, limits), AI policy, research claims with their verification, and the current draft with per-answer word and character counts and checks grouped by severity. Call it before drafting or editing. research.current says whether the research can be reused; draft.id is the baseDraftId that save_draft needs.',
      inputSchema: objectSchema({ profileId: PROFILE_ID, applicationId: APPLICATION_ID }, ['applicationId']),
      annotations: READ_ONLY,
      handler: ({ profileId, applicationId }) => {
        const { profile } = context(profileId);
        const app = findApp(profile, applicationId);
        const research = app.research;
        const draft = app.draft;
        let draftOut = null;
        if (draft) {
          const checks = draftChecks(profile, app, draft);
          const counts = new Map(answerCounts(app, draft).map(item => [item.questionId, item]));
          draftOut = {
            id: draft.id, current: isDraftCurrent(profile, app), stale: draft.stale === true, humanEdited: draft.humanEdited === true,
            mode: draft.mode, host: draft.host ?? '', createdAt: draft.createdAt ?? null,
            coverLetter: draft.coverLetter ?? '', coverLetterCounts: coverLetterCounts(draft.coverLetter),
            coverLetterEvidence: (draft.coverLetterEvidenceIds ?? []).map(id => factRef(profile, id)), coverLetterResearchIds: draft.coverLetterResearchIds ?? [],
            answers: draft.answers.map(answer => ({
              questionId: answer.questionId, text: answer.text,
              ...(counts.get(answer.questionId) ?? { words: countWords(answer.text), chars: countChars(answer.text), maxWords: null, maxChars: null }),
              evidence: (answer.evidenceIds ?? []).map(id => factRef(profile, id)), researchIds: answer.researchIds ?? [],
            })),
            missingFacts: draft.missingFacts ?? [], warnings: draft.warnings ?? [],
            checks: groupChecks(checks), counts: checkCounts(checks), critique: draft.critique ?? null,
          };
        }
        const claims = claimLists(research);
        return {
          id: app.id, company: app.company, role: app.role, sector: app.sector, location: app.location ?? '',
          url: app.url ?? '', companyUrl: app.companyUrl ?? '', deadline: app.deadline, status: app.status, outcome: app.outcome, notes: app.notes,
          aiPolicy: app.aiPolicy,
          jobDescription: app.jobDescription,
          questions: app.questions.map(q => ({ id: q.id, text: q.text, kind: classifyQuestion(q.text), maxWords: q.maxWords ?? null, maxChars: q.maxChars ?? null })),
          research: research ? {
            id: research.id, mode: research.mode, status: research.status ?? null, current: researchIsCurrent(app), host: research.host ?? '',
            summary: research.summary ?? '', retrievedAt: research.retrievedAt ?? null,
            companyFacts: (research.companyFacts ?? []).map(claimOut), requirements: (research.requirements ?? []).map(claimOut), hiringPriorities: (research.hiringPriorities ?? []).map(claimOut),
            unknowns: research.unknowns ?? [], sources: research.sources ?? [], warnings: research.warnings ?? [],
            verified: claims.filter(c => c?.verification?.status === 'verified').length, total: claims.length,
          } : null,
          draft: draftOut,
          previousDrafts: app.previousDrafts.map(d => ({ id: d.id, createdAt: d.createdAt ?? null, mode: d.mode, humanEdited: d.humanEdited === true })),
          history: app.history.map(h => ({ status: h.status, timestamp: h.timestamp, draftId: h.draftId })),
          updatedAt: app.updatedAt,
        };
      },
    },
    {
      name: 'save_application',
      title: 'Create or update an application',
      description: 'Create an application, or update one by passing applicationId (then send only the fields that change). Creating needs company, role, sector and jobDescription (the posting text, requirements kept verbatim). questions replaces the whole question list; addQuestions appends, which is what you want for a single new question. Changing company, role, sector, url, companyUrl or jobDescription discards the saved research; changing questions, location, deadline, notes or aiPolicy keeps it.',
      inputSchema: objectSchema({
        profileId: PROFILE_ID,
        applicationId: str('Omit to create a new application; give it to update that application.', 200),
        company: str('Employer name.', 1000),
        role: str('Role or programme title, as the posting names it.', 1000),
        sector: { type: 'string', enum: [...SECTORS], description: `One of: ${SECTORS.join(', ')}.` },
        url: { type: 'string', maxLength: 4000, pattern: `^(${URL_PATTERN.slice(1, -1)})?$`, description: 'The job posting URL (http or https), or "" to clear it.' },
        companyUrl: { type: 'string', maxLength: 4000, pattern: `^(${URL_PATTERN.slice(1, -1)})?$`, description: 'The employer\'s website (http or https), or "" to clear it.' },
        location: { type: 'string', maxLength: 4000, description: 'Office or location, e.g. "London (hybrid)".' },
        deadline: { type: 'string', maxLength: 10, pattern: '^(\\d{4}-\\d{2}-\\d{2})?$', description: 'Application deadline as YYYY-MM-DD, or "" when there is none.' },
        jobDescription: str('The posting text, with requirements kept verbatim. Needed to create an application.', 100000),
        questions: { type: 'array', maxItems: 100, items: QUESTION, description: 'REPLACES the whole question list (answers to questions you leave out are dropped from future drafts). Send every question, in form order, with its id from get_application. Questions keep their ids however you reorder them, so saved answers stay with their questions; a new question gets an id never used before. To add one question, use addQuestions instead.' },
        addQuestions: { type: 'array', minItems: 1, maxItems: 20, items: QUESTION, description: 'Questions to append to the existing list; ids are generated as q<n> when missing. A question whose text is already in the list is skipped.' },
        notes: { type: 'string', maxLength: 10000, description: 'Free notes, e.g. the AI policy wording and where it was found. Replaces the current notes.' },
        aiPolicy: objectSchema({
          status: { type: 'string', enum: [...AI_POLICY_STATUSES], description: 'unknown (not checked, or the pages would not load), none_found (only after reading the posting, the form declarations and the advice and FAQ pages), allowed, conditional, own_draft_first (the student writes first; AI may refine), or banned.' },
          quote: { type: 'string', maxLength: 1000, description: 'The employer\'s exact words about AI use.' },
          url: { type: 'string', maxLength: 2000, pattern: `^(posting|${URL_PATTERN.slice(1, -1)})?$`, description: 'Where the policy was found: an http(s) URL, or "posting" when the saved job description states it.' },
        }, ['status'], 'The employer\'s stated policy on AI-written applications (from the posting, form or careers site). The check date is set for you.'),
      }),
      annotations: writes(),
      handler: ({ profileId, applicationId, addQuestions, aiPolicy, ...fields }) => {
        const { s, profile } = context(profileId);
        const patch = {};
        for (const key of ['company', 'role', 'sector', 'url', 'companyUrl', 'location', 'deadline', 'jobDescription', 'notes']) if (fields[key] !== undefined) patch[key] = fields[key];
        if (aiPolicy !== undefined) patch.aiPolicy = { status: aiPolicy.status, quote: aiPolicy.quote ?? '', url: aiPolicy.url ?? '', checkedAt: now().toISOString() };
        const existing = applicationId === undefined ? null : findApp(profile, applicationId);
        let skippedQuestions = [];
        if (fields.questions !== undefined || addQuestions !== undefined) {
          ({ questions: patch.questions, skipped: skippedQuestions } = buildQuestions({ replace: fields.questions, add: addQuestions, app: existing }));
        }
        let updated;
        let app;
        if (!existing) {
          const missing = ['company', 'role', 'sector', 'jobDescription'].filter(key => !nonEmpty(patch[key]));
          if (missing.length) throw new ToolError(`To create an application, also send ${missing.join(', ')}. jobDescription is the posting text (ask the student to paste it if you cannot read it). To update an existing application, pass its applicationId (list_applications).`);
          const duplicate = profile.applications.find(item => item.company.trim().toLowerCase() === patch.company.trim().toLowerCase() && item.role.trim().toLowerCase() === patch.role.trim().toLowerCase());
          updated = run(() => s.createApplication(profile.id, { questions: [], ...patch }));
          app = updated.applications.at(-1);
          return {
            created: true, application: { id: app.id, company: app.company, role: app.role, sector: app.sector, deadline: app.deadline, status: app.status, aiPolicy: app.aiPolicy, questions: questionsOut(app) },
            researchKept: false,
            ...(skippedQuestions.length ? { skippedQuestions } : {}),
            ...(duplicate ? { warning: `An application for ${duplicate.company}, ${duplicate.role} already exists (${duplicate.id}). If this is the same job, update that one instead and ignore this new one.` } : {}),
          };
        }
        if (!Object.keys(patch).length) throw new ToolError('Nothing to update: send the fields that change (for example deadline, questions, addQuestions, notes or aiPolicy).');
        // The question list was built from the snapshot read above: if the application changed since
        // (for example in the app), the store refuses with 409 instead of overwriting that edit.
        updated = run(() => s.updateApplication(profile.id, existing.id, { ...patch, expectedInputRevision: existing.inputRevision }));
        app = updated.applications.find(item => item.id === existing.id);
        const researchKept = Boolean(existing.research) && Boolean(app.research);
        const draftStale = Boolean(app.draft) && !isDraftCurrent(updated, app);
        const notes = [];
        if (existing.research && !app.research) notes.push('The role details changed, so the saved research was discarded: research again before drafting.');
        if (draftStale && isDraftCurrent(profile, existing)) notes.push('The saved draft is now out of date because the questions or role details changed.');
        return {
          created: false, application: { id: app.id, company: app.company, role: app.role, sector: app.sector, deadline: app.deadline, status: app.status, aiPolicy: app.aiPolicy, questions: questionsOut(app) },
          researchKept, draftStale,
          ...(skippedQuestions.length ? { skippedQuestions } : {}),
          ...(notes.length ? { note: notes.join(' ') } : {}),
        };
      },
    },
    {
      name: 'save_research',
      title: 'Save employer research',
      description: 'Save employer research you did with your own web tools, so drafts can cite it. Each company fact and requirement needs sourceUrls and an excerpt copied verbatim from the page (or "posting" for the saved job description); hiring priorities are your inferences and must cite supportingClaimIds. Posting excerpts are checked here against the saved job description; web excerpts are saved as "unchecked" without any network access, so call verify_research next to check them on their pages. Saving replaces the application\'s previous research, so keep claim ids stable.',
      inputSchema: objectSchema({
        profileId: PROFILE_ID,
        applicationId: APPLICATION_ID,
        summary: str('3–5 sentences: what the employer and team do, and what the role asks for.', 10000),
        companyFacts: { type: 'array', maxItems: 50, items: claimSchema(), description: 'Checkable facts about the employer (products, clients, values, news), each with its source and verbatim excerpt.' },
        requirements: { type: 'array', maxItems: 50, items: claimSchema(), description: 'What the posting or programme actually asks for, in the employer\'s wording.' },
        hiringPriorities: { type: 'array', maxItems: 50, items: claimSchema({ priority: true }), description: 'Your inferences about what will matter most, each citing supportingClaimIds.' },
        unknowns: { type: 'array', maxItems: 50, items: str('Something you looked for and could not find.', 2000), description: 'What you looked for and did not find, e.g. "No AI policy found on the careers site".' },
        host: HOST_FIELD,
      }, ['applicationId', 'summary', 'companyFacts', 'requirements']),
      // Closed-world on purpose: hosts that refuse open-world tools without approval (Codex under
      // approval_policy="never") can still save research. Web checks live in verify_research.
      annotations: writes(),
      handler: ({ profileId, applicationId, summary, companyFacts, requirements, hiringPriorities = [], unknowns = [], host }) => {
        const { s, profile } = context(profileId);
        const app = findApp(profile, applicationId);
        // Ids exactly as the store assigns them, so verification results line up.
        const ids = new Set();
        const prepare = (items, prefix) => items.map((item, index) => {
          const id = item.id ?? `${prefix}-${index + 1}`;
          if (ids.has(id)) throw new ToolError(`Duplicate research claim id "${id}": give every claim a unique id (at most 40 characters).`);
          ids.add(id);
          return { ...item, id, sourceUrls: item.sourceUrls ?? [], excerpt: item.excerpt ?? '' };
        });
        const lists = { companyFacts: prepare(companyFacts, 'fact'), requirements: prepare(requirements, 'req'), hiringPriorities: prepare(hiringPriorities, 'pri') };
        const supporting = new Set([...lists.companyFacts, ...lists.requirements].map(claim => claim.id));
        for (const priority of lists.hiringPriorities) {
          const bad = priority.supportingClaimIds.filter(id => !supporting.has(id));
          if (bad.length) throw new ToolError(`Hiring priority ${priority.id} cites unknown supportingClaimIds: ${bad.join(', ')}. supportingClaimIds must name companyFacts or requirements ids from this same save.`);
        }
        // If the role changed since it was read, the store refuses the save (409).
        const expected = { expectedRoleRevision: app.roleRevision, expectedInputRevision: app.inputRevision };
        const stamp = now().toISOString();
        const toStore = claim => ({
          id: claim.id, text: claim.text, sourceUrls: claim.sourceUrls, excerpt: claim.excerpt,
          ...(claim.publishedAt ? { publishedAt: claim.publishedAt } : {}),
          ...(claim.supportingClaimIds ? { supportingClaimIds: claim.supportingClaimIds } : {}),
          verification: localVerdict(app.jobDescription, claim, stamp),
        });
        const updated = run(() => s.saveHostResearch(profile.id, app.id, {
          summary, unknowns, host: host ?? '',
          companyFacts: lists.companyFacts.map(toStore), requirements: lists.requirements.map(toStore), hiringPriorities: lists.hiringPriorities.map(toStore),
        }, expected));
        // Report what was stored, not what was sent: a claim whose id, sources and excerpt are all
        // unchanged keeps its earlier result (review L21), so an identical re-save stays verified or
        // not_found instead of going back to unchecked.
        const saved = updated.applications.find(item => item.id === app.id);
        const { claims, verified, unchecked, hint } = researchResult(saved.research, { retry: 'then call save_research again with the same ids.' });
        const stored = claimLists(saved.research);
        const sentUnchecked = new Set([...lists.companyFacts, ...lists.requirements].filter(claim => localVerdict(app.jobDescription, claim, stamp).status === 'unchecked').map(claim => claim.id));
        const kept = stored.filter(claim => sentUnchecked.has(claim.id) && claim.verification.status !== 'unchecked').map(claim => claim.id);
        const toVerify = stored.filter(claim => hasWebSource(claim) && NEEDS_VERIFY.has(claim.verification.status)).map(claim => claim.id);
        const next = [
          ...(toVerify.length ? [`Call verify_research with this applicationId to check ${toVerify.length === 1 ? 'the web excerpt' : `${toVerify.length} web excerpts`} that still ${toVerify.length === 1 ? 'needs' : 'need'} checking (${toVerify.join(', ')}) against ${toVerify.length === 1 ? 'its page' : 'their pages'}. The host may ask the student to approve it, because it fetches public pages.`] : []),
          ...citedNotFoundNote(saved),
        ].join(' ');
        return {
          researchId: saved.research.id,
          status: saved.research.status,
          verified,
          unchecked,
          total: claims.length,
          claims,
          ...(kept.length ? { keptResults: kept } : {}),
          ...(hint ? { hint } : {}),
          ...(next ? { next } : {}),
          ...(app.draft ? { note: 'The existing draft is now out of date: re-check it against the new research before submitting.' } : {}),
        };
      },
    },
    {
      name: 'verify_research',
      title: 'Check research excerpts on their pages',
      description: 'Check the saved research\'s quoted excerpts against their live web pages; the research is already saved by save_research, and this step only records whether each excerpt is really on its page. By default it checks every claim with a web source that is unchecked, not_found or unreachable; pass claimIds to choose. If the host refuses this call or the student declines it, the claims stay "unchecked" and can still be cited, but tell the student which ones are unverified. When there is a draft, the result also gives its research checks (draftChecks) and what to do about them (nextSteps).',
      inputSchema: objectSchema({
        profileId: PROFILE_ID,
        applicationId: APPLICATION_ID,
        claimIds: { type: 'array', minItems: 1, maxItems: 150, items: str('A research claim id from save_research or get_application, e.g. fact-1.', 40), description: 'The claims to check. Omit it to check every web claim that is unchecked, not_found or unreachable.' },
      }, ['applicationId']),
      annotations: writes({ idempotent: true, openWorld: true }),
      handler: async ({ profileId, applicationId, claimIds }) => {
        const { s, profile } = context(profileId);
        const app = findApp(profile, applicationId);
        const research = app.research;
        if (!research) throw new ToolError('This application has no saved research: research the employer, call save_research, then verify_research.');
        if (research.mode !== 'host') throw new ToolError('This application\'s research was made in the workspace, not with save_research, so there is nothing to check here.');
        const all = claimLists(research);
        let selected;
        if (claimIds) {
          const byId = new Map(all.map(claim => [claim.id, claim]));
          const unknown = claimIds.filter(id => !byId.has(id));
          if (unknown.length) throw new ToolError(`Unknown research claim ids: ${unknown.join(', ')}. Use the claim ids from save_research or get_application.`);
          const sourceless = claimIds.filter(id => !byId.get(id).sourceUrls.length);
          if (sourceless.length) throw new ToolError(`No source to check for ${sourceless.join(', ')}: hiring priorities are your inferences, so leave them out of claimIds.`);
          selected = [...new Set(claimIds)].map(id => byId.get(id));
        } else {
          selected = all.filter(claim => hasWebSource(claim) && RECHECK.has(claim.verification?.status));
        }
        const retry = 'then save_research again and verify again.';
        if (!selected.length) {
          const { claims, verified, unchecked, hint } = researchResult(research, { retry });
          return { status: research.status, verified, unchecked, total: claims.length, checked: [], claims, note: 'Nothing to check: no web claim is unchecked, not_found or unreachable. Pass claimIds to check particular claims again.', ...(hint ? { hint } : {}), ...researchDraftReport(profile, app) };
        }
        const verdicts = await verifyAll(app, selected.map(claim => ({ id: claim.id, sourceUrls: claim.sourceUrls, excerpt: claim.supportExcerpt ?? '' })));
        // The research id read above guards the write: if the research was replaced or discarded
        // while pages were being fetched, the store refuses with 409 and asks for a fresh call.
        const updated = run(() => s.updateResearchVerification(profile.id, app.id, { researchId: research.id, results: [...verdicts].map(([id, verification]) => ({ id, verification })) }));
        const saved = updated.applications.find(item => item.id === app.id);
        const { claims, verified, unchecked, hint } = researchResult(saved.research, { retry });
        // Re-read: the store has just recomputed the draft's research checks from the new statuses,
        // and moved a reviewed application back to draft if one of them now blocks review (M10).
        const reopened = app.status === 'reviewed' && saved.status === 'draft';
        return {
          status: saved.research.status, verified, unchecked, total: claims.length, checked: selected.map(claim => claim.id), claims, ...(hint ? { hint } : {}),
          ...(reopened ? { applicationStatus: saved.status } : {}),
          ...researchDraftReport(updated, saved, { reopened }),
        };
      },
    },
    {
      name: 'check_draft',
      title: 'Check a draft without saving',
      description: 'Dry-run the deterministic checks on answers and/or a cover letter; nothing is saved. It checks limits, empty answers, placeholders, behavioural answers without evidence, generic or AI-sounding phrases, spelling and more, and validates citations: evidenceIds and coverLetterEvidenceIds must be confirmed facts (F-codes or ids), researchIds and coverLetterResearchIds claims in the current research. Fix every must_fix before save_draft; results match what save_draft will report. With answers: [] and no coverLetter it checks the current saved draft. Before "reviewed", fix research_not_found and research_withdrawn (rewrite without that claim or cite a verified one, then save again); for research_unverified, tell the student which cited claims could not be checked.',
      inputSchema: objectSchema({
        profileId: PROFILE_ID,
        applicationId: APPLICATION_ID,
        coverLetter: { type: 'string', maxLength: 100000, description: 'The cover letter text, if you wrote one.' },
        coverLetterEvidenceIds: LETTER_EVIDENCE,
        coverLetterResearchIds: LETTER_RESEARCH,
        answers: { type: 'array', maxItems: 100, items: ANSWER, description: 'The answers to check; [] for a cover letter only. Questions you leave out are checked as they would be saved (carried over from the current draft, or empty).' },
      }, ['applicationId', 'answers']),
      annotations: READ_ONLY,
      handler: ({ profileId, applicationId, coverLetter, coverLetterEvidenceIds, coverLetterResearchIds, answers }) => {
        const { s, profile } = context(profileId);
        const app = findApp(profile, applicationId);
        const draft = run(() => s.previewHostDraft(profile.id, app.id, { answers, ...letterInput({ coverLetter, coverLetterEvidenceIds, coverLetterResearchIds }) }));
        const whole = !answers.length && coverLetter === undefined;
        const sent = new Set(answers.map(answer => answer.questionId));
        const inScope = check => whole || check.target === 'draft' || sent.has(check.target) || (check.target === 'coverLetter' && coverLetter !== undefined);
        const shown = draft.checks.filter(inScope);
        const others = draft.checks.filter(check => !inScope(check));
        return {
          scope: whole ? (app.draft ? 'the current saved draft' : 'no draft is saved yet, so every answer is empty') : 'the answers and cover letter you sent',
          checks: groupChecks(shown),
          counts: checkCounts(draft.checks),
          answers: answerCounts(app, draft, whole ? null : sent),
          coverLetter: coverLetterCounts(draft.coverLetter),
          ...(others.length ? { notSent: { ...checkCounts(others), note: 'Checks on parts you did not send, which keep their saved text (or stay empty when there is no draft). counts covers the whole draft as save_draft would store it.' } } : {}),
          ...(draft.warnings.length ? { warnings: draft.warnings } : {}),
        };
      },
    },
    {
      name: 'save_draft',
      title: 'Save a draft',
      description: 'Save drafted answers and/or a cover letter. baseDraftId must be the current draft id from get_application (null when there is none); if the student changed the draft since, you get an error and must merge, never overwrite. Saves may be partial: answers and the cover letter you do not send carry over. Every answer and the cover letter must be truthful and cite the confirmed facts and research claims they rely on: evidenceIds and researchIds for an answer, coverLetterEvidenceIds and coverLetterResearchIds for the letter. Before "reviewed", fix research_not_found and research_withdrawn (rewrite without that claim or cite a verified one, then save again); for research_unverified, tell the student which cited claims could not be checked.',
      inputSchema: objectSchema({
        profileId: PROFILE_ID,
        applicationId: APPLICATION_ID,
        baseDraftId: { type: ['string', 'null'], maxLength: 200, description: 'The current draft id from get_application, or null when the application has no draft yet.' },
        coverLetter: { type: 'string', maxLength: 100000, description: 'The cover letter; omit to keep the current one (and its citations).' },
        coverLetterEvidenceIds: LETTER_EVIDENCE,
        coverLetterResearchIds: LETTER_RESEARCH,
        answers: { type: 'array', maxItems: 100, items: ANSWER, description: 'The answers you wrote or changed; [] when saving only a cover letter. Others carry over.' },
        missingFacts: { type: 'array', maxItems: 100, items: str('A fact the student still needs to supply.', 2000), description: 'Open questions for the student: facts the answers would need but that are not confirmed.' },
        critique: objectSchema({
          summary: { type: 'string', maxLength: 10000, description: 'Your self-critique in a few sentences.' },
          issues: {
            type: 'array', maxItems: 200, description: 'Remaining issues.',
            items: objectSchema({
              target: str('A question id, "coverLetter" or "draft".', 200),
              category: { type: 'string', enum: ['truthfulness', 'specificity', 'role_fit', 'question_coverage', 'clarity', 'format', 'voice'], description: 'What kind of issue.' },
              severity: { type: 'string', enum: ['must_fix', 'improve'], description: 'must_fix or improve.' },
              detail: str('What is wrong and how to fix it.', 10000),
            }, ['target', 'category', 'severity', 'detail']),
          },
        }, ['summary', 'issues'], 'Your self-critique of the draft: a short summary and the issues that remain. Advisory; the student sees it.'),
        host: HOST_FIELD,
      }, ['applicationId', 'baseDraftId', 'answers']),
      annotations: writes(),
      handler: ({ profileId, applicationId, baseDraftId, coverLetter, coverLetterEvidenceIds, coverLetterResearchIds, answers, missingFacts, critique, host }) => {
        const { s, profile } = context(profileId);
        const app = findApp(profile, applicationId);
        let updated;
        try {
          updated = s.saveHostDraft(profile.id, app.id, {
            baseDraftId, answers, ...letterInput({ coverLetter, coverLetterEvidenceIds, coverLetterResearchIds }),
            ...(missingFacts !== undefined ? { missingFacts } : {}),
            ...(critique !== undefined ? { critique } : {}), ...(host !== undefined ? { host } : {}),
          });
        } catch (error) {
          if (error?.status === 409) {
            let current = null;
            try { current = s.getProfile(profile.id).applications.find(item => item.id === app.id)?.draft?.id ?? null; } catch { /* report what we can */ }
            throw new ToolError(`draft changed since you read it: call get_application and merge your changes into the current draft (keep any edits the student made), then save again with baseDraftId ${current ? `"${current}"` : 'null'}. You sent ${JSON.stringify(baseDraftId)}.`);
          }
          throw asToolError(error);
        }
        const saved = updated.applications.find(item => item.id === app.id);
        const draft = saved.draft;
        const counts = checkCounts(draft.checks);
        return {
          draftId: draft.id,
          mustFix: counts.mustFix,
          counts,
          checks: groupChecks(draft.checks),
          answers: answerCounts(saved, draft),
          coverLetter: coverLetterCounts(draft.coverLetter),
          ...(draft.warnings.length ? { warnings: draft.warnings } : {}),
        };
      },
    },
    {
      name: 'export_application',
      title: 'Export an application to a file',
      description: 'Export the application (cover letter, answers with word/character counts and limits, open items, research sources) as Markdown or plain text, written to a new file in the exports folder of the student\'s data folder. Returns the text and the absolute file path; an existing file is never overwritten. Use it when the student wants a copy to keep or paste from.',
      inputSchema: objectSchema({
        profileId: PROFILE_ID,
        applicationId: APPLICATION_ID,
        format: { type: 'string', enum: ['markdown', 'text'], description: 'markdown (default) or text.' },
      }, ['applicationId']),
      annotations: writes(),
      handler: ({ profileId, applicationId, format = 'markdown' }) => {
        const { profile } = context(profileId);
        const app = findApp(profile, applicationId);
        const text = exportApplication({ profile, application: app, format });
        const folder = exportsDir(dataDir);
        mkdirSync(folder, { recursive: true, mode: 0o700 });
        try { chmodSync(folder, 0o700); } catch { /* Not supported on every file system (e.g. Windows). */ }
        const name = exportFileName(app, format, now());
        const extension = path.extname(name);
        const stem = name.slice(0, name.length - extension.length);
        for (let n = 1; n <= 1000; n += 1) {
          const file = path.resolve(folder, n === 1 ? name : `${stem}-${n}${extension}`);
          try {
            writeFileSync(file, text, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
          } catch (error) {
            if (error?.code === 'EEXIST') continue;
            throw error;
          }
          try { chmodSync(file, 0o600); } catch { /* Not supported on every file system. */ }
          return { file, format, text };
        }
        throw new ToolError(`There are already 1000 exports named like ${name} in ${folder}. Ask the student to tidy that folder, then export again.`);
      },
    },
    {
      name: 'update_application_status',
      title: 'Record review, submission or outcome',
      description: 'Record what happened to an application, only as the student tells you. The event "reviewed" means the student has read this exact draft and is happy with it (each answer is then also saved as a pending fact for reuse); "submitted" means they sent it, and needs "reviewed" first. The outcome records later news: interview, offer, rejected or withdrawn ("none" clears it). A "reviewed" event is refused while a blocking check such as research_not_found or research_withdrawn is open, and so is "submitted" (rewrite without that claim or cite a verified one, save_draft, then try again); for research_unverified, first tell the student which cited claims could not be checked.',
      inputSchema: objectSchema({
        profileId: PROFILE_ID,
        applicationId: APPLICATION_ID,
        event: { type: 'string', enum: ['reviewed', 'submitted'], description: 'reviewed: the student approved the current draft. submitted: they sent it.' },
        outcome: { type: 'string', enum: [...OUTCOMES], description: 'Later news: interview, offer, rejected, withdrawn, or none.' },
      }, ['applicationId']),
      annotations: writes(),
      handler: ({ profileId, applicationId, event, outcome }) => {
        if (event === undefined && outcome === undefined) throw new ToolError('Send event ("reviewed" or "submitted"), outcome, or both.');
        const { s, profile } = context(profileId);
        const app = findApp(profile, applicationId);
        let updated = profile;
        let note = null;
        if (event !== undefined) {
          const draft = app.draft;
          if (!draft) throw new ToolError('This application has no draft to record. Save one with save_draft first (or, if the student wrote it elsewhere, just record the outcome).');
          const alreadySubmitted = event === 'submitted' && app.status === 'submitted' && app.history.some(h => h.status === 'submitted' && h.draftId === draft.id);
          if (alreadySubmitted) note = 'This draft was already recorded as submitted.';
          else {
            try {
              updated = s.recordApplication(profile.id, app.id, { status: event, eventId: randomUUID(), expectedDraftId: draft.id });
            } catch (error) {
              if (error?.status === 409 && /Review this exact draft/i.test(error.message)) throw new ToolError('Record "reviewed" first: once the student confirms they have read this exact draft, call update_application_status with event "reviewed", then again with "submitted".');
              if (error?.status === 409 && /nonstale draft/i.test(error.message)) throw new ToolError('The current draft is out of date (facts, role details or research changed after it was written), so it cannot be recorded. Re-check it, save it again with save_draft, then record it.');
              throw asToolError(error);
            }
          }
        }
        if (outcome !== undefined) updated = run(() => s.updateApplication(profile.id, app.id, { outcome }));
        const saved = updated.applications.find(item => item.id === app.id);
        const before = new Set(profile.memories.map(m => m.id));
        const newFacts = updated.memories.filter(m => !before.has(m.id) && m.source?.kind === 'application').map(m => m.code);
        return {
          application: { id: saved.id, company: saved.company, role: saved.role, status: saved.status, outcome: saved.outcome, draftId: saved.draft?.id ?? null },
          history: saved.history.map(h => ({ status: h.status, timestamp: h.timestamp, draftId: h.draftId })),
          ...(newFacts.length ? { newPendingFacts: newFacts, factsNote: 'Each reviewed answer was also saved as a pending fact, reusable once the student confirms it.' } : {}),
          ...(note ? { note } : {}),
        };
      },
    },
    {
      name: 'open_workspace',
      title: 'Open the workspace app',
      description: 'Open the student\'s local workspace app in their browser, starting it first if it is not running, and return its link. Use it when the student needs to confirm facts, review or edit drafts, or change settings, and give them the link. Pass open: false to get the link without opening a browser.',
      inputSchema: objectSchema({ open: { type: 'boolean', description: 'Open the browser (default true). false only returns the link.' } }),
      annotations: writes({ idempotent: true }),
      handler: ({ open = true }) => openWorkspace({ dataDir, env, open, pluginRoot, fetchImpl: appFetch, ...(spawnImpl ? { spawnImpl } : {}), platform }),
    },
  ];
  return tools;
}
