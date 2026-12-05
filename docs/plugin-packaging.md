# Plugin packaging: Claude and ChatGPT/Codex

Status: spike results, 2026-12-05, task W4. Tested on Windows 11 with **Claude Code
2.1.337**, **Codex CLI 0.174.0** and **Node 24.21.0**. Everything marked **verified** was
run on this machine with the commands shown. Everything marked **docs** comes from the
vendors' documentation only.

The repository root is the plugin root (contract §1). One folder serves both hosts:

| File | Read by | Purpose |
|---|---|---|
| `.claude-plugin/plugin.json` | Claude | Plugin manifest: name `application-copilot`, version, description. |
| `.mcp.json` | Claude | Starts `node ${CLAUDE_PLUGIN_ROOT}/src/mcp/server.mjs`. |
| `.claude-plugin/marketplace.json` | Claude **and** Codex | One-plugin marketplace named `application-copilot`, with `source: "./"`. Codex reads it as its "legacy-compatible" marketplace (**verified**). |
| `plugin.json` | Codex / ChatGPT | Agent Plugins portable manifest with `extensions.com.openai.interface`. |
| `mcp.json` | Codex / ChatGPT | Starts `node ${PLUGIN_ROOT}/src/mcp/server.mjs` with `cwd: ${PLUGIN_ROOT}`. |
| `skills/<name>/SKILL.md` | both | Skills (written by another task; the spike used a throwaway `spike-ping` skill in a scratch copy). |

No `.codex-plugin/plugin.json` and no `.agents/plugins/marketplace.json` are needed:
Codex 0.174.0 found, listed and installed the plugin from the files above.

Validation (**verified**):

```text
$ claude plugin validate . --strict                               -> √ Validation passed
$ claude plugin validate .claude-plugin/marketplace.json --strict -> √ Validation passed
$ claude plugin validate . --profile directory                    -> × LICENSE_MISSING, ICON_MISSING
```

The directory profile matters only for a listing in Anthropic's plugin directory, and the
licence is the owner's decision (contract §8). The validator also suggests that README
show a one-step install line (see [Claude Code](#claude-code)).

## 1. Names the model sees

| | Claude Code | Codex |
|---|---|---|
| MCP server | `plugin:application-copilot:application-copilot` | `application-copilot` |
| Tool name | `mcp__plugin_application-copilot_application-copilot__<tool>` | `--json` events report `server: "application-copilot"` and `tool: "<tool>"` (bare name) |
| Allow rule for all tools | `mcp__plugin_application-copilot_application-copilot` | n/a (`approval_policy="never"` in headless runs) |
| Skill name | `application-copilot:<skill>` | Codex reads `skills/<skill>/SKILL.md` from the install cache with a shell command |

**Verified with all 18 §5 tool names** (stub `tools.mjs` in a scratch copy). The longest
Claude name, `mcp__plugin_application-copilot_application-copilot__update_application_status`,
is 78 characters and works. `update_application_status` also works in Codex.

In Claude Code, plugin MCP tools are **deferred**. The model first calls `ToolSearch`
(`select:<full name>`) and then the tool. Haiku did this on its own in every run.
Skills can therefore refer to tools by their bare names (`get_workspace`).

### Tool list (task W5)

`src/mcp/tools.mjs` implements 19 tools on the shared store: W5's 18, plus `verify_research`,
split out of `save_research` after the evals (`docs/evaluation.md` §5, risk 3). **Verified** with a
real host: one clean `--plugin-dir` run (§3) pointed at the W5 worktree with a temporary
`COPILOT_DATA_DIR`. Claude Code 2.1.337 with Haiku called `get_workspace` (no profile),
`create_profile` and `propose_facts`. It got back `F1` and `F2` as pending facts, with
`permission_denials: []`, in 5 turns for $0.004. The facts were in the temporary
`state.json`.

`open_workspace` really starting the app (detached, same data folder, reused on the
second call) is covered by `test/mcp-server-e2e.test.mjs`. That test passes on Windows and
on Linux (WSL Ubuntu, Node 24, `COPILOT_NO_BROWSER=1`, so `xdg-open` was not run). macOS
is not verified.

Rules shared by every tool:
- Every tool except `create_profile` and `open_workspace` takes an optional `profileId`.
  - The default is the active profile, else the only non-demo profile.
  - Without either, the tool returns an error asking the model to call `create_profile`.
- Facts appear with both `id` and `code` (`F12`). Every fact reference accepts either form.
- Errors the student can fix come back as `isError` with the next step to take:
  - store statuses 400/403/404/409/422 keep the store's message;
  - for 422 the message also lists the bad references.

  Status 500 and 503 errors come back as a generic error.
- Annotations:
  - `readOnlyHint` is true for the 7 read-only tools.
  - `openWorldHint` is true only for `verify_research`, the one tool that fetches pages.
    `save_research` is closed-world, so a host that refuses open-world tools without approval
    (Codex with `approval_policy="never"` refused `save_research` twice in the evals) can still
    save research. If it refuses `verify_research`, the claims stay `unchecked` and can still be
    cited; the model tells the student which ones are unverified.
  - `destructiveHint` is false everywhere.

| Tool | Hints | Input fields (`?` = optional) | What it does |
|---|---|---|---|
| `get_workspace` | read-only | (none) | Profile summary, counts, settings, interview progress, `dataDir`, `workspaceUrl` (only if the app answers a ≤ 800 ms probe) and ordered `nextSteps`. |
| `create_profile` | writes | `name`, `sectors` | Creates the profile and makes it active. |
| `list_facts` | read-only | `status?`, `query?`, `category?`, `limit?` | Confirmed facts by default; `query` ranks by keyword overlap. |
| `propose_facts` | writes, idempotent | `facts` (≤ 100; `category`, `label`, `content`, `source?`, `supersedes?`) | Adds pending facts and skips duplicates. Returns `created`, `skipped` and `confirmHow`. |
| `confirm_facts` | writes | `decisions` (`fact`, `action`, `content?`) | Confirms or rejects in chat. Only works when chat confirmation is on; otherwise the error carries the workspace link. |
| `get_voice` | read-only | (none) | Preferences, spelling and samples (a sample over 6,000 characters is truncated and marked `truncated`). Also `flaggedPhrases`, and `allowedFromSamples`: the phrases `check_draft` never flags because the student's own samples use them. `check_draft` uses the same list, from `phrasesInSamples` in `src/checks.mjs`. |
| `update_voice` | writes | `writingPreferences?`, `spelling?`, `addSample?`, `removeSampleId?` | Changes the voice; returns sample ids and sizes, not their text. |
| `get_interview` | read-only | `limit?` | Progress and the next unanswered questions. |
| `save_interview_answer` | writes | `questionId`, `answer?`, `skip?`, `facts?` | Saves the answer as pending facts, or records a skip. |
| `list_applications` | read-only | `filter?` | Summaries sorted by deadline, blank deadlines last. Each includes draft state and `aiPolicy`. |
| `get_application` | read-only | `applicationId` | Full application. Includes `research.current`, `draft.current`, per-answer counts and citations, the cover letter's citations (`coverLetterEvidence`, `coverLetterResearchIds`), and checks grouped by severity. |
| `save_application` | writes | `applicationId?`, `company?`, `role?`, `sector?`, `url?`, `companyUrl?`, `location?`, `deadline?`, `jobDescription?`, `questions?`, `addQuestions?`, `notes?`, `aiPolicy?` (its `url` is http(s), or `posting` for the saved job description) | Creates or updates an application. `questions` replaces the whole list; `addQuestions` appends. Existing questions keep their ids (matched by `id`, else by normalised text), and a new question gets `q<n>` after the highest id ever used, so reordering never moves an answer. |
| `save_research` | writes | `applicationId`, `summary`, `companyFacts`, `requirements`, `hiringPriorities?`, `unknowns?`, `host?` | Saves the research with no network access. `posting` excerpts are checked locally against the saved job description; new or changed web excerpts are saved as `unchecked`. A claim whose id, sources and excerpt are all unchanged keeps its earlier result. Returns the stored statuses (the claims, `verified`, `unchecked`), `keptResults` (the ids whose earlier result was kept) when there are any, and `next`, which counts only the web claims that still need checking (`unchecked` or `unreachable`) and says when the draft still cites a claim that wasn't found on its page. |
| `verify_research` | writes, idempotent, open-world | `applicationId`, `claimIds?` | Checks web excerpts on their live pages (`verifyClaims`) and records the results in the current research with `updateResearchVerification`: no revision moves and the draft stays current, but its research checks are recomputed. By default it checks every web claim that is `unchecked`, `not_found` or `unreachable`. When the application has a draft, the result also carries `draftChecks` (the draft's `research_not_found`, `research_withdrawn` and `research_unverified` checks) and `nextSteps` (what to rewrite before the draft can be marked reviewed or submitted, and which cited claims to tell the student couldn't be checked). If the check finds a cited claim not on its page while the application is `reviewed`, the store moves it back to draft: the result then has `applicationStatus: "draft"` and `nextSteps` says the application went back to draft and needs another review. A submitted application stays submitted, and `nextSteps` says to tell the student. A page that needs JavaScript to show its text comes back `skipped` with that reason, not `not_found`. If the research changed meanwhile, the error asks for another call. |
| `check_draft` | read-only | `applicationId`, `coverLetter?`, `coverLetterEvidenceIds?`, `coverLetterResearchIds?`, `answers` | Dry run through `previewHostDraft`, so it matches what `save_draft` stores. The letter's citations are checked like an answer's, and `motivation_without_fact` on the letter looks at its own citations. |
| `save_draft` | writes | `applicationId`, `baseDraftId`, `coverLetter?`, `coverLetterEvidenceIds?`, `coverLetterResearchIds?`, `answers`, `missingFacts?`, `critique?`, `host?` | Partial saves allowed; the letter's citations go with `coverLetter` and carry over with it. A stale `baseDraftId` gives "draft changed since you read it: call get_application and merge". |
| `export_application` | writes | `applicationId`, `format?` | Writes a new file to `<dataDir>/exports` (never overwrites; adds `-2`, `-3`…) and returns `{ file, format, text }`. |
| `update_application_status` | writes | `applicationId`, `event?`, `outcome?` | Records `reviewed` or `submitted` (`reviewed` first) with a server-side `eventId`, and the `outcome`. Both events are refused while the draft has a must-fix check that blocks review (such as `research_not_found`); the error names each answer and check. |
| `open_workspace` | writes, idempotent | `open?` | Probes `/api/status` and starts the app detached if needed (waiting up to 8 s), then opens the browser. The app it starts gets `COPILOT_IDLE_EXIT_MINUTES=120` (a value already in the environment wins), so it stops after two idle hours (evals risk 6). Returns `{ url, started, pid?, browserOpened, dataDir }`. |

## 2. What runs where (verified)

| | Claude Code 2.1.337 | Codex 0.174.0 |
|---|---|---|
| MCP protocol | **2026-07-28 (modern)**, client `claude-code` 2.1.337 | **2026-07-28 (modern)**, client `codex-mcp-client` 0.174.0 |
| `node` | Looked up on `PATH` (`C:\Program Files\nodejs\node.exe`) | Same |
| Path placeholder | `${CLAUDE_PLUGIN_ROOT}` expanded in `args` | `${PLUGIN_ROOT}` expanded in `args` and `cwd` |
| Server cwd | The folder Claude Code was started in | The plugin root (the install cache), from `mcp.json` `cwd` |
| Environment | The whole parent environment, plus `CLAUDE_PLUGIN_ROOT`, `CLAUDE_PLUGIN_DATA`, `CLAUDE_PROJECT_DIR` | **A whitelist only.** Seen on Windows: `APPDATA COMSPEC LOCALAPPDATA PATH PATHEXT PROGRAMDATA PROGRAMFILES SYSTEMROOT TEMP TMP USERNAME USERPROFILE WINDIR` plus `PLUGIN_ROOT`, `PLUGIN_DATA`. **`COPILOT_DATA_DIR` and `HOME` are dropped.** |
| Plugin data dir | `~/.claude/plugins/data/application-copilot-<marketplace>` (`-inline` for `--plugin-dir`) | `~/.codex/plugins/data/agent-plugins/<sha256>` |
| Writes | Not sandboxed | Not sandboxed: under `-s read-only` the server still wrote to `%APPDATA%\application-copilot` |
| Server stderr | In the debug log as `Server stderr:` (at `[ERROR]` level, even for info lines) | Not shown |

Consequences for the build:

- **Both hosts use the modern MCP era.** `src/mcp/protocol.mjs` serves both eras. Claude Code
  warned once that `tools/list` lacked `ttlMs`/`cacheScope`; the server now sends them
  (commit "send ttlMs/cacheScope ...").
- **Never rely on cwd.** It is the user's project in Claude and the plugin cache in Codex.
  Resolve files from `pluginRoot` (as `server.mjs` does). `open_workspace` must start
  `process.execPath` with the absolute `<pluginRoot>/src/server.mjs`.
- **Data folder (contract §2).** Under Codex the server never sees `COPILOT_DATA_DIR`.
  On Windows it does see `APPDATA`, so `resolveDataDir()` gives the same
  `%APPDATA%\application-copilot` as the local app. On macOS and Linux, `HOME` and
  `XDG_DATA_HOME` forwarding is **unverified**. A student who sets `XDG_DATA_HOME` could
  end up with the app and the Codex-run server in different folders. `get_workspace`
  returns `dataDir`, which makes a mismatch visible.
- An app started by `open_workspace` under Codex inherits the server's whitelisted
  environment.

## 3. Clean headless runs (for e2e tests and evals)

These are the verified commands. Copy them exactly. They run in **Git Bash** on Windows.
They keep the parent session's wiring (`ORCA_*`, `CLAUDE_CODE_*`, `CLAUDECODE`,
`CLAUDE_CODE_PLUGIN_DIRS`) and the user's own hooks, plugins and MCP servers out of the
child. They use the user's subscription through the official CLIs. **Never set
`ANTHROPIC_API_KEY`.** Keep runs few and small.

```sh
clean() { env -i PATH="$PATH" HOME="$HOME" USERPROFILE="$USERPROFILE" APPDATA="$APPDATA" LOCALAPPDATA="$LOCALAPPDATA" SYSTEMROOT="$SYSTEMROOT" WINDIR="$WINDIR" TEMP="$TEMP" TMP="$TMP" COMSPEC="$COMSPEC" PATHEXT="$PATHEXT" USERNAME="$USERNAME" PROGRAMDATA="$PROGRAMDATA" PROGRAMFILES="$PROGRAMFILES" "$@"; }
PLUGIN="/c/path/to/plugin-copy"        # a copy of the repo: committed files (+ test fixtures)
WORK="/c/path/to/empty-scratch-folder" # cwd for the run; NOT inside a repo with .claude/ or CLAUDE.md
DATA="/c/path/to/temp-data"            # synthetic data folder for this run
```

### Claude Code: `--plugin-dir` (fastest; loads the folder in place)

```sh
cd "$WORK" && clean COPILOT_DATA_DIR="$DATA" ENABLE_CLAUDEAI_MCP_SERVERS=false \
  claude -p --plugin-dir "$PLUGIN" --setting-sources project --no-session-persistence \
  --model haiku --output-format json \
  --allowedTools "Skill" "mcp__plugin_application-copilot_application-copilot" \
  -- "<prompt>"
```

- For events, use `--output-format stream-json --verbose` (add `--debug-file <file>` for
  MCP logs). The `system/init` event lists `plugins`, `mcp_servers`, `tools` and `skills`.
- **Verified result** (runs 3 and 4):
  - `apiKeySource: "none"` (subscription auth).
  - Plugins: `application-copilot@inline` plus Claude Code's own `cc-plugin-*@builtin`. No Orca plugin; `orca` and `agentmemory` appear 0 times in the debug log.
  - `mcp_servers: [{"name":"plugin:application-copilot:application-copilot","status":"connected","source":"plugin"}]`.
  - The skill was invoked, and `get_workspace` returned `protocol 2026-07-28`.
  - `permission_denials: []`, $0.002 per run.
- **Do not add `--strict-mcp-config`.** It also drops plugin MCP servers: with
  `--strict-mcp-config --mcp-config '{"mcpServers":{}}'` the skill loaded but
  `mcp_servers` was `[]` and no plugin tool existed (run 2).
- `--setting-sources project` keeps out user settings, which hold the user's hooks,
  plugins and plugin sync. `ENABLE_CLAUDEAI_MCP_SERVERS=false` keeps out claude.ai connectors.
- **Side effects to clean up:**
  - Claude Code creates an empty `~/.claude/plugins/data/application-copilot-inline/`.
  - It also creates `~/.claude/projects/<cwd-slug>/memory/`, empty.
  - `node evals/run.mjs --cleanup` (and every eval run when it ends) removes only the
    `~/.claude/projects` folder whose name is exactly its own work folder's slug, and
    `application-copilot-inline`. It removes each only if it held nothing but empty folders,
    and only if it did not exist before the run. Other sessions' project folders are never
    touched.

### Claude Code: marketplace install (closest to a student's install)

Point the plugin cache at a temp folder, and declare the marketplace in a `--settings`
file. This leaves `~/.claude` untouched:

```sh
CACHE="/c/path/to/temp-plugin-cache"
cat > "$WORK/../e2e-settings.json" <<'EOF'
{ "extraKnownMarketplaces": { "application-copilot": { "source": { "source": "git", "url": "file:///C:/path/to/repo-or-copy/.git" } } },
  "enabledPlugins": { "application-copilot@application-copilot": true } }
EOF
cd "$WORK" && clean CLAUDE_CODE_PLUGIN_CACHE_DIR="$CACHE" COPILOT_DATA_DIR="$DATA" ENABLE_CLAUDEAI_MCP_SERVERS=false \
  claude -p --setting-sources project --settings "$WORK/../e2e-settings.json" --no-session-persistence \
  --model haiku --output-format json \
  --allowedTools "Skill" "mcp__plugin_application-copilot_application-copilot" -- "<prompt>"
```

A marketplace declared only in the cwd's `.claude/settings.json` was not picked up
(run 5); use `--settings`. **Verified** (runs 6 and 7):
- The first session cloned the repo and cached the plugin at
  `$CACHE/cache/application-copilot/application-copilot/0.2.0`. In that same session the
  log said `Plugin not available for MCP ... plugin-cache-miss`. **Start one throw-away
  session first** (or pre-install, below); from the second session on, the plugin, its
  MCP server and its skill load.
- `pluginRoot` is then the cache path and `CLAUDE_PLUGIN_DATA` is
  `$CACHE/data/application-copilot-application-copilot`.
- `claude plugin marketplace add` accepts `owner/repo`, `https://...` or a local path. It
  **rejects `file://` URLs** ("Invalid marketplace source format"); the `--settings` route
  above accepts them.
- Pre-installing from a local folder also works (**verified**):
  - `clean CLAUDE_CODE_PLUGIN_CACHE_DIR="$CACHE" claude plugin marketplace add "$PLUGIN" --scope local`
  - then `... claude plugin install application-copilot@application-copilot --scope local`, run from `$WORK`.
  - This writes `$WORK/.claude/settings.local.json`.

### Codex: install, isolated run, uninstall

`codex exec` does not install plugins on its own: with only `-c` config and no install,
the tool was "unavailable" (run 7). Install with the CLI first. This edits
`~/.codex/config.toml` and `~/.codex/plugins/`, so undo it afterwards. Remove only our
entries through the CLI. **Do not restore `config.toml` by copying a backup over it:**
other Codex sessions edit it concurrently. During the spike one added a project trust
entry a minute after our restore.

```sh
PLUGIN_WIN='C:\path\to\plugin-copy'        # same folder as $PLUGIN, Windows form (TOML literal)
APPDATA_TMP='C:\path\to\temp-appdata'      # the server's data folder becomes <this>\application-copilot

# 1. install
clean codex plugin marketplace add "$PLUGIN" --json
clean codex plugin add application-copilot@application-copilot --json

# 2. run, isolated
cd "$WORK" && clean APPDATA="$APPDATA_TMP" codex exec --json --ephemeral --ignore-user-config --ignore-rules \
  --skip-git-repo-check -s read-only --disable hooks --disable memories --disable apps \
  -c 'windows.sandbox="elevated"' -c 'approval_policy="never"' -c 'model_reasoning_effort="low"' \
  -c "marketplaces={\"application-copilot\"={source_type=\"local\",source='$PLUGIN_WIN'}}" \
  -c 'plugins={"application-copilot@application-copilot"={enabled=true}}' \
  -C "$WORK" "<prompt>" < /dev/null

# 3. uninstall, then check nothing is left
clean codex plugin remove application-copilot@application-copilot --json
clean codex plugin marketplace remove application-copilot --json
grep -c application-copilot ~/.codex/config.toml   # expect 0
# remove ~/.codex/plugins/cache/application-copilot/ if it is empty, and only the one
# ~/.codex/plugins/data/agent-plugins/<id>/ folder this install created (note the folders
# that existed before the install; if more than one new folder appears, another Codex
# session was busy: remove none). evals/codex-run.sh does exactly this
# (evals/lib/codex-cleanup.sh).
```

**Verified** (runs 6 and 8):
- The skill's `SKILL.md` was read and its check text returned.
- `get_workspace` and a write-annotated tool both completed. The write tool wrote to
  `<APPDATA_TMP>\application-copilot\probe.json`.
- In the JSON output each call is an `item.completed` event with
  `item.type: "mcp_tool_call"`, `server`, `tool`, `status` and `result.structured_content`.

Why each flag:
- `--ignore-user-config` drops `~/.codex/config.toml`: the user's MCP servers, plugins,
  `notify` program, model and project trust. Auth still comes from `CODEX_HOME`. One run
  *with* the user config (hooks disabled) still ran the user's `notify` program
  (oh-my-codex) once and connected their remote MCP servers.
- `--disable hooks` keeps out `~/.codex/hooks.json`, which includes Orca's Codex hook.
  `--disable memories` and `--disable apps` keep out the user's memories and connectors.
- `windows.sandbox="elevated"` is this machine's setting, re-supplied because the user
  config is ignored. Without a Windows sandbox, `approval_policy="never"` refuses every
  shell command ("blocked by policy"), including the one Codex uses to read `SKILL.md`.
  On macOS and Linux, leave it out (unverified).
- Use inline tables in `-c`. A dotted key with a quoted part
  (`plugins."application-copilot@application-copilot".enabled=true`) left the plugin
  unloaded (run 1). Separate `-c` values **merge** into the config; `mcp_servers={}`
  does not clear it.
- `-c 'plugins={...mcp_servers={...env_vars=[...]}}'` does not forward variables to a
  plugin's server (`codex mcp get` showed `env_vars: []`). Isolate the data folder with
  `APPDATA` instead.
- `< /dev/null` stops `codex exec` waiting on stdin.

Residual, not isolated:
- `~/.codex/AGENTS.md` may still be read; input was about 60–190k tokens per run, mostly cached.
- Claude Code's own builtin plugins always load.

## 4. What gets copied on install

| Install route | What is copied | Measured |
|---|---|---|
| Claude `--plugin-dir` | Nothing; loaded in place | n/a |
| Claude git marketplace | A clone; then `source: "./"` is copied to `cache/<marketplace>/<plugin>/<version>/` (no `.git`) | **245 files, 3.65 MB**: every committed file, including `backend/` (167 files, about 2.4 MB), `eval/`, `test/`, `docs/` |
| Claude git marketplace with `sparsePaths: [".claude-plugin","src","public","skills"]` | Those folders plus every root file (cone mode) | **28 files, 344 KB**; the server ran from the copy |
| Claude directory marketplace | The folder as it is, **including gitignored files** | `node_modules/`, `.data/` and `.env` were all copied |
| Codex local marketplace | Copied to `~/.codex/plugins/cache/<marketplace>/<plugin>/<version>/` | 245 files, 3.65 MB; **gitignored files copied too** (`.env` included). The docs say `<version>` is `local` for local plugins; 0.174.0 used `0.2.0` from the manifest |

- **Neither host has an ignore file.** `.gitignore`, `.dockerignore` and similar are not
  consulted for a folder source. Only git-based sources leave out uncommitted and
  ignored files, because the clone has none.
- So: students install from the **GitHub repository** (only committed files). A local
  folder install by a developer would copy a real `.env` into the plugin cache. For a zip
  upload, build the zip from git: `git archive --format=zip -o application-copilot.zip HEAD`.
- **Slimming** without breaking "repo root = plugin root": use a sparse checkout.
  - Claude: `claude plugin marketplace add <owner>/<repo> --sparse .claude-plugin src public skills`, or `sparsePaths` in settings (**verified** via settings).
  - Codex: `codex plugin marketplace add <owner>/<repo> --sparse ...` (**docs**; not tried with a git source).
  - Root files are always included, so `plugin.json`, `mcp.json`, `.mcp.json` and `package.json` stay.
- Both hosts key the cache by `version`. Keep `version` the same in `package.json`,
  `.claude-plugin/plugin.json` and `plugin.json`, and bump all three for every release.

## 5. Student install steps

Prerequisite for every route: **Node.js 24 or newer** installed, with `node` on `PATH`.
Both hosts start the server with plain `node`. With an older Node the server prints
"Application Copilot needs Node.js 24 or newer..." to stderr and exits.

### Claude Desktop and Cowork (docs)

- Open **Plugins** (or **Customize**) in the Claude desktop app. Then either:
  - choose **Add > Add marketplace** and enter `<owner>/<repo>`, then add **Application Copilot**; or
  - choose **Add > Upload plugin** and upload the zip made with `git archive` (the archive must hold exactly one `.claude-plugin/plugin.json`).
- Use it in a **Cowork task that runs on your computer**. That is where the local MCP
  server (the workspace tools) runs.
- **Plain chat ignores local MCP servers**, on the web, in the desktop app and on mobile.
  There the skills still load and work without tools, from what the student pastes
  (contract §6).
- Limits: 5,000 files and 200 MB per plugin. We are at 245 files and 3.65 MB.
- A top-level `bin/` folder would block these installs; we have none.

### Claude Code

- In a session: `/plugin marketplace add <owner>/<repo>`, then
  `/plugin install application-copilot@application-copilot`.
- One step, on Claude Code 2.1.275 or later (from the validator's advice):
  `/plugin install application-copilot --marketplace <owner>/<repo>`.
- From a shell: `claude plugin marketplace add <owner>/<repo>` and
  `claude plugin install application-copilot@application-copilot`.
- **Verified** with a local folder and a local git repository. **Not verified** against GitHub.

### ChatGPT desktop app (docs; GUI only, not verified here)

- A plugin with a local (stdio) MCP server is **desktop only**. It installs only in the
  ChatGPT desktop app and works only in threads that run locally.
- The public OpenAI plugin directory accepts local MCP plugins only from approved
  partners, so students install from our marketplace.
  1. Add the marketplace: `codex plugin marketplace add <owner>/<repo>`. The desktop app
     reads the same `~/.codex`.
  2. Restart the ChatGPT desktop app.
  3. Open the **Plugins Directory**, choose the **application-copilot** marketplace and
     install **Application Copilot**.
- **Not verified here:** whether the desktop app can add a GitHub marketplace without the
  CLI. These steps need the GUI.

### Codex CLI

- `codex plugin marketplace add <owner>/<repo>`, then
  `codex plugin add application-copilot@application-copilot`.
- **Verified** with a local folder (the commands in §3). To remove:
  `codex plugin remove application-copilot@application-copilot` and
  `codex plugin marketplace remove application-copilot`.

## 6. Spike log (trimmed)

`$S` is a scratch folder. `copyA` holds the committed files plus `skills/spike-ping/SKILL.md`
(reply text `SPIKE-PING-OK-7341`). `copyB` and `codexA` also hold a stub `src/mcp/tools.mjs`
with all 18 §5 names. User names are shown as `<user>`.

| Run | Command shape | Result |
|---|---|---|
| Claude 1 | Parent env minus `CLAUDECODE`/`CLAUDE_CODE_ENTRYPOINT`; `--plugin-dir copyA` | Worked, but inherited Orca's hook plugin and the user's hooks. Replaced by the clean runs |
| Claude 2 | `clean` + `--setting-sources project --strict-mcp-config --mcp-config '{"mcpServers":{}}'` | Skill OK; `mcp_servers: []`, no plugin tools |
| Claude 3 | `clean` + `--setting-sources project`, copyB | 18 tools listed; `get_workspace` and `update_application_status` called; $0.002 |
| Claude 4 | Run 3 with `--output-format json` and the server-wide allow rule | `{"ping":"SPIKE-PING-OK-7341","stub":true,"protocol":{"era":"modern","version":"2026-07-28",...}}`; no denials; no `ttlMs` warning |
| Claude 5 | Marketplace declared in the scratch project's `.claude/settings.json` | Not picked up (`installPluginsForHeadless: no marketplaces declared`) |
| Claude 6–7 | Git marketplace via `--settings`, `CLAUDE_CODE_PLUGIN_CACHE_DIR` temp | 6: cloned and cached (MCP `plugin-cache-miss` in that session); 7: plugin, MCP server and skill loaded; `get_workspace` OK |
| Claude 8 | Same with `sparsePaths` | 28 files cached; server runs |
| Codex 1 | `--ignore-user-config` + dotted `-c plugins."…".enabled=true` | Tool unavailable |
| Codex 2 | User config, `--disable hooks/memories/apps` | `get_workspace` OK (`codex-mcp-client` 0.174.0, 2026-07-28); the user's `notify` ran once |
| Codex 3 | `--ignore-user-config` + inline-table `-c` | Both tools OK; env whitelist recorded |
| Codex 4–5 | + `APPDATA` temp; + `approval_policy="never"` | APPDATA reached the server; skill read refused ("blocked by policy") |
| Codex 6 | + `windows.sandbox="elevated"` | Skill read OK (`SPIKE-PING-OK-7341`) and `get_workspace` OK |
| Codex 7 | Run 6 without a prior install | Tool unavailable: exec does not install |
| Codex 8 | Install, then run 6 | Write tool wrote `<APPDATA_TMP>\application-copilot\probe.json` under `-s read-only` |

Codex config changes during the spike:
- `codex plugin marketplace add` added `[marketplaces.application-copilot]` (`source_type = "local"`, `source = '\\?\C:\...\codexA'`).
- `codex plugin add` added `[plugins."application-copilot@application-copilot"] enabled = true`.
- Both entries were removed with `codex plugin remove` and `codex plugin marketplace remove`.
- Afterwards `config.toml` matched the pre-run copy byte for byte, and `hooks.json` was unchanged.
- The empty `~/.codex/plugins/cache/application-copilot/` and the `~/.codex/plugins/data/` folder (created by the install) were deleted.
