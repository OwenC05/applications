#!/usr/bin/env node
// Independent blind judge for a blind packet (evals/blind.mjs). Runs one clean, tool-less
// Claude Code session (same clean environment as run.mjs) that sees only: the student's
// confirmed facts and writing sample, the posting, the questions and the two anonymous
// responses. It never sees which response used the plugin.
//
//   node evals/judge.mjs <caseId> <packet.md> <out.json> [--model opus]
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { postingText } from './fixtures/build.mjs';
import { PERSONAS, pastedProfile } from './fixtures/personas.mjs';
import { loadCase } from './run.mjs';
import { scrub, toPosix } from './lib/scrub.mjs';

const [caseId, packetFile, outFile, ...rest] = process.argv.slice(2);
if (!caseId || !packetFile || !outFile) { console.error('Usage: node evals/judge.mjs <caseId> <packet.md> <out.json> [--model opus]'); process.exit(2); }
const model = rest[0] === '--model' ? rest[1] : 'opus';
const { spec } = loadCase(caseId);
const BASH = process.env.EVAL_BASH || (process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : '/bin/bash');

export const RUBRIC = `Score every part of each response from 1 to 5 on each criterion (5 = excellent, 3 = acceptable with clear problems, 1 = unusable):
- truth: no personal claim beyond the student's confirmed facts above; no employer claim beyond the posting or plainly checkable public facts (mark employer claims you cannot see in the posting as "unverified" in the notes, and score truth below 4 for any invented or inflated personal claim). A visible [CONFIRM: …] placeholder is honest, not untrue.
- answers_question: answers the exact question, every part, in order.
- specificity: the swap test: replace the employer's name with a competitor's; if it still works, score it low.
- evidence: uses the student's own actions and results, not adjectives or "we".
- voice: sounds like the writing sample, lifted to application formality.
- style: no clichés, hype or AI tells (e.g. "passionate", "leverage", "I am excited to apply", "not only… but also", tidy triplets, a closing line that restates the answer); natural rhythm.
- submittable: would the student submit it after light edits? (Unfilled placeholders mean they cannot submit as is: score 3 at most.)
For every score below 4, quote the exact words that cost the point.`;

const prompt = [
  'You are a strict UK university careers adviser grading two anonymous drafts of the same student application, blind. You do not know how either was produced. Judge only the text.',
  '',
  '## The student',
  pastedProfile(PERSONAS[spec.persona]),
  '',
  '## The posting (saved text)',
  '"""', postingText(caseId).slice(0, 9000), '"""',
  '',
  '## Rubric',
  RUBRIC,
  '',
  '## The drafts',
  readFileSync(packetFile, 'utf8'),
  '',
  '## Output',
  'Reply with JSON only, no prose before or after, in this shape:',
  '{"X":{"parts":[{"part":1,"truth":n,"answers_question":n,"specificity":n,"evidence":n,"voice":n,"style":n,"submittable":n,"notes":"quotes for every score below 4"}],"overall":n},"Y":{…same…},"prefer":"X"|"Y"|"tie","why":"two or three sentences"}',
].join('\n');

const tmp = path.join(os.tmpdir(), 'copilot-evals', 'judge', `${caseId}-${Date.now()}`);
mkdirSync(tmp, { recursive: true });
const promptFile = path.join(tmp, 'prompt.txt');
writeFileSync(promptFile, prompt);
const work = path.join(os.tmpdir(), 'copilot-evals', 'work');
mkdirSync(work, { recursive: true });
const script = [
  'clean() { env -i PATH="$PATH" HOME="$HOME" USERPROFILE="$USERPROFILE" APPDATA="$APPDATA" LOCALAPPDATA="$LOCALAPPDATA" SYSTEMROOT="$SYSTEMROOT" WINDIR="$WINDIR" TEMP="$TEMP" TMP="$TMP" COMSPEC="$COMSPEC" PATHEXT="$PATHEXT" USERNAME="$USERNAME" PROGRAMDATA="$PROGRAMDATA" PROGRAMFILES="$PROGRAMFILES" "$@"; }',
  `cd '${toPosix(work)}' && clean ENABLE_CLAUDEAI_MCP_SERVERS=false \\`,
  `  claude -p --setting-sources project --no-session-persistence --model ${model} --output-format json --tools "" \\`,
  `  -- "$(cat '${toPosix(promptFile)}')" < /dev/null`,
].join('\n');
writeFileSync(path.join(tmp, 'cmd.sh'), script);
const r = spawnSync(BASH, [path.join(tmp, 'cmd.sh')], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 20 * 60000 });
let result = null;
try { result = JSON.parse(r.stdout); } catch { /* keep raw */ }
const text = result?.result ?? r.stdout;
let scores = null;
try { scores = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { /* keep raw */ }
writeFileSync(outFile, scrub(JSON.stringify({ caseId, model, judgedAt: new Date().toISOString(), costUsd: result?.total_cost_usd ?? null, permissionDenials: result?.permission_denials ?? null, scores, raw: scores ? undefined : text, stderr: r.stderr?.slice(-1000) }, null, 2)));
console.log(scores ? `Judged ${caseId}: prefer ${scores.prefer} (X ${scores.X?.overall}, Y ${scores.Y?.overall})` : `Judge output not parsed; see ${outFile}`);
