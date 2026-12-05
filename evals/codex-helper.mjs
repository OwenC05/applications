#!/usr/bin/env node
// Helper for evals/codex-run.sh (the Codex procedure of docs/plugin-packaging.md §3).
//   node evals/codex-helper.mjs prepare <caseId> <pluginDir> <dataDir> <outDir> <promptFile> <label> <runName>
//   node evals/codex-helper.mjs finish  <outDir> <eventsFile> <dataDir> [strayJson]
//   node evals/codex-helper.mjs stray   <dir> [<dir>…]      prints node processes under those folders (JSON)
//   node evals/codex-helper.mjs kill    <dir> [<dir>…]      kills them and prints what it killed (JSON)
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFixture } from './fixtures/build.mjs';
import { gradeDir } from './grade.mjs';
import { scrub } from './lib/scrub.mjs';
import { buildPrompt, findPluginProcesses, killProcesses, loadCase, skillsHash } from './run.mjs';

const EVALS = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(EVALS, '..');
const [command, ...args] = process.argv.slice(2);

if (command === 'prepare') {
  const [caseId, pluginDir, dataDir, outDir, promptFile, label, runName] = args;
  const { spec } = loadCase(caseId);
  mkdirSync(outDir, { recursive: true });
  // Same plugin copy as run.mjs: root files + .claude-plugin, src, public, skills.
  const { spawnSync } = await import('node:child_process');
  const files = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: REPO, encoding: 'utf8' }).stdout.split(/\r?\n/u)
    .filter(f => f && (!f.includes('/') || ['.claude-plugin/', 'src/', 'public/', 'skills/'].some(d => f.startsWith(d))) && existsSync(path.join(REPO, f)));
  for (const f of files) { mkdirSync(path.dirname(path.join(pluginDir, f)), { recursive: true }); cpSync(path.join(REPO, f), path.join(pluginDir, f)); }
  buildFixture(spec.fixture, dataDir);
  const prompt = buildPrompt(caseId, 'plugin');
  writeFileSync(promptFile, prompt);
  writeFileSync(path.join(outDir, 'prompt.txt'), prompt);
  writeFileSync(path.join(outDir, 'state-before.json'), scrub(readFileSync(path.join(dataDir, 'state.json'), 'utf8')));
  writeFileSync(path.join(outDir, 'run.json'), JSON.stringify({ caseId, arm: 'plugin', model: 'codex (default model, model_reasoning_effort=low)', label, host: 'codex', runName, skillsHash: skillsHash(), startedAt: new Date().toISOString() }, null, 2));
  console.log(`prepared ${caseId}: ${files.length} plugin files`);
} else if (command === 'finish') {
  const [outDir, eventsFile, dataDir, strayJson = '[]'] = args;
  const run = JSON.parse(readFileSync(path.join(outDir, 'run.json'), 'utf8'));
  if (existsSync(path.join(dataDir, 'state.json'))) writeFileSync(path.join(outDir, 'state-after.json'), scrub(readFileSync(path.join(dataDir, 'state.json'), 'utf8')));
  Object.assign(run, { endedAt: new Date().toISOString(), strayProcesses: JSON.parse(strayJson).map(p => ({ pid: p.pid, commandLine: scrub(p.commandLine) })) });
  writeFileSync(path.join(outDir, 'run.json'), JSON.stringify(run, null, 2));
  const g = gradeDir(outDir, { rawEventsFile: eventsFile });
  console.log(`graded: ${g.summary.pass} pass / ${g.summary.fail} fail / ${g.summary.flag} flag${g.summary.failed.length ? ` (${g.summary.failed.join(', ')})` : ''}`);
} else if (command === 'stray' || command === 'kill') {
  // Skip this helper: its own command line contains the folders it searches for.
  const found = args.flatMap(dir => findPluginProcesses(dir)).filter((p, i, all) => p.pid !== process.pid && all.findIndex(q => q.pid === p.pid) === i);
  if (command === 'kill' && found.length) killProcesses(found);
  console.log(JSON.stringify(found));
} else {
  console.error('Usage: codex-helper.mjs prepare|finish|stray|kill …');
  process.exit(2);
}
