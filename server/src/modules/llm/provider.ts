import type { LlmStep } from '@stezhka/shared';

/** What the gateway asks a provider for: one structured answer. */
export type ProviderRequest = {
  step: LlmStep;
  model: string;
  system: string;
  prompt: string;
  jsonSchema: Record<string, unknown>;
  webSearch: boolean;
};

export type Source = { url: string; title?: string };

export type ProviderResult = {
  /** Parsed JSON answer; the raw text when it is not JSON, `undefined` when there is none. */
  value: unknown;
  inputTokens: number;
  outputTokens: number;
  /** Set when the provider reports the cost itself; otherwise the gateway applies formula 3.9. */
  costUsd?: number;
  /** Web search results the model was shown. */
  sources?: Source[];
};

/** A model vendor (NFR-19): adding one means implementing this and listing it in the gateway. */
export interface Provider {
  name: string;
  generate(req: ProviderRequest): Promise<ProviderResult>;
}

/** Failure to get an answer at all; `transient` ones (timeouts, 429, 5xx) are retried with backoff. */
export class ProviderError extends Error {
  constructor(
    message: string,
    public transient: boolean,
  ) {
    super(message);
  }
}
