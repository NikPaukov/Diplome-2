import { type Provider, ProviderError, type ProviderRequest, type ProviderResult } from './provider';

/** OpenAI-compatible chat completions of the OpenRouter router hosted by fal; model ids are "vendor/model". */
export const endpoint = { url: 'https://fal.run/openrouter/router/openai/v1/chat/completions', timeoutMs: 10 * 60_000 };

/** Provider for models of other vendors (NFR-19): structured output via response_format, cost as reported by the router. */
export const openrouter: Provider = {
  name: 'openrouter',
  async generate(req) {
    const key = process.env.FAL_KEY;
    if (!key) throw new ProviderError('FAL_KEY is not set', false);
    if (req.webSearch) throw new ProviderError('Web search is not supported by the openrouter provider', false);
    let res: Response;
    try {
      res = await fetch(endpoint.url, {
        method: 'POST',
        headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(buildRequest(req)),
        signal: AbortSignal.timeout(endpoint.timeoutMs),
      });
    } catch (err) {
      throw new ProviderError(`openrouter request failed: ${err instanceof Error ? err.message : err}`, true);
    }
    const text = await res.text();
    if (!res.ok) {
      throw new ProviderError(`openrouter ${res.status}: ${text.slice(0, 500)}`, res.status === 408 || res.status === 429 || res.status >= 500);
    }
    return parseResponse(JSON.parse(text));
  },
};

export function buildRequest(req: ProviderRequest) {
  return {
    model: req.model,
    max_tokens: 16000,
    messages: [
      { role: 'system', content: req.system },
      { role: 'user', content: req.prompt },
    ],
    response_format: { type: 'json_schema', json_schema: { name: req.step, strict: true, schema: req.jsonSchema } },
  };
}

type ChatResponse = {
  choices?: { finish_reason?: string; message?: { content?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  error?: { code?: number; message?: string };
};

export function parseResponse(body: ChatResponse): ProviderResult {
  // The router may answer 200 with an upstream error in the body.
  if (body.error) {
    const code = body.error.code ?? 0;
    throw new ProviderError(`openrouter upstream ${code}: ${body.error.message ?? 'error'}`, code === 0 || code === 408 || code === 429 || code >= 500);
  }
  const text = body.choices?.[0]?.message?.content ?? '';
  let value: unknown = text || undefined;
  try {
    value = JSON.parse(text);
  } catch {
    // left as text (e.g. cut off at max_tokens): the gateway reports it as a schema error and asks again
  }
  return {
    value,
    inputTokens: body.usage?.prompt_tokens ?? 0,
    outputTokens: body.usage?.completion_tokens ?? 0,
    costUsd: body.usage?.cost,
  };
}
