// Pure helpers for the workspace UI: labels, counters, due badges, draft and research
// state, next actions, filters and the rule that merges unsaved edits with changes made
// elsewhere. No DOM, no network and no hidden clock: callers pass `today`/`now`. The
// browser imports this file directly and Node tests import it too.

export const SECTOR_LABELS = Object.freeze({
  tech: 'Technology', finance: 'Finance', consulting: 'Consulting', engineering: 'Engineering', law: 'Law',
  marketing: 'Marketing', 'public-sector': 'Public sector', healthcare: 'Healthcare', research: 'Research',
  creative: 'Creative', other: 'Other'
});
export const SECTORS = Object.freeze(Object.keys(SECTOR_LABELS));
export const STATUS_LABELS = Object.freeze({ draft: 'Draft', reviewed: 'Reviewed', submitted: 'Submitted' });
export const OUTCOME_LABELS = Object.freeze({ none: 'No outcome yet', interview: 'Interview', offer: 'Offer', rejected: 'Rejected', withdrawn: 'Withdrawn' });
export const SPELLING_LABELS = Object.freeze({ auto: 'Auto (match the job)', 'en-GB': 'British English', 'en-US': 'American English' });
export const AI_POLICY_LABELS = Object.freeze({
  unknown: 'AI policy not checked', none_found: 'No AI policy found', allowed: 'AI use allowed',
  conditional: 'AI allowed with conditions', own_draft_first: 'Write your own draft first', banned: 'AI-written applications not allowed'
});
export const AI_POLICY_BANNED_MESSAGE = 'This employer says applications must not be written with AI — write your own answers; use the assistant only for feedback if the policy allows';
export const VERIFICATION_LABELS = Object.freeze({ verified: 'Verified', not_found: 'Excerpt not found', unreachable: 'Unreachable', blocked: 'Blocked', skipped: 'Not checked', unchecked: 'Not checked yet' });
export const SEVERITY_LABELS = Object.freeze({ must_fix: 'Must fix', improve: 'Improve' });
export const CHECK_LABELS = Object.freeze({
  missing_question: 'No answer yet', empty_answer: 'Empty answer', over_word_limit: 'Over the word limit',
  over_char_limit: 'Over the character limit', placeholder_left: 'Placeholder left in',
  behavioral_without_evidence: 'Example without a confirmed fact', under_length: 'Room to say more',
  motivation_without_research: 'Motivation without research', company_not_named: 'Employer not named',
  ai_phrase: 'Sounds generic or AI-written', spelling_variant: 'Spelling differs from your setting',
  repeated_evidence: 'Same example used too often', not_first_person: 'Not in your own voice',
  cover_letter_length: 'Cover letter length', generic_opening: 'Generic opening',
  carried_over: 'Carried over from an older draft', ai_policy_banned: 'Employer bans AI-written applications',
  evidence_withdrawn: 'A fact this answer used was corrected or removed — re-draft it',
  role_changed: 'Written for an earlier version of this role',
  motivation_without_fact: 'No reason from you — say why you want this', relative_date: 'Use a real date',
  research_not_found: "A cited research claim wasn't found on its source page — rewrite that part and remove the citation, or ask the assistant to cite a verified claim",
  research_withdrawn: 'Cites research that is no longer saved for this application — check the text and cite it again',
  research_unverified: 'Cites research not yet confirmed on its source page'
});
// One set of input limits, the same numbers as the store and the MCP tools. The local
// server validates with these and the forms use them for maxlength/max.
export const LIMITS = Object.freeze({
  questions: 100, questionId: 200, questionText: 10000, questionLimit: 100000,
  company: 1000, role: 1000, jobDescription: 100000, location: 4000, url: 4000,
  notes: 10000, policyQuote: 1000, policyUrl: 2000,
  answers: 100, answer: 100000, coverLetter: 100000
});
// The store refuses to mark a draft reviewed while one of these checks is open.
export const REVIEW_BLOCKING_CODES = Object.freeze(['placeholder_left', 'evidence_withdrawn', 'role_changed', 'research_not_found', 'research_withdrawn']);
export const HOST_LABELS = Object.freeze({ claude: 'Claude', chatgpt: 'ChatGPT', codex: 'Codex', other: 'another assistant' });
export const SOURCE_LABELS = Object.freeze({
  cv: 'CV', chat: 'Chat', document: 'Document', interview: 'Interview', user: 'Added by you', manual: 'Added by you',
  application: 'Application answer', demo: 'Synthetic demo'
});
export const MEMORY_STATUS_LABELS = Object.freeze({ pending: 'To confirm', verified: 'Confirmed', superseded: 'Replaced', rejected: 'Rejected' });

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const list = value => (Array.isArray(value) ? value : []);
const str = value => (typeof value === 'string' ? value : '');
const humanise = code => {
  const text = String(code ?? '').replace(/[_-]+/g, ' ').trim();
  return text ? text[0].toUpperCase() + text.slice(1) : 'Check';
};
const plural = (n, word, many = word + 's') => `${n} ${n === 1 ? word : many}`;

export const checkLabel = code => CHECK_LABELS[code] ?? humanise(code);
export const verificationLabel = status => VERIFICATION_LABELS[status] ?? humanise(status);
export const sourceLabel = kind => SOURCE_LABELS[kind || 'manual'] ?? humanise(kind);
export const sectorLabel = sector => SECTOR_LABELS[sector] ?? humanise(sector);

// ---------------------------------------------------------------------------
// Counters (the same definitions as src/checks.mjs)
// ---------------------------------------------------------------------------

export function countWords(text) {
  return typeof text === 'string' ? text.trim().split(/\s+/u).filter(Boolean).length : 0;
}
export function countChars(text) {
  if (typeof text !== 'string') return 0;
  let count = 0;
  for (const _ of text) count++;
  return count;
}
const limit = value => (Number.isSafeInteger(value) && value > 0 ? value : null);

// Counts against optional limits. `over` is true when any limit is exceeded.
export function counterInfo(text, { maxWords = null, maxChars = null } = {}) {
  const words = countWords(text); const chars = countChars(text);
  const w = limit(maxWords); const c = limit(maxChars);
  const overWords = w && words > w ? words - w : 0;
  const overChars = c && chars > c ? chars - c : 0;
  return { words, chars, maxWords: w, maxChars: c, overWords, overChars, over: Boolean(overWords || overChars), empty: !str(text).trim() };
}
// "120 / 200 words · 640 characters", then any overrun spelt out (never colour alone).
export function counterText(info) {
  const part = (n, max, unit) => `${n.toLocaleString('en-GB')}${max ? ` / ${max.toLocaleString('en-GB')}` : ''} ${unit}`;
  const parts = [part(info.words, info.maxWords, 'words'), part(info.chars, info.maxChars, 'characters')];
  if (info.overWords) parts.push(`${plural(info.overWords, 'word')} over the limit`);
  if (info.overChars) parts.push(`${plural(info.overChars, 'character')} over the limit`);
  return parts.join(' · ');
}

// ---------------------------------------------------------------------------
// Dates and deadlines
// ---------------------------------------------------------------------------

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const pad = n => String(n).padStart(2, '0');
// The local calendar date of a Date as YYYY-MM-DD.
export function localDate(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
const dayNumber = value => {
  if (typeof value !== 'string' || !DATE_ONLY.test(value)) return null;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.round(ms / 86400000) : null;
};
// Whole days from `today` to `deadline` (both YYYY-MM-DD); null when either is missing.
export function daysUntil(deadline, today) {
  const a = dayNumber(deadline); const b = dayNumber(today);
  return a === null || b === null ? null : a - b;
}
const SHORT_DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
// "12 Dec 2026" for a YYYY-MM-DD value, '' otherwise.
export function formatDate(value) {
  return dayNumber(value) === null ? '' : SHORT_DATE.format(new Date(`${value}T00:00:00Z`));
}
const DATE_TIME = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export function formatDateTime(iso) {
  const ms = Date.parse(iso ?? '');
  return Number.isFinite(ms) ? DATE_TIME.format(new Date(ms)) : '';
}
// "14:05" (local time, 24-hour) for an ISO timestamp, '' otherwise.
export function formatTime(iso) {
  const ms = Date.parse(iso ?? '');
  if (!Number.isFinite(ms)) return '';
  const date = new Date(ms);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// Due badge for an application deadline. Levels: overdue, urgent (0-3 days), soon
// (4-7 days), later, and done (submitted or closed: the date is shown without urgency).
export function dueBadge(deadline, { today, closed = false } = {}) {
  const days = daysUntil(deadline, today);
  if (days === null) return null;
  const date = formatDate(deadline);
  if (closed) return { level: 'done', days, text: `Deadline ${date}` };
  if (days < 0) return { level: 'overdue', days, text: `Overdue by ${plural(-days, 'day')}` };
  if (days === 0) return { level: 'urgent', days, text: 'Due today' };
  if (days === 1) return { level: 'urgent', days, text: 'Due tomorrow' };
  if (days <= 3) return { level: 'urgent', days, text: `Due in ${days} days` };
  if (days <= 7) return { level: 'soon', days, text: `Due in ${days} days` };
  return { level: 'later', days, text: `Due ${date}` };
}

// ---------------------------------------------------------------------------
// Applications: filters, sorting, draft and research state
// ---------------------------------------------------------------------------

export const isSubmitted = app => app?.status === 'submitted';
// Active: not yet submitted and not closed by a rejection or withdrawal.
export const isActive = app => !isSubmitted(app) && !['rejected', 'withdrawn'].includes(app?.outcome);
const isClosed = app => isSubmitted(app) || ['rejected', 'withdrawn', 'offer'].includes(app?.outcome);

export function filterApplications(apps, filter = 'active') {
  const all = list(apps);
  if (filter === 'submitted') return all.filter(isSubmitted);
  if (filter === 'all') return all;
  return all.filter(isActive);
}
// Earliest deadline first; blank deadlines last; ties by most recently updated.
export function sortByDeadline(apps) {
  return [...list(apps)].sort((a, b) => {
    const da = dayNumber(a?.deadline); const db = dayNumber(b?.deadline);
    if (da !== db) { if (da === null) return 1; if (db === null) return -1; return da - db; }
    return str(b?.updatedAt).localeCompare(str(a?.updatedAt)) || str(a?.company).localeCompare(str(b?.company));
  });
}

// A draft is out of date when the store marked it stale or its revisions no longer match.
export function draftIsStale(profile, app) {
  const d = app?.draft;
  if (!d) return false;
  return d.stale === true || d.brainRevision !== profile?.brainRevision || d.inputRevision !== app.inputRevision || (d.researchId ?? null) !== (app.research?.id ?? null);
}

// The checks to show for a draft. Host drafts carry the store's checks. Older offline and
// cloud drafts have none, so the mechanical must-fix checks are derived here.
export function draftChecks(app) {
  const d = app?.draft;
  if (!d) return [];
  if (Array.isArray(d.checks)) return d.checks.filter(isObject);
  const checks = [];
  for (const q of list(app.questions)) {
    const answer = list(d.answers).find(a => a?.questionId === q.id);
    if (!answer) { checks.push({ target: q.id, code: 'missing_question', severity: 'must_fix', detail: 'No answer for this question yet.' }); continue; }
    const info = counterInfo(answer.text, q);
    if (info.empty) { checks.push({ target: q.id, code: 'empty_answer', severity: 'must_fix', detail: 'This answer is empty.' }); continue; }
    if (info.overWords) checks.push({ target: q.id, code: 'over_word_limit', severity: 'must_fix', detail: `${plural(info.words, 'word')}; the limit is ${info.maxWords}. Cut at least ${info.overWords}.` });
    if (info.overChars) checks.push({ target: q.id, code: 'over_char_limit', severity: 'must_fix', detail: `${plural(info.chars, 'character')}; the limit is ${info.maxChars}. Cut at least ${info.overChars}.` });
  }
  return checks;
}
export function checkCounts(checks) {
  let mustFix = 0; let improve = 0;
  for (const c of list(checks)) { if (c?.severity === 'must_fix') mustFix++; else if (c?.severity === 'improve') improve++; }
  return { mustFix, improve };
}
export const checksFor = (checks, target) => list(checks).filter(c => c?.target === target);
// The open checks that stop the draft being marked reviewed.
export const reviewBlockers = app => draftChecks(app).filter(c => REVIEW_BLOCKING_CODES.includes(c?.code));
// "Cover letter", "Question 2" or "Whole draft" for a check target.
export function targetLabel(app, target) {
  if (target === 'coverLetter') return 'Cover letter';
  if (target === 'draft') return 'Whole draft';
  const index = list(app?.questions).findIndex(q => q?.id === target);
  return index < 0 ? 'A removed question' : `Question ${index + 1}`;
}
// "Cover letter (placeholder left in); Question 2 (written for an earlier version of this
// role)": the answers to fix, from draft checks or the store's blockingChecks.
export function blockerList(app, checks) {
  const seen = new Set();
  return list(checks).filter(c => { const key = `${c?.target}|${c?.code}`; if (seen.has(key)) return false; seen.add(key); return true; })
    .map(c => { const label = checkLabel(c.code); return `${targetLabel(app, c.target)} (${label.charAt(0).toLowerCase()}${label.slice(1)})`; }).join('; ');
}
// What the page and a refused review say: the answers to fix and, when research blocks,
// where the Remove citation control is.
export function blockerMessage(app, checks) {
  const research = list(checks).some(c => c?.code === 'research_not_found' || c?.code === 'research_withdrawn');
  return `Fix these first: ${blockerList(app, checks)}.${research ? ' To remove a citation, open its chip under that answer and choose Remove citation.' : ''}`;
}
// Who wrote a draft version: the assistant, in-app AI or the offline template.
export function draftWriter(d) {
  if (d?.mode === 'host') return HOST_LABELS[d.host] ?? (str(d.host) || 'Claude or ChatGPT');
  return d?.mode === 'cloud' ? 'in-app AI' : 'the offline template';
}
// "Claude" or "Claude, then edited by you": the author named when marking it reviewed.
export const draftAuthor = d => (d?.humanEdited ? `${draftWriter(d)}, then edited by you` : draftWriter(d));

// Forgetting a fact clears drafts only if a draft could have cited it: one that was ever
// confirmed (the store's rule). Pending and rejected facts never reach a draft.
export const forgetClearsDrafts = m => m?.status === 'verified' || m?.status === 'superseded' || Boolean(m?.confirmedAt);
// "<data folder>/exports/" with the data folder's own separator.
export function exportsFolder(dataDir) {
  const dir = str(dataDir).replace(/[\\/]+$/, '');
  if (!dir) return 'the exports folder in your data folder';
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
  return `${dir}${sep}exports${sep}`;
}

// ---------------------------------------------------------------------------
// Changed fields: forms send only what the student changed
// ---------------------------------------------------------------------------

// The value a form control saves: trimmed, with textarea line endings as LF.
export const normaliseText = value => String(value ?? '').replace(/\r\n?/g, '\n').trim();
// Links compare by their parsed form, so "https://a.example" equals "https://a.example/".
export function normaliseUrl(value) {
  const text = normaliseText(value);
  if (!text) return '';
  try { return new URL(text).href; } catch { return text; }
}
const limitValue = value => (value === '' || value === undefined || value === null ? null : Number(value));
export const normaliseQuestions = questions => list(questions).map(q => ({ id: String(q?.id ?? ''), text: normaliseText(q?.text), maxWords: limitValue(q?.maxWords), maxChars: limitValue(q?.maxChars) }));
const URL_FIELDS = new Set(['url', 'companyUrl']);
const dateOf = value => /^\d{4}-\d{2}-\d{2}/.exec(str(value))?.[0] ?? '';
// The fields in `values` that differ from the saved application after normalisation,
// as the values to send. An unchanged field is left out, so saving one field never
// rewrites another (a role field rewritten with the same text would discard research).
export function changedApplicationFields(saved, values) {
  const changed = {};
  for (const [key, value] of Object.entries(values ?? {})) {
    if (key === 'questions') {
      if (JSON.stringify(normaliseQuestions(value)) !== JSON.stringify(normaliseQuestions(saved?.questions))) changed.questions = value;
    } else if (key === 'aiPolicy') {
      const policy = policyChange(saved?.aiPolicy, value);
      if (policy) changed.aiPolicy = policy;
    } else {
      const same = URL_FIELDS.has(key) ? normaliseUrl(value) === normaliseUrl(saved?.[key]) : normaliseText(value) === normaliseText(saved?.[key]);
      if (!same) changed[key] = normaliseText(value);
    }
  }
  return changed;
}
// The AI policy is saved as one object: null when nothing changed, else the saved policy
// with only the changed parts replaced (an unchanged check date keeps its full timestamp).
function policyChange(saved = {}, value = {}) {
  const policy = { status: str(saved?.status) || 'unknown', quote: str(saved?.quote), url: str(saved?.url), checkedAt: str(saved?.checkedAt) };
  let changed = false;
  if (str(value.status) !== policy.status) { policy.status = str(value.status); changed = true; }
  if (normaliseText(value.quote) !== normaliseText(policy.quote)) { policy.quote = normaliseText(value.quote); changed = true; }
  const keepsPosting = policy.url === POLICY_POSTING && normaliseText(value.url) === '';
  if (!keepsPosting && normaliseUrl(value.url) !== normaliseUrl(policy.url)) { policy.url = normaliseText(value.url); changed = true; }
  if (dateOf(value.checkedAt) !== dateOf(policy.checkedAt)) { policy.checkedAt = dateOf(value.checkedAt); changed = true; }
  return changed ? policy : null;
}
// AI policy: what was found, and where and when, so "none found" never reads as a guarantee.
// The url may be the literal 'posting' (the saved job description).
export const POLICY_POSTING = 'posting';
export const policyCheckedOn = policy => { const day = dateOf(policy?.checkedAt); return day ? formatDate(day) : ''; };
export function policySummary(policy) {
  const status = str(policy?.status) || 'unknown';
  if (status === 'none_found') { const on = policyCheckedOn(policy); return `No AI policy found on the pages checked${on ? ` on ${on}` : ''}`; }
  return AI_POLICY_LABELS[status] ?? humanise(status);
}
// The question rows a form shows: the saved questions minus the ones the student
// removed, then the rows they added. Recomputed on every render, so a list changed
// elsewhere keeps the student's additions and removals.
export function questionRowIds(questions, rows) {
  const removed = new Set(list(rows?.removed));
  const saved = list(questions).map(q => q?.id).filter(id => !removed.has(id));
  return [...saved, ...list(rows?.added).filter(id => !removed.has(id) && !saved.includes(id))];
}

// none | stale | needs_work | ready, with a label for badges.
export function draftState(profile, app) {
  if (!app?.draft) return { state: 'none', mustFix: 0, improve: 0, label: 'No draft' };
  const { mustFix, improve } = checkCounts(draftChecks(app));
  if (draftIsStale(profile, app)) return { state: 'stale', mustFix, improve, label: 'Draft out of date' };
  if (mustFix) return { state: 'needs_work', mustFix, improve, label: `Needs work · ${mustFix} must fix` };
  return { state: 'ready', mustFix, improve, label: 'Draft ready to review' };
}

const CLAIM_KEYS = ['companyFacts', 'requirements', 'hiringPriorities'];
export const researchClaims = research => CLAIM_KEYS.flatMap(key => list(research?.[key]).filter(isObject));
const HOST_MAX_AGE_MS = 30 * 86400000;
const CLOUD_MAX_AGE_MS = 7 * 86400000;
export function researchIsCurrent(app, nowMs) {
  const r = app?.research;
  if (!r) return false;
  const age = nowMs - Date.parse(r.retrievedAt ?? '');
  if (!Number.isFinite(age)) return false;
  if (r.mode === 'host') return r.roleRevision === app.roleRevision && age <= HOST_MAX_AGE_MS;
  if (r.mode === 'cloud') return r.status === 'researched' && r.inputRevision === app.inputRevision && age <= CLOUD_MAX_AGE_MS;
  return false;
}
// none | researched | incomplete | outdated, plus how many sourced claims were verified.
export function researchState(app, nowMs) {
  const r = app?.research;
  if (!r || r.mode === 'offline') return { state: 'none', verified: 0, total: 0, label: 'Not researched' };
  const sourced = researchClaims(r).filter(c => list(c.sourceUrls).length);
  const verified = sourced.filter(c => c.verification?.status === 'verified').length;
  const total = sourced.length;
  const tally = r.mode === 'host' && total ? ` · ${verified}/${total} verified` : '';
  if (!researchIsCurrent(app, nowMs)) return { state: 'outdated', verified, total, label: `Research out of date${tally}` };
  if (r.status === 'researched') return { state: 'researched', verified, total, label: `Researched${tally}` };
  return { state: 'incomplete', verified, total, label: `Research incomplete${tally}` };
}
// How a cited research claim stands, for its citation chip: a short label that says it in
// words (never colour alone), a badge kind, and for a skipped check its reason, in full and
// shortened for the chip. `claim` is undefined when the cited id is no longer in the research.
const CITATION_STATUS = {
  verified: { label: 'Verified', kind: 'verified', icon: '✓' },
  not_found: { label: 'Not found on the page', kind: 'stale', icon: '✗', mustFix: true },
  unchecked: { label: 'Not checked yet', kind: 'neutral', icon: '…' },
  unreachable: { label: "Couldn't be fetched", kind: 'pending', icon: '!' },
  blocked: { label: "Couldn't be fetched", kind: 'pending', icon: '!' },
  skipped: { label: 'Skipped', kind: 'neutral', icon: '–' }
};
export function shortReason(detail, max = 48) {
  let text = str(detail).trim().replace(/^not checked:\s*/i, '');
  text = text.split(/,\s+so\b|\.\s|\.$/)[0].trim();
  if (text.length > max) text = `${text.slice(0, max - 1).trimEnd()}…`;
  return text ? text[0].toLowerCase() + text.slice(1) : '';
}
export function citationStatus(claim) {
  if (!claim) return { key: 'missing', label: 'No longer in the research', kind: 'stale', icon: '✗', mustFix: true, reason: '', short: 'No longer in the research' };
  if (claim.inference === true) return { key: 'inferred', label: 'Inferred', kind: 'neutral', icon: '~', mustFix: false, reason: '', short: 'Inferred' };
  const key = str(claim.verification?.status) || 'unchecked';
  const known = CITATION_STATUS[key] ?? { label: humanise(key), kind: 'neutral', icon: '?' };
  const reason = key === 'skipped' ? str(claim.verification?.detail).trim() : '';
  return { key, mustFix: false, ...known, reason, short: reason ? `${known.label}: ${shortReason(reason)}` : known.label };
}
// A citation the student can remove in the app: anything not confirmed on its page
// (not found, not checked yet, couldn't be fetched, skipped, or gone from the research).
export const citationRemovable = claim => !['verified', 'inferred'].includes(citationStatus(claim).key);
// The draft edit that removes one research citation from an answer or the cover letter,
// keeping `text` (what the student sees there) and the target's other citations.
export function citationRemoval(draft, target, claimId, text) {
  if (target === 'coverLetter') return { coverLetter: text, coverLetterResearchIds: list(draft?.coverLetterResearchIds).filter(id => id !== claimId) };
  const answer = list(draft?.answers).find(a => a?.questionId === target);
  return { answers: [{ questionId: target, text, researchIds: list(answer?.researchIds).filter(id => id !== claimId) }] };
}
// Source links for a claim. The literal 'posting' means the saved job description.
export function claimSources(claim) {
  return list(claim?.sourceUrls).map(url => (url === 'posting' ? { url: null, label: 'Saved job posting' } : { url, label: url }));
}

// ---------------------------------------------------------------------------
// Facts
// ---------------------------------------------------------------------------

export const memoryKind = memory => str(memory?.source?.kind) || 'manual';
export function factFilterOptions(memories) {
  const sources = new Set(); const categories = new Set();
  for (const m of list(memories)) { sources.add(memoryKind(m)); if (str(m?.category)) categories.add(m.category); }
  return { sources: [...sources].sort(), categories: [...categories].sort((a, b) => a.localeCompare(b)) };
}
// Filters by source kind, category and a case-insensitive search over code, label and content.
export function filterFacts(memories, { source = 'all', category = 'all', query = '' } = {}) {
  const terms = str(query).toLowerCase().split(/\s+/u).filter(Boolean);
  return list(memories).filter(m => {
    if (source !== 'all' && memoryKind(m) !== source) return false;
    if (category !== 'all' && m?.category !== category) return false;
    if (!terms.length) return true;
    const haystack = `${str(m?.code)} ${str(m?.label)} ${str(m?.content)} ${str(m?.category)}`.toLowerCase();
    return terms.every(term => haystack.includes(term));
  });
}
// Memory lookup by UUID or code, as the store accepts.
export function findFact(memories, ref) {
  const value = str(ref).trim();
  if (!value) return null;
  const code = /^f\d+$/i.test(value) ? value.toUpperCase() : null;
  return list(memories).find(m => m?.id === value || (code && m?.code === code)) ?? null;
}

// ---------------------------------------------------------------------------
// Overview: next actions
// ---------------------------------------------------------------------------

// The next useful things to do, most urgent first. Each is { kind, text, href, level }.
export function nextActions(profile, { today, nowMs } = {}) {
  if (!profile) return [];
  const actions = [];
  const pending = list(profile.memories).filter(m => m?.status === 'pending').length;
  if (pending) actions.push({ kind: 'pending_facts', level: 'pending', href: '#brain', text: `Confirm ${plural(pending, 'proposed fact')} so drafts can use ${pending === 1 ? 'it' : 'them'}` });
  for (const app of sortByDeadline(list(profile.applications).filter(isActive))) {
    const due = dueBadge(app.deadline, { today });
    if (due && (due.level === 'overdue' || due.level === 'urgent' || due.level === 'soon')) {
      actions.push({ kind: 'due', level: due.level === 'soon' ? 'soon' : 'urgent', href: `#applications/${encodeURIComponent(app.id)}`, text: `${app.company} — ${app.role}: ${due.text.toLowerCase()}` });
    }
  }
  for (const app of list(profile.applications).filter(isActive)) {
    const ds = draftState(profile, app);
    const href = `#applications/${encodeURIComponent(app.id)}`;
    if (ds.state === 'needs_work') actions.push({ kind: 'must_fix', level: 'urgent', href, text: `Fix ${plural(ds.mustFix, 'must-fix check')} in the ${app.company} draft` });
    if (ds.state === 'stale') actions.push({ kind: 'stale', level: 'soon', href, text: `The ${app.company} draft is out of date — your facts, the job or the research changed` });
    const rs = researchState(app, nowMs);
    if (rs.state === 'outdated' && app.research?.mode === 'host') actions.push({ kind: 'research', level: 'soon', href, text: `Research for ${app.company} is out of date — ask Claude or ChatGPT to research it again` });
  }
  if (!list(profile.writingSamples).length) actions.push({ kind: 'writing_sample', level: 'info', href: '#voice', text: 'No writing sample yet — add one so drafts sound like you' });
  return actions;
}

// ---------------------------------------------------------------------------
// Live updates: merging unsaved edits with changes made elsewhere
// ---------------------------------------------------------------------------

// One field. `base` is the saved value when the student started editing, `mine` their
// unsaved text and `theirs` the value now saved (by Claude, ChatGPT or another window).
//   clean    — mine equals theirs: nothing left to keep.
//   keep     — theirs is unchanged since editing began: keep mine quietly.
//   conflict — both changed: keep mine and warn that it was updated elsewhere.
export function mergeField({ base, mine, theirs }) {
  if (mine === theirs) return 'clean';
  if (theirs === base) return 'keep';
  return 'conflict';
}
// Applies mergeField to every unsaved edit. `theirs` maps key -> current saved value, or
// undefined when that field no longer exists (dropped).
export function mergeEdits(edits, theirs) {
  const result = { keep: [], conflicts: [], clean: [], dropped: [] };
  for (const [key, edit] of edits) {
    const value = theirs.get(key);
    if (value === undefined) { result.dropped.push(key); continue; }
    const outcome = mergeField({ base: edit.base, mine: edit.value, theirs: value });
    if (outcome === 'clean') result.clean.push(key);
    else { result.keep.push(key); if (outcome === 'conflict') result.conflicts.push(key); }
  }
  return result;
}
// True when the server's profile revision moved on from the one on screen.
export const revisionChanged = (local, remote) => Boolean(local && remote) && remote.revision !== local.revision;

// ---------------------------------------------------------------------------
// Navigation and profiles
// ---------------------------------------------------------------------------

export const VIEWS = Object.freeze(['overview', 'applications', 'brain', 'voice', 'interview', 'settings']);
// "#applications/<id>" -> { view: 'applications', id }. Old links to #opportunities open
// the new-application form.
export function parseHash(hash) {
  const [rawView = '', rawId = ''] = str(hash).replace(/^#/, '').split('/');
  let id = '';
  try { id = decodeURIComponent(rawId); } catch { id = ''; }
  if (rawView === 'opportunities') return { view: 'applications', id: '', newApplication: true };
  return { view: VIEWS.includes(rawView) ? rawView : 'overview', id };
}
// The profile to show first: the active one (what Claude/ChatGPT use), else the one last
// chosen in this browser, else the only real profile, else none.
export function defaultProfileId(profiles, stored) {
  const all = list(profiles);
  const active = all.find(p => p?.active);
  if (active) return active.id;
  if (stored && all.some(p => p?.id === stored)) return stored;
  const real = all.filter(p => !p?.isDemo);
  return real.length === 1 ? real[0].id : null;
}
// Filename from a Content-Disposition header; null when absent or unsafe.
export function dispositionFileName(header) {
  const match = /filename="([^"\\/]+)"/i.exec(str(header));
  return match && /^[\w.-]+$/.test(match[1]) ? match[1] : null;
}
