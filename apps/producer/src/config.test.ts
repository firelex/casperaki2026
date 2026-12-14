import { describe, expect, it } from 'vitest';

import { loadConfig } from './config.js';

const FULL = { PRODUCER_BRAIN_URL: 'http://localhost:16599', PRODUCER_CHROME: '/opt/chrome', PRODUCER_OUT_DIR: '/data/producer' };

describe('loadConfig', () => {
  it('reads the three producer variables', () => {
    expect(loadConfig(FULL)).toEqual({ brainUrl: 'http://localhost:16599', chromePath: '/opt/chrome', outRoot: '/data/producer' });
  });

  it.each(['PRODUCER_BRAIN_URL', 'PRODUCER_CHROME', 'PRODUCER_OUT_DIR'])('a missing %s throws naming it', (name) => {
    expect(() => loadConfig({ ...FULL, [name]: undefined })).toThrow(name);
    expect(() => loadConfig({ ...FULL, [name]: '  ' })).toThrow(name);
  });
});
