// The singer's portrait is framed on their head, so a taller body (the male pack) is not cut off at the top.
import { describe, expect, it } from 'vitest';

import { PORTRAIT_DISTANCE, portraitFraming } from '../src/avatars/portraitFraming';

describe('the portrait framing', () => {
  it('keeps the female framing (head bone at 1.344 m: camera at 1.32 m)', () => {
    expect(portraitFraming(1.344)).toEqual({ distance: PORTRAIT_DISTANCE, height: 1.32 });
  });

  it('follows a taller body: the male head bone at 1.422 m puts the camera 7.8 cm higher', () => {
    expect(portraitFraming(1.422).height).toBeCloseTo(1.398, 6);
  });

  it('refuses a head that is not a height', () => {
    expect(() => portraitFraming(Number.NaN)).toThrow(/head/u);
  });
});
