import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR_NAME, DEFAULT_PORT, LEGACY_DATA_DIR, exportsDir, migrateLegacyData, resolveDataDir, resolvePort } from '../src/paths.mjs';
import { openStore } from '../src/open-store.mjs';

const scratch = t => { const directory = mkdtempSync(join(tmpdir(), 'copilot-paths-')); t.after(() => rmSync(directory, { recursive: true, force: true })); return directory; };
const legacyState = JSON.stringify({ version: 1, profiles: [] });

test('COPILOT_DATA_DIR wins on every platform when non-empty', () => {
  for (const platform of ['win32', 'darwin', 'linux']) {
    assert.equal(resolveDataDir({ env: { COPILOT_DATA_DIR: '/synthetic/data', APPDATA: 'C:\\Roaming', XDG_DATA_HOME: '/xdg' }, platform, homedir: '/home/someone' }), resolve('/synthetic/data'));
    assert.notEqual(resolveDataDir({ env: { COPILOT_DATA_DIR: '   ' }, platform, homedir: '/home/someone' }), resolve('   '));
  }
});

test('Windows uses %APPDATA%, falling back to the home Roaming folder', () => {
  assert.equal(resolveDataDir({ env: { APPDATA: 'C:\\Users\\someone\\AppData\\Roaming' }, platform: 'win32', homedir: 'C:\\Users\\someone' }), `C:\\Users\\someone\\AppData\\Roaming\\${APP_DIR_NAME}`);
  assert.equal(resolveDataDir({ env: {}, platform: 'win32', homedir: 'C:\\Users\\someone' }), `C:\\Users\\someone\\AppData\\Roaming\\${APP_DIR_NAME}`);
  assert.equal(resolveDataDir({ env: { APPDATA: '' }, platform: 'win32', homedir: 'D:\\Home' }), `D:\\Home\\AppData\\Roaming\\${APP_DIR_NAME}`);
});

test('macOS uses Application Support and ignores XDG', () => {
  assert.equal(resolveDataDir({ env: { XDG_DATA_HOME: '/xdg' }, platform: 'darwin', homedir: '/Users/someone' }), `/Users/someone/Library/Application Support/${APP_DIR_NAME}`);
});

test('Linux and other platforms use XDG_DATA_HOME, else ~/.local/share', () => {
  for (const platform of ['linux', 'freebsd', 'openbsd']) {
    assert.equal(resolveDataDir({ env: { XDG_DATA_HOME: '/xdg/data' }, platform, homedir: '/home/someone' }), `/xdg/data/${APP_DIR_NAME}`);
    assert.equal(resolveDataDir({ env: {}, platform, homedir: '/home/someone' }), `/home/someone/.local/share/${APP_DIR_NAME}`);
    assert.equal(resolveDataDir({ env: { XDG_DATA_HOME: '' }, platform, homedir: '/home/someone' }), `/home/someone/.local/share/${APP_DIR_NAME}`);
    // The XDG spec says relative values are invalid and must be ignored.
    assert.equal(resolveDataDir({ env: { XDG_DATA_HOME: 'relative/dir' }, platform, homedir: '/home/someone' }), `/home/someone/.local/share/${APP_DIR_NAME}`);
  }
});

test('the legacy folder is the repository .data directory and exports live in the data folder', () => {
  assert.equal(LEGACY_DATA_DIR, resolve(dirname(fileURLToPath(import.meta.url)), '..', '.data'));
  assert.equal(exportsDir(join('/synthetic', 'data')), join('/synthetic', 'data', 'exports'));
});

test('port: COPILOT_PORT, then PORT, then 4317; invalid values fail clearly', () => {
  assert.equal(DEFAULT_PORT, 4317);
  assert.equal(resolvePort({}), 4317);
  assert.equal(resolvePort({ PORT: '5000' }), 5000);
  assert.equal(resolvePort({ PORT: '5000', COPILOT_PORT: '6000' }), 6000);
  assert.equal(resolvePort({ PORT: '', COPILOT_PORT: '' }), 4317);
  for (const bad of ['0', '65536', 'abc', '12.5', '-1']) assert.throws(() => resolvePort({ COPILOT_PORT: bad }), /COPILOT_PORT/);
  assert.throws(() => resolvePort({ PORT: 'eighty' }), /PORT/);
});

test('migration copies legacy state without moving it, privately, and never overwrites', t => {
  const root = scratch(t); const from = join(root, 'legacy'); const to = join(root, 'new', 'nested');
  assert.deepEqual(migrateLegacyData({ from, to }), { migrated: false, from: null }, 'no legacy file');
  mkdirSync(from); writeFileSync(join(from, 'state.json'), legacyState);
  assert.deepEqual(migrateLegacyData({ from, to }), { migrated: true, from });
  assert.equal(readFileSync(join(to, 'state.json'), 'utf8'), legacyState);
  assert.equal(readFileSync(join(from, 'state.json'), 'utf8'), legacyState, 'the original stays in place');
  assert.deepEqual(readdirSync(to), ['state.json'], 'no temporary file left behind');
  if (process.platform !== 'win32') assert.equal(statSync(join(to, 'state.json')).mode & 0o777, 0o600);
  writeFileSync(join(from, 'state.json'), JSON.stringify({ version: 1, profiles: [], changed: true }));
  assert.deepEqual(migrateLegacyData({ from, to }), { migrated: false, from: null }, 'an existing target is never replaced');
  assert.equal(readFileSync(join(to, 'state.json'), 'utf8'), legacyState);
  assert.throws(() => migrateLegacyData({ from }), /target/);
});

test('openStore: explicit directory wins and never migrates', t => {
  const root = scratch(t); const legacyDir = join(root, 'legacy'); mkdirSync(legacyDir); writeFileSync(join(legacyDir, 'state.json'), legacyState);
  const directory = join(root, 'explicit');
  const { store, dataDir, migrated } = openStore({ directory, env: { COPILOT_DATA_DIR: join(root, 'ignored') }, legacyDir, platform: 'linux', homedir: root });
  t.after(() => store.close());
  assert.equal(dataDir, resolve(directory)); assert.equal(migrated, false);
  assert.equal(JSON.parse(readFileSync(join(directory, 'state.json'), 'utf8')).version, 2, 'a fresh store, not the legacy copy');
  assert.equal(existsSync(join(root, 'ignored')), false);
});

test('openStore: COPILOT_DATA_DIR is used as given and never migrates', t => {
  const root = scratch(t); const legacyDir = join(root, 'legacy'); mkdirSync(legacyDir); writeFileSync(join(legacyDir, 'state.json'), legacyState);
  const chosen = join(root, 'chosen');
  const { store, dataDir, migrated } = openStore({ env: { COPILOT_DATA_DIR: chosen }, legacyDir, platform: 'linux', homedir: root });
  t.after(() => store.close());
  assert.equal(dataDir, resolve(chosen)); assert.equal(migrated, false); assert.deepEqual(store.listProfiles(), []);
});

test('openStore: the default folder copies legacy data once and passes checkDraft through', t => {
  const root = scratch(t); const legacyDir = join(root, 'legacy'); mkdirSync(legacyDir);
  const legacy = { version: 1, profiles: [{ id: 'legacy-profile', name: 'Synthetic legacy', sectors: ['tech'], isDemo: false, cloudConsent: false, writingPreferences: '', revision: 0, brainRevision: 0, createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z', memories: [], interview: { answers: [], skippedQuestionIds: [], completed: false }, applications: [] }] };
  writeFileSync(join(legacyDir, 'state.json'), JSON.stringify(legacy));
  const env = { XDG_DATA_HOME: join(root, 'xdg'), APPDATA: join(root, 'xdg') };
  const checkDraft = () => [];
  // The host platform's real branch, pointed into the scratch folder.
  const first = openStore({ env, legacyDir, platform: process.platform, homedir: root, checkDraft });
  assert.equal(first.dataDir, resolveDataDir({ env, platform: process.platform, homedir: root }));
  assert.ok(first.dataDir.startsWith(root) && first.dataDir.endsWith(APP_DIR_NAME)); assert.equal(first.migrated, true);
  assert.equal(first.store.getActiveProfileId(), 'legacy-profile'); assert.equal(first.store.getProfile('legacy-profile').name, 'Synthetic legacy');
  first.store.close();
  const second = openStore({ env, legacyDir, platform: process.platform, homedir: root });
  t.after(() => second.store.close());
  assert.equal(second.migrated, false, 'already migrated');
  assert.equal(readFileSync(join(legacyDir, 'state.json'), 'utf8'), JSON.stringify(legacy));
});
