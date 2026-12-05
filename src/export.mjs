/**
 * Application export (contract §4): one application as Markdown or plain text, ready to
 * read, keep or paste from. Pure: the caller decides where the string is written.
 */
import { checkDraft, countWords, countChars, DRAFT_CHECK_CODES } from './checks.mjs';
import { AI_POLICY_BANNED_CHECK } from './store.mjs';

const FORMATS = { markdown: '.md', text: '.txt' };
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const asArray = value => (Array.isArray(value) ? value : []);
const str = value => (typeof value === 'string' ? value : '');
const oneLine = value => str(value).replace(/\s+/gu, ' ').trim();
const number = value => value.toLocaleString('en-GB');
const limitOf = value => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);

function badFormat(format) {
  const error = new Error(`Unsupported export format "${String(format)}". Use "markdown" or "text".`);
  error.status = 400;
  return error;
}

function httpUrl(value) {
  try {
    const url = new URL(str(value).trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch { return null; }
}

function countsLine(question, text) {
  const words = countWords(text); const chars = countChars(text);
  const maxWords = limitOf(question.maxWords); const maxChars = limitOf(question.maxChars);
  const part = (count, max, unit) => `${number(count)}${max ? ` / ${number(max)}` : ''} ${unit}${max && count > max ? ' (over limit)' : ''}`;
  return `${part(words, maxWords, 'words')} · ${part(chars, maxChars, 'characters')}`;
}

/** Collects everything to print, independent of format. Missing optional fields simply drop out. */
function collect(profile, application) {
  const app = isObject(application) ? application : {};
  const draft = isObject(app.draft) ? app.draft : null;
  const questions = asArray(app.questions).filter(isObject);
  const company = oneLine(app.company); const role = oneLine(app.role);
  const title = company && role ? `${company} — ${role}` : company || role || 'Application';
  const fields = [];
  if (oneLine(app.deadline)) fields.push(['Deadline', oneLine(app.deadline), null]);
  if (oneLine(app.url)) fields.push(['Job posting', oneLine(app.url), httpUrl(app.url)]);

  const answers = new Map();
  for (const answer of asArray(draft?.answers)) if (isObject(answer) && !answers.has(String(answer.questionId))) answers.set(String(answer.questionId), answer);
  const labels = new Map([['coverLetter', 'Cover letter'], ['draft', 'Draft']]);
  const items = questions.map((question, index) => {
    const id = question.id === undefined || question.id === null ? `q${index + 1}` : String(question.id);
    labels.set(id, `Question ${index + 1}`);
    const text = str(answers.get(id)?.text);
    return { number: index + 1, question: oneLine(question.text) || `Question ${index + 1}`, text: text.trim() ? text.trim() : null, counts: countsLine(question, text) };
  });

  // The store adds checks that cannot be recomputed from the text (an AI-policy ban,
  // carried-over answers, withdrawn evidence, a changed role): keep those from the saved
  // draft, whatever their severity. The ban follows the application's current AI policy
  // when it has one, so it shows even with no draft, and an old ban is dropped once lifted.
  const storeOnly = asArray(draft?.checks).filter(check => isObject(check) && typeof check.code === 'string' && !DRAFT_CHECK_CODES.includes(check.code));
  const policyStatus = isObject(app.aiPolicy) && typeof app.aiPolicy.status === 'string' ? app.aiPolicy.status : null;
  const ban = policyStatus === 'banned' ? (storeOnly.find(check => check.code === AI_POLICY_BANNED_CHECK.code) ?? AI_POLICY_BANNED_CHECK)
    : policyStatus === null ? storeOnly.find(check => check.code === AI_POLICY_BANNED_CHECK.code) ?? null : null;

  const openItems = [];
  const seen = new Set();
  const addCheck = (label, check) => {
    const key = JSON.stringify([check.target ?? null, check.code, oneLine(check.detail)]);
    if (!oneLine(check.detail) || seen.has(key)) return;
    seen.add(key);
    openItems.push(`${label}: ${oneLine(check.detail)}`);
  };
  if (ban) addCheck('AI policy', ban);
  if (!draft) openItems.push('No draft yet.');
  else {
    if (draft.stale === true) openItems.push('This draft is out of date: your facts, the job details or the research changed after it was written. Review it or write a new one.');
    for (const fact of asArray(draft.missingFacts)) if (oneLine(fact)) openItems.push(`Missing fact: ${oneLine(fact)}`);
    // Recomputed rather than read from draft.checks, so the export reflects the current
    // questions, limits and spelling setting even for drafts saved before a change.
    for (const check of checkDraft({ application: app, draft, profile })) {
      if (check.severity === 'must_fix') addCheck(labels.get(check.target) ?? check.target, check);
    }
    for (const check of storeOnly) {
      if (check.code !== AI_POLICY_BANNED_CHECK.code) addCheck(labels.get(String(check.target)) ?? (oneLine(check.target) || 'Draft'), check);
    }
  }

  const research = isObject(app.research) ? app.research : null;
  const sources = new Map();
  for (const source of asArray(research?.sources)) {
    const url = httpUrl(isObject(source) ? source.url : source);
    if (url && !sources.has(url)) sources.set(url, oneLine(source?.title) || url);
  }
  for (const key of ['companyFacts', 'requirements', 'hiringPriorities']) {
    for (const claim of asArray(research?.[key])) for (const raw of asArray(claim?.sourceUrls)) {
      const url = httpUrl(raw);
      if (url && !sources.has(url)) sources.set(url, url);
    }
  }
  const retrieved = /^\d{4}-\d{2}-\d{2}/u.exec(str(research?.retrievedAt))?.[0] ?? null;
  return { title, fields, coverLetter: str(draft?.coverLetter).trim(), items, openItems, sources: [...sources].map(([url, label]) => ({ url, label })), retrieved };
}

// Markdown safety without needless escaping: text stays as written, except that raw HTML
// tags/comments are neutralised (`<` before a letter, `/`, `!` or `?` becomes `&lt;`) and
// links or link definitions with script-capable schemes are broken so they never become
// clickable. Everything else, including `*`, `_` and `#`, is left alone.
const DANGEROUS_SCHEME = '(?:javascript|vbscript|data|file):';
function mdSafe(text) {
  return str(text)
    .replace(/<(?=[A-Za-z/!?])/gu, '&lt;')
    .replace(new RegExp(`\\]\\((?=\\s*<?\\s*${DANGEROUS_SCHEME})`, 'giu'), ']\\(')
    .replace(new RegExp(`^(\\s{0,3})\\[(?=[^\\]\\n]+\\]:\\s*<?\\s*${DANGEROUS_SCHEME})`, 'gimu'), '$1\\[');
}
const mdInline = text => mdSafe(oneLine(text));
const mdLinkText = text => mdInline(text).replace(/[[\]\\]/gu, '\\$&');

function renderMarkdown(data) {
  const out = [`# ${mdInline(data.title)}`];
  if (data.fields.length) out.push('', ...data.fields.map(([label, value, url]) => `- **${label}:** ${url ? `<${url}>` : mdInline(value)}`));
  if (data.coverLetter) out.push('', '## Cover letter', '', mdSafe(data.coverLetter));
  if (data.items.length) {
    out.push('', '## Questions');
    for (const item of data.items) out.push('', `### ${item.number}. ${mdInline(item.question)}`, '', `_${item.counts}_`, '', item.text ? mdSafe(item.text) : '_No answer yet._');
  }
  if (data.openItems.length) out.push('', '## Open items', '', ...data.openItems.map(item => `- ${mdInline(item)}`));
  if (data.sources.length) {
    out.push('', '## Research sources', '');
    if (data.retrieved) out.push(`Researched ${data.retrieved}.`, '');
    out.push(...data.sources.map(source => (source.label === source.url ? `- <${source.url}>` : `- [${mdLinkText(source.label)}](<${source.url}>)`)));
  }
  return `${out.join('\n')}\n`;
}

function renderText(data) {
  const heading = text => [text, '='.repeat(text.length)];
  const out = [data.title, ...data.fields.map(([label, value]) => `${label}: ${value}`)];
  if (data.coverLetter) out.push('', '', ...heading('COVER LETTER'), '', data.coverLetter);
  if (data.items.length) {
    out.push('', '', ...heading('QUESTIONS'));
    for (const item of data.items) out.push('', `${item.number}. ${item.question}`, `(${item.counts})`, '', item.text ?? '(No answer yet.)');
  }
  if (data.openItems.length) out.push('', '', ...heading('OPEN ITEMS'), '', ...data.openItems.map(item => `- ${item}`));
  if (data.sources.length) {
    out.push('', '', ...heading('RESEARCH SOURCES'), '');
    if (data.retrieved) out.push(`Researched ${data.retrieved}.`);
    out.push(...data.sources.map(source => (source.label === source.url ? `- ${source.url}` : `- ${source.label}: ${source.url}`)));
  }
  return `${out.join('\n')}\n`;
}

/**
 * Renders an application: header (company, role, deadline, job URL), cover letter, each
 * question with its answer and word/character counts against limits, open items (no
 * draft, stale draft, missing facts, must-fix checks) and research sources. Empty
 * sections are omitted. Plain text is never hard-wrapped.
 * @param {{ profile?: object, application: object, format?: 'markdown'|'text' }} input
 * @returns {string}
 */
export function exportApplication({ profile, application, format = 'markdown' } = {}) {
  if (!Object.hasOwn(FORMATS, format)) throw badFormat(format);
  const data = collect(profile, application);
  return format === 'markdown' ? renderMarkdown(data) : renderText(data);
}

function slug(value) {
  return str(value).normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/&/gu, ' and ')
    .replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '');
}
function localDate(now) {
  const date = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * A safe file name such as `acme-software-intern-2026-12-05.md`: ASCII letters, digits and
 * hyphens only, at most 80 characters before the date, dated in local time.
 * @param {object} application uses `company` and `role`
 * @param {'markdown'|'text'} [format]
 * @param {Date} [now] export date; defaults to the current time
 * @returns {string}
 */
export function exportFileName(application, format = 'markdown', now = new Date()) {
  if (!Object.hasOwn(FORMATS, format)) throw badFormat(format);
  const app = isObject(application) ? application : {};
  const words = `${slug(app.company)}-${slug(app.role)}`.split('-').filter(Boolean)
    .filter((word, index, all) => index === 0 || word !== all[index - 1]);
  let stem = '';
  for (const word of words) {
    const next = stem ? `${stem}-${word}` : word;
    if (next.length > 80) break;
    stem = next;
  }
  if (!stem && words.length) stem = words[0].slice(0, 80);
  return `${stem || 'application'}-${localDate(now)}${FORMATS[format]}`;
}
