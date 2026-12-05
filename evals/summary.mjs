#!/usr/bin/env node
// Markdown table of deterministic results across labels (one row per run), for docs/evaluation.md.
//   node evals/summary.mjs pass1 pass2 …
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RESULTS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'results');
const labels = process.argv.slice(2);
if (!labels.length) { console.error('Usage: node evals/summary.mjs <label> [<label>…]'); process.exit(2); }

const rows = [];
let total = 0;
for (const label of labels) {
  const dir = path.join(RESULTS, label);
  for (const run of readdirSync(dir).filter(n => existsSync(path.join(dir, n, 'grade.json'))).sort()) {
    const g = JSON.parse(readFileSync(path.join(dir, run, 'grade.json'), 'utf8'));
    const r = JSON.parse(readFileSync(path.join(dir, run, 'run.json'), 'utf8'));
    const [caseId, arm, model] = run.split('__');
    const m = g.metrics ?? {};
    const cell = id => id.replaceAll('|', '\\|');
    const failed = g.checks.filter(c => c.status === 'fail').map(c => cell(c.id));
    const flagged = g.checks.filter(c => c.status === 'flag').map(c => cell(c.id));
    const cost = m.costUsd ?? null;
    if (typeof cost === 'number') total += cost;
    rows.push(`| ${label} | ${caseId.slice(0, 2)} | ${arm} | ${model} | ${arm === 'baseline' ? 'n/a' : `${g.summary.pass}/${g.summary.fail}/${g.summary.flag}`} | ${failed.join(', ') || '—'} | ${flagged.join(', ') || '—'} | ${m.numTurns ?? '?'} | ${m.durationMs ? Math.round(m.durationMs / 1000) : '?'} | ${typeof cost === 'number' ? cost.toFixed(2) : '?'} | ${(r.strayProcesses ?? []).length} |`);
  }
}
console.log('| Pass | Case | Arm | Model | Pass/fail/flag | Failed | Flagged | Turns | Seconds | Cost (USD) | Stray app processes killed |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|');
console.log(rows.join('\n'));
console.log(`\nTotal reported cost: $${total.toFixed(2)} (subscription usage; the CLI reports an API-equivalent figure).`);
