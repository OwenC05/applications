import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR_NAME, DEFAULT_PORT, LEGACY_DATA_DIR, exportsDir, migrateLegacyData, resolveDataDir, resolvePort } from '../src/paths.mjs';
import { openStore } from '../src/open-store.mjs';
import { BrainStore } from '../src/store.mjs';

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

// ---------------------------------------------------------------------------
// Review M6: an empty data folder created by the plugin must not block migration
// ---------------------------------------------------------------------------

const legacyWithProfile = () => ({ version: 1, profiles: [{ id: 'legacy-profile', name: 'Synthetic legacy', sectors: ['tech'], isDemo: false, cloudConsent: false, writingPreferences: '', revision: 3, brainRevision: 1, createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z', memories: [], interview: { answers: [], skippedQuestionIds: [], completed: false }, applications: [] }] });
const backups = dir => readdirSync(dir).filter(name => name.startsWith('state.before-import-'));

test('M6: migration still runs into a data folder the plugin created empty, backing up the empty file', t => {
  const root = scratch(t); const from = join(root, 'legacy'); const to = join(root, 'data');
  mkdirSync(from); writeFileSync(join(from, 'state.json'), JSON.stringify(legacyWithProfile()));
  new BrainStore({ directory: to }).close(); // What the MCP server does on its first start.
  const empty = readFileSync(join(to, 'state.json'), 'utf8');
  const result = migrateLegacyData({ from, to });
  assert.equal(result.migrated, true); assert.equal(result.from, from);
  assert.deepEqual(backups(to).map(name => join(to, name)), [result.backup]);
  assert.equal(readFileSync(result.backup, 'utf8'), empty, 'the empty file is kept as a backup');
  const store = new BrainStore({ directory: to }); t.after(() => store.close());
  assert.equal(store.getProfile('legacy-profile').name, 'Synthetic legacy');
  assert.equal(store.getActiveProfileId(), 'legacy-profile');
  assert.deepEqual(JSON.parse(readFileSync(join(from, 'state.json'), 'utf8')), legacyWithProfile(), 'the legacy file is left in place');
  assert.deepEqual(migrateLegacyData({ from, to }), { migrated: false, from: null }, 'only once');
  assert.equal(backups(to).length, 1);
});

test('M6: migration never replaces a data folder a user has written to, and skips an empty legacy file', t => {
  const root = scratch(t); const from = join(root, 'legacy'); mkdirSync(from);
  writeFileSync(join(from, 'state.json'), JSON.stringify(legacyWithProfile()));
  // A folder with a profile.
  const used = join(root, 'used'); const first = new BrainStore({ directory: used });
  first.createProfile({ name: 'Synthetic new', sectors: ['tech'] }); first.close();
  const usedBytes = readFileSync(join(used, 'state.json'), 'utf8');
  assert.deepEqual(migrateLegacyData({ from, to: used }), { migrated: false, from: null, legacySkipped: { from } }, 'the skip is reported');
  assert.equal(readFileSync(join(used, 'state.json'), 'utf8'), usedBytes);
  // A folder whose only profile was deleted: empty, but written by the user.
  const emptied = join(root, 'emptied'); const second = new BrainStore({ directory: emptied });
  second.deleteProfile(second.createProfile({ name: 'Synthetic deleted', sectors: ['tech'] }).id); second.close();
  const emptiedBytes = readFileSync(join(emptied, 'state.json'), 'utf8');
  assert.deepEqual(migrateLegacyData({ from, to: emptied }), { migrated: false, from: null, legacySkipped: { from } });
  assert.equal(readFileSync(join(emptied, 'state.json'), 'utf8'), emptiedBytes, 'deleted data never comes back');
  // A legacy file without profiles changes nothing.
  const blank = join(root, 'blank'); mkdirSync(join(root, 'legacy-empty')); writeFileSync(join(root, 'legacy-empty', 'state.json'), legacyState);
  new BrainStore({ directory: blank }).close();
  assert.deepEqual(migrateLegacyData({ from: join(root, 'legacy-empty'), to: blank }), { migrated: false, from: null });
  for (const dir of [used, emptied, blank]) assert.deepEqual(backups(dir), []);
});

test('M6: openStore migrates after the MCP server opened the default folder first', t => {
  const root = scratch(t); const repoData = join(root, 'repo-data'); mkdirSync(repoData);
  writeFileSync(join(repoData, 'state.json'), JSON.stringify(legacyWithProfile()));
  const env = { XDG_DATA_HOME: join(root, 'xdg'), APPDATA: join(root, 'xdg') };
  const mcp = openStore({ env, legacyDir: join(root, 'plugin-cache', '.data'), platform: process.platform, homedir: root });
  assert.equal(mcp.migrated, false); assert.equal(mcp.legacySkipped, null); assert.deepEqual(mcp.store.listProfiles(), []);
  const app = openStore({ env, legacyDir: repoData, platform: process.platform, homedir: root });
  t.after(() => { mcp.store.close(); app.store.close(); });
  assert.equal(app.migrated, true);
  assert.deepEqual(app.store.listProfiles().map(p => p.name), ['Synthetic legacy']);
  assert.deepEqual(mcp.store.listProfiles().map(p => p.name), ['Synthetic legacy'], 'the running MCP store sees it at once');
});

// ---------------------------------------------------------------------------
// M6 notice: openStore reports older data it did not copy
// ---------------------------------------------------------------------------

test('M6: openStore reports legacySkipped when older profiles were not copied because the folder already has data', t => {
  const root = scratch(t); const repoData = join(root, 'repo-data'); mkdirSync(repoData);
  writeFileSync(join(repoData, 'state.json'), JSON.stringify(legacyWithProfile()));
  const env = { XDG_DATA_HOME: join(root, 'xdg'), APPDATA: join(root, 'xdg') };
  const options = { env, platform: process.platform, homedir: root };
  // The student used the plugin first: the MCP server's store (no legacy folder) gets a profile.
  const mcp = openStore({ ...options, legacyDir: join(root, 'plugin-cache', '.data') });
  assert.equal(mcp.legacySkipped, null, 'no older folder');
  mcp.store.createProfile({ name: 'Synthetic chat profile', sectors: ['tech'] }); mcp.store.close();
  const newBytes = readFileSync(join(mcp.dataDir, 'state.json'), 'utf8'); const oldBytes = readFileSync(join(repoData, 'state.json'), 'utf8');
  const app = openStore({ ...options, legacyDir: repoData }); t.after(() => app.store.close());
  assert.equal(app.migrated, false);
  assert.deepEqual(app.legacySkipped, { from: repoData });
  assert.equal(readFileSync(join(app.dataDir, 'state.json'), 'utf8'), newBytes, 'both were left as they are');
  assert.equal(readFileSync(join(repoData, 'state.json'), 'utf8'), oldBytes);
  assert.deepEqual(backups(app.dataDir), []);
  // Not reported when an explicit directory or COPILOT_DATA_DIR turned migration off.
  for (const opened of [openStore({ ...options, directory: app.dataDir, legacyDir: repoData }), openStore({ ...options, env: { ...env, COPILOT_DATA_DIR: app.dataDir }, legacyDir: repoData })]) {
    assert.deepEqual([opened.migrated, opened.legacySkipped], [false, null]); opened.store.close();
  }
  // Not reported when the older folder has no profiles, or only a demo profile.
  const emptyLegacy = join(root, 'empty-legacy'); mkdirSync(emptyLegacy); writeFileSync(join(emptyLegacy, 'state.json'), legacyState);
  const demoLegacy = join(root, 'demo-legacy'); mkdirSync(demoLegacy);
  const demo = legacyWithProfile(); demo.profiles[0].isDemo = true; writeFileSync(join(demoLegacy, 'state.json'), JSON.stringify(demo));
  for (const legacyDir of [emptyLegacy, demoLegacy]) { const opened = openStore({ ...options, legacyDir }); assert.equal(opened.legacySkipped, null, legacyDir); opened.store.close(); }
});

test('M6: legacySkipped stays null after a migration and on every later start', t => {
  const root = scratch(t); const repoData = join(root, 'repo-data'); mkdirSync(repoData);
  writeFileSync(join(repoData, 'state.json'), JSON.stringify(legacyWithProfile()));
  const options = { env: { XDG_DATA_HOME: join(root, 'xdg'), APPDATA: join(root, 'xdg') }, platform: process.platform, homedir: root, legacyDir: repoData };
  const first = openStore(options);
  assert.deepEqual([first.migrated, first.legacySkipped], [true, null]);
  first.store.updateProfile('legacy-profile', { name: 'Synthetic legacy, renamed' }); first.store.close();
  const later = openStore(options); t.after(() => later.store.close());
  assert.deepEqual([later.migrated, later.legacySkipped], [false, null], 'the older profiles are already here');
});

test('M6: an unreadable older file fails visibly when it would be imported, and is reported when it would not', t => {
  const root = scratch(t); const repoData = join(root, 'repo-data'); mkdirSync(repoData);
  writeFileSync(join(repoData, 'state.json'), '{ not json');
  const env = { XDG_DATA_HOME: join(root, 'xdg'), APPDATA: join(root, 'xdg') };
  const options = { env, platform: process.platform, homedir: root };
  // The plugin created the folder empty: the older file would be imported, so it fails visibly.
  const mcp = openStore({ ...options, legacyDir: join(root, 'plugin-cache', '.data') }); mcp.store.close();
  assert.throws(() => openStore({ ...options, legacyDir: repoData }), error => error.status === 500 && /could not be read, so it was not imported: invalid JSON/.test(error.message));
  // Once the folder has data, nothing would be imported: the app starts and reports the older folder.
  const writer = openStore({ ...options, legacyDir: join(root, 'plugin-cache', '.data') });
  writer.store.createProfile({ name: 'Synthetic chat profile', sectors: ['tech'] }); writer.store.close();
  const app = openStore({ ...options, legacyDir: repoData }); t.after(() => app.store.close());
  assert.deepEqual([app.migrated, app.legacySkipped], [false, { from: repoData }]);
  assert.equal(readFileSync(join(repoData, 'state.json'), 'utf8'), '{ not json', 'left as it is');
});
