import { z } from 'zod';
import { generate } from '../llm/service';
import { register } from './service';

/** Smallest real job: one gateway call and one plain step. Registered by tests and the dev smoke script only. */
export function registerDemoJob() {
  register('demo', async (job, ctx) => {
    const topic = String((job.payload as { topic?: string } | undefined)?.topic ?? 'recursion');
    const { titles } = await ctx.step('subtopics', () =>
      generate({
        step: 'topics',
        schema: z.object({ titles: z.array(z.string().min(1)).min(2).max(4) }),
        system: 'You plan short courses. List 2 to 4 sub-topic titles of the topic given in the data block.',
        data: { topic },
        validate: (v) => (new Set(v.titles).size === v.titles.length ? [] : ['Titles must be distinct']),
        ctx: ctx.llm,
      }),
    );
    await ctx.progress(1, 2, 'subtopics');
    await ctx.step('count', async () => titles.length);
    await ctx.progress(2, 2, 'count');
  });
}
