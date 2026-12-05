# Application Copilot

Application Copilot helps you apply for jobs, internships, placements and graduate
schemes quickly, **without making anything up**. You use it inside Claude or
ChatGPT:

- it answers application questions in your own voice, using only facts about you
  that you have confirmed;
- it writes cover letters tailored to each employer, from research it sources and
  checks.

A small workspace app on your computer keeps your facts, applications and drafts.
There you confirm facts, track deadlines and review every answer before you send
it yourself.

Try saying:

> Set up my profile from my CV

> Help me apply to <job link>

> Write a cover letter for <company>, <role>

**Status: version 0.2.0, a preview for a few friends.**
- **No licence yet.** The code is visible on GitHub, but it has no licence, so
  default copyright applies and nobody else may reuse it.
- **Release is the owner's decision.** Whether and how to release it publicly
  (a licence, plugin directory listings) is up to the owner.

New here? Follow the [5-minute quickstart](docs/quickstart.md). It explains
[what is stored and sent](PRIVACY.md) too.

## What you need

- **Node.js 24 or newer**, from [nodejs.org](https://nodejs.org) (the LTS
  version). Check with `node --version`. Claude and ChatGPT start the plugin's
  data tools with `node`, and the workspace app runs on it.
- **For Claude:** a paid plan (Pro, Max, Ultra, Team or Enterprise). Claude Free
  cannot use plugins or skills.
- **For ChatGPT:** the ChatGPT desktop app, or Codex. The plugin's data tools run
  only in the desktop app ("Desktop only" plugins) and in Codex.

## Install

> **Not on GitHub's `main` branch yet.** The GitHub routes below read the
> repository's default branch (`main`), which does not have the plugin yet. They
> will work once the owner merges and pushes this work. Until then, use the zip
> (Claude) or ask the owner.

**Install from GitHub or the zip, not from a local folder.** Claude and Codex copy
a local folder into their plugin cache as it is, including gitignored files such as
`.env` (which may hold an API key) and `.data/` (old personal data). GitHub and the
zip contain only published files. See
[docs/plugin-packaging.md §4](docs/plugin-packaging.md#4-what-gets-copied-on-install).

### Claude Desktop and Cowork (from Claude's documentation; not yet tried here)

1. In the Claude desktop app, open **Plugins** (or **Customize**).
2. Choose one of:
   - **Add → Add marketplace**: enter `OwenC05/applications`, then add
     **Application Copilot**.
   - **Add → Upload plugin**: choose `application-copilot-0.2.0.zip`. The owner
     can send it to you, or you can build it with `npm run package` (see
     [For developers](#for-developers)). The zip has the plugin at its root, with
     exactly one `.claude-plugin/plugin.json`.
3. Use it in a **Cowork task that runs on your computer**. That is where the data
   tools run.

Neither route has been tried in the desktop app or in Cowork yet. The same zip
loads in Claude Code, and its data tools answer there (see
[Building the zip](#building-the-zip)).

### Claude Code

In a Claude Code session:

```text
/plugin marketplace add OwenC05/applications
/plugin install application-copilot@application-copilot
```

Or from a shell:

```sh
claude plugin marketplace add OwenC05/applications
claude plugin install application-copilot@application-copilot
```

Claude Code 2.1.275 or later can do it in one step:
`/plugin install application-copilot --marketplace OwenC05/applications`.

After installing, start a new session. In testing, the data tools appeared from
the next session on.

To try the zip for one session only:
`claude --plugin-dir application-copilot-0.2.0.zip`.

- **Verified:** loading the folder or the zip with `--plugin-dir`, and installing from a local folder or a local git repository.
- **Not verified:** installing from GitHub.

### ChatGPT desktop and Codex

Both use a personal marketplace, added with the Codex command-line tool:

```sh
codex plugin marketplace add OwenC05/applications
codex plugin add application-copilot@application-copilot
```

- **Codex:** that's all. **Verified** with a local folder and a test build of the tools; not yet against GitHub.
- **ChatGPT desktop** (from OpenAI's documentation; not verified here: it needs the
  GUI):
  1. Run the `marketplace add` command above. The desktop app reads the same
     `~/.codex` settings.
  2. Restart the ChatGPT desktop app.
  3. Open the **Plugins Directory**, choose the **application-copilot**
     marketplace and install **Application Copilot**.

  It works only in threads that run locally. Whether the desktop app can add the
  marketplace without the command-line tool is not verified.

### The local workspace app

The easiest way is to ask the assistant: **"Open my Application Copilot
workspace"**. Its `open_workspace` tool starts the app from the installed plugin
if it isn't running, and opens your browser at `http://127.0.0.1:4317/`.

To run it yourself from a copy of this repository:

```sh
git clone https://github.com/OwenC05/applications.git
cd applications
npm start
```

The note at the top of this section applies: `main` does not have this version
yet.

- Open the address it prints (`http://localhost:4317`). Stop it with Ctrl+C.
- It also prints the data folder it uses.
- `npm start` needs no `npm install`: there are no dependencies.

**When it stops.** An app that Claude or ChatGPT started stops on its own after
**2 hours without use**. An open workspace page counts as use. Your data is saved;
the next "Open my workspace" starts it again. An app you started with `npm start`
runs until you stop it.

## First run

The [quickstart](docs/quickstart.md) walks through this with screenshots.

1. **Set up your profile from your CV.** Say "Set up my profile from my CV" and
   paste your CV as text. The assistant creates your profile and proposes facts in
   your own words. They stay pending until you confirm them.
2. **Confirm your facts in the workspace.** Open **Brain**, then **Confirm**, **Edit,
   then confirm** or **Reject** each one. Only confirmed facts are used in drafts,
   cited by code (`F1`, `F2`…). If you prefer to confirm in chat, turn on **Settings
   → Chat confirmation**: the assistant must then show you each fact's exact text
   and get your "yes" first.
3. **Add a writing sample.** On **Voice**, paste 1–3 things you wrote yourself, and
   set UK or US spelling. Drafts mirror your style.

## Applying

| Say | What you get back |
|---|---|
| "Help me apply to <job link>" (paste the questions and their limits if they are behind a login) | The application saved with its deadline and questions; employer research with its quotes checked (see below); paste-ready answers inside each word or character limit, each with its word count and the fact codes behind it; up to 5 questions that would make it stronger. The draft is saved to your workspace. |
| "Answer this question for my <company> application:", then the question | One answer, added to that application. |
| "Write a cover letter for <company>, <role>" | A tailored letter (usually 250–400 words), saved with the application. Like an answer, it cites the confirmed facts and research it relies on. |
| "Research <company> for my <role> application" | Sourced company facts, the posting's actual requirements kept apart from inferred priorities, dated news and open unknowns. Each claim carries a short quote from its source. |
| "Interview me to find more examples for my applications" | Questions one at a time. Your answers become facts to confirm. |

### How research is checked

Research is saved first and checked second:

1. **Saving uses no network.** The assistant saves research with
   `save_research`. Quotes from the job posting are checked straight away
   against the posting saved with the application. Quotes from web pages are
   saved as **Not checked yet**.
2. **Checking fetches the pages.** The assistant then calls `verify_research`.
   Your computer opens each cited public page once and checks that the quote is
   really there. It is the only tool that goes online.
   - Claude Code and Cowork may ask your permission the first time.
   - ChatGPT desktop and Codex may ask you to approve it, because it fetches
     public web pages.
3. **If you decline,** nothing is fetched. The research stays saved, its web
   quotes stay **Not checked yet**, and the assistant should tell you which
   claims are unchecked.

What the results mean for your draft:

- **A quote that wasn't found blocks review.** If an answer or the cover letter
  cites research whose quote wasn't found on its source page, fix that part
  before you can mark the draft reviewed. The same goes for an answer that cites
  a fact you removed, or research that is no longer saved. **Mark submitted** is
  refused for the same must-fix problems as **Mark reviewed**.
- **A check after review can reopen the draft.** If you have marked an
  application reviewed and a later check finds that a quote it cites isn't on
  its page, the application goes back to draft so you can look at it again. An
  application you have already marked submitted stays submitted, and the
  assistant tells you.
- **Research that couldn't be checked is labelled,** so you know. Examples are a
  page that wouldn't load, a PDF, or a check you declined. A draft can still use
  it, but check those sources yourself before you send anything.
- **Pages that need JavaScript can't be checked automatically.** The check reads
  the page without running its scripts, so a page that shows its text only in a
  full browser is labelled **Not checked** in the research list, and **Skipped:
  the page needs JavaScript to show its text** next to an answer that cites it.
  Ask the assistant to cite another page, or the job posting, instead.
- **The workspace shows each cited claim's status** next to the answer or cover
  letter that cites it, in words: **Verified**, **Not found on the page**, **Not
  checked yet**, **Couldn't be fetched**, or **Skipped** with the reason.
- **You can remove a citation yourself.** In the workspace, open the claim's chip
  under the answer or the cover letter and choose **Remove citation**. Rewrite
  that part first if it still uses the claim: the button saves the text as it is
  on screen, without that claim. Verified and inferred claims have no button.
- **The export lists the research cited.** The Markdown and text downloads have
  a "Research cited" section: each claim the draft uses, where it is used, and
  its status.

In pass 4 of the evaluation, `verify_research` ran in every Claude Code run. Two
later runs didn't call it; in one, every claim cited the job posting, so there
was nothing to check online. Those runs were scripted and allowed the plugin's tools in
advance, so nobody saw a permission prompt. Codex has not called it yet. The
prompts described above come from the hosts' rules for tools that reach the
web. See [docs/evaluation.md](docs/evaluation.md) for the latest pass.

### The rules it follows

The assistant follows the same rules every time:

- **It never invents experience.** A missing fact becomes a question for you, or a
  visible `[CONFIRM: …]` placeholder that the checks flag as must-fix.
- **Answers and cover letters cite their facts.** Only confirmed facts and the
  application's own research can be cited. A draft that cites anything else is
  not saved.
- **It respects the employer's AI policy.** If the employer says applications must
  not be written with AI, it stops and tells you. The workspace shows where and
  when the policy was checked, for example "Source: Saved job posting · checked
  5 Dec 2026".
- **The checks flag two common slips** as "Improve" items:
  - **Invented motivation:** a "why this job" answer or a cover letter that cites
    no fact giving your own reason for wanting it.
  - **Relative dates** such as "last summer" or "two years ago", which go stale
    and a recruiter can't place.
- **It leaves assessments to you.** It won't do online tests, video interviews or
  coding assessments for you.
- **Nothing is submitted for you.** You review the draft in the workspace, mark it
  reviewed, paste it into the employer's form yourself, then mark it submitted.

## Where it works

| Where | Skills (the method) | Data tools (your saved facts and drafts) | Tested here |
|---|---|---|---|
| **Claude Code** | Yes | Yes | Yes (local folder, local git repository, zip) |
| **Claude Cowork**, in a task on your computer | Yes | Yes | No: from Claude's documentation |
| **Plain Claude chat** on the web, in the desktop app or on mobile | Yes, from what you paste | No: nothing is saved | No: from Claude's documentation |
| **ChatGPT desktop** ("Desktop only" plugin, local threads) | Yes | Yes | No: from OpenAI's documentation |
| **Codex** | Yes | Yes | Partly: evaluation cases with the real tools (local folder). The application, research and draft were saved. `verify_research` has not been called in Codex yet (see [How research is checked](#how-research-is-checked)) |

Claude Free cannot use plugins or skills. Without the data tools, the skills say
so and remind you that nothing is saved.

## Where your data lives

Everything is in one data folder on your computer. The workspace app and the
plugin's data tools share it.

| Your computer | Data folder |
|---|---|
| Windows | `%APPDATA%\application-copilot` |
| macOS | `~/Library/Application Support/application-copilot` |
| Linux and others | `$XDG_DATA_HOME/application-copilot`, or `~/.local/share/application-copilot` |

- **The folder holds** `state.json`, with everything, as plain text. It also holds
  `exports/`, for files the assistant exports for you.
- **To see which folder is in use,** look under **Settings → Data folder** in the
  app. The app also prints it at start, and the assistant can tell you (the
  `dataDir` from `get_workspace`).
- **`COPILOT_DATA_DIR`** chooses a different folder. Set it in the environment that
  starts Claude as well as the app, or they will use different folders. Codex
  never passes it to the plugin, so don't use it with Codex.
- **Older versions** of the app kept data in the repository's `.data/` folder.
  When that copy of the app opens the default data folder and nothing has been
  saved there yet, it **copies** that data across, even if Claude or ChatGPT
  created the folder first. It never moves or deletes the original, and never
  replaces data you have saved in the new folder. When it leaves older data
  uncopied for that reason, it prints a notice at start (see
  [Troubleshooting](#troubleshooting)).

## Privacy

Full details: [PRIVACY.md](PRIVACY.md).

- **Stored:** plain-text JSON in your data folder, not encrypted. On macOS and
  Linux only your user account can open it (`0600`). On Windows it sits in your
  user profile's `AppData`.
- **Through Claude or ChatGPT:** what the assistant reads through the tools
  becomes part of that conversation, under your own account's data terms. That
  includes your facts, your writing samples and your applications. **Turn off
  model training** in your Claude or ChatGPT settings.
- **Research checks:** only when the assistant calls `verify_research`, which your
  app may ask you to approve. Your computer then fetches each public page cited
  in the research, once, to confirm the quotes. No cookies or credentials are
  sent, and the `User-Agent` is
  `Application-Copilot/0.2 (+local research verification)`. Saving research
  fetches nothing.
- **In-app AI:** optional, with your own OpenAI API key, and only after you allow
  it for the profile in Settings.
- **No telemetry,** no accounts and no servers of ours.
- **Trust model:** any program running as you can read or change the data folder.
  "Chat confirmation" only limits what the assistant can confirm through its
  tools. The skills tell the assistant to use only those tools, never the
  workspace's local API or the data files.
- **Deleting a fact:**
  - a fact you had confirmed (even one later replaced) also clears the saved
    drafts and review history in that profile, because an edited draft might
    contain it;
  - a pending or rejected fact that was never confirmed leaves your drafts alone.
- **Exported files are never deleted for you,** whatever you delete in the app.
  They are in the `exports` folder inside your data folder (**Settings → Data
  folder** shows where), plus anything you downloaded.

## Troubleshooting

**"node" is not recognised, or "Application Copilot needs Node.js 24 or newer"**

- Install the current LTS from [nodejs.org](https://nodejs.org) and check it with
  `node --version`.
- Then fully restart Claude, ChatGPT or your terminal, so they see the new `PATH`.

Both hosts start the data tools with plain `node`. With an older Node the tools
print that message and stop, so they never appear.

**The port is in use** (`Startup failed: listen EADDRINUSE …`, or `Port 4317 is
used by another program`)

- If Application Copilot is already running, just open `http://127.0.0.1:4317/`.
- Otherwise, choose another port with `COPILOT_PORT`. In PowerShell, run
  `$env:COPILOT_PORT=4318; npm start`. In macOS, Linux or Git Bash, run
  `COPILOT_PORT=4318 npm start`.
- Set the same variable where Claude starts too: for Claude Code, start `claude`
  from a terminal where it is set. Otherwise the data tools look for the app on
  4317.
- Codex does not pass `COPILOT_PORT` through. With Codex, free port 4317 instead.
- If `COPILOT_PORT` is not set, the app falls back to `PORT`. A `PORT` set for
  another project moves the app too.

**The Application Copilot tools don't appear**

- Use a place where the data tools run: Cowork, Claude Code, ChatGPT desktop or
  Codex. Plain chat has none.
- Start a new session after installing.
- **Claude Code can load plugin tools on demand** ("deferred tools"). Then they
  are not loaded at the start, and Claude finds them with its tool search when it
  needs them. To get it going, ask directly: "Use the Application Copilot
  get_workspace tool". The tool's full name is
  `mcp__plugin_application-copilot_application-copilot__get_workspace`.
  - `/mcp` shows whether the server `plugin:application-copilot:application-copilot`
    is connected.
  - To allow every Application Copilot tool at once, add the permission rule
    `mcp__plugin_application-copilot_application-copilot`.
- **Check Node** (above). An old or missing Node stops the tools silently.

**Codex doesn't pass my environment variables**

- Codex starts the data tools with a short list of environment variables (on
  Windows: `APPDATA`, `PATH`, `USERPROFILE` and a few more). It drops
  `COPILOT_DATA_DIR`, `COPILOT_PORT` and `HOME`.
- Under Codex the tools therefore always use the default data folder and port
  4317. On Windows that is the same `%APPDATA%` folder the app uses.
- On macOS and Linux this is not verified. Compare the `dataDir` the assistant
  reports with **Settings → Data folder**.
- Codex's per-plugin `env_vars` setting did not forward variables in Codex 0.174.0.

**The app and the assistant show different data**

They are using different data folders. Compare **Settings → Data folder** with the
`dataDir` the assistant reports. Usually `COPILOT_DATA_DIR` is set in only one
place, for example in a `.env` file, which only `npm start` reads. Remove it, or
set it in both places.

**My data from an older version is missing**

Older versions kept data in `.data/` inside the repository. Run `npm start` from
that copy of the repository: it copies `.data/state.json` into the default data
folder if nothing has been saved there yet.

- This works even if Claude or ChatGPT created the new folder first. The empty
  file is kept beside it as `state.before-import-<time>.json`.
- Nothing is copied if `COPILOT_DATA_DIR` is set, or if you have already created
  a profile or saved anything in the new folder. Your new data is never replaced.
  If the old data then holds a profile the new folder doesn't have, `npm start`
  says so: "Found older data in … It was not copied because this data folder
  already has data. Both were left as they are."
- The original is never moved or deleted, so it is still in `.data/state.json`.

To start from the old data instead of the new:

1. Stop the app and close every Claude or ChatGPT session that uses the plugin.
2. Rename the new folder's `state.json` (for example to `state.keep.json`), so
   nothing is lost.
3. Run `npm start` again.

**The workspace link doesn't open, or the page shows "Offline"**

If Claude or ChatGPT started the app, it stops after 2 hours without use. Your
data is saved. Say "Open my Application Copilot workspace" again, or run
`npm start`.

**"The workspace app did not answer … within 8 seconds"**

On a slow or busy computer the app can take longer to start than the assistant
waits. Ask again after a few seconds; it may have started meanwhile. If it keeps
happening, set `COPILOT_START_TIMEOUT_SECONDS` to a longer wait. It takes whole
seconds from 1 to 120, and the default is 8. Set it where Claude or Codex runs,
not in `.env`. For Claude Code, start `claude` from a terminal where it is set.
Codex drops the other `COPILOT_` variables (see below), so it probably drops
this one too; that is not tested.

**Research claims say "Not checked yet"**

The research was saved, but `verify_research` has not run, or you declined it.
Ask "Check the research quotes for my <company> application" and allow the
check, or open each source yourself.

**"Mark reviewed" or "Mark submitted" is refused, or the application went back to draft**

A must-fix item is still open: usually a cited quote that wasn't found on its
page, or a fact you removed. The message names each answer to fix. Rewrite that
part and remove the citation (open the claim's chip, then **Remove citation**),
or ask the assistant to cite a verified claim instead. Then mark it reviewed
again. A draft goes back from reviewed to draft when a later check finds such a
problem.

**Updating the plugin**

Your data folder is not touched by an update. Each release bumps `version` in
`package.json`, `.claude-plugin/plugin.json` and `plugin.json`; both hosts cache
plugins by version.

- **Claude Code:**

  ```sh
  claude plugin marketplace update application-copilot
  claude plugin update application-copilot@application-copilot
  ```

  Then restart Claude Code.
- **Codex and ChatGPT desktop:**

  ```sh
  codex plugin marketplace upgrade application-copilot
  codex plugin add application-copilot@application-copilot
  ```

  Then restart the ChatGPT desktop app.
- **Claude Desktop with a zip:** upload the new zip (not tried).

These commands exist in Claude Code 2.1.337 and Codex 0.174.0, but the full update
flow has not been tested yet.

## For developers

### Tests and checks

```sh
npm test               # node:test suite, synthetic data only
npm run check          # syntax check of every module
npm run test:package   # only the package test
npm run mcp            # run the MCP server by hand on stdio
```

- Node 24 or newer and the standard library only: no npm dependencies.
- On Windows, two tests are skipped by design: Unix file modes, and SIGTERM exit.
- Tests use synthetic profiles, injected provider responses and temporary local
  HTTP servers. `--test-isolation=none` runs every test file in one process.
- Some workspace tests import `backend/ui`.

### Evaluation

[docs/evaluation.md](docs/evaluation.md) records end-to-end runs of the plugin in
real hosts (Claude Code and Codex), with synthetic students and real public job
postings saved as text. Every number in it comes from one run per case, so treat
the results as indicative. See it for the latest pass; the headline results of
pass 3, after two rounds of skill tuning, were:

- **Checks:** 8 of 9 cases passed every deterministic check. The ninth, a cover
  letter, kept one honest `[CONFIRM: …]` placeholder where the student's facts
  give no reason for choosing that area.
- **Blind comparison with plain Claude:** in both cases compared, an independent
  judge (a tool-less Claude session) preferred the plugin's answer. This
  comparison used the same model, with the student's facts pasted in. The
  judge's scores were tied (4 v 4 and 3 v 3); the plugin's edge was
  employer-specific detail and correct dates. The plugin was slower: 2–4
  minutes and about 15 tool calls a run, against 20–30 seconds.
- **Known weaknesses:**
  - invented motivation sentences;
  - finding the employer's AI policy varies from run to run;
  - a "why us" reason taken from trade press rather than the employer;
  - facts saved with relative wording such as "last summer";
  - at the time, Codex refused `save_research`, and the workspace app kept
    running after the session.

**Pass 4** ran a smaller set: cases 1, 2 and 3, a follow-up 3b, and Codex. It
used the new research flow, the motivation and relative-date checks, cover-letter
citations and a third round of skill tuning. Its results:

- **Research checks:** in every Claude run, `verify_research` ran and left no
  claim unchecked.
- **Codex:** it now saves research, but it never called `verify_research`, so
  whether Codex refuses that tool is untested.
- **Motivation:** no Claude answer invented a reason. The Codex answer built one
  reason around a real fact.
- **"Why us" without your reason:** the answer scored lower (4 → 3 in case 2),
  but the blind judge still preferred the plugin.
- **PDFs:** `verify_research` skips PDF pages, so figures from PDFs stay
  unchecked.

The final round's research checks, such as a quote not found blocking review,
came after pass 4. See [docs/evaluation.md](docs/evaluation.md) for anything
run since.

### Building the zip

```sh
npm run package        # -> dist/application-copilot-<version>.zip
```

`scripts/package.mjs` builds the zip as follows:

- **Source:** it runs `git archive` on the **committed** files at `HEAD` (or
  `--ref <commit>`). Uncommitted changes are left out, with a warning.
- **Contents:** an explicit allowlist:
  - `.claude-plugin/`, `.mcp.json`, `plugin.json`, `mcp.json`;
  - `skills/`, `src/`, `public/`;
  - `package.json`, `README.md`, `PRIVACY.md`;
  - `docs/quickstart.md` and the screenshots it embeds.

  Nothing else goes in: no `.env`, `.data/`, `backend/`, `test/`, `eval/`,
  `evals/` or `scripts/`.
- **Layout:** the plugin sits at the zip root, with exactly one
  `.claude-plugin/plugin.json`, as [docs/plugin-packaging.md](docs/plugin-packaging.md)
  §4–5 describes.
- **Checks:** after building, the script reads the zip back with a small
  standard-library reader. It deletes the zip if:
  - the zip does not list exactly the allowlisted files;
  - it contains a forbidden path;
  - the three manifests disagree on version.

`test/package.test.mjs` asserts the same things. It is skipped outside a git
checkout.

**How the zip was tested.** A clean `claude --plugin-dir <zip>` run loaded the zip.
The data tools' server connected with all 19 tools and the 4 skills, and Haiku
called `get_workspace` once. It used Claude Code 2.1.337 on Windows, and the
command in
[docs/plugin-packaging.md §3](docs/plugin-packaging.md#3-clean-headless-runs-for-e2e-tests-and-evals).
Details are in
[docs/implementation-status.md](docs/implementation-status.md). Claude Desktop's
**Upload plugin** has not been tried.

### Configuration

| Variable | Read by | Meaning |
|---|---|---|
| `COPILOT_DATA_DIR` | app and data tools | Data folder instead of the per-user default. |
| `COPILOT_PORT`, then `PORT` | app and data tools | Workspace port (default 4317). |
| `COPILOT_NO_BROWSER=1` | data tools | `open_workspace` starts the app but does not open a browser. |
| `COPILOT_START_TIMEOUT_SECONDS` | data tools | How long `open_workspace` waits for the app it started: whole seconds, 1–120 (default 8). Other values are ignored. |
| `COPILOT_IDLE_EXIT_MINUTES` | app | Stop after this many minutes without requests. Unset (as with `npm start`): run until stopped. `open_workspace` sets 120 unless the variable is already set. |
| `COPILOT_MCP_DEBUG=1` | data tools | Logs protocol method names (no content) to stderr. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | app only | Optional in-app AI (below). |

- **`.env` is read only by `npm start`** (`node --env-file-if-exists=.env`). The
  plugin's data tools never read it.
  - Setting `COPILOT_PORT` or `COPILOT_DATA_DIR` in `.env` makes the app and the
    plugin use different ports or different data folders.
  - So `.env.example` leaves both commented out. Set them in the environment that
    starts Claude or Codex instead, and remember that Codex drops them.
- **The frozen Python backend (`backend/`) uses the same names with other
  meanings.**
  - `COPILOT_DATA_DIR` is its evidence data root (default `evidence-data`).
  - `COPILOT_PORT` is its port (default 3001).
  - It also reads `COPILOT_MODEL_DIR`, `COPILOT_CHROMA_HOST` and
    `COPILOT_CHROMA_PORT`.

  Never export one `COPILOT_DATA_DIR` for both apps, or the Node workspace will
  open the Python data root. The names are kept as they are for compatibility.

### Layout

| Path | What it is |
|---|---|
| `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `.mcp.json` | Claude plugin manifest, one-plugin marketplace, MCP server start command |
| `plugin.json`, `mcp.json` | ChatGPT/Codex manifest (Agent Plugins format) and MCP server start command |
| `skills/` | `apply-to-job`, `write-cover-letter`, `research-employer`, `build-profile`, each with `references/` |
| `src/` | Shared core: `store.mjs` (schema v2, multi-process safe), `paths.mjs`, `open-store.mjs`, `checks.mjs`, `export.mjs`, `cv.mjs`, `verify.mjs`, `interview.mjs`, `context.mjs`, `ai.mjs` (optional in-app AI), `listings.mjs` (inactive); `server.mjs` is the workspace app |
| `src/mcp/` | MCP server: `server.mjs` (entry), `protocol.mjs`, `tools.mjs` (19 tools), `launcher.mjs` |
| `public/` | Workspace UI (vanilla HTML, CSS and ES modules) |
| `test/` | `node:test` suite |
| `scripts/` | `check.mjs` (syntax check), `package.mjs` (zip) |
| `evals/` | End-to-end plugin evaluation: runner, personas, cases, graders and results ([docs/evaluation.md](docs/evaluation.md)) |
| `docs/` | Quickstart, evaluation, packaging, implementation status, writing method, plans, screenshots |
| `backend/`, `eval/`, `Dockerfile`, `compose.yaml` | Frozen Python evidence workbench (below) |

### Documentation

- [docs/quickstart.md](docs/quickstart.md): the student walkthrough.
- [PRIVACY.md](PRIVACY.md): what is stored and sent.
- [docs/plans/plugin-architecture.md](docs/plans/plugin-architecture.md): the
  build contract (data folder, store, checks, the 19 tools, skills, app).
- [docs/plugin-packaging.md](docs/plugin-packaging.md): manifests, the names each
  host shows, verified install and headless-run commands, and what each install
  copies.
- [docs/evaluation.md](docs/evaluation.md): end-to-end runs in real hosts, with
  results, known weaknesses and the latest pass.
- [API.md](API.md): HTTP routes and modules. [DESIGN.md](DESIGN.md): the UI.
- [docs/implementation-status.md](docs/implementation-status.md): current status
  and history.
- [docs/plans/next-steps-2026-12.md](docs/plans/next-steps-2026-12.md): the plan
  and its status. [docs/plans/README.md](docs/plans/README.md): the reviewed
  roadmap for the Python track.
- [docs/writing-method.md](docs/writing-method.md): the writing method behind the
  skills.

### Licence

There is no licence yet, so default copyright applies. Adding one, and any
public release or directory listing, is the owner's decision.
`claude plugin validate . --profile directory` reports `LICENSE_MISSING` for this
reason.

### In-app AI with an OpenAI key (optional)

The workspace can research and draft by itself, without Claude or ChatGPT. Most
students won't need this: the plugin uses their own Claude or ChatGPT
subscription instead.

Copy `.env.example` to `.env`, set your own `OPENAI_API_KEY` locally, optionally set `OPENAI_MODEL`, and restart the server. Never paste the key into chat, put it in a browser field, or commit it. The documented default is `gpt-6-astra`; your account needs access to the configured API model/tools. In each profile's Settings, explicitly allow the in-app AI. Requests may incur provider usage charges; no cloud calls happen without both consent and configured credentials.

Research uses actual public employer/role retrieval, restricted to the company domain you supply and a relevant trusted ATS domain when present. It retains consulted source URLs, supporting excerpts, timestamps and separately labelled inferred priorities. It requires company AND exact-role coverage before cloud drafting. It then combines relevant verified personal memories with that research and actual application questions. These checks are not semantic proof: inspect sources and every generated claim. We cannot know a hiring manager's private thoughts.

Cloud drafting plans the strongest supported example/angle for each question, drafts, and independently critiques the exact wording against the original evidence and research. If issues remain, it rewrites once and critiques that final version again: **3–5 model calls**, with added latency and usage. Factual questions stay direct; gaps require your confirmation, not invented achievements. An editorial pass is not factual certification or a hiring-success score.

**Offline mode never pretends to research or personalize.** **Create an offline template** gives explicit generic draft templates with placeholders. Replace placeholders yourself, or configure cloud processing. The live provider path is implemented and tested using synthetic injected responses; no live model request was made during development because no user key was supplied.

Workspace rules carried over from the original Node app:

1. **Interview:** 48 substantive common/tech/finance questions (sector-filtered). Around 45–60 minutes is a target, not a compulsory timer. Save, skip, resume or finish early. Saved answers propose pending facts; unanswered questions never become invented facts.
2. **Brain:** confirm/reject pending facts and inspect provenance. New or changed facts always need explicit confirmation, even when they appeared in a reviewed application. Correcting a fact supersedes it and makes derived drafts out of date.
3. **Applications:** add an actual employer/role, official company URL, job description and all application questions with word/character limits (**New application**; old `#opportunities` links open it). Listings are manual; there is no claim of exhaustive coverage.
4. **Review:** **Mark submitted** records your explicit action; it does not submit anything or observe employer confirmations.
5. **Learning:** marking a draft reviewed saves each non-empty answer as a pending fact candidate, never an automatically confirmed fact. Historical prose is never sent to a model as factual evidence.

### Limits of the Node app

- **No browser autofill or automatic submissions.**
- **GitHub listing import is not enabled.** A conservative normalizer exists (`src/listings.mjs`), but the live upstream schema/licensing/provenance needs validation before connecting it. Trackr is inspiration only; its [terms](https://the-trackr.com/terms-of-use/) restrict automated extraction and applications.
- No hosted accounts, encrypted datastore or fine-tuning. CV import takes pasted text; there is no PDF parsing or vector database in the Node app. The separate Python workbench below adds deliberate document parsing and retrieval.
- Model output can still be wrong. Source/evidence ID checks help review but do not prove every sentence is factual. Questions or gaps require you, not guesses.

### Official implementation references

[Responses web search](https://developers.openai.com/api/docs/guides/tools-web-search), [structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs), [documented model](https://developers.openai.com/api/docs/models/gpt-6-astra).

The editorial rubric draws on public [Oxford application-form guidance](https://www.ox.ac.uk/careers/careers-guidance/job-search-and-applications/writing-applications/application-forms), [Microsoft hiring guidance](https://careers.microsoft.com/v2/global/en/hiring-tips) and [JPMorganChase's hiring guidance](https://www.jpmorganchase.com/careers/how-we-hire). Applying interview guidance to written answers is our design inference, not employer endorsement; the actual employer's published application instructions take precedence.

## Legacy: Python evidence workbench (frozen)

The Python/FastAPI workbench in `backend/` is **frozen**: kept and still
documented, but no longer extended (see
[docs/plans/next-steps-2026-12.md](docs/plans/next-steps-2026-12.md)). It is
separate from the plugin and the Node workspace, with its own data root and
port 3001. The text below is the record as of October 2026.

**Snapshot status (October 2026):** Node onboarding/research/drafting and the Python evidence workbench are implemented. Python also has reviewed profile/interview/proposal/application data APIs, an explicit legacy importer and an isolated workspace preview. Durable workers handle indexing and bounded static company/role research with original-source inspection through the API. The workbench has Chroma dense + BM25 retrieval, reranking and Docker scaffolding; its SDK launch isolation passed focused real-SDK and Docker startup/shutdown checks, while full-workflow and restore qualification remain open. Python now connects stored per-question packets to consent-gated, durable 3/5-call drafting through API routes, with exact-text evidence assessment and blocked-output inspection. The workspace adds saved packet/draft inspection, local immutable writing edits and saved-text export; explicit paid generation/saved-edit assessment controls are connected with retained-request recovery. Exact local writing review is connected through the API and workspace preview; semantic quality qualification and supervised browser filling/submission remain unfinished. See [implementation checkpoints](docs/implementation-status.md) and [the reviewed plan](docs/plans/README.md).

Generation and reassessment API enqueue require an explicit captured drafting
admission revision as well as the unchanged request/disclosure. A durable consumed
counter prevents distinct-key admissions from the same capture, including after
restart or terminal failure. Generic paid insertion/retry and worker dispatch are
fenced together; exact retained legacy requests are read-only compatibility paths.
Stop all old API/worker processes before upgrading. Workspace paid controls require
a fresh selected-data preview and a separate acknowledgement for each operation;
this fence is not provider compatibility or release qualification.

The workbench's earlier summary: a private, local-first internship application workspace for **technology and finance**, alongside the preserved dependency-free Node.js MVP. See [implementation checkpoints](docs/implementation-status.md) and [the reviewed plan](docs/plans/README.md).

### Python evidence milestone (separate workbench)

The Node application described above is separate. This evidence page remains **quote-only**; separate workspace drafting APIs are described below. It provides local document import, explicit fact confirmation, hybrid retrieval and citation inspection on **port 3001**, with a separate SQLite data root. It makes no cloud calls or generated-answer/hiring-quality claims.

The additive `/api/workspace` data services share that same Python/SQLite profile
and confirmed-fact authority: 48-question onboarding, pending confirmations,
application inputs, immutable feedback history and purpose-specific consent.
Typed personal information stays outside story retrieval. An explicit selected
single-profile Node export can be dry-run/imported with exact-byte confirmation;
Node files are never discovered or modified. Old cloud consent and review badges
are not carried forward. These routes are documented in [API.md](API.md); the
existing evidence page remains the default until the unified UI is qualified.

#### Python workspace preview

With the Python server running, open
`http://127.0.0.1:3001/ui/workspace/index.html` (use your configured port).
This separate preview connects interview, explicit pending-fact confirmation,
tech/finance opportunity inputs, feedback history, selected document import,
hybrid quotation retrieval and citation inspection to the canonical Python data.
Settings include separate typed personal values, explicit purpose consent,
selected legacy-import dry runs, export and deletion status. No private documents
are discovered automatically, and generated/history text never becomes a fact
without confirmation.

Application activity offers explicit job/status/cancellation refresh, profile-wide
usage and stored static-research history/source inspection. Refreshing these panes
preserves unsaved application inputs; historical completeness is not current
eligibility, and stored hashes are not semantic support. A separate writing pane
inspects saved evidence packets and drafts, saves local immutable unassessed edits
and exports the selected saved revision—not unsaved browser writing. Lost or
post-commit failed save responses retain the exact operation for explicit
same-key reconciliation. Downloads are outside managed forgetting.
Ordinary in-app navigation/reload is blocked while a writing save is pending or
unresolved. Its captured operation is in memory only; hard page reload/close can
lose it, requiring explicit saved-history/current-revision inspection. No rollback
or automatic retry is assumed. Explicit privacy deletion remains available.
For a permanent conflict, explicit read-only handoff retains the exact operation
and newer writing in page memory, permits navigation and exact reconciliation
on return, but locks new draft/input/history writes for that application for the
page session. Successful application/profile deletion or source/proposal
forgetting conservatively clears that owner's retained writing, including other
applications that could contain deleted feedback facts.
Hard reload/close loses this memory and is not reconciliation.
If the API restarts, **Refresh local connection** fetches its current local boot
token while keeping in-page recovery and unsaved text. It performs no automatic
resend: choose exact reconciliation separately afterward. Failed refresh keeps
the previous connection and recovery; a hard reload is still not recovery.
A separate disclosure pane inspects the selected packet's generation context or
a current saved local edit's exact assessment text, model, purpose state and
conservative usage ceilings. Inspection itself does not send or queue work. An
initially unchecked per-operation acknowledgement enables an explicit paid launch
only with applicable consent, configured ceilings and a captured eligible admission.
Changing writing, selections or configuration clears the preview/acknowledgement.
Monetary cost remains unknown—not zero—and a preview is not key readiness or
authoritative remaining budget. Status, cancel, result inspection and resolution
are explicit actions, not background polling. Unknown enqueue outcomes retain the
original request/key/counter in page memory: explicit identical reconciliation may
first queue paid work. Once the job is known, it is never enqueued again by recovery.
Hard reload loses that capsule; history cannot reconstruct it. A new operation is
labelled new and requires a new preview/acknowledgement. Results never auto-adopt
over your writing. Direct cloud-purpose revocation and scope deletion remain
available; neither proves refund, cancellation or recall of already sent data.
Settings also provides explicit profile-wide reservation-limit inspection and
configuration. Enter all four limits and separately acknowledge them; refresh
shows observed values without replacing inputs. These are not a money cap or
cloud consent and can affect queued/running work. Saves are last-writer-wins.
An unknown save outcome requires manual observation before a new update; refresh
does not settle the earlier write or prevent another tab from changing limits.
Cloud research launch, whole-application approval and browser actions are **not
available in this preview**. Exact writing-only review is a separate explicit
control, not any of those capabilities. Existing question text/order cannot yet be
changed in its line editor: it refuses changes rather than reassigning IDs or
constraints. Saved-state JSON export is not a qualified full backup. Independent
review and synthetic actual-browser flows cover the data/activity and saved-writing
components, not full S6. A real local API/SQLite/Chroma fixture exercised keyboard
selection/save, newer typing during an in-flight save, focus/caret preservation,
post-commit conflict recovery and exact saved-text downloads. Screenshots at
375/768/1280px had no horizontal overflow; one automated accessibility scan found
no violations. Browser runtime libraries were extracted only into an explicitly
approved isolated tool cache, without project or system package changes. These
bounded checks are not WCAG certification or release qualification. No paid cloud
calls or employer actions were tested. The default evidence page and Node app
are unchanged.
Separate actual-browser disclosure checks exercised generation/assessment previews,
exact saved Unicode/CRLF text, invalidation before a pending GET could issue its
preview POST, provider-specific consent and private DOM cleanup on scope change.
Job/key/attempt/budget records stayed unchanged. Its three tested viewport widths
had no horizontal overflow and a bounded automated scan found no violations.
The strict backend retained-counter repair is covered separately by fresh HTTP and
regression tests; that browser fixture was imported before the repair.

#### Docker setup

Prerequisites: Docker Engine/Desktop with Compose, Linux containers and enough CPU/RAM for two local text models. The current development host has 7.6 GiB RAM; a small real-model smoke is not a capacity benchmark. An isolated pre-controls S5 snapshot passed Docker build, startup and synthetic restart persistence. Current-workflow model provisioning, full retrieval, backup/restore and friend-install qualification remain open; this is not a qualified deployment release.

```sh
docker compose build
# Explicit model download (~180 MB of weights; additional pinned dependencies in image).
# Runtime stays offline. This setup command alone enables HF network access.
docker compose run --rm -e HF_HUB_OFFLINE=0 -e TRANSFORMERS_OFFLINE=0 app python -m copilot.models setup
docker compose up -d --wait
```

Open `http://127.0.0.1:3001`. Create a profile, deliberately upload TXT/Markdown/text-based PDFs, inspect text, and explicitly confirm reusable facts. Copy the profile ID from the terminal commands shown in the workbench. Prepare each index after evidence changes:

```sh
docker compose exec app python -m copilot index --profile PROFILE_ID --corpus facts
docker compose exec app python -m copilot index --profile PROFILE_ID --corpus documents
# Resume an interrupted deletion; never delete volumes as a substitute for this operation.
docker compose exec app python -m copilot cleanup
```

Only the workbench port is published, on loopback; Chroma and the background worker have no host ports. Named volumes retain evidence, models and Chroma; the worker mounts the model cache read-only. Health means the API is alive, **not** that models/indexes are prepared. Status deliberately does not scan the cache; indexing and queries validate readiness and both retrieval branches. Keep a single API process and one normal background worker, without development reload.

Indexing now uses durable fenced jobs. The commands above enqueue an index job and wait for its durable result, including when the background worker claims it. API clients can instead enqueue with `POST /api/workspace/profiles/PROFILE_ID/indexes` and inspect or cancel the returned job. The worker supports indexing, bounded static research, stored evidence packets and explicitly consented drafting; index routes do not launch research or drafting. Deletion revokes access immediately and returns cleanup pending for the worker to reconcile; a database outage or an unacknowledged remote write can keep cleanup pending.

Provider-attempt inspection and explicitly warned retry queuing are documented in
[API.md](API.md#durable-indexing-status-and-worker-outcomes). Retry may cause
duplicate charges: it preserves the original unknown outcome and reserved budget,
and requires unchanged inputs, current purpose consent and retry-family limits.
**Paid retry execution is unavailable**; queuing does not read a key or send a
request, and the worker rejects these jobs rather than running static research.

For a non-Docker installation, run the worker in another integrated terminal with the **same** data/model/Chroma settings as the API:

```sh
uv run --directory backend python -m copilot worker
# Diagnose at most one queued job plus registered cleanup; nonzero on failure or pending cleanup.
uv run --directory backend python -m copilot worker --once
```

The daemon emits bounded, content-free outcome changes to stderr. `--once` emits a versioned JSON job/heartbeat/recovery summary on stdout, not a success claim when recovery is pending. Cancellation prevents later authorized publication; it cannot recall an already dispatched operation. Upload parsing remains bounded synchronous work (PDF parsing uses a subprocess), outside broad API/storage locks, rather than a durable parser job.

#### Python development / verification

Python **3.12** and [uv](https://docs.astral.sh/uv/) are required. The lock uses Linux x86-64 CPU Torch, not CUDA; macOS/Windows-native Python are not verified targets. Windows users use Linux Docker/WSL. There is no automatic legacy `.data` import. Supported Python application/model/evaluation CLIs now establish the [SDK launch boundary](#python-sdk-launch-boundary) before SDK imports. Direct test collection still imports Chroma itself: run tests from a controlled directory without `.env` (including `backend` for the command below); the CLI boundary does not wrap pytest or arbitrary external tools.

```sh
uv sync --project backend --locked
uv run --directory backend pytest tests
uv run --project backend ruff check backend eval
uv run --directory backend python -m copilot.models setup
# Supply a private Chroma server on localhost:8000 (Compose uses hostname chroma internally).
uv run --directory backend python -m copilot serve
```

Optional explicit paths: `COPILOT_DATA_DIR` (default `evidence-data`), `COPILOT_MODEL_DIR` (default `<data>/models`), `COPILOT_CHROMA_HOST`, `COPILOT_CHROMA_PORT`, `COPILOT_PORT` (default 3001). Do not point the evidence data root at the existing Node `.data`. Models are pinned by immutable repository commits and their setup-time file hashes; normal loading is local-only and never trusts remote code.

**Evidence boundaries:** raw document search requires selected source IDs; application fact search indexes only explicitly confirmed canonical wording. A corrected/manual fact cites its own confirmed version, not an old PDF as proof. Citations check ownership, active version, exact Unicode span, hash and excerpt. Integrity is distinct from truth or semantic support; relevance/rerank scores do not certify either. The tool returns quotations, not offline generated answers.

**Deletion/privacy:** removing a fact retains its raw source; deleting a source revokes linked facts. Profile/source deletion immediately revokes app access, with exact owned external cleanup resumable through tickets. An absent Chroma collection or exited local producer does not prove an ambiguous remote write has stopped: completion requires its recorded write-envelope acknowledgment and cleanup checks; otherwise the ticket remains pending, potentially indefinitely. It does **not** promise forensic erasure from database freelists/WAL, service storage internals, host media/RAM, exports or external backups. Storage is plaintext; protect the OS/drive. Profiles are not authenticated friend accounts. Each friend should run an independent installation with their own data.

**Limits:** English, TXT/MD/text-PDF only; 10 MiB upload, 100 PDF pages, one million extracted characters, bounded Linux parser subprocess, 1,000 chunks per generation. No OCR, encrypted PDFs, filesystem crawl or automatic fact confirmation. Static company/role research uses durable API/worker publication and source inspection, but only explicit URLs on confirmed hosts. The exact labelled identity adapter is not general employer/ATS support; unsupported layouts stay incomplete. There is no discovery/search agent or renderer. Employer indexes and scoped hybrid quotation retrieval extend the existing fact/document machinery. Explicit unpaid packet jobs persist per-question context and selected exact employer criteria, with visible omissions and staleness—not semantic support or reviewed answers. Packet-backed generation and exact-text support ledgers are implemented as an API preview; provider/model compatibility, semantic quality, backup/restore qualification and browser submission automation remain unqualified or unavailable.

Next slices and acceptance criteria: [evidence milestone](docs/plans/evidence-milestone.md), [tests](docs/plans/evidence-milestone-tests.md), and [current researched-application roadmap](docs/plans/README.md). Production release still needs live Docker/HTTP persistence/recovery, broader retrieval evaluation, supported-machine performance measurements and independent friend installation trials.

**Dedicated database requirement:** Do not connect this milestone to a shared Chroma instance. Recovery targets exact registered generation/manifest identities and preserves unknown artifacts rather than broadly sweeping `evidence_` collections. This conservative recovery is not shared-service isolation: a second installation must still use its own database/volumes. Installation-scoped namespaces are required before supporting shared Chroma services.

Real offline integration (opt-in, synthetic fixtures only):

```sh
COPILOT_REAL_MODEL_DIR=/path/to/models uv run --directory backend pytest tests -m real_models
# To additionally exercise an explicitly started loopback Chroma HTTP server:
COPILOT_REAL_MODEL_DIR=/path/to/models COPILOT_HTTP_SMOKE_PORT=8000 uv run --directory backend pytest tests -m real_models
PYTHONPATH=. uv run --directory backend python ../eval/run.py --models /path/to/models --output ../eval/latest-smoke.json
```

The evaluation is a small synthetic retrieval check, not semantic truth validation or hiring quality. Development currently emits an upstream Starlette/TestClient deprecation warning; tests still pass. Docker/resource-limit behavior and independent friend setup remain release checks.

Implementation evidence: [verified milestone and remaining gates](docs/plans/evidence-verification.md).

### Python drafting API preview (S5 drafting increments)

With a current complete research run and registered fact/employer packet batch,
the Python API can disclose selected per-question context, queue a durable draft
and inspect its exact text, citations, blocking reasons and stale history. The
worker runs plan/draft/critique, with at most one rewrite and fresh final critique
(**3 or 5 calls**). It rechecks sources, generation identity, consent and budgets
at actual transmission admission; unknown provider outcomes are not replayed.

Set a model identifier explicitly in the preview request, configure local daily/
per-job reservation ceilings, grant the `drafting` purpose, and acknowledge the
exact preview hash before queuing. The provider adapter reads `OPENAI_API_KEY`
from the worker process environment only when authorizing a consented request;
it does not parse the Node `.env` file. Never send keys in API bodies or commit them. Preview, queue
and inspection make no paid calls or key lookups. Reservation estimates use
conservative UTF-8 input bytes plus output ceilings, **not exact tokens or prices**.
See [the Python drafting API](API.md#python-drafting-generation-preview).

#### Python SDK launch boundary

Chroma 1.5.9 can read a working-directory `.env` despite
`PYTHON_DOTENV_DISABLED=1`; that flag is not a privacy barrier. Supported
`python -m copilot` commands, model setup and both evaluation CLIs instead launch
an isolated Python child in a fresh owned, empty mode-0700 `/tmp` directory and
retain it through shutdown. The parent keeps its caller CWD; approved data/model
and evaluation input/output paths are made absolute first. Default SDK service
creation outside this verified launch fails with `INDEX_NOT_READY` before SDK
import; injected test/service factories remain supported. Arbitrary default
ASGI/library embedding is not a supported replacement launcher.

Production OS environment inheritance is unchanged. Provider credentials remain
late-loaded only for authorized cloud work; the application evaluator keeps its
stricter offline allowlist. This prevents Chroma's implicit caller-dotenv reads,
not arbitrary filesystem access, malicious same-UID code or every other library's
configuration loading. Qualification used only owned synthetic canaries; no actual
private `.env`, provider credentials or user documents were read.

On SIGINT/SIGTERM the parent signals its exact child group (application evaluation
forwards SIGTERM for either interruption). Serve has an
8-second grace, other production commands 58 seconds, and application evaluation
5 seconds, followed by at most one second for reaping after KILL. These are new
bounded standalone shutdown policies: interrupted work may remain unfinished or
uncertain under existing durable recovery/accounting rules; no paid operation is
automatically replayed. Cleanup follows proved termination and ownership. If proof
or cleanup fails, roots are retained with a safe warning; a cleanup warning after
success does not roll back the operation or request a retry. Parent SIGKILL/host
crashes can leave orphans; no broad automatic temporary-directory sweeping occurs.

This is bounded generation/publication and local editing, **not completed S5 or a qualified release**.
Unsupported claims, missing required answers and exceeded limits remain visible.
Semantic assessments and factual inventories are fallible, not truth certification.
Explicit local edits create immutable unassessed revisions, clear the support
ledger and advance output once. Exact retries return the same revision; a newer
output makes its parent stale. Up to 64 edit links per generation are supported.
Intact stale or blocked drafts can be downloaded as plain text; downloaded copies
are outside managed deletion. Editing/export requires no cloud key or paid call.
An explicitly consented reassessment of a current unassessed edit uses **one
provider call**, preserves its text exactly, and publishes a fresh assessed
revision. No rewrite is performed. To use this preview, explicitly grant both
`drafting` and `assessment` purposes **before generation**. Adding consent later
stales saved edits; this increment does not silently refresh or reauthorize them.
Mixed histories allow at most 64 edits and 128 edit/assessment links per generation.
An explicit **local writing-review API** can acknowledge current, supported
generation or assessment text. Its exact disclosure includes the text, ledger,
questions, excluded manual requirements and fallibility warnings. Acknowledgement
creates an immutable same-text child and child-bound snapshot, advancing output
once without a paid call or new factual authority. Required manual questions
still block review; typed values do not silently resolve them. A later edit clears
the assessment and does not inherit approval. Histories additionally allow up to
65 review links and 193 total derived links. A synthetic maximum-history run
exercised all 193 links, uncached inspection/export/replay, limit denials and
concurrent API checks; this is bounded correctness evidence, not a latency SLA.
The workspace adds an explicit exact-writing disclosure, initially unchecked
acknowledgement and separate record action. It never automatically adopts a
review child or displays a generic approval badge. `writing_review_ready`, `review_eligible`
and `reviewed_current` are separate; none authorizes form filling or submission.
`browser_eligible` remains false. Exact reviewed-request replay returns its original
child without making that child current again.
No real provider request or human-labelled semantic-quality gate has been run.

Review recovery is separate from paid requests and local edit recovery. A lost,
failed or malformed response after sending remains uncertain; only explicit
same-key/body replay reconciles it. Newer typing is preserved, and a deliberate
read-only handoff retains it in page memory before permitting navigation.
Quarantined writing stays read-only even after successful replay. Reloading loses
this memory, not server history. These controls remain a preview, not complete S6.

The separate inferred-rubric validator is currently **inactive**: it validates
supplied canonical citations and labels interpretations as inferred, semantically
unassessed and authority unchecked. It does not authenticate acquisition, bind
current generations or feed application drafting. The existing exact-quotation
compiler remains a distinct, unchanged path.
An anonymous fixed-endpoint Greenhouse acquisition adapter is also **inactive**.
Its retained representations do not authenticate eligibility or automatically
feed research/drafting; no discovery/search agent is enabled by that component.
