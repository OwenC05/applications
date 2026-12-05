// The installable zip (scripts/package.mjs, `npm run package`): built from committed
// files with `git archive`, holding exactly the allowlisted paths and nothing private.
// Builds into a temporary folder, never into dist/. Skipped outside a git checkout
// (for example a copy made with `git archive`), because the package needs git.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ALLOWLIST, ROOT, allowlistedFiles, buildPackage, forbiddenReason, readZipEntries, readZipFile, zipProblems } from '../scripts/package.mjs';

// Stated here as well as in the script, so widening what ships is a deliberate change in two places.
const EXPECTED_ALLOWLIST = [
  '.claude-plugin/', '.mcp.json', 'plugin.json', 'mcp.json', 'skills/', 'src/', 'public/',
  'package.json', 'README.md', 'PRIVACY.md', 'docs/quickstart.md',
  'docs/screenshots/overview-desktop.png', 'docs/screenshots/brain-desktop.png',
  'docs/screenshots/applications-mobile.png', 'docs/screenshots/research-mobile.png',
  'docs/screenshots/application-draft-desktop.png',
];

const inGitCheckout = (() => {
  try { return execFileSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'true'; }
  catch { return false; }
})();
const skip = inGitCheckout ? false : 'needs a git checkout: the package is built with git archive';

let built;
function packaged() {
  if (!built) {
    const outDir = mkdtempSync(path.join(os.tmpdir(), 'copilot-package-'));
    const result = buildPackage({ ref: 'HEAD', outDir });
    const buffer = readFileSync(result.file);
    rmSync(outDir, { recursive: true, force: true });
    const entries = readZipEntries(buffer);
    built = { result, buffer, entries, names: entries.map(e => e.name), files: entries.map(e => e.name).filter(n => !n.endsWith('/')).sort() };
  }
  return built;
}
const gitShow = spec => execFileSync('git', ['show', spec], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] });

test('the package allowlist is exactly the documented one', () => {
  assert.deepEqual([...ALLOWLIST], EXPECTED_ALLOWLIST);
});

test('forbidden paths are recognised', () => {
  for (const name of ['.env', '.env.local', '.env.example', 'src/.env', '.data/state.json', 'backend/app.py', 'test/x.test.mjs', 'eval/run.py', 'evals/case.yaml', 'node_modules/a/index.js', 'dist/x.zip', 'scripts/check.mjs', 'docs/plans/x.md', 'bin/tool', '.git/config', '../escape', '/abs']) {
    assert.ok(forbiddenReason(name), `${name} should be forbidden`);
  }
  for (const name of ['src/server.mjs', 'skills/apply-to-job/SKILL.md', 'docs/quickstart.md', 'public/index.html', 'src/environment.mjs']) {
    assert.equal(forbiddenReason(name), null, `${name} should be allowed`);
  }
});

test('the zip lists exactly the allowlisted committed files', { skip }, () => {
  const { files, result } = packaged();
  const expected = allowlistedFiles({ ref: 'HEAD' });
  assert.deepEqual(files, expected);
  assert.deepEqual(result.files, expected);
  assert.match(path.basename(result.file), /^application-copilot-\d+\.\d+\.\d+\.zip$/);
  for (const name of files) {
    assert.ok(EXPECTED_ALLOWLIST.some(entry => (entry.endsWith('/') ? name.startsWith(entry) : name === entry)), `${name} is not allowlisted`);
  }
  for (const entry of EXPECTED_ALLOWLIST) {
    assert.ok(files.some(name => (entry.endsWith('/') ? name.startsWith(entry) : name === entry)), `${entry} has no file in the zip`);
  }
});

test('the zip holds the manifests, the servers and every skill at its root', { skip }, () => {
  const { buffer, entries, files } = packaged();
  for (const name of ['.claude-plugin/plugin.json', '.claude-plugin/marketplace.json', '.mcp.json', 'plugin.json', 'mcp.json', 'package.json', 'src/mcp/server.mjs', 'src/server.mjs', 'public/index.html', 'README.md', 'PRIVACY.md', 'docs/quickstart.md']) {
    assert.ok(files.includes(name), `${name} missing`);
  }
  assert.equal(files.filter(name => name.endsWith('.claude-plugin/plugin.json')).length, 1, 'exactly one .claude-plugin/plugin.json');
  const skills = execFileSync('git', ['ls-tree', '-d', '--name-only', 'HEAD', 'skills/'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  assert.ok(skills.length >= 4, 'expected the four skills');
  for (const dir of skills) assert.ok(files.includes(`${dir}/SKILL.md`), `${dir}/SKILL.md missing`);

  const json = name => JSON.parse(readZipFile(buffer, name, entries).toString('utf8'));
  const pkg = json('package.json');
  assert.equal(json('.claude-plugin/plugin.json').name, 'application-copilot');
  assert.equal(json('.claude-plugin/plugin.json').version, pkg.version);
  assert.equal(json('plugin.json').version, pkg.version);
  const claudeServer = json('.mcp.json').mcpServers['application-copilot'];
  assert.deepEqual(claudeServer.args, ['${CLAUDE_PLUGIN_ROOT}/src/mcp/server.mjs']);
  const codexServer = json('mcp.json').mcpServers['application-copilot'];
  assert.deepEqual(codexServer.args, ['${PLUGIN_ROOT}/src/mcp/server.mjs']);
});

test('the zip contains no forbidden or private paths', { skip }, () => {
  const { buffer, names, result } = packaged();
  for (const name of names) assert.equal(forbiddenReason(name), null, `${name} must not ship`);
  for (const prefix of ['.env', '.data/', 'backend/', 'test/', 'eval/', 'evals/', 'node_modules/', 'dist/', 'scripts/', 'docs/plans/', 'bin/', '.git']) {
    assert.ok(!names.some(name => name.startsWith(prefix)), `nothing under ${prefix}`);
  }
  assert.deepEqual(zipProblems(buffer, result.files), []);
});

test('every image the quickstart embeds is in the zip, and no other screenshot is', { skip }, () => {
  const { buffer, entries, files } = packaged();
  const quickstart = readZipFile(buffer, 'docs/quickstart.md', entries).toString('utf8');
  const targets = [...quickstart.matchAll(/!\[[^\]]*\]\(([^)\s]+)[^)]*\)|<img[^>]+src="([^"]+)"/g)].map(m => m[1] ?? m[2]);
  const local = targets.filter(target => !/^[a-z]+:/i.test(target)).map(target => path.posix.normalize(path.posix.join('docs', target)));
  assert.ok(local.length > 0, 'the quickstart embeds screenshots');
  for (const image of local) assert.ok(files.includes(image), `${image} is embedded but not in the zip`);
  const shipped = files.filter(name => name.startsWith('docs/screenshots/'));
  assert.deepEqual(shipped.sort(), [...new Set(local)].sort());
});

test('the zip reader returns the committed bytes', { skip }, () => {
  const { buffer, entries } = packaged();
  for (const name of ['package.json', 'src/mcp/server.mjs', 'docs/screenshots/overview-desktop.png']) {
    assert.ok(readZipFile(buffer, name, entries).equals(gitShow(`HEAD:${name}`)), `${name} differs from HEAD`);
  }
  assert.throws(() => readZipEntries(Buffer.from('not a zip')), /Not a zip file/);
});
