import Anthropic from '@anthropic-ai/sdk';
import { type Provider, ProviderError, type ProviderRequest, type ProviderResult, type Source } from './provider';

let client: Anthropic | undefined;

/** Production provider: Messages API with structured outputs and the server-side web search tool. */
export const anthropic: Provider = {
  name: 'anthropic',
  async generate(req) {
    // The gateway owns retries so that every attempt is logged; the key is read from ANTHROPIC_API_KEY.
    client ??= new Anthropic({ maxRetries: 0, timeout: 10 * 60_000 });
    const params = buildRequest(req);
    try {
      const messages = [await client.messages.create(params)];
      // A turn with server tools may pause; it is resumed by sending the partial answer back (bounded).
      while (messages.at(-1)!.stop_reason === 'pause_turn' && messages.length < 4) {
        params.messages = [...params.messages, { role: 'assistant', content: messages.at(-1)!.content }];
        messages.push(await client.messages.create(params));
      }
      return parseResponse(messages);
    } catch (err) {
      if (!(err instanceof Anthropic.APIError)) throw err;
      const status = err.status;
      throw new ProviderError(
        `Anthropic API ${status ?? 'connection'} error: ${err.message}`,
        status === undefined || status === 408 || status === 429 || status >= 500,
      );
    }
  },
};

export function buildRequest(req: ProviderRequest): Anthropic.MessageCreateParamsNonStreaming {
  return {
    model: req.model,
    max_tokens: 16000,
    system: req.system,
    messages: [{ role: 'user', content: req.prompt }],
    output_config: { format: { type: 'json_schema', schema: req.jsonSchema } },
    // Haiku models only take the basic web search variant.
    ...(req.webSearch && {
      tools: [
        req.model.includes('haiku')
          ? { type: 'web_search_20250305', name: 'web_search', max_uses: 5 }
          : { type: 'web_search_20260209', name: 'web_search', max_uses: 5 },
      ],
    }),
  };
}

/** `messages`: one response, or several when a paused turn was resumed (usage is summed). */
export function parseResponse(messages: Anthropic.Message[]): ProviderResult {
  const last = messages.at(-1)!;
  if (last.stop_reason === 'refusal') {
    throw new ProviderError(`The model refused (${last.stop_details?.category ?? 'no category'})`, false);
  }
  // The JSON answer is the text after the last search result block.
  const blocks = last.content;
  const start = blocks.map((b) => b.type).lastIndexOf('web_search_tool_result') + 1;
  const text = blocks.slice(start).flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  let value: unknown = text || undefined;
  try {
    value = JSON.parse(text);
  } catch {
    // left as text: the gateway reports it as a schema error and asks again
  }
  const sources = new Map<string, Source>();
  for (const block of messages.flatMap((m) => m.content)) {
    if (block.type !== 'web_search_tool_result' || !Array.isArray(block.content)) continue;
    for (const r of block.content) sources.set(r.url, { url: r.url, title: r.title });
  }
  const sum = (f: (u: Anthropic.Usage) => number | null | undefined) => messages.reduce((n, m) => n + (f(m.usage) ?? 0), 0);
  return {
    value,
    inputTokens: sum((u) => u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)),
    outputTokens: sum((u) => u.output_tokens),
    sources: [...sources.values()],
  };
}
