import { describe, expect, it } from 'vitest';
import { clampProbability, diagnose, guessProbability, isCorrect, learn, posterior } from '../src/modules/mastery/bkt';

// Hand-computed with P(L) = 0.4, P(S) = 0.1, P(G) = 0.25:
// correct   0.4·0.9 / (0.4·0.9 + 0.6·0.25) = 0.36 / 0.51 = 12/17
// incorrect 0.4·0.1 / (0.4·0.1 + 0.6·0.75) = 0.04 / 0.49 = 4/49
describe('posterior (formulas 3.2, 3.3)', () => {
  it('raises P(L) after a correct answer', () => {
    expect(posterior(0.4, true, 0.1, 0.25)).toBeCloseTo(12 / 17, 10);
  });

  it('lowers P(L) after an incorrect answer', () => {
    expect(posterior(0.4, false, 0.1, 0.25)).toBeCloseTo(4 / 49, 10);
  });

  it('chains answers: correct then incorrect gives 8/33', () => {
    // (12/17)·0.1 / ((12/17)·0.1 + (5/17)·0.75) = 1.2 / 4.95
    expect(posterior(posterior(0.4, true, 0.1, 0.25), false, 0.1, 0.25)).toBeCloseTo(8 / 33, 10);
  });

  it('a guess-free, slip-free answer is decisive but stays inside (0, 1)', () => {
    expect(posterior(0.5, true, 0, 0)).toBe(1 - 1e-4);
    expect(posterior(0.5, false, 0, 0)).toBe(1e-4);
  });

  it('never divides by zero or leaves (0, 1) at the extremes', () => {
    for (const p of [0, 1]) {
      for (const correct of [true, false]) {
        for (const [s, g] of [[0, 0], [1, 1], [0, 1], [1, 0]]) {
          const value = posterior(p, correct, s, g);
          expect(Number.isFinite(value)).toBe(true);
          expect(value).toBeGreaterThan(0);
          expect(value).toBeLessThan(1);
        }
      }
    }
    expect(posterior(Number.NaN, true, 0.1, 0.25)).toBeGreaterThan(0);
  });
});

describe('learn (formula 3.4)', () => {
  it('adds the learning transition', () => {
    expect(learn(0.5, 0.1)).toBeCloseTo(0.55, 10);
    expect(learn(4 / 49, 0.1)).toBeCloseTo(4 / 49 + (45 / 49) * 0.1, 10);
  });

  it('stays below 1', () => {
    expect(learn(1, 1)).toBe(1 - 1e-4);
    expect(learn(0, 0)).toBe(1e-4);
  });
});

describe('guessProbability (formula 3.5)', () => {
  it('is 1/k for single-choice with k options', () => {
    expect(guessProbability({ type: 'mcq', multiple: false, options: 4 }, 0.1)).toBe(0.25);
    expect(guessProbability({ type: 'mcq', multiple: false, options: 5 }, 0.1)).toBe(0.2);
  });

  it('is the fixed bktGuess for multiple-choice, open, practice and code tasks', () => {
    expect(guessProbability({ type: 'mcq', multiple: true, options: 4 }, 0.1)).toBe(0.1);
    for (const type of ['open', 'practice', 'code'] as const) expect(guessProbability({ type }, 0.05)).toBe(0.05);
  });

  it('keeps degenerate option counts inside (0, 1)', () => {
    expect(guessProbability({ type: 'mcq', multiple: false, options: 1 }, 0.1)).toBe(1 - 1e-4);
    expect(guessProbability({ type: 'mcq', multiple: false, options: 0 }, 0.1)).toBe(1 - 1e-4);
  });
});

describe('isCorrect', () => {
  it('binarises a score with passScore, inclusive', () => {
    expect(isCorrect(0.6, 0.6)).toBe(true);
    expect(isCorrect(1, 0.6)).toBe(true);
    expect(isCorrect(0.59, 0.6)).toBe(false);
    expect(isCorrect(0, 0)).toBe(true);
  });
});

describe('diagnose (3.5.2)', () => {
  it('applies 3.2 / 3.3 answer by answer without the learning transition', () => {
    const trace = diagnose(0.4, [{ correct: true, guess: 0.25 }, { correct: false, guess: 0.25 }], 0.1);
    expect(trace[0]).toBeCloseTo(12 / 17, 10);
    expect(trace[1]).toBeCloseTo(8 / 33, 10);
  });

  it('returns no entries without answers', () => {
    expect(diagnose(0.4, [], 0.1)).toEqual([]);
  });

  it('clamps', () => {
    expect(clampProbability(-1)).toBe(1e-4);
    expect(clampProbability(2)).toBe(1 - 1e-4);
  });
});
