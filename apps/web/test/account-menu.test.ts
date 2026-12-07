import { describe, expect, it } from 'vitest';

import { accountMenuLinks } from '../src/layout/accountMenuLinks';

describe('the account menu', () => {
  it('holds the account only (the sections’ pages are in the header); admins also get Suggestions and the sample catalog', () => {
    expect(accountMenuLinks({ isAdmin: false })).toEqual([]);
    expect(accountMenuLinks({ isAdmin: true }).map((l) => [l.label, l.to])).toEqual([
      ['Suggestions', '/suggestions'],
      ['Sample catalog', '/catalog'],
    ]);
  });
});
