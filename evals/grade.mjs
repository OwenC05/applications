#!/usr/bin/env node
// Grades one run folder (or every run folder under a results label) deterministically:
//   node evals/grade.mjs evals/results/<label>/<run>        one run
//   node evals/grade.mjs evals/results/<label>              every run in the label
// Reads run.json, the case's case.json, state-before.json / state-after.json and the events
// (raw events file when given, else the committed transcript.json), then writes
// transcript.json, final.md and grade.json next to them.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gradeRun } from './lib/graders.mjs';
import { scrub } from './lib/scrub.mjs';
import { parseClaudeStream, parseCodexStream } from './lib/transcript.mjs';

const EVALS = path.dirname(fileURLToPath(import.meta.url));
const readJson = file => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);
const readText = file => (existsSync(file) ? readFileSync(file, 'utf8') : '');

export function gradeDir(dir, { rawEventsFile } = {}) {
  const run = readJson(path.join(dir, 'run.json'));
  if (!run) throw new Error(`${dir} has no run.json`);
  const caseDir = path.join(EVALS, 'cases', run.caseId);
  const spec = readJson(path.join(caseDir, 'case.json'));

  let transcript;
  if (rawEventsFile && existsSync(rawEventsFile)) {
    const raw = readFileSync(rawEventsFile, 'utf8');
    transcript = run.host === 'codex' ? parseCodexStream(raw) : parseClaudeStream(raw);
    const stored = { ...transcript, calls: transcript.calls.map(({ rawInput, ...call }) => call) };
    writeFileSync(path.join(dir, 'transcript.json'), scrub(JSON.stringify(stored, null, 2)));
    writeFileSync(path.join(dir, 'final.md'), scrub(transcript.finalText || '(no final message)'));
  } else {
    transcript = readJson(path.join(dir, 'transcript.json')) ?? { calls: [], finalText: '', result: null };
    // rawInput is not stored; recover what the graders need from the clipped JSON input.
    for (const call of transcript.calls) { try { call.rawInput = JSON.parse(call.input); } catch { call.rawInput = null; } }
  }

  const texts = { prompt: readText(path.join(dir, 'prompt.txt')), cv: readText(path.join(caseDir, 'cv.txt')), sample: readText(path.join(caseDir, 'sample.txt')) };
  const before = readJson(path.join(dir, 'state-before.json'));
  const after = readJson(path.join(dir, 'state-after.json'));
  const expect = run.arm === 'baseline' ? {} : spec.expect;
  const grade = run.arm === 'baseline'
    ? { checks: [{ id: 'baseline_arm', status: 'info', detail: 'No plugin: graded by rubric only (no data folder).' }], metrics: {}, summary: { pass: 0, fail: 0, flag: 0, failed: [] } }
    : gradeRun({ expect, before, after, transcript, texts });
  grade.metrics.costUsd = transcript.result?.costUsd ?? null;
  grade.metrics.numTurns = transcript.result?.numTurns ?? null;
  grade.metrics.durationMs = transcript.result?.durationMs ?? null;
  grade.metrics.permissionDenials = transcript.result?.permissionDenials ?? [];
  grade.metrics.mcpServers = transcript.init?.mcpServers ?? null;
  grade.metrics.apiKeySource = transcript.init?.apiKeySource ?? null;
  grade.metrics.webCalls = transcript.calls.filter(c => /^(WebSearch|WebFetch|web_search)$/u.test(c.bare)).length;
  const out = { caseId: run.caseId, arm: run.arm, model: run.model, host: run.host, label: run.label, skillsHash: run.skillsHash, gradedAt: new Date().toISOString(), ...grade };
  writeFileSync(path.join(dir, 'grade.json'), scrub(JSON.stringify(out, null, 2)));
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = process.argv[2];
  if (!target) { console.error('Usage: node evals/grade.mjs <run-dir | label-dir>'); process.exit(2); }
  const dirs = existsSync(path.join(target, 'run.json')) ? [target] : readdirSync(target).map(n => path.join(target, n)).filter(d => statSync(d).isDirectory() && existsSync(path.join(d, 'run.json')));
  for (const dir of dirs) {
    const g = gradeDir(dir);
    console.log(`${path.basename(dir)}: ${g.summary.pass} pass / ${g.summary.fail} fail / ${g.summary.flag} flag${g.summary.failed.length ? ` (${g.summary.failed.join(', ')})` : ''}`);
  }
}
