# Next steps — December 2026 (draft)

Status: **draft for discussion**, written 2026-12-05 and revised the same day after
choosing "plugin for Claude and ChatGPT, plus a local app". The reviewed S0–S12
roadmap ([implementation slices](implementation-slices-researched-applications.md))
stays the reference for the Python track, which this plan freezes.

## Status (2026-12-05)

Built on `feat/plugin-and-app` against the
[build contract](plugin-architecture.md), in workstreams W1–W9.
- **Everything is on `feat/plugin-and-app`:** W1–W9, including the review
  write-up ([docs/review-2026-12.md](../review-2026-12.md)) and the fixes from
  its final round.
- **Merged into `main` and pushed on 2026-12-05,** so the GitHub install
  routes in the README read this version.

| Stage | Status | What exists, and what is still open |
|---|---|---|
| **0. Tidy up and decide** | Partly done | **Done:** `npm test` is green on Windows (2 tests skipped by design: Unix file modes and SIGTERM), and `backend/` is frozen. **Done (owner):** merged into `main` and pushed (2026-12-05). **Open (owner):** the licence and open-source decision; deleting the stale remote branch `feat/greenhouse-acquisition-r1`; the "You" items. |
| **1. Skills-only plugin, then the quality check** | Built and evaluated; **human check not run** | **Skills:** four skills replace the three planned names: `apply-to-job`, `write-cover-letter`, `research-employer` and `build-profile` (W3), tuned over the eval iterations and updated for `verify_research` and cover-letter citations (W7). **Packaging:** both manifests (W4). **Evals:** [evaluation.md](../evaluation.md); see it for the latest pass. In pass 3, 8 of 9 cases passed every deterministic check, and a blind judge preferred the plugin to plain Claude in both comparison cases. Pass 4 ran on the research split: `verify_research` ran in every Claude run. **Open (owner):** the Stage 1 human check with 5 real postings, and its gate ([evaluation.md §6](../evaluation.md#6-what-the-human-stage-1-check-should-verify)). |
| **2. Local MCP server on the shared data** | Built; **done-when met with synthetic students only** | The W7 evals drafted and saved validated drafts from confirmed facts in Claude Code and in Codex, on real postings with synthetic profiles. Not yet with a real student's own facts. See the notes below the table. |
| **3. Local app as the workspace** | Built | See the notes below the table. |
| **4. Friends** | Docs ready; **trial not started** | **Done:** the README install guide, [PRIVACY.md](../../PRIVACY.md), the [quickstart](../quickstart.md), and `npm run package` building the plugin zip (W8). **Open:** trying the GitHub install on each host; the trial with 2 friends. |
| **5. Web and mobile** | Not started | |

**Stage 2 notes**

- **Spike (W4).** Answered:
  - both hosts start the server and speak the 2026-07-28 MCP protocol;
  - the working directory differs between hosts;
  - Codex passes only a whitelist of environment variables;
  - what each install route copies.

  Not answered: whether Cowork starts the server on the computer; `.mcpb` in
  regular Claude chat; whether ChatGPT desktop picks up a personal marketplace
  (it needs the GUI). See [docs/plugin-packaging.md](../plugin-packaging.md).
- **Built:**
  - the shared core and the per-user data folder (W1, W2);
  - the multi-process store, schema v2 (W1);
  - 19 tools (W5): `save_research` saves offline, and `verify_research`, the one
    open-world tool, checks quotes on their pages, after the evals showed Codex
    refusing a fetching `save_research`;
  - draft checks for invented motivation and relative dates (W2), and
    cover-letter citations (W5);
  - research citation checks (final round): a cited quote not found on its
    page, or research no longer saved, blocks review, and research that
    couldn't be checked is labelled. `verify_research` reports what its results
    mean for the current draft.
- **Confirmation stays human.** `confirm_facts` works only after the student turns
  on chat confirmation in the app; the contract changed the plan's "never confirm"
  to that.
- **Real host runs:**
  - Claude Code with Haiku: `get_workspace`, `create_profile` and `propose_facts`;
  - the W7 evals: eight cases end to end in Claude Code, and Codex case 8 with
    the real tools ([evaluation.md](../evaluation.md)). In pass 4,
    `verify_research` ran in every Claude Code run;
  - the W8 zip in Claude Code: the server and skills load, and `get_workspace`
    answers.
- **Open:** the eval runs allowed the tools in advance, so no host's approval
  prompt for `verify_research` has been seen. Codex has not called it.

**Stage 3 notes**

- **The workspace (W6) has these pages:**
  - Overview;
  - Applications: tracker, research with verification badges, draft with
    counters, checks, each cited research claim's check status, edits, previous
    versions, review/submit, export with a "Research cited" section, and where
    and when the AI policy was checked;
  - Brain: review queue and CV paste import;
  - Voice;
  - Interview;
  - Settings: chat confirmation, data folder, plugin pointers.
- **Idle stop.** An app started by `open_workspace` stops after 2 idle hours;
  `npm start` runs until stopped. `COPILOT_START_TIMEOUT_SECONDS` (1–120,
  default 8) lengthens the wait for the app to start on a slow machine.
- **Older data.** `npm start` says so when older `.data/` data was not copied
  because the data folder already had data.
- **Open:**
  - CV import takes pasted text only; there is no PDF import;
  - in-app AI is still the optional OpenAI key; Sign in with ChatGPT is not done.

**Review (W9, [docs/review-2026-12.md](../review-2026-12.md)).** The first pass
and the app pass found 1 high, 8 medium and 15 low findings. The final pass found
21 of them fixed and 3 partly fixed (H1, M6, M8), plus new findings M9 and
L16–L20. The final round then fixed:

- M9 and the research part of H1 (the research citation checks);
- L16 (W7's updated skills), L17 (eval cleanup), L18, L19 and L20;
- the M6 notice for older data that was not copied.

M8 remains a documented, accepted risk. W9's re-check of the final round is in
the same file; see it for the current state rather than the counts here.

**Verified** (Windows, Node 24.21.0):

- `npm test` at `20f38e8`: Windows 1004 tests, 0 failures, 2 skipped by design; WSL 0 failures, 5 zip tests skipped;
- `npm run package` at `20f38e8`: 52 files, `npm run test:package` 7 of 7;
- Claude Code 2.1.337 loading the folder and the zip (rebuilt from `214f30d`:
  19 tools, 4 skills, `get_workspace` answers);
- the W7 eval cases in Claude Code and Codex CLI 0.174.0.

**Not verified:**

- Claude Desktop and Cowork in the GUI, including **Upload plugin**;
- the ChatGPT desktop app in the GUI;
- macOS;
- installing from GitHub in Claude Desktop/Cowork, ChatGPT desktop and Codex (the Claude Code CLI install from GitHub was verified on 2026-12-05);
- the update flow;
- the hosts' approval prompts for `verify_research`, and `verify_research` in
  Codex;
- `COPILOT_START_TIMEOUT_SECONDS` under Codex.

**Decisions left to the owner:**

1. the licence and whether to open-source the plugin;
2. merging `feat/plugin-and-app` into `main` and pushing it, which the GitHub
   installs need;
3. deleting the stale remote branch `feat/greenhouse-acquisition-r1`;
4. the Stage 1 human check with 5 real postings
   ([evaluation.md §6](../evaluation.md#6-what-the-human-stage-1-check-should-verify)).

## Where we are

- **Two separate apps.** The Node app (`npm start`, port 3000) already runs the whole
  flow: interview → confirmed memories → manual job entry → web research →
  plan/draft/critique (3–5 model calls) → edit, review, history. The Python app
  (`backend/`, port 3001) is the stricter rebuild (citations, durable jobs, immutable
  edit history), but its UI is a preview and it cannot research a real posting. Its
  research step only passes pages that contain literal `Company:` / `Employer:` /
  `Role:` lines, and it fails any page that mentions "sign in", "login" or
  "javascript" (`backend/copilot/research/broker.py:122`, `:143`). Packets and
  drafting require that pass (`backend/copilot/retrieval/packet_service.py:268`).
- **No real model call has ever been made** by either app. Every AI test uses canned
  responses.
- **Tests:** Node 704/704 pass on Linux. On Windows 703/704 pass; the one failure is a
  Unix file-mode assertion (`test/store.test.mjs:26`). Python suite not re-run since
  13 Oct.
- **Last commit 14 Oct.**

## Direction

Ship the application method as a **plugin for Claude and ChatGPT**, so each person's
own subscription does the research and writing inside apps they already use. Keep a
**local app** as the private workspace that owns the data. Both use one shared core
and one data folder on the user's machine.

Why this shape:

- **It's the sanctioned way to use people's subscriptions.** They are using Claude or
  ChatGPT themselves, with a plugin installed. There's no credential handling and no
  grey area, unlike scripting the CLIs or a website offering subscription sign-in
  (see [Background](#background-research-2026-12-05)).
- **No hosting for the first versions.** The plugin's data tools run as a local
  process, so personal data stays on the machine.
- **The local app keeps what a chat can't:** human confirmation of facts, an overview
  of every application and deadline, editing and export.

## Architecture

| Piece | What it does | Where it runs |
|---|---|---|
| **Shared core** | Data model and store; question bank; picking relevant confirmed facts; validation (evidence IDs, missing answers, word/character limits); research excerpt checks; export | Imported by both the local app and the MCP server |
| **Local app** (`src/server.mjs`, `public/`) | Private workspace: interview, **confirming facts**, applications and tracker, drafts, editing, export. AI is optional | User's machine, in the browser |
| **Plugin skills** (`skills/*/SKILL.md`) | The method: interview coaching; role research from official sources; plan → draft → critique → one rewrite; never invent facts | Inside Claude and ChatGPT |
| **Plugin MCP server** (`server/`) | Tools over the shared core and the same data folder: read confirmed facts; **propose** (never confirm) facts; save applications; record and verify research; validate and save drafts; export | Local process started by Claude Cowork, Claude Code, ChatGPT desktop or Codex |

### Where each part works (official docs read 2026-12-05; not yet tested)

| | Claude | ChatGPT / Codex |
|---|---|---|
| **Plans** | Plugins and skills: Pro, Max, Ultra, Team, Enterprise. **Not Free.** | "Depends on your plan, workspace, role, region"; not itemised |
| **Skills only** (no data tools) | Chat on web and desktop, Cowork, Claude Code | ChatGPT and Codex |
| **Local MCP server** (our data tools) | **Cowork** (session on your computer) and **Claude Code**. Regular chat ignores local servers | **ChatGPT desktop** ("Desktop only" plugins, local threads) and Codex |
| **Our data on web or mobile** | Needs a hosted HTTPS server | Needs a hosted HTTPS server |
| **Install without review** | Customize → Plugins → Add marketplace (GitHub URL), or upload a `.zip` | Personal marketplace (`codex plugin marketplace add owner/repo`), then restart ChatGPT desktop |
| **Public directory** | Any paid user can submit; automated security scan plus human review; repo must be public | Verified developer identity plus review; local-MCP listings "limited to approved partners"; needs a public HTTPS endpoint |
| **Package format** | `.claude-plugin/plugin.json`, `skills/`, `.mcp.json`; no top-level `bin/` | Root `plugin.json` (Agent Plugins schema), `skills/`, `mcp.json` |

Both platforms read the same `skills/<name>/SKILL.md` files, so one repo can carry
both manifests.

Sources:
- Claude: [plugins overview](https://claude.com/docs/plugins/overview), [platform support](https://claude.com/docs/plugins/platform-support), [plans](https://support.claude.com/en/articles/13837440-use-plugins-in-claude-cowork), [directory](https://claude.com/docs/directory/publish), [skills](https://claude.com/docs/skills/overview.md).
- OpenAI: [plugins](https://developers.openai.com/plugins), [help](https://help.openai.com/en/articles/20001256), [packaging](https://developers.openai.com/plugins/build/plugins.md), [desktop-only](https://developers.openai.com/plugins/deploy/desktop-only.md), [guidelines](https://developers.openai.com/plugins/plugin-guidelines.md).

## Plan

### Stage 0 — Tidy up and decide (half a day)

- [ ] Make `npm test` green on Windows: skip the `0o600` assertion on `win32` (`test/store.test.mjs:26`).
- [ ] Delete the stale remote branch `feat/greenhouse-acquisition-r1`; the same change is already on `main` (identical patch-id).
- [ ] Freeze `backend/` (Python): keep it, stop extending it.
- [ ] Decide on open-sourcing (public repo plus licence). It makes installing the plugin from GitHub straightforward. It also opens OpenAI's Sign in with ChatGPT route for open-source local apps, which could power optional AI inside the app. That route registers the app at first sign-in, with no client secret; the docs don't say whether approval is needed.
- [ ] **You:**
  - Turn off model training in Claude and ChatGPT; plugin conversations follow each account's consumer data terms.
  - Renew the Claude sign-in before 28 Dec.

### Stage 1 — Skills-only plugin, then the quality check (2–3 days)

- [ ] Turn the method in `src/ai.mjs` and `src/interview.mjs` into skills:
  - `skills/application-writer` covers:
    - required research
    - a per-question plan, draft, critique and one rewrite
    - the truthfulness rules and word/character limits
    - factual answers stay direct
  - `skills/role-research`:
    - use only official company and vacancy sources
    - quote supporting excerpts
    - keep stated requirements separate from inferred priorities
    - report gaps
  - `skills/interview-coach`: the 48-question interview. It turns answers into proposed facts for you to confirm.
- [ ] Package with both manifests. Install for yourself in Claude and in ChatGPT desktop or Codex.
- [ ] Quality check on 5 real postings (at least 2 tech and 2 finance), in both Claude and ChatGPT. Score each:
  - Is every claim true?
  - Is it specific to the employer and role?
  - Does it answer the question, within the limits?
  - Would you submit it after light edits?
  - How many minutes of editing did it need?
- **Gate:** at least 3 of 5 are "submit after light edits". If not, improve the skills
  before building tools.
- In this stage your facts live in the conversation (you paste notes or a CV). Nothing
  is saved between chats.

### Stage 2 — Local MCP server on the shared data (1–1.5 weeks)

- [ ] Spike first (half a day): a stub server with one read tool and one write tool, installed in each host. It answers what the docs don't:
  - Does Cowork start the server on your computer with access to the data folder, or inside its sandbox?
  - Does the same server, packaged as a Claude desktop extension (`.mcpb`), work in regular Claude desktop chat? Plugin-bundled local servers don't.
  - Does ChatGPT desktop pick up a plugin from a personal marketplace?
- [ ] Extract the shared core from `src/` (store, interview, context, validation, export) so the app and the server import the same code.
- [ ] Move the data folder to one fixed, configurable per-user location. Today it is the repo's `.data/` unless `COPILOT_DATA_DIR` is set (`src/server.mjs:89`), but an installed plugin runs from the host's plugin cache, not from this repo.
- [ ] Make the store safe for several processes. Today the first process holds `.writer.lock` for its whole life (`src/store.mjs:145`), but the local app, Cowork, Claude Code and ChatGPT desktop can all run at once. Move to short per-write locks with revision checks.
- [ ] Tools (stdio, Node):
  - **Read:** a profile summary, confirmed facts relevant to a question, applications and their questions, saved research and drafts.
  - **Write:**
    - propose facts (pending only)
    - create or update an application and its questions
    - record research, checking each excerpt against the fetched page
    - save a draft. Unknown or unconfirmed evidence IDs are rejected, and missing answers and limit breaches are reported.
  - **Export:** an application as plain text.
  - **Tool hygiene:**
    - Set `readOnlyHint`, `destructiveHint` and `openWorldHint` on every tool.
    - Return only what a step needs.
    - Mark fetched page text as untrusted.
- [ ] **Fact confirmation stays human.** The plugin can propose facts but never confirm them; you confirm in the local app.
- [ ] Tests: synthetic tool-contract tests, plus one real run in each host.
- **Done when:** drafting a real application in Cowork or Claude Code, and in ChatGPT
  desktop or Codex, reads your confirmed facts and saves a validated draft that the
  local app shows.

### Stage 3 — Local app as the workspace (3–5 days)

- [ ] Review queue for facts the plugin proposed.
- [ ] An application list with deadlines and status, a draft view with its issues, editing and export.
- [ ] CV import: a PDF or text CV becomes proposed facts.
- [ ] In-app AI becomes optional: OpenAI's open-source local Sign in with ChatGPT route (if open-sourced) and/or API keys. The earlier idea of scripting `claude -p` / `codex exec` is dropped.

### Stage 4 — Friends (2–3 days)

- [ ] Install guide:
  - Claude (paid plan): add the GitHub marketplace.
  - ChatGPT desktop or Codex: personal marketplace.
  - Local app: `npm start`.
- [ ] README says what the plugin does and what data it sends where. Claude's directory review requires this later anyway.
- [ ] Trial with 2 friends on their own machines and subscriptions. Each friend's data stays on their machine.

### Stage 5 — Web and mobile (optional, later; 2–4+ weeks)

Only if friends need it. This means:
- a hosted HTTPS MCP server with accounts and a database
- MCP Apps UI
- a privacy policy and a retention policy
- directory submissions

You would then hold other people's personal data (UK GDPR if you're UK-based).

## Parked

- Browser autofill and submission (roadmap S8–S12).
- Python backend work (S7 backup/restore, research gate).
- Scripting the Claude and Codex CLIs from the local app (superseded by the plugin).
- GitHub listing import (licensing and provenance unresolved).

## Open questions

1. Open-source the repo (public plus licence)? Recommended.
2. Is desktop enough (Cowork, Claude Code, ChatGPT desktop, Codex), or do friends need web and mobile (Stage 5)?
3. When are your next deadlines? Stage 1's quality check should use postings you'll actually submit.
4. Friends on Claude Free can't use plugins or skills. Is that acceptable, or should they use the local app with an API key?

## Risks

- **Less control.** The host model runs the workflow, so it's less predictable than the app's coded pipeline. Tool-side validation catches the mechanical failures; the quality check measures the rest.
- **Young, moving platforms.** The two plugin formats differ, and desktop-only rules and plan gates are still changing. Keep the manifests thin and recheck before each release.
- **Data terms.** Text sent into conversations follows each user's Claude or ChatGPT data terms, so training settings matter.
- **Unproven quality** until Stage 1's check.

## Background research (2026-12-05)

### Scripting the CLIs with your subscriptions (superseded)

**What worked** (synthetic prompt, no personal data):
- **Claude Code 2.1.337 (Ultra plan):** schema-valid JSON in ~3 s.
- **Codex 0.174.0 (ChatGPT plan):** schema-valid JSON in ~4 s warm, ~30 s cold. It used about 22k tokens for a one-line prompt, probably because the global `~/.codex/AGENTS.md` was injected.

**Why it's dropped:**
- Anthropic: subscription OAuth supports "ordinary use of Claude Code and other native Anthropic applications"; Anthropic "does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users" ([legal and compliance](https://code.claude.com/docs/en/legal-and-compliance.md)).
- OpenAI: "API keys are still the recommended default for automation" ([Codex auth](https://learn.chatgpt.com/docs/auth)).

The plugin route needs none of this plumbing.

<details><summary>Commands that worked, if this is ever revisited</summary>

```sh
claude -p --output-format json --json-schema "$SCHEMA_JSON" --tools "" \
  --safe-mode --restricted --strict-mcp-config --no-session-persistence \
  --model sonnet --system-prompt "Return only data matching the provided JSON schema." < input.txt

codex exec --skip-git-repo-check --ephemeral --ignore-user-config --ignore-rules -s read-only -C "$EMPTY_DIR" \
  --disable shell_tool --disable unified_exec --disable apps --disable plugins --disable browser_use \
  --disable browser_use_external --disable computer_use --disable image_generation --disable view_image --disable hooks \
  -c 'web_search="disabled"' -c 'approval_policy="never"' --output-schema schema.json -o out.json - < input.txt
```

Rules it would need:
- no credential handling
- dedicated `CLAUDE_CONFIG_DIR` / `CODEX_HOME`
- strip `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `CODEX_API_KEY` and `CLAUDECODE` from the child process
- no tools for drafting calls
- prompts on stdin
- fail closed on an expired login

`--bare` never reads subscription credentials, so it can't be used.

</details>

### Hosting online with users' own subscriptions

| Route | Claude subscribers | ChatGPT subscribers |
|---|---|---|
| **Website offering "Sign in with Claude/ChatGPT" that spends their plan** | **Not allowed** (quote above). No official programme found; reverse-engineered logins break the terms. | **Limited preview.** [Sign in with ChatGPT](https://learn.chatgpt.com/docs/sign-in-with-chatgpt) can spend a Go/Plus/Pro/Business plan, with per-app weekly caps. Commercial access is "currently available to selected commercial partners through a limited trial" ([quickstart](https://developers.openai.com/siwc/quickstart)). Hosted or paid apps must use the [interest form](https://openai.com/form/sign-in-with-chatgpt-interest/). |
| **Connector or plugin inside Claude/ChatGPT** | **Allowed.** This plan. | **Allowed.** This plan. |
| **Website using API keys** (ours, or each user's own) | Allowed; someone pays per use (estimate: ~$0.50–$1 per application). | Allowed; same. |
| **Local app with in-app AI** | Personal use through the official CLI only. | **Open route** for "open-source and locally hosted apps": the app registers itself at first sign-in, with no client secret. The docs don't say whether approval is needed. Needs an open-source licence first. |

**Preview limits on that route** ([preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)):
- Requests must use `store: false` and `stream: true`.
- They must omit `max_output_tokens` and `temperature`. `src/ai.mjs` sets `max_output_tokens: 8000` and doesn't stream.
- Support for JSON-schema structured output isn't documented, so test it first.
