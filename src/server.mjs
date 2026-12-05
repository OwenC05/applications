import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SECTORS } from './store.mjs';
import { parseCv } from './cv.mjs';
import { exportApplication, exportFileName } from './export.mjs';
import { openStore } from './open-store.mjs';
import { LEGACY_DATA_DIR, resolvePort } from './paths.mjs';
import { getInterviewQuestions, getInterviewProgress, getNextQuestion } from './interview.mjs';
import { createAI } from './ai.mjs';
import { LIMITS, normaliseQuestions, normaliseText, normaliseUrl } from '../public/logic.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = resolve(ROOT, 'public');
const INDEX = resolve(PUBLIC, 'index.html');
// Big enough for an application at every limit (100 questions of 10,000 characters
// plus the job description); draft edits send only the answers that changed.
const MAX_BODY = 4 * 1024 * 1024;
// The served page carries the session token; /api/status never does.
const TOKEN_META = '<meta name="copilot-token" content="">';
export { LIMITS };
const VERSION = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')).version;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
function fail(status, message) { throw Object.assign(new Error(message), { status }); }
function text(value, name, max = 20000, required = true) {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail(400, name + ' must be valid text (maximum ' + max + ' characters).');
  return value.trim();
}
function sectors(value) {
  if (!Array.isArray(value) || !value.length || value.some(v => !SECTORS.includes(v))) fail(400, 'Choose one or more sectors: ' + SECTORS.join(', ') + '.');
  return [...new Set(value)];
}
// The MCP tools' rule: empty, or http(s):// followed by text without spaces. Kept as
// typed (trimmed), so a link saved here and one saved from chat compare equal. Nothing
// is fetched from these links here; in-app research checks the employer domain itself.
const URL_PATTERN = /^https?:\/\/\S+$/i;
function httpUrl(value, name, max = LIMITS.url) {
  if (value === undefined || value === null || value === '') return '';
  const url = text(value, name, max, false);
  if (url && !URL_PATTERN.test(url)) fail(400, name + ' must be a link starting with http:// or https://, without spaces.');
  return url;
}
function questions(value = []) {
  if (!Array.isArray(value) || value.length > LIMITS.questions) fail(400, 'Supply at most ' + LIMITS.questions + ' application questions.');
  const seen = new Set();
  return value.map((q, index) => {
    if (!q || typeof q !== 'object' || Array.isArray(q)) fail(400, 'Question ' + (index + 1) + ' must be an object.');
    const id = text(q.id || 'question-' + (index + 1), 'Question ID', LIMITS.questionId);
    if (seen.has(id)) fail(400, 'Question IDs must be unique.'); seen.add(id);
    const result = { id, text: text(q.text, 'Question', LIMITS.questionText), maxWords: null, maxChars: null };
    for (const key of ['maxWords', 'maxChars']) {
      if (q[key] !== null && q[key] !== undefined && q[key] !== '') {
        if (!Number.isInteger(q[key]) || q[key] < 1 || q[key] > LIMITS.questionLimit) fail(400, 'Question limits must be whole numbers from 1 to ' + LIMITS.questionLimit + '.');
        result[key] = q[key];
      }
    }
    return result;
  });
}
function applicationInput(input, partial = false) {
  const result = {};
  for (const [key, max] of [['company', LIMITS.company], ['role', LIMITS.role], ['jobDescription', LIMITS.jobDescription], ['location', LIMITS.location]]) {
    if (!partial || key in input) result[key] = text(input[key], key, max, key !== 'location');
  }
  if (!partial || 'sector' in input) {
    if (!SECTORS.includes(input.sector)) fail(400, 'Application sector must be one of: ' + SECTORS.join(', ') + '.');
    result.sector = input.sector;
  }
  for (const key of ['url', 'companyUrl']) if (!partial || key in input) result[key] = httpUrl(input[key], key);
  if (!partial || 'questions' in input) result.questions = questions(input.questions);
  // Tracking fields: optional on create, and changing them never stales research or drafts.
  // The store checks their formats (YYYY-MM-DD deadline, known outcome, policy status).
  if ('deadline' in input) {
    if (typeof input.deadline !== 'string' || input.deadline.length > 10) fail(400, 'Deadline must be a date (YYYY-MM-DD) or empty.');
    result.deadline = input.deadline.trim();
  }
  if ('notes' in input) result.notes = text(input.notes ?? '', 'Notes', LIMITS.notes, false);
  if ('outcome' in input) {
    if (typeof input.outcome !== 'string') fail(400, 'Outcome must be one of: none, interview, offer, rejected, withdrawn.');
    result.outcome = input.outcome;
  }
  if ('aiPolicy' in input) result.aiPolicy = aiPolicyInput(input.aiPolicy);
  return result;
}
// A field equal to the saved value once normalised as the form normalises it (trimmed,
// LF line endings, links by their parsed form) is not a change. Dropping it means a
// role field resent unchanged never discards the research.
const SAME = { questions: (a, b) => JSON.stringify(normaliseQuestions(a)) === JSON.stringify(normaliseQuestions(b)), url: (a, b) => normaliseUrl(a) === normaliseUrl(b), companyUrl: (a, b) => normaliseUrl(a) === normaliseUrl(b) };
function dropUnchanged(patch, saved) {
  for (const key of ['company', 'role', 'sector', 'location', 'url', 'companyUrl', 'jobDescription', 'questions', 'deadline', 'notes']) {
    if (key in patch && (SAME[key] ?? ((a, b) => normaliseText(a) === normaliseText(b)))(patch[key], saved[key])) delete patch[key];
  }
  return patch;
}
function aiPolicyInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, 'AI policy must be an object with a status.');
  const policy = { status: typeof value.status === 'string' ? value.status : '' };
  policy.quote = text(value.quote ?? '', 'AI policy quote', LIMITS.policyQuote, false);
  // 'posting' marks a policy found in the saved job description; the store decides whether it accepts it.
  policy.url = value.url === 'posting' ? 'posting' : httpUrl(value.url, 'AI policy URL', LIMITS.policyUrl);
  if (value.checkedAt !== undefined && value.checkedAt !== '') {
    if (typeof value.checkedAt !== 'string' || value.checkedAt.length > 40) fail(400, 'AI policy check date must be YYYY-MM-DD.');
    policy.checkedAt = value.checkedAt.trim();
  } else policy.checkedAt = '';
  return policy;
}
const SOURCE_KINDS = ['cv', 'document', 'user'];
function factItems(value) {
  if (!Array.isArray(value) || !value.length || value.length > 100) fail(400, 'Add between 1 and 100 facts at a time.');
  return value.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) fail(400, 'Fact ' + (index + 1) + ' must be an object.');
    return { category: text(item.category || 'experience', 'Fact ' + (index + 1) + ' category', 100), label: text(item.label, 'Fact ' + (index + 1) + ' label', 300), content: text(item.content, 'Fact ' + (index + 1) + ' text', 20000) };
  });
}
function reviewDecisions(value) {
  if (!Array.isArray(value) || !value.length || value.length > 200) fail(400, 'Review between 1 and 200 facts at a time.');
  return value.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) fail(400, 'Decision ' + (index + 1) + ' must be an object.');
    if (!['confirm', 'reject'].includes(item.action)) fail(400, 'Decision ' + (index + 1) + ': choose confirm or reject.');
    const decision = { memoryId: text(item.memoryId, 'Fact ID', 200), action: item.action };
    if ('content' in item && item.content !== undefined) decision.content = text(item.content, 'Fact text', 20000);
    return decision;
  });
}
// A download response (application export). The filename comes from exportFileName,
// which allows only ASCII letters, digits and hyphens before the extension.
class Download { constructor(body, filename, type) { this.body = body; this.filename = filename; this.type = type; } }
async function readJson(req) {
  if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) fail(415, 'Use application/json.');
  if (Number(req.headers['content-length'] || 0) > MAX_BODY) { req.resume(); fail(413, 'Request is too large.'); }
  const chunks = []; let size = 0; let oversized = false;
  await new Promise((ok, reject) => {
    req.on('data', chunk => { size += chunk.length; if (size > MAX_BODY) oversized = true; if (!oversized) chunks.push(chunk); });
    req.on('end', ok); req.on('error', reject);
  });
  if (oversized) fail(413, 'Request is too large.');
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { fail(400, 'Invalid JSON.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Expected a JSON object.');
  return body;
}
function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}
function safeError(error, apiKey) {
  let message = error?.message || 'Request failed.';
  if (apiKey) message = message.split(apiKey).join('[redacted]');
  return message.replace(/sk-[A-Za-z0-9_-]+/g, '[redacted]').slice(0, 800);
}
function findApplication(profile, id) {
  const app = profile.applications.find(item => item.id === id);
  if (!app) fail(404, 'Application not found in this profile.');
  return app;
}

// The data folder comes from openStore (COPILOT_DATA_DIR, else the per-user folder,
// copying legacy .data/ once); an explicit `directory` wins.
// With idleExitMs, onIdle runs once no request has arrived (and none is running) for
// that long. An open workspace page polls every few seconds, which keeps the app up.
// `idleTimers` ({ setTimeout, clearTimeout }) exists so tests can fire the timer themselves,
// and `openStore` so they can stub what the store reports (such as legacySkipped).
export function createAppServer({ directory, ai, apiKey = process.env.OPENAI_API_KEY || '', model = process.env.OPENAI_MODEL || 'gpt-6-astra', checkDraft, idleExitMs = 0, onIdle, idleTimers = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout }, openStore: open = openStore } = {}) {
  const opened = open({ directory, checkDraft });
  const { store, dataDir, migrated } = opened;
  const legacySkipped = legacySkippedNotice(opened.legacySkipped);
  const provider = ai || createAI({ apiKey, model });
  const token = randomBytes(32).toString('hex');
  const busy = new Set();
  let closed = false;
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    try {
      const port = server.address()?.port;
      const hosts = new Set(['127.0.0.1:' + port, 'localhost:' + port]);
      if (!hosts.has(req.headers.host)) fail(403, 'Invalid local host.');
      if (req.headers.origin) {
        let origin; try { origin = new URL(req.headers.origin).origin; } catch { fail(403, 'Invalid request origin.'); }
        if (!new Set([...hosts].map(host => 'http://' + host)).has(origin)) fail(403, 'Cross-origin requests are not permitted.');
      }
      if (req.headers['sec-fetch-site'] === 'cross-site') fail(403, 'Cross-site requests are not permitted.');
      const url = new URL(req.url, 'http://127.0.0.1');
      let path; try { path = decodeURIComponent(url.pathname); } catch { fail(400, 'Invalid path.'); }
      if (path === '/api/status' && req.method === 'GET') return send(res, 200, { app: 'application-copilot', provider: provider.status(), version: VERSION, dataDir });
      if (path.startsWith('/api/')) {
        const given = req.headers['x-copilot-token'];
        if (typeof given !== 'string' || Buffer.byteLength(given) !== Buffer.byteLength(token) || !timingSafeEqual(Buffer.from(given), Buffer.from(token))) fail(403, 'Local session token required. Refresh this page.');
        const body = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) ? await readJson(req) : {};
        const result = await dispatch(req.method, path, body, url.searchParams);
        if (result instanceof Download) {
          res.writeHead(200, { 'Content-Type': result.type, 'Content-Disposition': 'attachment; filename="' + result.filename + '"', 'Cache-Control': 'no-store' });
          return res.end(result.body);
        }
        return send(res, 200, result);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') fail(405, 'Method not allowed.');
      const file = resolve(PUBLIC, '.' + (path === '/' ? '/index.html' : path));
      if (!file.startsWith(PUBLIC + sep) || !MIME[extname(file)]) fail(404, 'Not found.');
      let content; try { content = readFileSync(file); } catch { fail(404, 'Not found.'); }
      // The page carries this run's session token, so it is never cached.
      const page = file === INDEX;
      if (page) {
        const html = content.toString('utf8');
        if (!html.includes(TOKEN_META)) fail(500, 'The workspace page has no token placeholder.');
        content = Buffer.from(html.replace(TOKEN_META, '<meta name="copilot-token" content="' + token + '">'));
      }
      res.writeHead(200, { 'Content-Type': MIME[extname(file)], 'Cache-Control': page ? 'no-store' : 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : content);
    } catch (error) {
      const status = Number.isInteger(error.status) ? error.status : 500;
      // Store refusals can carry details, such as the checks that block a review.
      if (!res.headersSent) send(res, status, { error: safeError(error, apiKey), ...(status < 500 && error.details && typeof error.details === 'object' ? { details: error.details } : {}) });
      else res.end();
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.on('close', () => { if (idleTimer !== null) idleTimers.clearTimeout(idleTimer); if (!closed) { closed = true; store.close(); } });
  let idleTimer = null; let inFlight = 0;
  const armIdle = () => {
    if (!(idleExitMs > 0) || closed) return;
    if (idleTimer !== null) idleTimers.clearTimeout(idleTimer);
    idleTimer = idleTimers.setTimeout(() => { if (closed) return; if (inFlight) armIdle(); else onIdle?.(); }, idleExitMs);
  };
  server.on('listening', armIdle);
  server.on('request', (req, res) => { inFlight++; armIdle(); res.once('close', () => { inFlight--; armIdle(); }); });

  async function runAI(profileId, appId, kind, task) {
    const key = profileId + ':' + (appId || 'interview') + ':' + kind;
    if (busy.has(key)) fail(409, 'This request is already running.');
    if (busy.size >= 3) fail(429, 'Too many AI requests. Wait for the current ones to finish.');
    busy.add(key);
    try { return await task(); } finally { busy.delete(key); }
  }
  function revalidate(profileId, previous, appId, application, { personal = false, draft = false } = {}) {
    const current = store.getProfile(profileId);
    if (previous.cloudConsent && !current.cloudConsent) fail(409, 'Cloud consent changed while the request was running. Result discarded.');
    if (personal && (current.brainRevision !== previous.brainRevision || current.writingPreferences !== previous.writingPreferences)) fail(409, 'Your verified brain or writing preferences changed. Generate again using current evidence.');
    if (appId) {
      const live = findApplication(current, appId);
      if (live.inputRevision !== application.inputRevision) fail(409, 'The application changed while the request was running. Result discarded.');
      if (draft && ((live.research?.id ?? null) !== (application.research?.id ?? null) || (live.draft?.id ?? null) !== (application.draft?.id ?? null) || live.history.length !== application.history.length)) fail(409, 'The research, draft or review changed while the request was running. Generate again from the current version.');
    }
    return current;
  }
  function cloudCheckpoint(profileId, previous, appId, application, options) {
    // Called immediately before EACH provider transmission, not just after the
    // whole pipeline. Opt-out or an intervening edit stops subsequent stages.
    return () => {
      const current = revalidate(profileId, previous, appId, application, options);
      if (!previous.cloudConsent || !current.cloudConsent) fail(403, 'Explicit profile consent is required before cloud processing.');
    };
  }
  async function dispatch(method, path, body, query) {
    if (path === '/api/profiles') {
      if (method === 'GET') return store.listProfiles();
      if (method === 'POST') return store.createProfile({ name: text(body.name, 'Name', 100), sectors: sectors(body.sectors) });
    }
    if (path === '/api/demo' && method === 'POST') return createDemo();
    if (path === '/api/active-profile' && method === 'PUT') {
      const chosen = store.setActiveProfile(text(body.profileId, 'Profile ID', 200));
      return { activeProfileId: chosen.id };
    }
    const match = /^\/api\/profiles\/([^/]+)(?:\/(.*))?$/.exec(path);
    if (!match) fail(404, 'API route not found.');
    const [, profileId, tail = ''] = match;
    // Polled every few seconds by the workspace: answer from profile metadata only.
    if (tail === 'revision' && method === 'GET') {
      const meta = store.listProfiles().find(item => item.id === profileId);
      if (!meta) fail(404, 'Profile not found.');
      return { revision: meta.revision, brainRevision: meta.brainRevision, updatedAt: meta.updatedAt };
    }
    const profile = store.getProfile(profileId);
    if (!tail) {
      if (method === 'GET') return profile;
      if (method === 'DELETE') return store.deleteProfile(profileId);
      if (method === 'PATCH') {
        const patch = {};
        if ('name' in body) patch.name = text(body.name, 'Name', 100);
        if ('sectors' in body) patch.sectors = sectors(body.sectors);
        if ('cloudConsent' in body) { if (typeof body.cloudConsent !== 'boolean') fail(400, 'Consent must be a boolean.'); patch.cloudConsent = body.cloudConsent; }
        if ('writingPreferences' in body) patch.writingPreferences = text(body.writingPreferences, 'Writing preferences', 10000, false);
        return store.updateProfile(profileId, patch);
      }
    }
    if (tail === 'settings' && method === 'PATCH') {
      const patch = {};
      if ('chatConfirmation' in body) { if (typeof body.chatConfirmation !== 'boolean') fail(400, 'Chat confirmation must be true or false.'); patch.chatConfirmation = body.chatConfirmation; }
      if ('spelling' in body) { if (!['auto', 'en-GB', 'en-US'].includes(body.spelling)) fail(400, 'Spelling must be auto, en-GB or en-US.'); patch.spelling = body.spelling; }
      return store.updateSettings(profileId, patch);
    }
    if (tail === 'writing-samples' && method === 'POST') return store.addWritingSample(profileId, { label: text(body.label, 'Sample label', 200), text: text(body.text, 'Sample text', 20000) });
    const sampleMatch = /^writing-samples\/([^/]+)$/.exec(tail);
    if (sampleMatch && method === 'DELETE') return store.deleteWritingSample(profileId, sampleMatch[1]);
    if (tail === 'cv/parse' && method === 'POST') return parseCv(text(body.text, 'CV text', 200000));
    if (tail === 'memories/bulk' && method === 'POST') {
      const kind = body.sourceKind ?? 'user';
      if (!SOURCE_KINDS.includes(kind)) fail(400, 'sourceKind must be one of: ' + SOURCE_KINDS.join(', ') + '.');
      const label = kind === 'cv' ? 'Imported from a pasted CV in the workspace' : kind === 'document' ? 'Imported from a document in the workspace' : 'Entered explicitly by this profile';
      return store.proposeMemories(profileId, factItems(body.items).map(item => ({ ...item, source: { kind, label } })));
    }
    if (tail === 'memories/review' && method === 'POST') return store.reviewMemories(profileId, reviewDecisions(body.decisions), { via: 'app' });
    if (tail === 'export' && method === 'GET') return profile;
    if (tail === 'interview') {
      if (method === 'GET') return { questions: getInterviewQuestions(profile.sectors), progress: getInterviewProgress(profile), nextQuestion: getNextQuestion(profile) };
      if (method === 'PATCH') {
        const allowed = new Set(getInterviewQuestions(profile.sectors).map(q => q.id));
        const patch = {};
        if ('skippedQuestionIds' in body) {
          if (!Array.isArray(body.skippedQuestionIds) || body.skippedQuestionIds.some(id => !allowed.has(id))) fail(400, 'Unknown interview question.');
          patch.skippedQuestionIds = [...new Set(body.skippedQuestionIds)];
        }
        if ('completed' in body) { if (typeof body.completed !== 'boolean') fail(400, 'Completion must be boolean.'); patch.completed = body.completed; }
        return store.setInterviewProgress(profileId, patch);
      }
    }
    if (tail === 'interview/answer' || tail === 'interview/followup') {
      if (method !== 'POST') fail(405, 'Method not allowed.');
      const question = getInterviewQuestions(profile.sectors).find(q => q.id === body.questionId);
      if (!question) fail(400, 'Unknown interview question.');
      const answer = text(body.answer, 'Answer', 20000);
      if (tail.endsWith('/answer')) return store.saveInterviewAnswer(profileId, { questionId: question.id, question: question.prompt, section: question.section, answer });
      return runAI(profileId, null, 'followup', async () => {
        const result = await provider.followup(profile, { question: question.prompt, answer, section: question.section }, { consent: profile.cloudConsent, checkpoint: cloudCheckpoint(profileId, profile, null, null, { personal: true }) });
        revalidate(profileId, profile, null, null, { personal: true });
        return result;
      });
    }
    if (tail === 'memories' && method === 'POST') return store.addMemory(profileId, { category: text(body.category || 'experience', 'Category', 100), label: text(body.label, 'Label', 300), content: text(body.content, 'Memory', 20000), source: { kind: 'user', label: 'Entered explicitly by this profile' }, supersedes: body.supersedes || null });
    const memoryMatch = /^memories\/([^/]+)(\/review)?$/.exec(tail);
    if (memoryMatch) {
      const [, memoryId, review] = memoryMatch;
      if (method === 'DELETE' && !review) return store.deleteMemory(profileId, memoryId);
      if (method === 'POST' && review) {
        if (!['confirm', 'reject'].includes(body.action)) fail(400, 'Choose confirm or reject.');
        const patch = { action: body.action };
        if ('content' in body) patch.content = text(body.content, 'Memory', 20000);
        return store.reviewMemory(profileId, memoryId, patch);
      }
    }
    if (tail === 'applications' && method === 'POST') return store.createApplication(profileId, applicationInput(body));
    const appMatch = /^applications\/([^/]+)(?:\/(research|draft|record|export|restore))?$/.exec(tail);
    if (appMatch) {
      const [, appId, action] = appMatch;
      const application = findApplication(profile, appId);
      if (!action && method === 'DELETE') return store.deleteApplication(profileId, appId);
      if (action === 'export' && method === 'GET') {
        const format = query?.get('format') || 'markdown';
        if (!['markdown', 'text'].includes(format)) fail(400, 'Export format must be markdown or text.');
        return new Download(exportApplication({ profile, application, format }), exportFileName(application, format), format === 'markdown' ? 'text/markdown; charset=utf-8' : 'text/plain; charset=utf-8');
      }
      if (action === 'restore' && method === 'POST') return store.restoreDraft(profileId, appId, text(body.draftId, 'Draft ID', 200));
      if (!action && method === 'PATCH') {
        const patch = dropUnchanged(applicationInput(body, true), application);
        // The input revision the student's page showed: the store answers 409 if it moved.
        if ('expectedInputRevision' in body) {
          if (!Number.isSafeInteger(body.expectedInputRevision) || body.expectedInputRevision < 0) fail(400, 'expectedInputRevision must be a revision number.');
          patch.expectedInputRevision = body.expectedInputRevision;
        }
        if ('draft' in body) {
          if (!body.draft || typeof body.draft !== 'object' || Array.isArray(body.draft)) fail(400, 'Invalid draft edit.');
          patch.expectedDraftId = text(body.expectedDraftId, 'Expected draft ID', 200);
          patch.draft = {};
          // Research citation lists may only shrink (Remove citation); the store checks that
          // each is a subset of the target's current citations and names any other ids.
          const claimIds = (value, name) => {
            if (!Array.isArray(value) || value.length > 500 || !value.every(id => typeof id === 'string' && id.length > 0 && id.length <= 200)) fail(400, `Invalid ${name}.`);
            return [...value];
          };
          if ('coverLetter' in body.draft) patch.draft.coverLetter = text(body.draft.coverLetter, 'Cover letter', LIMITS.coverLetter, false);
          if ('coverLetterResearchIds' in body.draft) patch.draft.coverLetterResearchIds = claimIds(body.draft.coverLetterResearchIds, 'cover letter research IDs');
          if ('answers' in body.draft) {
            if (!Array.isArray(body.draft.answers) || body.draft.answers.length > LIMITS.answers) fail(400, 'Invalid draft answers.');
            patch.draft.answers = body.draft.answers.map(a => {
              if (!a || typeof a !== 'object' || Array.isArray(a)) fail(400, 'Invalid draft answers.');
              const answer = { questionId: text(a.questionId, 'Question ID', LIMITS.questionId), text: text(a.text, 'Answer', LIMITS.answer, false) };
              if ('researchIds' in a) answer.researchIds = claimIds(a.researchIds, 'research IDs');
              return answer;
            });
          }
        }
        return store.updateApplication(profileId, appId, patch);
      }
      if (method === 'POST' && action === 'record') return store.recordApplication(profileId, appId, { status: body.status, eventId: text(body.eventId, 'Event ID', 200), expectedDraftId: text(body.expectedDraftId, 'Expected draft ID', 200) });
      if (method === 'POST' && action === 'research') return runAI(profileId, appId, action, async () => {
        const result = await provider.research(application, { consent: profile.cloudConsent, checkpoint: cloudCheckpoint(profileId, profile, appId, application) });
        revalidate(profileId, profile, appId, application);
        return store.saveResearch(profileId, appId, result, { expectedInputRevision: application.inputRevision });
      });
      if (method === 'POST' && action === 'draft') return runAI(profileId, appId, action, async () => {
        if ('offline' in body && typeof body.offline !== 'boolean') fail(400, 'Offline choice must be boolean.');
        const guards = { personal: true, draft: true };
        const result = await provider.draft(profile, application, { consent: profile.cloudConsent, offline: body.offline === true, checkpoint: cloudCheckpoint(profileId, profile, appId, application, guards) });
        revalidate(profileId, profile, appId, application, guards);
        return store.saveDraft(profileId, appId, result, { expectedBrainRevision: profile.brainRevision, expectedInputRevision: application.inputRevision, expectedResearchId: application.research?.id ?? null, expectedDraftId: application.draft?.id ?? null, expectedHistoryLength: application.history.length });
      });
    }
    fail(404, 'API route not found.');
  }
  // The synthetic demo: clearly labelled, never the default profile for Claude/ChatGPT,
  // and built only through store methods. Research verification statuses are set as data;
  // nothing is fetched. Deadlines are relative to today so the due badges show.
  function createDemo() {
    const synthetic = { kind: 'demo', label: 'Synthetic fixture; not real experience' };
    const day = offset => { const date = new Date(); date.setDate(date.getDate() + offset); return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0'); };
    const nowIso = new Date().toISOString();
    const created = store.createProfile({ name: 'Demo candidate — synthetic', sectors: ['tech', 'finance'], isDemo: true });
    const id = created.id;
    const confirmed = store.proposeMemories(id, [
      { category: 'project', label: 'Synthetic engineering example', content: 'In a synthetic university project, I built a Python data pipeline and added automated validation tests.', source: synthetic },
      { category: 'teamwork', label: 'Synthetic collaboration example', content: 'In a synthetic student team, I coordinated weekly progress updates and resolved conflicting priorities.', source: synthetic },
      { category: 'finance', label: 'Synthetic finance example', content: 'In a synthetic investment society exercise, I compared company earnings and explained valuation assumptions.', source: synthetic },
      { category: 'education', label: 'Synthetic degree', content: 'Synthetic example: BSc Computer Science, Example University, expected 2028.', source: synthetic }
    ]).created;
    store.reviewMemories(id, confirmed.map(fact => ({ memoryId: fact.id, action: 'confirm' })), { via: 'app' });
    const [project, teamwork] = confirmed.map(fact => fact.code);
    store.proposeMemories(id, [
      { category: 'skills', label: 'Synthetic CV skills line', content: 'Synthetic example: Python, SQL, Git and Excel.', source: { kind: 'demo', label: 'Synthetic CV import; not real experience' } },
      { category: 'leadership', label: 'Synthetic society role', content: 'Synthetic example: treasurer of a student coding society, managing a small events budget.', source: { kind: 'demo', label: 'Synthetic CV import; not real experience' } }
    ]);
    store.updateProfile(id, { writingPreferences: 'Synthetic preference: plain, direct sentences. Short paragraphs. No buzzwords or exaggerated enthusiasm.' });
    store.updateSettings(id, { spelling: 'en-GB' });
    store.addWritingSample(id, { label: 'Synthetic sample — society newsletter', text: 'Synthetic writing sample. This term our society ran six workshops. I organised the first one, on testing, after noticing that most of our projects broke the week before hand-in. Twelve people came, which was more than we had chairs for.' });
    const questions = [{ id: 'motivation', text: 'Why are you interested in this role?', maxWords: 200, maxChars: null }, { id: 'teamwork', text: 'Describe a time you worked effectively in a team.', maxWords: 250, maxChars: 1500 }];
    let profile = store.createApplication(id, { company: 'Example Technology — synthetic', role: 'Software Engineering Summer Intern', sector: 'tech', location: 'London', url: 'https://example.com/careers/software-intern', companyUrl: 'https://example.com/', deadline: day(2), notes: 'Synthetic note: online test follows within a week of applying.', jobDescription: 'Synthetic role: collaborate on a software team, write reliable Python code, test changes, and explain technical decisions.', questions });
    const tech = profile.applications.at(-1).id;
    store.createApplication(id, { company: 'Example Capital — synthetic', role: 'Investment Research Summer Intern', sector: 'finance', location: 'London', url: '', companyUrl: '', deadline: day(9), jobDescription: 'Synthetic role: analyse company performance, communicate valuation assumptions, collaborate with analysts, and demonstrate genuine interest in financial markets.', questions, aiPolicy: { status: 'banned', quote: 'Synthetic policy text: applications must be written by the candidate without generative AI tools.', url: '', checkedAt: day(0) } });
    store.createApplication(id, { company: 'Example Consulting — synthetic', role: 'Spring Insight Programme', sector: 'consulting', location: 'Remote', url: '', companyUrl: '', deadline: day(-1), jobDescription: 'Synthetic role: a two-day insight programme for first-year students interested in consulting.', questions: [{ id: 'why-consulting', text: 'Why consulting?', maxWords: 150, maxChars: null }] });
    const verification = (status, url, detail) => ({ status, checkedAt: nowIso, url, detail: 'Synthetic demo: status set as data, nothing was fetched. ' + detail });
    store.saveHostResearch(id, tech, {
      host: 'Synthetic demo (no model)',
      summary: 'Synthetic research summary: Example Technology builds data tools for small charities and asks interns to ship tested Python in a small team.',
      companyFacts: [
        { id: 'fact-1', text: 'Example Technology builds open data tools for small charities (synthetic).', sourceUrls: ['https://example.com/about'], supportExcerpt: 'We build open data tools for small charities.', verification: verification('verified', 'https://example.com/about', 'Excerpt found on the page.') },
        { id: 'fact-2', text: 'It launched a volunteer-mentoring scheme this autumn (synthetic).', sourceUrls: ['https://example.com/news/mentoring'], supportExcerpt: 'Our new mentoring scheme pairs every intern with a volunteer engineer.', publishedAt: day(-20), verification: verification('not_found', 'https://example.com/news/mentoring', 'The page loaded but the excerpt was not on it.') }
      ],
      requirements: [
        { id: 'req-1', text: 'Writes reliable Python and tests changes (synthetic).', sourceUrls: ['posting'], supportExcerpt: 'write reliable Python code, test changes', verification: verification('verified', 'posting', 'Excerpt found in the saved job posting.') },
        { id: 'req-2', text: 'Explains technical decisions clearly (synthetic).', sourceUrls: ['https://example.com/careers/software-intern'], supportExcerpt: 'explain technical decisions', verification: verification('unreachable', 'https://example.com/careers/software-intern', 'The page could not be loaded.') }
      ],
      hiringPriorities: [
        { id: 'pri-1', text: 'Likely values interns who test their own work (inferred, synthetic).', supportingClaimIds: ['req-1', 'fact-1'] }
      ],
      unknowns: ['Synthetic gap: team size and tech stack are not published.']
    });
    profile = store.getProfile(id);
    store.saveHostDraft(id, tech, {
      baseDraftId: profile.applications.find(app => app.id === tech).draft?.id ?? null,
      host: 'Synthetic demo (no model)',
      coverLetter: 'Synthetic cover letter for the demo.\n\nI would like to join Example Technology as a software engineering intern because your open data tools for small charities are the kind of software I want to build. In a university project I built a Python data pipeline and added automated validation tests, which taught me that tests are what let a small team change code with confidence.\n\nIn a student team I coordinated weekly progress updates and resolved conflicting priorities. I would bring the same habits to your team.',
      answers: [
        { questionId: 'motivation', text: 'Synthetic answer. I want to work at Example Technology because it builds open data tools for small charities, and its job posting asks interns to write reliable Python and test their changes. In a university project I built a Python data pipeline with automated validation tests, so I know how much tests matter when real users depend on the data.', evidenceIds: [project], researchIds: ['fact-1', 'req-1'] },
        { questionId: 'teamwork', text: 'Synthetic answer. In a student team of [CONFIRM how many] people I coordinated weekly progress updates. When two members wanted to prioritise different features, I set out the deadline and the marking criteria, and we agreed to finish the core feature first. We submitted on time and I kept a shared task list so everyone could see what was left.', evidenceIds: [teamwork], researchIds: [] }
      ],
      missingFacts: ['Synthetic gap: how many people were in the student team?'],
      critique: { summary: 'Synthetic self-review: the motivation answer is specific; the teamwork answer needs the team size and a clearer result.', issues: [{ target: 'teamwork', category: 'specificity', severity: 'improve', detail: 'Say what changed because of your coordination, for example a deadline met or a feature shipped.' }] }
    });
    return store.getProfile(id);
  }
  return { server, store, provider, dataDir, migrated, legacySkipped, close: () => new Promise((ok, reject) => { if (!server.listening) { if (!closed) store.close(); closed = true; ok(); } else server.close(error => error ? reject(error) : ok()); }) };
}

export async function startServer(options = {}) {
  const app = createAppServer(options);
  try {
    await new Promise((ok, reject) => { app.server.once('error', reject); app.server.listen(options.port ?? resolvePort(process.env), '127.0.0.1', ok); });
    return app;
  } catch (error) { await app.close(); throw error; }
}
// What the app prints when it starts. Claude and ChatGPT start their own copy of the
// tools, which only sees these variables if they are set where those run too.
// COPILOT_IDLE_EXIT_MINUTES (set by the plugin when it starts the app): stop after that
// many minutes without a request. Unset means run until stopped, as with npm start.
export function idleExitMinutes(env = process.env) {
  const raw = env.COPILOT_IDLE_EXIT_MINUTES;
  if (typeof raw !== 'string' || raw.trim() === '') return { minutes: 0 };
  const minutes = Number(raw.trim());
  if (!Number.isFinite(minutes) || minutes <= 0) return { minutes: 0, warning: 'COPILOT_IDLE_EXIT_MINUTES is not a positive number of minutes, so the app keeps running until you stop it.' };
  return { minutes };
}
// openStore's legacySkipped: null, or { from } when an older data folder holds profiles but
// was not copied because the data folder already had data. Anything else counts as null.
export function legacySkippedNotice(value) {
  return value && typeof value === 'object' && typeof value.from === 'string' && value.from.trim() !== '' ? { from: value.from } : null;
}
export function startupLines({ port, dataDir, migrated = false, legacySkipped = null, env = process.env }) {
  const lines = ['Application Copilot is running at http://localhost:' + port, 'Data folder: ' + dataDir, 'Port: ' + port];
  const idle = idleExitMinutes(env);
  if (idle.minutes) lines.push('It stops after ' + idle.minutes + ' minute' + (idle.minutes === 1 ? '' : 's') + ' without requests; an open workspace page keeps it running.');
  if (idle.warning) lines.push(idle.warning);
  if (['COPILOT_DATA_DIR', 'COPILOT_PORT', 'PORT'].some(name => typeof env[name] === 'string' && env[name].trim() !== '')) lines.push('Claude/ChatGPT use the default folder and port unless the same variables are set where they run.');
  if (migrated) lines.push('Copied your existing data from ' + LEGACY_DATA_DIR + ' into the data folder. The original was left in place.');
  const skipped = legacySkippedNotice(legacySkipped);
  if (skipped) lines.push('Found older data in ' + skipped.from + '. It was not copied because this data folder already has data. Both were left as they are.');
  lines.push('Local data only by default. Cloud AI requires a server-side key and per-profile opt-in.');
  return lines;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const idle = idleExitMinutes(process.env);
  let running = null;
  const onIdle = async () => {
    console.log('Stopped after ' + idle.minutes + ' minute' + (idle.minutes === 1 ? '' : 's') + ' without requests. Your data is saved; open the workspace from Claude or ChatGPT, or run npm start, to start it again.');
    await running?.close();
    process.exit(0);
  };
  startServer({ idleExitMs: idle.minutes * 60000, onIdle }).then(app => {
    running = app;
    for (const line of startupLines({ port: app.server.address().port, dataDir: app.dataDir, migrated: app.migrated, legacySkipped: app.legacySkipped })) console.log(line);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { await app.close(); process.exit(0); });
  }).catch(error => { console.error('Startup failed: ' + safeError(error, process.env.OPENAI_API_KEY)); process.exitCode = 1; });
}
