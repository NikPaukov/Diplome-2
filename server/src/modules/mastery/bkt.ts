// Bayesian Knowledge Tracing, thesis 3.5.1. Pure functions; probabilities are kept inside (0, 1) so that every later
// answer can still move them and no denominator becomes zero.

const EPS = 1e-4;

/** Clamps a probability into [EPS, 1 - EPS]; NaN becomes EPS. */
export const clampProbability = (p: number) => Math.min(1 - EPS, Math.max(EPS, Number.isNaN(p) ? EPS : p));

/** P(L | r): formula 3.2 for a correct answer, 3.3 for an incorrect one. */
export function posterior(p: number, correct: boolean, slip: number, guess: number): number {
  const [l, s, g] = [p, slip, guess].map(clampProbability);
  const known = correct ? l * (1 - s) : l * s;
  const unknown = correct ? (1 - l) * g : (1 - l) * (1 - g);
  return clampProbability(known / (known + unknown));
}

/** P(L') = P(L|r) + (1 - P(L|r)) P(T): formula 3.4, learning while doing a task. */
export function learn(p: number, transit: number): number {
  const l = clampProbability(p);
  return clampProbability(l + (1 - l) * Math.min(1, Math.max(0, transit)));
}

export type GuessTask = { type: 'mcq'; multiple: boolean; options: number } | { type: 'open' | 'practice' | 'code' };

/** P(G) by task type: 1/k for single-choice with k options (formula 3.5), the fixed `bktGuess` otherwise. */
export function guessProbability(task: GuessTask, fixedGuess: number): number {
  return clampProbability(task.type === 'mcq' && !task.multiple ? 1 / Math.max(1, task.options) : fixedGuess);
}

/** A score s ∈ [0, 1] counts as a correct answer when s ≥ passScore. */
export const isCorrect = (score: number, passScore: number) => score >= passScore;

/**
 * Diagnostic estimate (3.5.2): from the self-assessment prior, formulas 3.2 / 3.3 applied answer by answer, without
 * the learning transition. Returns the probability after each answer (empty when there are none).
 */
export function diagnose(prior: number, answers: { correct: boolean; guess: number }[], slip: number): number[] {
  const trace: number[] = [];
  let p = clampProbability(prior);
  for (const a of answers) trace.push((p = posterior(p, a.correct, slip, a.guess)));
  return trace;
}
