// Eval cleanup removes only what the harness created (review L17). Everything here runs
// against a fake home folder in a temp directory; the real home is never read or written.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanupSideEffects, isHarnessProjectDir, projectSlug, recordSideEffectBaseline } from '../evals/run.mjs';
import { toPosix } from '../evals/lib/scrub.mjs';

const tempDir = t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'copilot-cleanup-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const touch = (file, text = '{}') => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };

test('isHarnessProjectDir matches only the exact slug of the work folder', () => {
  const work = 'C:\\Users\\student\\AppData\\Local\\Temp\\copilot-evals\\work';
  const slug = 'C--Users-student-AppData-Local-Temp-copilot-evals-work';
  assert.equal(projectSlug(work), slug);
  assert.equal(isHarnessProjectDir(slug, work), true);
  for (const name of [
    'C--Users-student-code-application-copilot-evals-site', // the reviewer's user project
    'C--Users-student-AppData-Local-Temp-copilot-evals-other',
    `${slug}-2`, `x${slug}`, slug.toLowerCase(), '',
  ]) assert.equal(isHarnessProjectDir(name, work), false, name);
  assert.equal(isHarnessProjectDir('-tmp-copilot-evals-work', '/tmp/copilot-evals/work'), true);
});

test('cleanupSideEffects removes the harness folders and keeps the reviewer\'s user projects', t => {
  const root = tempDir(t);
  const home = path.join(root, 'home');
  const work = path.join(root, 'tmp', 'copilot-evals', 'work');
  const baseFile = path.join(root, 'tmp', 'copilot-evals', 'side-effects-before.json');
  const projects = path.join(home, '.claude', 'projects');
  mkdirSync(projects, { recursive: true });
  recordSideEffectBaseline({ home, work, baseFile });

  const own = path.join(projects, projectSlug(work));
  touch(path.join(own, 'session-1', 'subagents', 'agent-a1b2.meta.json'));
  mkdirSync(path.join(own, 'memory'), { recursive: true });
  const inline = path.join(home, '.claude', 'plugins', 'data', 'application-copilot-inline');
  mkdirSync(inline, { recursive: true });
  const site = path.join(projects, 'C--Users-student-code-application-copilot-evals-site');
  mkdirSync(path.join(site, 'memory'), { recursive: true });
  const metaOnly = path.join(projects, 'C--Users-student-AppData-Local-Temp-copilot-evals-other');
  touch(path.join(metaOnly, 'session-9', 'subagents', 'agent-c3d4.meta.json'));
  const transcript = path.join(projects, 'C--Users-student-copilot-evals-notes');
  touch(path.join(transcript, 'session.jsonl'), '');

  const report = cleanupSideEffects({ home, work, baseFile });
  assert.equal(existsSync(own), false, 'own slug removed');
  assert.equal(existsSync(inline), false, 'inline plugin data removed');
  assert.equal(existsSync(path.join(site, 'memory')), true, 'user project with an empty memory/ kept');
  assert.equal(existsSync(path.join(metaOnly, 'session-9', 'subagents', 'agent-c3d4.meta.json')), true, 'user project holding only subagent metadata kept');
  assert.equal(existsSync(path.join(transcript, 'session.jsonl')), true);
  assert.deepEqual(report.sort(), [`removed ~/.claude/plugins/data/application-copilot-inline`, `removed ~/.claude/projects/${projectSlug(work)}`].sort());
});

test('cleanupSideEffects keeps its own folder when it holds anything else, or a link', t => {
  const root = tempDir(t);
  const home = path.join(root, 'home');
  const work = path.join(root, 'tmp', 'work');
  const baseFile = path.join(root, 'tmp', 'base.json');
  recordSideEffectBaseline({ home, work, baseFile });
  const own = path.join(home, '.claude', 'projects', projectSlug(work));

  touch(path.join(own, 'session.jsonl'), '');
  assert.deepEqual(cleanupSideEffects({ home, work, baseFile }), [`KEPT ~/.claude/projects/${projectSlug(work)}: not empty`]);
  rmSync(path.join(own, 'session.jsonl'));

  // A junction (Windows) or symlink to an empty user folder: the link keeps the folder.
  const target = path.join(root, 'user-folder');
  mkdirSync(target);
  symlinkSync(target, path.join(own, 'link'), 'junction');
  assert.deepEqual(cleanupSideEffects({ home, work, baseFile }), [`KEPT ~/.claude/projects/${projectSlug(work)}: not empty`]);
  assert.equal(existsSync(target), true);
});

test('cleanupSideEffects leaves its own folder alone if it existed before the first run', t => {
  const root = tempDir(t);
  const home = path.join(root, 'home');
  const work = path.join(root, 'tmp', 'work');
  const baseFile = path.join(root, 'tmp', 'base.json');
  const own = path.join(home, '.claude', 'projects', projectSlug(work));
  mkdirSync(path.join(own, 'memory'), { recursive: true });
  recordSideEffectBaseline({ home, work, baseFile });
  assert.deepEqual(cleanupSideEffects({ home, work, baseFile }), []);
  assert.equal(existsSync(own), true);
});

// --- Codex: evals/lib/codex-cleanup.sh, sourced by evals/codex-run.sh ---

const BASH = process.env.EVAL_BASH || (process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : '/bin/bash');
const LIB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'evals', 'lib', 'codex-cleanup.sh');
const noBash = existsSync(BASH) ? false : `no bash at ${BASH}`;
const bash = (home, body) => {
  const r = spawnSync(BASH, ['-c', `. "$LIB"\n${body}`], { env: { ...process.env, HOME: toPosix(home), LIB: toPosix(LIB) }, encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const codexHome = t => {
  const home = path.join(tempDir(t), 'home');
  touch(path.join(home, '.codex', 'config.toml'), 'model = "example"\n');
  return home;
};
const agentPlugins = home => path.join(home, '.codex', 'plugins', 'data', 'agent-plugins');

test('codex cleanup removes only the agent-plugins folder this run created', { skip: noBash }, t => {
  const home = codexHome(t);
  mkdirSync(path.join(agentPlugins(home), 'other-plugin'), { recursive: true });
  const r = bash(home, [
    'agent_plugins_snapshot',
    'mkdir -p "$AGENT_PLUGINS_DIR/ours" "$CODEX_PLUGINS/cache/application-copilot"',
    'record_agent_plugin "after install"',
    'mkdir -p "$AGENT_PLUGINS_DIR/concurrent-session"',   // another Codex session, mid-run
    'record_agent_plugin "after the run"',
    'codex_cleanup',
  ].join('\n'));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /removed agent-plugins\/ours/u);
  assert.deepEqual(readdirSync(agentPlugins(home)).sort(), ['concurrent-session', 'other-plugin']);
  assert.equal(existsSync(path.join(home, '.codex', 'plugins', 'cache', 'application-copilot')), false);
});

test('codex cleanup removes data folders it created only once they are empty, and nothing when unsure', { skip: noBash }, t => {
  const fresh = codexHome(t);
  let r = bash(fresh, 'agent_plugins_snapshot\nmkdir -p "$AGENT_PLUGINS_DIR/ours"\nrecord_agent_plugin "after install"\ncodex_cleanup');
  assert.equal(r.code, 0, r.out);
  assert.equal(existsSync(path.join(fresh, '.codex', 'plugins', 'data')), false, r.out);

  const busy = codexHome(t);
  r = bash(busy, 'agent_plugins_snapshot\nmkdir -p "$AGENT_PLUGINS_DIR/a" "$AGENT_PLUGINS_DIR/b"\nrecord_agent_plugin "after install"\ncodex_cleanup');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /None will be removed/u);
  assert.deepEqual(readdirSync(agentPlugins(busy)).sort(), ['a', 'b']);
});

test('codex config guard: refuses on a missing file or our entries, with the right message', { skip: noBash }, t => {
  const home = codexHome(t);
  assert.equal(bash(home, 'codex_config_guard').code, 0);
  writeFileSync(path.join(home, '.codex', 'config.toml'), '[marketplaces.application-copilot]\nsource = "x"\n');
  let r = bash(home, 'codex_config_guard');
  assert.equal(r.code, 1);
  assert.match(r.out, /already mentions application-copilot \(1 lines\); refusing/u);
  rmSync(path.join(home, '.codex', 'config.toml'));
  r = bash(home, 'codex_config_guard');
  assert.equal(r.code, 1);
  assert.match(r.out, /config\.toml not found; refusing to run/u);
  assert.doesNotMatch(r.out, /already mentions/u);
});
