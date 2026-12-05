// One way to open the shared store, used by the local app and the MCP server.
import os from 'node:os';
import path from 'node:path';
import { BrainStore } from './store.mjs';
import { checkDraft as defaultCheckDraft } from './checks.mjs';
import { LEGACY_DATA_DIR, migrateLegacyData, resolveDataDir } from './paths.mjs';

const given = value => typeof value === 'string' && value.trim() !== '';

// Returns { store, dataDir, migrated, legacySkipped }. An explicit `directory` wins
// over the environment. Legacy `.data/` is copied only when neither `directory` nor
// COPILOT_DATA_DIR chose the folder. legacySkipped is null, or { from: <legacy folder> }
// when that folder holds profiles this folder lacks but nothing was copied because
// this folder already had data (the app prints a notice; both are left as they are).
// Host drafts are checked with the shared deterministic checks (src/checks.mjs)
// unless a test injects its own checker.
// `platform`, `homedir` and `legacyDir` exist for tests.
export function openStore({ env = process.env, directory, checkDraft = defaultCheckDraft, platform = process.platform, homedir = os.homedir(), legacyDir = LEGACY_DATA_DIR } = {}) {
  const explicit = given(directory);
  const dataDir = explicit ? path.resolve(directory) : resolveDataDir({ env, platform, homedir });
  let migrated = false; let legacySkipped = null;
  if (!explicit && !given(env.COPILOT_DATA_DIR)) {
    const result = migrateLegacyData({ from: legacyDir, to: dataDir });
    migrated = result.migrated; legacySkipped = result.legacySkipped ?? null;
  }
  const store = new BrainStore({ directory: dataDir, checkDraft });
  return { store, dataDir, migrated, legacySkipped };
}
