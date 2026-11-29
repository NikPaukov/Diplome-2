import type { LlmStep } from '@stezhka/shared';
import { type Provider, ProviderError, type ProviderRequest } from './provider';

/** A scripted answer: a value, or a function of the request that returns one or throws (e.g. a ProviderError). */
export type FakeReply = unknown | ((req: ProviderRequest) => unknown);

/** Test provider. Replies are queued per step; the last one keeps answering once the others are used up. */
class FakeProvider implements Provider {
  name = 'fake';
  requests: ProviderRequest[] = [];
  tokens = { input: 1000, output: 500 };
  private scripts = new Map<LlmStep, FakeReply[]>();

  script(step: LlmStep, ...replies: FakeReply[]) {
    this.scripts.set(step, replies);
  }

  reset() {
    this.scripts.clear();
    this.requests = [];
    this.tokens = { input: 1000, output: 500 };
  }

  async generate(req: ProviderRequest) {
    this.requests.push(req);
    const queue = this.scripts.get(req.step);
    if (!queue?.length) throw new ProviderError(`No fake reply scripted for step ${req.step}`, false);
    const reply = queue.length > 1 ? queue.shift() : queue[0];
    const value = typeof reply === 'function' ? await reply(req) : reply;
    return { value, inputTokens: this.tokens.input, outputTokens: this.tokens.output };
  }
}

export const fake = new FakeProvider();
