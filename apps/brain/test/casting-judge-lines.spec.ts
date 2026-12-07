import { describe, expect, it } from 'vitest';

import { judgeCharacter, JUDGES } from '../src/casting/cast.js';
import { drawLines, isStageScriptResult, recentJudgeLines, stageScriptLines } from '../src/casting/judgeLines.js';

describe('the judges’ line bank', () => {
  it('draws different lines', () => {
    const lines = ['a', 'b', 'c', 'd', 'e', 'f'];
    let k = 0;
    const seq = [0.99, 0.99, 0, 0.5, 0.1];
    const got = drawLines(lines, 5, () => seq[k++]!);
    expect(new Set(got).size).toBe(5);
    expect(() => drawLines(lines, 7, Math.random)).toThrow(/fewer than 7/u);
  });

  it('gathers each judge’s recent lines once, newest casting first, judges only', () => {
    const r = recentJudgeLines([
      { lines: [{ speaker: 'ice', text: "Don't make me regret it." }, { speaker: 'bob', text: 'Lovely.' }] },
      { lines: [{ speaker: 'ice', text: "Don't make me regret it." }, { speaker: 'narrator', text: 'Here she is.' }] },
    ]);
    expect(r).toEqual({ ice: ["Don't make me regret it."], nicky: [], love: [], bob: ['Lovely.'] });
  });

  it('reads only stage scripts as recent castings', () => {
    expect(isStageScriptResult({ format: 'stage', lines: [] })).toBe(true);
    expect(isStageScriptResult({ outcome: 'fourYes', backstage: [] })).toBe(false);
    expect(stageScriptLines({ format: 'stage', lines: [{ speaker: 'ice', text: 'No.', vote: 'no' }] }).lines).toEqual([{ speaker: 'ice', text: 'No.' }]);
  });

  it('a judge’s character leaves out the profile’s fixed sample lines', () => {
    for (const j of JUDGES) {
      const c = judgeCharacter(j);
      expect(c).not.toMatch(/Sample lines/u);
      expect(c).toMatch(/With the others:/u);
    }
    expect(judgeCharacter(JUDGES[0]!)).not.toMatch(/microwave/u);
  });
});
