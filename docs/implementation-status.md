# Implementation checkpoints

## Current status (2026-12-05): plugin + local workspace

The product is now a **plugin for Claude and ChatGPT plus a local workspace
app**, built on `feat/plugin-and-app` against the
[build contract](plans/plugin-architecture.md). The Python track recorded below is
frozen. For the stage-by-stage view, see
[next steps: status](plans/next-steps-2026-12.md#status-2026-12-05).

**Where it is.** Everything is on `feat/plugin-and-app`: W1–W9, including the
review write-up ([review-2026-12.md](review-2026-12.md)) and the fixes from its
final round. It was **merged into `main` and pushed to GitHub on 2026-12-05**, so
the GitHub install routes in the README read this version.

| Piece | State | Workstream |
|---|---|---|
| Shared core (`src/`) | Store schema v2, safe for several processes at once. Per-user data folder; old `.data/` is copied, never moved, also into a folder the plugin created empty. Draft checks (including invented motivation, relative dates and research citations: a cited quote not found on its page blocks review), export with a "Research cited" section, CV import from pasted text, research verification pinned to the checked address. | W1, W2 |
| MCP server (`src/mcp/`) | 19 tools on the shared store, with no dependencies. `save_research` works offline; `verify_research` is the only tool that fetches pages (open-world). Cover letters carry their own fact and research citations. `open_workspace` starts the app, which then stops after 120 idle minutes. | W4, W5 |
| Skills (`skills/`) | `apply-to-job`, `write-cover-letter`, `research-employer`, `build-profile`, tuned over the eval iterations and updated for `verify_research` and cover-letter citations, with the tools-only rule in all four | W3, W7 |
| Plugin manifests | Claude (`.claude-plugin/`, `.mcp.json`) and ChatGPT/Codex (`plugin.json`, `mcp.json`) from one folder | W4 |
| Workspace app (`src/server.mjs`, `public/`) | Overview, Applications, Brain, Voice, Interview, Settings; follows changes made through the plugin. Forms send only changed fields, with a revision guard; the app shows where and when the AI policy was checked. | W6 |
| Student docs and zip | README, [PRIVACY.md](../PRIVACY.md), [quickstart](quickstart.md), `npm run package` | W8 |
| Evaluation | Real-host runs with graders, rubric and a blind judge: [evaluation.md](evaluation.md) | W7 |
| Review | [review-2026-12.md](review-2026-12.md). The first pass and the app pass found 1 high, 8 medium and 15 low. The final pass found 21 fixed and 3 partly fixed (H1, M6, M8), plus new findings M9 and L16–L20. The final round then fixed M9, the research part of H1, L16 (W7's skills), L17, L18, L19, L20 and the M6 notice. M8 remains a documented, accepted risk. W9's re-check of that round is in the same file; see it for the current state. | W9 |

**Evaluation** ([evaluation.md](evaluation.md); see it for the latest pass). In
pass 3, after two rounds of skill tuning:

- 8 of 9 cases passed every deterministic check;
- an independent, tool-less judge preferred the plugin to plain Claude in both
  blind comparison cases, with tied scores;
- known weaknesses remained: invented motivation, AI-policy discovery that
  varies between runs, secondary sources for "why us", and stale relative dates.

Every number comes from one run per case. Pass 3 predates the
`verify_research` split, the motivation and relative-date checks, cover-letter
citations and the idle stop. Pass 4 ran on those (cases 1–3, a follow-up 3b
and Codex): `verify_research` ran in every Claude run, and Codex saved research
but never called it. The research citation checks of the final round came after
pass 4.

**Verified on this Windows machine** (Node 24.21.0):

- **Tests.** Final run on `feat/plugin-and-app` at `20f38e8`:
  - **Windows:** 1004 tests, 1002 pass, 0 fail, 2 skipped by design (Unix file modes, SIGTERM).
  - **Linux (WSL), on a `git archive` copy:** 1004 tests, 999 pass, 0 fail, 5 skipped (the zip tests, which need a git checkout and pass on Windows).

  Together the two runs cover every test. The timing tests that failed now and then under load were made deterministic or load-tolerant (`885065d`, `88b8d80`, `47d36a6`).
- **Claude Code 2.1.337, loading the folder** (W5). Haiku called `get_workspace`,
  `create_profile` and `propose_facts` against a temporary data folder.
- **Claude Code 2.1.337, real cases** (W7). Eight cases ran end to end with Opus
  and Sonnet through the skills and tools, in each of three passes (see the
  evaluation).
- **Claude Code 2.1.337, loading the built zip** (W8, last docs pass). The zip
  was built by `npm run package` from `214f30d` (52 files; `npm run
  test:package` 7 of 7 pass) and loaded with `claude --plugin-dir <zip>` and the
  clean command from [plugin-packaging.md §3](plugin-packaging.md).
  - Claude Code extracted the zip to a temporary session folder and removed it
    afterwards.
  - `mcp_servers` showed `plugin:application-copilot:application-copilot`
    connected. Init listed **19 tools**, including `verify_research`, and the
    **4 skills**.
  - Haiku called `get_workspace` once. It returned the temporary `dataDir`, with
    no profile.
  - Protocol 2026-07-28, `apiKeySource: none`, no permission denials, 2 turns,
    $0.0025.
- **Codex CLI 0.174.0** (W7, case 8). A full case with the real tools. In
  pass 3 Codex refused the old fetching `save_research` under
  `approval_policy="never"`; in pass 4, after the split, it saved the
  application, research and draft. It never called `verify_research`.

**Not verified yet:**

- Claude Desktop and Cowork in the GUI, including **Upload plugin**;
- the ChatGPT desktop app in the GUI;
- how each host asks for approval before `verify_research` (the eval runs
  allowed the tools in advance), and `verify_research` in Codex;
- `COPILOT_START_TIMEOUT_SECONDS` under Codex, which passes only a short list
  of environment variables;
- installing from GitHub in Claude Desktop/Cowork, ChatGPT desktop and Codex (the Claude Code CLI install from GitHub works: verified 2026-12-05 with a throw-away plugin cache, 0.2.0 with 4 skills and 19 tools);
- the update flow;
- macOS.

**Decisions left to the owner:**

- the licence, and whether to open-source and list the plugin;
- merging `feat/plugin-and-app` into `main` and pushing it;
- deleting the stale remote branch `feat/greenhouse-acquisition-r1`;
- the Stage 1 human check with 5 real postings
  ([evaluation.md §6](evaluation.md#6-what-the-human-stage-1-check-should-verify)
  lists what to check).

---

The sections below are the earlier history, unchanged.

The reviewed S0–S12 roadmap is now authorized for implementation. Historical
planning-only notices in the frozen planning files describe that earlier stage,
not a current ban on building. Acceptance and privacy boundaries are unchanged.

## Published foundations

- **S0:** strict domain/revision/provenance/job/approval contracts and 46 contract
  regressions. Independent code review approved; architecture clear.
- **S1:** unified Python/SQLite profile, 48-question interview, pending proposals,
  explicit fact corrections, separate typed personal values, application inputs,
  immutable feedback and selected-byte legacy import. Independent code review
  approved; architecture clear after deletion, legacy-lineage and metadata-CAS
  regressions were repaired. No old cloud consent, review badge or source text is
  silently promoted. The preserved evidence page remains the default; these data
  APIs are not an integrated research/drafting or submission capability.
- **S2 Part A only:** durable SQLite job primitives use server-captured revisions,
  leases/fences, immutable stages and atomic final publication. Provider primitives
  enforce explicit stored purpose consent, token/call reservations, transmission-day
  limits and a fixed, certificate-verified Responses transport with one absolute
  network deadline. Ambiguous attempts retain reservations and are not replayed.
  Synthetic clock/socket/crash tests and independent code/architecture reviews
  qualify these primitives only. No paid request was made; payload minimization,
  actual provider compatibility and drafting-payload integration remain pending.
  **These primitives do not enable drafting.**
- **S2 Part B only:** immutable source capture and generation-specific chunks
  keep tokenization/building outside SQLite transactions. Registered staging,
  current job authority and atomic publication protect eligible older indexes
  from failed, cancelled or late producers. Cleanup validates anchored paths and
  journals dense writes before dispatch. Local producer exit or an absent Chroma
  collection is not proof of remote quiescence: an unacknowledged write remains
  cleanup-pending without replay, potentially indefinitely. Independent reviews
  and synthetic crash/deferred-receiver regressions cover this component.
- **S2 Part C:** the durable index worker now renews leases independently of
  inference/network work. Versioned enqueue/status/cancel/usage routes do not
  initialize external services. API control routes and the CLI no longer use the
  broad evidence lock; CLI indexing joins the same durable job contract. Upload
  recovery distinguishes a reserved identity from a device/inode acquisition
  receipt and preserves unknown collision/replacement files. Model loading is
  single-flight per model instance. Bounded worker diagnostics distinguish
  authority loss, failure and pending cleanup; `worker --once` exits nonzero for
  failure or pending recovery. Upload parsing remains bounded synchronous work,
  not a new durable parser-job kind.
  Fresh verification with the pinned cache and an owned Chroma HTTP server passed
  **438 Python tests, with one privileged-port test skipped**, plus 92 Node tests
  and syntax checks across 23 modules. A separate actual API/worker smoke passed
  index enqueue, both corpus builds, hybrid search/citation integrity, API/worker
  restarts, isolation and logical deletion followed by external cleanup. Its first
  cold search exceeded a five-second harness timeout; the complete rerun used an
  explicit 120-second cold-search timeout. This is functional evidence, **not**
  a latency/capacity benchmark or Docker qualification. A private Compose worker
  was configured and statically tested; Docker was unavailable at that checkpoint.
  The later isolated Docker increment below supersedes that availability finding.
  Drafting and the full downstream release gates remain pending. The static
  research handler is described below.
- **S2 closure:** explicit warned retry creates distinct durable job
  and provider-attempt lineage without resolving or releasing an indeterminate
  original. Stale inputs, missing acknowledgement, wrong ownership/purpose and
  insufficient daily or retry-family budgets are rejected. Queuing reads no key;
  paid retry execution is unavailable and the worker rejects it before static
  research dispatch. Seven owned POSIX-child SIGKILL/reap/restart regressions cover
  before reservation, preparation, transport, receiver acceptance, response before
  commit, cached completion and proven-unsent receipt. These are local synthetic
  crash tests, not paid-provider or Windows qualification. Receiver-observed
  partial transmission and accepted-before-response windows are distinct. Code
  review, architecture review and independent acceptance mapping verify the
  **S2 infrastructure slice**; paid handlers and downstream release gates remain
  unavailable or unqualified as described above.
- **S3 standalone components:** anonymous static HTTPS acquisition with exact-host
  policy, validated pinned IP connections, bounded original bytes, verified TLS,
  canonical extraction and provenance hashes. HTML/PDF parsing runs in bounded
  processes. The hostile 1.4 MiB HTML regression and timeout kill/reap tests pass.
  Actual public static HTTPS downloads passed without personal data or paid calls.
  A bounded broker additionally acquires explicitly selected company, vacancy and
  optional supporting URLs, retaining original bytes, canonical hashes and exact
  identity spans. Its deliberately narrow identity adapter accepts only unique,
  exact labelled lines; unsupported/general ATS layouts remain incomplete.
  Company and exact-role coverage are separate. Login/JavaScript/CAPTCHA/paywall
  signals and contradictory availability block completeness; closed roles and
  seven-day freshness are explicit. Required caller authority checks prevent
  accepting cancelled/stale results, but are not a substitute for a later stored
  fenced publication.
  Runs allow at most six sources, ten requests and 120 seconds, with an 8 MiB
  conservative HTTP-body read allowance. Failed/partial reads retain their charge;
  this is not a measurement or cap of TLS/header/framing/socket-buffer traffic.
  Fresh scoped verification passed **170 tests with one privileged-port skip**.
  The API/worker integration now queues scoped research, registers staging before
  acquisition/writes, and holds every original-blob producer lock through fenced
  atomic publication. Immutable run/source/unit history and hash-verified original
  downloads are owner/application scoped. Exact repeated original POSTs return the
  same job after successful publication; changed payloads conflict. Eligibility
  follows the latest head, input/research revisions, completeness and freshness,
  never an older complete run behind a newer incomplete head.
  Independent review prompted tests-first repairs for missing historical blob
  ownership links and overlooked employer-text derivatives. Twenty-nine added
  fault cases verify conservative pending cleanup; original attempt/fence proof
  does not require a still-current lease. Fresh full verification passed
  **510 Python tests with one privileged-port skip**, 92 Node tests and syntax
  checks across 23 modules. This is regression evidence, not release qualification.
  A separate actual API/worker smoke acquired two public Python.org pages, verified
  original/canonical hashes, persisted through API restart and cleaned employer
  blobs while preserving personal evidence and another owner. It used deliberately
  absent models and an unreachable Chroma port; no inference or paid call occurred.
  The synthetic nonexistent role correctly remained **incomplete and ineligible**:
  the narrow adapter did not invent a vacancy match. This proves bounded static
  integration, not hiring quality or general site support.
  No discovery/search agent or renderer is connected; employer indexing is
  described in the separate S4 increment below;
  **S3 remains incomplete**.
- **S3 quote-criteria increment:** a pure unpaid compiler reconstructs explicitly
  selected employer excerpts as immutable, scope-bound candidates. It preserves
  exact wording, negation, numbers and Unicode, checks full canonical hashes and
  reports omitted/unsupported spans and 20-criterion/2,000-code-point limits.
  Candidates do not invent hiring priorities, generation IDs or sourced-rubric
  readiness. The compiler performs no acquisition, original-byte verification,
  stored authorization, relevance selection or semantic assessment; runtime
  selection, persistence and generation-bound rubric binding remain pending.
- **S4 preparation only:** a bounded query compiler keeps the full question and
  its negation in every variant, discloses omitted criteria, and asks for an
  explicit split rather than truncating oversized questions. Twenty-two tests
  pass; the actual pinned tokenizer validated 180 variants across 60 synthetic
  cases. The 60-case input freeze passed an independent integrity audit and 11
  fixture/metric tests. Neither query compilation nor fixture labels establish
  retrieval relevance or semantic support. Held-out template duplication and
  support-first ordering are disclosed; no evaluation metadata belongs in model
  context. Runtime packets, measured ranking/abstention repair and human quality
  gates remain pending, so **S4 is not complete**.
- **S4 lifecycle increment:** employer generation intents, canonical captures,
  chunk projections, references and cleanup extend the existing machinery with
  exact owner/application/run scope. Current-head eligibility uses the published
  research counter and the complete registered source graph. Original bytes and
  device/inode proof are checked outside writer transactions, followed by canonical
  recapture. Employer manifests cannot use personal legacy recovery or reconstruct
  missing dense-write acknowledgements on restart. Independent code/architecture
  review prompted two failing regressions before repair. Thirty-four scoped tests
  and the full backend passed; employer acknowledgements in lifecycle tests are
  synthetic, **not actual employer indexing/ranking**. Strict packet envelopes and
  a pure dependency-injected composer are also reviewed; stored packet execution,
  semantic support and the remaining S4 quality gates are still pending.
- **S4 scoped retrieval increment:** the existing worker can build exact employer
  generations through an explicit application/run index POST. Dense collection
  and record metadata, sparse manifests and canonical chunks bind the same scope,
  IDs and model. Internal scoped search captures one eligible generation for up
  to four query variants, verifies both branches before ranking, fuses/reranks
  within a corpus and re-resolves full-canonical-hash spans after final original
  integrity/currentness checks. Existing personal search remains available.
  Synthetic-model tests use actual Chroma/BM25 and exercise isolation, mutation,
  cancellation/deletion, stale heads and the pure composer interface. Independent
  code and architecture reviews approved this bounded increment. Fresh full
  verification passed **731 Python tests with one privileged-port skip**, 108
  Node tests and syntax checks across 25 modules. A separate actual pinned-model,
  Chroma HTTP and API/worker smoke built two same-owner/company employer indexes,
  facts and documents, then verified scoped retrieval, the pure composer,
  restart persistence and deletion of one application without losing the other
  or personal evidence. All owned helpers were reaped and synthetic data removed.
  This does not enable a stored packet job, paid drafting or semantic answer release.
- **S4 durable packet increment:** a distinct unpaid `packets` job captures actual
  registered fact/employer generations and canonical application questions.
  Database-only intents precede local hybrid composition; a fenced transaction
  publishes one immutable batch, its integrity-bound selection/omission report
  and job completion. Explicit selected employer quotes are re-resolved against
  the actual generation; quotes not contained in one registered chunk are visibly
  omitted rather than cropped or assigned invented evidence. Full questions,
  manual requirements and optional explicit cover-letter targets retain their
  constraints and shared local-tokenizer context budget.
  Stored inspection performs no model/retrieval/provider initialization. It
  distinguishes intact stale history from corrupt associations and reports
  canonical currentness, not Chroma/model readiness or semantic support. Fact/source
  revocation conservatively forgets owned packet derivatives; exact application
  deletion preserves another application's and personal canonical data. Metadata,
  consent, documents and application output are not packet dependencies. Paid
  drafting, semantic quality, UI packet controls and S4 release gates remain pending.
  Revision authority reads are SELECT-only; creation/bootstrap initializes canonical
  counters, while missing counters fail closed. A packet-only failure transition
  terminalizes an owned rejected job without granting publication authority or
  overwriting cancelled, expired, reclaimed, deleted or paid-uncertain operations.
  Independent code/architecture rereviews returned APPROVE/CLEAR. Fresh root
  verification passed **808 Python tests with one privileged-port skip**, 108
  Node tests, syntax checks for 25 JavaScript modules, Ruff and AST parsing.
  The unmodified CLI worker and loopback API passed a synthetic two-application
  flow using the actual pinned local embedding/reranking models and Chroma HTTP:
  four corpus indexes, stored packet publication with selected quotes/omissions
  and a cover-letter target, irrelevant metadata edits, exact restart inspection,
  stale history/idempotency replay and revocation/isolation cleanup. Owned helpers
  were reaped and synthetic storage removed. No paid/public-employer calls or
  semantic-quality, Docker, friend-install or release qualification is implied.
- **S5 generation/publication increment:** stored, current per-question packets
  drive a strict plan/draft/critique pipeline, optionally one rewrite and fresh
  final critique (3 or 5 provider calls). Exact preview disclosure, affirmative
  acknowledgment, purpose consent, explicit configured ceilings and lazy worker
  credentials precede generation. A trusted two-phase guard verifies original
  bytes outside writers and canonical packet/generation authority at actual
  before-send admission, completion and final publication. Immutable intents and
  completed-stage reuse preserve fenced restart behavior; unknown paid attempts
  retain reservations without replay. Atomic publication advances output once.
  Model-free inspection validates the full publication/provider-stage graph before
  allowing stale history; unsupported/limited/incomplete text remains inspectable.
  Automated factual/nonfactual inventories and semantic support remain fallible.
  Independent review prompted regression-first fixes for optional manual-question
  overblocking and orphan provider-response forgetting. Required manual questions
  still block, optional ones stay visible, and forgetting uses canonical attempt
  scope rather than missing or cross-application job links.
  At this publication, runtime editing, one-call reassessment, exact human review,
  integrated drafting UI and human-labelled semantic-quality qualification were pending. Generation
  inspection never claims review/browser eligibility. **S5 is not complete.**
- **S5 local editing/export increment:** current generation or edited drafts can
  create immutable exact-user-text revisions with empty ledgers and unassessed
  status, even for unchanged text. Parent hashes, full-vector CAS, original-source
  checks and recursive publication validation preserve history; exact local retries
  advance output only once. Required-answer/manual/limit warnings remain visible.
  Up to 64 edit links per generation are supported; a 65th is rejected before
  publication. Current or intact stale/blocked text exports as plain text with
  fixed headers, without provider/history internals. Downloaded copies are outside
  managed forgetting. Managed canonical changes before CAS reject; original-file
  corruption observed during verification rejects, but unmanaged filesystem
  mutation after that check is not atomically prevented. No cloud/model/key access
  or review/browser eligibility is introduced. At this publication, runtime
  reassessment, exact human review, integrated UI and semantic/release gates were pending.
- **S5 one-call reassessment increment:** a current unassessed local edit can
  disclose exact text/context and queue a separate assessment-purpose job. One
  critique publishes a new immutable same-text revision with fresh ledger; no
  rewrite or fact confirmation occurs. Intent, original-source guards, canonical
  recapture, explicit limits and atomic output publication retain the generation
  failure/uncertainty boundaries. Completed-stage reuse binds immutable payloads
  and permits earlier positive intermediate fences with a current terminal fence.
  Required manual questions and semantic blocks remain unresolved/visible. Mixed
  histories carry edit depth across assessments, with 64 edits/128 total links.
  Assessment consent must be explicitly granted before generation; adding it later
  stales old edits rather than silently rebasing them. Preview/queue/inspection
  read no key or models. Exact human review, integrated UI and human/paid semantic
  and release qualification remain pending; review/browser eligibility stays false.
- **S6 data preview only:** `/ui/workspace/index.html` connects canonical Python
  onboarding, pending confirmations, application inputs, feedback, selected
  document import and hybrid quotation/citation inspection. Separate typed values,
  explicit consent, legacy-import dry runs and saved-state export are exposed
  without enabling cloud or browser actions. Independent code review approved and
  architecture cleared after six edit/selection/bootstrap/identity/Unicode/cleanup
  issues were repaired. Seventeen Node regressions, four Python UI tests and actual
  synthetic browser flows passed, including stale CAS and delayed-response races.
  The complete Node suite passes 90 tests; syntax checks cover 21 modules. The
  preview preserves the default evidence page and Node assets. Draft/review
  integration, a full stable-ID question editor, full accessibility audit
  and release qualification remain pending; **this does not complete S6**.
- **S6 activity increment:** selected-application and related profile index jobs,
  explicit cancellation/status refresh, profile-wide unknown-price usage and
  stored static-research history/run/source inspection are connected. Separate
  request slots suppress superseded successes/errors without replacing forms or
  acknowledging edits. Actual synthetic local-API browser checks verified dirty
  buffers, focus/caret, source/run/owner races, literal hostile text and bounded
  Unicode previews. Browser QA found long hash/JSON overflow; a scoped wrapping
  rule and regression repaired it at 375, 768 and 1280 pixels. The full Node suite
  passes **108 tests**, with 25 modules syntax-checked; the full backend passes
  **638 tests, one privileged-port skip**, using pinned local models and an owned
  Chroma HTTP fixture. No research-launch, paid retry, drafting, review or browser
  execution control is added. This is bounded inspection evidence, not full S6,
  accessibility, Docker or friend-installation qualification.

## Qualification boundaries

The S6-A writing increment connects saved packet/draft inspection, immutable
local edits and saved-text export to the preview. It consumes authoritative
frozen target/publication bindings, preserves unsaved text across unrelated
refreshes, and retains uncertain saves for explicit exact-key reconciliation.
Settled permanent conflicts can enter a scoped sticky read-only handoff with
in-memory exact operation/newer text, remount reconciliation and privacy purging.
List absence never proves non-commit; hard close/reload loses the capsule.
Generation/reassessment launch, exact human review, manual-field resolution and
browser actions are not wired. Actual headless Chrome with a synthetic local
API/SQLite/Chroma fixture exercised keyboard selection/save, exact 251-byte saved
UTF-8 downloads preserving CRLF rather than unsaved prose, newer typing during a
real edit barrier, unchanged textarea/focus/caret during activity refresh, literal
hostile-text rendering and a real post-commit 409 followed by read-only handoff,
remount and exact-key reconciliation without duplicate publication. Input/history
write guards rejected actual clicks while quarantined. Screenshots at
375/768/1280px had no horizontal overflow; a bounded axe 4.12.1 WCAG2A/AA scan
reported 22 passes, zero violations and zero incomplete checks, with no captured
console/runtime errors. Missing NSPR/NSS/ALSA libraries were recovered from
verified official packages into the explicitly approved isolated tool cache only;
no system or project package changes, paid cloud calls or employer actions occurred.
This evidence is not WCAG certification, cross-browser coverage, full S6 or release
qualification. Controller/backend tests are separate evidence, not browser proof.

S6-B1 adds one SELECT-only current drafting-state snapshot and read-only selected-data
disclosure inspection for generation and unchanged-text assessment. Generation uses
the authoritative full current vector; assessment retains the exact current local
edit's own vector/hashes/text. Options, writing or domain input changes invalidate
the preview; private inspection content is cleared on retirement. Purpose status
is provider-specific and separate from preview success. No enqueue/acknowledgement,
cloud send, key discovery, budget enabling, review or browser action is introduced.
Independent code and architecture review covered the bounded implementation. A
separate actual B1 browser fixture exercised generation/assessment disclosure,
exact Unicode/CRLF text, applicable OpenAI purpose state, five/one-call bounds,
unknown money and pending-GET invalidation preventing its preview POST. Jobs,
idempotency keys, attempts and budget records were unchanged. Activity refresh
preserved writing/focus/caret, domain edits blocked inspection and scope retirement
cleared retained private DOM. The three viewport widths had no horizontal overflow;
a bounded axe scan reported 22 passes, no violations/incomplete results, and
captured console/runtime errors were empty. The fixture's backend import predates
the narrow strict retained-counter repair; fresh backend HTTP/regression tests
cover that repair separately. No paid provider or release qualification is claimed.

S6-B2a adds explicit Settings-only profile reservation-limit inspection/configuration
through the existing budget API. Four blank integer inputs, a separate unchecked
acknowledgement and request guards prevent implicit configuration or duplicate
in-flight saves. Refresh displays an observed snapshot without replacing fields
or acknowledging edits; matching save readback acknowledges only its submitted
form generation. Unknown saves retain inputs/dirty state and require explicit
observation before a new acknowledged last-writer-wins update. That observation
does not settle prior writes. Limits are not monetary caps, consent or key checks
and may affect already queued/running work. No paid-launch or provider action is
introduced. Paid enqueue remains separately gated on a durable admission fence:
page-memory recovery and job-list snapshots cannot prevent distinct-key admissions
after reload or from another tab. Full S6 and release qualification remain pending.

S6-B2b activates separate durable admission metadata for generation/reassessment.
Strict launch wrappers bind scope, operation, admission revision, unchanged inner
request and assessment parent. One writer atomically inserts job, envelope key,
retained binding and consumed head; different keys cannot reuse a consumed capture.
Exact admitted wrapper replay remains historical even after currentness changes.
Raw requests are accepted only as strictly associated legacy read-only replay.
Generic fresh paid insertion and drafting warned retries are denied; worker lease,
provider/cached-result and publication paths additionally require current admission.

Privacy invalidates affected heads and atomically marks full paid-job scrubs without
resetting consumed captures or releasing uncertain reservations. Marked complete
scrubs can cease blocking fresh admission, but cannot restore results or execution;
prepared/unknown attempts remain dominant. At the maximum counter, content/scope
revocation still denies dispatch. Canonical legacy status/cancellation does not parse
arbitrary retained parameters or require a live deleted application. The admission
GET is a separate content-free, read-only history predicate, not a spending grant.

Completed-history validation repeats the full local publication graph inside the
admission writer. Its CPU cost grows with retained history; no constant latency is
claimed. Owned malformed publications block their owner; foreign reference auditing
detects discoverable exact conflicting IDs without treating opaque foreign JSON as
a global outage. This does not prove absence of hidden links in malformed foreign
rows. Stop all old API/workers before upgrade. Provider compatibility, full S6,
Docker/friend installation and release qualification remain pending.

The port-443 hostile-receiver test could not bind its privileged port on this
host and remains skipped. An unprivileged rejected-URL receiver test observed
zero connections; that and one successful public fetch do not establish the
  entire deployed DNS/TLS containment matrix. Process resource limits are not an
OS security sandbox, nor a hard real-time scheduling guarantee.

Cloud quality evaluation needs separately configured credentials, explicit
purpose consent and budget. Docker runtime, consistent restore, independent
friend installations and later companion installations are actual release gates,
not outcomes inferred from configuration or synthetic mocks. No live employer
application actions are authorized by implementation tests.

The preserved Node app and Python evidence workbench remain runnable separately.
Python API-only generation, immutable local edits and clean export are described
above, together with one-call unchanged-text reassessment; saved writing UI
inspection/edit/export and separately acknowledged paid UI controls are bounded
previews. The later exact-writing review increment below adds deliberate human
acknowledgement, not whole-application approval. Browser automation remains
unavailable pending its own integration and independent gates. Each
friend uses an independent local installation, not a hosted shared account.

S6-B2c connects explicit generation and unchanged saved-edit assessment controls.
Strict admission/selected-data capture precedes the final preview; acknowledgement
is initially unchecked and cleared by context/configuration changes. Page-owned
registry tokens serialize actions across retired/replacement views and retain exact
unknown requests without replaying known jobs. Fresh terminal/result/admission
resolution is explicit, not inferred from cached status or a matching head. Results
are correlated server-verified publications, never browser-proven hashes or automatic
editor adoption. Composed mutation locks preserve unrelated typing; direct cloud
revocation and recognized privacy deletion retain their separate safety semantics.
No background polling, private browser persistence, research launch, human review,
form filling, submission or qualified friend release is introduced. Actual provider
compatibility, semantic quality, Docker/restore and friend-install gates remain open.

An explicit **Refresh local connection** control supports rotating local boot
tokens after API restart without reloading the page or losing retained operations.
It reads only the existing status endpoint, validates its closed DTO, and updates
the connection credential—not scope, previews, buffers, consent or recovery.
Reconciliation remains a separately chosen action; no automatic resend is added.

## S5 exact writing-review increment — verified backend component

The local review preview and acknowledged review API create an immutable,
same-text/same-ledger child with an immediate child-bound snapshot. The operation
advances only application output and creates no paid job, attempt, consent,
factual confirmation, manual-field resolution or browser authorization. Fresh
review checks current originals and retained operation history; exact retained
replay preserves its original child without renewing approval. Required manual
questions block even with same-name typed values. Later edits clear assessment
and do not inherit a review snapshot.

Strict request/disclosure/publication models, review/snapshot tamper checks,
atomicity, replay/response loss, deletion/orphan handling and API integration have
targeted synthetic tests. Actual API DTOs are consumed by the real workspace JS
across generation/review/edit/assessment; review children cannot satisfy paid-job
result resolution. The UI supports inspection/edit/export only, with no new
review controls, automatic adoption or approval badge. Whole Node currently
passes 590 tests and syntax checks cover 42 modules; these are not browser or
semantic-quality qualification.

On 2026-10-13, independent verification confirmed **1,977 positive backend cases**
against one frozen source inventory, including actual 64-edit, 128-edit/assessment
and 193-total-link histories. The maximum case exercised 64 edits, 64 assessments
and 65 reviews, followed by uncached inspection/export/replay, limit denials,
depth/cycle faults and concurrent ASGI/health requests with default recursion.
Assessment used the real Worker's default 30-second lease/10-second heartbeat;
initial generation used the existing 60-second direct claim. No leases, system
limits or recursion limits were increased. Maximum-case setup took about 54
minutes: this proves the bounded scenario, **not an interactive latency SLA**.

This is explicitly **stitched positive evidence, not a clean single full run**.
The original host run remains recorded as NON_PASS: its anonymous loopback
receiver could not bind privileged port 443, and three gzip parametrization IDs
included import-time timestamps. All 92 fetch cases then passed in an isolated
unprivileged user/network namespace. Exactly three IDs were mapped only after
byte-for-byte equality outside their recorded gzip MTIME bytes was verified;
all other case identities remained exact. The remaining cases ran in fresh
bounded processes against unchanged source. The aggregate verified all 1,977
positive cases with no accepted skips, failures or errors, retained original raw
reports and checked owned-helper cleanup. No system or project packages changed.

Independent source reviews covered the review implementation and invocation-local
publication-discovery optimization. Its regression first observed five owner scans
where one is required; cached parsing remains confined to one guarded unchanged
SQLite snapshot, never a permission token. A separately published provider fix
rechecks live lease and consent authority at the final effect boundary; this is
admission currentness, not an atomic guarantee about later socket scheduling.

The actual browser passed review selection/edit/export, dirty-editor preservation
and stale-review export on unchanged UI sources. Separate layout checks covered
three viewport widths; the full functional matrix was not repeated at every width.
Bounded axe found zero violations, not accessibility certification. Actual review
action controls require the next S6 component and separate browser qualification.

Earlier diagnostic attempts remain failures/interrupted evidence, not passes: an
unrenewed setup lease stopped one history at 92 links; another stopped at assessment
54 (161 links) with `PROVIDER_UNKNOWN`, whose cause is unproven because its volatile
fixture was gone. A monolithic run also exhausted host thread capacity. Subsequent
tests used retained owned fixtures and fresh per-file processes. A post-terminal
heartbeat race is accepted only with an intact same-worker/fence certificate and
an unexpired lease at completion; cancellation, expiry and damaged terminal state
still deny it. No paid calls, semantic-quality, completed S5, Docker/friend-install
or production-release claim follows from this backend component.

### Inactive inferred-rubric validation component

Commit `a88c32b` adds a pure, unconnected structural validator. It checks supplied
canonical scope, full-text hashes and exact supporting spans; preserves indexed
omissions; and labels interpretations as inferred, semantically unassessed and
authority unchecked. It does not authenticate originals, establish currentness or
availability, create generation-bound criteria, call providers or affect drafting.
Direct copied/constructed model-instance regressions exposed and repaired an output
revalidation gap before publication. Independent source reviews and fresh main-tree
verification passed 191 targeted tests (including existing quote regressions), plus
590 Node tests. This component does not complete S3 or qualify application quality.

### S6 exact writing-review controls — verified preview component

The workspace now connects an inline exact-writing disclosure to the existing
local review API. A separate unchecked acknowledgement and record action create
no paid job, fact/manual confirmation or browser grant. Preview invalidation and
operation settlement use separate identities. Results are selected deliberately,
never automatically adopted. Unknown post-send outcomes retain the exact request
for explicit replay. Effective newer typing can be secured in a separate in-memory
read-only capsule before navigation; quarantine survives replay/remount. Recognized
privacy cleanup uses the captured owner, while revocation preserves uncertainty.

The initial independent review found a callback-order privacy defect: a reentrant
context callback could forget an owner after a check and resurrect the operation.
Six actual failing regressions reproduced it. Final registration/dispatch checks
now follow mutable callbacks and bind the accepted privacy epoch. Independent
re-review passed 272 targeted tests and 12 callback probes. A fresh whole Node run
passed 704 tests with no bad outcomes; syntax checks covered 47 modules, not a
typecheck. Seven old source-extraction harness failures were repaired by supplying
new dependencies and asserting the additive guards, not by skipping old behavior.

Four actual production-controller-to-ASGI cases passed across tech and finance
inputs with a non-null cover letter and optional manual exclusion. They exercised
real post-commit HTTP 500, exact same-key/body replay, one review child/output bump,
current/historical outcomes, newer typing/quarantine and unchanged paid accounting.
These are synthetic workflow fixtures, not model quality or actual-browser proof.
The source-bound browser passed the finance lost-response path: keyboard disclosure,
unchecked acknowledgement, real delayed post-commit HTTP 500, same-node focus/caret
and newer typing, read-only handoff/remount, exact replay, saved export and synthetic
privacy deletion. Layout fit at 375/768/1280px and scoped axe found zero violations;
the full functional matrix was not repeated at each width. The separate tech
browser path also passed normal no-loss recording/unlock without automatic
adoption, native dirty-guard cancellation/confirmation and explicit saved-child
selection/export. Native Tab/Shift+Tab, Space and Enter traversed review controls.
Temporarily disabled buttons lost DOM focus, but sequential navigation stayed
local without a trap or navigation restart; this does not claim uninterrupted
button focus. Both source-bound phases preserved all 176 frozen files and the
128-file Python membership, then closed owned browsers/servers and verified ports
reusable. Final publication evidence and documentation-delta review remain
leader-owned.
This does not complete S6 or qualify a product release.

### Docker qualification increment — isolated pre-controls snapshot

An allowlisted 81-file S5 snapshot, before the new review controls and inactive
Greenhouse adapter, built successfully with locked dependencies and anonymous
public downloads. Windows-native owned tool state resolved earlier UNC-path
failures; their exact mechanism is unproven and failed reports remain retained.
No default personal Docker config or credential-helper fallback was used.

Actual Compose startup verified a healthy app, app/worker UID 10001, capability
drop/no-new-privileges, private Chroma heartbeat, read-only worker model mount and
loopback-only host port 38037 in an owned override. A synthetic tech/finance profile
survived restart of all three owned containers. Model readiness and cloud access
remained false. Exact created containers, network and three volumes were removed
and absence verified; owned images/build cache remain. Chroma vendor defaults are
not claimed to be non-root or capability-drop-all. This proves that snapshot's
bounded startup/persistence, not current-workflow model provisioning, full retrieval,
backup/restore, friend installation, complete S7 or release readiness.

### SDK launch isolation — focused verified increment

The synthetic Chroma 1.5.9 dotenv-read regression is repaired for supported Linux,
WSL and Linux-container launchers. A stdlib-only parent creates a verified empty
0700 lifetime SDK CWD, transfers a closed non-secret command through inherited
FDs, and runs a fresh isolated Python child. Paths retain caller-relative meaning;
production environment inheritance and deferred cloud-key access are unchanged.
Default SDK embedding denies before import, and default CLI dispatch guards before
Store/job mutations. Explicit injected factories remain supported. Individual
Chroma settings also use `_env_file=None`; the dotenv-disable flag alone is not
claimed to protect imports. Evaluation storage is a separately parent-owned
workspace, never the lifetime CWD or an overlapping caller input/output path.

Fresh frozen-source verification passed **237 focused regressions** across 12
files, including four actual API/controller writing-review cases, plus **five
actual-SDK tests**. Two unchanged real-model retrieval tests were explicitly
deselected; this is not a full backend-suite or model-quality run. The seven public
wrappers were exercised from direct-hostile and nested-ancestor caller fixtures,
with parent/child dotenv-open observations and real pinned SDK imports/defaults;
expensive command bodies in that matrix were explicitly injected. Separate probes
exercised unmodified Chroma, later settings, a persistent client and the production
HTTP-client factory against an owned local Chroma server. GREEN observed no canary
opens; positive controls detected the original reads. Independent code and
architecture reviews closed the concrete findings. Ruff and syntax checks passed;
no typecheck claim is made.

A fresh allowlisted **85-file** Docker context built locked app/worker images and
passed actual startup, private Chroma heartbeat, loopback-only publication and
synthetic tech/finance-profile persistence across exact stop/start. App/worker SDK
children used empty 0700 roots owned by UID 10001, with held-FD/path identity and
new-session process groups. Both parents exited 143 on graceful TERM; old roots
were absent after restart. Exact owned containers, three volumes and network were
removed and absence verified. Earlier tool-only PowerShell array-serialization
and native-argument diagnostic failures remain preserved, not recast as passes;
a fresh clean smoke followed their corrections. No product change hid them.

Bounded shutdown can forcibly interrupt standalone work; existing unfinished-job,
fence, consent and uncertain-accounting rules remain authoritative. No provider,
worker lease, data schema, model pin, dependency or UI behavior was changed. This
closes the narrow SDK launch issue, not full S6/S7, semantic quality, a complete
Docker retrieval/drafting workflow, restore, two-friend installation, browser
filling/submission or private/friend release readiness. No actual private dotenv,
credentials or applicant documents were read during qualification.

### S7 R1 — inactive structural archive boundary

A private structural scanner now checks a constrained, uncompressed USTAR
archive: closed JSON declarations, exact member inventory and SHA-256 hashes,
streaming size limits, strict framing/padding and no-follow selected-file identity.
It never extracts members, opens SQLite or uses archive member paths as filesystem
authority. Its immutable-looking result is deliberately caller-fabricable and
**nonauthoritative**; an opaque SQLite-named payload can pass structural inspection
without proving database validity, ownership, provenance or permission to restore.
No public inspection/preparation API or production caller is activated.

Fresh verification passed **187 focused cases**, including independent raw-header
adversarial fixtures and an unmodified stdlib USTAR-writer positive control. Two
fresh collections were identical, and a separate import probe denied writes,
network/process/CWD changes and confirmed no SDK, SQLite or Store import. All four
new source/test hashes and 165 unchanged published SDK-baseline hashes matched.
Independent code and architecture review closed the TAR-alignment and safe-error
findings with actual RED regressions. Ruff and syntax checks passed; this is not
a full-suite, typecheck or peak-memory benchmark claim.

This is an **inactive S7 component, not usable backup/restore**. Logical SQLite and
original-source/provenance validation, offline capture, destination installation,
startup/recovery/privacy integration and actual Docker restore remain subsequent
work. No CLI, Store/jobs/schema, cloud/provider, lease, model or dependency behavior
was changed. Full S7, 1,000-chunk performance, authorized quality evaluation and
independent friend-installation gates remain unqualified.

### S7 R2a — inactive staged physical-catalog observation

A separate private observer revalidates the same selected archive descriptor and
all member hashes, copies only the database into an owned 0700 stage, and inspects
that copy in a disposable Linux Python child. Originals are not extracted and
the source database is never opened by SQLite. Canonical rollback-format headers,
0600 file identity/hash checks, a closed four-FD/4096-byte JSON protocol, and
verified 512 MiB address-space/zero-core limits constrain the boundary. SQLite
controls precede the first catalog query; the exact trusted 57-object/26-table
catalog must match before fixed metadata queries. Five-second SQLite work and
ten-second child deadlines are distinct from preceding archive I/O bounds.

Fresh frozen-source qualification passed **335 focused cases**: 187 R1 and 148
R2a tests, with two identical fresh collections and exact XML membership.
Fourteen demonstrated behavioral RED cases passed after narrow repairs, including
actual child deadline/FD faults and the installed progress-callback boundary.
Independent code and architecture reviews closed the findings. Ruff and syntax
checks passed; this is not a full-backend-suite or typecheck claim. Import-only
qualification still confirms no SQLite, SDK, Store or process/write side effects.

The trusted catalog and actual configuration readbacks were qualified on SQLite
3.53.1 in WSL and 3.40.1 in Docker. **Nine actual Docker checks** used 62 allowlisted
copied files against the pinned runtime, not a rebuilt current-product image.
Unmodified-child acceptance and hostile schemas with forged supported manifest
hashes were exercised; a separately instrumented child verified resource limits
before SQLite import. Exact owned containers and recorded clients were absent
afterward. Tool-only incomplete-context and Ruff-cache cleanup failures remain
preserved; fresh corrected-tool qualification passed without hiding them through
product changes. Fault-injected uncertain stages remain intentionally retained,
not swept or presented as universally cleaned fixtures.

The result remains caller-fabricable, **nonauthoritative catalog data**. It does not
validate application rows, B-tree/foreign-key integrity, original-source graphs,
model provenance or restore readiness. No public inspection/preparation API,
CLI/startup wiring, Store/jobs/schema mutation, cloud/provider/model access or
browser action was added. Complete logical validation, offline backup capture,
destination installation and recovery/privacy integration remain subsequent S7
work; full S7 and friend/release qualification are still incomplete.


### S7 R2b increment 1 — inactive logical row shapes

A pure helper now checks the exact 26-table/26-record-kind registry, strict JSON,
persisted scalar types and local SQL/JSON identity mirrors. Serialized-row,
aggregate JSON-work, per-row node and depth limits are explicit. Iterator-based
traversal avoids an unbounded sibling frontier. This is **shape-only coverage**:
`GRAPH_VALIDATION_COMPLETE` remains false, and no graph observer or production
restore caller has been activated.

Fresh qualification passed **79 row tests** in an isolated copy containing the
published backend and only this increment's three new files. Two collections
were identical; XML membership, import-only write/network/process tripwires,
Ruff and syntax checks passed. Independent review findings were fixed after
actual RED cases, including the unpublished test-helper dependency exposed by
the clean publication check. These are not full-suite or typecheck results.

An actual CHECK-invalid synthetic database demonstrates why native read-only
SQLite integrity results are not sufficient: integrity can report `ok` while an
admission revision is negative. The explicit row predicate rejects that value;
production validation stays read-only rather than relaxing the SQLite boundary.

Cross-row ownership, provenance, job/accounting/history lineage, original bytes,
the complete logical child protocol and usable backup/restore remain unfinished.
No schema, Store/jobs/provider behavior, consent, browser action or dependency
was changed. This increment does not establish full S7 or release readiness.
