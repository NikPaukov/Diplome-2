import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { type Provider, ProviderError, type ProviderResult, type Source } from './provider';

/** Binary and per-call time limit (tests point these at a stub). */
export const cli = { bin: 'claude', timeoutMs: 10 * 60_000 };

/**
 * Development provider: the local `claude` binary in print mode, on the developer's subscription.
 * `--safe-mode` + `--strict-mcp-config` + a tmp cwd keep CLAUDE.md files, hooks, plugins, skills and MCP servers
 * out of the request; `--tools ''` disables built-in tools (only WebSearch when asked for).
 */
export const claudeCli: Provider = {
  name: 'claude-cli',
  generate(req) {
    const args = [
      '-p',
      '--output-format', 'stream-json', // stream-json (needs --verbose) is the only format that shows web search results
      '--verbose',
      '--model', req.model,
      '--system-prompt', req.system,
      '--json-schema', JSON.stringify(req.jsonSchema),
      '--tools', req.webSearch ? 'WebSearch' : '',
      ...(req.webSearch ? ['--allowedTools', 'WebSearch'] : []),
      '--safe-mode',
      '--strict-mcp-config',
      '--no-session-persistence',
    ];
    return new Promise<ProviderResult>((resolve, reject) => {
      const child = spawn(cli.bin, args, { cwd: tmpdir(), timeout: cli.timeoutMs, killSignal: 'SIGKILL' });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
      child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
      child.on('error', (err) => reject(new ProviderError(`claude CLI could not start: ${err.message}`, false)));
      // On timeout 'exit' fires at once; 'close' would wait for grandchildren that still hold the pipes.
      child.on('exit', (_code, signal) => {
        if (!signal) return;
        child.stdout.destroy();
        child.stderr.destroy();
        reject(new ProviderError(`claude CLI was killed (${signal}) after ${cli.timeoutMs} ms`, true));
      });
      child.on('close', (code, signal) => {
        if (signal) return;
        if (code !== 0 && !stdout.includes('"type":"result"')) {
          return reject(new ProviderError(`claude CLI exited with code ${code}: ${stderr.trim().slice(-500)}`, true));
        }
        try {
          resolve(parseCliOutput(stdout));
        } catch (err) {
          reject(err);
        }
      });
      child.stdin.on('error', () => {}); // EPIPE when the CLI dies early; reported by 'close'
      child.stdin.end(req.prompt);
    });
  },
};

type ModelUsage = { inputTokens?: number; outputTokens?: number; cacheReadInputTokens?: number; cacheCreationInputTokens?: number };
type CliEvent = {
  type?: string;
  is_error?: boolean;
  subtype?: string;
  result?: string;
  api_error_status?: number | null;
  structured_output?: unknown;
  total_cost_usd?: number;
  modelUsage?: Record<string, ModelUsage>;
  tool_use_result?: { results?: unknown[] };
};

/** Reads the stream-json output of `claude -p`: the final `result` event plus WebSearch results seen on the way. */
export function parseCliOutput(stdout: string): ProviderResult {
  const events: CliEvent[] = stdout.split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
  const result = events.find((e) => e.type === 'result');
  if (!result) throw new ProviderError('claude CLI produced no result', true);
  if (result.is_error) {
    const status = result.api_error_status;
    throw new ProviderError(`claude CLI: ${result.result ?? result.subtype}`, status == null || status === 429 || status >= 500);
  }
  // modelUsage also counts the CLI's own helper calls (e.g. the web search sub-request); `usage` does not.
  const usage = Object.values(result.modelUsage ?? {});
  const sum = (f: (u: ModelUsage) => number | undefined) => usage.reduce((n, u) => n + (f(u) ?? 0), 0);
  const sources = new Map<string, Source>();
  for (const r of events.flatMap((e) => e.tool_use_result?.results ?? [])) {
    const content = (r as { content?: unknown })?.content;
    for (const s of Array.isArray(content) ? content : []) {
      if (typeof s?.url === 'string') sources.set(s.url, { url: s.url, title: s.title });
    }
  }
  return {
    value: result.structured_output,
    inputTokens: sum((u) => (u.inputTokens ?? 0) + (u.cacheReadInputTokens ?? 0) + (u.cacheCreationInputTokens ?? 0)),
    outputTokens: sum((u) => u.outputTokens),
    costUsd: result.total_cost_usd,
    sources: [...sources.values()],
  };
}
