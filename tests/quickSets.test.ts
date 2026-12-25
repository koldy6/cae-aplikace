import { describe, expect, it } from 'vitest';
import { setsFor } from '../src/content/loader';
import { isDrillSet, isQuick, questionsOf } from '../src/domain/drill';
import { kwtScore } from '../src/domain/scoring';

describe('quick sets', () => {
  it.each([1, 2, 3, 4])('part %i: ids with q are exactly the sets of 10 questions', (part) => {
    const sets = setsFor('rue', part).filter(isDrillSet);
    expect(sets.filter((s) => s.id.includes('-q')).length).toBeGreaterThan(80);
    for (const s of sets) expect(isQuick(s), s.id).toBe(s.id.includes('-q'));
  });
  it('every listed Part 4 answer scores full marks', () => {
    for (const s of setsFor('rue', 4).filter(isDrillSet)) {
      if (s.part !== 4 || !isQuick(s)) continue;
      expect(questionsOf(s)).toHaveLength(10);
      for (const it of s.items) for (const a of it.fullAnswers) expect(kwtScore(a, it), `${s.id}: ${a}`).toBe(2);
    }
  });
});
