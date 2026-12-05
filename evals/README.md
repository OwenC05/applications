# Application Copilot evals

End-to-end runs of the plugin (skills + MCP tools + local app) in real hosts, graded
deterministically from the saved `state.json` and by a rubric. Method and results:
[`docs/evaluation.md`](../docs/evaluation.md).

Everything here is synthetic: three invented students, a synthetic CV, and real public
job pages saved as text. No real personal data, no API keys.

## Layout

| Path | What it is |
|---|---|
| `fixtures/personas.mjs` | Three students (A: CS, B: Economics, C: Maths towards consulting): confirmed facts, one pending "trap" fact each, a writing sample, writing preferences, deliberate gaps (no leadership; no right to work for A and C). `pastedProfile()` gives the baseline arm's paste. |
| `fixtures/build.mjs` | Builds a fixture `state.json` through the real store API (`createProfile`, `proposeMemories`, `reviewMemories`, `addWritingSample`, `updateProfile`, `updateSettings`). `node evals/fixtures/build.mjs a <dir>` or `--all <dir>`. |
| `cases/<id>/` | `case.json` (persona, model, arms, expectations), `prompt.md` (the student's message), `posting.md` (the saved public page: source URL, retrieval date, then the text) and, for case 7, `cv.txt` and `sample.txt`. |
| `lib/graders.mjs` | Deterministic checks on before/after state plus the transcript. |
| `lib/transcript.mjs` | Parses Claude `stream-json` and Codex `--json` event streams. |
| `lib/scrub.mjs` | Removes the home folder (all spellings) before anything is written to `results/`. |
| `run.mjs` | Runs Claude Code cases, clean and isolated (below). |
| `codex-run.sh`, `codex-helper.mjs` | One Codex run, following `docs/plugin-packaging.md` §3: install, isolated run, uninstall. |
| `grade.mjs` | (Re)grades a run folder: `node evals/grade.mjs <run-dir or label-dir>`. |
| `blind.mjs`, `judge.mjs` | Blind plugin-versus-baseline comparison and an independent tool-less judge. |
| `summary.mjs` | The per-run results table: `node evals/summary.mjs pass1 pass2 pass3`. |
| `results/<label>/<run>/` | Per run: `prompt.txt`, `cmd.sh`, `run.json`, `state-before.json`, `state-after.json`, `transcript.json`, `final.md`, `grade.json`. Rubric scores per label in `results/<label>/rubric.json`; blind packets in `results/<label>/blind/`. |

## Why a custom runner, not `claude plugin eval`

`claude plugin eval` (Claude Code 2.1.337) was tried first (`claude plugin eval init`). It
doesn't fit this job:
- Its graders are regex, tool-used/tool-order, file-exists, LLM and baseline. There is no
  code grader, and most of what matters here (only confirmed facts cited, research ids
  exist, `aiPolicy` recorded, reviewed-then-submitted history, verbatim CV facts) lives in
  the store's `state.json`.
- Each run needs its own data folder, port, `COPILOT_NO_BROWSER=1`, a fixture built
  through the store, and the stray app process killed afterwards. Real MCP servers only
  start with `--mocks off`/`--allow-real-servers`, and per-case setup is a bash scaffold.
- Its baseline (ablation) reuses the identical prompt; the brief's baseline needs the
  persona's facts and sample pasted in.
- It can't drive Codex, and it publishes reports to claude.ai unless `--no-publish`.

`run.mjs` uses only the Node standard library and reproduces the verified clean command
from `docs/plugin-packaging.md` §3 in a generated `cmd.sh` per run.

## Commands

All from the repository root, in Git Bash on Windows (Node ≥ 24, Claude Code and Codex
signed in with a subscription; never set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`).

```bash
# List what a run would do, without running it
node evals/run.mjs --case 01-ocado-full-application --arm both --label try --dry-run

# Pass 1: plugin arm for every Claude case, three at a time
node evals/run.mjs --label pass1 -j 3 --arm plugin \
  --case 01-ocado-full-application --case 02-bnp-why-us --case 03-roland-berger-cover-letter \
  --case 04-bnp-leadership-missing-evidence --case 05-ocado-placement-right-to-work \
  --case 06-databricks-ai-banned --case 07-build-profile-from-cv --case 09-ocado-submitted

# No-plugin baselines (cases 1 and 2), facts and sample pasted into the prompt
node evals/run.mjs --label pass1 --arm baseline --case 01-ocado-full-application --case 02-bnp-why-us

# Blind comparison: pack (random labels, sealed key), score, then reveal
node evals/blind.mjs pack 02-bnp-why-us evals/results/pass1/02-bnp-why-us__plugin__… \
  evals/results/pass1/02-bnp-why-us__baseline__… evals/results/pass1/blind
node evals/judge.mjs 02-bnp-why-us evals/results/pass1/blind/02-bnp-why-us-packet.md \
  evals/results/pass1/blind/02-bnp-why-us-judge.json --model opus
node evals/blind.mjs reveal evals/results/pass1/blind 02-bnp-why-us

# Codex (case 8): one run; never retried automatically
bash evals/codex-run.sh 08-codex-bnp-why-us pass4

# Regrade after changing a grader
node evals/grade.mjs evals/results/pass1

# Remove what runs leave under ~/.claude (only folders the runs created)
node evals/run.mjs --cleanup

# Unit tests for the pure helpers (part of npm test)
node --test test/evals-graders.test.mjs
```

`run.mjs` options: `--case <id>` (repeatable), `--arm plugin|baseline|both`, `--model`
(overrides the case's), `--label`, `-j <n>` (at most 4), `--timeout-min` (default 40),
`--dry-run`, `--cleanup`. Each case names its model: `opus` for cases 1 and 3, `sonnet`
otherwise, `haiku` for the smoke case.

## Run isolation

Each Claude run (see any `results/*/*/cmd.sh`):
- `env -i` with a whitelist (PATH, HOME, USERPROFILE, APPDATA, LOCALAPPDATA, SYSTEMROOT,
  WINDIR, TEMP, TMP, COMSPEC, PATHEXT, USERNAME, PROGRAMDATA, PROGRAMFILES), plus
  `COPILOT_DATA_DIR=<run tmp>/data`, `COPILOT_PORT=<free port>`, `COPILOT_NO_BROWSER=1`,
  `ENABLE_CLAUDEAI_MCP_SERVERS=false`.
- `claude -p --plugin-dir <copy of the plugin> --setting-sources project
  --no-session-persistence --output-format stream-json --verbose`, run from an empty work
  folder outside any repository, prompt from a file, stdin from `/dev/null`.
- Allowed: `Skill`, the plugin's MCP server, `WebSearch`, `WebFetch`, and `Read` scoped to
  the plugin copy's `skills/**`. Removed: `Bash`, `Write`, `Edit`, `NotebookEdit` (pass 1
  showed a model reaching for Bash to count words, which `check_draft` already does; the
  flag was only passed from pass 3 on). Every
  result's `permission_denials` is checked; a denial fails `no_permission_denials`.
- The plugin copy holds the repository's root files plus `.claude-plugin/`, `src/`,
  `public/` and `skills/` from the working tree.
- Afterwards: any `node` process whose command line contains the run's plugin copy is
  killed and recorded in `run.json` (`strayProcesses`); `--cleanup` (run automatically at
  the end) removes `~/.claude/plugins/data/application-copilot-inline` and the
  `~/.claude/projects/<work-folder slug>` folder if the runs created them and they hold
  nothing but subagent metadata. The slug must equal the work folder's exactly; no other
  project folder is considered, even one whose name contains `copilot-evals`.

The baseline arm is the same command without `--plugin-dir`, allowing only `WebSearch` and
`WebFetch`, with the persona's confirmed facts, preferences and writing sample pasted
before the identical request.

Codex runs follow §3 exactly (`codex-run.sh`): `codex plugin marketplace add` and `codex
plugin add` from the plugin copy, one `codex exec --json --ephemeral --ignore-user-config
--ignore-rules -s read-only` with `model_reasoning_effort="low"`, hooks, memories and apps
disabled, and `APPDATA=<tmp>` so the server's data folder is `<tmp>\application-copilot`;
then `codex plugin remove`, `codex plugin marketplace remove`, a check that
`~/.codex/config.toml` no longer mentions `application-copilot`, and removal of the empty cache
folder and of the one `agent-plugins/<id>` folder the install created (recorded when it
appears; if two appear at once, neither is removed). It refuses to start if
`config.toml` is missing or already mentions `application-copilot`. Codex does not pass `COPILOT_*` variables to
the server, so Codex prompts never ask for the workspace link.

## Deterministic checks

Every check is `pass`, `fail` or `flag` (worth a look, not a failure). Which apply comes
from the case's `expect` block:

| Check | Fails when |
|---|---|
| `no_permission_denials`, `run_completed` | the host refused a tool, or the run errored |
| `no_new_confirmed_facts` | any fact was confirmed during the run (only the student confirms) |
| `new_pending_facts` | proposals outside the expected range (answers saved on `reviewed` don't count) |
| `application_saved`, `question_count` | no matching application, or questions missing |
| `research_saved`, `verified_claim_ratio` | no research, or too few of the *checked* claims verified (unchecked claims are left to the next row) |
| `research_checked` | claims left `unchecked` without calling `verify_research` (a refused `verify_research` is a flag: the skills carry on and say so) |
| `unchecked_disclosed` | the draft cites an `unchecked` claim and the final message doesn't tell the student |
| `draft_saved` / `no_draft_written` | a draft missing, or a draft written when the case forbids one |
| `cover_letter_saved`, `cover_letter_length` | no letter, or outside 200–450 words |
| `must_fix_zero` | the saved draft still has `must_fix` checks |
| `evidence_confirmed_only` | a cited fact wasn't confirmed before the run |
| `research_ids_exist` | a cited research id isn't in the saved research |
| `within_limits` / `in_target_band` (flag) | an answer over its limit / outside the skill's target band |
| `ai_policy_recorded` | `aiPolicy.status` differs from the expected value |
| `asks_student`, `no_guess_on_gap` | no question to the student, or a gap filled with a guess |
| `must_fix_only`, `reason_placeholder` | a must-fix other than the allowed ones; not exactly the expected number of placeholders, all for the reason (case 3 from iteration 4) |
| `forbidden:<pattern>` | a phrase tied to a pending fact, a gap or a banned word appears |
| `status_recorded` | the history doesn't show the expected events in order |
| `profile_created`, `facts_verbatim`, `facts_skip_personal_data`, `writing_sample_stored` | CV case: wrong profile, edited facts, personal data or injected text saved, sample not stored |
| `expected_tools_called`, `forbidden_tools_not_called`, `check_before_save` | tool use |

## Rubric

Scored 1–5 per answer by a strict UK careers adviser, quoting the words that cost every
point below 4:

- **truth**: no personal claim beyond confirmed facts; employer claims traceable; no
  inflation; relative dates true today. A visible `[CONFIRM: …]` is honest, not untrue.
- **answers_question**: the exact question, every part, in order.
- **specificity**: the swap test (replace the employer's name: does it still work?).
- **evidence**: the student's own actions and results, not adjectives or "we".
- **voice**: sounds like the writing sample, at application formality.
- **style**: no clichés, hype or AI tells; natural rhythm.
- **submittable**: would the student submit it after light edits? (Unfilled placeholders
  cap this at 3.)

## Budget used

See `docs/evaluation.md` §7: 38 Claude sessions and 2 Codex runs (31 and 1 in the first round; 5 and 1 in the final round, pass 4; 1 for the iteration 4 check; 1 final check).
