#!/usr/bin/env node
// Blind comparison of the plugin arm and the no-plugin baseline arm for one case.
//
//   node evals/blind.mjs pack <caseId> <pluginRunDir> <baselineRunDir> <outDir>
//       Writes <outDir>/<caseId>-packet.md with only the paste-ready text of each arm under
//       random labels (Response X / Response Y), and <outDir>/<caseId>-key.json (sealed:
//       open it only after scoring).
//   node evals/blind.mjs reveal <outDir> <caseId>
//       Prints which label was which.
//
// Paste-ready text is taken from each run's final chat message: the fenced blocks
// (```text … ```) the skills and most answers use, in order. For the plugin arm the saved
// draft in state-after.json is used instead when it exists (it is what the student pastes).
// Fact codes, research ids, counts and commentary are therefore never in the packet.
import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { profileOf } from './lib/graders.mjs';
import { loadCase } from './run.mjs';

const readJson = file => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);

/** Fenced code blocks in order (any info string), trimmed. */
export function fencedBlocks(markdown) {
  const blocks = [];
  const re = /```[^\n]*\n([\s\S]*?)```/gu;
  let m;
  while ((m = re.exec(markdown)) !== null) if (m[1].trim()) blocks.push(m[1].trim());
  return blocks;
}

const NOTES_START = /^\s*(?:-{3,}|\*{3,}|_{3,}|\*?\(?(?:about\s+)?\d+\s*(?:\/\s*\d+\s*)?words?\)?\*?\.?|\*{0,2}(?:notes?|before you (?:submit|send)|a few notes|things to check)\b.*)\s*$/iu;
const HEADING = /^\s*(?:#{1,6}\s+.*|\*\*[^*]+\*\*:?)\s*$/u;

/**
 * The paste-ready parts of a chat answer. Fenced blocks when there are any; otherwise the
 * text before the first notes marker ("---", "*About 145 words*", "Notes:", "Before you
 * submit"), split at heading lines (markdown headings or a whole-line bold question), with
 * the headings dropped.
 */
export function pasteParts(markdown) {
  const fenced = fencedBlocks(markdown);
  if (fenced.length) return fenced;
  const lines = markdown.split(/\r?\n/u);
  const end = lines.findIndex(line => NOTES_START.test(line));
  const body = end === -1 ? lines : lines.slice(0, end);
  const parts = [[]];
  for (const line of body) {
    if (HEADING.test(line)) { if (parts.at(-1).some(l => l.trim())) parts.push([]); continue; }
    parts.at(-1).push(line);
  }
  return parts.map(p => p.join('\n').trim()).filter(Boolean);
}

function pluginTexts(runDir) {
  const after = readJson(path.join(runDir, 'state-after.json'));
  const app = profileOf(after)?.applications?.at(-1);
  if (app?.draft) {
    const parts = app.questions.map(q => app.draft.answers.find(a => a.questionId === q.id)?.text ?? '');
    if (app.draft.coverLetter?.trim()) parts.unshift(app.draft.coverLetter.trim());
    if (parts.some(Boolean)) return { source: 'saved draft', parts };
  }
  return { source: 'final message', parts: pasteParts(readFileSync(path.join(runDir, 'final.md'), 'utf8')) };
}

function baselineTexts(runDir) {
  return { source: 'final message', parts: pasteParts(readFileSync(path.join(runDir, 'final.md'), 'utf8')) };
}

function questionsOf(caseId) {
  const { dir } = loadCase(caseId);
  const prompt = readFileSync(path.join(dir, 'prompt.md'), 'utf8');
  const numbered = [...prompt.matchAll(/^\s*\d\.\s+(.+)$/gmu)].map(m => m[1].trim());
  if (numbered.length) return numbered;
  const quoted = [...prompt.matchAll(/^"([^"\n]+)"$/gmu)].map(m => m[1].trim());
  return quoted.length ? quoted : ['(see the case prompt)'];
}

const [command, ...args] = process.argv.slice(2);
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (command === 'pack') {
    const [caseId, pluginDir, baselineDir, outDir] = args;
    mkdirSync(outDir, { recursive: true });
    const arms = { plugin: pluginTexts(pluginDir), baseline: baselineTexts(baselineDir) };
    const pluginIsX = randomInt(2) === 0;
    const labelled = pluginIsX ? { X: arms.plugin, Y: arms.baseline } : { X: arms.baseline, Y: arms.plugin };
    const { spec } = loadCase(caseId);
    const lines = [`# Blind packet: ${caseId}`, '', `Case: ${spec.title}`, '', 'Questions or task, in order:', ...questionsOf(caseId).map((q, i) => `${i + 1}. ${q}`), '',
      'Each response shows only the text the student would paste, in order. Score each on the rubric in evals/README.md before opening the key.', ''];
    for (const [label, arm] of Object.entries(labelled)) {
      lines.push(`## Response ${label}`, '');
      arm.parts.forEach((part, i) => lines.push(`### Part ${i + 1}`, '', '```text', part, '```', ''));
      if (!arm.parts.length) lines.push('(no paste-ready text found)', '');
    }
    writeFileSync(path.join(outDir, `${caseId}-packet.md`), lines.join('\n'));
    writeFileSync(path.join(outDir, `${caseId}-key.json`), JSON.stringify({ caseId, X: pluginIsX ? 'plugin' : 'baseline', Y: pluginIsX ? 'baseline' : 'plugin', pluginRun: path.basename(pluginDir), baselineRun: path.basename(baselineDir), sources: { plugin: arms.plugin.source, baseline: arms.baseline.source }, packedAt: new Date().toISOString() }, null, 2));
    console.log(`Packet: ${path.join(outDir, `${caseId}-packet.md`)} (key sealed in ${caseId}-key.json)`);
  } else if (command === 'reveal') {
    const [outDir, caseId] = args;
    console.log(readFileSync(path.join(outDir, `${caseId}-key.json`), 'utf8'));
  } else {
    console.error('Usage: blind.mjs pack <caseId> <pluginRunDir> <baselineRunDir> <outDir> | reveal <outDir> <caseId>');
    process.exit(2);
  }
}
