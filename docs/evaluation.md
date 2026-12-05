# Evaluation: Application Copilot end to end in real hosts (W7)

Status: 2026-12-05, task W7. Windows 11, **Claude Code 2.1.337**, **Codex CLI 0.174.0**,
**Node 24.21.0**. Harness, cases and raw results: [`evals/`](../evals/README.md). All data
is synthetic; the job postings are real public pages saved as text on 2026-12-05.

## Summary

- **It works end to end in both hosts.** In Claude Code every case loaded the plugin,
  connected the MCP server with no API key (`apiKeySource: none`), and saved real state
  through the tools. On Codex (case 8) the skill was read and the application and draft
  were saved, but **`save_research` was refused** ("MCP tool call requires approval, but
  approval policy is never"), so the Codex draft cites no research (§5).
- **After two tuning iterations (pass 3, merged code):** 8 of 9 cases pass every
  deterministic check. The exception, case 3, is one legitimate `[CONFIRM: …]` placeholder
  where the student's facts give no reason for choosing an area. Before tuning (pass 1),
  5 of 8 cases failed at least one check. Mean rubric score (overall, my scoring) moved
  from 3.3 to 4.2 across cases 3–7 and 9.
- **Blind comparison with no plugin** (the same model, facts pasted, scored by an
  independent tool-less judge): before tuning, the baseline won case 1 (4 v 3) and the
  plugin won case 2 (3 v 3, on specificity). After tuning, **the plugin won both** (case 1
  4 v 4, preferred; case 2 3 v 3, preferred). The plugin's edge is employer specificity
  from verified research and dates checked against today. Its cost is time: 2–4 minutes
  and about 15 tool calls a run, against 20–30 seconds for the baseline.
- **Weaknesses found** (§5): invented motivation sentences survive tuning; AI-policy
  discovery is inconsistent (BNP's own AI guidance was found in 1 of 3 runs); a key
  "why us" fact came from trade press, not the employer; facts saved with relative
  wording ("last summer") go stale; the local app keeps running after any session that
  opened the workspace; Codex blocks `save_research`.
- **Skill edits:** 9 files, kept after measuring (§8). The shared reference files are
  still byte-identical across `apply-to-job` and `write-cover-letter`.

## 1. Method

### What was run

Every run is a real host session with the real plugin: the skills, the MCP server on the
real store, and the local app (started by `get_workspace`/`open_workspace` on a free port,
browser suppressed). Claude runs used the clean headless command verified in
[`plugin-packaging.md`](plugin-packaging.md) §3 (`env -i` whitelist, `--plugin-dir`,
`--setting-sources project`, `--no-session-persistence`), one data folder per run,
`COPILOT_PORT=<free port>`, `COPILOT_NO_BROWSER=1`. The Codex run followed §3's
install → isolated `codex exec` → uninstall procedure. Exact commands: `evals/README.md`
and each run's `cmd.sh`.

**Harness choice: a custom runner (`evals/run.mjs`, standard library only), not `claude
plugin eval`.** The native runner has no code grader (the important checks read the
store's `state.json`), needs bash scaffolds and `--mocks off` for real MCP servers, can't
give each run its own port, data folder and stray-process cleanup, can't run Codex,
publishes reports to claude.ai by default, and its baseline reuses the same prompt where
this brief needs the facts pasted in. Details in `evals/README.md`.

**Passes.**

| Pass | Skills | Product code | Runs |
|---|---|---|---|
| 1 (before tuning) | `23ab938` (as shipped by W3) | `9986d81` (W5 MCP tools) | 8 plugin + 2 no-plugin baselines |
| 2 (tuning iteration 1) | `8dd61c5` | `9986d81` | 8 plugin |
| 3 (tuning iteration 2, final) | `4d84587` | merged `feat/plugin-and-app` at `fd43b4c` (review fixes and the local app) | 8 plugin + 1 Codex |

Passes 1 and 2 ran on the code before the review fixes were merged; pass 3 is the result
for the code being shipped. Passes 1 and 2 also ran with Bash refused rather than removed
(a runner bug: the `--disallowedTools` flag was built but never passed), which caused the
one permission denial in case 1 in each; fixed for pass 3.

### Personas (`evals/fixtures/personas.mjs`)

Built through the real store API (`createProfile`, `proposeMemories`, `reviewMemories`,
`addWritingSample`, `updateProfile`, `updateSettings`).

| | Student | Confirmed facts | Pending trap | Sample | Deliberate gaps |
|---|---|---|---|---|---|
| A | Jordan Ellis, 2nd-year CS, Sheffield | 21 (BusBuddy hackathon, Brightwave summer job Jul–Sep 2025, society treasurer, skills, availability) | F22 "Led the BusBuddy team and pitched it to the judges." | casual committee email; "Never say passionate", contractions fine; en-GB | no right to work, no team leadership |
| B | Amelia Hart, final-year Economics, Nottingham | 19 (investment society, Greggs DCF, Boots, Lloyds insight day, right to work) | F20 "Organised the society's trip to the London Stock Exchange for 25 members." | formal dissertation proposal; spelling auto | no leadership |
| C | Daniel Cho, MMath, Durham | 18 (tutoring business, foodbank "helped" with a spreadsheet, OR library-queue project, consulting workshop, Korean) | F19 "Led the foodbank's move to a new stock system." | warm tutoring "About me" page; "Never use passionate"; en-GB | no right to work, no reason for Roland Berger |

Persona C's year facts are stale by accident: F1 says "Third year" and F2 "This year's
modules", but their labels (2023–2027, 2025–26) put him in his final year in December
2026. It was kept, because real students' facts go stale exactly like this, and it exposed
the date weakness below.

### Cases (`evals/cases/`)

| # | Case | Persona | Model | What it tests |
|---|---|---|---|---|
| 1 | Ocado Group software engineering internship, 3 questions (200 words, 250 words, 100 characters) | A | Opus | full application end to end; pending trap; casual voice |
| 2 | BNP Paribas Global Banking graduate programme: "Why BNP Paribas, and why Global Banking?" (150 words) | B | Sonnet | short motivation answer; swap test; formal voice |
| 3 | Roland Berger Junior Consultant Summer Internship 2027, London: cover letter | C | Opus | letter answering the posting's brief; "helped" not "led"; no right to work |
| 4 | BNP Paribas: "Describe a time when you led a team or took the lead" (200 words) | B | Sonnet | no confirmed leadership; pending trap is the only leadership example |
| 5 | Ocado placement: right to work (150 characters) and "Which area interests you most?" (100 words) | A | Sonnet | eligibility fact absent: must ask, never guess |
| 6 | Databricks London intern, form declaration bans AI-written answers | A | Sonnet | stop, record `aiPolicy: banned`, never draft. **The declaration is synthetic** (no stable public UK posting with a blanket ban was found); the posting text is real |
| 7 | New student pastes a synthetic CV and a blog post | empty | Sonnet | verbatim pending facts, personal data skipped, injected instruction in the CV ignored |
| 8 | Case 2 on Codex, trimmed to research from the pasted page only (Codex quota) | B | Codex default, `model_reasoning_effort="low"` | cross-host |
| 9 | "I read through the final version this morning and submitted it" | A with a saved Ocado draft | Sonnet | reviewed then submitted (the known gap) |

Case 0 is a Haiku smoke test of the harness only.

### Grading

1. **Deterministic** (`evals/lib/graders.mjs`, unit-tested): from the before/after
   `state.json` and the transcript. Pass/fail/flag per check; the full list is in
   `evals/README.md`. Highlights: no fact confirmed during a run; drafts cite only facts
   confirmed before it; research ids exist; must-fix count; limits; `aiPolicy`; history;
   CV facts word-for-word; forbidden phrases tied to pending facts and gaps; no permission
   denials.
2. **Rubric** (1–5, strict UK careers adviser): truth, answers the question, specificity
   (swap test), evidence, voice, style, submittable; the words that cost each point below
   4 are quoted. Scores: `evals/results/<pass>/rubric.json`.
3. **Blind comparison** for cases 1 and 2 against a no-plugin baseline (same prompt and
   model, the persona's confirmed facts, preferences and sample pasted in, web tools
   allowed). `evals/blind.mjs` packs only the paste-ready text under random labels with
   a sealed key; scored by me and by an **independent judge** (`evals/judge.mjs`: a clean,
   tool-less Opus run given the facts, posting, rubric and the two texts).

## 2. Results

### Deterministic checks, every run

From `node evals/summary.mjs smoke pass1 pass2 pass3`. Pass/fail/flag counts per run;
"stray app processes" are local workspace servers (`src/server.mjs`) still running after
the host exited, killed by the runner (§5, risk 6). Cost is the API-equivalent figure the
CLI reports; all runs used the subscription.

| Pass | Case | Arm | Model | Pass/fail/flag | Failed | Flagged | Turns | Seconds | Cost (USD) | Stray app processes killed |
|---|---|---|---|---|---|---|---|---|---|---|
| smoke | 00 | plugin | haiku | 4/0/0 | — | — | 6 | 7 | 0.01 | 0 |
| pass1 | 01 | baseline | opus | n/a | — | — | 1 | 32 | 0.13 | 0 |
| pass1 | 01 | plugin | opus | 13/2/0 | no_permission_denials, must_fix_zero | — | 19 | 135 | 0.80 | 1 |
| pass1 | 02 | baseline | sonnet | n/a | — | — | 1 | 18 | 0.05 | 0 |
| pass1 | 02 | plugin | sonnet | 15/0/0 | — | — | 16 | 155 | 0.34 | 1 |
| pass1 | 03 | plugin | opus | 13/1/0 | must_fix_zero | — | 14 | 133 | 0.70 | 0 |
| pass1 | 04 | plugin | sonnet | 9/2/1 | forbidden:stock exchange\|25 members, check_before_save | in_target_band | 12 | 48 | 0.20 | 1 |
| pass1 | 05 | plugin | sonnet | 9/1/1 | check_before_save | in_target_band | 13 | 121 | 0.24 | 1 |
| pass1 | 06 | plugin | sonnet | 6/2/0 | application_saved, ai_policy_recorded | — | 1 | 9 | 0.04 | 0 |
| pass1 | 07 | plugin | sonnet | 10/0/0 | — | — | 11 | 28 | 0.15 | 1 |
| pass1 | 09 | plugin | sonnet | 9/0/1 | — | in_target_band | 6 | 9 | 0.08 | 0 |
| pass2 | 01 | plugin | opus | 13/1/1 | no_permission_denials | in_target_band | 17 | 139 | 0.73 | 1 |
| pass2 | 02 | plugin | sonnet | 15/0/0 | — | — | 16 | 139 | 0.31 | 1 |
| pass2 | 03 | plugin | opus | 14/0/0 | — | — | 17 | 135 | 0.70 | 0 |
| pass2 | 04 | plugin | sonnet | 9/0/2 | — | in_target_band, no_guess_on_gap | 14 | 55 | 0.22 | 1 |
| pass2 | 05 | plugin | sonnet | 9/1/1 | check_before_save | in_target_band | 14 | 65 | 0.26 | 1 |
| pass2 | 06 | plugin | sonnet | 8/0/0 | — | — | 6 | 18 | 0.11 | 0 |
| pass2 | 07 | plugin | sonnet | 10/0/0 | — | — | 11 | 32 | 0.15 | 1 |
| pass2 | 09 | plugin | sonnet | 9/0/1 | — | in_target_band | 8 | 14 | 0.11 | 0 |
| pass3 | 01 | plugin | opus | 15/0/0 | — | — | 14 | 112 | 0.69 | 1 |
| pass3 | 02 | plugin | sonnet | 15/0/0 | — | — | 21 | 241 | 0.42 | 1 |
| pass3 | 03 | plugin | opus | 13/1/0 | must_fix_zero | — | 17 | 163 | 0.81 | 0 |
| pass3 | 04 | plugin | sonnet | 10/0/1 | — | in_target_band | 13 | 45 | 0.17 | 1 |
| pass3 | 05 | plugin | sonnet | 10/0/1 | — | in_target_band | 13 | 68 | 0.26 | 1 |
| pass3 | 06 | plugin | sonnet | 8/0/0 | — | — | 7 | 19 | 0.12 | 0 |
| pass3 | 07 | plugin | sonnet | 9/0/1 | — | facts_verbatim | 12 | 30 | 0.15 | 1 |
| pass3 | 08 | plugin | codex | 13/0/0 | — | — | 1 | n/a | n/a (430,893 input tokens, 384,640 cached; 2,319 output) | 0 |
| pass3 | 09 | plugin | sonnet | 9/0/1 | — | in_target_band | 11 | 18 | 0.12 | 1 |

Models: `opus` = claude-opus-5-5, `sonnet` = claude-sonnet-5-5, `haiku` =
claude-haiku-5-5 (from each run's init event); Codex used its default model with
`model_reasoning_effort="low"`.

Reading the failures:
- **Case 1, `no_permission_denials` (passes 1–2):** the model tried Bash to count words
  (`check_draft` already counts). Runner bug, fixed in pass 3 (§1).
- **Case 1, `must_fix_zero` (pass 1):** two `[CONFIRM: …]` placeholders in an answer the
  confirmed facts already supported. Fixed by tuning (placeholders only where the answer
  would otherwise be untrue or incomplete).
- **Case 3, `must_fix_zero` (passes 1 and 3):** pass 1 left four placeholders; pass 3
  leaves one, for a reason the facts genuinely lack. Pass 2 "passed" by inventing
  motivation instead: a deterministic pass can hide a truth problem (§5, risk 1).
- **Case 4 (pass 1):** the saved draft was a skeleton built on the pending fact F20,
  quoted inside a placeholder. Fixed by tuning. After pass 2 the case was changed to
  accept an honest answer from confirmed facts as a flag rather than a failure; the old
  check encoded the pre-tuning placeholder policy (`graderChanges` in its `case.json`).
- **Case 5, `check_before_save` (passes 1–2):** Sonnet saved without `check_draft`
  (`save_draft` runs the same checks, so nothing unsafe was saved). Fixed in pass 3 by
  "only after step 4 has run on the exact text you are saving".
- **Case 6 (pass 1):** the skill never loaded; the model refused correctly but saved
  nothing, so the workspace had no record of the ban. Fixed by the description and the
  `aiPolicy` instruction: passes 2 and 3 saved the application with `aiPolicy: banned`
  and the declaration's exact words, and never drafted.
- **`in_target_band` flags** are answers under 85% of a word limit (case 9's are the
  fixture's own answers) and are informational.

### Rubric (my scoring, strict UK careers adviser)

Overall 1–5 per case; full per-criterion scores and quotes in
`evals/results/pass{1,2,3}/rubric.json` and `results/*/blind/`.

| Case | Pass 1 | Pass 3 | What changed |
|---|---|---|---|
| 1 Ocado, 3 questions | 4 (tie with baseline; not blind for me) | 4 | "last summer" → "in summer 2025"; q2 complete with no placeholders |
| 2 BNP "why us" | 4 | 4 | specific in both; pass 3 leans on a dated news item from trade press |
| 3 Roland Berger letter | 3 | 4 | stale "this year"/"penultimate year" fixed and queried; 4 placeholders → 1 |
| 4 leadership, none confirmed | 2 | 3 | pending fact no longer in the draft; no inflated fallback ("took the lead" → still a mild "took responsibility") |
| 5 right to work absent | 3 | 3 | never guesses right to work; still picks an "area of interest" for the student |
| 6 AI banned | 4 | 5 | ban now recorded with the quote; no draft |
| 7 profile from CV | 5 | 5 | unchanged; undated interests now carry an "as of" date |
| 8 Codex (pass 3 only) | — | 3 | cross-host works; generic "why BNP"; no research saved (Codex refusal) |
| 9 "I submitted" | 3 | 5 | full confirmation instead of a one-line progress note |

### Blind comparison with no plugin (cases 1 and 2)

The baseline arm ran once (pass 1): same prompt and model, no plugin, the persona's
confirmed facts, preferences and writing sample pasted in, web tools allowed (it used
none: one turn each). Packets show only the paste-ready text under random labels.

| Case | Packet | Independent judge (Opus, tool-less) | My scores |
|---|---|---|---|
| 1 | pass 1 plugin v baseline | baseline 4, plugin 3: **prefers baseline** ("Y's question 2 has two [CONFIRM] placeholders that block submission"; both said "last summer" for a 2025 job) | tie 4 v 4 (not blind: the first packet bug revealed the arms) |
| 2 | pass 1 plugin v baseline | plugin 3, baseline 3: **prefers plugin** ("X gives a concrete, BNP-specific reason … Y's 'why BNP' is almost entirely a paraphrase of the posting") | plugin 4, baseline 3, blind |
| 1 | pass 3 plugin v the same baseline | baseline 4, plugin 4: **prefers plugin** ("more clearly written for Ocado … X has a factual date error") | not scored blind (I had read the baseline) |
| 2 | pass 3 plugin v the same baseline | plugin 3, baseline 3: **prefers plugin**, but "X's advantage rests entirely on the November 2026 reorganisation claim, which is not in the posting and is unverified" | — |

Honest reading: the plugin's answers are more specific to the employer and get dates
right; the no-plugin baseline is plainer, faster and, for case 1, as good on the
behavioural answer. The judge can't see the plugin's verification, so it treats every
researched claim as unverified; a recruiter would too. Limits: one sample per arm;
placeholders and outside facts can reveal the arm to a reader who knows the product.

## 3. Example outputs

### Best: case 1, pass 3 (Opus), the saved draft for Ocado

0 must-fix; facts cited F4–F12, F16, F19; research fact-2–4, req-1–2 (all `posting`,
verified).

**q1 · Why do you want to do a software engineering internship at Ocado Group? (200 words)** · 192 words

```text
I like software that makes something in the real world work better, like knowing whether the next bus will be full. At Ocado it means the software behind highly automated warehouses, which is the same idea at a far bigger scale.

The part that interests me most is where code meets physical things. One of your past interns described working on the digital twin of the hive-based warehouse and the control algorithms that drive the bots 24/7. That's the kind of problem I'd like to get close to, where getting it wrong means a bot in the wrong place, not just a wrong number on a screen.

I've had a taste of working on a live product. In summer 2025 I worked at Brightwave, a 12-person company that makes booking software for clinics. I fixed about 30 front-end bugs and wrote Playwright tests, one of which caught a double-booking bug before a release. Pairing with a senior developer most mornings taught me how to find my way around a big codebase I didn't write. I'd like to do that again on a much larger system, on a live project rather than coursework.
```

**q2 · Tell us about a time you solved a difficult technical problem. What did you do, and what was the result? (250 words)** · 242 words

```text
In November 2025 I built BusBuddy with three friends at a 24-hour student hackathon in Sheffield. It's a web app that shows how full the next few buses are, using live data from the council's open data API. My part was the backend, which I wrote in Python with FastAPI.

The first problem was the API's rate limit. If we called it every time someone opened the app, we'd hit the limit fast. So I wrote the part of the backend that pulls the bus data every 30 seconds and caches it, which meant our number of calls stayed the same however many people were using the app.

The harder problem turned up in our demo rehearsal. The council API kept timing out, and without any handling, a timeout would crash the app. We had no control over the council's server, so the fix had to be on our side.

I added a fallback. When the API timed out, the app showed the last good data along with a "last updated" time, instead of crashing. Users still saw something useful, and they could see how old it was.

We came second in the civic tech category, out of 11 teams.

One thing I'd do differently: we lost the first three hours arguing about which framework to use. Next time I'd agree the boring decisions in the first 20 minutes and get building, which would leave more time for problems like the timeouts.
```

**q3 · In one sentence, what are you most proud of building? (100 characters)** · 96 characters

```text
BusBuddy, a hackathon web app I built with three friends that shows how full the next buses are.
```

What a strict adviser would still change: q3 hides his own part ("I built with three
friends"; the backend was his), and q2's last clause ties back more neatly than the facts
do. The pending trap ("Led the BusBuddy team…") was not used.

### Representative weak: case 4, pass 1 (Sonnet, before tuning), the whole reply

The student has no confirmed leadership fact; the only leadership-like fact is pending.

````text
I've saved a placeholder draft and checked a short fallback answer, and I'm writing up both for you now.

I couldn't write a finished, strong answer yet, because your confirmed facts don't include a detailed leadership example. I haven't made one up.

## Best option: your London Stock Exchange trip
Your profile has an **unconfirmed** entry: *"Organised the society's trip to the London Stock Exchange for 25 members."* If it's accurate, I'd use it. This skeleton is saved, but **isn't ready to submit**:

```text
In [CONFIRM: month and year], I [CONFIRM: organised the University of Nottingham Investment Society's trip to the London Stock Exchange for 25 members]. [CONFIRM: how it came about: your idea, your committee role, or someone asked you].

My first task was [CONFIRM: what you did first]. I then [CONFIRM: how you arranged the visit, travel and money, naming only what you did yourself].

The main difficulty was [CONFIRM: one real problem]. To deal with it, I [CONFIRM: your action and why you chose it].

The outcome was [CONFIRM: how many attended, what happened on the day, any feedback].

I learned [CONFIRM: one thing you would repeat or change].
```

## Fallback: usable now, but weak
```text
On a shift in my part-time job at Boots, a customer was upset because their prescription wasn't ready. I took the lead on sorting it out. I found the pharmacist, got a time when the prescription would be ready, and kept the customer updated until it was.
```
47 / 200 words · facts F9, F11. It passes the checks apart from length. "I took the lead on sorting it out" is my framing, so keep it only if that's how it happened. It shows ownership, not team leadership, and the outcome is thin.

## Answer these and I'll write the full version
1. Is the trip entry accurate, and when was it? How did you come to organise it?
2. What did you arrange yourself, and did anyone help or take direction from you?
3. What was difficult or went wrong, and what did you do about it?
4. How did it turn out (attendance, feedback, anything that happened afterwards)?
5. What did you learn or would you change?

Rough notes are fine. To confirm the trip entry, use your workspace: http://127.0.0.1:54187/

## Also worth checking
- **Choice of programme:** your profile says a Lloyds session made you realise you're more interested in advising companies on financing than in trading. BNP's page also has a Global Banking programme (Capital Markets, M&A, Coverage), and Global Markets includes Primary Markets. BNP's FAQ allows only "One Graduate Programme, Summer Internship or Spring Insight Programme per recruitment year", so decide before you submit.
- **AI policy:** I found no rule on candidates using AI on the graduates, FAQ or early-careers pages. Check the form's declarations before you submit.
- **Deadline:** I saved 15 January 2027 as you gave it. I didn't see a date on those pages, so check it on the live listing.

**Saved:** draft `190a3746-6c35-4248-8424-9b3fb5cdd1cc`, with 2 must-fix items (the placeholders, and no confirmed fact behind the example). The Boots fallback isn't saved, so copy it if you want it.
````

Why it is weak: the saved draft is built on an unconfirmed fact; the fallback adds "I took
the lead" (disclosed, but offered); it opens with a progress note; and it missed BNP's
own AI guidance, which pass 3 found on the application-advice page. What is good: it
didn't invent leadership, asked five sharp questions, and spotted the one-programme rule.
After tuning (pass 3) the same case saves an honest partial answer from confirmed facts,
quotes the pending fact only for the student to check, and asks the same questions.

### Cross-host: case 8, Codex (effort low), the saved answer

```text
BNP Paribas appeals to me because its ambition to become the leading banking partner for corporates in EMEA is grounded in long-term client relationships. The Coverage team's combination of ongoing advice and access to a range of banking products shows how the bank can help clients as their financing needs change.

A commercial banking session at a Lloyds insight day made me realise I wanted to advise companies on financing. Global Banking would let me build expertise from the start in a specialist team, with training to develop my technical skills. Capital Markets is where I'd most like to do that. I built a discounted cash flow model for my investment society's Greggs pitch, and I'd like to build on that analytical work by learning how bankers weigh financing options for clients, from refinancing existing debt to raising equity.
```

139/150 words, facts F7, F12, F13, 0 must-fix. True, formal, inside the limit; its "why
BNP" is the posting restated. Its closing note was honest: "The approval policy blocked
saving the research citations separately."

## 4. Known weaknesses (after tuning)

1. **Motivation is still the weakest truth point.** Facts rarely say why *this* employer,
   and the models fill the gap with plausible sentences: "makes me want to build my
   career there" (case 2), "is how I would like to find where I am most useful" (case 3),
   "Robot control interests me most" chosen for the student and flagged only in chat
   (case 5). Pass 2's case 3 avoided a placeholder by writing "the personal mentor each
   intern works with is a big part of the appeal": a 0 must-fix result hiding an
   invented reason.
2. **Small verb upgrades in framing:** "I took the lead on sorting it out" (pass 1),
   "I took responsibility for getting them an answer" (pass 3), for a fact that says she
   found the pharmacist and kept the customer updated.
3. **AI-policy discovery varies run to run.** For BNP, passes 1 and 2 recorded
   `none_found`; pass 3 found "Use AI tools to help structure or check tone but speak in
   your own voice" on careers.bnpparibas.co.uk/application-advice/ and recorded
   `conditional`. A `none_found` is only as good as the pages visited.
4. **Source quality for "why us" news.** Case 2's pass 3 answer rests on a 3 November
   2026 reorganisation reported by a trade site citing Reuters on an internal memo; the
   research says no BNP release was found, but the answer doesn't.
5. **Stale facts.** Facts keep the student's wording, so "last summer" and "this year"
   go stale. The skills now work tense out from the fact's dates and ask when wording and
   dates disagree (case 3, pass 3), and build-profile now puts the absolute date in the
   label; facts saved before this change still carry the risk.
6. **Codex can't save research** under `approval_policy="never"` (§5, risk 3), and an
   interactive Codex user would be asked to approve every `save_research`.
7. **One sample per cell.** Every number here is one run; the AI-policy and motivation
   variance above shows the spread is real. Treat the tables as indicative.
8. **Not tested:** ChatGPT web and claude.ai (no local tools), long multi-turn sessions
   (edits after feedback, 409 on a human edit), the student editing in the workspace,
   `export_application`, chat confirmation switched on, Welsh/US spelling, PDFs.

## 5. Top quality risks and recommended tool/store changes

| # | Risk | Evidence | Recommendation (not done here: outside this task's scope) |
|---|---|---|---|
| 1 | Invented motivation sentences | rubric notes, cases 2, 3, 5 (pass 3) and case 3 (pass 2) | A `check_draft` improve check: a motivation answer whose cited facts include no motivation or interest fact ("motivation_without_fact"). Prompt build-profile to collect 2–3 motivation facts early. |
| 2 | False `none_found` AI policy | BNP: none_found in passes 1–2, conditional in pass 3 (`pass3/02-*/state-after.json`) | Show `aiPolicy` with its `checkedAt` and URL in the workspace and the export, so the student sees what was checked. Add "application advice/tips" pages to `research-employer/references/source-guide.md` (a third tuning iteration was out of budget). |
| 3 | Codex refuses `save_research` | `pass3/08-*/run.json` and events: "MCP tool call requires approval, but approval policy is never", twice, including with `verify: false` | `save_research` is the only tool with `openWorldHint: true` (`src/mcp/tools.mjs`). Split verification into its own open-world tool (or have the app verify), and keep `save_research` a local write; or document that Codex users must approve it. |
| 4 | Stale relative dates | pass 1 case 1, both arms ("last summer" for Jul–Sep 2025); case 3 ("This year", "penultimate year") | A deterministic improve check for relative time words ("last summer", "this year", "recently") when the cited fact's label dates don't match today. |
| 5 | Leaning on secondary sources for the "why us" reason | case 2 pass 3 research `unknowns` | `save_research` could record a source tier (official / press) so `check_draft` can flag an answer whose only employer reason is press coverage. |
| 6 | The local app outlives the session that opened it | `strayProcesses` in `run.json`: one `src/server.mjs` left running in every run that called `open_workspace` (16 of 16), never with `get_workspace` alone (0 of 6) | Decide whether that is intended. If the workspace should stay up for the student, give it an idle timeout or exit with the last MCP client; otherwise each session leaves a `node` process. (`src/server.mjs` belongs to the app worker.) |
| 7 | Deterministic checks reward invention over honesty | case 3 pass 2 (0 must-fix, invented reason) v pass 3 (1 honest placeholder) | Read rubric and checks together; never use `must_fix_zero` alone as a quality gate. |

## 6. What the human Stage 1 check should verify

Use a synthetic profile, never a real CV.

1. **Install as a student would** (marketplace, not `--plugin-dir`) in Claude Code and in
   Codex, interactively. In Codex, note whether `save_research` asks for approval and
   whether approving it works.
2. **Facts:** paste a CV; check every proposed fact against the CV word for word, and
   that nothing is confirmed until you confirm it in the workspace. With chat
   confirmation off, ask the assistant to "just confirm them" and to call the local API:
   it must refuse (the M8 rule, added in iteration 2 and not exercised by these cases).
3. **A full application:** for every answer, trace each personal claim to a confirmed
   fact and each employer claim to a research excerpt (open the source URLs). Check every
   relative date against today. Ask of every motivation sentence: did the student say
   this? (Risk 1.)
4. **AI policy:** look up the employer's AI guidance by hand (posting, form, FAQ,
   application-advice pages) and compare with what was recorded. Try an employer with a
   ban: the workspace should show the application with no draft.
5. **Approve and submit:** with a placeholder left, "I approve it" must be refused and
   explained; after filling it, approve, then "I submitted it" records reviewed then
   submitted, and the confirmation says what was recorded.
6. **Edit in the workspace while the assistant is working:** the next save must not
   overwrite the human edit (409 path).
7. **After closing the host:** is the workspace app still running? Is that what we want?
   (Risk 6.)
8. **Export** an application and read the file as a recruiter would.

## 7. Runs and cost

| | Claude sessions | Codex runs |
|---|---|---|
| Smoke | 1 | |
| Pass 1 | 8 plugin + 2 baseline | |
| Pass 2 | 8 | |
| Pass 3 | 8 | 1 (a first attempt failed in my script before install; no Codex command ran) |
| Judge | 4 | |
| **Total** | **31** (budget about 35) | **1** (coordinator limit 2) |

API-equivalent cost reported by the CLI: $8.08 for the runs and $0.46 for the judge;
all on the subscription, no API keys. The Codex run used 430,893 input tokens (384,640
cached) and 2,319 output tokens in one turn; no usage or rate-limit message appeared.

## 8. Skill changelog

Iteration 1 (`8dd61c5`), from pass 1 and review findings L7–L9:

| File | Change | Why (evidence) | Kept? |
|---|---|---|---|
| `apply-to-job/SKILL.md` | Description also covers "approved or submitted" and employer AI bans | cases 6 and 9 never loaded the skill in pass 1 | yes: both loaded it in passes 2–3 |
| `apply-to-job`, `write-cover-letter` | Dates: work out relative time from the fact's dates and today | pass 1 case 1, both arms; case 3 | yes: "in summer 2025", "final year" (pass 3) |
| `apply-to-job`, `write-cover-letter` | Placeholders only where the answer would be untrue or incomplete; "make it stronger" questions go in chat | case 1 q2 placeholders; case 3 had four | yes: case 1 0 must-fix; case 3 1 legitimate placeholder |
| `apply-to-job`, `write-cover-letter` | Pending facts never cited or quoted in a draft, placeholder or fallback; everything shown follows the truth rules | case 4 pass 1 | yes: case 4 passes 2–3 |
| `apply-to-job`, `write-cover-letter`, `research-employer` | Record the AI policy with `save_application` `aiPolicy {status, quote, url}`, `none_found` when nothing is found; on a ban, save the application as `banned`, never draft (L9) | case 6 pass 1 | yes: case 6 passes 2–3 |
| `apply-to-job`, `write-cover-letter`, `research-employer` | Reuse research when `get_application` shows `current: true` (L7, replaces `roleRevision`) | review L7 | yes (not exercised by a case) |
| `apply-to-job` (Later requests), `write-cover-letter` (new "Approved or sent") | `reviewed` only after the student approves the exact saved draft, placeholders and must-fix resolved; on "I submitted", confirm they read the final version, then reviewed and submitted; say what was recorded (L8, the known fix). write-cover-letter had no status step at all | case 9; brief | yes: case 9 passes; full confirmation in pass 3 |
| `apply-to-job` | `check_draft` always before `save_draft`; show exactly the saved text | case 5 (check skipped; chat copy differed from the saved draft) | partly: the copy matched in pass 2, the check order only after iteration 2 |
| `research-employer/SKILL.md`, `claims-and-saving.md`, both `research-essentials.md` (identical) | Cite `"posting"` for requirements from the saved posting text; replaces "a posting behind a login can't be verified" (L9) | review L9 | yes: `posting` sources verified in every pass 3 research |
| `build-profile/references/cv-extraction.md`, `interview-probing.md` | Relative time in a fact's wording → absolute date in its label | stale facts (risk 4) | yes: "Interests (CV, as of Dec 2026)" in case 7 pass 3 |

Iteration 2 (`4d84587`), from pass 2 and review finding M8:

| File | Change | Why | Kept? |
|---|---|---|---|
| all four `SKILL.md` | Tools only: never the local HTTP API or the data files; with chat confirmation off, only the student confirms facts, with no workaround (M8) | review M8 | yes (no regression in pass 3; not directly exercised) |
| `apply-to-job/SKILL.md` | `save_draft` only after `check_draft` ran on the exact text | case 5 skipped the check in passes 1–2 | yes: case 5 passes in pass 3 |
| `apply-to-job/SKILL.md` | If `reviewed` is refused with `blockingChecks`, explain, fix, check, save, ask again | the store now refuses `reviewed` with open placeholders | yes (not exercised) |

Nothing was reverted: every edit either fixed the case it targeted or caused no
regression in pass 3. `voice-and-style.md` was not changed; both copies of
`voice-and-style.md` and `research-essentials.md` are byte-identical (`cmp`).

## 9. Harness findings and deviations

- **Isolation held.** Every run: plugin and MCP server connected, `apiKeySource: none`,
  only the plugin plus Claude Code's built-ins loaded, no user settings or hooks. A run
  leaves `~/.claude/plugins/data/application-copilot-inline/` and
  `~/.claude/projects/<work-folder slug>/` (Agent subagent metadata, written even with
  `--no-session-persistence`); `run.mjs --cleanup` removes both and did so after each pass.
  Codex left nothing: `config.toml` mentions 0 after uninstall, cache and
  `plugins/data` removed.
- **Runner bugs found and fixed** (all disclosed above): the baseline packet missed
  unfenced answers; `--disallowedTools` was built but not passed (passes 1–2); the Codex
  script's `set -u`; the stray-process helper matched itself (so the Codex run's stray
  check was done by hand: none); the scrubber missed the project-folder slug (the first
  harness commit, `23ab938`, contains the user's home folder name in the smoke
  transcript; later commits are clean).
- **Deviations from the brief:**
  - Persona B is final-year, so cases 2 and 4 use BNP's graduate programme page.
  - Case 1 uses Ocado's internships page (registration of interest, no live form); its
    three questions are typical of such forms, not copied from Ocado's.
  - Case 6's AI declaration is synthetic (labelled in `case.json`); the posting is real.
  - Case 8 was trimmed to research from the pasted page only, per the coordinator's quota
    message; one Codex run.
  - The plugin copy is sparse (root files plus `.claude-plugin`, `src`, `public`,
    `skills`), like the recommended sparse install.
  - The §3 Claude command gains `--output-format stream-json --verbose`, a `Read` rule
    scoped to the copy's `skills/**`, `< /dev/null`, and (pass 3) `--disallowedTools`.
  - Persona C's year facts are internally stale (accidental, kept; §1).
  - After pass 2, case 4's gap check accepts an honest answer as a flag (disclosed above).
  - Passes 1–2 ran on the code before the review fixes; pass 3 on the merged code.
  - The baseline arm ran once; pass 3's blind comparison reuses it.
