// Pure parsing of a headless run's event stream into a compact transcript.
// - Claude Code: `claude -p --output-format stream-json --verbose` (one JSON object per line).
// - Codex: `codex exec --json` (item.started / item.completed events).
// No I/O here, so the graders and tests can use it directly.

const PLUGIN_PREFIX = /^mcp__plugin_application-copilot_application-copilot__/u;
const clip = (value, max) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (text === undefined) return '';
  return text.length > max ? `${text.slice(0, max)}… [${text.length - max} more chars]` : text;
};

/** "mcp__plugin_application-copilot_application-copilot__save_draft" -> "save_draft"; other names unchanged. */
export const bareToolName = name => String(name ?? '').replace(PLUGIN_PREFIX, '');

function parseLines(text) {
  const events = [];
  for (const line of String(text ?? '').split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try { events.push(JSON.parse(trimmed)); } catch { /* skip partial lines */ }
  }
  return events;
}

const resultText = content => {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(part => (typeof part === 'string' ? part : part?.text ?? '')).join('\n');
  return content == null ? '' : JSON.stringify(content);
};

/**
 * Parses Claude Code stream-json output.
 * Returns { host:'claude', init, calls:[{id,tool,bare,input,isError,result}], finalText, assistantTexts, result }.
 */
export function parseClaudeStream(text, { inputChars = 4000, resultChars = 3000 } = {}) {
  const events = parseLines(text);
  const calls = [];
  const byId = new Map();
  const assistantTexts = [];
  let init = null;
  let result = null;
  for (const event of events) {
    if (event.type === 'system' && event.subtype === 'init') {
      init = {
        model: event.model ?? null,
        apiKeySource: event.apiKeySource ?? null,
        mcpServers: (event.mcp_servers ?? []).map(s => ({ name: s.name, status: s.status })),
        plugins: (event.plugins ?? []).map(p => p.name ?? p),
        skills: event.skills ?? [],
        toolCount: Array.isArray(event.tools) ? event.tools.length : null,
      };
    } else if (event.type === 'assistant') {
      for (const part of event.message?.content ?? []) {
        if (part.type === 'tool_use') {
          const call = { id: part.id, tool: part.name, bare: bareToolName(part.name), input: clip(part.input, inputChars), rawInput: part.input, isError: false, result: '' };
          calls.push(call); byId.set(part.id, call);
        } else if (part.type === 'text' && part.text?.trim()) {
          assistantTexts.push(part.text);
        }
      }
    } else if (event.type === 'user') {
      for (const part of event.message?.content ?? []) {
        if (part.type !== 'tool_result') continue;
        const call = byId.get(part.tool_use_id);
        if (!call) continue;
        call.isError = part.is_error === true;
        call.result = clip(resultText(part.content), resultChars);
      }
    } else if (event.type === 'result') {
      result = {
        subtype: event.subtype ?? null,
        isError: event.is_error === true,
        numTurns: event.num_turns ?? null,
        costUsd: event.total_cost_usd ?? null,
        durationMs: event.duration_ms ?? null,
        permissionDenials: event.permission_denials ?? [],
        text: typeof event.result === 'string' ? event.result : '',
      };
    }
  }
  const finalText = result?.text || assistantTexts.at(-1) || '';
  return { host: 'claude', init, calls, finalText, assistantTexts, result };
}

/**
 * Parses `codex exec --json` output. MCP calls are item.type "mcp_tool_call";
 * shell commands "command_execution"; the answer "agent_message".
 */
export function parseCodexStream(text, { inputChars = 4000, resultChars = 3000 } = {}) {
  const events = parseLines(text);
  const calls = [];
  const assistantTexts = [];
  let usage = null;
  let failed = null;
  for (const event of events) {
    if (event.type === 'turn.completed') usage = event.usage ?? null;
    if (event.type === 'turn.failed' || event.type === 'error') failed = event.error?.message ?? event.message ?? JSON.stringify(event);
    if (event.type !== 'item.completed' || !event.item) continue;
    const item = event.item;
    if (item.type === 'mcp_tool_call') {
      const structured = item.result?.structured_content ?? item.result?.structuredContent;
      const contentText = resultText(item.result?.content);
      calls.push({
        id: item.id, tool: `${item.server}/${item.tool}`, bare: item.tool, server: item.server,
        input: clip(item.arguments, inputChars), rawInput: item.arguments, isError: item.status === 'failed' || item.result?.is_error === true || Boolean(item.error),
        result: clip(structured ?? contentText ?? item.error, resultChars),
      });
    } else if (item.type === 'command_execution') {
      calls.push({ id: item.id, tool: 'shell', bare: 'shell', input: clip(item.command, inputChars), rawInput: item.command, isError: item.exit_code !== 0 && item.exit_code != null, result: clip(item.aggregated_output ?? '', resultChars) });
    } else if (item.type === 'web_search') {
      calls.push({ id: item.id, tool: 'web_search', bare: 'web_search', input: clip(item.query ?? item, inputChars), rawInput: item.query, isError: false, result: '' });
    } else if (item.type === 'agent_message' && item.text?.trim()) {
      assistantTexts.push(item.text);
    }
  }
  return {
    host: 'codex', init: null, calls, finalText: assistantTexts.at(-1) ?? '', assistantTexts,
    result: { subtype: failed ? 'error' : 'success', isError: Boolean(failed), error: failed, numTurns: null, costUsd: null, durationMs: null, permissionDenials: [], usage },
  };
}

/** Bare tool names in call order. */
export const toolSequence = transcript => transcript.calls.map(call => call.bare);
