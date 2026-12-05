import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { chmodSync, closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const SCHEMA_VERSION = 2;
export const SECTORS = Object.freeze(['tech', 'finance', 'consulting', 'engineering', 'law', 'marketing', 'public-sector', 'healthcare', 'research', 'creative', 'other']);
export const OUTCOMES = Object.freeze(['none', 'interview', 'offer', 'rejected', 'withdrawn']);
export const SPELLINGS = Object.freeze(['auto', 'en-GB', 'en-US']);
// 'unchecked': a web excerpt saved but not checked against its page yet (the MCP verify_research tool checks it).
export const VERIFICATION_STATUSES = Object.freeze(['verified', 'not_found', 'unreachable', 'blocked', 'skipped', 'unchecked']);
export const AI_POLICY_STATUSES = Object.freeze(['unknown', 'none_found', 'allowed', 'conditional', 'own_draft_first', 'banned']);
// A claim may cite the job description saved on its application (for postings
// behind a login) with this literal instead of, or as well as, http(s) URLs.
export const POSTING_SOURCE = 'posting';
export const POSTING_SOURCE_TITLE = 'Saved job posting';
export const AI_POLICY_BANNED_CHECK = Object.freeze({ target: 'draft', code: 'ai_policy_banned', severity: 'must_fix', detail: 'This employer says applications must not be written with AI. Use your own words; the assistant can only give feedback.' });
export const MAX_PREVIOUS_DRAFTS = 5;
export const MAX_WRITING_SAMPLES = 10;
export const MAX_PROPOSALS = 100;
export const HOST_RESEARCH_MAX_AGE_MS = 30 * 86400000;
export const MAX_LABEL_LENGTH = 1000;
export const MAX_SOURCE_TITLE_LENGTH = 1000;
// Store-added must_fix checks on carried-over text (see #buildHostDraft).
export const EVIDENCE_WITHDRAWN = 'evidence_withdrawn';
export const ROLE_CHANGED = 'role_changed';
// Store-computed research citation checks (see researchChecks and #buildHostDraft).
export const RESEARCH_NOT_FOUND = 'research_not_found';
export const RESEARCH_WITHDRAWN = 'research_withdrawn';
export const RESEARCH_UNVERIFIED = 'research_unverified';
// Open checks with these codes block recording a draft as reviewed.
export const REVIEW_BLOCKING_CODES = Object.freeze(['placeholder_left', EVIDENCE_WITHDRAWN, ROLE_CHANGED, RESEARCH_NOT_FOUND, RESEARCH_WITHDRAWN]);
const ROLE_CHANGED_DETAIL = 'The role details (company, role, sector, links or job description) changed after this was written; re-draft it for the current role.';
// Checks about carried-over text: an edit keeps them only where that text is untouched.
const CARRY_CODES = new Set(['carried_over', EVIDENCE_WITHDRAWN, ROLE_CHANGED, RESEARCH_WITHDRAWN]);
const CLOUD_RESEARCH_MAX_AGE_MS = 7 * 86400000;
const LOCK_STALE_MS = 30000;
const BREAKER_STALE_MS = 5000;
const WINDOWS_RETRY_MS = 3000;
const ROLE_FIELDS = Object.freeze(['company', 'role', 'sector', 'url', 'companyUrl', 'jobDescription']);
const DRAFT_MODES = ['offline', 'cloud', 'host'];
const CONFIRMED_VIA = ['app', 'chat', null];
const HOST_DRAFT_KEYS = ['mode', 'coverLetter', 'answers', 'evidenceIds', 'researchIds', 'missingFacts', 'warnings', 'checks', 'critique', 'host', 'id', 'brainRevision', 'inputRevision', 'roleRevision', 'researchId', 'createdAt', 'stale', 'humanEdited'];
// The cover letter's own citations. Host drafts saved before they existed lack them; read as [].
const COVER_LETTER_CITATION_KEYS = ['coverLetterEvidenceIds', 'coverLetterResearchIds'];
const CHECK_CODE = /^[a-z][a-z0-9_]{0,63}$/;
const MEMORY_CODE = /^F([1-9]\d{0,8})$/;
const WINDOWS = process.platform === 'win32';
const TRANSIENT = new Set(['EPERM', 'EBUSY', 'EACCES']);
const HOST = hostname();
const SLEEPER = new Int32Array(new SharedArrayBuffer(4));

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const copy = value => structuredClone(value);
const now = () => new Date().toISOString();
const wallClock = () => new Date().getTime(); // Lock ages ignore test overrides of Date.now.
const sleep = ms => Atomics.wait(SLEEPER, 0, 0, Math.max(1, Math.ceil(ms)));
const fail = (message, status = 400, details) => { const error = new Error(message); error.status = status; if (details) error.details = details; throw error; };
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const string = (value, name, max = 100000, optional = false) => {
  if (optional && value === undefined) return '';
  if (typeof value !== 'string' || (!optional && !value.trim()) || value.length > max) fail(`Invalid ${name}`);
  return value;
};
const sectorList = value => {
  if (!Array.isArray(value) || !value.length || value.some(item => !SECTORS.includes(item))) fail(`Invalid sectors (choose from ${SECTORS.join(', ')})`);
  return [...new Set(value)];
};
const sector = value => SECTORS.includes(value) ? value : fail(`Invalid sector (choose one of ${SECTORS.join(', ')})`);
const only = (value, keys) => {
  if (!object(value) || Object.keys(value).some(key => !keys.includes(key))) fail('Unsupported fields');
};
const unique = values => [...new Set(values)];
// Shortens text to at most max UTF-16 units, ending with an ellipsis, never splitting a surrogate pair.
const clip = (text, max) => text.length <= max ? text : `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')}…`;
const refs = (value, name) => {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) fail(`Invalid ${name}`);
  return unique(value);
};
const textList = (value, name, maxItems, maxLength) => {
  const result = refs(value, name);
  if (result.length > maxItems || result.some(item => item.length > maxLength)) fail(`Invalid ${name}`);
  return result;
};
const iso = (value, name) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value) || !Number.isFinite(Date.parse(value))) fail(`Invalid ${name}`);
  return value;
};
const revision = value => Number.isSafeInteger(value) && value >= 0;
const expectedRevision = (value, name) => (value === undefined || revision(value) ? value : fail(`Invalid ${name}`));
// '' or a real calendar date as YYYY-MM-DD.
const dateOnly = (value, name) => {
  if (value === '') return value;
  const parsed = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  if (!parsed || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) fail(`Invalid ${name} (use YYYY-MM-DD or an empty string)`);
  return value;
};
const deadline = value => dateOnly(value, 'deadline');
const outcome = value => OUTCOMES.includes(value) ? value : fail(`Invalid outcome (choose one of ${OUTCOMES.join(', ')})`);
const notes = value => typeof value === 'string' && value.length <= 10000 ? value : fail('Invalid notes (at most 10000 characters)');
const httpUrl = (value, name) => {
  string(value, name, 4000);
  let url; try { url = new URL(value); } catch { fail(`Invalid ${name}`); }
  if (!['http:', 'https:'].includes(url.protocol)) fail(`Invalid ${name}`);
  return value;
};
const chmodPrivate = (path, mode) => { try { chmodSync(path, mode); } catch (error) { if (!WINDOWS) throw error; } };
// On Windows, antivirus, indexers and other readers briefly hold files open, so
// renames, reads and unlinks of shared files retry for about a second.
function retrying(action) {
  const deadline = wallClock() + WINDOWS_RETRY_MS; let delay = 5;
  for (;;) {
    try { return action(); }
    catch (error) {
      if (!WINDOWS || !TRANSIENT.has(error.code) || wallClock() >= deadline) throw error;
      sleep(delay); delay = Math.min(delay * 2, 100);
    }
  }
}
const readOptional = file => { try { return retrying(() => readFileSync(file, 'utf8')); } catch { return null; } };
const pidAlive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };

// ---------------------------------------------------------------------------
// Memories and codes
// ---------------------------------------------------------------------------

export const normaliseFactText = text => String(text).toLowerCase().replace(/\s+/gu, ' ').trim();
const codeNumber = code => { const match = typeof code === 'string' ? MEMORY_CODE.exec(code) : null; return match ? Number(match[1]) : 0; };

// Finds a memory by UUID or by code (`F12`, case-insensitive). Returns null when absent.
export function findMemory(profile, ref) {
  if (typeof ref !== 'string' || !Array.isArray(profile?.memories)) return null;
  const value = ref.trim(); if (!value) return null;
  const code = /^f\d+$/i.test(value) ? value.toUpperCase() : null;
  return profile.memories.find(m => m.id === value || (code !== null && m.code === code)) ?? null;
}
const nextCode = profile => `F${++profile.lastMemoryCode}`;
// Normalised content of every non-rejected fact, mapped to its code: the dedupe index.
const knownFacts = profile => {
  const known = new Map();
  for (const m of profile.memories) if (m.status !== 'rejected' && !known.has(normaliseFactText(m.content))) known.set(normaliseFactText(m.content), m.code);
  return known;
};

function questions(value = []) {
  if (!Array.isArray(value) || value.length > 100) fail('Invalid questions');
  const result = value.map(item => {
    only(item, ['id', 'text', 'maxWords', 'maxChars']);
    const limit = (n, label) => n == null ? null : Number.isSafeInteger(n) && n > 0 && n <= 100000 ? n : fail(`Invalid ${label}`);
    return { id: item.id === undefined ? randomUUID() : string(item.id, 'question id', 200), text: string(item.text, 'question', 10000), maxWords: limit(item.maxWords, 'maxWords'), maxChars: limit(item.maxChars, 'maxChars') };
  });
  if (new Set(result.map(item => item.id)).size !== result.length) fail('Duplicate question IDs');
  return result;
}
function source(value = { kind: 'manual' }) {
  only(value, ['kind', 'id', 'label']);
  return { kind: string(value.kind, 'source kind', 100), ...(value.id === undefined ? {} : { id: string(value.id, 'source id', 200) }), ...(value.label === undefined ? {} : { label: string(value.label, 'source label', 1000) }) };
}
// A new pending memory. The caller assigns `code` inside the lock.
function memory(input) {
  only(input, ['category', 'label', 'content', 'source', 'supersedes']);
  return { id: randomUUID(), code: null, category: string(input.category, 'category', 200), label: string(input.label, 'label', MAX_LABEL_LENGTH), content: string(input.content, 'content'), status: 'pending', source: source(input.source), supersedes: input.supersedes == null ? null : string(input.supersedes, 'supersedes', 200), createdAt: now(), confirmedAt: null, confirmedVia: null };
}

// ---------------------------------------------------------------------------
// Editorial quality (cloud drafts) — unchanged rules
// ---------------------------------------------------------------------------

function quality(value, { questionIds, evidenceIds, researchIds, draft } = {}) {
  if (value == null) return value;
  only(value, ['version', 'status', 'checkedAt', 'rewriteCount', 'summary', 'questionPlans', 'issues']);
  if (value.version !== 1 || !['assessed', 'needs_work', 'stale'].includes(value.status) || ![0, 1].includes(value.rewriteCount) || typeof value.checkedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value.checkedAt) || !Number.isFinite(Date.parse(value.checkedAt))) fail('Invalid quality assessment');
  string(value.summary, 'quality summary', 10000);
  if (!Array.isArray(value.questionPlans) || !Array.isArray(value.issues) || value.questionPlans.length > 100 || value.issues.length > 1000) fail('Invalid quality details');
  const check = (items, known, label) => {
    const checked = refs(items, label);
    if (checked.length !== items.length || checked.some(item => !item.trim() || (known && !known.has(item)))) fail(`Invalid quality ${label}`, 422);
  };
  const seen = new Set();
  for (const plan of value.questionPlans) {
    only(plan, ['questionId', 'kind', 'approach', 'evidenceIds', 'researchIds', 'missingFacts']);
    string(plan.questionId, 'quality question ID', 200); string(plan.approach, 'quality approach', 10000);
    if (seen.has(plan.questionId) || (questionIds && !questionIds.has(plan.questionId)) || !['factual', 'motivation', 'behavioral', 'technical', 'commercial', 'other'].includes(plan.kind)) fail('Invalid quality question plan', 422);
    seen.add(plan.questionId); check(plan.evidenceIds, evidenceIds, 'evidenceIds'); check(plan.researchIds, researchIds, 'researchIds'); check(plan.missingFacts, null, 'missingFacts');
  }
  if (questionIds && seen.size !== questionIds.size) fail('Every question requires a quality plan', 422);
  for (const issue of value.issues) {
    only(issue, ['target', 'category', 'severity', 'detail', 'evidenceIds', 'researchIds']);
    string(issue.target, 'quality target', 200); string(issue.detail, 'quality issue', 10000);
    if ((issue.target !== 'coverLetter' && !seen.has(issue.target)) || !['truthfulness', 'specificity', 'role_fit', 'question_coverage', 'clarity', 'format', 'voice'].includes(issue.category) || !['must_fix', 'improve'].includes(issue.severity)) fail('Invalid quality issue', 422);
    check(issue.evidenceIds, evidenceIds, 'evidenceIds'); check(issue.researchIds, researchIds, 'researchIds');
  }
  if (value.status === 'assessed' && (value.issues.length || value.questionPlans.some(plan => plan.missingFacts.length) || draft?.missingFacts.length || draft?.answers.some(answer => !answer.text.trim()))) fail('Unresolved gaps cannot be assessed', 422);
  return copy(value);
}
function staleDraft(draft, explanation) {
  if (!draft) return;
  draft.stale = true;
  if (draft.quality) { draft.quality.status = 'stale'; draft.quality.summary = explanation; }
}
function invalidate(profile) {
  for (const app of profile.applications) {
    if (app.draft) staleDraft(app.draft, 'Editorial assessment is stale because the applicant brain or generation settings changed.');
    if (app.status === 'reviewed') app.status = 'draft';
  }
}
// Submission is final for status: research, edits and new drafts after it change
// the working draft but never demote an application recorded as submitted.
function reopen(application) {
  if (application.status !== 'submitted') application.status = 'draft';
}
// The open checks that block recording the draft reviewed or submitted: one { target, code } each.
function blockingChecksOf(draft) {
  const keys = unique((draft?.checks ?? []).filter(check => REVIEW_BLOCKING_CODES.includes(check.code)).map(check => JSON.stringify([check.target, check.code])));
  return keys.map(key => { const [target, code] = JSON.parse(key); return { target, code }; });
}
// Recomputes the store's derived checks on an existing host draft, in the order a
// save builds them: research citation checks (only while the draft is built on the
// current research; a stale draft keeps the ones it has) and the AI-policy check last.
function refreshDerivedChecks(application, draft) {
  if (draft?.mode !== 'host') return;
  const onCurrent = draft.researchId === (application.research?.id ?? null);
  const recomputed = new Set([AI_POLICY_BANNED_CHECK.code, ...(onCurrent ? [RESEARCH_NOT_FOUND, RESEARCH_UNVERIFIED] : [])]);
  draft.checks = [...draft.checks.filter(check => !recomputed.has(check.code)), ...(onCurrent ? researchChecks(application, draft) : []), ...policyChecks(application)];
}
// The fact that now stands for a superseded one: follows confirmed corrections to the newest.
function replacementOf(profile, m) {
  let current = m; const seen = new Set([m.id]);
  for (;;) {
    const next = profile.memories.findLast(item => item.supersedes === current.id && ['verified', 'superseded'].includes(item.status));
    if (!next || seen.has(next.id)) break;
    seen.add(next.id); current = next;
    if (current.status === 'verified') break;
  }
  return current === m ? null : current;
}
function withdrawnDetail(profile, ids, what = 'this answer') {
  const parts = ids.map(ref => {
    const m = profile.memories.find(item => item.id === ref);
    if (!m) return 'a cited fact was deleted';
    if (m.status === 'superseded') { const next = replacementOf(profile, m); return next ? `${m.code} was replaced by ${next.code}` : `${m.code} was replaced`; }
    return `${m.code} is no longer confirmed (${m.status})`;
  });
  return `${unique(parts).join('; ')}; re-draft ${what} from current facts.`;
}
// Keeps the newest MAX_PREVIOUS_DRAFTS replaced drafts, newest first.
function retire(application, draft) {
  if (draft) application.previousDrafts = [draft, ...application.previousDrafts].slice(0, MAX_PREVIOUS_DRAFTS);
}

// ---------------------------------------------------------------------------
// Currency
// ---------------------------------------------------------------------------

const currentCloudResearch = application => {
  const research = application.research;
  const timestamp = Date.parse(research?.retrievedAt);
  return research?.mode === 'cloud' && research.status === 'researched' && research.inputRevision === application.inputRevision && Number.isFinite(timestamp) && Date.now() - timestamp <= CLOUD_RESEARCH_MAX_AGE_MS;
};
// Host research is current while the role is unchanged and it is at most 30 days
// old. Cloud research keeps its own rule (researched, same inputRevision, 7 days).
// Offline research is a placeholder, never current research.
export function researchIsCurrent(application, nowMs = Date.now()) {
  const research = application?.research;
  if (!research) return false;
  if (research.mode === 'host') { const timestamp = Date.parse(research.retrievedAt); return research.roleRevision === application.roleRevision && Number.isFinite(timestamp) && nowMs - timestamp <= HOST_RESEARCH_MAX_AGE_MS; }
  if (research.mode === 'cloud') return currentCloudResearch(application);
  return false;
}
const revisionsMatch = (profile, application, draft) => draft.brainRevision === profile.brainRevision && draft.inputRevision === application.inputRevision && draft.researchId === (application.research?.id ?? null);
export function isDraftCurrent(profile, application) {
  const draft = application?.draft;
  return Boolean(draft) && !draft.stale && revisionsMatch(profile, application, draft);
}
const researchClaimIds = research => new Set(['companyFacts', 'requirements', 'hiringPriorities'].flatMap(key => (research?.[key] ?? []).map(item => item?.id)).filter(id => typeof id === 'string'));

// ---------------------------------------------------------------------------
// Applications
// ---------------------------------------------------------------------------

export const defaultAiPolicy = () => ({ status: 'unknown', quote: '', url: '', checkedAt: '' });
// The employer's stated policy on AI-written applications. Missing keys default;
// the result always has exactly status, quote, url and checkedAt.
function aiPolicy(value) {
  only(value, ['status', 'quote', 'url', 'checkedAt']);
  if (!AI_POLICY_STATUSES.includes(value.status)) fail(`Invalid aiPolicy status (choose one of ${AI_POLICY_STATUSES.join(', ')})`);
  const quote = value.quote ?? '';
  if (typeof quote !== 'string' || quote.length > 1000) fail('Invalid aiPolicy quote (at most 1000 characters)');
  // An http(s) URL, or 'posting' when the policy is stated in the saved job description.
  const url = value.url ?? '';
  if (url !== '' && url !== POSTING_SOURCE && (typeof url !== 'string' || url.length > 2000 || !httpUrl(url, 'aiPolicy url'))) fail('Invalid aiPolicy url');
  const checkedAt = value.checkedAt ?? '';
  if (checkedAt !== '') {
    if (typeof checkedAt !== 'string' || checkedAt.length > 40) fail('Invalid aiPolicy checkedAt');
    if (/^\d{4}-\d{2}-\d{2}$/.test(checkedAt)) dateOnly(checkedAt, 'aiPolicy checkedAt'); else iso(checkedAt, 'aiPolicy checkedAt');
  }
  return { status: value.status, quote, url, checkedAt };
}
const policyChecks = application => application.aiPolicy?.status === 'banned' ? [{ ...AI_POLICY_BANNED_CHECK }] : [];
// Research citation checks for a host draft (review M9), one per target and code:
// - research_not_found (must_fix): an answer or the cover letter cites a claim whose
//   excerpt was not found on its source when it was checked;
// - research_unverified (improve): it cites claims not confirmed on their source yet
//   (unchecked, unreachable, blocked or skipped).
// A hiring priority is an inference with no source of its own, so it is judged by the
// claims it rests on (supportingClaimIds). Only text with words is checked, and only
// when the draft is built on the application's current host research. Pure.
const UNVERIFIED_STATUSES = new Set(['unchecked', 'unreachable', 'blocked', 'skipped']);
const CLAIM_QUOTE_LENGTH = 80;
const statusReason = verification => {
  if (verification.status === 'unchecked') return 'not checked yet';
  const detail = clip(String(verification.detail ?? '').trim().replace(/\.$/, ''), 60);
  return detail ? `${verification.status}: ${detail.charAt(0).toLowerCase()}${detail.slice(1)}` : verification.status;
};
export function researchChecks(application, draft) {
  const research = application?.research;
  if (draft?.mode !== 'host' || research?.mode !== 'host' || draft.researchId !== research.id) return [];
  const list = key => Array.isArray(research[key]) ? research[key] : [];
  const sourcedById = new Map([...list('companyFacts'), ...list('requirements')].map(claim => [claim.id, claim]));
  const priorities = new Map(list('hiringPriorities').map(claim => [claim.id, claim]));
  const targets = [...draft.answers.map(answer => [answer.questionId, answer.text, answer.researchIds]), ['coverLetter', draft.coverLetter, draft.coverLetterResearchIds ?? []]];
  const checks = [];
  for (const [target, text, ids] of targets) {
    if (!String(text ?? '').trim()) continue;
    // Each sourced claim once, cited directly or only through the priorities named.
    const cited = new Map();
    const entry = claim => cited.get(claim.id) ?? cited.set(claim.id, { claim, direct: false, via: [] }).get(claim.id);
    for (const ref of ids) {
      if (sourcedById.has(ref)) { entry(sourcedById.get(ref)).direct = true; continue; }
      for (const id of priorities.get(ref)?.supportingClaimIds ?? []) {
        if (!sourcedById.has(id)) continue;
        const item = entry(sourcedById.get(id)); if (!item.via.includes(ref)) item.via.push(ref);
      }
    }
    const missing = []; const unverified = [];
    for (const { claim, direct, via } of cited.values()) {
      const quote = `"${clip(String(claim.text), CLAIM_QUOTE_LENGTH)}"`; const behind = direct ? null : `behind ${via.join(', ')}`;
      const status = claim.verification?.status;
      if (status === 'not_found') missing.push(`${claim.id} (${[quote, behind].filter(Boolean).join(', ')})`);
      else if (UNVERIFIED_STATUSES.has(status)) unverified.push(`${claim.id} (${quote}, ${[statusReason(claim.verification), behind].filter(Boolean).join('; ')})`);
    }
    if (missing.length) checks.push({ target, code: RESEARCH_NOT_FOUND, severity: 'must_fix', detail: missing.length === 1
      ? `Cites ${missing[0]}, whose excerpt wasn't found on its source page when it was checked. Rewrite that part without it, or cite a claim that was verified.`
      : `Cites ${missing.join('; ')}, whose excerpts weren't found on their source pages when they were checked. Rewrite those parts without them, or cite claims that were verified.` });
    if (unverified.length) checks.push({ target, code: RESEARCH_UNVERIFIED, severity: 'improve', detail: `Cites research not yet confirmed on its source: ${unverified.join(', ')}. Tell the student, or cite verified claims.` });
  }
  return checks;
}
const researchWithdrawnDetail = ids => `Cited research that is no longer in this application's research (${unique(ids).join(', ')}). Check the text against the current research and cite it again.`;

// Normalises application input fields. Creation requires the role fields and
// defaults the rest; a partial update returns only the fields it was given.
function appInput(input, partial = false) {
  const result = {};
  const has = key => !partial || key in input;
  for (const key of ['company', 'role', 'jobDescription']) if (has(key)) result[key] = string(input[key], key, key === 'jobDescription' ? 100000 : 1000);
  if (has('sector')) result.sector = sector(input.sector);
  for (const key of ['location', 'url', 'companyUrl']) if (has(key)) result[key] = string(input[key], key, 4000, true);
  if (has('questions')) result.questions = questions(input.questions);
  if (has('deadline')) result.deadline = input.deadline === undefined ? '' : deadline(input.deadline);
  if (has('notes')) result.notes = input.notes === undefined ? '' : notes(input.notes);
  if (has('outcome')) result.outcome = input.outcome === undefined ? 'none' : outcome(input.outcome);
  if (has('aiPolicy')) result.aiPolicy = input.aiPolicy === undefined ? defaultAiPolicy() : aiPolicy(input.aiPolicy);
  return result;
}

// ---------------------------------------------------------------------------
// Host research, drafts, checks and critique
// ---------------------------------------------------------------------------

function checkList(value, label = 'checks') {
  if (!Array.isArray(value) || value.length > 1000) fail(`Invalid ${label}`);
  for (const check of value) {
    only(check, ['target', 'code', 'severity', 'detail']);
    string(check.target, 'check target', 200);
    if (typeof check.code !== 'string' || !CHECK_CODE.test(check.code) || !['must_fix', 'improve'].includes(check.severity) || typeof check.detail !== 'string' || check.detail.length > 10000) fail(`Invalid ${label}`);
  }
  return value;
}
// `targets` limits issue targets when saving; stored critiques are structural only.
function critique(value, targets = null) {
  if (value === undefined || value === null) return null;
  only(value, ['summary', 'issues']);
  const summary = string(value.summary, 'critique summary', 10000, true);
  if (!Array.isArray(value.issues) || value.issues.length > 200) fail('Invalid critique issues');
  const issues = value.issues.map(issue => {
    only(issue, ['target', 'category', 'severity', 'detail']);
    const target = string(issue.target, 'critique target', 200);
    if (targets && !targets.has(target)) fail(`Invalid critique target: ${target}`);
    if (!['must_fix', 'improve'].includes(issue.severity)) fail('Invalid critique severity');
    return { target, category: string(issue.category, 'critique category', 100), severity: issue.severity, detail: string(issue.detail, 'critique detail', 10000) };
  });
  return { summary, issues };
}
function verification(value) {
  if (value === undefined) return { status: 'skipped', checkedAt: now(), url: null, detail: 'Not checked.' };
  only(value, ['status', 'checkedAt', 'url', 'detail']);
  if (!VERIFICATION_STATUSES.includes(value.status)) fail('Invalid verification status');
  // The tool layer verifies posting-sourced claims itself; its url may be the posting marker.
  const url = value.url === null || value.url === undefined ? null : value.url === POSTING_SOURCE ? POSTING_SOURCE : httpUrl(value.url, 'verification url');
  return { status: value.status, checkedAt: iso(value.checkedAt, 'verification checkedAt'), url, detail: string(value.detail, 'verification detail', 4000, true) };
}
const CLAIM_LISTS = [['companyFacts', 'fact'], ['requirements', 'req'], ['hiringPriorities', 'pri']];
// Builds the stored host research body from input, or (stored = true) re-derives
// it from a stored object so validation can demand an exact match.
function hostResearchBody(input, { stored = false } = {}) {
  const keys = ['summary', 'companyFacts', 'requirements', 'hiringPriorities', 'unknowns', 'sources', 'host', 'warnings', 'retrievedAt', ...(stored ? ['mode', 'status'] : [])];
  only(input, keys);
  const ids = new Set(); const lists = {};
  for (const [key, prefix] of CLAIM_LISTS) {
    const items = input[key] === undefined && !stored ? [] : input[key];
    if (!Array.isArray(items) || items.length > 50) fail(`Invalid ${key} (at most 50)`);
    lists[key] = items.map((item, index) => {
      const priority = prefix === 'pri';
      only(item, ['id', 'text', 'sourceUrls', 'supportExcerpt', 'verification', 'publishedAt', ...(stored ? [] : ['excerpt']), ...(priority ? ['inference', 'supportingClaimIds'] : [])]);
      if ('supportExcerpt' in item && 'excerpt' in item) fail('Use supportExcerpt or excerpt, not both');
      const id = item.id === undefined && !stored ? `${prefix}-${index + 1}` : string(item.id, 'claim ID', 40);
      if (ids.has(id)) fail(`Duplicate research claim ID: ${id}`);
      ids.add(id);
      const sourceUrls = refs(item.sourceUrls ?? (stored ? undefined : []), 'sourceUrls');
      if (sourceUrls.length > 10) fail('At most 10 source URLs per claim');
      sourceUrls.forEach(url => { if (url !== POSTING_SOURCE) httpUrl(url, 'source URL'); });
      const excerpt = item.supportExcerpt ?? item.excerpt;
      const supportExcerpt = priority ? string(excerpt ?? (stored ? undefined : ''), 'supportExcerpt', 4000, true) : string(excerpt, 'supportExcerpt', 4000);
      if (!priority && !sourceUrls.length) fail(`Claim ${id} needs at least one source URL`);
      if (stored && !('verification' in item)) fail('Invalid claim verification');
      // publishedAt dates news and announcements for commercial-awareness answers.
      const publishedAt = item.publishedAt === undefined && !stored ? '' : dateOnly(item.publishedAt, `publishedAt of claim ${id}`);
      const claim = { id, text: string(item.text, 'claim text', 4000), sourceUrls, supportExcerpt, publishedAt, verification: verification(item.verification) };
      if (priority) {
        if (item.inference !== undefined && item.inference !== true) fail('Hiring priorities are inferences');
        if (stored && item.inference !== true) fail('Invalid hiring priority');
        claim.inference = true;
        claim.supportingClaimIds = refs(item.supportingClaimIds, 'supportingClaimIds');
      }
      return claim;
    });
  }
  const supporting = new Set([...lists.companyFacts, ...lists.requirements].map(claim => claim.id));
  for (const priority of lists.hiringPriorities) {
    const bad = priority.supportingClaimIds.filter(id => !supporting.has(id));
    if (!priority.supportingClaimIds.length || bad.length) fail(`Hiring priority ${priority.id} must cite company-fact or requirement IDs${bad.length ? `; unknown: ${bad.join(', ')}` : ''}`, 422, { badSupportingClaimIds: bad });
  }
  // The saved posting is listed once as { url: null, title: 'Saved job posting' }, never as a URL.
  const postingSource = () => ({ url: null, title: POSTING_SOURCE_TITLE });
  const derivedSources = unique([...lists.companyFacts, ...lists.requirements, ...lists.hiringPriorities].flatMap(claim => claim.sourceUrls)).map(url => url === POSTING_SOURCE ? postingSource() : { url, title: clip(url, MAX_SOURCE_TITLE_LENGTH) });
  const sourcesInput = input.sources === undefined && !stored ? derivedSources : input.sources;
  if (!Array.isArray(sourcesInput) || sourcesInput.length > 100) fail('Invalid sources');
  const sources = sourcesInput.map(item => {
    only(item, ['url', 'title']);
    if (item.url === null || (!stored && item.url === POSTING_SOURCE)) return postingSource();
    return { url: httpUrl(item.url, 'source URL'), title: string(item.title, 'source title', MAX_SOURCE_TITLE_LENGTH, true) };
  });
  let retrievedAt;
  if (input.retrievedAt === undefined && !stored) retrievedAt = now();
  else {
    retrievedAt = iso(input.retrievedAt, 'retrievedAt');
    if (!stored && Date.parse(retrievedAt) > Date.now() + 5 * 60000) fail('retrievedAt cannot be in the future');
  }
  const body = {
    mode: 'host',
    status: lists.companyFacts.length && lists.requirements.length ? 'researched' : 'incomplete',
    host: string(input.host ?? (stored ? undefined : ''), 'host', 200, true),
    summary: string(input.summary ?? (stored ? undefined : ''), 'summary', 10000, true),
    ...lists,
    unknowns: textList(input.unknowns ?? (stored ? undefined : []), 'unknowns', 50, 2000),
    sources,
    retrievedAt,
    warnings: textList(input.warnings ?? (stored ? undefined : []), 'warnings', 50, 2000)
  };
  return body;
}
function validateHostResearch(research) {
  const { id, inputRevision, roleRevision, ...rest } = research;
  if (!revision(inputRevision) || !revision(roleRevision)) fail('Invalid host research revisions');
  if (!isDeepStrictEqual(hostResearchBody(rest, { stored: true }), rest)) fail('Invalid host research');
}
function validateAnswers(answers, exact = false) {
  const seen = new Set();
  for (const answer of answers) {
    if (!object(answer) || typeof answer.questionId !== 'string' || typeof answer.text !== 'string' || seen.has(answer.questionId)) fail('Invalid answer');
    if (exact) only(answer, ['questionId', 'text', 'evidenceIds', 'researchIds']);
    seen.add(answer.questionId); refs(answer.evidenceIds, 'evidenceIds'); refs(answer.researchIds, 'researchIds');
  }
}
// Structural draft validation shared by current and previous drafts.
function draftShape(draft, register) {
  if (!object(draft) || typeof draft.coverLetter !== 'string' || !Array.isArray(draft.answers) || typeof draft.stale !== 'boolean' || !Number.isSafeInteger(draft.brainRevision) || !Number.isSafeInteger(draft.inputRevision) || !revision(draft.roleRevision) || !DRAFT_MODES.includes(draft.mode)) fail('Invalid draft');
  register(draft.id); validateAnswers(draft.answers, draft.mode === 'host'); refs(draft.evidenceIds, 'evidenceIds'); refs(draft.researchIds, 'researchIds'); refs(draft.missingFacts, 'missingFacts'); refs(draft.warnings, 'warnings');
  if (draft.mode === 'host') {
    only(draft, [...HOST_DRAFT_KEYS, ...COVER_LETTER_CITATION_KEYS]);
    for (const key of COVER_LETTER_CITATION_KEYS) if (key in draft) refs(draft[key], key);
    if (!HOST_DRAFT_KEYS.every(key => key in draft) || !(draft.researchId === null || typeof draft.researchId === 'string') || typeof draft.humanEdited !== 'boolean' || typeof draft.host !== 'string' || draft.host.length > 200) fail('Invalid host draft');
    iso(draft.createdAt, 'draft createdAt'); checkList(draft.checks);
    if (draft.critique !== null) critique(draft.critique);
  }
  if (draft.quality != null && draft.mode !== 'cloud') fail('Invalid quality freshness');
}

// ---------------------------------------------------------------------------
// Schema upgrade and validation
// ---------------------------------------------------------------------------

const withDefaults = (value, defaults) => {
  const result = { ...value };
  for (const [key, fallback] of Object.entries(defaults)) if (!(key in result)) result[key] = copy(fallback);
  return result;
};
// Reads a v1 file as v2. Every existing field and value is preserved; only the
// missing v2 fields are added. Malformed input passes through for validation to reject.
// Early v2 files (written before these fields existed) gain their defaults when
// read: aiPolicy, claim publishedAt, draft roleRevision (taken as the current
// role) and the root write counter (0 only for a file with no profiles).
// Present-but-invalid values are still rejected by validation.
const defaultRootRevision = raw => (Array.isArray(raw.profiles) && raw.profiles.length ? 1 : 0);
function completeV2(raw) {
  if (!('revision' in raw)) raw.revision = defaultRootRevision(raw);
  for (const p of Array.isArray(raw.profiles) ? raw.profiles : []) {
    for (const a of Array.isArray(p?.applications) ? p.applications : []) {
      if (!object(a)) continue;
      if (!('aiPolicy' in a)) a.aiPolicy = defaultAiPolicy();
      for (const d of [a.draft, ...(Array.isArray(a.previousDrafts) ? a.previousDrafts : [])]) if (object(d) && !('roleRevision' in d)) d.roleRevision = a.roleRevision;
      if (object(a.research) && a.research.mode === 'host') {
        for (const [key] of CLAIM_LISTS) for (const claim of Array.isArray(a.research[key]) ? a.research[key] : []) if (object(claim) && !('publishedAt' in claim)) claim.publishedAt = '';
      }
    }
  }
  return raw;
}
function upgrade(raw) {
  if (!object(raw)) fail('invalid root');
  if (raw.version === SCHEMA_VERSION) return completeV2(raw);
  if (raw.version !== 1 || !Array.isArray(raw.profiles)) fail('invalid root or unsupported version');
  const { version, profiles, ...rest } = raw;
  const upgraded = profiles.map(p => {
    if (!object(p)) return p;
    const memories = Array.isArray(p.memories) ? p.memories.map((m, index) => object(m) ? withDefaults(m, { code: `F${index + 1}`, confirmedVia: m.status === 'verified' ? 'app' : null }) : m) : p.memories;
    const highest = Array.isArray(memories) ? Math.max(0, ...memories.map(m => codeNumber(m?.code))) : 0;
    const applications = Array.isArray(p.applications) ? p.applications.map(a => {
      if (!object(a)) return a;
      const upgradedApp = withDefaults(a, { deadline: '', outcome: 'none', notes: '', roleRevision: 0, previousDrafts: [], aiPolicy: defaultAiPolicy() });
      if (object(upgradedApp.draft)) upgradedApp.draft = withDefaults(upgradedApp.draft, { roleRevision: 0 });
      return upgradedApp;
    }) : p.applications;
    return withDefaults({ ...p, memories, applications }, { writingSamples: [], settings: { chatConfirmation: false, spelling: 'auto' }, lastMemoryCode: highest });
  });
  const active = 'activeProfileId' in rest ? rest.activeProfileId : upgraded.find(p => object(p) && p.isDemo !== true && typeof p.id === 'string')?.id ?? null;
  return { version: SCHEMA_VERSION, ...rest, activeProfileId: active, revision: 'revision' in rest ? rest.revision : defaultRootRevision(raw), profiles: upgraded };
}
function validateState(state) {
  // Reject malformed storage instead of silently resetting or repairing user data.
  if (!object(state) || state.version !== SCHEMA_VERSION || !revision(state.revision) || !Array.isArray(state.profiles) || !(state.activeProfileId === null || typeof state.activeProfileId === 'string')) fail('Corrupt storage: invalid root', 500);
  const ids = new Set();
  const id = value => { if (typeof value !== 'string' || !value || ids.has(value)) fail('Corrupt storage: invalid or duplicate ID', 500); ids.add(value); };
  try {
    for (const p of state.profiles) {
      if (!object(p)) fail('Invalid profile');
      id(p.id); string(p.name, 'name', 200); sectorList(p.sectors);
      if (typeof p.isDemo !== 'boolean' || typeof p.cloudConsent !== 'boolean' || typeof p.writingPreferences !== 'string' || !revision(p.revision) || !revision(p.brainRevision) || !revision(p.lastMemoryCode) || !Array.isArray(p.memories) || !Array.isArray(p.applications) || !Array.isArray(p.writingSamples) || !object(p.interview) || !Array.isArray(p.interview.answers) || !Array.isArray(p.interview.skippedQuestionIds) || typeof p.interview.completed !== 'boolean') fail('Invalid profile');
      only(p.settings, ['chatConfirmation', 'spelling']);
      if (typeof p.settings.chatConfirmation !== 'boolean' || !SPELLINGS.includes(p.settings.spelling)) fail('Invalid settings');
      if (p.writingSamples.length > MAX_WRITING_SAMPLES) fail('Too many writing samples');
      for (const sample of p.writingSamples) { only(sample, ['id', 'label', 'text', 'createdAt']); id(sample.id); string(sample.label, 'sample label', 200); string(sample.text, 'sample text', 20000); iso(sample.createdAt, 'sample createdAt'); }
      refs(p.interview.skippedQuestionIds, 'skippedQuestionIds');
      const codes = new Set();
      for (const m of p.memories) {
        if (!object(m)) fail('Invalid memory');
        id(m.id); string(m.content, 'content'); string(m.label, 'label'); string(m.category, 'category'); source(m.source);
        if (!['pending', 'verified', 'superseded', 'rejected'].includes(m.status) || !(m.supersedes === null || typeof m.supersedes === 'string') || !(m.confirmedAt === null || typeof m.confirmedAt === 'string')) fail('Invalid memory status');
        const number = codeNumber(m.code);
        if (!number || codes.has(m.code) || number > p.lastMemoryCode) fail('Invalid memory code');
        codes.add(m.code);
        if (!CONFIRMED_VIA.includes(m.confirmedVia) || (m.status === 'verified' && m.confirmedVia === null) || (m.status === 'pending' && m.confirmedVia !== null)) fail('Invalid memory confirmation');
      }
      for (const m of p.memories) if (m.supersedes && !p.memories.some(old => old.id === m.supersedes)) fail('Invalid supersession ownership');
      for (const a of p.interview.answers) { id(a.id); for (const k of ['questionId', 'question', 'section', 'answer']) string(a[k], k); }
      const verified = new Set(p.memories.filter(m => m.status === 'verified').map(m => m.id));
      for (const a of p.applications) {
        if (!object(a)) fail('Invalid application');
        id(a.id); appInput(a); deadline(a.deadline); outcome(a.outcome); notes(a.notes);
        if (!object(a.aiPolicy) || !isDeepStrictEqual(aiPolicy(a.aiPolicy), a.aiPolicy)) fail('Invalid aiPolicy');
        if (!revision(a.inputRevision) || !revision(a.roleRevision) || !['draft', 'reviewed', 'submitted'].includes(a.status) || !Array.isArray(a.history) || !Array.isArray(a.previousDrafts) || a.previousDrafts.length > MAX_PREVIOUS_DRAFTS) fail('Invalid application');
        if (a.research !== null) {
          if (!object(a.research) || !Number.isSafeInteger(a.research.inputRevision)) fail('Invalid research');
          id(a.research.id);
          if (a.research.mode === 'host') validateHostResearch(a.research);
        }
        if (a.draft !== null) {
          draftShape(a.draft, id);
          const current = !a.draft.stale && revisionsMatch(p, a, a.draft);
          // Stale prose and historical snapshots may refer to a replaced question
          // or research brief. Their original IDs remain structurally validated.
          quality(a.draft.quality, { questionIds: new Set((current ? a.questions : a.draft.answers).map(q => q.id ?? q.questionId)), evidenceIds: current ? verified : undefined, researchIds: current ? researchClaimIds(a.research) : undefined, draft: a.draft });
          if (a.draft.quality && !current && a.draft.quality.status !== 'stale') fail('Invalid quality freshness');
        }
        for (const previous of a.previousDrafts) {
          draftShape(previous, id);
          quality(previous.quality, { questionIds: new Set(previous.answers.map(answer => answer.questionId)) });
        }
        const events = new Set();
        for (const h of a.history) {
          if (!object(h) || !['reviewed', 'submitted'].includes(h.status) || typeof h.eventId !== 'string' || events.has(h.eventId) || typeof h.draftId !== 'string' || typeof h.coverLetter !== 'string' || !Array.isArray(h.answers)) fail('Invalid history');
          events.add(h.eventId); validateAnswers(h.answers); refs(h.evidenceIds, 'evidenceIds');
          quality(h.quality, { questionIds: new Set(h.answers.map(answer => answer.questionId)) });
        }
      }
    }
    if (state.activeProfileId !== null && !state.profiles.some(p => p.id === state.activeProfileId)) fail('Invalid active profile');
  } catch (error) { fail(`Corrupt storage: ${error.message}`, 500); }
}
// revision counts writes to the file; 0 means nothing has been written since it was created.
const emptyState = () => ({ version: SCHEMA_VERSION, activeProfileId: null, revision: 0, profiles: [] });

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

// BrainStore keeps every profile in <directory>/state.json. Any number of
// instances, in one process or many, may share a directory: each mutation takes
// a short exclusive lock (.writer.lock), re-reads the file, validates, applies
// the change and replaces the file atomically. Reads always see the latest
// committed file. All methods are synchronous and return deep copies.
export class BrainStore {
  #directory; #file; #lockFile; #breakerFile; #closed = false; #checkDraft; #lockTimeoutMs;
  #cacheText = null; #cacheState = null;

  constructor({ directory, checkDraft = () => [], lockTimeoutMs = 10000 } = {}) {
    this.#directory = resolve(string(directory, 'directory', 4000));
    if (typeof checkDraft !== 'function') fail('checkDraft must be a function');
    if (!Number.isSafeInteger(lockTimeoutMs) || lockTimeoutMs < 0) fail('Invalid lockTimeoutMs');
    this.#checkDraft = checkDraft; this.#lockTimeoutMs = lockTimeoutMs;
    this.#file = join(this.#directory, 'state.json');
    this.#lockFile = join(this.#directory, '.writer.lock');
    this.#breakerFile = join(this.#directory, '.writer.lock.breaking');
    try {
      mkdirSync(this.#directory, { recursive: true, mode: 0o700 });
      chmodPrivate(this.#directory, 0o700);
      if (!this.#exists()) this.#mutate(() => ({ write: !this.#exists(), value: undefined }), { initial: true });
      else { this.#load(); chmodPrivate(this.#file, 0o600); }
    } catch (error) { this.#closed = true; if (!error.status) error.status = 500; throw error; }
  }
  close() { this.#closed = true; }

  // -- infrastructure -------------------------------------------------------

  #ready() { if (this.#closed) fail('Store is closed', 503); }
  #exists() { try { statSync(this.#file); return true; } catch (error) { return error.code !== 'ENOENT'; } }
  // Latest committed state, validated and read as v2. Identical bytes reuse the
  // previous parse; callers must never mutate the returned object.
  #load() {
    let text;
    try { text = retrying(() => readFileSync(this.#file, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return emptyState(); fail(`Cannot read storage: ${error.code ?? error.message}`, 500); }
    if (text === this.#cacheText) return this.#cacheState;
    let state;
    try { state = upgrade(JSON.parse(text)); }
    catch (error) { fail(`Corrupt storage: ${error instanceof SyntaxError ? 'invalid JSON' : error.message}`, 500); }
    validateState(state);
    this.#cacheText = text; this.#cacheState = state;
    return state;
  }
  #tryLock(body) {
    let handle;
    try { handle = openSync(this.#lockFile, 'wx', 0o600); }
    catch (error) {
      if (error.code === 'EEXIST' || (WINDOWS && TRANSIENT.has(error.code))) return false;
      if (error.code === 'ENOENT') { mkdirSync(this.#directory, { recursive: true, mode: 0o700 }); return this.#tryLock(body); }
      fail(`Cannot lock the data folder: ${error.code ?? error.message}`, 500);
    }
    try { writeFileSync(handle, body); closeSync(handle); }
    catch (error) {
      try { closeSync(handle); } catch { /* Already closed. */ }
      try { unlinkSync(this.#lockFile); } catch { /* Best effort. */ }
      fail(`Cannot lock the data folder: ${error.code ?? error.message}`, 500);
    }
    return true;
  }
  static #stale(raw, file) {
    let info = null; try { info = JSON.parse(raw); } catch { /* Partly written; judge by file age. */ }
    let acquired = Date.parse(info?.acquiredAt);
    if (!Number.isFinite(acquired)) { try { acquired = statSync(file).mtimeMs; } catch { return false; } }
    if (wallClock() - acquired > LOCK_STALE_MS) return true;
    return object(info) && info.hostname === HOST && Number.isSafeInteger(info.pid) && info.pid > 0 && info.pid !== process.pid && !pidAlive(info.pid);
  }
  // Removes a stale lock. A second lock file serialises breakers, so a lock is
  // only removed if it still holds exactly the stale content that was judged.
  #breakLock(observed) {
    let handle;
    try { handle = openSync(this.#breakerFile, 'wx', 0o600); closeSync(handle); }
    catch (error) {
      if (error.code === 'EEXIST') { try { if (wallClock() - statSync(this.#breakerFile).mtimeMs > BREAKER_STALE_MS) unlinkSync(this.#breakerFile); } catch { /* Another breaker finished. */ } }
      return false;
    }
    try {
      if (readOptional(this.#lockFile) === observed) retrying(() => unlinkSync(this.#lockFile));
      return true;
    } catch { return false; }
    finally { try { retrying(() => unlinkSync(this.#breakerFile)); } catch { /* Ages out. */ } }
  }
  #acquire() {
    const token = randomUUID();
    const body = JSON.stringify({ pid: process.pid, hostname: HOST, token, acquiredAt: now() });
    const deadline = wallClock() + this.#lockTimeoutMs;
    let delay = 2;
    for (;;) {
      if (this.#tryLock(body)) return token;
      const raw = readOptional(this.#lockFile);
      if (raw !== null && BrainStore.#stale(raw, this.#lockFile) && this.#breakLock(raw)) continue;
      if (wallClock() >= deadline) fail('The data folder is busy: another Application Copilot window or tool is saving. Try again in a moment.', 503);
      sleep(Math.min(delay + Math.random() * delay, Math.max(1, deadline - wallClock())));
      delay = Math.min(delay * 2, 100);
    }
  }
  #holds(token) {
    try { return JSON.parse(readOptional(this.#lockFile))?.token === token; } catch { return false; }
  }
  #release(token) {
    if (!this.#holds(token)) return;
    try { retrying(() => unlinkSync(this.#lockFile)); } catch { /* A leftover lock is broken once stale. */ }
  }
  #persist(state) {
    const text = JSON.stringify(state, null, 2);
    const temp = join(this.#directory, `.state-${randomUUID()}.tmp`);
    let handle;
    try {
      handle = openSync(temp, 'wx', 0o600); writeFileSync(handle, text); fsyncSync(handle); closeSync(handle); handle = undefined;
      retrying(() => renameSync(temp, this.#file));
    } catch (error) {
      if (handle !== undefined) try { closeSync(handle); } catch { /* Already closed. */ }
      try { unlinkSync(temp); } catch { /* A failed write may not have created the temporary file. */ }
      error.status = 500; throw error;
    }
    if (!WINDOWS) { try { const dir = openSync(this.#directory, 'r'); try { fsyncSync(dir); } finally { closeSync(dir); } } catch { /* Directory fsync is best effort. */ } }
    this.#cacheText = text; this.#cacheState = state;
  }
  // Runs fn on a fresh copy of the state under the lock. fn returns
  // { write, value }; written states are validated before they replace the file.
  // Every write except the file's creation bumps the root revision.
  #mutate(fn, { initial = false } = {}) {
    this.#ready();
    const token = this.#acquire();
    try {
      const state = copy(this.#load());
      const { write, value } = fn(state);
      if (write) {
        if (!initial) state.revision++;
        try { validateState(state); } catch (error) { fail(`Refusing to save invalid data: ${error.message}`, 500); }
        if (!this.#holds(token)) fail('Lost the data folder lock; the change was not saved. Try again.', 503);
        this.#persist(state);
      }
      return value;
    } finally { this.#release(token); }
  }
  // Imports an older state.json into this folder when nothing a user wrote is in
  // it: no profiles and no write since the file was created (root revision 0).
  // The replaced file is kept as state.before-import-<time>.json. A legacy file
  // without profiles is ignored; an unreadable one fails visibly (500) when it
  // would have been imported. Returns { migrated, backup, skipped }: skipped is
  // true when this folder already has data and the legacy file holds a non-demo
  // profile this folder does not have (or cannot be read), so it was left alone.
  adoptLegacy(sourceFile) {
    this.#ready();
    const text = readOptional(sourceFile);
    if (text === null) return { migrated: false, backup: null, skipped: false };
    let legacy = null; let unreadable = null;
    try { legacy = upgrade(JSON.parse(text)); validateState(legacy); }
    catch (error) { legacy = null; unreadable = error; }
    const used = state => state.profiles.length > 0 || state.revision !== 0;
    const missingHere = state => !legacy || legacy.profiles.some(profile => !profile.isDemo && !state.profiles.some(own => own.id === profile.id));
    const current = this.#load();
    if (used(current)) return { migrated: false, backup: null, skipped: missingHere(current) };
    if (unreadable) fail(`Older data in ${sourceFile} could not be read, so it was not imported: ${unreadable instanceof SyntaxError ? 'invalid JSON' : unreadable.message}`, 500);
    if (!legacy.profiles.length) return { migrated: false, backup: null, skipped: false };
    return this.#mutate(state => {
      if (used(state)) return { write: false, value: { migrated: false, backup: null, skipped: missingHere(state) } };
      const current = readOptional(this.#file);
      const backup = current === null ? null : join(this.#directory, `state.before-import-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}.json`);
      if (backup) writeFileSync(backup, current, { mode: 0o600, flag: 'wx' });
      for (const key of Object.keys(state)) delete state[key];
      Object.assign(state, copy(legacy));
      return { write: true, value: { migrated: true, backup, skipped: false } };
    });
  }
  #profile(state, id) { const p = state.profiles.find(item => item.id === id); if (!p) fail('Profile not found', 404); return p; }
  #app(p, id) { const a = p.applications.find(item => item.id === id); if (!a) fail('Application not found', 404); return a; }
  #memory(p, ref) { const m = findMemory(p, ref); if (!m) fail('Memory not found', 404); return m; }
  // Applies fn to one profile. fn returning false means nothing changed.
  #change(profileId, fn) {
    return this.#mutate(state => {
      const p = this.#profile(state, profileId);
      if (fn(p, state) === false) return { write: false, value: copy(p) };
      p.revision++; p.updatedAt = now();
      return { write: true, value: copy(p) };
    });
  }
  #runChecks(profile, application, draft) {
    const result = this.#checkDraft({ application: copy(application), draft: copy(draft), profile: copy(profile) });
    if (!Array.isArray(result)) fail('checkDraft must return an array', 500);
    const checks = result.map(item => object(item) ? { target: item.target, code: item.code, severity: item.severity, detail: item.detail } : item);
    try { return checkList(checks, 'checkDraft result'); } catch (error) { fail(error.message, 500); }
  }

  // -- profiles -------------------------------------------------------------

  listProfiles() {
    this.#ready(); const state = this.#load();
    return state.profiles.map(({ id, name, sectors, isDemo, cloudConsent, revision, brainRevision, createdAt, updatedAt, settings }) => copy({ id, name, sectors, isDemo, cloudConsent, revision, brainRevision, createdAt, updatedAt, active: id === state.activeProfileId, settings }));
  }
  getProfile(id) { this.#ready(); return copy(this.#profile(this.#load(), id)); }
  getActiveProfileId() { this.#ready(); return this.#load().activeProfileId; }
  findMemory(profile, ref) { const m = findMemory(profile, ref); return m ? copy(m) : null; }
  createProfile(input) {
    this.#ready(); only(input, ['name', 'sectors', 'isDemo']);
    if (input.isDemo !== undefined && typeof input.isDemo !== 'boolean') fail('Invalid isDemo');
    const timestamp = now();
    const p = { id: randomUUID(), name: string(input.name, 'name', 200), sectors: sectorList(input.sectors), isDemo: input.isDemo ?? false, cloudConsent: false, writingPreferences: '', writingSamples: [], settings: { chatConfirmation: false, spelling: 'auto' }, revision: 0, brainRevision: 0, lastMemoryCode: 0, createdAt: timestamp, updatedAt: timestamp, memories: [], interview: { answers: [], skippedQuestionIds: [], completed: false }, applications: [] };
    return this.#mutate(state => {
      state.profiles.push(p);
      // A demo never becomes the default profile for tools.
      if (state.activeProfileId === null && !p.isDemo) state.activeProfileId = p.id;
      return { write: true, value: copy(p) };
    });
  }
  setActiveProfile(profileId) {
    return this.#mutate(state => {
      const p = this.#profile(state, profileId);
      const write = state.activeProfileId !== p.id; state.activeProfileId = p.id;
      return { write, value: copy(p) };
    });
  }
  updateProfile(id, patch) {
    only(patch, ['name', 'sectors', 'cloudConsent', 'writingPreferences']);
    return this.#change(id, p => {
      if ('name' in patch) p.name = string(patch.name, 'name', 200);
      if ('sectors' in patch) p.sectors = sectorList(patch.sectors);
      if ('cloudConsent' in patch) { if (typeof patch.cloudConsent !== 'boolean') fail('Invalid consent'); p.cloudConsent = patch.cloudConsent; }
      if ('writingPreferences' in patch) p.writingPreferences = string(patch.writingPreferences, 'writingPreferences', 10000, true);
      if (Object.keys(patch).length) { p.brainRevision++; invalidate(p); }
    });
  }
  updateSettings(id, patch) {
    only(patch, ['chatConfirmation', 'spelling']);
    if ('chatConfirmation' in patch && typeof patch.chatConfirmation !== 'boolean') fail('Invalid chatConfirmation');
    if ('spelling' in patch && !SPELLINGS.includes(patch.spelling)) fail(`Invalid spelling (choose one of ${SPELLINGS.join(', ')})`);
    // Settings never change the brain, so drafts stay current.
    return this.#change(id, p => {
      const next = { ...p.settings, ...patch };
      if (isDeepStrictEqual(next, p.settings)) return false;
      p.settings = next;
    });
  }
  deleteProfile(id) {
    return this.#mutate(state => {
      this.#profile(state, id);
      state.profiles = state.profiles.filter(p => p.id !== id);
      if (state.activeProfileId === id) state.activeProfileId = null;
      return { write: true, value: { deleted: true } };
    });
  }

  // -- voice ----------------------------------------------------------------

  addWritingSample(id, input) {
    only(input, ['label', 'text']);
    const sample = { id: randomUUID(), label: string(input.label, 'sample label', 200), text: string(input.text, 'sample text', 20000), createdAt: now() };
    return this.#change(id, p => {
      if (p.writingSamples.length >= MAX_WRITING_SAMPLES) fail(`At most ${MAX_WRITING_SAMPLES} writing samples; delete one first`, 409);
      p.writingSamples.push(sample); p.brainRevision++; invalidate(p);
    });
  }
  deleteWritingSample(id, sampleId) {
    return this.#change(id, p => {
      if (!p.writingSamples.some(sample => sample.id === sampleId)) fail('Writing sample not found', 404);
      p.writingSamples = p.writingSamples.filter(sample => sample.id !== sampleId); p.brainRevision++; invalidate(p);
    });
  }

  // -- memories -------------------------------------------------------------

  addMemory(id, input) {
    const m = memory(input);
    return this.#change(id, p => {
      if (m.supersedes) {
        const old = findMemory(p, m.supersedes);
        if (!old || old.status !== 'verified') fail('Superseded memory must be active verified evidence', 409);
        m.supersedes = old.id;
      }
      m.code = nextCode(p); p.memories.push(m);
    });
  }
  // Bulk-adds pending facts. Items matching an existing non-rejected fact (or an
  // earlier item) after lowercasing and collapsing whitespace are skipped.
  proposeMemories(id, items) {
    if (!Array.isArray(items) || items.length > MAX_PROPOSALS) fail(`Propose at most ${MAX_PROPOSALS} facts at a time`);
    const prepared = items.map((item, index) => { try { return memory(item); } catch (error) { return fail(`Fact ${index + 1}: ${error.message}`, error.status); } });
    let created = []; let skipped = [];
    const profile = this.#change(id, p => {
      created = []; skipped = [];
      const known = knownFacts(p);
      prepared.forEach((m, index) => {
        const key = normaliseFactText(m.content);
        if (known.has(key)) { skipped.push({ index, reason: 'duplicate', existingCode: known.get(key) }); return; }
        if (m.supersedes) {
          const old = findMemory(p, m.supersedes);
          if (!old || old.status !== 'verified') { skipped.push({ index, reason: 'supersedes_not_confirmed', existingCode: old?.code ?? null }); return; }
          m.supersedes = old.id;
        }
        const fact = { ...m, code: nextCode(p) };
        p.memories.push(fact); known.set(key, fact.code); created.push({ id: fact.id, code: fact.code });
      });
      if (!created.length) return false;
    });
    return { profile, created, skipped };
  }
  reviewMemory(id, memoryId, input) {
    only(input, ['action', 'content']);
    return this.#change(id, p => {
      const m = this.#memory(p, memoryId);
      if (m.status !== 'pending') fail('Only pending memories can be reviewed', 409);
      if (!['confirm', 'reject'].includes(input.action)) fail('Invalid review action');
      if (input.content !== undefined) m.content = string(input.content, 'content');
      if (input.action === 'reject') { m.status = 'rejected'; return; }
      if (m.supersedes) { const old = p.memories.find(item => item.id === m.supersedes && item.status === 'verified'); if (!old) fail('Correction conflicts with current evidence', 409); old.status = 'superseded'; }
      m.status = 'verified'; m.confirmedAt = now(); m.confirmedVia = 'app'; p.brainRevision++; invalidate(p);
    });
  }
  // Atomic bulk confirm/reject. Any invalid decision rejects the whole batch.
  reviewMemories(id, decisions, { via = 'app' } = {}) {
    if (!['app', 'chat'].includes(via)) fail('Invalid confirmation channel');
    if (!Array.isArray(decisions) || !decisions.length || decisions.length > 200) fail('Review between 1 and 200 facts at a time');
    for (const decision of decisions) {
      only(decision, ['memoryId', 'action', 'content']);
      string(decision.memoryId, 'memoryId', 200);
      if (!['confirm', 'reject'].includes(decision.action)) fail('Invalid review action');
      if (decision.content !== undefined) string(decision.content, 'content');
    }
    return this.#change(id, p => {
      if (via === 'chat' && p.settings.chatConfirmation !== true) fail('Chat confirmation is turned off. Confirm these facts in the Application Copilot workspace, or turn on chat confirmation in its Settings.', 403);
      const seen = new Set(); let confirmed = 0;
      decisions.forEach((decision, index) => {
        const m = findMemory(p, decision.memoryId);
        if (!m) fail(`Decision ${index + 1}: fact ${decision.memoryId} not found`, 404);
        if (seen.has(m.id)) fail(`Decision ${index + 1}: ${m.code} appears more than once`);
        seen.add(m.id);
        if (m.status !== 'pending') fail(`Decision ${index + 1}: only pending facts can be reviewed (${m.code} is ${m.status})`, 409);
        if (decision.content !== undefined) m.content = decision.content;
        if (decision.action === 'reject') { m.status = 'rejected'; return; }
        if (m.supersedes) {
          const old = p.memories.find(item => item.id === m.supersedes && item.status === 'verified');
          if (!old) fail(`Decision ${index + 1}: ${m.code} corrects a fact that is no longer current`, 409);
          old.status = 'superseded';
        }
        m.status = 'verified'; m.confirmedAt = now(); m.confirmedVia = via; confirmed++;
      });
      if (confirmed) { p.brainRevision++; invalidate(p); }
    });
  }
  deleteMemory(id, memoryId) {
    return this.#change(id, p => {
      const m = this.#memory(p, memoryId);
      const removed = new Set([m.id]);
      if (m.source.kind === 'interview' && m.source.id) {
        p.interview.answers = p.interview.answers.filter(a => a.id !== m.source.id);
        for (const other of p.memories) if (other.source.kind === 'interview' && other.source.id === m.source.id && other.status !== 'verified') removed.add(other.id);
      }
      // Only a fact that was ever confirmed could have been cited by a draft.
      const citable = p.memories.some(item => removed.has(item.id) && (item.status === 'verified' || item.status === 'superseded' || item.confirmedAt !== null));
      p.memories = p.memories.filter(item => !removed.has(item.id));
      for (const item of p.memories) if (removed.has(item.supersedes)) item.supersedes = null;
      if (!citable) return;
      for (const app of p.applications) {
        // Forgetting conservatively erases all derived prose, since human edits may
        // contain the forgotten fact without a complete machine-readable mapping.
        app.draft = null; app.previousDrafts = []; app.history = [];
        p.memories = p.memories.filter(item => !(item.source.kind === 'application' && item.source.id === app.id && item.status !== 'verified'));
        if (app.status === 'reviewed') app.status = 'draft';
      }
      p.brainRevision++;
    });
  }

  // -- interview ------------------------------------------------------------

  // Saves the raw answer plus pending facts. Without `facts`, one fact holds the
  // whole answer (superseding the last confirmed answer to the same question).
  // With `facts` (1-20 atomic facts in the student's own words), those are
  // created instead, deduplicated like proposeMemories. Created facts are the
  // memories whose source is { kind: 'interview', id: <newest answer id> }.
  // Returns the profile, or with { detailed: true } { profile, answerId, created, skipped }.
  saveInterviewAnswer(id, input, { detailed = false } = {}) {
    only(input, ['questionId', 'question', 'section', 'answer', 'facts']);
    let facts = null;
    if (input.facts !== undefined) {
      if (!Array.isArray(input.facts) || input.facts.length < 1 || input.facts.length > 20) fail("Invalid facts: give 1 to 20 facts in the student's own words");
      facts = input.facts.map((item, index) => {
        try { only(item, ['category', 'label', 'content']); return memory(item); }
        catch (error) { return fail(`Fact ${index + 1}: ${error.message}`, error.status); }
      });
    }
    let answerId; let created = []; let skipped = [];
    const profile = this.#change(id, p => {
      created = []; skipped = [];
      const timestamp = now(); const answer = { id: randomUUID(), questionId: string(input.questionId, 'questionId', 200), question: string(input.question, 'question', 10000), section: string(input.section, 'section', 200), answer: string(input.answer, 'answer'), createdAt: timestamp, updatedAt: timestamp };
      answerId = answer.id;
      const priorIds = new Set(p.interview.answers.filter(a => a.questionId === answer.questionId).map(a => a.id));
      const previous = p.memories.findLast(m => m.source.kind === 'interview' && priorIds.has(m.source.id) && m.status === 'verified');
      p.interview.answers.push(answer); p.interview.skippedQuestionIds = p.interview.skippedQuestionIds.filter(q => q !== answer.questionId);
      const origin = { kind: 'interview', id: answer.id, label: answer.question };
      if (!facts) {
        const whole = { ...memory({ category: answer.section, label: answer.question, content: answer.answer, source: origin, supersedes: previous?.id ?? null }), code: nextCode(p) };
        p.memories.push(whole); created.push({ id: whole.id, code: whole.code });
        return;
      }
      const known = knownFacts(p);
      facts.forEach((m, index) => {
        const key = normaliseFactText(m.content);
        if (known.has(key)) { skipped.push({ index, reason: 'duplicate', existingCode: known.get(key) }); return; }
        const fact = { ...m, source: { ...origin }, code: nextCode(p) };
        p.memories.push(fact); known.set(key, fact.code); created.push({ id: fact.id, code: fact.code });
      });
    });
    return detailed ? { profile, answerId, created, skipped } : profile;
  }
  setInterviewProgress(id, input) {
    only(input, ['skippedQuestionIds', 'completed']);
    return this.#change(id, p => {
      if ('skippedQuestionIds' in input) p.interview.skippedQuestionIds = refs(input.skippedQuestionIds, 'skippedQuestionIds');
      if ('completed' in input) { if (typeof input.completed !== 'boolean') fail('Invalid completed'); p.interview.completed = input.completed; }
    });
  }

  // -- applications ---------------------------------------------------------

  createApplication(id, input) {
    only(input, ['company', 'role', 'sector', 'location', 'url', 'companyUrl', 'jobDescription', 'questions', 'deadline', 'notes', 'outcome', 'aiPolicy']);
    const fields = appInput(input);
    return this.#change(id, p => { const timestamp = now(); p.applications.push({ ...fields, id: randomUUID(), status: 'draft', inputRevision: 0, roleRevision: 0, createdAt: timestamp, updatedAt: timestamp, research: null, draft: null, previousDrafts: [], history: [] }); });
  }
  // Role fields discard research and bump inputRevision and roleRevision;
  // questions/location bump inputRevision but keep research; deadline, notes,
  // outcome and aiPolicy bump nothing (an aiPolicy change re-applies the policy
  // check to the current host draft). Fields given with their current value change
  // nothing. expectedInputRevision, when given, must match (409 otherwise).
  updateApplication(id, appId, patch) {
    only(patch, [...ROLE_FIELDS, 'location', 'questions', 'deadline', 'notes', 'outcome', 'aiPolicy', 'draft', 'expectedDraftId', 'expectedInputRevision']);
    const expectedInputRevision = expectedRevision(patch.expectedInputRevision, 'expectedInputRevision');
    return this.#change(id, p => {
      const a = this.#app(p, appId); const fields = Object.keys(patch).filter(k => !['draft', 'expectedDraftId', 'expectedInputRevision'].includes(k));
      if (expectedInputRevision !== undefined && a.inputRevision !== expectedInputRevision) fail('The application changed since you read it; read it again and resend.', 409);
      if ('draft' in patch && fields.length) fail('Edit input and draft separately');
      if (fields.length) {
        const next = appInput(patch, true);
        const changed = key => key in next && !isDeepStrictEqual(next[key], a[key]);
        const roleChanged = ROLE_FIELDS.some(changed);
        const inputChanged = roleChanged || ['questions', 'location'].some(changed);
        if (!inputChanged && !['deadline', 'notes', 'outcome', 'aiPolicy'].some(changed)) return false;
        const policyChanged = changed('aiPolicy');
        Object.assign(a, next);
        if (inputChanged) { a.inputRevision++; staleDraft(a.draft, 'Editorial assessment is stale because the role or application questions changed.'); reopen(a); }
        if (roleChanged) { a.roleRevision++; a.research = null; }
        if (policyChanged) refreshDerivedChecks(a, a.draft);
      }
      if ('draft' in patch) {
        if (!a.draft || patch.expectedDraftId !== a.draft.id) fail('Draft version changed', 409);
        only(patch.draft, ['coverLetter', 'coverLetterResearchIds', 'answers']);
        const d = copy(a.draft);
        // Research citations can be removed here, never added (L22): a list given for an answer
        // (researchIds) or the letter (coverLetterResearchIds) is that target's new full list,
        // kept in its current order. Citing other research goes through the assistant's save.
        const added = []; let cited = false;
        const keepOnly = (target, current, value, name) => {
          const next = refs(value, name); cited = true;
          const extra = next.filter(ref => !current.includes(ref));
          if (extra.length) added.push({ target, ids: extra });
          return current.filter(ref => next.includes(ref));
        };
        if ('coverLetter' in patch.draft) d.coverLetter = string(patch.draft.coverLetter, 'coverLetter', 100000, true);
        if ('answers' in patch.draft) {
          if (!Array.isArray(patch.draft.answers)) fail('Invalid answers');
          const edits = new Map();
          for (const edit of patch.draft.answers) {
            only(edit, ['questionId', 'text', 'researchIds']);
            if (typeof edit.questionId !== 'string' || edits.has(edit.questionId)) fail('Invalid edited question ID');
            if (!a.questions.some(q => q.id === edit.questionId)) fail(`Unknown question ID: ${edit.questionId}. Edit only this application's questions.`, 422);
            edits.set(edit.questionId, { text: string(edit.text, 'answer', 100000, true), researchIds: edit.researchIds });
          }
          const edited = (answer, edit) => ({ ...answer, text: edit.text, ...(edit.researchIds === undefined ? {} : { researchIds: keepOnly(answer.questionId, answer.researchIds, edit.researchIds, `researchIds for ${answer.questionId}`) }) });
          d.answers = d.answers.map(answer => edits.has(answer.questionId) ? edited(answer, edits.get(answer.questionId)) : answer);
          // A question added after the draft was written has no entry yet: the edit creates it.
          const missing = [...edits.keys()].filter(questionId => !d.answers.some(answer => answer.questionId === questionId));
          if (missing.length) {
            d.answers.push(...missing.map(questionId => edited({ questionId, text: '', evidenceIds: [], researchIds: [] }, edits.get(questionId))));
            const order = new Map(a.questions.map((question, index) => [question.id, index]));
            d.answers.sort((x, y) => (order.get(x.questionId) ?? order.size) - (order.get(y.questionId) ?? order.size));
          }
        }
        if ('coverLetterResearchIds' in patch.draft) {
          const next = keepOnly('coverLetter', d.coverLetterResearchIds ?? [], patch.draft.coverLetterResearchIds, 'coverLetterResearchIds');
          if ('coverLetterResearchIds' in d) d.coverLetterResearchIds = next;
        }
        if (cited && d.mode !== 'host') fail('Research citations can be removed only from drafts saved by the assistant.', 422);
        if (added.length) {
          const badResearchIds = unique(added.flatMap(item => item.ids));
          fail(`Citations can only be removed here, not added: ${added.map(item => `${item.target}: ${item.ids.join(', ')}`).join('; ')}. Ask the assistant to save the draft again to cite other research.`, 422, { badResearchIds });
        }
        // The draft-level citations stay the union of the answers' and the letter's.
        if (cited) d.researchIds = unique([...d.answers.flatMap(answer => answer.researchIds), ...(d.coverLetterResearchIds ?? [])]);
        if (d.quality) { d.quality.status = 'stale'; d.quality.summary = 'Editorial assessment is stale because this prose was edited after the AI check. Generate again to reassess; human review remains required.'; }
        d.id = randomUUID(); d.createdAt = now(); d.humanEdited = true;
        if (d.mode === 'host') {
          // Re-run the checks on the edited text; keep the carry-over checks only where the text is untouched.
          const textOf = (draft, target) => target === 'coverLetter' ? draft.coverLetter : draft.answers.find(answer => answer.questionId === target)?.text;
          // A draft built on older research keeps its research checks only where both the text and
          // its citations are untouched; on the current research they are recomputed.
          const citesOf = (draft, target) => (target === 'coverLetter' ? draft.coverLetterResearchIds : draft.answers.find(answer => answer.questionId === target)?.researchIds) ?? [];
          const onCurrent = d.researchId === (a.research?.id ?? null);
          const untouched = check => textOf(d, check.target) === textOf(a.draft, check.target);
          const kept = check => CARRY_CODES.has(check.code) ? untouched(check)
            : !onCurrent && (check.code === RESEARCH_NOT_FOUND || check.code === RESEARCH_UNVERIFIED) && untouched(check) && isDeepStrictEqual(citesOf(d, check.target), citesOf(a.draft, check.target));
          const carried = a.draft.checks.filter(kept);
          d.checks = [...this.#runChecks(p, a, { ...d, checks: [] }), ...carried, ...researchChecks(a, d), ...policyChecks(a)];
        }
        retire(a, a.draft); a.draft = d; reopen(a);
      }
      a.updatedAt = now();
    });
  }
  deleteApplication(id, appId) {
    return this.#change(id, p => {
      this.#app(p, appId);
      p.applications = p.applications.filter(a => a.id !== appId);
      // Unconfirmed fact candidates taken from this application's answers go with it.
      p.memories = p.memories.filter(m => !(m.source.kind === 'application' && m.source.id === appId && m.status !== 'verified'));
    });
  }
  saveResearch(id, appId, research, { expectedInputRevision } = {}) {
    return this.#change(id, p => {
      const a = this.#app(p, appId); if (a.inputRevision !== expectedInputRevision) fail('Application changed during research', 409);
      if (!object(research) || !['offline', 'cloud'].includes(research.mode) || typeof research.status !== 'string') fail('Invalid research');
      a.research = { ...copy(research), id: randomUUID(), inputRevision: a.inputRevision };
      staleDraft(a.draft, 'Editorial assessment is stale because the company or role research changed.'); reopen(a); a.updatedAt = now();
    });
  }
  // Research the host model (Claude/ChatGPT) did with its own web tools. Pass the
  // revisions read before checking sources: if either moved, the role may have
  // changed underneath the research, so it is refused with 409.
  saveHostResearch(id, appId, research, options = {}) {
    if (!object(research)) fail('Invalid research');
    only(options, ['expectedRoleRevision', 'expectedInputRevision']);
    const expectedRole = expectedRevision(options.expectedRoleRevision, 'expectedRoleRevision');
    const expectedInput = expectedRevision(options.expectedInputRevision, 'expectedInputRevision');
    const body = hostResearchBody(research);
    return this.#change(id, p => {
      const a = this.#app(p, appId);
      if ((expectedRole !== undefined && a.roleRevision !== expectedRole) || (expectedInput !== undefined && a.inputRevision !== expectedInput)) fail('The role changed while sources were being checked; research again.', 409);
      // A claim re-saved with the same id, sourceUrls and supportExcerpt that arrives unchecked
      // keeps the verification it had (L21): a not_found result isn't lost by saving again,
      // and a verified one isn't fetched again. Any other arriving verdict (a fresh local check
      // of a "posting" claim) stands.
      const before = new Map(a.research?.mode === 'host' ? CLAIM_LISTS.flatMap(([key]) => a.research[key].map(claim => [claim.id, claim])) : []);
      const carried = claim => {
        const prior = before.get(claim.id);
        if (claim.verification.status !== 'unchecked' || !prior || prior.supportExcerpt !== claim.supportExcerpt || !isDeepStrictEqual(prior.sourceUrls, claim.sourceUrls)) return claim;
        return { ...claim, verification: copy(prior.verification) };
      };
      const lists = Object.fromEntries(CLAIM_LISTS.map(([key]) => [key, body[key].map(carried)]));
      a.research = { ...body, ...lists, id: randomUUID(), inputRevision: a.inputRevision, roleRevision: a.roleRevision };
      staleDraft(a.draft, 'Editorial assessment is stale because the company or role research changed.'); reopen(a); a.updatedAt = now();
    });
  }
  // Records the result of checking claims against their sources, for the current research only.
  // `results` is [{ id: claimId, verification: { status, checkedAt, url, detail } }]. Only those
  // claims' verification fields change, and the current draft's research_not_found and
  // research_unverified checks are recomputed from the new statuses (so a cited claim found
  // not_found now blocks review). No revision moves, the draft keeps its id and is not made
  // stale, and the research id and status stay as they are, so the draft remains current.
  // When that adds a blocking check to a reviewed application, it is reopened (status
  // draft); a submitted one keeps its status, but can't be recorded again until fixed.
  // 409 when the research was replaced (or discarded) since the caller read researchId.
  updateResearchVerification(id, appId, input) {
    if (!object(input)) fail('Invalid verification update');
    only(input, ['researchId', 'results']);
    const researchId = string(input.researchId, 'researchId', 200);
    if (!Array.isArray(input.results) || input.results.length > 150) fail('Invalid results (at most 150)');
    const results = new Map();
    for (const item of input.results) {
      if (!object(item)) fail('Invalid verification result');
      only(item, ['id', 'verification']);
      const claimId = string(item.id, 'claim ID', 40);
      if (results.has(claimId)) fail(`Duplicate claim ID in results: ${claimId}`);
      if (!object(item.verification)) fail(`Claim ${claimId} needs a verification`);
      results.set(claimId, verification(item.verification));
    }
    return this.#change(id, p => {
      const a = this.#app(p, appId);
      if (a.research?.id !== researchId) fail('The research changed since it was checked; call verify_research again', 409);
      if (a.research.mode !== 'host') fail('Only research saved by the assistant can be re-checked');
      const claims = new Map(CLAIM_LISTS.flatMap(([key]) => a.research[key].map(claim => [claim.id, claim])));
      const unknown = [...results.keys()].filter(claimId => !claims.has(claimId));
      if (unknown.length) fail(`Unknown research claim IDs: ${unknown.join(', ')}`, 422, { unknownClaimIds: unknown });
      let changed = false;
      for (const [claimId, next] of results) {
        const claim = claims.get(claimId);
        if (isDeepStrictEqual(claim.verification, next)) continue;
        claim.verification = next; changed = true;
      }
      if (!changed) return false;
      const blockedBefore = new Set(blockingChecksOf(a.draft).map(check => `${check.target} ${check.code}`));
      refreshDerivedChecks(a, a.draft);
      // A reviewed draft that now cites a claim found not_found can't stay reviewed (M10).
      if (a.status === 'reviewed' && blockingChecksOf(a.draft).some(check => !blockedBefore.has(`${check.target} ${check.code}`))) { reopen(a); a.updatedAt = now(); }
    });
  }
  saveDraft(id, appId, draft, { expectedBrainRevision, expectedInputRevision, expectedResearchId, expectedDraftId, expectedHistoryLength } = {}) {
    return this.#change(id, p => {
      const a = this.#app(p, appId);
      if (p.brainRevision !== expectedBrainRevision || a.inputRevision !== expectedInputRevision || (a.research?.id ?? null) !== expectedResearchId || (a.draft?.id ?? null) !== expectedDraftId || a.history.length !== expectedHistoryLength) fail('Brain, application, research, draft or review history changed during generation', 409);
      only(draft, ['mode', 'coverLetter', 'answers', 'evidenceIds', 'researchIds', 'missingFacts', 'warnings', 'quality']);
      if (!['offline', 'cloud'].includes(draft.mode)) fail('Invalid draft mode');
      if (draft.mode === 'cloud' && !currentCloudResearch(a)) fail('Current sourced research required', 422);
      const active = new Set(p.memories.filter(m => m.status === 'verified').map(m => m.id));
      const researched = researchClaimIds(a.research);
      const checkRefs = (items, set, label) => { const result = refs(items, label); if (result.some(item => !set.has(item))) fail(`Invalid ${label}`, 422); return result; };
      if (!Array.isArray(draft.answers) || draft.answers.length !== a.questions.length) fail('Every application question requires an answer', 422);
      const seen = new Set(); const answers = draft.answers.map(answer => {
        only(answer, ['questionId', 'text', 'evidenceIds', 'researchIds']);
        if (!a.questions.some(q => q.id === answer.questionId) || seen.has(answer.questionId)) fail('Unknown or duplicate question ID', 422); seen.add(answer.questionId);
        return { questionId: answer.questionId, text: string(answer.text, 'answer', 100000, true), evidenceIds: checkRefs(answer.evidenceIds, active, 'evidenceIds'), researchIds: checkRefs(answer.researchIds, researched, 'researchIds') };
      });
      const assessment = quality(draft.quality, { questionIds: new Set(a.questions.map(q => q.id)), evidenceIds: active, researchIds: researched, draft });
      if (assessment && (draft.mode !== 'cloud' || assessment.status === 'stale')) fail('New quality assessment requires a current cloud draft', 422);
      if (assessment?.status === 'assessed' && a.questions.some(question => {
        const text = answers.find(answer => answer.questionId === question.id).text;
        return (question.maxWords && text.trim().split(/\s+/u).filter(Boolean).length > question.maxWords) || (question.maxChars && [...text].length > question.maxChars);
      })) fail('Over-limit answers cannot be assessed', 422);
      const next = { mode: draft.mode, coverLetter: string(draft.coverLetter, 'coverLetter', 100000, true), answers, evidenceIds: checkRefs(draft.evidenceIds, active, 'evidenceIds'), researchIds: checkRefs(draft.researchIds, researched, 'researchIds'), missingFacts: refs(draft.missingFacts, 'missingFacts'), warnings: refs(draft.warnings, 'warnings'), id: randomUUID(), brainRevision: p.brainRevision, inputRevision: a.inputRevision, roleRevision: a.roleRevision, researchId: a.research?.id ?? null, createdAt: now(), stale: false, humanEdited: false };
      if (draft.quality !== undefined) next.quality = assessment;
      retire(a, a.draft); a.draft = next;
      reopen(a); a.updatedAt = now();
    });
  }
  // Builds the draft a host save would store, without id/createdAt. Shared by
  // saveHostDraft and previewHostDraft so a dry run and a save never disagree.
  #buildHostDraft(p, a, input, { preview }) {
    only(input, ['baseDraftId', 'coverLetter', 'coverLetterEvidenceIds', 'coverLetterResearchIds', 'answers', 'missingFacts', 'critique', 'host']);
    // Citations belong to the text they support, as an answer's do: they come with the letter.
    if (input.coverLetter === undefined && COVER_LETTER_CITATION_KEYS.some(key => input[key] !== undefined)) fail('coverLetterEvidenceIds and coverLetterResearchIds go with coverLetter: send the letter text with its citations');
    if (!preview && !('baseDraftId' in input)) fail('baseDraftId is required: the current draft id, or null when there is no draft');
    if ('baseDraftId' in input && input.baseDraftId !== null && typeof input.baseDraftId !== 'string') fail('Invalid baseDraftId');
    if (!preview && (a.draft?.id ?? null) !== input.baseDraftId) fail('draft changed since you read it. Read the application again and apply your changes to the current draft.', 409);
    if (!Array.isArray(input.answers) || input.answers.length > a.questions.length) fail('Invalid answers: give at most one answer per question');
    const base = a.draft;
    const baseStale = Boolean(base) && !isDraftCurrent(p, a);
    const questionIds = new Set(a.questions.map(q => q.id));
    const verified = new Set(p.memories.filter(m => m.status === 'verified').map(m => m.id));
    const claims = researchClaimIds(a.research);
    const bad = { unknownQuestionIds: [], badEvidenceIds: [], badResearchIds: [] };
    const reasons = [];
    const evidence = list => refs(list ?? [], 'evidenceIds').map(ref => {
      const m = findMemory(p, ref);
      if (m?.status === 'verified') return m.id;
      bad.badEvidenceIds.push(ref); reasons.push(`${ref} (${m ? `${m.status}, not confirmed` : 'no such fact'})`);
      return null;
    }).filter(Boolean);
    const research = list => refs(list ?? [], 'researchIds').filter(ref => claims.has(ref) || (bad.badResearchIds.push(ref), false));
    const given = new Map();
    for (const answer of input.answers) {
      only(answer, ['questionId', 'text', 'evidenceIds', 'researchIds']);
      string(answer.questionId, 'questionId', 200);
      if (given.has(answer.questionId)) fail(`Duplicate answer for question ${answer.questionId}`);
      if (typeof answer.text !== 'string' || answer.text.length > 100000) fail(`Invalid answer text for question ${answer.questionId}`);
      if (!questionIds.has(answer.questionId)) { bad.unknownQuestionIds.push(answer.questionId); given.set(answer.questionId, null); continue; }
      given.set(answer.questionId, { questionId: answer.questionId, text: answer.text, evidenceIds: unique(evidence(answer.evidenceIds)), researchIds: research(answer.researchIds) });
    }
    // The letter's citations are checked exactly like an answer's, in the same 422.
    const letterGiven = input.coverLetter === undefined ? null
      : { evidenceIds: unique(evidence(input.coverLetterEvidenceIds)), researchIds: unique(research(input.coverLetterResearchIds)) };
    if (bad.unknownQuestionIds.length || bad.badEvidenceIds.length || bad.badResearchIds.length) {
      const parts = [];
      if (reasons.length) parts.push(`evidence must be confirmed facts: ${reasons.join(', ')}`);
      if (bad.badResearchIds.length) parts.push(`research IDs not in this application's research: ${unique(bad.badResearchIds).join(', ')}`);
      if (bad.unknownQuestionIds.length) parts.push(`unknown question IDs: ${bad.unknownQuestionIds.join(', ')}`);
      fail(`Draft not saved; fix these references: ${parts.join('; ')}.`, 422, { unknownQuestionIds: unique(bad.unknownQuestionIds), badEvidenceIds: unique(bad.badEvidenceIds), badResearchIds: unique(bad.badResearchIds) });
    }
    // Carried-over text keeps its words. It is flagged improve (carried_over) when
    // its base was out of date, and must_fix when a fact it cited is no longer
    // confirmed (evidence_withdrawn), a research claim it cited is no longer in the
    // research (research_withdrawn), or it was written for an earlier role (role_changed).
    const carried = []; const warnings = [];
    const carriedDetail = 'Carried over unchanged from a draft that was out of date. Check it against the current facts, role and research.';
    const roleChanged = Boolean(base) && base.roleRevision !== a.roleRevision;
    const answers = a.questions.map(question => {
      if (given.has(question.id)) return given.get(question.id);
      const prior = base?.answers.find(answer => answer.questionId === question.id);
      if (!prior) return { questionId: question.id, text: '', evidenceIds: [], researchIds: [] };
      const evidenceIds = prior.evidenceIds.filter(ref => verified.has(ref)); const researchIds = prior.researchIds.filter(ref => claims.has(ref));
      if (evidenceIds.length !== prior.evidenceIds.length || researchIds.length !== prior.researchIds.length) warnings.push(`The carried-over answer to ${question.id} cited facts or research that are no longer current; those citations were dropped.`);
      if (prior.text.trim()) {
        const withdrawn = prior.evidenceIds.filter(ref => !verified.has(ref));
        if (baseStale) carried.push({ target: question.id, code: 'carried_over', severity: 'improve', detail: carriedDetail });
        if (withdrawn.length) carried.push({ target: question.id, code: EVIDENCE_WITHDRAWN, severity: 'must_fix', detail: withdrawnDetail(p, withdrawn) });
        const lostResearch = prior.researchIds.filter(ref => !claims.has(ref));
        if (lostResearch.length) carried.push({ target: question.id, code: RESEARCH_WITHDRAWN, severity: 'must_fix', detail: researchWithdrawnDetail(lostResearch) });
        if (roleChanged) carried.push({ target: question.id, code: ROLE_CHANGED, severity: 'must_fix', detail: ROLE_CHANGED_DETAIL });
      }
      return { questionId: question.id, text: prior.text, evidenceIds, researchIds };
    });
    let coverLetter; let letter;
    if (input.coverLetter !== undefined) { coverLetter = string(input.coverLetter, 'coverLetter', 100000, true); letter = letterGiven; }
    else {
      // A carried-over letter keeps its citations under the same rules as a carried-over answer.
      coverLetter = base?.coverLetter ?? '';
      const priorEvidence = base?.coverLetterEvidenceIds ?? []; const priorResearch = base?.coverLetterResearchIds ?? [];
      letter = { evidenceIds: priorEvidence.filter(ref => verified.has(ref)), researchIds: priorResearch.filter(ref => claims.has(ref)) };
      if (letter.evidenceIds.length !== priorEvidence.length || letter.researchIds.length !== priorResearch.length) warnings.push('The carried-over cover letter cited facts or research that are no longer current; those citations were dropped.');
      if (coverLetter.trim()) {
        const withdrawn = priorEvidence.filter(ref => !verified.has(ref));
        if (baseStale) carried.push({ target: 'coverLetter', code: 'carried_over', severity: 'improve', detail: carriedDetail });
        if (withdrawn.length) carried.push({ target: 'coverLetter', code: EVIDENCE_WITHDRAWN, severity: 'must_fix', detail: withdrawnDetail(p, withdrawn, 'the cover letter') });
        const lostResearch = priorResearch.filter(ref => !claims.has(ref));
        if (lostResearch.length) carried.push({ target: 'coverLetter', code: RESEARCH_WITHDRAWN, severity: 'must_fix', detail: researchWithdrawnDetail(lostResearch) });
        if (roleChanged) carried.push({ target: 'coverLetter', code: ROLE_CHANGED, severity: 'must_fix', detail: ROLE_CHANGED_DETAIL });
      }
    }
    const draft = {
      mode: 'host', coverLetter, coverLetterEvidenceIds: letter.evidenceIds, coverLetterResearchIds: letter.researchIds, answers,
      // Draft-level citations are the union of the answers' and the letter's.
      evidenceIds: unique([...answers.flatMap(answer => answer.evidenceIds), ...letter.evidenceIds]), researchIds: unique([...answers.flatMap(answer => answer.researchIds), ...letter.researchIds]),
      missingFacts: textList(input.missingFacts ?? [], 'missingFacts', 100, 2000), warnings, checks: [],
      critique: critique(input.critique, new Set(['coverLetter', 'draft', ...questionIds])), host: string(input.host, 'host', 200, true),
      id: null, brainRevision: p.brainRevision, inputRevision: a.inputRevision, roleRevision: a.roleRevision, researchId: a.research?.id ?? null, createdAt: null, stale: false, humanEdited: false
    };
    draft.checks = [...this.#runChecks(p, a, draft), ...carried, ...researchChecks(a, draft), ...policyChecks(a)];
    return draft;
  }
  // Dry run of saveHostDraft: same validation and checks, no lock, nothing saved.
  // The base is always the current draft; baseDraftId is not compared.
  previewHostDraft(id, appId, input) {
    this.#ready();
    const p = copy(this.#profile(this.#load(), id));
    return this.#buildHostDraft(p, this.#app(p, appId), input, { preview: true });
  }
  saveHostDraft(id, appId, input) {
    return this.#change(id, p => {
      const a = this.#app(p, appId);
      const draft = this.#buildHostDraft(copy(p), copy(a), input, { preview: false });
      draft.id = randomUUID(); draft.createdAt = now();
      retire(a, a.draft); a.draft = draft; reopen(a); a.updatedAt = now();
    });
  }
  restoreDraft(id, appId, previousDraftId) {
    return this.#change(id, p => {
      const a = this.#app(p, appId);
      const index = a.previousDrafts.findIndex(draft => draft.id === previousDraftId);
      if (index < 0) fail('Previous draft not found', 404);
      const [restored] = a.previousDrafts.splice(index, 1);
      retire(a, a.draft);
      if (!restored.stale && !revisionsMatch(p, a, restored)) staleDraft(restored, 'Editorial assessment is stale because this earlier draft was restored after the facts, role or research changed.');
      refreshDerivedChecks(a, restored);
      a.draft = restored; reopen(a); a.updatedAt = now();
    });
  }
  recordApplication(id, appId, input) {
    only(input, ['status', 'eventId', 'expectedDraftId']);
    if (!['reviewed', 'submitted'].includes(input.status)) fail('Invalid application event'); string(input.eventId, 'eventId', 200); string(input.expectedDraftId, 'expectedDraftId', 200);
    return this.#change(id, p => {
      const a = this.#app(p, appId); const duplicate = a.history.find(event => event.eventId === input.eventId);
      if (duplicate) { if (duplicate.status !== input.status || duplicate.draftId !== input.expectedDraftId) fail('Event ID already used', 409); return false; }
      const d = a.draft;
      if (!d || d.id !== input.expectedDraftId || d.stale || !revisionsMatch(p, a, d)) fail('Current nonstale draft required', 409);
      if (d.mode === 'cloud' && !currentCloudResearch(a)) fail('Refresh company research before reviewing or recording submission', 422);
      if (d.mode === 'host' && a.research && a.research.mode !== 'offline' && !researchIsCurrent(a)) fail('Refresh company research before reviewing or recording submission', 422);
      for (const question of a.questions) {
        const answer = d.answers.find(item => item.questionId === question.id);
        if (!answer || !answer.text.trim()) fail('Every required application question needs a nonempty answer', 422);
        if ((question.maxWords && answer.text.trim().split(/\s+/u).filter(Boolean).length > question.maxWords) || (question.maxChars && [...answer.text].length > question.maxChars)) fail('Answer exceeds declared limit', 422);
      }
      // Both events need the blocking checks closed (M10): a verification after the review can add one.
      const blockingChecks = blockingChecksOf(d);
      if (blockingChecks.length) fail(`Fix these before ${input.status === 'reviewed' ? 'marking the draft reviewed' : 'recording the application submitted'}: ${blockingChecks.map(item => `${item.target} (${item.code})`).join(', ')}. Re-save or edit those answers, or remove the failed citations, then review again.`, 422, { blockingChecks });
      const reviewed = a.history.findLast(event => event.status === 'reviewed' && event.draftId === d.id);
      // Before submission, "reviewed" status proves no edit since the review. After
      // it, status stays submitted, so a re-submission needs a review as the latest event.
      const last = a.history.at(-1);
      const ready = a.status === 'submitted' ? last?.status === 'reviewed' && last.draftId === d.id : a.status === 'reviewed';
      if (input.status === 'submitted' && (!reviewed || !ready)) fail('Review this exact draft before recording submitted', 409);
      a.history.push({ eventId: input.eventId, status: input.status, timestamp: now(), draftId: d.id, version: d.id, coverLetter: d.coverLetter, answers: copy(d.answers), evidenceIds: unique([...d.evidenceIds, ...d.answers.flatMap(answer => answer.evidenceIds)]), ...(d.quality === undefined ? {} : { quality: copy(d.quality) }) });
      if (a.status !== 'submitted') a.status = input.status;
      a.updatedAt = now();
      if (input.status === 'reviewed' && !reviewed) {
        const questionText = questionId => a.questions.find(q => q.id === questionId)?.text ?? questionId;
        for (const answer of d.answers) if (answer.text.trim()) p.memories.push({ ...memory({ category: 'application-answer', label: clip(`${a.company}: ${questionText(answer.questionId)}`, MAX_LABEL_LENGTH), content: answer.text, source: { kind: 'application', id: a.id, label: `Reviewed draft ${d.id}` } }), code: nextCode(p) });
      }
    });
  }
}
