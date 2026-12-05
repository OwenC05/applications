// One way to open the shared store, used by the local app and the MCP server.
import os from 'node:os';
import path from 'node:path';
import { BrainStore } from './store.mjs';
import { LEGACY_DATA_DIR, migrateLegacyData, resolveDataDir } from './paths.mjs';

const given = value => typeof value === 'string' && value.trim() !== '';

// Returns { store, dataDir, migrated }. An explicit `directory` wins over the
// environment. Legacy `.data/` is copied only when neither `directory` nor
// COPILOT_DATA_DIR chose the folder. `platform`, `homedir` and `legacyDir` exist
// for tests.
export function openStore({ env = process.env, directory, checkDraft, platform = process.platform, homedir = os.homedir(), legacyDir = LEGACY_DATA_DIR } = {}) {
  const explicit = given(directory);
  const dataDir = explicit ? path.resolve(directory) : resolveDataDir({ env, platform, homedir });
  let migrated = false;
  if (!explicit && !given(env.COPILOT_DATA_DIR)) migrated = migrateLegacyData({ from: legacyDir, to: dataDir }).migrated;
  const store = new BrainStore({ directory: dataDir, ...(checkDraft === undefined ? {} : { checkDraft }) });
  return { store, dataDir, migrated };
}
