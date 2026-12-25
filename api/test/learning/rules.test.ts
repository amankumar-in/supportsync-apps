import { describe, expect, it } from 'vitest';
import { grade, isWatched, merge } from '../../src/modules/learning/rules.js';

describe('learning rules', () => {
  it('counts only time that was played, once', () => {
    expect(isWatched(merge([[95, 100]], 100), 100)).toBe(false); // dragged to the end
    expect(isWatched(merge([[0, 50], [0, 50], [0, 50]], 100), 100)).toBe(false); // the same half again and again
    expect(isWatched(merge([[0, 60], [55, 91]], 100), 100)).toBe(true);
  });
  it('passes a quiz only when every answer is right', () => {
    const questions = [{ q: { en: 'a' }, a: [{ t: { en: 'x' }, ok: 1, why: { en: 'yes' } }, { t: { en: 'y' }, why: { en: 'no' } }] }];
    expect(grade(questions, [0]).passed).toBe(true);
    expect(grade(questions, [1]).passed).toBe(false);
    expect(grade(questions, []).passed).toBe(false);
  });
});
