// Views: pure functions from the workspace state to HTML strings. No DOM access, so
// tests can render them in Node. Every piece of stored or model text goes through esc().
// Editable fields carry data-field="<scope>|<name>" so app.js can keep unsaved edits
// across re-renders; their rendered value is the saved value (the field's default).
import * as L from './logic.js';

export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function safeUrl(value) {
  try { const url = new URL(String(value ?? '')); return ['https:', 'http:'].includes(url.protocol) ? url.href : null; } catch { return null; }
}
const link = (url, label) => {
  const href = safeUrl(url);
  return href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(label || url)}<span class="sr-only"> (opens in a new tab)</span></a>` : esc(label || url);
};
const badge = (text, kind = '', title = '') => `<span class="badge ${esc(kind)}"${title ? ` title="${esc(title)}"` : ''}>${esc(text)}</span>`;
const chip = (text, title = '') => `<span class="chip"${title ? ` title="${esc(title)}"` : ''}>${esc(text)}</span>`;
const button = (label, action, { id = '', cls = '', data = {}, disabled = false, aria = '' } = {}) => {
  const attrs = Object.entries(data).map(([key, value]) => ` data-${key}="${esc(value)}"`).join('');
  return `<button type="button"${cls ? ` class="${esc(cls)}"` : ''} data-action="${esc(action)}"${id ? ` data-id="${esc(id)}"` : ''}${attrs}${aria ? ` aria-label="${esc(aria)}"` : ''}${disabled ? ' disabled' : ''}>${esc(label)}</button>`;
};
const field = (scope, name) => esc(`${scope}|${name}`);
const isOpen = (state, key, fallback = false) => ((state.open?.get(key) ?? fallback) ? ' open' : '');
const plural = (n, word, many = word + 's') => `${n} ${n === 1 ? word : many}`;
const heading = (eyebrow, title, intro = '') => `<header class="page-head"><p class="eyebrow">${esc(eyebrow)}</p><h1 tabindex="-1">${esc(title)}</h1>${intro ? `<p class="intro">${esc(intro)}</p>` : ''}</header>`;
const appHref = app => `#applications/${encodeURIComponent(app.id)}`;
const copyButton = (target, what) => button('Copy', 'copy-field', { cls: 'small', data: { target, what }, aria: `Copy ${what}` });

const VERIFICATION_KIND = { verified: 'verified', not_found: 'stale', unreachable: 'pending', blocked: 'pending', skipped: 'neutral', unchecked: 'neutral' };
const VERIFICATION_ICON = { verified: '✓', not_found: '✗', unreachable: '!', blocked: '!', skipped: '–', unchecked: '…' };
const DUE_KIND = { overdue: 'stale', urgent: 'stale', soon: 'pending', later: 'neutral', done: 'neutral' };
const DRAFT_KIND = { none: 'neutral', stale: 'stale', needs_work: 'pending', ready: 'verified' };
const RESEARCH_KIND = { none: 'neutral', researched: 'verified', incomplete: 'pending', outdated: 'stale' };
const OUTCOME_KIND = { none: 'neutral', interview: 'verified', offer: 'verified', rejected: 'neutral', withdrawn: 'neutral' };

export const EXAMPLE_PROMPTS = Object.freeze([
  ['Set up my profile from my CV', 'Paste your CV after it. Facts it finds wait here for you to confirm.'],
  ['Help me apply to <job link>', 'Researches the employer, drafts each answer from your confirmed facts and saves it here.'],
  ['Write a cover letter for <company>, <role>', 'Uses the saved research and your writing samples.'],
  ['Research <company> for my <role> application', 'Saves sourced facts; the app shows which excerpts were found.'],
  ['Interview me to find more examples for my applications', 'Turns your answers into facts to confirm.']
]);

// ---------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------

const NAV = [['overview', '◈', 'Overview'], ['applications', '▤', 'Applications'], ['brain', '◇', 'Brain'], ['voice', '✎', 'Voice'], ['interview', '◌', 'Interview'], ['settings', '⚙', 'Settings']];
export function nav(state) {
  const pending = (state.profile?.memories ?? []).filter(m => m.status === 'pending').length;
  return `<ul>${NAV.map(([key, icon, label]) => {
    const current = state.route?.view === key;
    const count = key === 'brain' && pending ? ` <span class="nav-count" aria-label="${esc(plural(pending, 'fact'))} to confirm">${pending}</span>` : '';
    return `<li><a href="#${key}"${current ? ' class="active" aria-current="page"' : ''}><span aria-hidden="true" class="nav-icon">${icon}</span>${label}${count}</a></li>`;
  }).join('')}</ul>`;
}
export function profileOptions(state) {
  const options = (state.profiles ?? []).map(p => `<option value="${esc(p.id)}"${p.id === state.profile?.id ? ' selected' : ''}>${esc(p.name)}${p.isDemo ? ' · demo' : ''}${p.active ? ' · used in chat' : ''}</option>`);
  return `<option value="">${state.profiles?.length ? 'Choose a profile' : 'No profiles yet'}</option>${options.join('')}`;
}
// One line under the profile picker saying which profile Claude/ChatGPT use.
export function profileNote(state) {
  const p = state.profile;
  if (!p) return '';
  const active = (state.profiles ?? []).find(item => item.active);
  if (p.isDemo) return `${badge('Synthetic demo', 'pending')} <span class="meta">Not real data. Claude and ChatGPT ${active ? `use ${esc(active.name)}` : 'are not using any profile yet'}.</span>`;
  if (active?.id === p.id) return `<span class="meta">Claude and ChatGPT use this profile.</span>`;
  return `<span class="meta">Claude and ChatGPT use ${active ? esc(active.name) : 'no profile yet'}.</span>`;
}

export function main(state) {
  if (!state.profile) return welcome(state);
  const { view, id } = state.route ?? { view: 'overview' };
  if (view === 'applications' && id) return applicationDetail(state, id);
  const views = { overview, applications, brain, voice, interview, settings };
  return (views[view] ?? overview)(state);
}

// ---------------------------------------------------------------------------
// Welcome and profile creation
// ---------------------------------------------------------------------------

function sectorChecks(scope, chosen = []) {
  return `<fieldset class="sector-checks"><legend>Sectors you are applying to</legend><div class="check-grid">${L.SECTORS.map(sector => `<label class="check"><input type="checkbox" name="sectors" value="${esc(sector)}" data-field="${field(scope, 'sector:' + sector)}"${chosen.includes(sector) ? ' checked' : ''}><span>${esc(L.sectorLabel(sector))}</span></label>`).join('')}</div></fieldset>`;
}
function createProfileCard() {
  return `<form id="create-profile" class="card stack" data-scope="newprofile">
    <h2>Create your workspace</h2>
    <p class="muted">Start blank. Facts become usable only after you confirm them.</p>
    <label>Name<input name="name" required maxlength="100" autocomplete="off" data-field="newprofile|name" placeholder="Your name"></label>
    ${sectorChecks('newprofile')}
    <div class="actions"><button class="primary" type="submit">Create profile</button></div>
  </form>`;
}
function demoCard() {
  return `<section class="card stack">
    <h2>Look around first</h2>
    <p class="muted">The demo is a separate, clearly marked synthetic profile with example applications, research and a draft. It never touches your real profile.</p>
    <div class="actions">${button('Open the synthetic demo', 'demo')}</div>
    <p class="meta">Profiles keep data apart inside this app. They are not accounts and do not protect data from other users of this computer.</p>
  </section>`;
}
function welcome(state) {
  return heading('APPLICATION COPILOT', 'Make your experience count.', 'Claude or ChatGPT researches employers and writes answers in your voice. This workspace is where you confirm the facts they use, track deadlines and review every answer before you send it.')
    + `<div class="grid two">${createProfileCard()}${demoCard()}</div>
    <section class="card section-gap"><h2>Already using Claude or ChatGPT?</h2><p>Ask it: <q>Set up my profile from my CV</q>. The profile appears here within a few seconds.</p></section>`;
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

const ACTION_BADGE = { urgent: ['Now', 'stale'], soon: ['Soon', 'pending'], pending: ['To do', 'pending'], info: ['Tip', 'neutral'] };
function overview(state) {
  const p = state.profile;
  const actions = L.nextActions(p, { today: state.today, nowMs: state.nowMs });
  const confirmed = p.memories.filter(m => m.status === 'verified').length;
  const pending = p.memories.filter(m => m.status === 'pending').length;
  const active = p.applications.filter(L.isActive);
  const dueSoon = active.filter(a => { const d = L.daysUntil(a.deadline, state.today); return d !== null && d >= 0 && d <= 7; }).length;
  const stat = (value, label, href) => `<a class="stat" href="${href}"><span class="stat-value">${value}</span><span class="stat-label">${esc(label)}</span></a>`;
  return heading('OVERVIEW', `Hello, ${p.name}.`, 'Claude or ChatGPT does the research and writing. Here you confirm facts, set your voice, track deadlines and review answers before you send them.')
    + `<div class="stats">${stat(confirmed, 'Confirmed facts', '#brain')}${stat(pending, 'Facts to confirm', '#brain')}${stat(active.length, 'Active applications', '#applications')}${stat(dueSoon, 'Due in the next 7 days', '#applications')}</div>
    <div class="grid two section-gap">
      <section class="card" aria-labelledby="next-h"><h2 id="next-h">Next actions</h2>
        ${actions.length ? `<ul class="action-list">${actions.map(a => { const [label, kind] = ACTION_BADGE[a.level] ?? ACTION_BADGE.info; return `<li>${badge(label, kind)} <a href="${esc(a.href)}">${esc(a.text)}</a></li>`; }).join('')}</ul>` : '<p class="empty">You are up to date. New facts and drafts from Claude or ChatGPT will show up here.</p>'}
      </section>
      ${howToCard()}
    </div>`;
}
function howToCard() {
  return `<section class="card" aria-labelledby="howto-h"><h2 id="howto-h">How to use with Claude or ChatGPT</h2>
    <p class="muted">With the Application Copilot plugin installed, ask in a chat:</p>
    <ul class="prompt-list">${EXAMPLE_PROMPTS.map(([prompt, hint], index) => `<li><div><q>${esc(prompt)}</q><p class="meta">${esc(hint)}</p></div>${button('Copy', 'copy-text', { cls: 'small', data: { text: prompt, what: 'prompt' }, aria: `Copy prompt ${index + 1}` })}</li>`).join('')}</ul>
    <p class="meta">Not set up yet? See <a href="#settings">Settings</a> for the plugin install steps.</p>
  </section>`;
}

// ---------------------------------------------------------------------------
// Applications list and new application
// ---------------------------------------------------------------------------

// "Saved job posting · checked 5 Dec 2026": where and when the AI policy was checked.
function policySourceText(policy) {
  const on = L.policyCheckedOn(policy);
  const where = policy?.url === L.POLICY_POSTING ? 'Saved job posting' : policy?.url ? policy.url : 'source not saved';
  return `${where} · ${on ? `checked ${on}` : 'check date not saved'}`;
}
function policySource(policy) {
  if (!policy || (policy.status ?? 'unknown') === 'unknown') return '';
  const on = L.policyCheckedOn(policy);
  const where = policy.url === L.POLICY_POSTING ? 'Saved job posting' : policy.url ? link(policy.url) : '<span class="muted">Where it was checked was not saved</span>';
  return `<p class="meta policy-source">Source: ${where} · ${on ? `checked ${esc(on)}` : 'check date not saved'}</p>`;
}
function policyBadge(app) {
  const policy = app.aiPolicy; const status = policy?.status;
  if (status === 'banned') return badge('⚠ No AI writing', 'stale', `${L.AI_POLICY_LABELS.banned}. ${policySourceText(policy)}`);
  if (status === 'conditional' || status === 'own_draft_first') return badge('AI: conditions', 'pending', `${L.AI_POLICY_LABELS[status]}. ${policySourceText(policy)}`);
  return '';
}
export function applicationBadges(state, app, { compact = false } = {}) {
  const closed = L.isSubmitted(app) || ['rejected', 'withdrawn', 'offer'].includes(app.outcome);
  const due = L.dueBadge(app.deadline, { today: state.today, closed });
  const ds = L.draftState(state.profile, app);
  const rs = L.researchState(app, state.nowMs);
  return [
    due ? badge(due.text, DUE_KIND[due.level]) : (compact ? '' : badge('No deadline', 'neutral')),
    badge(L.STATUS_LABELS[app.status] ?? app.status, app.status),
    app.outcome && app.outcome !== 'none' ? badge(L.OUTCOME_LABELS[app.outcome], OUTCOME_KIND[app.outcome]) : '',
    badge(ds.label, DRAFT_KIND[ds.state]),
    badge(rs.label, RESEARCH_KIND[rs.state]),
    policyBadge(app)
  ].join('');
}
function applications(state) {
  const p = state.profile;
  const filter = state.appFilter ?? 'active';
  const shown = L.sortByDeadline(L.filterApplications(p.applications, filter));
  const counts = { active: L.filterApplications(p.applications, 'active').length, submitted: L.filterApplications(p.applications, 'submitted').length, all: p.applications.length };
  const filterButton = (key, label) => `<button type="button" class="segment" data-action="filter-apps" data-filter="${key}" aria-pressed="${filter === key}">${label} <span class="count">${counts[key]}</span></button>`;
  return heading('APPLICATIONS', 'Your applications', 'Sorted by deadline. Drafts that Claude or ChatGPT save appear here: open one to review, edit, copy and export it.')
    + `<div class="toolbar"><div class="segmented" role="group" aria-label="Show applications">${filterButton('active', 'Active')}${filterButton('submitted', 'Submitted')}${filterButton('all', 'All')}</div></div>
    ${newApplicationForm(state)}
    ${shown.length ? `<ul class="app-list">${shown.map(app => `<li class="app-row">
        <a class="app-link" href="${appHref(app)}"><span class="eyebrow">${esc(app.company)}</span><span class="app-role">${esc(app.role)}</span></a>
        <div class="pill-list">${applicationBadges(state, app, { compact: true })}</div>
      </li>`).join('')}</ul>`
      : `<p class="empty section-gap">${p.applications.length ? 'Nothing here with this filter.' : 'No applications yet. Ask Claude or ChatGPT to “Help me apply to <job link>”, or add one with New application.'}</p>`}`;
}
function questionRows(state, form, scope, questions) {
  const saved = new Map((questions ?? []).map(q => [q.id, q]));
  return L.questionRowIds(questions, state.rows?.[form]).map((rowId, index) => {
    const q = saved.get(rowId);
    return `<fieldset class="question-row" data-row="${esc(rowId)}"><legend class="sr-only">Question ${index + 1}</legend>
      <label class="q-text">Question ${index + 1}<textarea rows="2" required maxlength="${L.LIMITS.questionText}" data-q="text" data-field="${field(scope, `q:${rowId}:text`)}">${esc(q?.text ?? '')}</textarea></label>
      <label>Word limit<input type="number" inputmode="numeric" min="1" max="${L.LIMITS.questionLimit}" placeholder="None" data-q="maxWords" data-field="${field(scope, `q:${rowId}:maxWords`)}" value="${esc(q?.maxWords ?? '')}"></label>
      <label>Character limit<input type="number" inputmode="numeric" min="1" max="${L.LIMITS.questionLimit}" placeholder="None" data-q="maxChars" data-field="${field(scope, `q:${rowId}:maxChars`)}" value="${esc(q?.maxChars ?? '')}"></label>
      ${button('Remove', 'remove-question', { cls: 'ghost', data: { form, row: rowId }, aria: `Remove question ${index + 1}` })}
    </fieldset>`;
  }).join('');
}
const sectorSelect = (scope, value) => `<label>Sector<select data-field="${field(scope, 'sector')}" name="sector">${L.SECTORS.map(s => `<option value="${esc(s)}"${s === value ? ' selected' : ''}>${esc(L.sectorLabel(s))}</option>`).join('')}</select></label>`;
function newApplicationForm(state) {
  const scope = 'newapp';
  return `<details class="card section-gap" data-key="new-application"${isOpen(state, 'new-application', !state.profile.applications.length)}>
    <summary>New application</summary>
    <form id="new-application" class="stack section-gap" data-scope="${scope}" data-form="new">
      <p class="meta">Claude or ChatGPT can do this for you from a job link. Adding it here works too.</p>
      <div class="form-grid">
        <label>Company<input name="company" required maxlength="${L.LIMITS.company}" data-field="${field(scope, 'company')}"></label>
        <label>Role<input name="role" required maxlength="${L.LIMITS.role}" data-field="${field(scope, 'role')}"></label>
        ${sectorSelect(scope, state.profile.sectors[0] ?? 'tech')}
        <label>Deadline<input name="deadline" type="date" data-field="${field(scope, 'deadline')}"></label>
        <label>Location<input name="location" maxlength="${L.LIMITS.location}" data-field="${field(scope, 'location')}" placeholder="London, remote…"></label>
        <label>Job posting link<input name="url" type="url" maxlength="${L.LIMITS.url}" data-field="${field(scope, 'url')}" placeholder="https://"></label>
        <label class="wide">Employer website<input name="companyUrl" type="url" maxlength="${L.LIMITS.url}" data-field="${field(scope, 'companyUrl')}" placeholder="https://"></label>
        <label class="wide">Job description<textarea name="jobDescription" required rows="6" maxlength="${L.LIMITS.jobDescription}" data-field="${field(scope, 'jobDescription')}" placeholder="Paste the role description, requirements and responsibilities."></textarea></label>
      </div>
      <h3>Application questions</h3>
      <p class="meta">Paste each question exactly, with its word or character limit. The cover letter is separate.</p>
      <div class="question-rows">${questionRows(state, 'new', scope, [])}</div>
      <div>${button('Add a question', 'add-question', { data: { form: 'new' } })}</div>
      <label>Notes<textarea name="notes" rows="3" maxlength="10000" data-field="${field(scope, 'notes')}" placeholder="Contacts, test dates, anything to remember"></textarea></label>
      <div class="actions"><button class="primary" type="submit">Save application</button></div>
    </form>
  </details>`;
}

// ---------------------------------------------------------------------------
// Application detail
// ---------------------------------------------------------------------------

function policyBanner(app) {
  const policy = app.aiPolicy ?? { status: 'unknown' };
  const source = (policy.quote ? `<blockquote class="excerpt">${esc(policy.quote)}</blockquote>` : '') + policySource(policy);
  if (policy.status === 'banned') return `<div class="banner error" role="note"><strong>⚠ ${esc(L.AI_POLICY_BANNED_MESSAGE)}.</strong>${source}</div>`;
  if (policy.status === 'conditional' || policy.status === 'own_draft_first') return `<div class="banner warning" role="note"><strong>${esc(L.AI_POLICY_LABELS[policy.status])}.</strong> Follow the employer's conditions before using an assistant's wording.${source}</div>`;
  return '';
}
// Shown after a refresh replaced the draft the student had open; reviewing and
// submitting wait until they say they have read the new version.
function newVersionBanner(state, app) {
  const v = state.newVersions?.get(app.id);
  if (!v) return '';
  return `<div class="banner warning new-version" data-new-version="${esc(app.id)}"><p><strong>A new version arrived at ${esc(L.formatTime(v.createdAt))} from ${esc(v.from)} — read it again before marking it reviewed.</strong></p>
    <div class="actions">${button('Go to the draft', 'jump', { cls: 'small', data: { target: 'draft' } })}${button("I've read it", 'dismiss-version', { id: app.id, cls: 'small', aria: "I've read the new version: dismiss this notice" })}</div></div>`;
}
function applicationDetail(state, id) {
  const app = state.profile.applications.find(a => a.id === id);
  if (!app) return heading('APPLICATION', 'Application not found', 'It may have been deleted, or it belongs to another profile.') + '<p><a href="#applications">Back to all applications</a></p>';
  const jump = [['job', 'Job'], ['research', 'Research'], ['draft', 'Draft'], ['status', 'Status and export']];
  return `<p><a class="back" href="#applications">← All applications</a></p>`
    + heading(app.company, app.role, [app.location, L.sectorLabel(app.sector)].filter(Boolean).join(' · '))
    + `<div class="pill-list">${applicationBadges(state, app)}</div>${policyBanner(app)}${newVersionBanner(state, app)}
    <nav class="jump" aria-label="Sections on this page">${jump.map(([target, label]) => button(label, 'jump', { cls: 'link', data: { target } })).join('')}</nav>
    ${jobSection(state, app)}${researchSection(state, app)}${draftSection(state, app)}${statusSection(state, app)}`;
}
function jobSection(state, app) {
  const limits = q => [q.maxWords ? `${q.maxWords} words` : '', q.maxChars ? `${q.maxChars} characters` : ''].filter(Boolean).join(' · ') || 'No limit';
  const policy = app.aiPolicy ?? { status: 'unknown', quote: '', url: '', checkedAt: '' };
  return `<section class="card section-gap" id="job" aria-labelledby="job-h"><h2 id="job-h">Job</h2>
    <dl class="facts-list">
      <div><dt>Company</dt><dd>${esc(app.company)}</dd></div><div><dt>Role</dt><dd>${esc(app.role)}</dd></div>
      <div><dt>Links</dt><dd>${[app.url ? link(app.url, 'Job posting') : '', app.companyUrl ? link(app.companyUrl, 'Employer website') : ''].filter(Boolean).join(' · ') || '<span class="muted">None saved</span>'}</dd></div>
      <div><dt>AI policy</dt><dd>${esc(L.policySummary(policy))}${policy.quote && !['banned', 'conditional', 'own_draft_first'].includes(policy.status) ? `<blockquote class="excerpt">${esc(policy.quote)}</blockquote>` : ''}${policySource(policy)}</dd></div>
    </dl>
    <form id="track-form" class="track-form" data-scope="track:${esc(app.id)}" data-app="${esc(app.id)}">
      <label>Deadline<input type="date" name="deadline" value="${esc(app.deadline)}" data-field="${field('track:' + app.id, 'deadline')}"></label>
      <label class="wide">Notes<textarea name="notes" rows="3" maxlength="10000" data-field="${field('track:' + app.id, 'notes')}">${esc(app.notes)}</textarea></label>
      <div class="actions"><button type="submit">Save deadline and notes</button><span class="meta">These never mark a draft out of date.</span></div>
    </form>
    <h3 class="section-gap">Questions</h3>
    ${app.questions.length ? `<ol class="question-list">${app.questions.map(q => `<li><span>${esc(q.text)}</span> <span class="meta">${esc(limits(q))}</span></li>`).join('')}</ol>` : '<p class="muted">No questions saved. A cover letter can still be drafted.</p>'}
    <details class="section-gap" data-key="edit-job:${esc(app.id)}"${isOpen(state, 'edit-job:' + app.id)}><summary>Edit job details and questions</summary>
      <form id="job-form" class="stack section-gap" data-scope="job:${esc(app.id)}" data-app="${esc(app.id)}" data-form="${esc(app.id)}">
        <div class="form-grid">
          <label>Company<input name="company" required maxlength="${L.LIMITS.company}" value="${esc(app.company)}" data-field="${field('job:' + app.id, 'company')}"></label>
          <label>Role<input name="role" required maxlength="${L.LIMITS.role}" value="${esc(app.role)}" data-field="${field('job:' + app.id, 'role')}"></label>
          ${sectorSelect('job:' + app.id, app.sector)}
          <label>Location<input name="location" maxlength="${L.LIMITS.location}" value="${esc(app.location)}" data-field="${field('job:' + app.id, 'location')}"></label>
          <label>Job posting link<input name="url" type="url" maxlength="${L.LIMITS.url}" value="${esc(app.url)}" data-field="${field('job:' + app.id, 'url')}"></label>
          <label>Employer website<input name="companyUrl" type="url" maxlength="${L.LIMITS.url}" value="${esc(app.companyUrl)}" data-field="${field('job:' + app.id, 'companyUrl')}"></label>
          <label class="wide">Job description<textarea name="jobDescription" required rows="8" maxlength="${L.LIMITS.jobDescription}" data-field="${field('job:' + app.id, 'jobDescription')}">${esc(app.jobDescription)}</textarea></label>
        </div>
        <h3>Questions</h3>
        <div class="question-rows">${questionRows(state, app.id, 'job:' + app.id, app.questions)}</div>
        <div>${button('Add a question', 'add-question', { data: { form: app.id } })}</div>
        <p class="warning">Changing the company, role, sector, links or job description discards the research and marks the draft out of date. Changing questions or location marks the draft out of date but keeps the research.</p>
        <div class="actions"><button class="primary" type="submit">Save job details</button></div>
      </form>
    </details>
    <details data-key="policy:${esc(app.id)}"${isOpen(state, 'policy:' + app.id)}><summary>Employer's AI policy</summary>
      <form id="policy-form" class="stack section-gap" data-scope="policy:${esc(app.id)}" data-app="${esc(app.id)}">
        <label>What the employer says<select name="status" data-field="${field('policy:' + app.id, 'status')}">${Object.entries(L.AI_POLICY_LABELS).map(([key, label]) => `<option value="${key}"${key === policy.status ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
        <label>Their exact words<textarea name="quote" rows="3" maxlength="${L.LIMITS.policyQuote}" data-field="${field('policy:' + app.id, 'quote')}">${esc(policy.quote)}</textarea></label>
        <div class="form-grid"><label>Where it says so<input name="url" type="url" maxlength="${L.LIMITS.policyUrl}" value="${esc(policy.url === L.POLICY_POSTING ? '' : policy.url)}" data-field="${field('policy:' + app.id, 'url')}" placeholder="${policy.url === L.POLICY_POSTING ? 'Saved job posting' : 'https://'}"></label>
        <label>Checked on<input name="checkedAt" type="date" value="${esc(/^\d{4}-\d{2}-\d{2}/.exec(policy.checkedAt)?.[0] ?? '')}" data-field="${field('policy:' + app.id, 'checkedAt')}"></label></div>
        <div class="actions"><button type="submit">Save AI policy</button></div>
      </form>
    </details>
  </section>`;
}
function claimItem(claim, { inferred = false } = {}) {
  const status = claim.verification?.status ?? 'skipped';
  const sources = L.claimSources(claim);
  const verification = `<span class="badge ${VERIFICATION_KIND[status] ?? 'neutral'}" title="${esc(claim.verification?.detail ?? 'Not checked.')}"><span aria-hidden="true">${VERIFICATION_ICON[status] ?? '–'}</span> ${esc(L.verificationLabel(status))}</span>`;
  return `<li class="claim"><div class="claim-head">${chip(claim.id)}${inferred ? badge('Inferred', 'neutral') : verification}${claim.publishedAt ? `<span class="meta">Published ${esc(L.formatDate(claim.publishedAt))}</span>` : ''}</div>
    <p>${esc(claim.text)}</p>
    ${claim.supportExcerpt ? `<blockquote class="excerpt">${esc(claim.supportExcerpt)}</blockquote>` : ''}
    ${sources.length ? `<p class="meta">Source: ${sources.map(s => (s.url ? link(s.url) : esc(s.label))).join(' · ')}</p>` : ''}
    ${inferred && claim.supportingClaimIds?.length ? `<p class="meta">Inferred from ${claim.supportingClaimIds.map(id => chip(id)).join(' ')}</p>` : ''}
    ${!inferred && claim.verification?.detail && status !== 'verified' ? `<p class="meta">${esc(claim.verification.detail)}</p>` : ''}
  </li>`;
}
const claimGroup = (title, claims, options) => `<h3 class="section-gap">${esc(title)} <span class="meta">(${(claims ?? []).length})</span></h3>${(claims ?? []).length ? `<ul class="claim-list">${claims.map(c => claimItem(c, options)).join('')}</ul>` : '<p class="muted">None recorded.</p>'}`;
function inAppAI(state, app, { research = false } = {}) {
  const configured = state.status?.provider?.configured;
  return `<details class="section-gap" data-key="in-app-ai:${research ? 'r' : 'd'}:${esc(app.id)}"${isOpen(state, `in-app-ai:${research ? 'r' : 'd'}:${app.id}`)}><summary>In-app AI (optional)</summary>
    <p class="meta">${configured ? `Uses the OpenAI key configured on this computer${state.profile.cloudConsent ? '' : ', after you allow cloud processing in Settings'}.` : 'No OpenAI key is configured. Claude or ChatGPT through the plugin is the main way to research and draft.'}</p>
    <div class="actions">${research ? button('Research with in-app AI', 'research', { id: app.id, disabled: !configured }) : `${button('Draft with in-app AI', 'draft', { id: app.id, disabled: !configured })}${button('Create an offline template', 'offline-draft', { id: app.id })}`}</div>
  </details>`;
}
function researchSection(state, app) {
  const r = app.research;
  const rs = L.researchState(app, state.nowMs);
  const prompt = `Research ${app.company} for my ${app.role} application`;
  if (!r || r.mode === 'offline') {
    return `<section class="card section-gap" id="research" aria-labelledby="research-h"><h2 id="research-h">Research</h2>
      <p class="empty">No research yet. Ask Claude or ChatGPT: <q>${esc(prompt)}</q> ${button('Copy', 'copy-text', { cls: 'small', data: { text: prompt, what: 'prompt' }, aria: 'Copy research prompt' })}</p>
      ${inAppAI(state, app, { research: true })}</section>`;
  }
  const by = r.mode === 'host' ? `Saved by ${esc(L.draftWriter({ mode: 'host', host: r.host }))}` : 'In-app AI research';
  return `<section class="card section-gap" id="research" aria-labelledby="research-h">
    <div class="row spread"><h2 id="research-h">Research</h2>${badge(rs.label, RESEARCH_KIND[rs.state])}</div>
    <p class="meta">${by} · ${esc(L.formatDateTime(r.retrievedAt) || 'date unknown')}. What the employer publicly says, with sources — not what a recruiter privately thinks.</p>
    ${rs.state === 'outdated' ? `<p class="warning">This research is out of date: the job details changed or it is more than ${r.mode === 'host' ? 30 : 7} days old. Ask Claude or ChatGPT to research it again.</p>` : ''}
    ${r.summary ? `<p>${esc(r.summary)}</p>` : ''}
    ${claimGroup('Company facts', r.companyFacts)}${claimGroup('Requirements', r.requirements)}${claimGroup('Inferred priorities', r.hiringPriorities, { inferred: true })}
    ${r.unknowns?.length ? `<h3 class="section-gap">Unknowns</h3><ul>${r.unknowns.map(u => `<li>${esc(u)}</li>`).join('')}</ul>` : ''}
    ${r.warnings?.length ? `<div class="warning"><ul>${r.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
    ${r.sources?.length ? `<details class="section-gap" data-key="sources:${esc(app.id)}"${isOpen(state, 'sources:' + app.id)}><summary>All sources (${r.sources.length})</summary><ul class="source-list">${r.sources.map(s => `<li>${s.url ? link(s.url, s.title) : esc(s.title || 'Saved job posting')}</li>`).join('')}</ul></details>` : ''}
    ${r.mode === 'cloud' ? inAppAI(state, app, { research: true }) : ''}
  </section>`;
}
// Must-fix checks first (the store appends the ones it computes, such as research_not_found,
// after the deterministic checks); otherwise the store's order.
function checkList(checks) {
  if (!checks.length) return '';
  const ordered = [...checks].sort((a, b) => Number(b.severity === 'must_fix') - Number(a.severity === 'must_fix'));
  return `<ul class="check-list">${ordered.map(c => `<li class="check-item ${c.severity === 'must_fix' ? 'must' : 'improve'}"><span class="badge ${c.severity === 'must_fix' ? 'stale' : 'pending'}">${esc(L.SEVERITY_LABELS[c.severity] ?? c.severity)}</span> <strong>${esc(L.checkLabel(c.code))}</strong><span class="check-detail">${esc(c.detail)}</span></li>`).join('')}</ul>`;
}
// Each cited research claim says how it stands in words as well as colour: verified, not
// found on the page (must fix, like a withdrawn fact), not checked yet, couldn't be fetched,
// or skipped with its reason. Opening the chip shows the claim and when it was checked and,
// unless it was verified, a "Remove citation" button: it saves the text on screen with the
// target's other citations, so after rewriting that part the student can drop the claim.
function claimChip(id, claim, { app, target, draftId } = {}) {
  const s = L.citationStatus(claim);
  const v = claim?.verification;
  const why = s.reason || (s.key !== 'verified' && s.key !== 'inferred' ? String(v?.detail ?? '') : '');
  const when = v?.checkedAt && s.key !== 'unchecked' ? ` Checked ${L.formatDateTime(v.checkedAt)}.` : '';
  const text = claim ? claim.text : 'This claim is no longer in the research for this application. Check the text against the current research and cite it again.';
  const where = target ? (target === 'coverLetter' ? 'the cover letter' : L.targetLabel(app, target).replace(/^Q/, 'q')) : '';
  const remove = target && draftId && L.citationRemovable(claim)
    ? `<p class="cite-actions">${button('Remove citation', 'remove-citation', { cls: 'small', data: { app: app.id, target, claim: id, draft: draftId }, aria: `Remove citation ${id} from ${where}` })} <span class="meta">Saves the text above as it is now, without ${esc(id)}. Rewrite that part first if it relies on this claim.</span></p>`
    : '';
  return `<details class="cite"><summary class="chip claim-chip ${esc(s.kind)}${s.mustFix ? ' must' : ''}" title="${esc(`${id}: ${s.short}`)}">${esc(id)}<span class="cite-status"><span aria-hidden="true">${esc(s.icon)}</span> ${esc(s.short)}</span></summary><div class="cite-body"><p>${esc(text)}</p>${claim ? `<p class="meta">${esc(s.label)}${why ? ` — ${esc(why)}` : '.'}${esc(when)}</p>` : ''}${remove}</div></details>`;
}
function citations(state, app, answer, { quietWhenEmpty = false, target = '', draftId = '' } = {}) {
  const facts = (answer?.evidenceIds ?? []).map(ref => L.findFact(state.profile.memories, ref) ?? { code: ref, label: 'No longer available', content: 'This fact was removed or replaced.', status: 'missing' });
  const claims = L.researchClaims(app.research);
  const research = (answer?.researchIds ?? []).map(id => [id, claims.find(c => c.id === id)]);
  if (!facts.length && !research.length) return quietWhenEmpty ? '' : '<p class="meta">Cites no confirmed facts or research.</p>';
  const factChip = m => `<details class="cite"><summary class="chip fact-chip" title="${esc(`${m.label}: ${m.content}`)}">${esc(m.code || '?')}</summary><div class="cite-body"><strong>${esc(m.label)}</strong><p>${esc(m.content)}</p>${m.status !== 'verified' ? `<p class="meta">${esc(L.MEMORY_STATUS_LABELS[m.status] ?? 'No longer confirmed')}</p>` : ''}</div></details>`;
  return `<div class="citations">${facts.length ? `<span class="meta">Facts</span>${facts.map(factChip).join('')}` : ''}${research.length ? `<span class="meta">Research</span>${research.map(([id, claim]) => claimChip(id, claim, { app, target, draftId })).join('')}` : ''}</div>`;
}
const counter = (key, q) => `<p class="counter" data-counter="${esc(key)}" data-max-words="${esc(q?.maxWords ?? '')}" data-max-chars="${esc(q?.maxChars ?? '')}" aria-live="off"></p>`;
function draftModeLine(d) {
  const by = d.mode === 'host' ? `Written with ${esc(L.draftWriter(d))}` : d.mode === 'cloud' ? 'Written with in-app AI' : 'Offline template';
  return `${by} · saved ${esc(L.formatDateTime(d.createdAt))}${d.humanEdited ? ' · edited by you' : ''}`;
}
function draftSection(state, app) {
  const d = app.draft;
  const scope = `draft:${app.id}`;
  if (!d) {
    const prompt = `Help me apply to ${app.company} for the ${app.role} role`;
    return `<section class="card section-gap" id="draft" aria-labelledby="draft-h"><h2 id="draft-h">Draft</h2>
      <p class="empty">No draft yet. Ask Claude or ChatGPT: <q>${esc(prompt)}</q> ${button('Copy', 'copy-text', { cls: 'small', data: { text: prompt, what: 'prompt' }, aria: 'Copy drafting prompt' })}</p>
      ${inAppAI(state, app)}</section>`;
  }
  const ds = L.draftState(state.profile, app);
  const checks = L.draftChecks(app);
  const counts = L.checkCounts(checks);
  const draftWide = L.checksFor(checks, 'draft');
  // The store lets the student remove research citations only from drafts the assistant saved.
  const removableIn = d.mode === 'host' ? d.id : '';
  const block = (target, label, text, q, answerExists = true) => {
    const key = `${scope}|${target === 'coverLetter' ? 'coverLetter' : 'answer:' + target}`;
    const limitText = q ? [q.maxWords ? `up to ${q.maxWords} words` : '', q.maxChars ? `up to ${q.maxChars} characters` : ''].filter(Boolean).join(', ') : 'aim for 200–450 words';
    const id = `f-${target === 'coverLetter' ? 'cover' : 'q-' + target}-${app.id}`.replace(/[^\w-]/g, '_');
    return `<div class="answer-block" id="block-${esc(id)}">
      <label for="${esc(id)}" class="answer-label">${esc(label)} <span class="meta">(${esc(limitText)})</span></label>
      ${answerExists ? '' : '<p class="meta">This question was added after the draft was written. Write your answer here, or ask Claude or ChatGPT to answer it.</p>'}
      <textarea id="${esc(id)}" rows="${target === 'coverLetter' ? 12 : 7}" data-field="${esc(key)}" data-target="${esc(target)}">${esc(text)}</textarea>
      <div class="answer-tools">${counter(key, q)}${copyButton(key, target === 'coverLetter' ? 'cover letter' : `answer to question ${app.questions.findIndex(item => item.id === target) + 1}`)}</div>
      ${checkList(L.checksFor(checks, target))}
      ${target === 'coverLetter' ? citations(state, app, { evidenceIds: d.coverLetterEvidenceIds, researchIds: d.coverLetterResearchIds }, { quietWhenEmpty: true, target, draftId: removableIn }) : citations(state, app, d.answers.find(a => a.questionId === target), { target, draftId: removableIn })}
    </div>`;
  };
  return `<section class="card section-gap" id="draft" aria-labelledby="draft-h" data-scope="${esc(scope)}">
    <div class="row spread"><h2 id="draft-h">Draft</h2>${badge(ds.label, DRAFT_KIND[ds.state])}</div>
    <p class="meta">${draftModeLine(d)}</p>
    <div class="banner error" data-conflict-banner="${esc(scope)}" hidden><strong>This draft was updated elsewhere — reload to see changes.</strong> Your unsaved edits are kept. ${button('Reload draft', 'reload-draft', { id: app.id })}</div>
    ${ds.state === 'stale' ? '<p class="warning">This draft is out of date: your facts, voice, the job or the research changed after it was written. Check it, or ask Claude or ChatGPT to update it.</p>' : ''}
    ${d.mode === 'offline' ? '<p class="warning">Offline template: generic, not researched. Replace every placeholder with your own words.</p>' : ''}
    <p class="check-summary">${counts.mustFix ? badge(`${counts.mustFix} must fix`, 'stale') : badge('Nothing to fix', 'verified')} ${counts.improve ? badge(`${counts.improve} to improve`, 'pending') : ''} <span class="meta" data-dirty-note="${esc(scope)}" hidden>You have unsaved edits; the checks are for the saved version.</span></p>
    ${checkList(draftWide)}
    ${d.missingFacts?.length ? `<div class="warning"><strong>Facts the draft still needs from you</strong><ul>${d.missingFacts.map(m => `<li>${esc(m)}</li>`).join('')}</ul></div>` : ''}
    ${d.critique ? `<details data-key="critique:${esc(app.id)}"${isOpen(state, 'critique:' + app.id)}><summary>The assistant's own review</summary><p>${esc(d.critique.summary)}</p>${d.critique.issues?.length ? `<ul class="check-list">${d.critique.issues.map(i => `<li class="check-item"><span class="badge ${i.severity === 'must_fix' ? 'stale' : 'pending'}">${esc(L.SEVERITY_LABELS[i.severity] ?? i.severity)}</span> <strong>${esc(i.target === 'coverLetter' ? 'Cover letter' : i.target === 'draft' ? 'Whole draft' : (app.questions.find(q => q.id === i.target)?.text ?? i.target))}</strong><span class="check-detail">${esc(i.detail)}</span></li>`).join('')}</ul>` : ''}<p class="meta">Advice from the model that wrote the draft. It is not a check of the facts.</p></details>` : ''}
    <form id="draft-form" data-app="${esc(app.id)}" data-draft="${esc(d.id)}">
      ${block('coverLetter', 'Cover letter', d.coverLetter, null)}
      ${app.questions.map(q => { const answer = d.answers.find(a => a.questionId === q.id); return block(q.id, q.text, answer?.text ?? '', q, Boolean(answer)); }).join('')}
      <div class="actions sticky-actions"><button class="primary" type="submit">Save edits</button>${button('Discard edits', 'discard-draft', { id: app.id })}<span class="meta">The version you replace stays under Previous versions.</span></div>
    </form>
    ${previousVersions(state, app)}
  </section>`;
}
function previousVersions(state, app) {
  const versions = app.previousDrafts ?? [];
  return `<details class="section-gap" data-key="versions:${esc(app.id)}"${isOpen(state, 'versions:' + app.id)}><summary>Previous versions (${versions.length})</summary>
    ${versions.length ? `<ul class="version-list">${versions.map(v => `<li><div><strong>${esc(L.formatDateTime(v.createdAt))}</strong> <span class="meta">${draftModeLine(v)}</span>
      <details><summary>Show text</summary>${v.coverLetter ? `<h4>Cover letter</h4><p class="pre">${esc(v.coverLetter)}</p>` : ''}${(v.answers ?? []).map(a => `<h4>${esc(app.questions.find(q => q.id === a.questionId)?.text ?? 'Removed question')}</h4><p class="pre">${esc(a.text)}</p>`).join('')}</details></div>
      ${button('Restore', 'restore-draft', { id: app.id, data: { draft: v.id }, aria: `Restore the version saved ${L.formatDateTime(v.createdAt)}` })}</li>`).join('')}</ul>` : '<p class="muted">Earlier versions appear here when a draft is replaced.</p>'}
  </details>`;
}
function statusSection(state, app) {
  const d = app.draft;
  const stale = d ? L.draftIsStale(state.profile, app) : true;
  const blockers = L.reviewBlockers(app);
  const blocking = !d ? 'Save a draft first.'
    : state.newVersions?.has(app.id) ? 'A new version arrived. Read it, then choose “I\'ve read it” at the top of this page.'
    : stale ? 'The draft is out of date.'
    : L.checkCounts(L.draftChecks(app).filter(c => ['missing_question', 'empty_answer', 'over_word_limit', 'over_char_limit'].includes(c.code))).mustFix ? 'Every answer must be filled in and within its limit.'
    : blockers.length ? L.blockerMessage(app, blockers) : '';
  const canSubmit = !blocking && app.status === 'reviewed';
  return `<section class="card section-gap" id="status" aria-labelledby="status-h"><h2 id="status-h">Status and export</h2>
    <p>Status: ${badge(L.STATUS_LABELS[app.status], app.status)} <span class="meta">Reviewed means you checked this exact version. Submitted means you sent it yourself on the employer's site; nothing is sent for you.</span></p>
    <div class="actions">${button('Mark reviewed', 'review-application', { id: app.id, cls: app.status === 'draft' ? 'primary' : '', data: { draft: d?.id ?? '' }, disabled: Boolean(blocking) })}${button('Mark submitted', 'submit-application', { id: app.id, cls: app.status === 'reviewed' ? 'primary' : '', data: { draft: d?.id ?? '' }, disabled: !canSubmit })}</div>
    ${blocking ? `<p class="meta">${esc(blocking)}</p>` : app.status === 'draft' ? '<p class="meta">Mark it reviewed before marking it submitted.</p>' : ''}
    <div class="form-grid section-gap"><label>Outcome<select id="outcome-select" data-app="${esc(app.id)}">${Object.entries(L.OUTCOME_LABELS).map(([key, label]) => `<option value="${key}"${key === app.outcome ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select></label></div>
    <h3 class="section-gap">Export</h3>
    <p class="meta">A file with the saved cover letter, every answer with its counts, open items and research sources.</p>
    <div class="actions">${button('Download Markdown', 'export', { id: app.id, data: { format: 'markdown' } })}${button('Download text', 'export', { id: app.id, data: { format: 'text' } })}</div>
    ${app.history?.length ? `<details class="section-gap" data-key="history:${esc(app.id)}"${isOpen(state, 'history:' + app.id)}><summary>Review and submission history (${app.history.length})</summary><ul class="version-list">${app.history.map(h => `<li><div>${badge(L.STATUS_LABELS[h.status] ?? h.status, h.status)} <span class="meta">${esc(L.formatDateTime(h.timestamp))}</span></div></li>`).join('')}</ul></details>` : ''}
    <div class="danger-zone section-gap"><h3>Delete this application</h3><p class="meta">Removes the job, research, drafts and history from this computer. Facts you confirmed stay.</p>${button('Delete application', 'delete-application', { id: app.id, cls: 'danger' })}</div>
  </section>`;
}

// ---------------------------------------------------------------------------
// Brain (facts)
// ---------------------------------------------------------------------------

function factItem(m, { pending = false } = {}) {
  const kind = L.memoryKind(m);
  const via = m.confirmedVia === 'chat' ? 'Confirmed in chat' : m.confirmedVia === 'app' ? 'Confirmed here' : '';
  return `<li class="fact${pending ? ' pending' : ''}" id="fact-${esc(m.id)}">
    <div class="fact-head">${chip(m.code)}${badge(L.sourceLabel(kind), kind === 'demo' ? 'pending' : 'neutral', m.source?.label ?? '')}${badge(m.category, 'neutral')}</div>
    <h3>${esc(m.label)}</h3>
    <p class="pre">${esc(m.content)}</p>
    <p class="meta">${[m.source?.label, via && `${via} ${L.formatDateTime(m.confirmedAt)}`, !via && `Added ${L.formatDateTime(m.createdAt)}`, m.supersedes ? 'Corrects an earlier fact' : ''].filter(Boolean).map(esc).join(' · ')}</p>
    <div class="actions">${pending
      ? `${button('Confirm', 'confirm-fact', { id: m.id, cls: 'primary', aria: `Confirm ${m.code}` })}${button('Edit, then confirm', 'edit-confirm-fact', { id: m.id, aria: `Edit, then confirm ${m.code}` })}${button('Reject', 'reject-fact', { id: m.id, aria: `Reject ${m.code}` })}`
      : m.status === 'verified' ? `${button('Propose a correction', 'correct-fact', { id: m.id, aria: `Propose a correction to ${m.code}` })}${button('Forget', 'forget-fact', { id: m.id, cls: 'danger', aria: `Forget ${m.code}` })}` : button('Forget', 'forget-fact', { id: m.id, cls: 'danger', aria: `Forget ${m.code}` })}</div>
  </li>`;
}
function factFilters(state) {
  const options = L.factFilterOptions(state.profile.memories);
  const f = state.factFilter ?? { source: 'all', category: 'all', query: '' };
  return `<section class="card filters" aria-label="Filter facts">
    <label>Source<select id="fact-source"><option value="all">All sources</option>${options.sources.map(s => `<option value="${esc(s)}"${s === f.source ? ' selected' : ''}>${esc(L.sourceLabel(s))}</option>`).join('')}</select></label>
    <label>Category<select id="fact-category"><option value="all">All categories</option>${options.categories.map(c => `<option value="${esc(c)}"${c === f.category ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
    <label class="search">Search<input id="fact-query" type="search" value="${esc(f.query)}" placeholder="Words, label or F-code" autocomplete="off"></label>
  </section>`;
}
function brain(state) {
  const p = state.profile;
  const filter = state.factFilter ?? {};
  const pendingAll = p.memories.filter(m => m.status === 'pending');
  const confirmedAll = p.memories.filter(m => m.status === 'verified');
  const pending = L.filterFacts(pendingAll, filter);
  const confirmed = L.filterFacts(confirmedAll, filter);
  const history = p.memories.filter(m => m.status === 'rejected' || m.status === 'superseded');
  const filtered = filter.source && filter.source !== 'all' || filter.category && filter.category !== 'all' || filter.query;
  const shown = (list, all) => (filtered && list.length !== all.length ? ` <span class="meta">(${list.length} of ${all.length} shown)</span>` : '');
  return heading('BRAIN', 'Your facts', 'Claude, ChatGPT, your CV and your interview answers propose facts. Only the facts you confirm are used in drafts, where they are cited by their F-code.')
    + factFilters(state)
    + `<section class="card section-gap" aria-labelledby="pending-h">
      <div class="row spread"><h2 id="pending-h" tabindex="-1">To confirm ${badge(pendingAll.length, pendingAll.length ? 'pending' : 'neutral')}${shown(pending, pendingAll)}</h2>${pending.length > 1 ? button(`Confirm all ${pending.length} shown`, 'confirm-all') : ''}</div>
      <p class="meta">Check each one is accurate and in your own words. Confirming makes it usable in drafts; rejecting keeps it out.</p>
      ${pending.length ? `<ul class="fact-list">${pending.map(m => factItem(m, { pending: true })).join('')}</ul>` : `<p class="empty">${pendingAll.length ? 'No facts to confirm match the filters.' : 'Nothing to confirm. Facts that Claude, ChatGPT or a CV import propose wait here.'}</p>`}
    </section>
    <section class="card section-gap" aria-labelledby="confirmed-h">
      <h2 id="confirmed-h" tabindex="-1">Confirmed ${badge(confirmedAll.length, 'verified')}${shown(confirmed, confirmedAll)}</h2>
      ${confirmed.length ? `<ul class="fact-list">${confirmed.map(m => factItem(m)).join('')}</ul>` : `<p class="empty">${confirmedAll.length ? 'No confirmed facts match the filters.' : 'No confirmed facts yet. Import your CV below, add one yourself, or ask Claude or ChatGPT to set up your profile.'}</p>`}
    </section>
    ${cvImport(state)}
    <details class="card section-gap" data-key="add-fact"${isOpen(state, 'add-fact')}><summary>Add a fact yourself</summary>
      <form id="add-fact" class="stack section-gap" data-scope="fact">
        <label>Short label<input name="label" required maxlength="300" data-field="fact|label" placeholder="e.g. Hackathon win, Society treasurer"></label>
        <label>Category<input name="category" maxlength="100" list="category-options" data-field="fact|category" placeholder="experience"><datalist id="category-options">${['experience', 'education', 'project', 'achievement', 'skills', 'leadership', 'teamwork', 'motivation'].map(c => `<option value="${c}"></option>`).join('')}</datalist></label>
        <label>The fact, in your words<textarea name="content" required rows="4" maxlength="20000" data-field="fact|content"></textarea></label>
        <div class="actions"><button class="primary" type="submit">Add to confirm</button><span class="meta">It waits in To confirm until you confirm it.</span></div>
      </form>
    </details>
    <details class="card section-gap" data-key="fact-history"${isOpen(state, 'fact-history')}><summary>Rejected and replaced (${history.length})</summary>
      ${history.length ? `<ul class="fact-list">${history.map(m => factItem(m)).join('')}</ul>` : '<p class="muted">None. These are never used in drafts.</p>'}
    </details>`;
}
function cvImport(state) {
  const cv = state.cv ?? {};
  const preview = cv.preview;
  return `<details class="card section-gap" data-key="import-cv"${isOpen(state, 'import-cv')}><summary>Import your CV</summary>
    <form id="cv-parse" class="stack section-gap" data-scope="cv">
      <label>Paste your CV as text<textarea name="text" rows="8" required maxlength="200000" data-field="cv|text" placeholder="Copy everything from your CV document and paste it here."></textarea></label>
      <div class="actions"><button type="submit">Preview facts</button><span class="meta">Nothing is saved until you add the facts you choose.</span></div>
    </form>
    ${preview ? `<div class="cv-preview section-gap" aria-labelledby="cv-preview-h">
      <h3 id="cv-preview-h" tabindex="-1">Found ${plural(preview.facts.length, 'fact')}</h3>
      ${preview.warnings?.length ? `<div class="warning"><ul>${preview.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
      ${preview.facts.length ? `<p class="meta">Untick anything you don't want. The rest are added to To confirm, word for word from your CV.</p>
      <div class="actions">${button('Select all', 'cv-select', { data: { all: 'true' } })}${button('Select none', 'cv-select', { data: { all: 'false' } })}</div>
      <ul class="cv-list">${preview.facts.map((fact, index) => `<li><label class="check"><input type="checkbox" data-cv-index="${index}"${cv.selected?.has(index) ? ' checked' : ''}><span><span class="fact-head">${badge(fact.category, 'neutral')}<strong>${esc(fact.label)}</strong></span><span class="pre">${esc(fact.content)}</span></span></label></li>`).join('')}</ul>
      <div class="actions">${button(`Add ${plural(cv.selected?.size ?? 0, 'selected fact')}`, 'cv-add', { cls: 'primary', disabled: !cv.selected?.size })}${button('Clear preview', 'cv-clear')}</div>` : '<p class="muted">No facts found. Check that the headings (Education, Experience, Skills…) are on their own lines.</p>'}
    </div>` : ''}
  </details>`;
}

// ---------------------------------------------------------------------------
// Voice
// ---------------------------------------------------------------------------

function voice(state) {
  const p = state.profile;
  const samples = p.writingSamples ?? [];
  return heading('VOICE', 'How your drafts should sound', 'Claude and ChatGPT read these before writing, so answers sound like you rather than like a template.')
    + `<section class="card"><h2>How this shapes drafts</h2><ul>
      <li><strong>Writing preferences</strong> tell the assistant your tone and what to avoid.</li>
      <li><strong>Spelling</strong> sets British or American spelling; the checks flag words that don't match.</li>
      <li><strong>Writing samples</strong> are your own past writing. Drafts mirror their rhythm and vocabulary; samples are never quoted or treated as facts.</li>
    </ul><p class="meta">Changing preferences or samples marks existing drafts out of date, so they can be refreshed in your voice. Spelling does not.</p></section>
    <form id="voice-form" class="card stack section-gap" data-scope="voice">
      <h2>Preferences</h2>
      <label>Writing preferences<textarea name="writingPreferences" rows="5" maxlength="10000" data-field="voice|writingPreferences" placeholder="e.g. Plain and direct. Short paragraphs. Avoid “passionate” and “synergy”.">${esc(p.writingPreferences)}</textarea></label>
      <label>Spelling<select name="spelling" data-field="voice|spelling">${Object.entries(L.SPELLING_LABELS).map(([key, label]) => `<option value="${key}"${key === p.settings?.spelling ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
      <div class="actions"><button class="primary" type="submit">Save preferences</button></div>
    </form>
    <section class="card section-gap" aria-labelledby="samples-h"><h2 id="samples-h" tabindex="-1">Writing samples <span class="meta">(${samples.length} of 10)</span></h2>
      ${samples.length ? `<ul class="sample-list">${samples.map(s => `<li><div class="row spread"><div><strong>${esc(s.label)}</strong> <span class="meta">${L.countWords(s.text)} words · added ${esc(L.formatDateTime(s.createdAt))}</span></div>${button('Delete', 'delete-sample', { id: s.id, cls: 'danger small', aria: `Delete sample ${s.label}` })}</div><details><summary>Show text</summary><p class="pre">${esc(s.text)}</p></details></li>`).join('')}</ul>` : '<p class="empty">No writing sample yet. Paste something you wrote yourself: an essay paragraph, a society post, an old cover letter.</p>'}
      ${samples.length < 10 ? `<form id="sample-form" class="stack section-gap" data-scope="sample">
        <h3>Add a sample</h3>
        <label>Label<input name="label" required maxlength="200" data-field="sample|label" placeholder="e.g. Second-year essay"></label>
        <label>Your text<textarea name="text" required rows="6" maxlength="20000" data-field="sample|text"></textarea></label>
        <div class="actions"><button type="submit">Add sample</button></div>
      </form>` : '<p class="meta">You have the maximum of 10 samples. Delete one to add another.</p>'}
    </section>`;
}

// ---------------------------------------------------------------------------
// Interview
// ---------------------------------------------------------------------------

function interview(state) {
  const i = state.interview; const p = state.profile;
  const intro = 'Questions that uncover examples for your applications. Save, skip or stop whenever you like; answers become facts to confirm. Claude or ChatGPT can also interview you in chat.';
  if (!i) return heading('INTERVIEW', 'Find your best examples', intro) + '<p aria-busy="true">Loading questions…</p>';
  const progress = i.progress;
  const done = progress.answered + progress.skipped;
  const q = i.nextQuestion;
  const scope = 'interview';
  return heading('INTERVIEW', 'Find your best examples', intro)
    + `<section class="card"><div class="row spread"><h2>${p.interview.completed ? 'Interview paused' : 'One question at a time'}</h2>${badge(`${done} of ${progress.total} done`)}</div>
      <progress class="progress" max="${progress.total}" value="${done}" aria-label="Interview progress">${done} of ${progress.total}</progress>
      <p class="meta">${progress.answered} answered · ${progress.skipped} skipped · ${progress.remaining} left. Each saved answer becomes a fact to confirm.</p>
      ${p.interview.completed
        ? `<p>You can resume any time.</p><div class="actions">${button('Resume interview', 'resume-interview', { cls: 'primary' })}${progress.skipped ? button('Revisit skipped questions', 'revisit-skipped') : ''}</div>`
        : q ? `<form id="interview-answer" data-question="${esc(q.id)}" data-scope="${scope}" class="section-gap"><p class="eyebrow">${esc(q.section)}</p><h3 class="question">${esc(q.prompt)}</h3><p class="muted">${esc(q.hint)}</p>
          <label>Your answer<textarea name="answer" rows="8" required data-field="${field(scope, 'answer:' + q.id)}" placeholder="What happened, what did you do, and what changed?"></textarea></label>
          <div class="actions"><button class="primary" type="submit">Save and continue</button>${button('Skip for now', 'skip-question', { id: q.id })}${state.status?.provider?.configured ? button('Suggest a follow-up (in-app AI)', 'followup', { id: q.id }) : ''}</div>
          <div id="followup-result" class="section-gap" aria-live="polite"></div></form>
          <div class="actions">${button('Pause the interview', 'finish-interview')}${progress.skipped ? button('Revisit skipped questions', 'revisit-skipped') : ''}</div>`
        : `<p class="section-gap">You have reached the end of the questions.</p><div class="actions"><a class="button primary" href="#brain">Confirm your facts</a>${progress.skipped ? button('Revisit skipped questions', 'revisit-skipped') : ''}</div>`}
    </section>
    <details class="card section-gap" data-key="interview-answers"${isOpen(state, 'interview-answers')}><summary>Saved answers (${p.interview.answers.length})</summary>
      ${p.interview.answers.map(a => `<div class="history"><strong>${esc(a.question)}</strong><p class="pre">${esc(a.answer)}</p><span class="meta">${esc(L.formatDateTime(a.updatedAt || a.createdAt))}</span></div>`).join('') || '<p class="muted">Your saved answers appear here.</p>'}
    </details>`;
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

function settings(state) {
  const p = state.profile;
  const chat = p.settings?.chatConfirmation === true;
  const provider = state.status?.provider ?? {};
  return heading('SETTINGS', 'Settings', 'How Claude and ChatGPT may use this profile, where your data lives, and this profile\'s details.')
    + `<section class="card" aria-labelledby="chat-h"><h2 id="chat-h">Chat confirmation</h2>
      <label class="switch"><input type="checkbox" id="chat-confirmation" role="switch"${chat ? ' checked' : ''}><span>Let Claude or ChatGPT confirm facts in chat</span></label>
      <p class="meta">This controls what Claude or ChatGPT can confirm through the plugin; programs running on your computer as you can always change your data folder.</p>
      <p><strong>On:</strong> the assistant can confirm a fact after showing you its exact text and getting your “yes” in that conversation. Faster, but you rely on reading it carefully in chat.</p>
      <p><strong>Off:</strong> facts are only confirmed here, on the Brain page. Slower, but every fact passes through this screen.</p>
      <p class="meta">Either way, facts are never confirmed without you, and the Brain page shows which were confirmed in chat.</p>
    </section>
    <section class="card section-gap" aria-labelledby="data-h"><h2 id="data-h">Data folder</h2>
      <p class="muted">Everything is stored on this computer in <code>state.json</code> inside this folder, as plain text (not encrypted). The plugin for Claude and ChatGPT reads and writes the same file.</p>
      <div class="path-row"><code id="data-dir" class="path">${esc(state.status?.dataDir ?? 'Unknown')}</code>${button('Copy path', 'copy-text', { cls: 'small', data: { text: state.status?.dataDir ?? '', what: 'data folder path' } })}</div>
    </section>
    <section class="card section-gap" aria-labelledby="plugin-h"><h2 id="plugin-h">Use with Claude or ChatGPT</h2>
      <p>Install the Application Copilot plugin, then ask in a chat (see the examples on the Overview page).</p>
      <ul>
        <li><strong>Claude</strong> (paid plans; Claude Code, Desktop or Cowork): add this repository as a plugin marketplace, then install <code>application-copilot</code>.</li>
        <li><strong>ChatGPT desktop or Codex</strong>: <code>codex plugin marketplace add</code> this repository, then <code>codex plugin add application-copilot@application-copilot</code>.</li>
      </ul>
      <p class="meta">Full steps are in the README's install section and in <code>docs/plugin-packaging.md</code> (section 5, Student install steps).</p>
    </section>
    <form id="profile-form" class="card stack section-gap" data-scope="profile"><h2>This profile</h2>
      <label>Name<input name="name" required maxlength="100" value="${esc(p.name)}" data-field="profile|name"></label>
      ${sectorChecks('profile', p.sectors)}
      <label class="check"><input type="checkbox" name="cloudConsent" data-field="profile|cloudConsent"${p.cloudConsent ? ' checked' : ''}><span>Allow the in-app AI (an OpenAI key on this computer) to receive this profile's confirmed facts when I ask it to research, draft or suggest a follow-up. This does not affect Claude or ChatGPT.</span></label>
      <p class="meta">Provider processing and retention policies apply to in-app AI requests. Turning this off cannot undo earlier requests.</p>
      <div class="actions"><button class="primary" type="submit">Save profile</button></div>
    </form>
    <section class="card section-gap"><h2>In-app AI (optional)</h2>
      <p>${provider.configured ? `An OpenAI key is configured. Model: ${esc(provider.model || 'default')}.` : 'No OpenAI key is configured, so in-app AI is off. Claude or ChatGPT through the plugin does not need one.'}</p>
      <p class="meta">To enable it, set <code>OPENAI_API_KEY</code> in a <code>.env</code> file next to the app and restart it. Never paste a key into this page.</p>
    </section>
    <section class="card section-gap"><h2>Export or delete this profile</h2>
      <p class="muted">The export contains everything this profile holds, including personal data. Store it carefully.</p>
      <div class="actions">${button('Download profile (JSON)', 'export-profile')}</div>
      <div class="danger-zone section-gap"><p class="muted">Deleting removes this profile's facts, interview answers, applications, research, drafts and history from this computer. Downloads, backups and anything already sent to an AI provider are not affected.</p>${button('Delete this profile', 'delete-profile', { id: p.id, cls: 'danger' })}</div>
    </section>
    <details class="section-gap" data-key="more-profiles"${isOpen(state, 'more-profiles')}><summary>Create another profile or open the demo</summary><div class="grid two section-gap">${createProfileCard()}${demoCard()}</div></details>`;
}
