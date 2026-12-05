import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrainStore } from '../src/store.mjs';

const moduleUrl = new URL('../src/store.mjs', import.meta.url).href;
const scratch = t => { const directory = mkdtempSync(join(tmpdir(), 'copilot-concurrency-')); t.after(() => rmSync(directory, { recursive: true, force: true })); return directory; };
const leftovers = directory => readdirSync(directory).filter(name => name !== 'state.json');
const lockFile = directory => join(directory, '.writer.lock');
const writeLock = (directory, info) => writeFileSync(lockFile(directory), JSON.stringify({ token: 'synthetic-holder', hostname: hostname(), ...info }));
const deadPid = () => { const child = spawnSync(process.execPath, ['-e', ''], { windowsHide: true }); assert.equal(child.status, 0); return child.pid; };

// Each child opens two store instances on the shared folder, waits for a common
// start time, then runs 25 interleaved mutations: proposeMemories and addMemory.
const CHILD = `
import { BrainStore } from ${JSON.stringify(moduleUrl)};
import { setTimeout as delay } from 'node:timers/promises';
const [directory, profileId, worker, startAt] = process.argv.slice(1);
const stores = [new BrainStore({ directory }), new BrainStore({ directory })];
while (Date.now() < Number(startAt)) await delay(5);
await Promise.all(Array.from({ length: 25 }, async (_, i) => {
  await delay(Math.floor(Math.random() * 20));
  const store = stores[i % 2];
  const fact = { category: 'project', label: 'Synthetic concurrency fact', content: 'Synthetic fact from worker ' + worker + ' number ' + i };
  if (i % 3 === 0) store.addMemory(profileId, fact);
  else {
    const result = store.proposeMemories(profileId, [fact]);
    if (result.created.length !== 1) throw new Error('proposal was not created');
  }
}));
for (const store of stores) store.close();
`;
const runChild = (args) => new Promise((ok, reject) => {
  const child = spawn(process.execPath, ['--input-type=module', '-e', CHILD, ...args], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.on('error', reject);
  child.on('exit', code => ok({ code, stderr }));
});

test('4 processes x 25 concurrent mutations on one profile lose nothing', { timeout: 120000 }, async t => {
  const directory = scratch(t);
  const store = new BrainStore({ directory }); t.after(() => store.close());
  const profile = store.createProfile({ name: 'Synthetic concurrent student', sectors: ['tech'] });
  const startAt = String(Date.now() + 1500);
  const results = await Promise.all([0, 1, 2, 3].map(worker => runChild([directory, profile.id, String(worker), startAt])));
  for (const result of results) assert.equal(result.code, 0, result.stderr);

  const raw = readFileSync(join(directory, 'state.json'), 'utf8');
  const state = JSON.parse(raw); // Valid JSON.
  assert.equal(state.version, 2);
  const saved = state.profiles[0];
  assert.equal(saved.memories.length, 100, 'exactly 100 new facts');
  const codes = saved.memories.map(m => m.code);
  assert.equal(new Set(codes).size, 100, 'codes are unique');
  assert.deepEqual([...codes].sort((a, b) => a.slice(1) - b.slice(1)), Array.from({ length: 100 }, (_, i) => `F${i + 1}`));
  assert.equal(saved.lastMemoryCode, 100);
  assert.equal(new Set(saved.memories.map(m => m.content)).size, 100, 'no write was lost or duplicated');
  assert.equal(saved.revision, 100, 'each mutation saw the previous one');
  assert.ok(saved.memories.every(m => m.status === 'pending'));
  assert.deepEqual(leftovers(directory), [], 'no temporary or lock files remain');
  assert.equal(store.getProfile(profile.id).memories.length, 100, 'another instance reads the result');
});

test('a lock left by a dead process on this host is broken at once', t => {
  const directory = scratch(t);
  const store = new BrainStore({ directory, lockTimeoutMs: 30000 }); t.after(() => store.close());
  writeLock(directory, { pid: deadPid(), acquiredAt: new Date().toISOString() });
  const started = Date.now();
  const p = store.createProfile({ name: 'Synthetic', sectors: ['tech'] });
  assert.ok(Date.now() - started < 15000, 'broke the dead lock at once instead of waiting for the 30 s timeout');
  assert.equal(store.getProfile(p.id).name, 'Synthetic');
  assert.deepEqual(leftovers(directory), []);
});

test('a lock older than 30 seconds is broken even if its process is alive or on another host', t => {
  for (const holder of [{ pid: process.pid }, { pid: process.ppid }, { pid: 424242, hostname: 'another-synthetic-host' }]) {
    const directory = scratch(t);
    const store = new BrainStore({ directory, lockTimeoutMs: 5000 }); t.after(() => store.close());
    writeLock(directory, { ...holder, acquiredAt: new Date(Date.now() - 31000).toISOString() });
    store.createProfile({ name: 'Synthetic', sectors: ['tech'] });
    assert.equal(store.listProfiles().length, 1);
    assert.deepEqual(leftovers(directory), []);
  }
});

test('an unreadable lock is judged by file age', t => {
  const directory = scratch(t);
  const store = new BrainStore({ directory, lockTimeoutMs: 300 }); t.after(() => store.close());
  writeFileSync(lockFile(directory), '');
  assert.throws(() => store.createProfile({ name: 'Synthetic', sectors: ['tech'] }), error => error.status === 503, 'a fresh, partly written lock is respected');
  const old = new Date(Date.now() - 60000); utimesSync(lockFile(directory), old, old);
  store.createProfile({ name: 'Synthetic', sectors: ['tech'] });
  assert.deepEqual(leftovers(directory), []);
});

test('a fresh lock held by a live process makes writers wait, then fail with 503', t => {
  const directory = scratch(t);
  const store = new BrainStore({ directory, lockTimeoutMs: 300 }); t.after(() => store.close());
  const p = store.createProfile({ name: 'Synthetic', sectors: ['tech'] });
  for (const holder of [{ pid: process.ppid }, { pid: 424242, hostname: 'another-synthetic-host' }]) {
    writeLock(directory, { ...holder, acquiredAt: new Date().toISOString() });
    const lock = readFileSync(lockFile(directory), 'utf8');
    const started = Date.now();
    assert.throws(() => store.updateProfile(p.id, { name: 'Blocked' }), error => error.status === 503 && /busy/.test(error.message));
    assert.ok(Date.now() - started >= 250, 'retried with backoff until the timeout');
    assert.equal(readFileSync(lockFile(directory), 'utf8'), lock, 'a live lock is never broken');
    assert.equal(store.getProfile(p.id).name, 'Synthetic', 'reads still work while a writer holds the lock');
  }
  rmSync(lockFile(directory));
  assert.equal(store.updateProfile(p.id, { name: 'Unblocked' }).name, 'Unblocked');
});

test('a releasing writer only removes its own lock', t => {
  const directory = scratch(t);
  const store = new BrainStore({ directory }); t.after(() => store.close());
  const p = store.createProfile({ name: 'Synthetic', sectors: ['tech'] });
  // A checker that swaps the lock mid-mutation simulates the lock being broken and re-taken.
  const thief = new BrainStore({ directory, checkDraft: () => { writeLock(directory, { pid: process.ppid, acquiredAt: new Date().toISOString(), token: 'other-writer' }); return []; } });
  t.after(() => thief.close());
  let a = store.createApplication(p.id, { company: 'Synthetic Co', role: 'Intern', sector: 'tech', jobDescription: 'Synthetic', questions: [{ id: 'q', text: 'Why?' }] }).applications[0];
  assert.throws(() => thief.saveHostDraft(p.id, a.id, { baseDraftId: null, answers: [] }), error => error.status === 503 && /lock/.test(error.message));
  assert.match(readFileSync(lockFile(directory), 'utf8'), /other-writer/, 'the other writer\'s lock survives');
  a = store.getProfile(p.id).applications[0]; assert.equal(a.draft, null, 'nothing was saved without the lock');
  rmSync(lockFile(directory));
});
