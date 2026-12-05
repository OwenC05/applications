import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LEGACY_PROTOCOL_VERSIONS, MODERN_PROTOCOL_VERSIONS, ToolError, createMcpServer, nodeVersionError, validateArguments } from '../src/mcp/protocol.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const SERVER = join(ROOT, 'src', 'mcp', 'server.mjs');
const HAS_REAL_TOOLS = existsSync(join(ROOT, 'src', 'mcp', 'tools.mjs'));
const PROTOCOL_URL = pathToFileURL(join(ROOT, 'src', 'mcp', 'protocol.mjs')).href;
const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: 'test-client', version: '1.0.0' } };
const children = new Set();
const dataDir = mkdtempSync(join(tmpdir(), 'copilot-mcp-test-'));

test.after(() => {
  for (const child of children) child.kill();
  rmSync(dataDir, { recursive: true, force: true });
});

// A fixture server on the real stdio transport, with tools that exercise every protocol path.
const FIXTURE = `
import { createMcpServer, ToolError } from ${JSON.stringify(PROTOCOL_URL)};
const sleep = ms => new Promise(done => setTimeout(done, ms));
const open = { type: 'object', properties: {}, additionalProperties: false };
const strict = {
  type: 'object',
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 10 },
    limit: { type: 'integer', minimum: 1, maximum: 200 },
    status: { enum: ['confirmed', 'pending', 'all'] },
    tags: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 3 },
    baseDraftId: { type: ['string', 'null'] },
    facts: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, content: { type: 'string', minLength: 1 } }, required: ['content'], additionalProperties: false } },
    ref: { anyOf: [{ type: 'string', pattern: '^F[0-9]+$' }, { type: 'string', pattern: '^[0-9a-f-]{36}$' }] },
  },
  required: ['name'],
  additionalProperties: false,
};
const tools = [
  { name: 'echo', description: 'Echo text', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false }, annotations: { readOnlyHint: true }, handler: args => ({ text: args.text }) },
  { name: 'sleep', description: 'Wait, then answer', inputSchema: { type: 'object', properties: { ms: { type: 'integer', minimum: 0, maximum: 2000 }, label: { type: 'string' } }, required: ['ms', 'label'] }, handler: async args => { await sleep(args.ms); return { label: args.label }; } },
  { name: 'strict', description: 'Validates a rich schema', inputSchema: strict, handler: args => args },
  { name: 'fail_user', description: 'User-fixable failure', inputSchema: open, handler: () => { throw new ToolError('No profile yet. Call create_profile first.'); } },
  { name: 'fail_crash', description: 'Unexpected failure', inputSchema: open, handler: async () => { throw new Error('kaboom internal detail'); } },
  { name: 'primitive', description: 'Returns a number', inputSchema: open, handler: () => 42 },
  { name: 'array', description: 'Returns an array', inputSchema: open, handler: () => [1, 2] },
  { name: 'nothing', description: 'Returns undefined', inputSchema: open, handler: () => undefined },
  { name: 'noisy', description: 'Logs with console.log', inputSchema: open, handler: () => { console.log('noise from console.log'); return { ok: true }; } },
];
await createMcpServer({ name: 'fixture', title: 'Fixture', version: '9.9.9', instructions: 'Fixture instructions', tools }).serve();
process.exit(0);
`;

function launch({ fixture = false, nodeArgs = [] } = {}) {
  const args = fixture ? [...nodeArgs, '--input-type=module', '-e', FIXTURE] : [...nodeArgs, SERVER];
  const child = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, COPILOT_DATA_DIR: dataDir }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  children.add(child);
  const state = { messages: [], badLines: [], stderr: '', waiters: [] };
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      try { state.messages.push(JSON.parse(line)); } catch { state.badLines.push(line); }
    }
    state.waiters = state.waiters.filter(waiter => !waiter());
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { state.stderr += chunk; });
  const exited = new Promise(done => child.on('exit', (code, signal) => { children.delete(child); done({ code, signal, trailing: buffer }); }));
  let seq = 0;
  const server = {
    child,
    exited,
    get messages() { return state.messages; },
    get badLines() { return state.badLines; },
    get stderr() { return state.stderr; },
    write: raw => child.stdin.write(raw),
    send: message => child.stdin.write(`${JSON.stringify(message)}\n`),
    // Resolves once at least `count` messages have arrived on stdout.
    waitForCount: (count, timeoutMs = 10_000) => new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error(`timed out waiting for ${count} messages; got ${state.messages.length}. stderr: ${state.stderr}`)), timeoutMs);
      const check = () => {
        if (state.messages.length < count) return false;
        clearTimeout(timer);
        done(state.messages.slice(0, count));
        return true;
      };
      if (!check()) state.waiters.push(check);
    }),
    waitForId: (id, timeoutMs = 10_000) => new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error(`timed out waiting for response ${JSON.stringify(id)}. stderr: ${state.stderr}`)), timeoutMs);
      const check = () => {
        const found = state.messages.find(message => message.id === id);
        if (!found) return false;
        clearTimeout(timer);
        done(found);
        return true;
      };
      if (!check()) state.waiters.push(check);
    }),
    request(method, params) {
      const id = `r${++seq}`;
      server.send({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
      return server.waitForId(id);
    },
    async initialize(protocolVersion = '2025-11-25') {
      const response = await server.request('initialize', { protocolVersion, capabilities: {}, clientInfo: { name: 'test-client', version: '1.0.0' } });
      server.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      return response;
    },
    call: (name, args) => server.request('tools/call', { name, ...(args === undefined ? {} : { arguments: args }) }),
    async close() {
      child.stdin.end();
      const result = await withTimeout(exited, 10_000, 'server did not exit after stdin closed');
      assertPureStdout(server, result.trailing);
      return result;
    },
  };
  return server;
}

function assertPureStdout(server, trailing = '') {
  assert.equal(trailing, '', 'stdout must end with a complete line');
  assert.deepEqual(server.badLines ?? [], []);
  for (const message of server.messages) {
    assert.equal(message.jsonrpc, '2.0', `not JSON-RPC: ${JSON.stringify(message)}`);
    assert.ok(Object.hasOwn(message, 'id'), `stdout message without id: ${JSON.stringify(message)}`);
    assert.ok(Object.hasOwn(message, 'result') !== Object.hasOwn(message, 'error'), `needs exactly one of result/error: ${JSON.stringify(message)}`);
  }
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([promise, new Promise((_, fail) => { timer = setTimeout(() => fail(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
}

const sleep = ms => new Promise(done => setTimeout(done, ms));
const textOf = result => result.content.map(item => item.text).join('\n');

// --- The real server entry point ---------------------------------------------------------------

test('initialize echoes every supported legacy protocol version and answers unknown ones with the newest', async () => {
  for (const version of LEGACY_PROTOCOL_VERSIONS) {
    const server = launch();
    const response = await server.initialize(version);
    assert.equal(response.result.protocolVersion, version);
    assert.deepEqual(response.result.capabilities, { tools: { listChanged: false } });
    assert.deepEqual(response.result.serverInfo, { name: 'application-copilot', title: 'Application Copilot', version: '0.2.0' });
    await server.close();
  }
  for (const asked of ['1999-01-01', '2026-07-28', undefined]) {
    const server = launch();
    const response = await server.request('initialize', { protocolVersion: asked, capabilities: {}, clientInfo: { name: 'old', version: '0' } });
    assert.equal(response.result.protocolVersion, '2025-11-25', `asked ${asked}`);
    await server.close();
  }
});

test('initialize returns the contract §5 instructions', async () => {
  const server = launch();
  const { result } = await server.initialize();
  assert.match(result.instructions, /get_workspace/);
  assert.match(result.instructions, /confirmed by the student/i);
  assert.match(result.instructions, /Never invent experience/);
  assert.match(result.instructions, /fact codes \(for example F12\) and research claim IDs/);
  assert.match(result.instructions, /skills/);
  await server.close();
});

test('tools/list exposes get_workspace as read-only and accepts a cursor; tools/call returns text and structuredContent', async () => {
  const server = launch();
  await server.initialize();
  const listed = await server.request('tools/list', { cursor: 'ignored' });
  const tool = listed.result.tools.find(item => item.name === 'get_workspace');
  assert.ok(tool, 'get_workspace is listed');
  assert.equal(tool.inputSchema.type, 'object');
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(listed.result.nextCursor, undefined);
  const called = await server.call('get_workspace', {});
  assert.ok(!called.result.isError, textOf(called.result));
  assert.equal(called.result.content[0].type, 'text');
  assert.deepEqual(JSON.parse(called.result.content[0].text), called.result.structuredContent);
  if (!HAS_REAL_TOOLS) {
    const value = called.result.structuredContent;
    assert.equal(value.stub, true);
    assert.equal(value.node, process.version);
    assert.equal(resolve(value.pluginRoot), ROOT);
    assert.equal(value.env.COPILOT_DATA_DIR, dataDir);
    assert.deepEqual(value.protocol, { era: 'legacy', version: '2025-11-25', client: { name: 'test-client', version: '1.0.0' } });
  }
  await server.close();
});

test('ping answers {} and notifications get no response', async () => {
  const server = launch();
  await server.initialize();
  server.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'r1', reason: 'test' } });
  server.send({ jsonrpc: '2.0', method: 'notifications/unknown-thing' });
  const before = server.messages.length;
  const ping = await server.request('ping');
  assert.deepEqual(ping.result, {});
  assert.equal(server.messages.length, before + 1, 'only the ping produced output');
  await server.close();
});

test('every JSON-RPC error class has the right code', async () => {
  const server = launch();
  await server.initialize();
  const unknownMethod = await server.request('resources/list');
  assert.equal(unknownMethod.error.code, -32601);
  const unknownTool = await server.call('no_such_tool', {});
  assert.equal(unknownTool.error.code, -32602);
  assert.match(unknownTool.error.message, /no_such_tool/);
  const missingName = await server.request('tools/call', { arguments: {} });
  assert.equal(missingName.error.code, -32602);
  const arrayParams = await server.request('tools/list', []);
  assert.equal(arrayParams.error.code, -32602);

  const raw = [
    ['{"jsonrpc":"2.0","id":"broken",', -32700, null], // malformed JSON
    ['[{"jsonrpc":"2.0","id":"b1","method":"ping"}]', -32600, null], // batch
    ['[]', -32600, null], // empty batch
    ['"just a string"', -32600, null],
    ['{"jsonrpc":"1.0","id":"v","method":"ping"}', -32600, 'v'],
    ['{"jsonrpc":"2.0","id":"m","method":42}', -32600, 'm'],
    ['{"jsonrpc":"2.0","id":{"bad":true},"method":"ping"}', -32600, null],
    ['{"jsonrpc":"2.0","id":null,"method":"ping"}', -32600, null],
    ['{"jsonrpc":"2.0","id":"p","method":"ping","params":"text"}', -32600, 'p'],
  ];
  for (const [line, code, id] of raw) {
    const count = server.messages.length;
    server.write(`${line}\n`);
    const [response] = (await server.waitForCount(count + 1)).slice(count);
    assert.equal(response.error?.code, code, `${line} -> ${JSON.stringify(response)}`);
    assert.equal(response.id, id, line);
  }
  // A response from the client (we never send requests) is ignored, and the stream keeps working.
  server.write('{"jsonrpc":"2.0","id":"x","result":{}}\n');
  assert.deepEqual((await server.request('ping')).result, {});
  await server.close();
});

test('stdout carries only JSON-RPC lines, even when a tool calls console.log', async () => {
  const server = launch({ fixture: true });
  await server.initialize();
  const result = await server.call('noisy', {});
  assert.deepEqual(result.result.structuredContent, { ok: true });
  const { code } = await server.close();
  assert.equal(code, 0);
  assert.match(server.stderr, /noise from console\.log/);
});

// --- Transport behaviour --------------------------------------------------------------------------

test('messages split mid-JSON across chunks, including mid UTF-8 character, are reassembled', async () => {
  const server = launch({ fixture: true });
  await server.initialize();
  const text = 'Zoë applied to Café Ltd 🚀 ✓';
  const bytes = Buffer.from(`${JSON.stringify({ jsonrpc: '2.0', id: 'chunked', method: 'tools/call', params: { name: 'echo', arguments: { text } } })}\n`, 'utf8');
  const emoji = bytes.indexOf(Buffer.from('🚀', 'utf8'));
  for (const [start, end] of [[0, 7], [7, emoji + 2], [emoji + 2, bytes.length - 1], [bytes.length - 1, bytes.length]]) {
    server.write(bytes.subarray(start, end));
    await sleep(25);
  }
  const response = await server.waitForId('chunked');
  assert.equal(response.result.structuredContent.text, text);
  // Two messages in one chunk.
  server.write(`${JSON.stringify({ jsonrpc: '2.0', id: 'one', method: 'ping' })}\n${JSON.stringify({ jsonrpc: '2.0', id: 'two', method: 'ping' })}\n`);
  assert.deepEqual((await server.waitForId('two')).result, {});
  assert.deepEqual((await server.waitForId('one')).result, {});
  await server.close();
});

test('CRLF line endings, blank lines and a final line without a newline are handled', async () => {
  const server = launch({ fixture: true });
  server.write('\r\n   \r\n');
  server.write(`${JSON.stringify({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {} } })}\r\n\r\n\t\r\n`);
  server.write(`${JSON.stringify({ jsonrpc: '2.0', id: 'crlf', method: 'tools/call', params: { name: 'echo', arguments: { text: 'line\r\nbreak' } } })}\r\n`);
  assert.equal((await server.waitForId('init')).result.protocolVersion, '2025-06-18');
  assert.equal((await server.waitForId('crlf')).result.structuredContent.text, 'line\r\nbreak');
  server.write(JSON.stringify({ jsonrpc: '2.0', id: 'last', method: 'ping' })); // no trailing newline
  const { code } = await server.close();
  assert.equal(code, 0);
  assert.deepEqual(server.messages.find(message => message.id === 'last')?.result, {});
});

test('requests are processed in arrival order: a slow call is answered before a later fast one', async () => {
  const server = launch({ fixture: true });
  await server.initialize();
  const start = server.messages.length;
  const call = (id, ms) => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'sleep', arguments: { ms, label: id } } });
  server.write([call('slow', 300), JSON.stringify({ jsonrpc: '2.0', id: 'ping', method: 'ping' }), call('fast', 0)].join('\n') + '\n');
  const responses = (await server.waitForCount(start + 3)).slice(start);
  assert.deepEqual(responses.map(response => response.id), ['slow', 'ping', 'fast']);
  assert.equal(responses[0].result.structuredContent.label, 'slow');
  await server.close();
});

test('the server exits cleanly on stdin EOF, after answering requests still in flight', async () => {
  const server = launch({ fixture: true });
  await server.initialize();
  server.send({ jsonrpc: '2.0', id: 'pending', method: 'tools/call', params: { name: 'sleep', arguments: { ms: 300, label: 'pending' } } });
  const { code, signal } = await server.close();
  assert.equal(code, 0);
  assert.equal(signal, null);
  assert.equal(server.messages.find(message => message.id === 'pending')?.result.structuredContent.label, 'pending');

  const real = launch();
  await real.initialize();
  assert.equal((await real.close()).code, 0);
});

test('the server exits cleanly on SIGTERM', { skip: process.platform === 'win32' && 'Windows has no SIGTERM delivery; the host terminates the process instead' }, async () => {
  const server = launch();
  await server.initialize();
  server.child.kill('SIGTERM');
  const { code } = await withTimeout(server.exited, 10_000, 'no exit after SIGTERM');
  assert.equal(code, 0);
});

test('an old Node.js is refused with a clear message on stderr and exit code 1', async () => {
  const server = launch({ nodeArgs: ['--import', 'data:text/javascript,Object.defineProperty(process.versions,"node",{value:"22.3.0"})'] });
  const { code } = await withTimeout(server.exited, 10_000, 'no exit');
  assert.equal(code, 1);
  assert.deepEqual(server.messages, []);
  assert.match(server.stderr, /needs Node\.js 24 or newer, but this is Node\.js 22\.3\.0/);
  assert.equal(nodeVersionError({ node: '24.0.0' }), null);
  assert.equal(nodeVersionError({ node: '25.1.2' }), null);
  assert.match(nodeVersionError({ node: '20.11.1' }), /Node\.js 24/);
});

// --- Tool results ---------------------------------------------------------------------------------

test('tool errors: ToolError keeps its message, other throws are generic with the stack on stderr', async () => {
  const server = launch({ fixture: true });
  await server.initialize();
  const user = await server.call('fail_user', {});
  assert.equal(user.result.isError, true);
  assert.equal(textOf(user.result), 'No profile yet. Call create_profile first.');
  assert.equal(user.result.structuredContent, undefined);
  const crash = await server.call('fail_crash', {});
  assert.equal(crash.result.isError, true);
  assert.match(textOf(crash.result), /fail_crash failed because of an unexpected internal error/);
  assert.doesNotMatch(textOf(crash.result), /kaboom/);
  await server.close();
  assert.match(server.stderr, /kaboom internal detail/);
  assert.match(server.stderr, /at /, 'stack trace is logged');
});

test('non-object results are wrapped as { result }', async () => {
  const server = launch({ fixture: true });
  await server.initialize();
  assert.deepEqual((await server.call('primitive', {})).result.structuredContent, { result: 42 });
  assert.deepEqual((await server.call('array', {})).result.structuredContent, { result: [1, 2] });
  assert.deepEqual((await server.call('nothing', {})).result.structuredContent, { result: null });
  // A call without "arguments" is validated as {}.
  assert.deepEqual((await server.call('primitive')).result.structuredContent, { result: 42 });
  await server.close();
});

test('invalid arguments become an isError tool result in plain English that names each field', async () => {
  const server = launch({ fixture: true });
  await server.initialize();
  const bad = await server.call('strict', {
    limit: 500, status: 'maybe', tags: [], baseDraftId: 5, bogus: true,
    facts: [{ label: 'ok', content: 'fine', extra: 1 }, { label: 'missing content' }], ref: 'G12',
  });
  assert.equal(bad.result.isError, true);
  const text = textOf(bad.result);
  for (const expected of [
    'Invalid arguments for strict:',
    '- name is required.',
    '- limit must be at most 200 (got 500).',
    '- status must be one of: "confirmed", "pending", "all" (got "maybe").',
    '- tags must have at least 1 item (got 0).',
    '- baseDraftId must be a string or null (got the integer 5).',
    '- bogus is not an allowed field. Allowed fields: name, limit, status, tags, baseDraftId, facts, ref.',
    '- facts[0].extra is not an allowed field of facts[0]. Allowed fields: label, content.',
    '- facts[1].content is required.',
    '- ref does not match any of the allowed forms. Closest form: ref must match the pattern ^F[0-9]+$ (got "G12").',
    'Fix these and call strict again.',
  ]) assert.ok(text.includes(expected), `missing "${expected}" in:\n${text}`);
  const arrayArgs = await server.call('strict', ['not', 'an', 'object']);
  assert.match(textOf(arrayArgs.result), /The arguments must be an object \(got an array\)\./);
  const good = await server.call('strict', { name: 'Ada', limit: 5, status: 'all', tags: ['x'], baseDraftId: null, facts: [{ content: 'c' }], ref: 'F12' });
  assert.ok(!good.result.isError, textOf(good.result));
  assert.equal(good.result.structuredContent.ref, 'F12');
  await server.close();
});

test('validateArguments covers the supported JSON-Schema subset', () => {
  const ok = (schema, value) => assert.deepEqual(validateArguments(schema, value), [], JSON.stringify(value));
  const bad = (schema, value, pattern) => assert.match(validateArguments(schema, value).join(' | '), pattern);
  bad({ type: 'integer' }, 2.5, /must be an integer \(got the number 2\.5\)/);
  ok({ type: 'number' }, 2.5);
  bad({ type: 'number' }, Number.NaN, /must be a number/);
  bad({ type: 'boolean' }, 'true', /must be a boolean \(got the string "true"\)/);
  ok({ type: ['string', 'null'] }, null);
  bad({ type: 'null' }, 0, /must be null/);
  bad({ type: 'string', minLength: 1 }, '', /must not be empty/);
  bad({ type: 'string', minLength: 3 }, 'ab', /at least 3 characters long \(got 2\)/);
  bad({ type: 'string', maxLength: 2 }, 'abc', /at most 2 characters long \(got 3\)/);
  ok({ type: 'string', maxLength: 2 }, '🚀✓'); // code points, not UTF-16 units
  bad({ type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, '5 Dec', /must match the pattern/);
  ok({ type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, '2026-12-05');
  bad({ type: 'number', minimum: 1 }, 0, /must be at least 1 \(got 0\)/);
  bad({ type: 'number', exclusiveMaximum: 1 }, 1, /must be less than 1/);
  bad({ type: 'array', maxItems: 1 }, [1, 2], /at most 1 item \(got 2\)/);
  bad({ type: 'array', items: { type: 'string' } }, ['a', 3], /^arguments\[1\] must be a string \(got the integer 3\)\.$/);
  bad({ const: 'x' }, 'y', /must be "x"/);
  ok({ enum: [null, 'a'] }, null);
  ok({ oneOf: [{ type: 'integer' }, { type: 'string' }] }, 3);
  bad({ oneOf: [{ type: 'integer' }, { type: 'number' }] }, 3, /matches more than one of the allowed forms/);
  bad({ oneOf: [{ type: 'integer' }, { type: 'string' }] }, true, /does not match any of the allowed forms/);
  bad({ type: 'object', additionalProperties: { type: 'integer' } }, { a: 'x' }, /a must be an integer/);
  ok({ type: 'object', properties: { a: { type: 'string' } } }, { a: undefined, b: 1 }); // undefined is absent; extra fields allowed by default
  ok({ type: 'object', description: 'unknown keywords are ignored', $comment: 'x' }, {});
});

// --- Modern (2026-07-28) per-request metadata -----------------------------------------------------

test('modern clients: server/discover, per-request _meta, resultType and version errors', async () => {
  const server = launch();
  const discover = await server.request('server/discover', { _meta: META });
  assert.equal(discover.result.resultType, 'complete');
  assert.deepEqual(discover.result.supportedVersions, [...MODERN_PROTOCOL_VERSIONS, ...LEGACY_PROTOCOL_VERSIONS]);
  assert.deepEqual(discover.result.capabilities, { tools: { listChanged: false } });
  assert.equal(discover.result._meta['io.modelcontextprotocol/serverInfo'].name, 'application-copilot');
  assert.match(discover.result.instructions, /Never invent experience/);
  assert.ok(Number.isInteger(discover.result.ttlMs) && discover.result.ttlMs >= 0);
  assert.equal(discover.result.cacheScope, 'public');

  const listed = await server.request('tools/list', { _meta: META });
  assert.equal(listed.result.resultType, 'complete');
  assert.ok(Number.isInteger(listed.result.ttlMs) && listed.result.ttlMs >= 0, 'tools/list carries the required caching hints');
  assert.equal(listed.result.cacheScope, 'public');
  assert.ok(listed.result.tools.some(tool => tool.name === 'get_workspace'));
  const called = await server.request('tools/call', { name: 'get_workspace', arguments: {}, _meta: META });
  assert.equal(called.result.resultType, 'complete');
  assert.ok(!called.result.isError);
  if (!HAS_REAL_TOOLS) assert.deepEqual(called.result.structuredContent.protocol, { era: 'modern', version: '2026-07-28', client: { name: 'test-client', version: '1.0.0' } });

  const unsupported = await server.request('tools/list', { _meta: { ...META, 'io.modelcontextprotocol/protocolVersion': '2099-01-01' } });
  assert.equal(unsupported.error.code, -32022);
  assert.deepEqual(unsupported.error.data, { supported: [...MODERN_PROTOCOL_VERSIONS, ...LEGACY_PROTOCOL_VERSIONS], requested: '2099-01-01' });
  const noCapabilities = await server.request('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } });
  assert.equal(noCapabilities.error.code, -32602);
  // A legacy-only client probing server/discover gets an error, so a dual-era client falls back to initialize.
  const legacyProbe = await server.request('server/discover', {});
  assert.equal(legacyProbe.error.code, -32602);
  assert.equal((await server.initialize('2025-06-18')).result.protocolVersion, '2025-06-18');
  await server.close();
});

// --- In-process API -------------------------------------------------------------------------------

test('handle() works in-process and the tool registry is checked up front', async () => {
  const server = createMcpServer({ name: 'unit', version: '1.0.0', log: { write() {} }, tools: [
    { name: 'ok', inputSchema: { type: 'object' }, handler: async (args, ctx) => ({ toolName: ctx.toolName, era: ctx.era }) },
    { name: 'user', inputSchema: { type: 'object' }, handler: () => { throw new ToolError('Fix the input.'); } },
  ] });
  assert.equal(await server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  const result = await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ok', arguments: {} } });
  assert.deepEqual(result.result.structuredContent, { toolName: 'ok', era: 'legacy' });
  const user = await server.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'user' } });
  assert.deepEqual(user.result, { content: [{ type: 'text', text: 'Fix the input.' }], isError: true });
  assert.throws(() => createMcpServer({ name: 'x', version: '1', tools: [{ name: 'a', inputSchema: { type: 'object' }, handler() {} }, { name: 'a', inputSchema: { type: 'object' }, handler() {} }] }), /Duplicate tool name/);
  assert.throws(() => createMcpServer({ name: 'x', version: '1', tools: [{ name: 'bad name', inputSchema: { type: 'object' }, handler() {} }] }), /Invalid tool name/);
  assert.throws(() => createMcpServer({ name: 'x', version: '1', tools: [{ name: 'a', inputSchema: { type: 'string' }, handler() {} }] }), /inputSchema of type "object"/);
  assert.throws(() => createMcpServer({ name: 'x', version: '1', tools: [{ name: 'a', inputSchema: { type: 'object' } }] }), /handler function/);
});
