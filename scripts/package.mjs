#!/usr/bin/env node
// Builds dist/application-copilot-<version>.zip, the plugin as one file: for Claude's
// "Upload plugin" and for `claude --plugin-dir <zip>`.
//
// - Only tracked, committed files go in. The zip comes from `git archive`, so untracked
//   and gitignored files such as .env, .data/ and node_modules/ can never be included.
// - Only the paths in ALLOWLIST go in. Everything else (backend/, test/, eval/, the
//   planning docs) stays out.
// - The plugin sits at the zip root: one .claude-plugin/plugin.json, no wrapping folder.
//   This is the layout of the `git archive` zip in docs/plugin-packaging.md §4 and §5.
// - After building, the script reads the zip back and refuses a zip that does not
//   list exactly the allowlisted files.
//
// Usage: npm run package [-- --ref <commit-or-branch>] [-- --out-dir <folder>]
// Standard library only.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crc32, inflateRawSync } from 'node:zlib';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * What goes into the zip, as committed paths. A trailing "/" means the whole folder.
 * Change this list deliberately: test/package.test.mjs states the same list.
 */
export const ALLOWLIST = Object.freeze([
  '.claude-plugin/',
  '.mcp.json',
  'plugin.json',
  'mcp.json',
  'skills/',
  'src/',
  'public/',
  'package.json',
  'README.md',
  'PRIVACY.md',
  'docs/quickstart.md',
  // The images docs/quickstart.md embeds, so the quickstart inside the zip is not broken.
  'docs/screenshots/overview-desktop.png',
  'docs/screenshots/brain-desktop.png',
  'docs/screenshots/applications-mobile.png',
  'docs/screenshots/research-mobile.png',
  'docs/screenshots/application-draft-desktop.png',
]);

/** Paths that must never be in the zip, even if the allowlist grew by mistake. */
export const FORBIDDEN = Object.freeze([
  { test: name => /(^|\/)\.env($|\.)/.test(name), why: '.env files can hold API keys' },
  { test: name => name.startsWith('.data/') || name.includes('/.data/'), why: 'old local data folder' },
  { test: name => name.startsWith('backend/'), why: 'frozen Python backend' },
  { test: name => name.startsWith('test/'), why: 'tests' },
  { test: name => /^evals?\//.test(name), why: 'evals' },
  { test: name => name.startsWith('node_modules/') || name.includes('/node_modules/'), why: 'dependencies' },
  { test: name => name.startsWith('dist/'), why: 'build output' },
  { test: name => name.startsWith('scripts/'), why: 'developer scripts' },
  { test: name => name.startsWith('docs/plans/'), why: 'planning documents' },
  { test: name => name.startsWith('bin/'), why: 'a top-level bin/ blocks Claude Desktop and Cowork installs' },
  { test: name => name === '.git' || name.startsWith('.git/'), why: 'git metadata' },
  { test: name => name.startsWith('/') || name.includes('\\') || name.split('/').includes('..'), why: 'unsafe path' },
]);

/** Runs git in the repository and returns its stdout. */
export function git(args, { cwd = ROOT, encoding = 'utf8' } = {}) {
  return execFileSync('git', args, { cwd, encoding, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
}

const pathspecs = () => ALLOWLIST.map(entry => entry.replace(/\/$/, ''));

/** The committed files at `ref` that the allowlist selects, sorted. */
export function allowlistedFiles({ ref = 'HEAD', cwd = ROOT } = {}) {
  const out = git(['ls-tree', '-r', '-z', '--name-only', '--full-tree', ref, '--', ...pathspecs()], { cwd });
  return out.split('\0').filter(Boolean).sort();
}

/** The reason a path may not ship, or null. */
export function forbiddenReason(name) {
  return FORBIDDEN.find(rule => rule.test(name))?.why ?? null;
}

const isAllowlisted = name => ALLOWLIST.some(entry => (entry.endsWith('/') ? name.startsWith(entry) : name === entry));

// ---------------------------------------------------------------------------
// A small zip reader (central directory only, plus single-entry extraction). Enough
// for the archives `git archive` writes; ZIP64 archives are refused.
// ---------------------------------------------------------------------------

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/** Lists the entries of a zip held in `buffer`: [{ name, method, crc, compressedSize, size, localOffset }]. */
export function readZipEntries(buffer) {
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 22 - 0xffff); i -= 1) {
    if (buffer.readUInt32LE(i) === EOCD && i + 22 + buffer.readUInt16LE(i + 20) === buffer.length) { end = i; break; }
  }
  if (end < 0) throw new Error('Not a zip file: no end-of-central-directory record.');
  const count = buffer.readUInt16LE(end + 10);
  const size = buffer.readUInt32LE(end + 12);
  const offset = buffer.readUInt32LE(end + 16);
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) throw new Error('ZIP64 archives are not supported.');
  const entries = [];
  let at = offset;
  for (let n = 0; n < count; n += 1) {
    if (at + 46 > buffer.length || buffer.readUInt32LE(at) !== CENTRAL) throw new Error(`Damaged zip: central directory entry ${n + 1} is invalid.`);
    const flags = buffer.readUInt16LE(at + 8);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    entries.push({
      name: buffer.toString(flags & 0x800 ? 'utf8' : 'latin1', at + 46, at + 46 + nameLength),
      method: buffer.readUInt16LE(at + 10),
      crc: buffer.readUInt32LE(at + 16),
      compressedSize: buffer.readUInt32LE(at + 20),
      size: buffer.readUInt32LE(at + 24),
      localOffset: buffer.readUInt32LE(at + 42),
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  if (at !== offset + size) throw new Error('Damaged zip: central directory size does not match its entries.');
  return entries;
}

/** The uncompressed bytes of the entry called `name`, checked against its CRC-32. */
export function readZipFile(buffer, name, entries = readZipEntries(buffer)) {
  const entry = entries.find(item => item.name === name);
  if (!entry) throw new Error(`${name} is not in the zip.`);
  const at = entry.localOffset;
  if (buffer.readUInt32LE(at) !== LOCAL) throw new Error(`Damaged zip: no local header for ${name}.`);
  const start = at + 30 + buffer.readUInt16LE(at + 26) + buffer.readUInt16LE(at + 28);
  const raw = buffer.subarray(start, start + entry.compressedSize);
  let data;
  if (entry.method === 0) data = Buffer.from(raw);
  else if (entry.method === 8) data = inflateRawSync(raw);
  else throw new Error(`${name} uses zip compression method ${entry.method}, which this reader does not support.`);
  if (data.length !== entry.size || crc32(data) !== entry.crc) throw new Error(`Damaged zip: ${name} fails its size or CRC check.`);
  return data;
}

/**
 * Checks a built zip against the allowlist. Returns a list of problems (empty when fine).
 * `expected` is the sorted list of committed files the allowlist selects.
 */
export function zipProblems(buffer, expected) {
  const problems = [];
  const entries = readZipEntries(buffer);
  const files = entries.map(e => e.name).filter(name => !name.endsWith('/')).sort();
  const want = new Set(expected);
  const have = new Set(files);
  for (const name of files) if (!want.has(name)) problems.push(`unexpected file: ${name}`);
  for (const name of expected) if (!have.has(name)) problems.push(`missing file: ${name}`);
  for (const { name } of entries) {
    const why = forbiddenReason(name);
    if (why) problems.push(`forbidden path ${name} (${why})`);
    if (!name.endsWith('/') && !isAllowlisted(name)) problems.push(`not allowlisted: ${name}`);
    if (name.endsWith('/') && !files.some(file => file.startsWith(name))) problems.push(`empty folder entry: ${name}`);
  }
  if (files.filter(name => name === '.claude-plugin/plugin.json').length !== 1) problems.push('the zip must hold exactly one .claude-plugin/plugin.json, at its root');
  return problems;
}

/** Fails unless package.json, .claude-plugin/plugin.json and plugin.json agree on name and version. */
function manifestVersion(buffer, entries) {
  const read = name => JSON.parse(readZipFile(buffer, name, entries).toString('utf8'));
  const pkg = read('package.json');
  const claude = read('.claude-plugin/plugin.json');
  const portable = read('plugin.json');
  for (const [file, manifest] of [['.claude-plugin/plugin.json', claude], ['plugin.json', portable]]) {
    if (manifest.name !== pkg.name) throw new Error(`${file} names "${manifest.name}" but package.json names "${pkg.name}".`);
    if (manifest.version !== pkg.version) throw new Error(`${file} has version ${manifest.version} but package.json has ${pkg.version}. Keep all three the same (docs/plugin-packaging.md §4).`);
  }
  return { name: pkg.name, version: pkg.version };
}

/**
 * Builds the zip from `ref` into `outDir` and verifies it. Returns
 * { file, name, version, commit, files, bytes, sha256, uncommitted }.
 * `uncommitted` lists allowlisted paths whose working-tree state differs from `ref`
 * (those changes are NOT in the zip).
 */
export function buildPackage({ ref = 'HEAD', outDir = path.join(ROOT, 'dist'), cwd = ROOT } = {}) {
  const commit = git(['rev-parse', '--verify', `${ref}^{commit}`], { cwd }).trim();
  const expected = allowlistedFiles({ ref: commit, cwd });
  for (const entry of ALLOWLIST) {
    const covered = entry.endsWith('/') ? expected.some(name => name.startsWith(entry)) : expected.includes(entry);
    if (!covered) throw new Error(`${entry} is in the allowlist but not committed at ${ref}. Commit it first.`);
  }
  mkdirSync(outDir, { recursive: true });
  const version = JSON.parse(git(['show', `${commit}:package.json`], { cwd })).version;
  const file = path.join(outDir, `application-copilot-${version}.zip`);
  git(['archive', '--format=zip', '-o', file, commit, '--', ...pathspecs()], { cwd });
  const buffer = readFileSync(file);
  const problems = zipProblems(buffer, expected);
  let manifest;
  try { manifest = manifestVersion(buffer, readZipEntries(buffer)); } catch (error) { problems.push(error.message); }
  if (problems.length) {
    rmSync(file, { force: true });
    throw new Error(`The zip failed its checks and was deleted:\n- ${problems.join('\n- ')}`);
  }
  const status = ref === 'HEAD' ? git(['status', '--porcelain', '--untracked-files=all', '--', ...pathspecs()], { cwd }) : '';
  return {
    file,
    name: manifest.name,
    version: manifest.version,
    commit,
    files: expected,
    bytes: buffer.length,
    sha256: createHash('sha256').update(buffer).digest('hex'),
    uncommitted: status.split('\n').filter(Boolean),
  };
}

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if ((flag === '--ref' || flag === '--out-dir') && value) { options[flag === '--ref' ? 'ref' : 'outDir'] = flag === '--out-dir' ? path.resolve(value) : value; i += 1; }
    else throw new Error(`Unknown argument ${flag}. Usage: node scripts/package.mjs [--ref <commit>] [--out-dir <folder>]`);
  }
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const result = buildPackage(parseArgs(process.argv.slice(2)));
    console.log(`Built ${path.relative(process.cwd(), result.file) || result.file}`);
    console.log(`  ${result.name} ${result.version} from commit ${result.commit.slice(0, 12)}`);
    console.log(`  ${result.files.length} files, ${(result.bytes / 1024).toFixed(0)} KB, sha256 ${result.sha256}`);
    if (result.uncommitted.length) {
      console.warn('Warning: these allowlisted paths have uncommitted changes and are NOT in the zip:');
      for (const line of result.uncommitted) console.warn(`  ${line}`);
    }
  } catch (error) {
    console.error(`Packaging failed: ${error.message}`);
    process.exitCode = 1;
  }
}
