// Finds, or starts, the local workspace app (src/server.mjs) for the open_workspace and
// get_workspace tools.
//
// - Every path comes from this file's location (the plugin root), never from the working
//   directory: Claude Code starts the MCP server in the user's project folder, Codex in the
//   plugin cache.
// - The app is recognised by `GET /api/status` answering JSON with `app: 'application-copilot'`.
//   Anything else answering on the port is "another program", and we never start a second copy.
// - The browser is opened without a shell; the URL is always one we built ourselves and is passed
//   as a plain argument.
import { spawn as nodeSpawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePort } from '../paths.mjs';
import { ToolError } from './protocol.mjs';

export const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const APP_MARKER = 'application-copilot';
export const PROBE_TIMEOUT_MS = 800;
export const START_TIMEOUT_MS = 8000;
// COPILOT_START_TIMEOUT_SECONDS (whole seconds, 1 to MAX_START_TIMEOUT_SECONDS) changes how long
// open_workspace waits for the app it started, for a machine too busy to start it in 8 s. The
// end-to-end test sets 30. Anything else, or nothing, means START_TIMEOUT_MS.
export const MAX_START_TIMEOUT_SECONDS = 120;
// The app open_workspace starts exits after this many idle minutes (src/server.mjs reads
// COPILOT_IDLE_EXIT_MINUTES), so it does not outlive the session by days. A value already set in
// the environment wins.
export const IDLE_EXIT_MINUTES = 120;

const sleep = ms => new Promise(done => setTimeout(done, ms));
const nonEmptyEnv = value => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

/** How long open_workspace waits for the app to answer, in ms: COPILOT_START_TIMEOUT_SECONDS when valid. */
export function startTimeout(env = process.env) {
  const raw = nonEmptyEnv(env?.COPILOT_START_TIMEOUT_SECONDS);
  const seconds = raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : NaN;
  return seconds >= 1 && seconds <= MAX_START_TIMEOUT_SECONDS ? seconds * 1000 : START_TIMEOUT_MS;
}

/** The workspace link for a port. 127.0.0.1, not localhost: the app listens on IPv4 loopback only. */
export function appUrl(port) {
  return `http://127.0.0.1:${port}/`;
}

/**
 * Asks whatever listens on `port` whether it is the workspace app.
 * Resolves to one of:
 * - `{ state: 'running', info: { version, dataDir } }`: the app answered;
 * - `{ state: 'none' }`: nothing listens on the port;
 * - `{ state: 'other', detail }`: something else answered;
 * - `{ state: 'unknown', detail }`: no answer in time, or an unexpected network error.
 * Never rejects, and never returns the app's session token.
 */
export async function probeApp({ port, fetchImpl = globalThis.fetch, timeoutMs = PROBE_TIMEOUT_MS } = {}) {
  let response;
  try {
    response = await fetchImpl(`http://127.0.0.1:${port}/api/status`, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual', headers: { accept: 'application/json' } });
  } catch (error) {
    const code = error?.cause?.code ?? error?.code;
    if (code === 'ECONNREFUSED') return { state: 'none' };
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    return { state: 'unknown', detail: timedOut ? `nothing answered within ${timeoutMs} ms` : String(code ?? error?.message ?? error) };
  }
  let body = null;
  try { body = JSON.parse(await response.text()); } catch { /* not JSON: another program */ }
  if (response.ok && body && typeof body === 'object' && body.app === APP_MARKER) {
    return { state: 'running', info: { version: typeof body.version === 'string' ? body.version : null, dataDir: typeof body.dataDir === 'string' ? body.dataDir : null } };
  }
  return { state: 'other', detail: `it answered HTTP ${response.status}${body ? '' : ' without JSON'}` };
}

/** True when nothing listens on 127.0.0.1:`port` (we could bind it ourselves). */
export function portIsFree(port, host = '127.0.0.1') {
  return new Promise(resolve => {
    const server = net.createServer();
    server.unref();
    server.once('error', () => resolve(false));
    server.listen({ port, host, exclusive: true }, () => server.close(() => resolve(true)));
  });
}

/** The command that opens `url` in the default browser: rundll32 on Windows, `open` on macOS, `xdg-open` elsewhere. */
export function browserCommand(url, { platform = process.platform, env = process.env } = {}) {
  if (platform === 'win32') {
    // Absolute path, so a rundll32.exe earlier on PATH (or in the working directory) is never run.
    const root = env.SystemRoot || env.SYSTEMROOT || env.windir || env.WINDIR || 'C:\\Windows';
    return { command: path.win32.join(root, 'System32', 'rundll32.exe'), args: ['url.dll,FileProtocolHandler', url] };
  }
  if (platform === 'darwin') return { command: 'open', args: [url] };
  return { command: 'xdg-open', args: [url] };
}

/** Opens `url` in the browser, detached and without a shell. Resolves to whether the opener started. */
export function openBrowser(url, { platform = process.platform, env = process.env, spawnImpl = nodeSpawn } = {}) {
  const { command, args } = browserCommand(url, { platform, env });
  return new Promise(resolve => {
    let child;
    try {
      child = spawnImpl(command, args, { detached: true, stdio: 'ignore', windowsHide: true, shell: false });
    } catch {
      resolve(false);
      return;
    }
    child.once('error', () => resolve(false));
    child.once('spawn', () => { child.unref?.(); resolve(true); });
  });
}

const samePath = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return true; // Unknown: don't warn.
  const norm = value => path.resolve(value).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
};

/** A warning when the running app keeps its data somewhere other than this server, else null. */
export function dataDirWarning(info, dataDir) {
  if (!info?.dataDir || samePath(info.dataDir, dataDir)) return null;
  return `The workspace app that is running uses a different data folder (${info.dataDir}) from these tools (${dataDir}), so it will not show what is saved here. Ask the student to close that app (Ctrl+C in its window), then call open_workspace to start one on the right folder.`;
}

function portTaken(port, detail) {
  return new ToolError(`Port ${port} is used by another program (${detail}), so the workspace app cannot start there. Ask the student to close that program, or to choose a free port by setting the COPILOT_PORT environment variable (for example COPILOT_PORT=4318) before starting this assistant and the workspace app. Codex does not pass COPILOT_PORT through, so with Codex free port ${port} instead.`);
}

/**
 * open_workspace: returns `{ url, started, pid?, browserOpened, dataDir }` (plus `warning` when the
 * running app uses a different data folder). Starts the app detached when nothing answers:
 * `process.execPath <pluginRoot>/src/server.mjs` with COPILOT_DATA_DIR and COPILOT_PORT set (and
 * COPILOT_IDLE_EXIT_MINUTES, so an app nobody uses stops on its own after the session), then
 * polls for up to `startTimeoutMs` (8 s, or COPILOT_START_TIMEOUT_SECONDS). Throws ToolError for
 * problems the student can fix.
 */
export async function openWorkspace({
  dataDir, env = process.env, open = true, pluginRoot = PLUGIN_ROOT, fetchImpl = globalThis.fetch,
  spawnImpl = nodeSpawn, platform = process.platform, execPath = process.execPath,
  startTimeoutMs = startTimeout(env), pollMs = 150, isPortFree = portIsFree,
} = {}) {
  let port;
  try {
    port = resolvePort(env);
  } catch (error) {
    throw new ToolError(`${error.message} Fix or remove COPILOT_PORT (and PORT) in the environment that starts this assistant, then try again. The default port is 4317.`);
  }
  const url = appUrl(port);
  let probe = await probeApp({ port, fetchImpl });
  if (probe.state === 'unknown') {
    if (await isPortFree(port)) probe = { state: 'none' };
    else {
      probe = await probeApp({ port, fetchImpl, timeoutMs: 2000 });
      if (probe.state === 'unknown' || probe.state === 'none') throw portTaken(port, probe.detail ?? 'it does not answer like the workspace app');
    }
  }
  if (probe.state === 'other') throw portTaken(port, probe.detail);

  let started = false;
  let pid;
  if (probe.state !== 'running') {
    const script = path.join(pluginRoot, 'src', 'server.mjs');
    let child;
    try {
      child = spawnImpl(execPath, [script], {
        cwd: pluginRoot, detached: true, stdio: 'ignore', windowsHide: true, shell: false,
        env: { ...env, COPILOT_DATA_DIR: dataDir, COPILOT_PORT: String(port), COPILOT_IDLE_EXIT_MINUTES: nonEmptyEnv(env.COPILOT_IDLE_EXIT_MINUTES) ?? String(IDLE_EXIT_MINUTES) },
      });
    } catch (error) {
      throw new ToolError(`Could not start the workspace app (${error?.message ?? error}). Ask the student to run "npm start" in ${pluginRoot} and open ${url}.`);
    }
    let exited = null;
    let spawnError = null;
    child.once?.('exit', (code, signal) => { exited = { code, signal }; });
    child.once?.('error', error => { spawnError = error; });
    child.unref?.();
    pid = child.pid;
    const deadline = Date.now() + startTimeoutMs;
    while (Date.now() < deadline) {
      await sleep(pollMs);
      if (spawnError) throw new ToolError(`Could not start the workspace app (${spawnError.message}). Ask the student to run "npm start" in ${pluginRoot} and open ${url}.`);
      probe = await probeApp({ port, fetchImpl });
      if (probe.state === 'running') { started = true; break; }
      if (probe.state === 'other') throw portTaken(port, probe.detail);
      if (exited) throw new ToolError(`The workspace app stopped while starting (exit code ${exited.code ?? exited.signal}). Ask the student to run "npm start" in ${pluginRoot} to see the error.`);
    }
    const waited = Math.round(startTimeoutMs / 1000);
    if (!started) throw new ToolError(`The workspace app did not answer on ${url} within ${waited} second${waited === 1 ? '' : 's'}. It may still be starting: call open_workspace again in a few seconds. If it keeps failing, ask the student to run "npm start" in ${pluginRoot}.`);
  }

  const skipBrowser = open === false || env.COPILOT_NO_BROWSER === '1';
  const browserOpened = skipBrowser ? false : await openBrowser(url, { platform, env, spawnImpl });
  const warning = dataDirWarning(probe.info, dataDir);
  return {
    url,
    started,
    ...(started && Number.isInteger(pid) ? { pid } : {}),
    browserOpened,
    dataDir: probe.info?.dataDir ?? dataDir,
    ...(warning ? { warning } : {}),
  };
}
