// Workspace controller: state, API calls, rendering, unsaved-edit tracking, live
// updates and event handling. Views live in views.js; pure rules in logic.js.
import * as L from './logic.js';
import * as V from './views.js';

const $ = (selector, root = document) => root.querySelector(selector);
const POLL_MS = 4000;
// While the tab is hidden it stops polling but still tells the app it is open, so an
// app started with an idle timeout keeps running for an open tab.
const KEEP_ALIVE_MS = 5 * 60000;
const state = {
  status: null, profiles: [], profile: null, interview: null, busy: false,
  route: L.parseHash(location.hash), today: L.localDate(), nowMs: Date.now(),
  appFilter: 'active', factFilter: { source: 'all', category: 'all', query: '' },
  cv: { preview: null, selected: new Set() }, rows: {}, open: new Map(),
  epoch: 0, offline: false, stopped: false,
  // The session token comes with the page (never from /api/status).
  token: document.querySelector('meta[name="copilot-token"]')?.getAttribute('content') ?? '',
  // Application id -> the draft version that arrived while it was open, until dismissed.
  newVersions: new Map()
};
// Unsaved edits: field key -> { base: saved value when editing began, value }.
const edits = new Map();
const scopeOf = key => key.slice(0, key.indexOf('|'));
const profilePath = suffix => `/api/profiles/${encodeURIComponent(state.profile.id)}${suffix}`;
const appPath = (id, suffix = '') => profilePath(`/applications/${encodeURIComponent(id)}${suffix}`);

// ---------------------------------------------------------------------------
// Notices and announcements
// ---------------------------------------------------------------------------

let noticeTimer;
let noticeAt = 0;
function notify(message, kind = 'info') {
  const el = $('#notice');
  clearTimeout(noticeTimer);
  el.textContent = message;
  noticeAt = Date.now();
  el.className = message ? `notice ${kind}` : '';
  if (kind === 'update') noticeTimer = setTimeout(() => { if (el.textContent === message) notify(''); }, 8000);
}
function announce(message) {
  const el = $('#announcer');
  el.textContent = '';
  setTimeout(() => { el.textContent = message; }, 30);
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

// After a restart the app has a new session token. On a 403 the page reads the token
// from a fresh copy of itself, checks this profile is still there, and retries once.
// Nothing on screen is discarded, so unsaved edits survive.
async function request(url, init = {}, retried = false) {
  const response = await fetch(url, { ...init, headers: { ...init.headers, 'X-Copilot-Token': state.token } });
  if (response.status === 403 && !retried && await reconnect()) return request(url, init, true);
  return response;
}
let reconnecting = null;
function reconnect() {
  reconnecting ??= (async () => {
    try {
      const page = await fetch('/', { cache: 'no-store' });
      if (!page.ok) return false;
      const token = new DOMParser().parseFromString(await page.text(), 'text/html').querySelector('meta[name="copilot-token"]')?.getAttribute('content') ?? '';
      // The same token means the 403 was not about the token: nothing to retry.
      if (!token || token === state.token) return false;
      state.token = token;
      try { state.status = await (await fetch('/api/status', { cache: 'no-store' })).json(); } catch { /* Keep the last status. */ }
      if (state.profile) {
        const check = await fetch(`/api/profiles/${encodeURIComponent(state.profile.id)}`, { headers: { 'X-Copilot-Token': token } });
        if (check.status === 404) {
          state.stopped = true;
          throw Object.assign(new Error(`The app restarted without the profile “${state.profile.name}” (data folder: ${state.status?.dataDir ?? 'unknown'}), so nothing was saved. Your unsaved edits are still on this page: copy them before you reload.`), { gone: true });
        }
        if (!check.ok) return false;
      }
      notify('The app restarted and this page reconnected. Your unsaved edits are kept.', 'update');
      return true;
    } finally { reconnecting = null; }
  })();
  return reconnecting;
}
async function api(url, method = 'GET', body) {
  if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method) && body === undefined) body = {};
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await request(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null;
  try { data = await response.json(); } catch { /* Non-JSON error body. */ }
  if (!response.ok) throw Object.assign(new Error(data?.error || data?.message || `Request failed (${response.status}).`), { status: response.status, details: data?.details });
  return data;
}
// Takes a profile read after a change made elsewhere. If the open application's draft
// was replaced, the student reads the new version before marking it reviewed.
function receiveProfile(profile) {
  const openId = state.route.view === 'applications' ? state.route.id : '';
  const before = openId ? state.profile?.applications.find(a => a.id === openId)?.draft : null;
  const after = openId ? profile.applications.find(a => a.id === openId)?.draft : null;
  const arrived = Boolean(before && after && before.id !== after.id);
  if (arrived) state.newVersions.set(openId, { draftId: after.id, createdAt: after.createdAt, from: after.humanEdited ? 'your edit in another window' : L.draftWriter(after) });
  state.profile = profile; state.epoch++;
  return arrived;
}
// Every application PATCH names the input revision this page showed. A 409 means the
// application changed elsewhere first: nothing was saved, so reload it (unsaved edits
// stay and conflicting fields are flagged) and say so.
async function patchApp(id, body) {
  const app = state.profile.applications.find(a => a.id === id);
  try { return adopt(await api(appPath(id), 'PATCH', { ...body, ...(app ? { expectedInputRevision: app.inputRevision } : {}) })); }
  catch (error) {
    if (error.status !== 409) throw error;
    receiveProfile(await api(profilePath('')));
    throw Object.assign(new Error('This application changed elsewhere (Claude, ChatGPT or another window) before your save, so nothing was saved. The page now shows the latest version and keeps your edits: check them, then save again.'), { status: 409 });
  }
}
async function downloadExport(appId, format) {
  const response = await request(appPath(appId, `/export?format=${encodeURIComponent(format)}`));
  if (!response.ok) { let message = `Export failed (${response.status}).`; try { message = (await response.json()).error || message; } catch { /* keep */ } throw new Error(message); }
  const name = L.dispositionFileName(response.headers.get('Content-Disposition')) || `application.${format === 'text' ? 'txt' : 'md'}`;
  saveBlob(await response.blob(), name);
  return name;
}
function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
// Adopts a mutation result: a full profile, or { profile } from bulk routes.
function adopt(result) {
  const profile = result?.memories ? result : result?.profile?.memories ? result.profile : null;
  if (profile) state.profile = profile;
  state.epoch++;
  return result;
}
async function loadProfiles() {
  state.profiles = await api('/api/profiles');
}
async function selectProfile(id, { makeActive = true } = {}) {
  edits.clear(); state.rows = {}; state.newVersions.clear(); state.cv = { preview: null, selected: new Set() }; state.interview = null; state.epoch++;
  state.profile = id ? await api(`/api/profiles/${encodeURIComponent(id)}`) : null;
  if (state.profile) {
    localStorage.setItem('copilot-profile', state.profile.id);
    // The demo never becomes the profile Claude/ChatGPT use.
    if (makeActive && !state.profile.isDemo && !state.profiles.find(p => p.id === id)?.active) await api('/api/active-profile', 'PUT', { profileId: id });
  } else localStorage.removeItem('copilot-profile');
  await loadProfiles();
}
async function ensureInterview() {
  if (state.route.view !== 'interview' || !state.profile || state.interview) return;
  const id = state.profile.id; const epoch = state.epoch;
  try {
    const result = await api(profilePath('/interview'));
    if (state.profile?.id === id && state.epoch === epoch) { state.interview = result; paint(); }
  } catch (error) { notify(error.message, 'error'); }
}

// ---------------------------------------------------------------------------
// Fields: values, defaults and unsaved edits
// ---------------------------------------------------------------------------

function fieldValue(el) {
  if (el.type === 'checkbox') return String(el.checked);
  return el.value;
}
// The saved value the field was rendered with.
function fieldDefault(el) {
  if (el.type === 'checkbox') return String(el.defaultChecked);
  if (el.tagName === 'SELECT') { const option = [...el.options].find(o => o.defaultSelected) ?? el.options[0]; return option ? option.value : ''; }
  return el.defaultValue;
}
function setFieldValue(el, value) {
  if (el.type === 'checkbox') el.checked = value === 'true'; else el.value = value;
}
function track(el) {
  const key = el.dataset.field;
  if (!key) return;
  const value = fieldValue(el); const saved = fieldDefault(el);
  if (value === saved) edits.delete(key);
  else if (edits.has(key)) edits.get(key).value = value;
  else edits.set(key, { base: saved, value });
  if (!edits.has(key)) el.parentElement?.querySelector(':scope > .field-conflict')?.remove();
  updateCounter(key, value);
  updateDirtyNotes();
}
// After a re-render: put unsaved edits back and flag the ones changed elsewhere.
function applyEdits(main) {
  const elements = new Map(); const saved = new Map();
  for (const el of main.querySelectorAll('[data-field]')) { elements.set(el.dataset.field, el); saved.set(el.dataset.field, fieldDefault(el)); }
  const rendered = new Set([...main.querySelectorAll('[data-scope]')].map(el => el.dataset.scope));
  const relevant = new Map([...edits].filter(([key]) => elements.has(key) || rendered.has(scopeOf(key))));
  const result = L.mergeEdits(relevant, saved);
  for (const key of [...result.clean, ...result.dropped]) edits.delete(key);
  for (const key of result.keep) setFieldValue(elements.get(key), edits.get(key).value);
  for (const key of result.conflicts) {
    const el = elements.get(key);
    const note = document.createElement('p');
    note.className = 'field-conflict';
    note.textContent = 'Changed elsewhere since you started editing. Your text is kept: saving replaces the other change, or discard your edits to see it.';
    el.insertAdjacentElement('afterend', note);
    const banner = main.querySelector(`[data-conflict-banner="${CSS.escape(scopeOf(key))}"]`);
    if (banner) banner.hidden = false;
  }
  return result;
}
function updateCounter(key, value) {
  const el = document.querySelector(`[data-counter="${CSS.escape(key)}"]`);
  if (!el) return;
  const info = L.counterInfo(value, { maxWords: Number(el.dataset.maxWords) || null, maxChars: Number(el.dataset.maxChars) || null });
  el.textContent = L.counterText(info);
  el.classList.toggle('over', info.over);
}
function updateDirtyNotes() {
  for (const note of document.querySelectorAll('[data-dirty-note]')) note.hidden = ![...edits.keys()].some(key => scopeOf(key) === note.dataset.dirtyNote);
}
function discardScope(scope) {
  for (const key of [...edits.keys()]) if (scopeOf(key) === scope) edits.delete(key);
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

// Finds the same control after a re-render: fields by data-field, then ids, then action
// buttons by all their data attributes, then a form's submit button.
const dataSelector = ([key, value]) => `[data-${key.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}="${CSS.escape(value)}"]`;
function focusSelector(el) {
  if (el.dataset.field) return `[data-field="${CSS.escape(el.dataset.field)}"]`;
  if (el.id) return `#${CSS.escape(el.id)}`;
  if (el.dataset.action) return Object.entries(el.dataset).filter(([key]) => key !== 'busyDisabled').map(dataSelector).join('');
  const form = el.closest('form');
  if (form?.id && el.type === 'submit') return `#${CSS.escape(form.id)} [type="submit"]`;
  return null;
}
function captureFocus() {
  const el = document.activeElement;
  if (!el || el === document.body || !$('#main').contains(el)) return null;
  return { selector: focusSelector(el), start: el.selectionStart, end: el.selectionEnd, scrollTop: el.scrollTop };
}
function restoreFocus(saved) {
  if (!saved) return;
  const el = saved.selector ? document.querySelector(saved.selector) : null;
  // The control is gone (deleted, or its form closed): keep keyboard users inside the page.
  if (!el) { if (!document.activeElement || document.activeElement === document.body) $('#main').focus({ preventScroll: true }); return; }
  el.focus({ preventScroll: true });
  if (typeof saved.start === 'number' && typeof el.setSelectionRange === 'function') { try { el.setSelectionRange(saved.start, saved.end); } catch { /* Not a text field. */ } }
  el.scrollTop = saved.scrollTop;
}
function paint({ routeChange = false, focus: savedFocus = null } = {}) {
  state.today = L.localDate(); state.nowMs = Date.now();
  const main = $('#main');
  const focus = routeChange ? null : savedFocus ?? captureFocus();
  const scrollY = window.scrollY;
  $('#nav').innerHTML = V.nav(state);
  const select = $('#profile-select');
  select.innerHTML = V.profileOptions(state);
  $('#profile-note').innerHTML = V.profileNote(state);
  $('#sync').textContent = state.stopped ? 'Reload needed' : state.offline ? 'Offline' : 'Live';
  $('#sync').className = `badge sync ${state.stopped || state.offline ? 'stale' : 'verified'}`;
  main.innerHTML = V.main(state);
  const merged = applyEdits(main);
  for (const el of main.querySelectorAll('[data-counter]')) updateCounter(el.dataset.counter, fieldValue(main.querySelector(`[data-field="${CSS.escape(el.dataset.counter)}"]`) ?? { value: '' }));
  updateDirtyNotes();
  setBusy(state.busy);
  if (routeChange) { window.scrollTo(0, 0); (main.querySelector('h1') ?? main).focus({ preventScroll: true }); }
  else { window.scrollTo(0, scrollY); restoreFocus(focus); }
  return merged;
}
function setBusy(busy) {
  $('#main').setAttribute('aria-busy', String(busy));
  $('#profile-select').disabled = busy;
  for (const button of document.querySelectorAll('#main button')) {
    if (busy) { if (!button.disabled) { button.disabled = true; button.dataset.busyDisabled = '1'; } }
    else if (button.dataset.busyDisabled) { button.disabled = false; delete button.dataset.busyDisabled; }
  }
}
// Runs one mutation at a time; the page re-renders afterwards either way.
async function task(fn, { savedScopes = [] } = {}) {
  if (state.busy) return false;
  // Captured before buttons are disabled, which would move focus to <body>.
  const focus = captureFocus();
  state.busy = true; setBusy(true);
  let ok = false;
  try { await fn(); ok = true; for (const scope of savedScopes) discardScope(scope); }
  catch (error) { notify(error.message, 'error'); }
  finally { state.busy = false; paint({ focus }); }
  return ok;
}

// ---------------------------------------------------------------------------
// Dialogs (built with DOM APIs so stored text is never parsed as HTML)
// ---------------------------------------------------------------------------

function dialog({ title, body = [], confirmLabel = 'Confirm', danger = false, input = null }) {
  return new Promise(resolve => {
    const opener = document.activeElement;
    const d = document.createElement('dialog');
    d.className = 'card dialog';
    d.setAttribute('aria-labelledby', 'dialog-title');
    const form = document.createElement('form');
    form.method = 'dialog';
    const h = document.createElement('h2'); h.id = 'dialog-title'; h.textContent = title; form.append(h);
    for (const part of body) {
      if (Array.isArray(part)) { const ul = document.createElement('ul'); ul.className = 'dialog-list'; for (const item of part) { const li = document.createElement('li'); li.textContent = item; ul.append(li); } form.append(ul); }
      else { const p = document.createElement('p'); p.textContent = part; form.append(p); }
    }
    let field = null;
    if (input) {
      const label = document.createElement('label'); label.textContent = input.label;
      field = document.createElement('textarea'); field.rows = 7; field.required = true; field.value = input.value ?? '';
      label.append(field); form.append(label);
    }
    const actions = document.createElement('div'); actions.className = 'actions';
    const ok = document.createElement('button'); ok.type = 'submit'; ok.value = 'ok'; ok.className = danger ? 'danger' : 'primary'; ok.textContent = confirmLabel;
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => d.close('cancel'));
    actions.append(ok, cancel); form.append(actions); d.append(form);
    document.body.append(d);
    d.addEventListener('close', () => {
      const confirmed = d.returnValue === 'ok';
      const value = field ? field.value.trim() : null;
      d.remove();
      if (opener && document.contains(opener)) opener.focus();
      resolve(input ? (confirmed && value ? value : null) : confirmed);
    });
    d.showModal();
    (field ?? cancel).focus();
  });
}
const confirmDialog = options => dialog(options);

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------

async function copyText(text, button, what) {
  let copied = false;
  // writeText can stay pending (no focus or user activation), so give up on it after a second.
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('Clipboard timed out')), 1000));
  try { await Promise.race([navigator.clipboard.writeText(text), timeout]); copied = true; }
  catch {
    const area = document.createElement('textarea');
    area.value = text; area.setAttribute('readonly', ''); area.className = 'sr-only';
    document.body.append(area); area.select();
    try { copied = document.execCommand('copy'); } catch { copied = false; }
    area.remove();
  }
  if (!copied) { notify('Could not copy. Select the text and copy it yourself.', 'error'); return; }
  announce(`Copied ${what}.`);
  if (button) {
    const label = button.textContent;
    button.textContent = 'Copied ✓'; button.classList.add('copied');
    setTimeout(() => { if (document.contains(button)) { button.textContent = label; button.classList.remove('copied'); } }, 2000);
  }
}

// ---------------------------------------------------------------------------
// Live updates
// ---------------------------------------------------------------------------

let pollTimer;
function schedulePoll(delay = POLL_MS) {
  clearTimeout(pollTimer);
  if (!state.stopped && document.visibilityState === 'visible') pollTimer = setTimeout(poll, delay);
}
async function poll() {
  if (state.busy || !state.status || document.querySelector('dialog[open]')) return schedulePoll();
  const epoch = state.epoch;
  try {
    if (!state.profile) {
      const profiles = await api('/api/profiles');
      if (epoch !== state.epoch) return;
      if (JSON.stringify(profiles) !== JSON.stringify(state.profiles)) {
        state.profiles = profiles;
        const id = L.defaultProfileId(profiles, localStorage.getItem('copilot-profile'));
        if (id) { await selectProfile(id, { makeActive: false }); notify('Your profile was created from Claude or ChatGPT.', 'update'); }
        paint();
      }
    } else {
      const remote = await api(profilePath('/revision'));
      if (epoch !== state.epoch || state.busy) return;
      const wasOffline = state.offline; state.offline = false;
      if (L.revisionChanged(state.profile, remote)) await refresh();
      else if (wasOffline) paint();
    }
  } catch (error) {
    if (error.gone) { notify(error.message, 'error'); paint(); return; }
    if (error.status === 403) { state.stopped = true; notify('Lost the connection to the app and could not reconnect. Copy any unsaved text, then reload this page.', 'error'); paint(); return; }
    if (error.status === 404 && state.profile) { notify('This profile was deleted elsewhere.', 'error'); await selectProfile(null).catch(() => {}); paint(); }
    else if (!state.offline) { state.offline = true; paint(); }
  } finally { schedulePoll(state.offline ? POLL_MS * 2 : POLL_MS); }
}
// Re-fetches after a change made elsewhere, keeping unsaved edits.
async function refresh() {
  const id = state.profile.id; const epoch = state.epoch;
  const [profile, profiles] = await Promise.all([api(`/api/profiles/${encodeURIComponent(id)}`), api('/api/profiles')]);
  if (epoch !== state.epoch || state.busy || state.profile?.id !== id || profile.revision === state.profile.revision) return;
  const arrived = receiveProfile(profile); state.profiles = profiles; state.interview = null;
  const merged = paint();
  if (merged.conflicts.some(key => scopeOf(key).startsWith('draft:'))) notify('This draft was updated elsewhere — reload to see changes. Your unsaved edits are kept.', 'update');
  else if (arrived) notify('A new version of this draft arrived. Read it again before marking it reviewed.', 'update');
  else if (merged.conflicts.length) notify('Some fields you are editing were changed elsewhere. Your text is kept.', 'update');
  else notify('Updated from Claude/ChatGPT or another window.', 'update');
  if (merged.dropped.length) notify('A field you were editing was removed elsewhere, so that edit was discarded.', 'update');
  ensureInterview();
}

// ---------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------

function questionsFrom(form) {
  return [...form.querySelectorAll('.question-row')].map(row => {
    const value = name => row.querySelector(`[data-q="${name}"]`).value.trim();
    const number = name => (value(name) ? Number(value(name)) : null);
    return { id: row.dataset.row, text: value('text'), maxWords: number('maxWords'), maxChars: number('maxChars') };
  }).filter(q => q.text);
}
function applicationFields(form) {
  const data = new FormData(form);
  const get = name => String(data.get(name) ?? '').trim();
  return { company: get('company'), role: get('role'), sector: get('sector'), location: get('location'), url: get('url'), companyUrl: get('companyUrl'), jobDescription: get('jobDescription'), questions: questionsFrom(form) };
}
const val = (form, name) => form.elements.namedItem(name)?.value ?? '';
const sectorsFrom = form => [...form.querySelectorAll('input[name="sectors"]:checked')].map(el => el.value);

const submitHandlers = {
  async 'create-profile'(form) {
    const name = val(form, 'name').trim(); const sectors = sectorsFrom(form);
    if (!sectors.length) { notify('Choose at least one sector.', 'error'); form.querySelector('input[name="sectors"]').focus(); return; }
    await task(async () => {
      const created = await api('/api/profiles', 'POST', { name, sectors });
      await loadProfiles();
      await selectProfile(created.id);
      location.hash = 'overview';
      notify('Profile created. Import your CV on the Brain page, or ask Claude or ChatGPT to set up your profile.');
    }, { savedScopes: ['newprofile'] });
  },
  async 'new-application'(form) {
    const body = { ...applicationFields(form), deadline: val(form, 'deadline'), notes: val(form, 'notes').trim() };
    const ok = await task(async () => {
      adopt(await api(profilePath('/applications'), 'POST', body));
      delete state.rows.new; state.open.set('new-application', false);
      notify(`Saved ${body.company}. Ask Claude or ChatGPT to research it and draft the answers.`);
    }, { savedScopes: ['newapp'] });
    if (ok) { const app = state.profile.applications.at(-1); location.hash = `applications/${encodeURIComponent(app.id)}`; }
  },
  // Only the fields the student changed are sent: rewriting an unchanged role field
  // would discard the research.
  async 'job-form'(form) {
    const id = form.dataset.app; const before = findApp(id);
    const changed = L.changedApplicationFields(before, applicationFields(form));
    if (!Object.keys(changed).length) { notify('No changes to save.'); return; }
    await task(async () => {
      await patchApp(id, changed);
      delete state.rows[id]; state.open.set(`edit-job:${id}`, false);
      const after = findApp(id);
      notify(before.research && !after?.research ? 'Job details saved. The role changed, so the research was discarded and the draft is out of date.'
        : before.draft && after?.inputRevision !== before.inputRevision ? 'Job details saved. The draft is now out of date; the research was kept.' : 'Job details saved.');
    }, { savedScopes: [`job:${id}`] });
  },
  async 'track-form'(form) {
    const id = form.dataset.app;
    const changed = L.changedApplicationFields(findApp(id), { deadline: val(form, 'deadline'), notes: val(form, 'notes') });
    if (!Object.keys(changed).length) { notify('No changes to save.'); return; }
    const what = 'deadline' in changed && 'notes' in changed ? 'Deadline and notes' : 'deadline' in changed ? 'Deadline' : 'Notes';
    await task(async () => { await patchApp(id, changed); notify(`${what} saved.`); }, { savedScopes: [`track:${id}`] });
  },
  async 'policy-form'(form) {
    const id = form.dataset.app;
    const changed = L.changedApplicationFields(findApp(id), { aiPolicy: { status: val(form, 'status'), quote: val(form, 'quote'), url: val(form, 'url'), checkedAt: val(form, 'checkedAt') } });
    if (!changed.aiPolicy) { notify('No changes to save.'); return; }
    await task(async () => { await patchApp(id, changed); notify('AI policy saved.'); }, { savedScopes: [`policy:${id}`] });
  },
  async 'draft-form'(form) {
    const id = form.dataset.app; const scope = `draft:${id}`;
    const changed = [...form.querySelectorAll('[data-field]')].filter(el => edits.has(el.dataset.field));
    if (!changed.length) { notify('No changes to save.'); return; }
    const conflicted = changed.filter(el => el.nextElementSibling?.classList.contains('field-conflict'));
    if (conflicted.length && !await confirmDialog({ title: 'Replace the newer version?', body: [`${conflicted.length === 1 ? 'One field you edited was' : `${conflicted.length} fields you edited were`} also changed elsewhere. Saving puts your text in place of that change.`, 'The version you replace stays under Previous versions, so you can restore it.'], confirmLabel: 'Save my edits' })) return;
    const draft = {}; const answers = [];
    for (const el of changed) { if (el.dataset.target === 'coverLetter') draft.coverLetter = el.value; else answers.push({ questionId: el.dataset.target, text: el.value }); }
    if (answers.length) draft.answers = answers;
    await task(async () => {
      await patchApp(id, { expectedDraftId: form.dataset.draft, draft });
      notify('Edits saved as a new version. The checks were run again.');
    }, { savedScopes: [scope] });
  },
  async 'cv-parse'(form) {
    const text = val(form, 'text');
    await task(async () => {
      const preview = await api(profilePath('/cv/parse'), 'POST', { text });
      state.cv = { preview, selected: new Set(preview.facts.map((_, index) => index)) };
      notify(`Found ${preview.facts.length} facts. Choose which to add.`);
    });
    $('#cv-preview-h')?.focus();
  },
  async 'add-fact'(form) {
    const item = { label: val(form, 'label').trim(), category: val(form, 'category').trim() || 'experience', content: val(form, 'content').trim() };
    await task(async () => {
      const result = adopt(await api(profilePath('/memories/bulk'), 'POST', { items: [item], sourceKind: 'user' }));
      notify(result.created.length ? `Added ${result.created[0].code}. Confirm it when you're happy with it.` : `Not added: it matches ${result.skipped[0]?.existingCode ?? 'an existing fact'}.`);
    }, { savedScopes: ['fact'] });
  },
  async 'voice-form'(form) {
    const writingPreferences = val(form, 'writingPreferences'); const spelling = val(form, 'spelling');
    await task(async () => {
      if (edits.has('voice|writingPreferences')) adopt(await api(profilePath(''), 'PATCH', { writingPreferences }));
      if (spelling !== state.profile.settings.spelling) adopt(await api(profilePath('/settings'), 'PATCH', { spelling }));
      notify('Voice saved.');
    }, { savedScopes: ['voice'] });
  },
  async 'sample-form'(form) {
    const body = { label: val(form, 'label').trim(), text: val(form, 'text').trim() };
    await task(async () => { adopt(await api(profilePath('/writing-samples'), 'POST', body)); notify('Writing sample added. Existing drafts are now marked out of date.'); }, { savedScopes: ['sample'] });
  },
  async 'profile-form'(form) {
    const sectors = sectorsFrom(form);
    if (!sectors.length) { notify('Choose at least one sector.', 'error'); return; }
    await task(async () => {
      adopt(await api(profilePath(''), 'PATCH', { name: val(form, 'name').trim(), sectors, cloudConsent: form.elements.namedItem('cloudConsent').checked }));
      await loadProfiles();
      notify('Profile saved.');
    }, { savedScopes: ['profile'] });
  },
  async 'interview-answer'(form) {
    const answer = val(form, 'answer').trim();
    await task(async () => {
      adopt(await api(profilePath('/interview/answer'), 'POST', { questionId: form.dataset.question, answer }));
      state.interview = null;
      notify('Answer saved. It is waiting on the Brain page for you to confirm.');
    }, { savedScopes: ['interview'] });
    ensureInterview();
  }
};

// ---------------------------------------------------------------------------
// Click actions
// ---------------------------------------------------------------------------

const fact = id => state.profile?.memories.find(m => m.id === id);
const findApp = id => state.profile?.applications.find(a => a.id === id);
// After a decision the reviewed fact leaves the queue, so focus moves to the next one.
async function review(decisions, message) {
  const ok = await task(async () => { adopt(await api(profilePath('/memories/review'), 'POST', { decisions })); notify(message); });
  if (ok) ($('#main .fact.pending [data-action="confirm-fact"]') ?? $('#pending-h') ?? $('#main h1'))?.focus();
}
// The question rows the student added and removed in a form ('new' or an application id).
// Views merge them into the saved questions on every render, so a question list changed
// elsewhere keeps both the new saved questions and the student's own changes.
const rowsState = form => (state.rows[form] ??= { added: [], removed: [] });
const newRowId = () => `q-${crypto.randomUUID().slice(0, 8)}`;

const actions = {
  async demo() {
    await task(async () => {
      const demo = await api('/api/demo', 'POST', {});
      await loadProfiles();
      await selectProfile(demo.id, { makeActive: false });
      location.hash = 'overview';
      notify('Opened the synthetic demo. None of it is real, and Claude and ChatGPT keep using your own profile.');
    });
  },
  jump(button) {
    const target = document.getElementById(button.dataset.target);
    if (!target) return;
    target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    target.querySelector('h2')?.setAttribute('tabindex', '-1');
    target.querySelector('h2')?.focus({ preventScroll: true });
  },
  'copy-field'(button) {
    const el = document.querySelector(`[data-field="${CSS.escape(button.dataset.target)}"]`);
    if (el) copyText(el.value, button, button.dataset.what || 'text');
  },
  'copy-text'(button) { copyText(button.dataset.text, button, button.dataset.what || 'text'); },
  'filter-apps'(button) { state.appFilter = button.dataset.filter; paint(); $(`[data-filter="${button.dataset.filter}"]`)?.focus(); },
  'add-question'(button) {
    const form = button.dataset.form;
    rowsState(form).added.push(newRowId());
    paint();
    const rows = document.querySelectorAll(`[data-form="${CSS.escape(form)}"] .question-row textarea`);
    rows[rows.length - 1]?.focus();
  },
  'remove-question'(button) {
    const { form, row } = button.dataset;
    const rows = rowsState(form);
    if (rows.added.includes(row)) rows.added = rows.added.filter(id => id !== row); else rows.removed.push(row);
    const scope = form === 'new' ? 'newapp' : `job:${form}`;
    for (const key of [...edits.keys()]) if (key.startsWith(`${scope}|q:${row}:`)) edits.delete(key);
    paint();
  },
  'confirm-fact'(button) { const m = fact(button.dataset.id); return review([{ memoryId: m.id, action: 'confirm' }], `${m.code} confirmed. Drafts can now use it.`); },
  'reject-fact'(button) { const m = fact(button.dataset.id); return review([{ memoryId: m.id, action: 'reject' }], `${m.code} rejected. It will not be used.`); },
  async 'edit-confirm-fact'(button) {
    const m = fact(button.dataset.id);
    const content = await dialog({ title: `Edit, then confirm ${m.code}`, body: ['Make it accurate and in your own words. Confirming makes this exact text usable in drafts.'], input: { label: 'Fact', value: m.content }, confirmLabel: 'Confirm edited fact' });
    if (content) await review([{ memoryId: m.id, action: 'confirm', content }], `${m.code} edited and confirmed.`);
  },
  async 'confirm-all'() {
    const pending = L.filterFacts(state.profile.memories.filter(m => m.status === 'pending'), state.factFilter);
    if (!pending.length) return;
    const ok = await confirmDialog({ title: `Confirm all ${pending.length} facts shown?`, body: ['Each one becomes usable in drafts. Only continue if every one is accurate:', pending.map(m => `${m.code} · ${m.label}: ${m.content}`)], confirmLabel: `Confirm ${pending.length} facts` });
    if (ok) await review(pending.map(m => ({ memoryId: m.id, action: 'confirm' })), `${pending.length} facts confirmed.`);
  },
  async 'correct-fact'(button) {
    const m = fact(button.dataset.id);
    const content = await dialog({ title: `Propose a correction to ${m.code}`, body: ['The current fact stays in use until you confirm the correction.'], input: { label: 'Corrected fact', value: m.content }, confirmLabel: 'Save correction to confirm' });
    if (content) await task(async () => { adopt(await api(profilePath('/memories'), 'POST', { category: m.category, label: m.label, content, supersedes: m.id })); notify('Correction added to To confirm.'); });
  },
  async 'forget-fact'(button) {
    const m = fact(button.dataset.id);
    const clears = L.forgetClearsDrafts(m);
    const ok = await confirmDialog({
      title: `Forget ${m.code}?`,
      body: [clears ? `“${m.label}” will be removed. Because edited drafts may contain it, this also clears every saved draft, earlier version and review history in this profile. Other facts stay.` : `“${m.label}” will be removed. It was never confirmed, so no draft used it: your drafts and review history stay. Other facts stay.`,
        `Files already exported to ${L.exportsFolder(state.status?.dataDir)} are not deleted, and neither are downloads, backups or anything already sent to an AI provider.`],
      confirmLabel: clears ? 'Forget fact and clear drafts' : 'Forget fact', danger: true
    });
    if (ok) await task(async () => { adopt(await api(profilePath(`/memories/${encodeURIComponent(m.id)}`), 'DELETE')); notify(clears ? `${m.code} forgotten and drafts cleared.` : `${m.code} forgotten. Your drafts were kept.`); });
  },
  'cv-select'(button) {
    const all = button.dataset.all === 'true';
    state.cv.selected = new Set(all ? state.cv.preview.facts.map((_, index) => index) : []);
    paint();
  },
  async 'cv-add'() {
    const items = state.cv.preview.facts.filter((_, index) => state.cv.selected.has(index));
    await task(async () => {
      const result = adopt(await api(profilePath('/memories/bulk'), 'POST', { items, sourceKind: 'cv' }));
      state.cv = { preview: null, selected: new Set() }; discardScope('cv');
      notify(`Added ${result.created.length} facts to confirm${result.skipped.length ? `; skipped ${result.skipped.length} you already have` : ''}.`);
    });
    $('#pending-h')?.focus();
  },
  'cv-clear'() { state.cv = { preview: null, selected: new Set() }; paint(); },
  async 'delete-sample'(button) {
    const sample = state.profile.writingSamples.find(s => s.id === button.dataset.id);
    if (!await confirmDialog({ title: `Delete “${sample.label}”?`, body: ['Existing drafts will be marked out of date.'], confirmLabel: 'Delete sample', danger: true })) return;
    await task(async () => { adopt(await api(profilePath(`/writing-samples/${encodeURIComponent(sample.id)}`), 'DELETE')); notify('Writing sample deleted.'); });
    $('#samples-h')?.focus();
  },
  async 'restore-draft'(button) {
    const id = button.dataset.id;
    if ([...edits.keys()].some(key => scopeOf(key) === `draft:${id}`) && !await confirmDialog({ title: 'Discard your unsaved edits?', body: ['Restoring replaces the draft on screen. Your unsaved edits will be lost.'], confirmLabel: 'Discard and restore', danger: true })) return;
    discardScope(`draft:${id}`);
    await task(async () => { adopt(await api(appPath(id, '/restore'), 'POST', { draftId: button.dataset.draft })); notify('Earlier version restored. The version it replaced is now under Previous versions.'); });
  },
  'reload-draft'(button) { discardScope(`draft:${button.dataset.id}`); paint(); notify('Draft reloaded with the latest saved version.'); $('#draft-h')?.focus(); },
  // Drops one research citation from an answer or the cover letter. It saves that target's
  // text as it is on screen (so a rewrite and the removal go together) with its other
  // citations; the store re-runs the checks. A 409 keeps the edits, like Save edits.
  async 'remove-citation'(button) {
    const { app: id, target, claim, draft: draftId } = button.dataset;
    const app = findApp(id); const d = app?.draft;
    if (!d) return;
    const key = `draft:${id}|${target === 'coverLetter' ? 'coverLetter' : `answer:${target}`}`;
    const field = document.querySelector(`[data-field="${CSS.escape(key)}"]`);
    const saved = target === 'coverLetter' ? d.coverLetter : d.answers.find(a => a.questionId === target)?.text ?? '';
    const text = field ? field.value : saved;
    const where = target === 'coverLetter' ? 'the cover letter' : L.targetLabel(app, target).replace(/^Q/, 'q');
    if (field?.nextElementSibling?.classList.contains('field-conflict') && !await confirmDialog({ title: 'Replace the newer version?', body: [`The text of ${where} was also changed elsewhere. Removing ${claim} saves your text in its place; the version it replaces stays under Previous versions.`], confirmLabel: 'Save my text' })) return;
    const ok = await task(async () => {
      await patchApp(id, { expectedDraftId: draftId, draft: L.citationRemoval(d, target, claim, text) });
      edits.delete(key); // that text is now saved
      notify(`${claim} removed from ${where}${text !== saved ? ', with your edits to it' : ''}. Saved as a new version; the checks were run again.`);
    });
    if (ok) document.querySelector(`[data-field="${CSS.escape(key)}"]`)?.focus();
  },
  async 'discard-draft'(button) {
    const scope = `draft:${button.dataset.id}`;
    if (![...edits.keys()].some(key => scopeOf(key) === scope)) { notify('No unsaved edits.'); return; }
    if (await confirmDialog({ title: 'Discard your unsaved edits?', body: ['The draft goes back to the last saved version.'], confirmLabel: 'Discard edits', danger: true })) { discardScope(scope); paint(); notify('Edits discarded.'); }
  },
  'dismiss-version'(button) {
    state.newVersions.delete(button.dataset.id);
    paint();
    announce('Notice dismissed.');
    ($('#main [data-action="review-application"]:not([disabled])') ?? $('#main h1'))?.focus();
  },
  async 'review-application'(button) { await record(button, 'reviewed'); },
  async 'submit-application'(button) { await record(button, 'submitted'); },
  async export(button) {
    try { const name = await downloadExport(button.dataset.id, button.dataset.format); notify(`Downloaded ${name}.`); }
    catch (error) { notify(error.message, 'error'); }
  },
  async 'delete-application'(button) {
    const app = state.profile.applications.find(a => a.id === button.dataset.id);
    if (!await confirmDialog({ title: `Delete ${app.company} — ${app.role}?`, body: ['This removes the job, its research, drafts and history from this computer. Facts you confirmed stay. This cannot be undone.'], confirmLabel: 'Delete application', danger: true })) return;
    const ok = await task(async () => { adopt(await api(appPath(app.id), 'DELETE')); discardScope(`draft:${app.id}`); notify(`Deleted ${app.company} — ${app.role}.`); });
    if (ok) location.hash = 'applications';
  },
  async research(button) {
    notify('Researching with in-app AI…');
    await task(async () => { adopt(await api(appPath(button.dataset.id, '/research'), 'POST', {})); notify('Research finished. Check the sources and gaps.'); });
  },
  async draft(button) {
    notify('Drafting with in-app AI (3 to 5 model calls)…');
    await task(async () => { adopt(await api(appPath(button.dataset.id, '/draft'), 'POST', {})); notify('Draft ready. Check every claim and the checks.'); });
  },
  async 'offline-draft'(button) {
    await task(async () => { adopt(await api(appPath(button.dataset.id, '/draft'), 'POST', { offline: true })); notify('Offline template created. Replace every placeholder with your own words.'); });
  },
  async 'export-profile'() {
    await task(async () => {
      const data = await api(profilePath('/export'));
      saveBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `copilot-profile-${L.localDate()}.json`);
      notify('Profile downloaded. The file contains personal data.');
    });
  },
  async 'delete-profile'() {
    const p = state.profile;
    if (!await confirmDialog({ title: `Delete the profile “${p.name}”?`, body: ['All its facts, interview answers, applications, research, drafts and history are removed from this computer. Other profiles, downloads, backups and anything already sent to an AI provider are not affected.'], confirmLabel: 'Delete profile', danger: true })) return;
    await task(async () => {
      await api(profilePath(''), 'DELETE');
      await loadProfiles();
      await selectProfile(L.defaultProfileId(state.profiles, null), { makeActive: false });
      location.hash = 'overview';
      notify('Profile deleted.');
    });
  },
  async 'skip-question'(button) {
    await task(async () => { adopt(await api(profilePath('/interview'), 'PATCH', { skippedQuestionIds: [...new Set([...state.profile.interview.skippedQuestionIds, button.dataset.id])] })); state.interview = null; notify('Skipped. You can come back to it.'); });
    ensureInterview();
  },
  async 'revisit-skipped'() {
    await task(async () => { adopt(await api(profilePath('/interview'), 'PATCH', { skippedQuestionIds: [], completed: false })); state.interview = null; notify('Skipped questions are back.'); });
    ensureInterview();
  },
  async 'finish-interview'() {
    await task(async () => { adopt(await api(profilePath('/interview'), 'PATCH', { completed: true })); state.interview = null; notify('Interview paused. Resume any time.'); });
    ensureInterview();
  },
  async 'resume-interview'() {
    await task(async () => { adopt(await api(profilePath('/interview'), 'PATCH', { completed: false })); state.interview = null; notify('Interview resumed.'); });
    ensureInterview();
  },
  async followup(button) {
    const answer = $('#interview-answer textarea').value.trim();
    if (!answer) { notify('Write an answer first so the follow-up can build on it.', 'error'); return; }
    const epoch = state.epoch; const id = button.dataset.id;
    button.disabled = true;
    try {
      const result = await api(profilePath('/interview/followup'), 'POST', { questionId: id, answer });
      const box = $('#followup-result');
      if (state.epoch !== epoch || !box || $('#interview-answer')?.dataset.question !== id) return;
      box.replaceChildren();
      const wrap = document.createElement('div'); wrap.className = 'warning';
      for (const [tag, text] of [['strong', 'Follow-up question'], ['p', result.question], ['p', result.rationale]]) { const el = document.createElement(tag); el.textContent = text; wrap.append(el); }
      box.append(wrap);
    } catch (error) { notify(error.message, 'error'); }
    finally { if (document.contains(button)) button.disabled = false; }
  }
};
async function record(button, status) {
  const id = button.dataset.id;
  if ([...edits.keys()].some(key => scopeOf(key) === `draft:${id}`)) { notify('Save or discard your edits first, so you record the version you checked.', 'error'); return; }
  const submitted = status === 'submitted';
  const app = findApp(id); const d = app?.draft;
  const ok = await confirmDialog({
    title: submitted ? 'Mark as submitted?' : 'Mark this version as reviewed?',
    body: [d ? `This version was saved ${L.formatDateTime(d.createdAt)} by ${L.draftAuthor(d)}.` : '', submitted ? 'Only do this after you have sent this exact version yourself on the employer\'s website. Nothing is sent for you.' : 'You have checked every claim, the placeholders and the limits in this exact saved version.'].filter(Boolean),
    confirmLabel: submitted ? 'Mark submitted' : 'Mark reviewed'
  });
  if (!ok) return;
  await task(async () => {
    try { adopt(await api(appPath(id, '/record'), 'POST', { status, eventId: crypto.randomUUID(), expectedDraftId: button.dataset.draft })); }
    catch (error) {
      const blocking = error.details?.blockingChecks;
      if (error.status === 422 && Array.isArray(blocking) && blocking.length) {
        // The page refreshes too: the store may have found something this page had not shown yet.
        receiveProfile(await api(profilePath('')));
        throw new Error(`Not marked ${submitted ? 'submitted' : 'reviewed'}. ${L.blockerMessage(findApp(id) ?? app, blocking)} Edit or re-draft those answers, then try again.`);
      }
      if (error.status === 409) { receiveProfile(await api(profilePath(''))); throw new Error('The draft changed elsewhere before you marked it, so nothing was recorded. Read the version now shown, then try again.'); }
      throw error;
    }
    notify(submitted ? 'Marked as submitted.' : 'Marked as reviewed.');
  });
}

// ---------------------------------------------------------------------------
// Event wiring
// ---------------------------------------------------------------------------

document.addEventListener('click', async event => {
  const button = event.target.closest('[data-action]');
  if (!button || button.disabled || !actions[button.dataset.action]) return;
  event.preventDefault();
  await actions[button.dataset.action](button);
});
document.addEventListener('submit', async event => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || form.method === 'dialog') return;
  event.preventDefault();
  if (state.busy || state.stopped) return;
  await submitHandlers[form.id]?.(form);
});
document.addEventListener('input', event => {
  const el = event.target;
  if (el.id === 'fact-query') { state.factFilter.query = el.value; paint(); return; }
  if (el.dataset?.field) track(el);
});
document.addEventListener('change', async event => {
  const el = event.target;
  if (el.dataset?.field && (el.type === 'checkbox' || el.tagName === 'SELECT')) track(el);
  if (el.id === 'profile-select') {
    if (edits.size && !await confirmDialog({ title: 'Switch profile and discard unsaved edits?', body: [`You have ${edits.size} unsaved edit${edits.size === 1 ? '' : 's'} in this profile.`], confirmLabel: 'Switch and discard', danger: true })) { el.value = state.profile?.id ?? ''; return; }
    await task(async () => {
      await selectProfile(el.value || null);
      location.hash = 'overview';
      notify(state.profile ? (state.profile.isDemo ? 'Switched to the synthetic demo. Claude and ChatGPT keep using your own profile.' : `Switched to ${state.profile.name}. Claude and ChatGPT now use this profile.`) : 'Choose or create a profile.');
    });
    ensureInterview();
  } else if (el.id === 'outcome-select') {
    const id = el.dataset.app; const outcome = el.value;
    await task(async () => { await patchApp(id, { outcome }); notify(`Outcome set to ${L.OUTCOME_LABELS[outcome].toLowerCase()}.`); });
  } else if (el.id === 'chat-confirmation') {
    const on = el.checked;
    if (on && !await confirmDialog({ title: 'Turn on chat confirmation?', body: ['Claude or ChatGPT will be able to confirm facts after showing you the exact text and getting your yes in chat.'], confirmLabel: 'Turn on' })) { el.checked = false; return; }
    await task(async () => { adopt(await api(profilePath('/settings'), 'PATCH', { chatConfirmation: on })); notify(on ? 'Chat confirmation is on.' : 'Chat confirmation is off. Facts are confirmed only here.'); });
  } else if (el.id === 'fact-source' || el.id === 'fact-category') {
    state.factFilter[el.id === 'fact-source' ? 'source' : 'category'] = el.value; paint();
  } else if (el.dataset?.cvIndex !== undefined) {
    const index = Number(el.dataset.cvIndex);
    if (el.checked) state.cv.selected.add(index); else state.cv.selected.delete(index);
    paint();
  }
});
document.addEventListener('toggle', event => {
  const key = event.target.dataset?.key;
  if (key) state.open.set(key, event.target.open);
}, true);
window.addEventListener('hashchange', () => {
  state.route = L.parseHash(location.hash);
  // A notice belongs to the page it was shown on; keep one set by the action that navigated.
  if (Date.now() - noticeAt > 1500) notify('');
  if (state.route.newApplication) { state.open.set('new-application', true); history.replaceState(null, '', '#applications'); }
  paint({ routeChange: true });
  ensureInterview();
});
window.addEventListener('beforeunload', event => { if (edits.size) { event.preventDefault(); event.returnValue = ''; } });
let keepAliveTimer;
document.addEventListener('visibilitychange', () => {
  clearInterval(keepAliveTimer);
  if (document.visibilityState === 'visible') schedulePoll(0);
  else { clearTimeout(pollTimer); keepAliveTimer = setInterval(() => { fetch('/api/status', { cache: 'no-store' }).catch(() => {}); }, KEEP_ALIVE_MS); }
});

async function boot() {
  try {
    state.status = await api('/api/status');
    await loadProfiles();
    const id = L.defaultProfileId(state.profiles, localStorage.getItem('copilot-profile'));
    if (id) state.profile = await api(`/api/profiles/${encodeURIComponent(id)}`);
    if (state.route.newApplication) { state.open.set('new-application', true); history.replaceState(null, '', '#applications'); }
    paint({ routeChange: true });
    ensureInterview();
    schedulePoll();
  } catch (error) {
    notify(`Cannot reach the local app: ${error.message}`, 'error');
    $('#main').innerHTML = '<h1>Workspace unavailable</h1><p>Start Application Copilot (<code>npm start</code>), then reload this page. Your saved data is untouched.</p>';
  }
}
boot();
