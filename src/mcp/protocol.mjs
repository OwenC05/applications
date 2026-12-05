// Zero-dependency MCP server over stdio: newline-delimited JSON-RPC 2.0.
//
// Speaks both protocol eras of the current MCP specification:
// - "legacy" revisions (2025-11-25 and earlier) open with an `initialize` handshake;
// - "modern" revisions (2026-07-28) carry the protocol version in every request's
//   `_meta` and expose `server/discover`. Dual-era clients probe with
//   `server/discover` first and fall back to `initialize` on any other error.
//
// stdout carries protocol messages only; every log line goes to the `log` stream
// (stderr by default). Requests are handled one at a time in arrival order.
import { StringDecoder } from 'node:string_decoder';

export const MODERN_PROTOCOL_VERSIONS = Object.freeze(['2026-07-28']);
export const LEGACY_PROTOCOL_VERSIONS = Object.freeze(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']);
export const SUPPORTED_PROTOCOL_VERSIONS = Object.freeze([...MODERN_PROTOCOL_VERSIONS, ...LEGACY_PROTOCOL_VERSIONS]);
export const MIN_NODE_MAJOR = 24;

export const ErrorCode = Object.freeze({
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  UNSUPPORTED_PROTOCOL_VERSION: -32022,
});

const META_VERSION = 'io.modelcontextprotocol/protocolVersion';
const META_CLIENT_INFO = 'io.modelcontextprotocol/clientInfo';
const META_CLIENT_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities';
const META_SERVER_INFO = 'io.modelcontextprotocol/serverInfo';
const TOOL_NAME = /^[A-Za-z0-9_.-]{1,128}$/;
// Modern-era caching hints, required on server/discover and tools/list. The tool list is fixed for
// the life of the process and holds no user data.
const CACHE_HINTS = Object.freeze({ ttlMs: 300_000, cacheScope: 'public' });
const MAX_REPORTED_ERRORS = 10;

/** A user-fixable problem. Its message is shown to the model as a tool error (`isError: true`). */
export class ToolError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'ToolError';
  }
}

/** Returns a plain-English problem if this Node.js is too old to run the server, else null. */
export function nodeVersionError(versions = process.versions) {
  const major = Number.parseInt(String(versions?.node ?? '').split('.')[0], 10);
  if (Number.isInteger(major) && major >= MIN_NODE_MAJOR) return null;
  return `Application Copilot needs Node.js ${MIN_NODE_MAJOR} or newer, but this is Node.js ${versions?.node ?? 'unknown'}. Install the current LTS from https://nodejs.org, then restart the app that started this server.`;
}

// ---------------------------------------------------------------------------
// JSON-Schema subset validator.
// Supports: type (incl. arrays of types), properties, required, additionalProperties:false
// (or a schema), enum, const, items, minItems/maxItems, minLength/maxLength (code points),
// minimum/maximum, exclusiveMinimum/exclusiveMaximum, pattern, anyOf, oneOf.
// Unknown keywords (description, default, title, …) are ignored.

/** Validates `value` against `schema`. Returns a list of plain-English problems (empty when valid). */
export function validateArguments(schema, value) {
  const errors = [];
  check(schema, value, [], errors);
  return errors;
}

function check(schema, value, path, errors) {
  if (!isObject(schema)) return;
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some(type => hasType(value, type))) {
      errors.push(`${describe(path)} must be ${types.map(article).join(' or ')} (got ${typeName(value)}).`);
      return;
    }
  }
  if (schema.const !== undefined && !sameJson(value, schema.const)) {
    errors.push(`${describe(path)} must be ${JSON.stringify(schema.const)}.`);
  }
  if (Array.isArray(schema.enum) && !schema.enum.some(option => sameJson(option, value))) {
    errors.push(`${describe(path)} must be one of: ${schema.enum.map(option => JSON.stringify(option)).join(', ')} (got ${preview(value)}).`);
  }
  if (typeof value === 'string') {
    const length = [...value].length;
    if (Number.isFinite(schema.minLength) && length < schema.minLength) {
      errors.push(schema.minLength === 1 ? `${describe(path)} must not be empty.` : `${describe(path)} must be at least ${schema.minLength} characters long (got ${length}).`);
    }
    if (Number.isFinite(schema.maxLength) && length > schema.maxLength) {
      errors.push(`${describe(path)} must be at most ${schema.maxLength} characters long (got ${length}).`);
    }
    if (typeof schema.pattern === 'string' && !safePattern(schema.pattern).test(value)) {
      errors.push(`${describe(path)} must match the pattern ${schema.pattern} (got ${preview(value)}).`);
    }
  }
  if (typeof value === 'number') {
    if (Number.isFinite(schema.minimum) && value < schema.minimum) errors.push(`${describe(path)} must be at least ${schema.minimum} (got ${value}).`);
    if (Number.isFinite(schema.maximum) && value > schema.maximum) errors.push(`${describe(path)} must be at most ${schema.maximum} (got ${value}).`);
    if (Number.isFinite(schema.exclusiveMinimum) && value <= schema.exclusiveMinimum) errors.push(`${describe(path)} must be greater than ${schema.exclusiveMinimum} (got ${value}).`);
    if (Number.isFinite(schema.exclusiveMaximum) && value >= schema.exclusiveMaximum) errors.push(`${describe(path)} must be less than ${schema.exclusiveMaximum} (got ${value}).`);
  }
  if (Array.isArray(value)) {
    if (Number.isFinite(schema.minItems) && value.length < schema.minItems) {
      errors.push(`${describe(path)} must have at least ${schema.minItems} ${plural(schema.minItems, 'item')} (got ${value.length}).`);
    }
    if (Number.isFinite(schema.maxItems) && value.length > schema.maxItems) {
      errors.push(`${describe(path)} must have at most ${schema.maxItems} ${plural(schema.maxItems, 'item')} (got ${value.length}).`);
    }
    if (isObject(schema.items)) value.forEach((item, index) => check(schema.items, item, [...path, index], errors));
  }
  if (isObject(value)) {
    const properties = isObject(schema.properties) ? schema.properties : {};
    for (const key of Array.isArray(schema.required) ? schema.required : []) {
      if (value[key] === undefined) errors.push(`${describe([...path, key])} is required.`);
    }
    for (const [key, child] of Object.entries(value)) {
      if (Object.hasOwn(properties, key)) {
        if (child !== undefined) check(properties[key], child, [...path, key], errors);
      } else if (schema.additionalProperties === false) {
        const allowed = Object.keys(properties);
        errors.push(`${describe([...path, key])} is not an allowed field${path.length ? ` of ${describe(path)}` : ''}. ${allowed.length ? `Allowed fields: ${allowed.join(', ')}.` : 'No fields are allowed here.'}`);
      } else if (isObject(schema.additionalProperties)) {
        check(schema.additionalProperties, child, [...path, key], errors);
      }
    }
  }
  if (Array.isArray(schema.anyOf) && schema.anyOf.length) {
    const results = schema.anyOf.map(branch => validateAt(branch, value, path));
    if (!results.some(result => result.length === 0)) errors.push(...closestMismatch(path, results));
  }
  if (Array.isArray(schema.oneOf) && schema.oneOf.length) {
    const results = schema.oneOf.map(branch => validateAt(branch, value, path));
    const matches = results.filter(result => result.length === 0).length;
    if (matches === 0) errors.push(...closestMismatch(path, results));
    else if (matches > 1) errors.push(`${describe(path)} matches more than one of the allowed forms; make it match exactly one.`);
  }
}

function validateAt(schema, value, path) {
  const errors = [];
  check(schema, value, path, errors);
  return errors;
}

function closestMismatch(path, results) {
  const closest = results.reduce((best, result) => (result.length < best.length ? result : best));
  return [`${describe(path)} does not match any of the allowed forms. Closest form: ${closest.join(' ')}`];
}

function describe(path) {
  if (!path.length) return 'The arguments';
  return path.reduce((text, part) => (typeof part === 'number' ? `${text}[${part}]` : text ? `${text}.${part}` : part), typeof path[0] === 'number' ? 'arguments' : '');
}

function hasType(value, type) {
  switch (type) {
    case 'object': return isObject(value);
    case 'array': return Array.isArray(value);
    case 'string': return typeof value === 'string';
    case 'integer': return Number.isInteger(value);
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'boolean': return typeof value === 'boolean';
    case 'null': return value === null;
    default: return true;
  }
}

function typeName(value) {
  if (value === null) return 'null';
  if (value === undefined) return 'nothing';
  if (Array.isArray(value)) return 'an array';
  if (Number.isInteger(value)) return `the integer ${value}`;
  if (typeof value === 'number') return `the number ${value}`;
  if (typeof value === 'string') return `the string ${preview(value)}`;
  if (typeof value === 'boolean') return `the boolean ${value}`;
  return 'an object';
}

function article(type) {
  return ({ object: 'an object', array: 'an array', integer: 'an integer', null: 'null' })[type] ?? `a ${type}`;
}

function preview(value) {
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

function plural(count, word) {
  return count === 1 ? word : `${word}s`;
}

const patternCache = new Map();
function safePattern(source) {
  if (!patternCache.has(source)) {
    let regex;
    try { regex = new RegExp(source, 'u'); } catch { regex = new RegExp(source); }
    patternCache.set(source, regex);
  }
  return patternCache.get(source);
}

function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// ---------------------------------------------------------------------------
// Server

/**
 * Creates an MCP server for `tools`, each `{ name, title, description, inputSchema, outputSchema?,
 * annotations, handler(args, ctx) }`. `handler` may be async; it returns an object (anything else is
 * wrapped as `{ result }`), throws `ToolError` for user-fixable problems, and any other throw becomes a
 * generic tool error with the stack logged.
 */
export function createMcpServer({ name, title, version, instructions, tools = [], log = process.stderr, debug = false } = {}) {
  if (typeof name !== 'string' || !name) throw new TypeError('createMcpServer needs a server name.');
  if (typeof version !== 'string' || !version) throw new TypeError('createMcpServer needs a server version.');
  const registry = new Map();
  for (const tool of tools) {
    if (!isObject(tool) || typeof tool.name !== 'string' || !TOOL_NAME.test(tool.name)) throw new TypeError(`Invalid tool name: ${JSON.stringify(tool?.name)}`);
    if (registry.has(tool.name)) throw new TypeError(`Duplicate tool name: ${tool.name}`);
    if (typeof tool.handler !== 'function') throw new TypeError(`Tool ${tool.name} needs a handler function.`);
    if (!isObject(tool.inputSchema) || tool.inputSchema.type !== 'object') throw new TypeError(`Tool ${tool.name} needs an inputSchema of type "object".`);
    registry.set(tool.name, tool);
  }
  const serverInfo = { name, ...(title ? { title } : {}), version };
  const writeLog = line => {
    try { log?.write?.(`[${name}] ${line}\n`); } catch { /* logging must never break the protocol */ }
  };
  const listing = [...registry.values()].map(tool => ({
    name: tool.name,
    ...(tool.title ? { title: tool.title } : {}),
    ...(tool.description ? { description: tool.description } : {}),
    inputSchema: tool.inputSchema,
    ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
    ...(tool.annotations ? { annotations: tool.annotations } : {}),
  }));

  // Legacy-era state for this stdio process, set by `initialize`. Modern requests carry their own.
  const session = { protocolVersion: null, clientInfo: null };

  /** Handles one parsed JSON-RPC message. Resolves to the response object, or null when none is due. Never rejects. */
  async function handle(message) {
    try {
      return await dispatch(message);
    } catch (error) {
      const id = isObject(message) && validId(message.id) ? message.id : null;
      if (error instanceof RpcFailure) return failure(id, error.code, error.message, error.data);
      writeLog(`internal error: ${error?.stack || error}`);
      return failure(id, ErrorCode.INTERNAL_ERROR, 'Internal error');
    }
  }

  async function dispatch(message) {
    if (Array.isArray(message)) return failure(null, ErrorCode.INVALID_REQUEST, 'Invalid Request: JSON-RPC batches are not supported (removed from MCP in 2025-06-18). Send one message per line.');
    if (!isObject(message)) return failure(null, ErrorCode.INVALID_REQUEST, 'Invalid Request: a message must be a JSON object.');
    const isNotification = !Object.hasOwn(message, 'id');
    if (typeof message.method !== 'string') {
      if (!isNotification && (Object.hasOwn(message, 'result') || Object.hasOwn(message, 'error'))) {
        if (debug) writeLog(`ignoring response from client for id ${JSON.stringify(message.id)}`);
        return null; // A response to a request we never send.
      }
      if (isNotification) return null;
      return failure(validId(message.id) ? message.id : null, ErrorCode.INVALID_REQUEST, 'Invalid Request: "method" must be a string.');
    }
    if (message.jsonrpc !== '2.0') return isNotification ? null : failure(validId(message.id) ? message.id : null, ErrorCode.INVALID_REQUEST, 'Invalid Request: "jsonrpc" must be "2.0".');
    if (!isNotification && !validId(message.id)) return failure(null, ErrorCode.INVALID_REQUEST, 'Invalid Request: "id" must be a string or a number.');
    if (message.params !== undefined && !isObject(message.params)) {
      if (isNotification) return null;
      return Array.isArray(message.params)
        ? failure(message.id, ErrorCode.INVALID_PARAMS, 'Invalid params: "params" must be an object.')
        : failure(message.id, ErrorCode.INVALID_REQUEST, 'Invalid Request: "params" must be an object.');
    }
    if (debug) writeLog(`<- ${message.method}${isNotification ? ' (notification)' : ` #${JSON.stringify(message.id)}`}`);
    if (isNotification) return null; // notifications/initialized, notifications/cancelled and anything else: nothing to send.

    const params = message.params ?? {};
    const meta = isObject(params._meta) ? params._meta : {};
    const requested = meta[META_VERSION];
    let era = 'legacy';
    if (requested !== undefined && !LEGACY_PROTOCOL_VERSIONS.includes(requested)) {
      if (!MODERN_PROTOCOL_VERSIONS.includes(requested)) {
        return failure(message.id, ErrorCode.UNSUPPORTED_PROTOCOL_VERSION, 'Unsupported protocol version', { supported: [...SUPPORTED_PROTOCOL_VERSIONS], requested });
      }
      if (!isObject(meta[META_CLIENT_CAPABILITIES])) {
        return failure(message.id, ErrorCode.INVALID_PARAMS, `Invalid params: _meta["${META_CLIENT_CAPABILITIES}"] is required.`);
      }
      era = 'modern';
    }
    const context = {
      era,
      protocolVersion: era === 'modern' ? requested : session.protocolVersion,
      clientInfo: era === 'modern' ? (isObject(meta[META_CLIENT_INFO]) ? meta[META_CLIENT_INFO] : null) : session.clientInfo,
    };
    const reply = (result, { cacheable = false } = {}) => success(message.id, era === 'modern'
      ? { resultType: 'complete', ...result, ...(cacheable ? CACHE_HINTS : {}), _meta: { ...(result._meta || {}), [META_SERVER_INFO]: serverInfo } }
      : result);

    switch (message.method) {
      case 'initialize': {
        const asked = params.protocolVersion;
        session.protocolVersion = LEGACY_PROTOCOL_VERSIONS.includes(asked) ? asked : LEGACY_PROTOCOL_VERSIONS[0];
        session.clientInfo = isObject(params.clientInfo) ? params.clientInfo : null;
        if (debug) writeLog(`initialize: client asked ${JSON.stringify(asked)}, answering ${session.protocolVersion}`);
        return success(message.id, {
          protocolVersion: session.protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo,
          ...(typeof instructions === 'string' && instructions ? { instructions } : {}),
        });
      }
      case 'server/discover':
        if (era !== 'modern') return failure(message.id, ErrorCode.INVALID_PARAMS, `Invalid params: server/discover needs _meta["${META_VERSION}"] set to one of ${MODERN_PROTOCOL_VERSIONS.join(', ')}. Clients on ${LEGACY_PROTOCOL_VERSIONS[0]} or earlier should call initialize.`);
        return reply({
          supportedVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
          capabilities: { tools: { listChanged: false } },
          ...(typeof instructions === 'string' && instructions ? { instructions } : {}),
        }, { cacheable: true });
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools: listing }, { cacheable: true });
      case 'tools/call':
        return reply(await callTool(params, context));
      default:
        return failure(message.id, ErrorCode.METHOD_NOT_FOUND, `Method not found: ${message.method}`);
    }
  }

  // Resolves to a CallToolResult; protocol-level problems throw RpcFailure, which handle() turns into a JSON-RPC error.
  async function callTool(params, context) {
    if (typeof params.name !== 'string' || !params.name) throw new RpcFailure(ErrorCode.INVALID_PARAMS, 'Invalid params: "name" must be the name of a tool.');
    const tool = registry.get(params.name);
    if (!tool) throw new RpcFailure(ErrorCode.INVALID_PARAMS, `Unknown tool: ${params.name}. Call tools/list to see the available tools.`);
    const args = params.arguments ?? {};
    const problems = validateArguments(tool.inputSchema, args);
    if (problems.length) {
      const shown = problems.slice(0, MAX_REPORTED_ERRORS);
      const more = problems.length - shown.length;
      return toolError(`Invalid arguments for ${tool.name}:\n${shown.map(problem => `- ${problem}`).join('\n')}${more > 0 ? `\n- …and ${more} more.` : ''}\nFix these and call ${tool.name} again.`);
    }
    try {
      const value = await tool.handler(args, { ...context, toolName: tool.name, log: writeLog });
      const structured = isObject(value) ? value : { result: value === undefined ? null : value };
      return { content: [{ type: 'text', text: JSON.stringify(structured, null, 2) }], structuredContent: structured };
    } catch (error) {
      if (error instanceof ToolError || error?.name === 'ToolError') return toolError(String(error.message || 'The tool could not complete this request.'));
      writeLog(`tool ${tool.name} failed: ${error?.stack || error}`);
      return toolError(`${tool.name} failed because of an unexpected internal error. Nothing about the request needs to change; the details were written to the server log. Try again, and tell the student if it keeps failing.`);
    }
  }

  /** Reads newline-delimited JSON-RPC from `input` and writes responses to `output`. Resolves after input ends and every queued request is answered. */
  function serve(input = process.stdin, output = process.stdout) {
    return new Promise(resolve => {
      const decoder = new StringDecoder('utf8');
      let buffer = '';
      let first = true;
      let ended = false;
      let queue = Promise.resolve();
      const restoreConsole = output === process.stdout ? guardConsole(writeLog) : () => {};
      const enqueue = task => { queue = queue.then(task).catch(error => writeLog(`queue error: ${error?.stack || error}`)); };
      const write = response => new Promise(done => {
        if (!response) return done();
        try {
          output.write(`${JSON.stringify(response)}\n`, () => done());
        } catch (error) {
          writeLog(`could not write a response: ${error?.message || error}`);
          done();
        }
      });
      const processLine = rawLine => {
        let line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
        if (first) { line = line.replace(/^﻿/, ''); first = false; }
        if (!line.trim()) return;
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          writeLog(`parse error on input line (${line.length} chars)`);
          enqueue(() => write(failure(null, ErrorCode.PARSE_ERROR, 'Parse error: each line must be one complete JSON-RPC message.')));
          return;
        }
        enqueue(async () => write(await handle(message)));
      };
      const drain = () => {
        let index;
        while ((index = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, index);
          buffer = buffer.slice(index + 1);
          processLine(line);
        }
      };
      const finish = () => {
        if (ended) return;
        ended = true;
        buffer += decoder.end();
        drain();
        if (buffer) processLine(buffer);
        buffer = '';
        queue.then(() => { restoreConsole(); resolve(); });
      };
      input.on('data', chunk => {
        buffer += typeof chunk === 'string' ? chunk : decoder.write(chunk);
        drain();
      });
      input.on('end', finish);
      input.on('close', finish);
      input.on('error', error => { writeLog(`input error: ${error?.message || error}`); finish(); });
      output.on?.('error', error => writeLog(`output error: ${error?.message || error}`));
      input.resume?.();
    });
  }

  return { serve, handle };
}

class RpcFailure extends Error {
  constructor(code, message, data) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

function toolError(text) {
  return { content: [{ type: 'text', text }], isError: true };
}

function success(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function failure(id, code, message, data) {
  return { jsonrpc: '2.0', id, error: { code, message, ...(data === undefined ? {} : { data }) } };
}

function validId(id) {
  return typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id));
}

// While serving on process.stdout, console.log/info/debug would corrupt the protocol stream:
// send them to the log instead.
function guardConsole(writeLog) {
  const saved = { log: console.log, info: console.info, debug: console.debug };
  const redirect = (...args) => writeLog(args.map(arg => (typeof arg === 'string' ? arg : safeInspect(arg))).join(' '));
  console.log = redirect;
  console.info = redirect;
  console.debug = redirect;
  return () => Object.assign(console, saved);
}

function safeInspect(value) {
  try { return JSON.stringify(value); } catch { return String(value); }
}
