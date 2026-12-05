// End-to-end: the real MCP server (node src/mcp/server.mjs) over stdio, started from an unrelated
// working directory with a temporary data folder, plus open_workspace starting the real local app.
// Synthetic data only; the browser is never opened (COPILOT_NO_BROWSER=1).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOL_NAMES } from '../src/mcp/tools.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const SERVER = path.join(ROOT, 'src', 'mcp', 'server.mjs');
const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: 'e2e', version: '1.0.0' } };
const children = new Set();
const appPids = new Set();
const dirs = [];

const sleep = ms => new Promise(done => setTimeout(done, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };
async function killApp(pid) {
  try { process.kill(pid); } catch { /* already gone */ }
  for (let i = 0; i < 50 && alive(pid); i++) await sleep(100);
}

test.after(async () => {
  for (const child of children) child.kill();
  for (const pid of appPids) await killApp(pid);
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

function tempDir(prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
  });
}

/** Starts the MCP server the way a host does: plain node, stdio pipes, a cwd that is not the plugin. */
function launch({ dataDir, port, env: extraEnv = {} }) {
  const env = { ...process.env, COPILOT_DATA_DIR: dataDir, COPILOT_PORT: String(port), COPILOT_NO_BROWSER: '1', ...extraEnv };
  delete env.OPENAI_API_KEY; // The app started by open_workspace stays offline.
  delete env.PORT;
  const child = spawn(process.execPath, [SERVER], { cwd: tempDir('copilot-e2e-cwd-'), env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  children.add(child);
  const pending = new Map();
  let buffer = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (!line.trim()) continue;
      const message = JSON.parse(line); // stdout must carry protocol messages only
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { stderr += chunk; });
  const exited = new Promise(resolve => child.once('exit', code => { children.delete(child); resolve(code); }));
  let nextId = 0;
  const request = (method, params = {}, { timeoutMs = 20000 } = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => reject(new Error(`${method} timed out after ${timeoutMs} ms. stderr:\n${stderr}`)), timeoutMs);
    pending.set(id, message => { clearTimeout(timer); resolve(message); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  const call = async (name, args = {}, { modern = false, timeoutMs } = {}) => {
    const response = await request('tools/call', { name, arguments: args, ...(modern ? { _meta: META } : {}) }, { timeoutMs });
    assert.ok(response.result, `${name}: ${JSON.stringify(response.error)}`);
    return response.result;
  };
  const ok = async (name, args, options) => {
    const result = await call(name, args, options);
    assert.ok(!result.isError, `${name} failed: ${result.content?.[0]?.text}`);
    return result.structuredContent;
  };
  return { child, request, call, ok, exited, stderr: () => stderr };
}

test('stdio server: initialize, all 19 tools listed, a short flow, and a clean exit on EOF', async () => {
  const dataDir = tempDir('copilot-e2e-data-');
  const server = launch({ dataDir, port: await freePort() });

  const init = await server.request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'e2e', version: '1.0.0' } });
  assert.equal(init.result.serverInfo.name, 'application-copilot');
  for (const skill of ['apply-to-job', 'write-cover-letter', 'research-employer', 'build-profile']) assert.match(init.result.instructions, new RegExp(skill));
  assert.match(init.result.instructions, /pending/);
  assert.match(init.result.instructions, /Never invent experience/);
  server.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

  const listed = await server.request('tools/list', {});
  const tools = listed.result.tools;
  assert.deepEqual(tools.map(tool => tool.name), [...TOOL_NAMES]);
  assert.equal(tools.length, 19);
  for (const tool of tools) {
    assert.ok(tool.title && tool.description, `${tool.name} has a title and description`);
    assert.equal(tool.inputSchema.type, 'object', `${tool.name} has an object schema`);
    assert.equal(typeof tool.annotations.readOnlyHint, 'boolean', `${tool.name} has annotations`);
    assert.equal(tool.annotations.destructiveHint, false);
    assert.equal(tool.annotations.openWorldHint, tool.name === 'verify_research', `${tool.name} openWorldHint: save_research is closed-world, verify_research fetches pages`);
  }
  const modernList = await server.request('tools/list', { _meta: META });
  assert.equal(modernList.result.tools.length, 19);

  const workspace = await server.ok('get_workspace', {}, { modern: true });
  assert.equal(workspace.profile, null);
  assert.equal(path.resolve(workspace.dataDir), path.resolve(dataDir));
  const profile = (await server.ok('create_profile', { name: 'Robin (synthetic)', sectors: ['consulting'] })).profile;
  const proposed = await server.ok('propose_facts', { facts: [
    { category: 'experience', label: 'Treasurer, Chess Club (synthetic), 2025', content: 'I managed a £2,000 society budget and published monthly accounts.', source: 'cv' },
    { category: 'skill', label: 'Excel (synthetic)', content: 'I build pivot tables to summarise survey data.', source: 'cv' },
  ] });
  assert.deepEqual(proposed.created.map(item => item.code), ['F1', 'F2']);
  const pending = await server.ok('list_facts', { status: 'pending' });
  assert.deepEqual(pending.facts.map(fact => [fact.code, fact.status]), [['F1', 'pending'], ['F2', 'pending']]);
  const app = (await server.ok('save_application', { company: 'Harbour Consulting (synthetic)', role: 'Summer Analyst', sector: 'consulting', jobDescription: 'Synthetic posting: structured problem solving and clear writing.', questions: [{ text: 'Why consulting?', maxWords: 200 }] })).application;
  assert.deepEqual(app.questions.map(q => q.id), ['q1']);
  const full = await server.ok('get_application', { applicationId: app.id });
  assert.equal(full.draft, null);
  const unconfirmed = await server.call('check_draft', { applicationId: app.id, answers: [{ questionId: 'q1', text: 'Because.', evidenceIds: ['F1'] }] });
  assert.equal(unconfirmed.isError, true);
  assert.match(unconfirmed.content[0].text, /F1 \(pending, not confirmed\)/);
  const invalid = await server.call('create_profile', { name: 'X', sectors: [] });
  assert.equal(invalid.isError, true);
  assert.match(invalid.content[0].text, /sectors must have at least 1 item/);
  assert.equal((await server.ok('get_workspace')).profile.id, profile.id);

  server.child.stdin.end();
  assert.equal(await server.exited, 0, server.stderr());
  assert.match(server.stderr(), /19 tools/);
});

// L19: on a loaded machine the real app took more than the default 8 s to answer. This test gives it
// 30 s through COPILOT_START_TIMEOUT_SECONDS (the request itself waits longer still), and still
// requires that the app was started by this call, answers as the workspace app and reads the
// profile the MCP server saved. A short idle exit stops the app if the test fails before cleanup.
const APP_START_SECONDS = 30;

test('open_workspace starts the real app on the same data folder, then reuses it', async () => {
  const dataDir = tempDir('copilot-e2e-app-');
  const port = await freePort();
  const server = launch({ dataDir, port, env: { COPILOT_START_TIMEOUT_SECONDS: String(APP_START_SECONDS), COPILOT_IDLE_EXIT_MINUTES: '5' } });
  await server.request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'e2e', version: '1.0.0' } });
  const created = (await server.ok('create_profile', { name: 'Robin (synthetic)', sectors: ['tech'] })).profile;

  const first = await server.ok('open_workspace', {}, { timeoutMs: (APP_START_SECONDS + 15) * 1000 });
  if (first.pid) appPids.add(first.pid);
  assert.equal(first.url, `http://127.0.0.1:${port}/`);
  assert.equal(first.started, true);
  assert.ok(Number.isInteger(first.pid));
  assert.equal(first.browserOpened, false, 'COPILOT_NO_BROWSER=1');
  const status = await (await fetch(`${first.url}api/status`)).json();
  assert.equal(status.app, 'application-copilot');
  assert.equal(path.resolve(status.dataDir), path.resolve(dataDir));
  assert.equal(status.token, undefined, '/api/status never returns the session token');
  const token = /<meta name="copilot-token" content="([0-9a-f]{64})">/.exec(await (await fetch(first.url)).text())[1];
  const profiles = await (await fetch(`${first.url}api/profiles`, { headers: { 'x-copilot-token': token } })).json();
  assert.deepEqual(profiles.map(p => p.id), [created.id], 'the app reads the profile the MCP server saved');

  const second = await server.ok('open_workspace', { open: false });
  assert.equal(second.started, false);
  assert.equal(second.url, first.url);
  assert.equal(second.pid, undefined);
  assert.equal((await server.ok('get_workspace')).workspaceUrl, first.url);

  server.child.stdin.end();
  assert.equal(await server.exited, 0);
  assert.ok(alive(first.pid), 'the app keeps running after the MCP server exits (detached)');
  await killApp(first.pid);
  appPids.delete(first.pid);
  assert.equal(alive(first.pid), false);
});
