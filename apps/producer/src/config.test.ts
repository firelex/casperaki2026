import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { loadConfig, PRODUCER_SECRET_HEADER } from './config.js';

const secretFile = join(mkdtempSync(join(tmpdir(), 'producer-config-')), 'producer-secret');
writeFileSync(secretFile, 'abcdefghijklmnop-secret\n');
const FULL = { PRODUCER_BRAIN_URL: 'http://localhost:16599', PRODUCER_CHROME: '/opt/chrome', PRODUCER_OUT_DIR: '/data/producer', PRODUCER_SECRET_FILE: secretFile };

describe('loadConfig', () => {
  it('reads the producer variables and the secret from its file', () => {
    expect(loadConfig(FULL)).toEqual({ brainUrl: 'http://localhost:16599', chromePath: '/opt/chrome', outRoot: '/data/producer', producerSecret: 'abcdefghijklmnop-secret' });
    expect(PRODUCER_SECRET_HEADER).toBe('x-producer-secret');
  });

  it('a missing or short secret file throws naming it', () => {
    expect(() => loadConfig({ ...FULL, PRODUCER_SECRET_FILE: '/no/such/file' })).toThrow(/PRODUCER_SECRET_FILE.*\/no\/such\/file/);
    const short = join(mkdtempSync(join(tmpdir(), 'producer-config-')), 's');
    writeFileSync(short, 'abc');
    expect(() => loadConfig({ ...FULL, PRODUCER_SECRET_FILE: short })).toThrow(/at least 16/);
  });

  it.each(['PRODUCER_BRAIN_URL', 'PRODUCER_CHROME', 'PRODUCER_OUT_DIR', 'PRODUCER_SECRET_FILE'])('a missing %s throws naming it', (name) => {
    expect(() => loadConfig({ ...FULL, [name]: undefined })).toThrow(name);
    expect(() => loadConfig({ ...FULL, [name]: '  ' })).toThrow(name);
  });
});
