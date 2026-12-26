import { describe, expect, it } from 'vitest';
import { setsFor } from '../src/content/loader';
import { isDrillSet, isQuick, questionsOf } from '../src/domain/drill';
import { kwtScore } from '../src/domain/scoring';

describe('practice sets', () => {
  it.each([1, 2, 3])('part %i: every set is one continuous text with 8 gaps, like the exam', (part) => {
    const sets = setsFor('rue', part).filter(isDrillSet);
    expect(sets.length).toBeGreaterThan(90);
    for (const s of sets) {
      expect(isQuick(s), s.id).toBe(false);
      expect(questionsOf(s), s.id).toHaveLength(8);
      const { text } = s as { text: string };
      expect(text.split(/\s+/).length, s.id).toBeGreaterThan(90);
      // the old quick sets had one sentence per line
      expect(text.split(/\n+/).length, s.id).toBeLessThan(8);
    }
  });
  it('part 4: ids with q are exactly the sets of 10 items', () => {
    for (const s of setsFor('rue', 4).filter(isDrillSet)) expect(isQuick(s), s.id).toBe(s.id.includes('-q'));
  });
  it('every listed Part 4 answer scores full marks', () => {
    for (const s of setsFor('rue', 4).filter(isDrillSet)) {
      if (s.part !== 4 || !isQuick(s)) continue;
      expect(questionsOf(s)).toHaveLength(10);
      for (const it of s.items) for (const a of it.fullAnswers) expect(kwtScore(a, it), `${s.id}: ${a}`).toBe(2);
    }
  });
});
