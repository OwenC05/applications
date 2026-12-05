# API and module contract — Application Copilot

The sections below describe the preserved Node MVP. The additive Python evidence
API uses `/api/evidence`; its workbench is separate. Python workspace data
services use `/api/workspace`, documented below. Research, drafting, durable
jobs and browser capabilities are separate implementation gates.

All JSON API requests except GET /api/status require X-Copilot-Token. The token is served only inside the workspace page (GET / or /index.html, as <meta name="copilot-token" content="…">, with Cache-Control: no-store); /api/status never returns it. A page that gets a 403 after the app restarts re-reads the page for the new token, checks its profile still exists, and retries once. Mutations require application/json. Bind 127.0.0.1; host/origin checks; no CORS; no provider keys in client responses. Envelope: success JSON data directly; failure {error,message?} with status 400/403/404/409/413/422/502/503 as applicable.

## Store module (src/store.mjs)
Export class BrainStore, constructor({directory}); synchronous methods and serialized atomic writes. ID lookup checks profile ownership for every nested resource. Persist data in directory/state.json; no dependencies/secrets. Return deep-cloned objects. Errors carry status.

Sectors (exported as SECTORS; used for profiles and applications): tech|finance|consulting|engineering|law|marketing|public-sector|healthcare|research|creative|other. The interview bank is unchanged: common questions plus the tech and finance packs when those sectors are selected.

Profile: {id,name,sectors:[one or more SECTORS],isDemo:false,cloudConsent:false,writingPreferences:'',revision,brainRevision,createdAt,updatedAt,memories:[],interview:{answers:[],skippedQuestionIds:[],completed:false},applications:[]}.
Memory: {id,category,label,content,status:pending|verified|superseded|rejected,source:{kind,id?,label?},supersedes:null|id,createdAt,confirmedAt:null|string}. Pending cannot silently overwrite verified memory. Only verified changes increment brainRevision. Source and extracted content are untrusted text.
Application: {id,company,role,sector (one of SECTORS),location,url,companyUrl,jobDescription,questions:[{id,text,maxWords:null|number,maxChars:null|number}],status:draft|reviewed|submitted,inputRevision,createdAt,updatedAt,research:null|object,draft:null|object,history:[]}.
Draft provider shape: {mode:offline|cloud,coverLetter,answers:[{questionId,text,evidenceIds:[],researchIds:[]}],evidenceIds:[],researchIds:[],missingFacts:[],warnings:[],quality?:null|object}. Store adds id,brainRevision,inputRevision,researchId,createdAt,stale:boolean,humanEdited:boolean. Research shape described below; store adds id,inputRevision. Sources and research are public company info, not personal facts.

Optional quality: {version:1,status:assessed|needs_work|stale,checkedAt:ISO,rewriteCount:0|1,summary,questionPlans:[{questionId,kind:factual|motivation|behavioral|technical|commercial|other,approach,evidenceIds:[],researchIds:[],missingFacts:[]}],issues:[{target:coverLetter|questionId,category:truthfulness|specificity|role_fit|question_coverage|clarity|format|voice,severity:must_fix|improve,detail,evidenceIds:[],researchIds:[]}]}. Strict schema/enums, exact current question coverage and known verified/research refs when saving. Assessed requires no unresolved issues, missing facts or limit violations and is an advisory editorial pass only. Legacy/offline absent/null remains valid. Prose/input/brain/research changes stale the assessment; clients cannot supply or edit quality. History retains its immutable assessment snapshot; historical/stale reference IDs are structurally validated because replaced research is not retained.

Methods:
- listProfiles() -> metadata array (no memories/answers/applications).
- createProfile({name,sectors,isDemo?:false}) -> full profile. Only internal server demo creation sets isDemo:true; ordinary create-profile endpoint never accepts synthetic facts or this flag.
- getProfile(profileId) -> full profile.
- updateProfile(profileId,{name?,sectors?,cloudConsent?,writingPreferences?}) -> full profile. Ignore/reject arbitrary fields; changing generation settings makes derived drafts stale.
- deleteProfile(profileId) -> {deleted:true}; erase all app-held profile content.
- addMemory(profileId,{category,label,content,source?,supersedes?}) -> full profile; ALWAYS pending.
- reviewMemory(profileId,memoryId,{action:confirm|reject,content?}) -> full profile. Confirm corrected item explicitly supersedes referenced old item and invalidates drafts.
- deleteMemory(profileId,memoryId) -> full profile. Forget removes active/pending item, its directly linked interview source answer, and clears derived drafts/approved history content referencing it. Drafts, previous drafts and history are cleared only when a removed fact was ever confirmed (verified or superseded); pending and rejected facts cannot be cited, so deleting them keeps drafts. Document scope; external downloads/cloud retention excluded. Other verified items are not silently edited.
- saveInterviewAnswer(profileId,{questionId,question,section,answer}) -> full profile. Persist answer (id + timestamps) and pending memory proposal only; no auto-verification. Progress derives answered/skipped IDs. Re-answer creates a new pending version, never replaces verified content silently.
- setInterviewProgress(profileId,{skippedQuestionIds?,completed?}) -> full profile.
- createApplication(profileId,{company,role,sector,location?,url?,companyUrl?,jobDescription,questions?}) -> full profile.
- updateApplication(profileId,applicationId,patch) -> full profile; patch only input fields or editable draft {coverLetter?,coverLetterResearchIds?,answers?:[{questionId,text,researchIds?}]}. On a host draft, an answer's researchIds and the coverLetterResearchIds are that target's new full citation list and can only remove citations: a list naming an id the target does not cite now is 422 naming the ids (details.badResearchIds), and nothing is saved; the draft-level researchIds union and the research checks are then recomputed. Other drafts refuse citation lists with 422. Editing role/JD/questions/domain increments inputRevision and invalidates research/draft. Editing generated prose preserves reference IDs but marks human edits; never promotes embedded facts. Optional expectedInputRevision must equal the current inputRevision, else 409 "The application changed since you read it; read it again and resend." A draft edit for a question with no answer entry yet creates the entry (in question order); an unknown question ID is 422. Changing aiPolicy re-applies the ai_policy_banned check to the current host draft without staling it.
- saveResearch(profileId,applicationId,research,{expectedInputRevision}) -> full profile; reject 409 if input changed during async request; stale prior draft on new research.
- saveDraft(profileId,applicationId,draft,{expectedBrainRevision,expectedInputRevision,expectedResearchId,expectedDraftId,expectedHistoryLength}) -> full profile; reject 409 on concurrent memory/input/research OR draft/history change (null draft ID means no previous draft; history length starts at 0). These REQUIRED guards prevent in-flight generation overwriting a newer human edit, review or submission. Record current input/brain revisions. Every save/edit gives the draft a new id/version and clears current-version review approval.
- recordApplication(profileId,applicationId,{status:reviewed|submitted,eventId,expectedDraftId}) -> full profile. Require expectedDraftId to equal current draft ID (409 if stale UI), and current nonstale draft; submitted requires prior review; dedupe eventId. Capture approved wording/history separately from facts; never feed history prose to AI as factual evidence. On review create PENDING application-answer memory candidates for edited/new answer prose (not verified). Never treat unconfirmed candidates as writing-example facts. Preserve idempotency. Editable-draft PATCH also carries expectedDraftId and rejects mismatch rather than overwriting unseen prose. reviewed and submitted are refused with 422 (details.blockingChecks: [{target,code}]) while the current draft has a placeholder_left, evidence_withdrawn, role_changed, research_not_found or research_withdrawn check (REVIEW_BLOCKING_CODES). Submission is final for status: once submitted, research saves (host or cloud), input and draft edits, new drafts and restores never demote status or touch history (they may make the working draft stale); a later reviewed event keeps status submitted, and recording submitted again needs reviewed of the current draft as the latest event.

History entries are immutable snapshots: eventId, status, timestamp, draftId/version, approved coverLetter/answers, evidenceIds. Submitted must reference the EXACT current reviewed draft snapshot; an edit clears review and cannot inherit old approval. Application input edits invalidate derived data. Several app servers, MCP servers and store instances may share one data directory: each write takes a short per-write lock (.writer.lock), re-reads state.json and replaces it atomically; a busy lock is retried for up to 10 s, then the write fails with 503, and a lock left by a dead process or older than 30 s is broken. Failed persistence must not update live in-memory state; corrupt/malformed storage must fail visibly, never reset to an empty brain. Atomic writes use a private temp file, persist before acknowledgement, and retain prior valid state on failure. Test write failure/concurrent requests/restart.

Applications carry aiPolicy {status:unknown|none_found|allowed|conditional|own_draft_first|banned, quote:'' (≤1000), url:'' or http(s) (≤2000), checkedAt:'' or YYYY-MM-DD or ISO}, default status unknown; setting it bumps no revision, and banned makes host-draft saves and previews append the must_fix check ai_policy_banned. Host research claims carry publishedAt ('' or YYYY-MM-DD), and sourceUrls may include 'posting' (the job description saved on the application), which sources list as {url:null,title:'Saved job posting'}, never as a URL.

Drafts record roleRevision. A partial host-draft save that carries an answer over keeps its text and adds the must_fix check evidence_withdrawn when a fact it cited is no longer confirmed (detail such as "F1 was replaced by F7; re-draft this answer from current facts."), and role_changed when the base draft was written for an earlier roleRevision (the carried cover letter too); re-saving or editing that text clears them. saveHostResearch(profileId,applicationId,research,{expectedRoleRevision?,expectedInputRevision?}) refuses with 409 "The role changed while sources were being checked; research again." when either moved. Legacy .data/state.json is also imported into a data folder whose state.json has no profiles and no write since it was created (root revision 0), keeping that file as state.before-import-<time>.json; a folder with profiles or any user write is never replaced.

Research citation checks (store-computed, on host drafts; each answer and the cover letter is checked against the research ids it cites, and a cited hiring priority counts through its supportingClaimIds):
- research_not_found (must_fix): a cited claim's excerpt was not found on its source page (verification status not_found).
- research_unverified (improve): a cited claim is not confirmed yet (unchecked, unreachable, blocked or skipped).
- research_withdrawn (must_fix): carried-over text cited a research claim that is no longer in the application's research; like evidence_withdrawn, re-saving or editing that text clears it.
research_not_found and research_unverified are computed only while the draft is built on the current research (draft.researchId equals research.id); a stale draft keeps the ones it has. They are recomputed on every host-draft save, preview and edit, and in place by updateResearchVerification(profileId,applicationId,{researchId,results:[{id,verification}]}), which changes only those claims' verification fields: no revision moves, the draft keeps its id and stays current, and a cited claim now not_found blocks review. If that adds a blocking check while the application is reviewed, the application is reopened (status draft); a submitted one keeps its status. updateResearchVerification refuses with 409 when the research was replaced since researchId was read. A restore and an aiPolicy change re-run the same derivation.

## Opening the store (src/open-store.mjs)
openStore({env?,directory?,checkDraft?}) -> {store,dataDir,migrated,legacySkipped}. An explicit directory wins over COPILOT_DATA_DIR, which wins over the per-user default (resolveDataDir). Legacy .data/ is copied (never moved) only into the default folder, per the rules above; migrated is true when it was. legacySkipped is null, or {from:<legacy folder>} when nothing was copied because the data folder already had data (profiles or any write) and the legacy state.json holds a non-demo profile that folder lacks (by id), or cannot be read; both are left as they are, so data copied earlier does not trigger it again, and npm start prints "Found older data in <from>. It was not copied because this data folder already has data. Both were left as they are."

## Interview module (src/interview.mjs)
Export QUESTION_BANK (minimum 40 substantive items spanning tech/finance/common), getInterviewQuestions(sectors), getInterviewProgress(profile), getNextQuestion(profile). Question {id,section,prompt,hint,sector:common|tech|finance}. 45–60 min target, no enforced timer or completion barrier. All output from user's own profile.

## Provider/context modules
src/context.mjs export buildContext(profile,application): role + researched company brief + relevant active verified evidence + explicit writingPreferences only. NEVER include pending/rejected/superseded facts, raw interview history, other profiles, approved factual prose or secrets.
src/ai.mjs export createAI({apiKey,model,fetchImpl?,clock?,timeoutMs?}) -> {status(),research(application,{consent,checkpoint?}),draft(profile,application,{consent,offline?,checkpoint?}),followup(profile,{question,answer,section},{consent,checkpoint?})}. status -> {configured,model}. Optional checkpoint runs before EACH cloud transmission; its status-bearing errors propagate unchanged. Server supplies a persisted-consent/ownership/version guard. Offline paths make zero requests.
Cloud opt-in/key gates apply BEFORE any network request. research payload has no personal profile. With no key/consent research returns honest {mode:'offline',status:'not_researched',summary,companyFacts:[],requirements:[],hiringPriorities:[],sources:[],unknowns:[],warnings:[],retrievedAt:null}; must not pretend company research occurred. Cloud draft REQUIRES valid current cloud research; no unsourced fallback labelled cloud/tailored. Offline draft uses exact verified evidence and pasted role data, visibly generic/template mode. followup offline uses substantive deterministic deepening question and PENDING proposals, not invented facts.
Research cloud output: {mode:'cloud',status:'researched',summary,companyFacts:[{id,text,sourceUrls:[]}],requirements:[{id,text,sourceUrls:[]}],hiringPriorities:[{id,text,sourceUrls:[],inference:true}],sources:[{url,title}],unknowns:[],warnings:[],retrievedAt:ISO}. Actual tool-returned source URLs + declared official employer/ATS domains; invented citations rejected. Two calls (sourced web search then strict structured normalization) acceptable and preferred if combined schema support not runtime verified. Age >7 days requires refresh; edits invalidate immediately. Only employer source domains and trusted ATS domains relevant to provided role permitted. No arbitrary server URL fetch.
Each researched claim also retains a supportExcerpt tied to the sourced research response; inferred priorities explicitly identify supporting claims. A consulted URL alone is not a proof of support. Require nonempty relevant company AND role coverage before status researched/tailored; otherwise status incomplete with unknowns and block cloud drafting rather than label generic content tailored. Retain warnings that model-supported semantic accuracy still needs human review. URLs require exact hostname/subdomain matching, not substring checks. Research remains bound to application inputRevision and company/role/domain. Root re-reads persisted profile ownership/consent and revisions after EVERY async AI call before saving; revoked consent/deleted profile means discard result and do not store it. No historical approved prose enters provider context.
Cloud draft pipeline: strict per-question/example plan -> draft -> independent critique using ORIGINAL evidence/research. Any issues trigger at most one full rewrite, then a NEW critique of that exact final text (3 calls minimum, 5 maximum). Every stage validates question/reference IDs. Missing facts and final answer/length gaps add deterministic must_fix issues even if the critic reports none. Unresolved gaps persist conservatively rather than being invented away. Factual answers do not need employer praise; employer-specific motivation uses concrete sourced details. All stages succeed before saving; failure preserves the old draft/history. Retrieval includes researched requirements/priorities as well as pasted role/question terms and remains bounded to relevant verified memories.

All schema output/error/refusal/incomplete handling validated; model-produced evidence IDs must exist in supplied verified context. Unknown question IDs rejected. Declared word/character limits validated: do not silently truncate meaning; return warning and block review when too long. Auth/quota errors not retried as transient; each request timeout bounded to at most45 seconds; no personal logs. Error messages never leak apiKey. Before every transmission the server re-reads persisted consent/ownership, application inputs and (for personal generation) brain/writing preferences; draft calls additionally guard research/draft/history versions. Final revalidation and required store save guards remain in place.
src/listings.mjs optional export parseListings(data) -> normalized application-input candidates with provenance; import fixed licensed tech repo only on user action, max 100 entries, UK filtering and actual source schema validation. No Trackr scraping. Finance supports manual entry equally.

## HTTP endpoints (server owned by Main)
With COPILOT_IDLE_EXIT_MINUTES set (a positive number; the plugin sets it when it starts the app), the server logs one line and exits cleanly after that many minutes without an HTTP request; an open workspace page polls every 4 s (every 5 minutes while hidden), which keeps it running. Unset, as with npm start, it runs until stopped.
GET /api/status -> {app:'application-copilot',provider:{configured,model},version,dataDir} (no token); version is read from package.json at runtime; dataDir is the resolved data folder. `app` lets the MCP server tell this app apart from an unrelated service on the port. No secrets.
GET /api/profiles -> metadata[] (each with active:boolean and settings)
PUT /api/active-profile {profileId} -> {activeProfileId}; the profile Claude/ChatGPT use (404 for an unknown profile). The workspace never sends the synthetic demo here: viewing it leaves the active profile unchanged.
POST /api/profiles {name,sectors} -> full profile (sectors: one or more SECTORS)
GET /api/profiles/:id -> full profile
PATCH /api/profiles/:id {name?,sectors?,cloudConsent?,writingPreferences?} -> full profile
DELETE /api/profiles/:id -> {deleted:true}
GET /api/profiles/:id/interview -> {questions,progress,nextQuestion}
POST /api/profiles/:id/interview/answer {questionId,answer} -> full profile (server derives canonical question/section; no arbitrary question identity)
PATCH /api/profiles/:id/interview {skippedQuestionIds?,completed?} -> full profile
POST /api/profiles/:id/interview/followup {questionId,answer} -> {question,rationale,proposals:[]} (proposal review explicit; root may persist proposals pending).
GET /api/profiles/:id/revision -> {revision,brainRevision,updatedAt}; answered from profile metadata so the workspace can poll it cheaply (every 4 s while the tab is visible).
PATCH /api/profiles/:id/settings {chatConfirmation?:boolean,spelling?:auto|en-GB|en-US} -> full profile. Settings never stale drafts.
POST /api/profiles/:id/writing-samples {label (≤200),text (≤20000)} -> full profile
DELETE /api/profiles/:id/writing-samples/:sampleId -> full profile
POST /api/profiles/:id/cv/parse {text (≤200000)} -> {facts:[{category,label,content}],warnings:[]}; a preview from parseCv. Saves nothing.
POST /api/profiles/:id/memories {category,label,content,supersedes?} -> full profile
POST /api/profiles/:id/memories/bulk {items:[{category,label,content}] (1–100),sourceKind?:cv|document|user (default user)} -> {profile,created,skipped}; every item is PENDING via proposeMemories (duplicates skipped, never confirmed).
POST /api/profiles/:id/memories/review {decisions:[{memoryId,action:confirm|reject,content?}] (1–200)} -> full profile; reviewMemories(...,{via:'app'}), all or nothing (409 when a fact is no longer pending).
POST /api/profiles/:id/memories/:memoryId/review {action,content?} -> full profile
DELETE /api/profiles/:id/memories/:memoryId -> full profile
POST /api/profiles/:id/applications {company,role,sector,location?,url?,companyUrl?,jobDescription,questions?,deadline?,notes?,outcome?,aiPolicy?} -> full profile
PATCH /api/profiles/:id/applications/:appId -> full profile. Besides input fields and draft edits ({coverLetter?,coverLetterResearchIds?,answers?:[{questionId,text,researchIds?}],expectedDraftId}; the two citation lists are passed through to updateApplication, where they can only remove citations from a host draft (the workspace's Remove citation sends the target's text as shown with its other citations); each list holds at most 500 non-empty ids of ≤200 characters, else 400) it accepts the tracking fields deadline ('' or YYYY-MM-DD), notes (≤10000), outcome (none|interview|offer|rejected|withdrawn) and aiPolicy ({status,quote?,url?,checkedAt?}); tracking fields keep research and draft current. A draft edit on a host draft re-runs the checks; an edit for a question with no answer entry yet creates it. Optional expectedInputRevision (the inputRevision the page showed; the workspace sends it with every application PATCH) gets 409 when the application changed since. Input fields equal to the saved value once normalised (trimmed, LF line endings, links compared by their parsed form) are dropped, so resending an unchanged role field never discards research; the workspace forms send only changed fields anyway.
Input limits are one table, LIMITS in public/logic.js, the same as the store's and the MCP tools': at most 100 questions, question id ≤200 and text ≤10000 characters, maxWords/maxChars 1–100000, company and role ≤1000, jobDescription ≤100000, location and links ≤4000, notes ≤10000, AI policy quote ≤1000 and link ≤2000, draft edits up to 100 answers of ≤100000 characters and a cover letter ≤100000. Links follow the MCP rule: '' or http(s):// with no spaces, stored as typed (trimmed). The request body limit is 4 MiB. Error responses from the store may carry details, e.g. {error, details:{blockingChecks:[{target,code}]}}.
DELETE /api/profiles/:id/applications/:appId -> full profile; also removes its pending application-answer proposals.
GET /api/profiles/:id/applications/:appId/export?format=markdown|text -> attachment download (text/markdown or text/plain; charset=utf-8) with Content-Disposition: attachment; filename="<exportFileName>" and Cache-Control: no-store. Any other format is 400.
POST /api/profiles/:id/applications/:appId/restore {draftId} -> full profile; restoreDraft makes a previous version current and keeps the replaced one under previousDrafts.
POST /api/profiles/:id/applications/:appId/research {} -> full profile
POST /api/profiles/:id/applications/:appId/draft {offline?:boolean} -> full profile
POST /api/profiles/:id/applications/:appId/record {status,eventId,expectedDraftId} -> full profile; reviewed and submitted are 422 with details.blockingChecks while a placeholder_left, evidence_withdrawn, role_changed, research_not_found or research_withdrawn check is open.
POST /api/demo {} -> a NEW separately marked synthetic profile; never add synthetic memories to an existing real profile, and it is never made active. It holds four confirmed and two pending synthetic facts, writing preferences and one writing sample, and three applications with deadlines (one overdue, one due in two days, one with a banned AI policy). One has host research whose verification statuses are set as data (nothing is fetched) and a host draft with checks. No /profiles/:id/demo endpoint exists.
GET /api/profiles/:id/export -> JSON with all app-held profile records; no secrets; explicit UI download action.
Optional POST /api/profiles/:id/import-listings {} -> {profile,imported,skipped,warnings}; fixed public feed only.

## Frontend flows
The workspace (public/index.html, app.js controller, views.js HTML-string views, logic.js pure helpers with unit tests) is the student's side of the Claude/ChatGPT plugin. Navigation: Overview / Applications / Brain / Voice / Interview / Settings; old #opportunities links open "New application" inside Applications.
- Overview: next actions (facts to confirm, deadlines within 7 days or overdue, must-fix checks, out-of-date drafts and research, no writing sample) and copyable example prompts for Claude/ChatGPT.
- Applications: sorted by deadline with due badges (overdue, ≤3 days, ≤7 days), status, outcome, draft state (none, needs work with the must-fix count, ready, out of date), research state (verified/sourced claims) and an AI-policy badge; filters Active (not submitted, rejected or withdrawn) / Submitted / All. Detail: job with editable deadline, notes, questions and AI policy (banned shows "This employer says applications must not be written with AI — write your own answers; use the assistant only for feedback if the policy allows"); research with verification badges, publication dates, sources ('posting' reads "Saved job posting") and unknowns; draft with editable answers, live word/character counters, checks labelled Must fix/Improve, F-code chips and research-claim chips for each answer and the cover letter (each chip states the claim's check status in words: Verified, Not found on the page (must fix), Not checked yet, Couldn't be fetched, Skipped with its reason, Inferred, or No longer in the research; opening a chip shows the claim and when it was checked and, on a host draft for any claim not Verified or Inferred, a Remove citation button that saves that answer's or the letter's text as shown, without the claim), copy per answer, save through PATCH with expectedDraftId and previous versions with restore; mark reviewed/submitted, outcome, export Markdown/Text (both with a "Research cited" section: every claim the draft cites, where, and its check status in plain words) and delete with confirmation.
- Brain: pending queue first (confirm, edit then confirm, reject, confirm all shown after a dialog listing them), filters by source and category plus search, confirmed facts with F-codes, add a fact, and Import CV (paste → /cv/parse preview → choose → /memories/bulk as pending).
- Voice: writing preferences, spelling and writing samples. Settings: chat confirmation, data folder, plugin pointers, profile, in-app AI, export and delete.
- Live updates: while the tab is visible the client polls /revision every 4 s and on a change refetches and re-renders. Unsaved edits are kept per field with the rule in logic.js mergeField: unchanged elsewhere → keep quietly; changed elsewhere → keep the student's text and say "This draft was updated elsewhere — reload to see changes"; otherwise a short "Updated from Claude/ChatGPT or another window." notice.
- The profile selector defaults to the active profile; choosing another real profile calls PUT /api/active-profile. Viewing the demo leaves the active profile unchanged.
Profile selector always explicit; blank profiles by default, separate clearly labelled demo. Every mutation uses token; render untrusted text via textContent/escaping. State persists on server, selected profile may be localStorage identifier only. Manual role form accepts both sectors and multi-line real application questions, user-supplied company URL/JD; user confirms official company domain. Research panel shows timestamp, source links and inferred labels. Draft screen shows evidence/gaps/limit counters, edit/copy/export, review before explicit mark submitted. Brain pending inbox confirm/reject/conflict/edit/forget. Onboarding save+continue, skip, resume, adaptive followup opt-in; never force hour. Settings explains plaintext local storage/provider retention/consent/key config and full delete/export scope. No fake cloud success or auto-submit buttons.

## Python workspace contract — frozen S0 interfaces

Authoritative schemas: `backend/copilot/domain/contracts.py`; strict version1,
unknown fields rejected, UTC-aware times, code-point spans, canonical UTF-8 hashes.
Separate metadata/facts/documents/consent/application-input/research/output revisions
prevent display edits from retiring evidence indexes. Schema validation is not
ownership, source eligibility, semantic truth or execution authorization.

The Python workspace uses **`/api/workspace`**, distinct from preserved Node routes
and `/api/evidence`. Responses use snake_case versioned models; S6 adapts the UI
explicitly rather than silently serving Node's full-profile envelope. One Python
SQLite authority and shared owner IDs; no second profile database or dual writes.
Existing evidence routes remain compatible. Host/Origin, loopback and boot-session
checks apply to all workspace routes. Mutations use the existing `X-Evidence-Token`
and JSON content type (except explicitly bounded file imports); a profile selector
is not authentication against another local OS user.

Frozen route groups (data routes implemented in S1; later capabilities remain gated):
- `GET /status`: WorkspaceStatus; boot token, version, configured-key boolean and
  qualified capabilities. Never return the key; default capabilities false.
- `GET /profiles`: versioned ProfileList `{schema_version,profiles}` envelope.
  `POST /profiles`: name and sectors;
  returns ProfileDetail. `GET /profiles/{id}`: ProfileDetail with profile,
  consent, interview progress/answers, proposals, typed values and applications.
- `PATCH /profiles/{id}`: explicit metadata/writing-preference fields only;
  `DELETE /profiles/{id}`: revoked access plus cleanup status. Cloud consent is
  not accepted in a general metadata patch.
- `POST /profiles/{id}/consent`: explicit provider/purposes/granted disclosure;
  server creates confirmation time/revision. No consent inferred from API-key presence.
- `GET /profiles/{id}/interview`: canonical sector-filtered question bank and
  progress. `POST .../interview/answers`: question_id/answer; server supplies the
  canonical question/section and creates a pending proposal. `PATCH .../interview`:
  skipped_question_ids/completed. Unknown questions and coercible booleans rejected.
- `POST /profiles/{id}/proposals`: pending proposed wording/provenance;
  `POST .../proposals/{proposal_id}/review`: explicit confirm/reject plus expected
  facts revision. Corrections create immutable versions and supersede explicitly.
  `DELETE .../proposals/{proposal_id}`: conservatively remove derived content.
- `POST /profiles/{id}/applications`: ApplicationRecord input fields, server IDs,
  revision/time. `PATCH .../applications/{application_id}`: validated input edits
  with expected input revision. Stale concurrent writes return409.
- Job and static-research routes are described below. Draft-generation routes are documented below; later slices add edit/review/form/grant/submission routes against
  frozen models; their exact HTTP shapes are committed before each consuming UI
  slice. A model/grant supplied by a client never establishes stored permission.

Errors reuse the evidence envelope `{error:{code,message}}` with safe messages;
never include request content, provider secrets or tracebacks. Stored owner lookup,
current revisions and transactional guards precede every write and transmission.
JSON input is validated as JSON, not by coercing Python tuples/datetimes manually.

Profile views carry profile-owned metadata/facts/documents/consent revisions;
application-input/research/output counters belong to one application. A job's
captured vector composes those scopes server-side. Draft edits, review events and
submission/history changes increment output: publication compares it in the same
transaction as the worker fence, so a valid worker cannot overwrite newer user
work. Typed-value changes increment metadata and invalidate affected form maps
and grants; they never enter story indexes. Feedback proposals require explicit
manual confirmation for factual reuse and retain their original proposal origin.

Browser SemanticPayload.destination means an actual exact request endpoint, not
host-only permission. Initial completed multi-step payloads require one endpoint;
multi-endpoint forms/uploads remain manual until separately scoped contracts and
adapter qualification support them. S2 reconciles existing nested sparse paths
through canonical manifests, without inventing legacy worker leases/fences.

### Implemented S1 data routes and concurrency

Base path: `/api/workspace`. JSON mutations require `application/json`, the
boot-session `X-Evidence-Token`, and strict versioned input models. A `409` means
reload current revisions; do not automatically replay a stale write. Status
enables profile management, interview, proposals and application management only.
No research/draft/fill/submit readiness is inferred from storing an application.

| Route | Input / result |
| --- | --- |
| `GET /profiles/{id}/interview` | `{schema_version,questions,progress,answers}`; canonical sector-filtered bank. |
| `POST .../interview/answers` | `expected_metadata_revision,question_id,answer`; canonical prompt and a pending proposal, never automatic confirmation. |
| `PATCH .../interview` | `expected_metadata_revision,skipped_question_ids,completed`; resume/skip/finish early. |
| `POST .../consent` | `expected_consent_revision,provider,purposes,granted`; explicit research/drafting/assessment purposes and server timestamp. |
| `GET .../facts` | Versioned canonical facts plus their confirmation metadata; same authority as `/api/evidence`. |
| `POST .../proposals` | `expected_metadata_revision,text,source_spans?,supersedes_fact_id?`; pending only. |
| `POST .../proposals/{proposal_id}/review` | `expected_metadata_revision,expected_facts_revision,action,confirmed?,text?`; confirmation requires affirmative `confirmed:true`. |
| `DELETE .../proposals/{proposal_id}` | Expected metadata and facts revisions; forget linked raw origins and confirmed derivatives, returning cleanup status. |
| `POST .../typed-values` | Expected metadata revision, kind/field/value/purpose, optional jurisdiction/application, and `explicitly_confirmed:true`; excluded from story retrieval. |
| `DELETE .../typed-values/{record_id}` | Expected metadata revision. |
| `POST .../applications` | Expected metadata revision plus company/role/sector/vacancy URL and optional location/company URL/JD/questions/official domains. |
| `GET .../applications/{application_id}` | Stored application input and input/output revisions. |
| `PATCH .../applications/{application_id}` | Expected input **and output** revisions plus actual input edits. |
| `DELETE .../applications/{application_id}` | Expected input and output revisions; revoke dependent feedback facts rather than orphan their provenance. |
| `GET .../applications/{application_id}/history` | Immutable feedback/user-reported outcome snapshots. |
| `POST .../applications/{application_id}/history` | Expected input/output revisions, event UUID, text and optional `feedback`/`user_reported_submitted` kind; creates a pending memory proposal. Not an observed employer receipt. |
| `GET /profiles/{id}/export` | Explicit private download of owned domain/evidence records and archives; no credentials. |

Optional `schema_version` is exactly integer `1`. Application questions retain
their declared word/character limits. Typed values and imported/generated wording
do not acquire factual authority merely by being stored, reviewed or exported.

### Explicit selected-byte legacy import

`POST /import/legacy/dry-run` and `POST /import/legacy/commit` accept a bounded
multipart `file` containing **one selected Node profile export**, at most 1 MiB.
Commit additionally requires `X-Confirm-Legacy-Import: true` and
`X-Legacy-Source-Sha256` equal to the dry-run byte hash. No directory discovery,
automatic `.data` read, cross-profile merge, overwrite or inferred URL is allowed.
Collisions, repeat imports, malformed references and changed bytes fail before an
atomic commit. The original bytes remain in a private immutable archive until
forgetting affected content requires removal of that archive.

Legacy verification/provenance and valid interview/application source edges are
retained honestly. Pending corrections preserve their supersession relation but
cannot replace old facts before explicit confirmation. Cloud consent is reset;
old research, drafts and reviewed/submitted history are archives, not current
research/support approvals or receipt-confirmed submissions. Applications without
a valid vacancy URL remain archived. Node storage is never changed by import.

Deletion preserves unrelated question history, canonical facts and corpus
indexes. External cleanup targets captured generation identities, not an owner's
whole index directory. Cleanup may remain pending during Chroma failure; logical
revocation is not a promise of forensic erasure or deletion of external backups.

### Isolated Python data-workspace preview

`GET /ui/workspace/index.html` serves the additive S6 data preview, not a replacement
for `/` or the Node frontend. It uses the versioned workspace/evidence routes
above with the boot token, same-origin requests and explicit source selection.
Application activity connects existing job/status/cancel/usage and static research
history/run/source GET routes with explicit refresh, not background polling.
Activity updates do not reload profile data, replace input/history forms or
acknowledge edits. Current-head eligibility and historical completeness remain
separate; canonical source text is bounded and stored hashes do not establish
semantic support. There are no research-launch, paid-retry, draft, review or
browser controls, and no full workflow qualification is inferred.

Owner/view epochs and per-pane request sequences discard superseded read/error
responses. A successful non-destructive save acknowledges only its unchanged
submitted form buffer; newer edits and unrelated forms survive. Explicitly
confirmed scope deletion discards affected browser edits. Read-only export/import dry runs
never acknowledge edits. A `409` remains visible without automatic retry. Changing
interview question invalidates old UI callbacks, not a write already accepted by
the server; subsequent reads reconcile canonical state.

Question limits count Unicode code points, not UTF-16 units; input is validated,
not silently truncated. The preview preserves existing question IDs, type,
optionality and constraints, and refuses structural/text/order changes until an
ID-aware editor is implemented. Citation integrity is displayed separately from
semantic support. Source deletion distinguishes `pending`, `complete` and
unrecognized responses; pending means access revoked, not external cleanup done.

### Durable indexing, status and worker outcomes

These workspace routes use the same boot-session token, strict JSON validation
and profile ownership checks as the data routes. They do not initialize models
or Chroma merely to enqueue, read or cancel a job.

| Route | Input / result |
| --- | --- |
| `POST /profiles/{id}/indexes` | `{schema_version:1,corpus:"facts"\|"documents",idempotency_key}`; `202` with `{schema_version:1,job}`. Repeating the same owned request returns its durable job. |
| `POST /profiles/{id}/applications/{application_id}/research/{run_id}/indexes` | `{schema_version:1,idempotency_key,expected_input_revision,expected_research_revision}`; `202` with the exact scoped employer index job. Expected research is the published counter, not the run's pre-publication capture. |
| `POST /profiles/{id}/applications/{application_id}/research/{run_id}/packets` | Strict packet request described below; `202` with the exact unpaid local packet job. Both current corpus indexes must already exist. |
| `GET /profiles/{id}/applications/{application_id}/packets` | `{schema_version:1,batches:[...]}`; immutable stored batches with dynamic canonical-currentness reports. |
| `GET .../applications/{application_id}/packets/{batch_id}` | Batch, publication/report digests, currentness and safe reason codes; no retrieval/model/provider execution. |
| `GET .../packets/{batch_id}/questions/{question_id}` | Exact stored packet or explicit manual requirement, with currentness and support limitations. |
| `GET /profiles/{id}/jobs` | `{schema_version:1,jobs:[...]}`; content-free summaries, not parameters, stage text or idempotency keys. |
| `GET /profiles/{id}/jobs/{job_id}` | Same summary; another owner's job returns `404`. |
| `POST .../jobs/{job_id}/cancel` | `{schema_version:1}`; cancellation request and current durable state. Already transmitted work is not recalled. |
| `GET /profiles/{id}/usage` | `{schema_version:1,usage}`; reserved/reported/indeterminate accounting, `monetary_cost:null` and unknown pricing, not an invented zero price. |
| `GET .../jobs/{job_id}/provider-attempts` | Content-free attempt states/IDs, lineage and the duplicate-charge warning; `automatic_retry:false`, `retry_execution_available:false`. |
| `POST .../jobs/{job_id}/retry` | `{schema_version:1,prior_attempt_id,idempotency_key,acknowledge_duplicate_charge:true,warning_version:"duplicate_charge_possible_v1"}`; `202` with a distinct durable job, `retry_of`, `original_outcome:"indeterminate"` and `execution_available:false`. |

Warned retry is currently **queue-only**, not an enabled paid handler. The worker
rejects retry-lineage jobs with `HANDLER_UNAVAILABLE` before static research can
run. Only an owned indeterminate research attempt can create a fresh warned retry;
fresh draft/assessment retry requests return `ADMISSION_REQUIRED` (409). Strictly
associated existing legacy drafting retries support read-only exact replay only;
the server copies its original parameters and captured inputs, rather than
accepting a new client payload or rebasing stale inputs. Current purpose consent,
unchanged dependencies and configured daily and retry-family limits are required.
Queuing does not read a provider key or transmit a request. Repeating an identical
retry request/key returns its job; changing that request conflicts.

The warning acknowledges that the original attempt may already have been billed.
Retry does **not** resolve its outcome, release its reservation or reconcile
billing. Original and sibling retry reservations continue to count against
limits; any future paid execution must separately authorize and reserve a new
attempt. Provider compatibility and paid drafting remain unqualified.

Summaries expose job ID/owner/application/kind/state, bounded stage, captured
revisions, fence/attempt count, cancellation flag, heartbeat/lease and generation
cleanup-pending flag. The `index`, static `research` and unpaid `packets` handlers are available. Workspace capability
flags do not imply researched-drafting or browser readiness.

Employer indexing requires the owned current complete, unexpired research head,
matching application inputs, company/exact-role coverage and original-source
ownership/integrity. Repeating the exact original request/key returns its job
before current-revision checks; changed scope or payload conflicts. Enqueue does
not initialize models/Chroma or launch research. The existing worker builds the
registered employer generation; failed/stale producers cannot publish over a
current eligible generation. Raw personal documents are not employer evidence.

The internal `EvidenceService.search_scoped` consumes one exact fact or employer
generation for all bounded query variants. Scope checks precede dense and BM25
ranking, followed by within-corpus fusion, reranking and canonical re-resolution.
Returned binding and full-canonical-hash references prove association/integrity,
not semantic support. This is not a new HTTP GET that runs model retrieval, nor
a drafting capability. Stored packet execution is a separate explicit job below.

### Unpaid local evidence packets

Packet POST accepts `schema_version:1`, a bounded `idempotency_key`,
`expected_facts_revision`, `expected_input_revision`, `expected_research_revision`,
optional `selections` (at most 100 `{source_id,unit_id,start,end}` code-point ranges),
optional explicit `cover_letter_target`, `per_packet_budget` (1–6,000, default
6,000) and `aggregate_budget` (1–24,000, default 24,000). No caller-supplied quote,
criterion text, generation identity or inferred hiring priority is accepted.
Cover-letter targets are writing questions with the reserved `cover_letter` ID,
an explicit question/constraint origin and a word limit (default 400).

Enqueue captures actual registered fact/employer generations without initializing
models. Exact original POST replay precedes current-revision checks. The worker
registers a database-only intent before composition, uses the fixed scoped hybrid
indexes and local tokenizer, and publishes the immutable batch, integrity-bound
compiler/binder omission report and job completion in one fenced transaction.
Exact selected quotes not fully contained in any registered chunk are visibly
omitted, never cropped into different requirements. No application-output revision is advanced.

Inspection reports `current` for canonical dependency currentness only—not loaded
model/Chroma readiness or semantic support. Intact historical batches can remain
inspectable with `current:false`; corrupt publication associations fail closed.
Always `semantic_support:"not_assessed"`, `review_eligible:false` and
`browser_eligible:false`. GET does not build, query, tokenize, initialize retrieval
services or call a provider. New facts/input/research or replacement generations
can make a batch stale; metadata, consent, documents and output are not packet
dependencies. Fact/source revocation conservatively forgets all owned packet
derivatives; application deletion forgets only that application's packet content.
A rejected packet operation can terminalize as `failed` / `packet_failed` under
its exact still-current lease without reauthorizing stale inputs. Cancellation,
expiry, reclamation, deleted scope or uncertain provider attempts cannot be
overwritten. This failure-only path grants no publication or paid-call authority.
These APIs do not enable paid drafting, semantic answer release or browser actions.

`GET /api/evidence/status` reports `model_readiness:"not_checked_in_request"`;
legacy `models_ready:false` must not be interpreted as a failed cache check.
Model validation occurs during actual indexing/search. API startup and logical
deletion do not wait for model loading or external cleanup. Evidence deletion
returns `202` with pending state; workspace deletion uses its versioned
`DeleteResult` cleanup flag. The worker reconciles registered artifacts later.

The worker renews job leases during outside-transaction work. Expected authority
loss and infrastructure heartbeat failure are distinguished. Daemon outcomes are
bounded JSON on stderr; `worker --once` stdout is
`{schema_version:1,job,heartbeat,recovery,claim?}` with a nonzero exit on a failed
job/claim/heartbeat/recovery or pending recovery. No raw exception, uploaded text,
provider key or private idempotency value belongs in those diagnostics.

Upload staging records exclusive-open file acquisition separately from a reserved
identity. Cleanup requires the recorded device/inode identity and preserves an
unknown colliding/replacement file. A crash before the acquisition receipt can
remain pending even if the file is currently absent. Terminal, absent uploads
do not cause repeated cleanup writes. Parsing stays bounded synchronous work
outside broad API/storage locks; this is not a parser-job capability.

Generation recovery retains ambiguous dispatched dense writes. Neither local
producer-lock release nor current Chroma absence can clear their tickets without
the recorded completed write envelope. Cleanup is exact-generation and anchored-
path scoped; unknown artifacts are preserved. Worker/upload integration does not
turn logical deletion into a qualified forensic deletion guarantee.

### Durable static research — bounded preview, not general discovery

Base: `/api/workspace/profiles/{id}/applications/{application_id}/research`.
The same boot token, owned application lookup and strict JSON rules apply.

| Route relative to base | Input / result |
| --- | --- |
| `POST /` | `{schema_version:1,idempotency_key,expected_input_revision,expected_output_revision,supporting_urls?:[...]}`; `202` with `{schema_version:1,job}`. At most four supporting URLs. |
| `GET /` | `{schema_version:1,current_run_id,runs}`; immutable history and current head, not a fallback to an older complete run. |
| `GET /{run_id}` | `{schema_version:1,run,eligibility:{eligible},sources}`; current-head/input/research-counter/freshness checks remain separate from historical run state. |
| `GET /{run_id}/sources/{source_id}` | `{schema_version:1,source,unit,identity_spans}`; canonical text, provenance hashes and Unicode code-point identity spans. |
| `GET /{run_id}/sources/{source_id}/original` | Hash-verified original bytes as a no-store, nosniff attachment, not executable source HTML. |

Repeat the exact original owned POST/key to retrieve its existing job, including
after successful publication advances output/research revisions. Changed request
data under that key conflicts. A new request must use current input/output
revisions. Poll/cancel through the profile job routes above. No model or Chroma
initialization is needed to acquire, inspect or delete static research.

The worker registers the attempt before acquisition and each original blob before
writing. All source producer locks remain held through the final fenced SQLite
publication of immutable runs, source metadata, canonical units and resulting
research/output heads. Failed or cancelled producers cannot publish later.
Application/profile deletion revokes access and captures exact employer-blob
cleanup obligations without adding employer text to personal evidence indexes.
Destructive cleanup validates the original owner/application/run/intent/job/fence
registration and device/inode receipt, not the current lease. Missing historical
proof stays pending; recovery never invents ownership or silently adopts old blobs.
Remaining source-linked employer text also prevents a cleanup-complete receipt.

`copilot.research.broker.research` accepts validated, server-captured non-personal
`ResearchInput` fields and a mandatory current-authority callback. It anonymously
acquires only explicit company/vacancy/supporting URLs on exact confirmed hosts.
Original bytes, canonical text/hashes and Unicode identity spans are persisted
by the fenced handler; research publication does not automatically index them,
and their text is never treated as instructions.
Private facts, typed values, cookies and user-pasted JD are not input channels.

The initial adapter requires unique exact `Company:`, `Employer:`, `Role:`,
optional `Vacancy ID:` and `Applications: open|closed` lines. Coverage is not
semantic entailment of employer claims. Redirected or unsupported identity,
access restrictions and conflicting role availability remain incomplete. The
oldest acquired source determines a maximum seven-day freshness window.

Six selected sources, ten requests, 120 seconds and an 8 MiB cumulative bounded
body-read allowance constrain a run. Read allowance is reserved before I/O and
refunded only for successfully returned unused bytes, so failed/partial reads
cannot bypass it. This conservative charge excludes TLS, headers, framing and
socket-buffer traffic; it is not a whole-network byte measurement.

Authority is checked before/after acquisitions and before return. In-flight
anonymous GETs cannot be recalled; accepting/publishing results still requires
the stored current job/fence/revision checks. There is no discovery/search agent,
renderer or general ATS identity adapter. Separate packet-backed drafting routes are documented below.
Employer indexing is available through the separate explicit route above. This static preview does not complete S3 or enable tailored
answer generation. Unsupported layouts remain visibly incomplete.


## Python drafting generation preview

These local boundary-guarded, owner/application-scoped routes are an **API preview**, not
completed S5, semantic quality qualification or browser authorization. Existing
Host/Origin/boot-token and JSON/body-size restrictions apply. No key in API bodies.

Base: `/api/workspace/profiles/{profile_id}/applications/{application_id}/drafts`.

| Route | Contract |
|---|---|
| `GET /api/workspace/profiles/{profile_id}/applications/{application_id}/drafting-state` | Read-only `{schema_version:1,profile_id,application_id,current_revisions,consent}`. One validated snapshot supplies all seven current counters and a minimal provider/purpose/granted/revision consent summary or null. Not a permission token; no key lookup, model initialization, job creation or budget enabling. |
| `POST .../preview` | Exact `batch_id,batch_sha256,expected_revisions,model,max_output_tokens` (1–8,000; default 2,000). Returns exact selected-context disclosure/hash, at-most-five-call conservative reservation bound, configured limits and unknown monetary status. No key lookup, provider send or budget enabling. |
| `POST ...` | `{schema_version:1,admission_revision,request:{...preview fields,idempotency_key,disclosure_sha256,acknowledged:true}}`; returns 202 `{schema_version:1,job:...}`. Capture admission once and retain this exact wrapper for replay. Whole five-call conservative budget headroom remains required. |
| `GET ...` | `{schema_version:1,drafts:[inspection...]}`. No model/provider initialization. |
| `GET .../{draft_id}` | Immutable text, ledger, publication, full canonical questions/manual requirements, currentness and reason codes. Intact stale history remains inspectable; corrupt associations fail closed. |

`GET /api/workspace/profiles/{profile_id}/applications/{application_id}/drafting-admission`
returns exactly `{schema_version:1,profile_id,application_id,admission_revision,
eligible,reason_codes,head_job}`. `head_job` is null or an associated admitted
`{schema_version:1,id,kind,state,captured_revision,consumed_revision}`. Reasons are
ordered `integrity_blocked`, `provider_outcome_unresolved`, `active_operation`,
`admission_exhausted`; eligibility means only admission-history eligibility, not
content, consent, budget, key or permission to spend. Null is not proof of absent
history, and matching kind/revision cannot correlate an unknown lost request.
The GET uses one read snapshot without initializing models or writing state.
Wrong/deleted scope is 404; invalid UUID is 422; unavailable schema/head/binding
metadata is 503. Valid metadata with unsafe history returns 200 and ineligibility.

Fresh generation/assessment requires a strict version-1 launch wrapper. Wrappers
bind a separate safe-integer admission revision, not an extra content-vector field.
Different keys cannot reuse a consumed capture, even after terminal failure or
restart. Exact admitted wrapper replay precedes currentness/history checks but
still validates live scope, metadata and original association. Changed body,
revision, scope or parent with the same key conflicts. A raw inner request supports
only verified legacy read-only replay: fresh/raw admitted requests return
`ADMISSION_REQUIRED` (409); wrappers cannot replay legacy jobs. Malformed wrappers
never downgrade into raw requests. Retain the original wrapper after a missing or
500 response; observation is not rollback proof and must not silently rebase it.
Fresh admission checks canonical current granted drafting/assessment-purpose
consent both before source verification and again inside the admission writer.
Exact historical replay precedes these fresh-operation checks and does not grant
a new dispatch. Generic paid insertion and fresh drafting warned-retry paths cannot
bypass this contract. Stop all old API and worker processes before upgrade.

`expected_revisions` must explicitly contain all seven dimensions: `metadata`,
`facts`, `documents`, `consent`, `application_input`, `application_output`,
`research`, even when zero. Use the current canonical vector, not packet metadata.
Model is a supplied bounded identifier, not a URL or advertised compatible default.
Provider/model compatibility remains unqualified; no paid smoke was performed.

The Python workspace can explicitly inspect generation and saved-edit assessment
disclosures using these existing preview routes. It uses a fresh server-captured
vector for generation and the saved parent's exact vector/hashes for assessment;
it never merges packet/profile counters or rebases stale writing. Editing or
changing the selected data/configuration clears the preview. These are selected-data
disclosures, not exact future multi-stage request bytes: later generation calls
also contain intermediate generated text. Applicable OpenAI-purpose permission is
shown separately, not inferred from a preview. Preview success does not certify a
key, budget admission or readiness to transmit. UI drafting-enqueue/acknowledgement controls
remain unavailable in this bounded increment.

Budget routes: `GET /api/workspace/profiles/{profile_id}/budget` reports
`configured_limits` or null. `POST` requires positive bounded integers
`daily_tokens,daily_calls,job_tokens,job_calls` and strict `acknowledged:true`;
per-job ceilings cannot exceed daily ceilings. It configures ceilings, **not cloud
consent**, a key or a payment authorization. Configuring budget does not transmit.
The units conservatively reserve input UTF-8 bytes plus output ceiling, not exact
provider token usage. Preview upper bound is `5*(131072+max_output_tokens)` in those
reservation-estimate units; monetary cost remains null/pricing unknown. Concurrent
work and changed ceilings may cause later admission to fail.

The workspace Settings pane explicitly refreshes and saves these limits with a
separate unchecked acknowledgement. Configuration is last-writer-wins, not a
revision-checked update. POST writes then reads back in a separate transaction;
an error or mismatching readback cannot establish rollback. A later GET observes
current configuration, not whether a prior request committed, failed or finished.
The pane preserves editable inputs and newer/unrelated edits, requires manual
refresh after an unknown save, and labels a later acknowledged save as a new
update—not reconciliation. Limits can affect already queued/running work at
subsequent reservation/send checks; no budget UI action queues or transmits work.

Only a current, integrity-verified S4 batch can be used. The pipeline sends each
target's selected confirmed-fact/employer excerpts and applicable selected-only
criteria, full question/constraints and bounded stage outputs—not full profiles,
raw personal documents, typed sensitive values, history or the pasted JD. Purpose
consent, key, reservations and current evidence authority are checked before each
body admission. Revocation cannot recall bytes already sent. Strict payload/job
byte limits can require a smaller explicitly selected batch; nothing is silently
cropped. Unsupported warned retries remain non-executable.

Publication atomically creates immutable text/ledger/dependency records and
advances output revision once. Identified factual spans use exact code-point
ranges and canonical selected citation IDs. Range coverage and semantic/nonfactual
classification are fallible—not proof of exhaustive factual correctness. Malformed
protocol fails without replacing previous drafts; well-formed unsupported claims,
incomplete inventories, required missing manual answers and exceeded limits publish
inspectable **blocked** text. Optional manual requirements do not block by themselves.

Inspection currently always returns `review_eligible:false,browser_eligible:false`
and capabilities `generation:true,edit:true,reassess:true,review:false`. Local
edit/export and one-call reassessment routes are described below. There is
**no runtime human-review endpoint** yet.
Draft detail and each list item also return authoritative `publication_sha256`
and `writing_targets:[{question,packet_id},...]` in original frozen generation
order. The latter includes an explicitly configured cover-letter target even
when its text is empty; `canonical_questions` alone does not include that separate
target. Local editors must use these validated bindings and the saved full
revision vector, not infer targets or calculate publication hashes in the browser.
No reviewed/submit badge or browser grant is created. Source/
fact forgetting removes derived prose and provider responses by owner/application
scope, including orphan responses, while retaining uncertain usage accounting.

Legacy idempotency-key scope is migrated additively only from a retained canonical
job with matching SQL/serialized identity and owner. If an older orphan's
application scope cannot be proven, application deletion returns `409 CONFLICT`
and rolls back instead of erasing another application's keys or claiming privacy
completion. Explicit owner-wide evidence forgetting or profile deletion removes
all owner keys; no automatic scope guess or background reset is performed.

### Immutable local edits and clean export

`POST .../drafts/{draft_id}/edits` returns 201 draft inspection. Supply
`expected_revisions` (all seven dimensions), `parent_text_sha256`,
`parent_ledger_sha256`, `parent_publication_sha256`, `idempotency_key` (1–200
characters), and `draft:{targets:[{target,text},...]}`. Include every frozen writing
target exactly once in canonical order, with optional cover-letter target last.
Do not supply a ledger, packet ID, assessment or fact confirmation. The parent
must be current and integrity-verified, and its three hashes must match exactly.

An edit preserves exact user text—including whitespace, empty required answers
and over-limit text—but creates a new immutable **unassessed** revision with an
empty ledger and incomplete inventory. Visible reasons include
`ASSESSMENT_REQUIRED` and applicable required-answer/limit/manual-question blocks.
The original remains unchanged. Publication advances application output once;
another edit/output makes prior revisions stale. Even identical text invalidates
the previous assessment. Local edits create no job, paid attempt, consent grant,
fact confirmation or human review. An exact retained request/key replay returns
the same draft before currentness checks; a changed request conflicts. Keys are
scoped to owner/application/local editing, separately from job keys.

Up to **64 edit links**, excluding the generation root, are supported. Attempting
a 65th returns a conflict without publication; a fresh generation starts a new
chain. Reads validate the full immutable lineage before permitting stale history.
Missing, duplicate, cyclic or corrupt associations fail closed. Current reads
verify originals outside SQLite writers and recapture canonical authority.
Managed canonical changes before publication CAS invalidate the edit; observed
original corruption rejects verification. Unmanaged filesystem mutation after
the last verification is **not atomically prevented**. Subsequent current
inspection/export re-verifies; an inspection failure after commit does not mean
the edit/output increment rolled back.

`GET .../drafts/{draft_id}/export` downloads UTF-8 `text/plain` with a fixed
`application-draft.txt` attachment filename and no-store/nosniff headers. It uses
only validated saved question labels and exact writing text—not histories,
provider payloads or publication internals. Intact stale/blocked text is
exportable; corrupt associations are not. Download is not review or submission
authorization, and downloaded copies are outside managed forgetting. Editing,
inspection and export do not initialize models, read a cloud key or send requests.

### One-call unchanged-text reassessment

Only a **current, unassessed local edit** can be reassessed. To use this bounded
preview, explicitly grant both `drafting` and `assessment` purposes **before
generation**. Assessment consent is optional and is never silently expanded.
Adding it later changes the shared consent revision and stales the saved edit;
assessment then rejects with no send, while intact text/history/export remain
available. An identical edit is not a stale-input recovery path; this increment
requires a fresh generation rather than silently rebasing old text.

`POST .../drafts/{draft_id}/assessment/preview` accepts full `expected_revisions`,
`parent_text_sha256,parent_ledger_sha256,parent_publication_sha256`, `model` and
`max_output_tokens` (1–8,000; default 2,000). It returns exact selected context
**and edited text**, their hashes, model/prompt/schema versions, current ceilings,
maximum one call and `131072+max_output_tokens` conservative reservation units.
These are input-byte/output-ceiling estimates, not exact tokens or monetary cost.
Preview does not read a key or enable cloud/budgets.

`POST .../assessment` accepts `{schema_version:1,admission_revision,request}`,
where `request` adds `idempotency_key,disclosure_sha256,acknowledged:true` to the
preview fields, and returns the 202 job envelope. Retain this once-captured wrapper
for exact replay; the endpoint's exact parent is also bound by its envelope hash. The worker requires current **assessment-purpose**
consent, key, one-call budget headroom and unchanged canonical/original evidence.
Exact retained-job replay precedes currentness but validates full captured scope,
request and parent association—not merely a matching key digest. Changed requests
conflict. Queue/inspection performs no cloud call or key lookup.

The worker executes one critique, never a rewrite even if the model requests one.
Atomic `assessment_published` creates a new immutable assessed revision with the
parent's exact texts/packet IDs and fresh ledger, advancing output once. Unsupported
claims, incomplete inventories, missing required manual answers and exceeded limits
remain blocked; reassessment does not confirm facts or resolve manual questions.
Failed/cancelled work leaves prior drafts untouched. Completed provider stages can
be reused after reclaim with matching immutable payloads; prepared/unknown outcomes
retain reservations and are never automatically resent. Current terminal records
bind the final fence; reused completed intermediate stages may retain an earlier
positive fence.

An assessment must immediately follow an unassessed edit; local edits may follow
an assessment without resetting edit depth. There are at most 64 edit links and
128 total edit/assessment links per generation, excluding its generation root.
Accepted mixed history is integrity-checked before stale inspection/export. No
human-review badge, submission grant or semantic-quality qualification is created.

### Exact local writing review (no browser authorization)

`POST .../drafts/{draft_id}/review/preview` takes `expected_revisions` with all
seven explicit dimensions and the exact `parent_text_sha256`,
`parent_ledger_sha256`, `parent_publication_sha256`. It returns 200
`{schema_version:1,disclosure,disclosure_sha256}`. The disclosure binds the exact
cover letter, ordered answers and support ledger, source packet/research identity,
canonical questions/cover-letter target, excluded manual requirements, style
notes, pre/post vectors and ordered writing-only/fallibility warnings. It does
not confirm facts, approve attachments/manual fields or authorize browser actions.

`POST .../drafts/{draft_id}/review` adds an operation-local `idempotency_key`, the
exact `disclosure_sha256` and literal `acknowledged:true`, returning 201 draft
inspection. This is a synchronous local operation, **not a paid job**: it needs no
provider key, new cloud consent or model initialization. There is no admission
revision wrapper. Fresh review still checks existing operation history; active,
unknown-outcome or integrity-blocked history denies it. Admission exhaustion
alone does not block this unpaid operation. Admission metadata failure denies a
new review but need not prevent otherwise valid retained inspection/export.

Only a current assessed generation or assessment with complete support, valid
citations/inventory, required writing and limits can immediately precede review.
An edit or review cannot. Required canonical manual questions still block, even
if a confirmed typed value has the same field name; optional manual requirements
remain visible and excluded. Current originals are verified outside the writer,
then canonical inputs/history are recaptured inside the atomic publication.

The immutable child preserves every text character, answer order/packet ID,
ledger, assessment/inventory and research identity. Only its ID, creation time
and output revision change. Child, review publication, exact child-bound snapshot
and application output publish atomically. Jobs, keys, attempts, reservation
accounting and paid-admission counters are unchanged. Snapshots bind all seven
post-publication counters and must have unambiguous ownership/child cardinality.

Exact retained replay follows strict public scope/input validation but precedes
fresh currentness/history checks. It validates the retained graph and returns the
same child without another output increment or renewed current approval. Retain
the exact request after response loss; a 500 after commit is not rollback proof.
Changed keys/bodies or damaged retained associations cannot silently substitute
a different review. Managed forgetting removes review-derived plaintext and
snapshots even when a parent is orphaned, while preserving unresolved paid
accounting; exports/backups remain outside that guarantee.

Inspection adds `writing_review_ready` (writing/support readiness, not permission),
`review_eligible` (a new review may be attempted), `reviewed_current` (this immediate
review child and its exact vector are current) and `review_snapshot` (immediate
review only, otherwise null). History blockers do not retroactively revoke an
intact same-vector review. Staleness clears current approval, not retained history.
Editing a review child is permitted but creates an unassessed child with no
inherited snapshot. `browser_eligible` remains false. The workspace consumes review
inspections for selection/edit/export, never as a completed paid result. Its
separate inline writing-review controls require explicit preview, unchecked
acknowledgement and a record action; results require deliberate selection.
There is no automatic badge/adoption or new browser capability. The page retains
the exact endpoint/body/key for explicit replay after any post-send error. A
read-only handoff secures effective newer typing before allowing navigation;
quarantine survives successful replay. These private recoveries are memory-only,
separate from paid admission/edit recovery, and cleared for the captured owner
only after a recognized managed deletion. Revocation retires previews, not an
unresolved operation. Reloading loses recovery memory, not server history.

Per generation the graph permits at most 64 edits, 128 combined edit/assessment
links, 65 reviews and 193 total derived links. Association/count validation is
invocation-local to one unchanged SQLite snapshot, not a persistent cache or
permission token. The synthetic 193-link maximum passed with default recursion,
uncached inspection/export/replay and concurrent API checks. Assessment used the
real Worker's default 30-second lease/10-second heartbeat. This is bounded
correctness evidence, not a latency SLA, semantic-quality or release qualification.

### Explicit workspace paid controls (bounded preview)

The isolated Python workspace now connects selected-data previews to explicit
acknowledged generation and unchanged saved-edit assessment. Admission is captured
before final preview display and never silently rebased at launch or after errors.
One owner/application operation retains its exact endpoint, wrapper, key and counter
in page memory before POST. Unknown outcomes require explicit identical reconciliation
(which may first queue work); a known job only supports explicit status, cancellation,
result inspection and resolution. Resolution repeats terminal/result correlation and
a fresh eligible admission read; cached status alone cannot unlock another launch.
No private request is persisted in browser storage. Hard reload loses memory and
cannot reconstruct an original request from history, timestamps or matching kinds.
After an API restart, explicitly use **Refresh local connection** to obtain the
new local boot token without reloading or clearing page memory. This performs only
the existing status GET; it does not resend, resolve or acknowledge any operation.
Then separately choose original-request reconciliation or a known-job action.

Client result checks correlate the server-verified publication to the retained job,
fence, request context, revisions and assessment parent. They are not independent
canonical-hash or semantic proof. Results do not auto-select/adopt or acknowledge
unsaved buffers. The application pane exposes all-purpose revocation even while a
paid request is pending; only a strict returned consent record is recognized as
success. Recognized endpoint-specific privacy deletion clears the captured owner's
paid/writing recovery before stale UI-response suppression; malformed readable 2xx
responses do not clear it. No cloud research launch, human review, fill or submission
authority is introduced. Real provider compatibility, quality and release gates
remain separate from synthetic local integration evidence.
