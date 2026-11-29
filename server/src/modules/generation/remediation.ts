// Job "remediation" (FR-29, UC-10 alt. 3a): after the learner chose "reinforce", an additional module on the weak topics
// of the module just evaluated — a simpler lecture and new exercises written with the learner's mistakes in view —
// inserted right after that module and opened. Built from the content generation steps with their checks.
import type { CodeFeedback, GradingFeedback, LectureContent, McqContent } from '@stezhka/shared';
import mongoose, { Types } from 'mongoose';
import { Attempt } from '../../models/attempt';
import { Course } from '../../models/course';
import { Mastery } from '../../models/mastery';
import { Module, type ModuleDoc } from '../../models/module';
import { Resource } from '../../models/resource';
import { register } from '../jobs/service';
import { taskTopics } from '../mastery/service';
import { ORDER, courseContext, lectureChunks, lectureText, moduleSummary, saveBlock } from './content';
import { writeLecture } from './lectures';
import { writeQuiz } from './tasks';

/** `moduleId`: the evaluated module; `topics`: its weak topics that still had a remediation left. */
export type RemediationPayload = { moduleId: string; topics: string[] };

const clip = (s: string, n = 400) => (s.length > n ? `${s.slice(0, n)}…` : s);
const taskText = (content: Record<string, unknown>) => String(content.question ?? content.statement ?? '');

/**
 * What the learner got wrong in the module's tasks on these topics, from their latest graded attempt at each: a wrong
 * MCQ choice against the correct options, the grader's listed mistakes, the names of failed tests. Learner-influenced
 * text, so it goes to the model as a data block only (NFR-16); the learner's own free-text answers are not included.
 */
export async function mistakesOf(userId: Types.ObjectId, module: ModuleDoc, topics: string[]): Promise<{ mistakes: string; tasks: string }> {
  const all = await Resource.find({ module: module._id, type: { $ne: 'lecture' } }).sort({ order: 1 }).lean();
  const tasks = all.filter((r) => taskTopics(r.objectives, module.objectives).some((t) => topics.includes(t)));
  const attempts = await Attempt.find({ user: userId, resource: { $in: tasks.map((t) => t._id) }, status: 'graded' })
    .sort({ createdAt: -1, _id: -1 })
    .lean();
  const wrong: object[] = [];
  for (const task of tasks) {
    const a = attempts.find((x) => x.resource.equals(task._id));
    if (!a) continue;
    const content = task.content as Record<string, unknown>;
    const about = clip(taskText(content));
    if (task.type === 'mcq') {
      const { options, correct } = content as McqContent;
      const chose = (a.answer as { selected: number[] }).selected;
      if (a.score !== 1) wrong.push({ task: about, learnerChose: chose.map((i) => clip(options[i] ?? '', 200)), correct: correct.map((i) => clip(options[i], 200)) });
    } else if (task.type === 'code') {
      const failed = (a.feedback as CodeFeedback).tests.filter((t) => !t.passed).map((t) => t.name);
      if (failed.length) wrong.push({ task: about, failedTests: failed });
    } else {
      // Also from a passing answer: the mistakes a grader lists are the misunderstandings to address.
      const mistakes = (a.feedback as GradingFeedback | undefined)?.mistakes ?? [];
      if (mistakes.length) wrong.push({ task: about, graderMistakes: mistakes.slice(0, 5).map((m) => clip(m, 300)) });
    }
  }
  return {
    mistakes: wrong.length ? JSON.stringify(wrong) : 'No wrong answer is recorded: the estimate is low because there were few answers.',
    tasks: all.map((t) => `- ${clip(taskText(t.content as Record<string, unknown>), 300)}`).join('\n'),
  };
}

register('remediation', async (job, ctx) => {
  const { moduleId, topics } = job.payload as RemediationPayload;
  const [course, source] = await Promise.all([Course.findById(job.course).orFail(), Module.findById(moduleId).orFail()]);
  // The new module's id is fixed in the first step, so a resumed job writes into the same resource slots.
  const id = new Types.ObjectId(await ctx.step('prepare', async () => String(new Types.ObjectId())));
  const target = { _id: id, course: course._id };
  const objectives = source.objectives.filter((o) => topics.includes(o.topic)).map(({ id, text, topic }) => ({ id, text, topic }));
  const ids = objectives.map((o) => o.id);
  // Previous modules: the main ones before the module being reinforced (itself excluded: its content is taught again).
  const mains = await Module.find({ course: course._id, kind: 'main', order: { $lte: source.order } }).sort({ order: 1 });
  mains.pop();
  const context = {
    ...(await courseContext(course)),
    module: { title: source.title, objectives },
    previous: await Promise.all(mains.map(moduleSummary)),
  };
  const { mistakes, tasks: earlierTasks } = await mistakesOf(course.owner, source, topics);

  // Until `publish` the resources belong to no module: they are not shown and do not count anywhere.
  const codeLanguage = await ctx.step('lecture', async () => {
    const chunks = await lectureChunks(course._id, source, ids);
    const earlierLectures = await lectureText(source._id);
    const lecture = await writeLecture({ context, plan: [ids], index: 0, mustCover: ids, chunks, remediation: { earlierLectures, mistakes }, llm: ctx.llm });
    await saveBlock(target, ORDER.lecture + 1, [{ type: 'lecture', content: lecture.content, objectives: lecture.objectives }]);
    return lecture.codeLanguage;
  });

  await ctx.step('quiz', async () => {
    const counts = { mcq: Math.max(2, ids.length), multiple: 0, open: 1, practice: 0 };
    const quiz = await writeQuiz({
      context,
      lectures: await lectureText(id),
      mustCheck: ids,
      counts,
      codeLanguage,
      remediation: { earlierTasks, mistakes },
      llm: ctx.llm,
    });
    await saveBlock(target, ORDER.quiz + 1, quiz, 99);
    return quiz.length;
  });

  // The module appears, opened, together with the remediation count of its topics; a re-run after a crash finds it.
  await ctx.step('publish', async () => {
    await mongoose.connection.transaction(async (session) => {
      if (await Module.exists({ _id: id }).session(session)) return;
      // Between the evaluated module and whatever follows it: orders are fractional, nothing is renumbered.
      const after = await Module.findOne({ course: course._id, order: { $gt: source.order } }, { order: 1 }).sort({ order: 1 }).session(session);
      const lecture = await Resource.findOne({ module: id, type: 'lecture' }, { content: 1 }).session(session).lean();
      const title = /^#\s+(.+)$/m.exec((lecture?.content as LectureContent | undefined)?.markdown ?? '')?.[1] ?? source.title;
      await Module.create(
        [
          {
            _id: id,
            course: course._id,
            order: after ? (source.order + after.order) / 2 : source.order + 1,
            title,
            objectives,
            kind: 'remediation',
            status: 'open',
          },
        ],
        { session },
      );
      await Mastery.updateMany({ user: course.owner, course: course._id, topic: { $in: topics } }, { $inc: { remediations: 1 } }, { session });
    });
    return String(id);
  });
});
