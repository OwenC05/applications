// Where Application Copilot keeps its data, shared by the local app and the MCP
// server so both read and write one state.json. Every input is injectable so the
// platform branches can be tested on any host.
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chmodSync, closeSync, copyFileSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, renameSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { BrainStore } from './store.mjs';

export const APP_DIR_NAME = 'application-copilot';
export const DEFAULT_PORT = 4317;
// The repository's old `.data/` folder, used before the per-user data folder existed.
export const LEGACY_DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.data');

const nonEmpty = value => typeof value === 'string' && value.trim() !== '';

export function resolveDataDir({ env = process.env, platform = process.platform, homedir = os.homedir() } = {}) {
  if (nonEmpty(env.COPILOT_DATA_DIR)) return path.resolve(env.COPILOT_DATA_DIR);
  if (platform === 'win32') {
    const roaming = nonEmpty(env.APPDATA) ? env.APPDATA : path.win32.join(homedir, 'AppData', 'Roaming');
    return path.win32.join(roaming, APP_DIR_NAME);
  }
  if (platform === 'darwin') return path.posix.join(homedir, 'Library', 'Application Support', APP_DIR_NAME);
  // XDG: an unset, empty or relative XDG_DATA_HOME means the default.
  const xdg = nonEmpty(env.XDG_DATA_HOME) && path.posix.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : path.posix.join(homedir, '.local', 'share');
  return path.posix.join(xdg, APP_DIR_NAME);
}

export function resolvePort(env = process.env) {
  for (const name of ['COPILOT_PORT', 'PORT']) {
    if (!nonEmpty(env[name])) continue;
    const value = env[name].trim();
    const port = /^\d+$/.test(value) ? Number(value) : NaN;
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw Object.assign(new Error(`${name} must be a port number from 1 to 65535.`), { status: 400 });
    return port;
  }
  return DEFAULT_PORT;
}

export function exportsDir(dataDir) { return path.join(dataDir, 'exports'); }

const privateMode = file => { try { chmodSync(file, 0o600); } catch (error) { if (process.platform !== 'win32') throw error; } };

// Copies (never moves) a legacy state.json into a data folder that has none yet.
// The copy lands atomically, so a store opening the folder at the same moment sees
// either no file or the complete file. A folder whose state.json nothing has
// written to since it was created (for example by the MCP server's first start)
// also takes the legacy data, under the store's lock, keeping the empty file as
// state.before-import-<time>.json. A folder with profiles, or any user write, is
// never replaced. Returns { migrated: true, from[, backup] }, or { migrated: false,
// from: null }, plus legacySkipped: { from } when the legacy folder holds profiles
// this folder lacks but nothing was copied because this folder already has data.
export function migrateLegacyData({ from = LEGACY_DATA_DIR, to } = {}) {
  if (!nonEmpty(to)) throw Object.assign(new Error('Migration target is required.'), { status: 400 });
  const source = path.join(from, 'state.json');
  const target = path.join(to, 'state.json');
  if (!existsSync(source)) return { migrated: false, from: null };
  if (existsSync(target)) {
    const store = new BrainStore({ directory: to });
    try {
      const { migrated, backup, skipped } = store.adoptLegacy(source);
      if (migrated) return { migrated: true, from, backup };
      return skipped ? { migrated: false, from: null, legacySkipped: { from } } : { migrated: false, from: null };
    } finally { store.close(); }
  }
  mkdirSync(to, { recursive: true, mode: 0o700 });
  const temp = path.join(to, `.migrate-${randomUUID()}.tmp`);
  try {
    copyFileSync(source, temp);
    privateMode(temp);
    const handle = openSync(temp, 'r+');
    try { fsyncSync(handle); } finally { closeSync(handle); }
    try { linkSync(temp, target); } // Exclusive: fails if another process got there first.
    catch (error) {
      if (error.code === 'EEXIST') return { migrated: false, from: null };
      if (existsSync(target)) return { migrated: false, from: null };
      renameSync(temp, target); // Filesystems without hard links.
    }
  } finally {
    try { unlinkSync(temp); } catch { /* Already renamed or never created. */ }
  }
  privateMode(target);
  return { migrated: true, from };
}
