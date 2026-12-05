# Plugin + local app — build contract (v0.2)

Status: **binding contract for the December 2026 build**. Written 2026-12-05 by the
coordinator. Workers build against this document. If something here is wrong or
impossible, report it to the coordinator; don't silently diverge.

Product goal: help a student apply to jobs quickly and well.
- Answer any application question in the student's own voice, from facts they have
  confirmed.
- Write cover letters and other documents tailored to the employer, using the
  student's strengths plus sourced employer research.
- Never invent experience.

## 1. Shape

| Piece | Path | Role |
|---|---|---|
| Shared core | `src/` | Data model + store, data folder, checks, export, CV import, research verification. Imported by the app and the MCP server. |
| Local app | `src/server.mjs`, `public/` | Workspace in the browser: confirm facts, voice, applications tracker, research, drafts, edit, export. In-app AI (OpenAI key) stays optional and unchanged. |
| MCP server | `src/mcp/` (`server.mjs` entry, `protocol.mjs`, `tools.mjs`) | Local stdio MCP server exposing §5 tools over the shared core. Zero npm dependencies. |
| Skills | `skills/<name>/SKILL.md` (+ `references/`) | The method, shared by Claude and ChatGPT/Codex. |
| Plugin manifests | `.claude-plugin/`, `.mcp.json`, plus the OpenAI/Codex manifest files | **The repository root is the plugin root.** No top-level `bin/` directory, ever (it blocks claude.ai/Cowork installs). |
| Evals | `evals/` | Plugin eval cases (synthetic students, real public employers). |

Runtime: Node ≥ 24, **no npm dependencies** (stdlib only). Everything works on Windows,
macOS and Linux. Tests: `npm test` (node:test), green on Windows and Linux.

## 2. Data folder

`src/paths.mjs` exports:

- `resolveDataDir({ env = process.env, platform = process.platform, homedir = os.homedir() } = {})`. Resolution order:
  1. `env.COPILOT_DATA_DIR`, if non-empty.
  2. Windows: `%APPDATA%\application-copilot`, falling back to `<home>\AppData\Roaming\application-copilot`.
  3. macOS: `~/Library/Application Support/application-copilot`.
  4. Others: `${XDG_DATA_HOME:-~/.local/share}/application-copilot`.
- `LEGACY_DATA_DIR`: the repo's `.data/`. Also `migrateLegacyData({ from, to })`. If `to/state.json` is missing and `from/state.json` exists, it **copies** the file (never moves it), sets mode 0600 where supported, and returns `{ migrated: true, from }`.
- `resolvePort(env)`: `COPILOT_PORT`, else `PORT`, else **4317**.
- `exportsDir(dataDir)`: `<dataDir>/exports`.

The local app and the MCP server both resolve the data folder this way, so they share
one `state.json`.

## 3. Store (`src/store.mjs`): multi-process safe, schema v2

**Concurrency.** There is no lifetime lock.
- **Mutations:**
  - Each mutation takes `.writer.lock` with exclusive create. The lock file holds JSON `{pid, hostname, token, acquiredAt}`.
  - Inside the lock it re-reads `state.json` fresh from disk, validates it, applies the change, persists atomically (tmp file, fsync, rename), then releases the lock.
  - Acquisition retries with backoff for up to 10 s, then fails with HTTP-style status 503.
  - A lock is broken as stale if it is older than 30 s, or if its pid is dead on the same host.
  - On Windows, rename retries on `EPERM`/`EBUSY`/`EACCES` for up to about 1 s.
- **Reads** always see the latest committed file. Caching by mtime and size is fine.
- **Multiple instances:** several `BrainStore` instances, in one process or many, may use the same directory at once. Writes from one are visible to the others.
- **Status codes:** errors keep their existing HTTP-style statuses: 400, 404, 409, 422, 500 and 503.

**Schema v2.** The root is `{ version: 2, activeProfileId: string|null, profiles: [...] }`.
- A v1 file is upgraded on first write and read as v2 in memory. The upgrade preserves every existing field and value and adds defaults:
  - `activeProfileId`: the first non-demo profile, else `null`.
  - Each profile: `writingSamples: []`, `settings: { chatConfirmation: false, spelling: 'auto' }`.
  - Each memory: `code`, assigned `F1`, `F2`… in array order per profile, and `confirmedVia: 'app'` if verified, else `null`.
  - Each application: `deadline: ''`, `outcome: 'none'`, `notes: ''`, `roleRevision: 0`, `previousDrafts: []`.
- Validation stays strict (reject corrupt data; never silently repair).

**Sectors** (profile and application) grow from `tech|finance` to:
`tech, finance, consulting, engineering, law, marketing, public-sector, healthcare, research, creative, other`.
The interview bank is unchanged: common questions, plus the tech and finance packs when
those sectors are selected.

**New and changed fields**

| Object | Field | Rules |
|---|---|---|
| profile | `writingSamples[]` | `{id, label (≤200), text (≤20000), createdAt}`, max 10. Add or delete bumps `brainRevision` and marks drafts stale, like `writingPreferences`. |
| profile | `settings` | `chatConfirmation: boolean` (default false). `spelling: 'auto'\|'en-GB'\|'en-US'`. Changing settings does **not** bump `brainRevision`. |
| memory | `code` | `F<n>`, unique per profile, never reused. New memories get max+1. |
| memory | `confirmedVia` | `'app'\|'chat'\|null`. |
| memory | `source.kind` | Free string as now. Conventional values: `cv, chat, document, interview, user, demo, application`. |
| application | `deadline` | `''` or `YYYY-MM-DD`. |
| application | `outcome` | `none\|interview\|offer\|rejected\|withdrawn`. |
| application | `notes` | ≤ 10000 chars. |
| application | `roleRevision` | Bumps when `company, role, sector, url, companyUrl, jobDescription` change. |
| application | `previousDrafts[]` | Up to 5 earlier drafts, newest first. A draft is pushed here whenever a new draft or an edited draft replaces it. |

**Revision rules for `updateApplication`:**
- Changing any role field (`company, role, sector, url, companyUrl, jobDescription`) does what happens today: discard research, bump `inputRevision`, mark the draft stale. It also bumps `roleRevision`.
- Changing **only `questions` or `location`** bumps `inputRevision` and marks the draft stale, but **keeps research**.
- Changing `deadline`, `notes` or `outcome` bumps no revision and stales nothing.

**Host research** (`mode: 'host'`): research the host model (Claude/ChatGPT) did with its
own web tools and recorded through MCP. `saveHostResearch(profileId, appId, research)`
stores:

```
{ mode:'host', status:'researched'|'incomplete', host, summary, companyFacts:[claim], requirements:[claim],
  hiringPriorities:[claim & {inference:true, supportingClaimIds:[id]}], unknowns:[string], sources:[{url,title}],
  retrievedAt, warnings:[string], id, inputRevision, roleRevision }
claim = { id, text, sourceUrls:[url], supportExcerpt, verification:{ status:'verified'|'not_found'|'unreachable'|'blocked'|'skipped', checkedAt, url|null, detail } }
```

- **Status:** `researched` when there is at least one company fact AND at least one requirement; otherwise `incomplete`.
- **Claim IDs:** unique strings of at most 40 chars. A missing ID defaults to `fact-<n>`, `req-<n>` or `pri-<n>` (1-based position in its list).
- **Supporting claims:** `supportingClaimIds` must name company-fact or requirement IDs.
- **Currency:** host research is *current* while `research.roleRevision === application.roleRevision` and it is at most 30 days old.

Existing cloud/offline research keeps its current rules.

**Host drafts** (`mode: 'host'`): `saveHostDraft(profileId, appId, input)`. The input is
`{ baseDraftId: string|null, coverLetter?, answers:[{questionId,text,evidenceIds,researchIds}], missingFacts?, critique?, host? }`.
- **Concurrency guard:** `baseDraftId` must equal the current draft id, or `null` when there is no draft. Otherwise the save fails with 409 and the message "draft changed since you read it", so human edits are never overwritten blindly.
- **Partial saves:** `answers` may cover a subset of the questions.
  - Any question not in the input carries over its answer from the base draft, with the check `carried_over` (improve) if that base draft was stale.
  - With no base draft, a missing question gets `''`.
  - The same carry-over applies to `coverLetter`.
- **Evidence references:**
  - `evidenceIds` accept memory UUIDs **or** codes (`F12`). They are normalised to UUIDs and must name **verified** facts; otherwise 422 lists the bad references.
  - `researchIds` must name claims in the application's current research; otherwise 422.
- **Draft object:** the stored draft is
  `{ mode:'host', coverLetter, answers, evidenceIds (union), researchIds (union), missingFacts, warnings, checks, critique|null, host, id, brainRevision, inputRevision, researchId, createdAt, stale:false, humanEdited:false }`.
- **Checks:** `checks` = `checkDraft(...)` from `src/checks.mjs` (§4).
- **Critique:** `critique` is `{summary ≤10000, issues:[{target, category, severity:'must_fix'|'improve', detail}]}`, model-supplied and advisory.

**Recording.** `recordApplication` (reviewed/submitted) works for host drafts with today's
rules: the draft is current and not stale, and every answer is non-empty and within limits.
For host drafts, the cloud-research requirement is replaced by "if research exists it is
current".

**New store methods.** All of them are atomic under the lock and return the updated
profile, unless noted.

- `getActiveProfileId()`, `setActiveProfile(profileId)`.
  - `createProfile` sets the new profile active when none is active.
  - `deleteProfile` clears `activeProfileId` if it pointed to the deleted profile.
- `proposeMemories(profileId, items[])`
  - Bulk-adds pending facts, max 100 per call.
  - Skips items whose normalised content (lowercase, collapsed whitespace) equals an existing non-rejected fact.
  - Returns `{ profile, created:[{id, code}], skipped:[{index, reason, existingCode}] }`.
- `reviewMemories(profileId, decisions[], { via:'app'|'chat' })`
  - Atomic bulk confirm/reject. Each decision is `{memoryId (uuid or code), action:'confirm'|'reject', content?}`.
  - Supersession works as in `reviewMemory`.
  - `via:'chat'` requires `settings.chatConfirmation === true`, otherwise 403.
  - Sets `confirmedVia`.
- `addWritingSample(profileId, {label, text})`, `deleteWritingSample(profileId, sampleId)`.
- `updateSettings(profileId, {chatConfirmation?, spelling?})`.
- `deleteApplication(profileId, appId)`.
- `restoreDraft(profileId, appId, previousDraftId)`
  - Moves that previous draft back to current: marked stale if its revisions no longer match, and `humanEdited` keeps its value.
  - Pushes the replaced draft into `previousDrafts`.
- `saveHostResearch`, `saveHostDraft` (above).
- `findMemory(profile, ref)` helper: accepts a UUID or a code.

The existing methods and their tests keep working, with these exceptions:
- Assertions about the old exclusive lifetime lock are rewritten to test the new multi-instance behaviour.
- Assertions about the `tech|finance` sector limit are rewritten.

## 4. Pure modules (no I/O except `verify.mjs`'s injected fetch)

**`src/checks.mjs`**

- `countWords(text)`: `text.trim().split(/\s+/u).filter(Boolean).length`.
- `countChars(text)`: number of code points.
- `classifyQuestion(text)`: one of `factual|motivation|behavioral|technical|commercial|other`.
- `checkDraft({ application, draft, profile })` returns `[{ target, code, severity, detail }]`. `target` is `'coverLetter'`, a questionId, or `'draft'`.

**must_fix** check codes:

| Code | Fires when |
|---|---|
| `missing_question` | A question has no answer entry. |
| `empty_answer` | An answer is empty. |
| `over_word_limit` | An answer is over its word limit. |
| `over_char_limit` | An answer is over its character limit. |
| `placeholder_left` | The text contains `[CONFIRM`, `[TODO`, `[Answer required`, `[INSERT`, `XXX`, `[Company`, or `{{`. |
| `behavioral_without_evidence` | A behavioural question cites no evidence. |

**improve** check codes:

| Code | Fires when |
|---|---|
| `under_length` | An answer uses less than 60% of its word limit, or less than 50% of its character limit. |
| `motivation_without_research` | A motivation answer cites no research. |
| `company_not_named` | A motivation answer or cover letter never names the company. |
| `ai_phrase` | A curated list of AI-sounding or clichéd phrases matches. List each hit; export the list as `AI_PHRASES`. |
| `spelling_variant` | Spelling is US while settings say en-GB, or the reverse, from a curated list of unambiguous pairs. |
| `repeated_evidence` | The same fact is cited in more than 2 answers. |
| `not_first_person` | A non-factual answer over 40 words has no I/my/me. |
| `cover_letter_length` | A non-empty cover letter is under 200 or over 450 words. |
| `generic_opening` | The cover letter or an answer opens with "I am writing to…", "I am excited to apply…" and similar. |
| `carried_over` | Set by the store, not by `checkDraft`. |

The checks are deterministic, conservative (few false positives) and documented in code.

**`src/export.mjs`**
- `exportApplication({ profile, application, format:'markdown'|'text' })` returns a string with these parts:
  1. Header: company, role, deadline, job URL.
  2. Cover letter.
  3. Each question with its answer, word/char counts and limits.
  4. Open items: missing facts and must-fix checks.
  5. Research sources.
- `exportFileName(application, format)` returns a safe slug such as `acme-software-intern-2026-12-05.md`.

**`src/cv.mjs`**
- `parseCv(text, { maxFacts = 150 } = {})` returns `{ facts:[{category,label,content}], warnings:[] }`. It is a deterministic heuristic:
  - Detect section headings: Education, Experience, Projects, Skills, Leadership, Activities, Awards, Certifications, Interests, Volunteering, Publications.
  - Split bullets (`•`, `-`, `*`, `–`, `·` and numbered bullets) and re-join wrapped lines.
  - Take the label from the nearest preceding title line (role/organisation/date). The category comes from the section.
  - Never invent text: `content` is the student's own words.

**`src/verify.mjs`**
- `isPublicHttpUrl(url)`: http/https only.
  - Rejects credentials, IP-literal hosts and private or link-local ranges.
  - Rejects `localhost` and `*.localhost`, `.local` names, and single-label hosts.
- `htmlToText(html)`: drops script/style/noscript, removes tags, decodes entities, collapses whitespace.
- `excerptMatches(pageText, excerpt)`: normalised containment. It ignores case, unifies quotes and dashes, collapses whitespace and tolerates ellipses between fragments.
- `async verifyClaims(claims, { request, lookup = dns.promises.lookup, timeoutMs = 10000, totalTimeoutMs = 45000, maxBytes = 3_000_000, concurrency = 4, maxUrls = 50 } = {})` returns `[{ id, status, url, checkedAt, detail }]`. Each connection goes through `node:http`/`node:https` with a guarded `lookup` that is the only DNS resolution for that connection (no DNS rebinding); the built-in `fetch` is never used. `request` is the test seam (`fetchImpl` is still accepted for fake fetches). `excerptProblem(excerpt)` explains why an excerpt is too weak to verify (`null` when it is strong enough).
  - Statuses are `verified|not_found|unreachable|blocked|skipped`.
  - It fetches each URL once, with GET, no cookies or credentials, and at most 3 redirects, each re-checked as public.
  - DNS answers that resolve to private addresses are treated as `blocked`.
  - It never throws for a single bad URL.

## 5. MCP tools (`src/mcp/tools.mjs`)

Every tool:
- Takes an optional `profileId`. The default is `activeProfileId`, else the only non-demo profile. Otherwise it returns an error telling the model to call `create_profile`.
- Returns a JSON object both as `structuredContent` and as pretty JSON text `content`.
- Signals user-fixable problems with `isError: true` and a plain-English message saying what to do next.
- Sets annotations: `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`.

Tool names (bare, snake_case):

| Tool | RO | Input → output (summary) |
|---|---|---|
| `get_workspace` | ✓ | `{}` → `{ dataDir, workspaceUrl\|null, profile:{id,name,sectors,counts:{confirmedFacts,pendingFacts,writingSamples,applications},settings,interview:{answered,total}}\|null, nextSteps:[string] }` |
| `create_profile` | | `{ name, sectors[] }` → profile summary; sets it active |
| `list_facts` | ✓ | `{ status?: 'confirmed'(default)\|'pending'\|'all', query?, category?, limit?≤200 }` → `{ facts:[{id,code,category,label,content,status,source}] }`. A query ranks by term overlap, as `context.mjs` does |
| `propose_facts` | | `{ facts:[{category,label,content,source?:'cv'\|'chat'\|'document'\|'interview', supersedes?:id\|code}] ≤100 }` → `{ created:[{id,code}], skipped:[...], confirmHow:string }`. Facts are **pending**. `confirmHow` explains workspace confirmation, or chat confirmation if it is enabled |
| `confirm_facts` | | `{ decisions:[{fact:id\|code, action:'confirm'\|'reject', content?}] }`. **Only works when the student enabled chat confirmation in the app**; otherwise `isError` with the workspace URL. The tool description tells the model it must have shown each fact's exact text to the student and received explicit approval in this conversation |
| `get_voice` | ✓ | `{}` → `{ writingPreferences, spelling, samples:[{id,label,text}] }` |
| `update_voice` | | `{ writingPreferences?, spelling?, addSample?:{label,text}, removeSampleId? }` → voice |
| `get_interview` | ✓ | `{ limit?≤10 }` → `{ progress, nextQuestions:[{id,section,prompt,hint}] }` |
| `save_interview_answer` | | `{ questionId, answer }` → `{ fact:{id,code,status:'pending'} }` |
| `list_applications` | ✓ | `{ filter?: 'active'(default)\|'all'\|'submitted' }` → `[{id,company,role,sector,deadline,status,outcome,questionCount,research:status\|null, draft:{id,stale,mustFix,improve}\|null, updatedAt}]`, sorted by deadline (blank deadlines last) |
| `get_application` | ✓ | `{ applicationId }` → full application: questions with limits, research with verification, draft with per-answer `{words,chars}`, citations (`evidence`, `researchIds`; for the letter `coverLetterEvidence`, `coverLetterResearchIds`) and checks, `previousDrafts` (ids/dates only), history summary |
| `save_application` | | `{ applicationId?, company, role, sector, url?, companyUrl?, location?, deadline?, jobDescription, questions?:[{id?,text,maxWords?,maxChars?}], notes?, aiPolicy?:{status,quote?,url?} }`. Creates, or updates when `applicationId` is given (partial fields allowed then) → summary + `{researchKept:boolean}`. `aiPolicy.url` is an http(s) URL, or `posting` when the saved job description states the policy |
| `save_research` | | `{ applicationId, summary, companyFacts:[{id?,text,sourceUrls[],excerpt}], requirements:[...], hiringPriorities:[{id?,text,sourceUrls[],excerpt,supportingClaimIds[]}], unknowns?, host? }` → `{ researchId, status, verified:n, unchecked:n, total:n, claims:[{id,verification}], keptResults?:[id], hint?, next?, note? }`, all from the stored research. **Closed-world**: it never touches the network. `posting` excerpts are checked locally; new or changed web excerpts are saved with status `unchecked`. A claim whose id, sources and excerpt are unchanged keeps its earlier verification (`keptResults` lists those ids). `next` names only the web claims that still need `verify_research` (`unchecked` or `unreachable`; a kept `not_found` needs a new excerpt or source, not another fetch), and adds a line when the draft still cites a `not_found` claim |
| `verify_research` | | `{ applicationId, claimIds? }` → `{ status, verified:n, unchecked:n, total:n, checked:[id], claims:[{id,verification}], hint?, applicationStatus?, draftChecks?, nextSteps? }`. **openWorld** (it fetches sources), idempotent. Default: every claim with a web source that is `unchecked`, `not_found` or `unreachable`. Writes with `store.updateResearchVerification` (current research only, 409 if it changed; no revision moves, the draft stays current, and its `research_not_found` and `research_unverified` checks are recomputed in place). When the application has a draft, `draftChecks` lists the draft's research checks (`research_not_found`, `research_withdrawn`, `research_unverified`: `{target,code,severity,detail}`) and `nextSteps` says what to rewrite before review or submission and which cited claims to tell the student couldn't be checked; both are absent when there is no draft. When a new blocking check reopens a `reviewed` application (the store sets it back to `draft`; a `submitted` one keeps its status), the result carries `applicationStatus: "draft"` and `nextSteps` says it went back to draft and needs another review. A page that needs JavaScript to show its text is `skipped` with that reason, not `not_found`. If the host refuses or the student declines, claims stay `unchecked` and can still be cited |
| `check_draft` | ✓ | `{ applicationId, coverLetter?, coverLetterEvidenceIds?, coverLetterResearchIds?, answers:[{questionId,text,evidenceIds?,researchIds?}] }` → `{ checks, counts }`. Dry run, nothing saved. The letter's citations are validated like an answer's (422 `badEvidenceIds` / `badResearchIds`) and only accepted with `coverLetter` |
| `save_draft` | | `{ applicationId, baseDraftId:string\|null, coverLetter?, coverLetterEvidenceIds?, coverLetterResearchIds?, answers:[...], missingFacts?, critique?, host? }` → `{ draftId, checks, counts, mustFix:n }`. The draft stores the letter's citations; a partial save without `coverLetter` carries them over under the answers' rule (a cited fact no longer confirmed gives `evidence_withdrawn` on `coverLetter`). Draft-level `evidenceIds`/`researchIds` are the union of the answers' and the letter's |
| `export_application` | | `{ applicationId, format?: 'markdown'\|'text' }` → `{ text, file }`. Writes to `exportsDir` |
| `update_application_status` | | `{ applicationId, event?: 'reviewed'\|'submitted', outcome? }` → summary. Event IDs are server-generated, and the current draft id is used. `reviewed` and `submitted` are both refused while a check in `REVIEW_BLOCKING_CODES` is open |
| `open_workspace` | | `{ open?: boolean=true }` → `{ url, started:boolean }`. If the app isn't answering on `resolvePort()`, starts it detached (`process.execPath src/server.mjs`, same data dir, `COPILOT_IDLE_EXIT_MINUTES=120` unless already set), waits ≤ 8 s, and opens the browser if `open` is set |

The local app's `GET /api/status` must include `app: 'application-copilot'` and `version`,
so `open_workspace` can tell it apart from an unrelated service on the port.

Server `instructions` (from MCP initialize):
- What the tools are for.
- Facts must be confirmed by the student.
- Cite fact codes and research claim IDs.
- Never invent experience.
- Use the skills for the method.

## 6. Skills (shared by Claude and ChatGPT/Codex)

| Skill | Trigger | What it does |
|---|---|---|
| `apply-to-job` | "help me apply to …", "answer these application questions", "answer this question for my X application" | Full flow: intake, save application, research (or reuse), evidence, per-question plan, draft in the student's voice, self-critique, `check_draft`, fix, `save_draft`, present paste-ready answers and gaps |
| `write-cover-letter` | "cover letter for …" | Tailored letter with research and evidence; same save path (`coverLetter`) |
| `research-employer` | "research <company/role>" or when `apply-to-job` needs it | Official sources first; excerpts; requirements vs inferred priorities; dated news; `save_research` |
| `build-profile` | "set up my profile", "here's my CV", "interview me" | CV → atomic facts (`propose_facts`), adaptive interview, writing samples and voice, then confirmation |

All skills:
- Work **without** the tools as well. Plain chat on web or mobile, or a host without the server: they work from what the student pastes and say that nothing is saved.
- Never invent facts.
- Write in first person as the student, mirroring their writing samples.
- Respect limits.
- Use UK conventions when spelling is `en-GB`.
- Keep reference material inside each skill's own folder (`references/*.md`), because skills cannot rely on each other's files.

## 7. Local app additions (UI + API)

- Uses `resolveDataDir()` / `resolvePort()` and migrates legacy `.data/`. Prints the URL and the data folder.
- Polls for external changes every 4 s while visible, then re-renders with a small "Updated by Claude/ChatGPT" notice when the profile revision changes.
- **Brain:**
  - A pending review queue with confirm/reject/edit and "Confirm all shown".
  - Filters by source and category.
  - CV paste import: parse, preview, then save as pending.
- **Voice:** writing preferences, spelling, writing samples.
- **Applications:**
  - Tracker list sorted by deadline, with due badges, status, outcome and draft state.
  - Detail view:
    - Job and questions, with limits.
    - Research, with verification badges and sources.
    - Draft, with live counters, checks, per-answer copy buttons, edit/save and previous versions/restore.
    - Reviewed/submitted, outcome, export download and delete.
- **Settings:** chat confirmation toggle with a clear explanation, data folder path, plugin install instructions, and the existing provider/consent settings.
- Follows `DESIGN.md` (tokens, accessibility, states).

## 8. Out of scope

Hosting, accounts, form autofill or submission, Python backend changes, and pushing or
publishing anything. A licence and public release are the user's decision.
