// The singers list (src/routes/singers.ts): the real list in the vocals service loads, and its errors name the problem.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { readSingers, singerVoice } from '../src/routes/singers.js';
import { UserSingerSchema, type UserSingers } from '../src/singers/userSingers.js';

describe('singers', () => {
  it('the vocals service lists Singer 1, its voice files present', () => {
    const singers = readSingers(join(__dirname, '../../models/services/vocals/voices'));
    expect(singers.map((s) => s.name)).toContain('Singer 1');
  });

  it('a singer whose voice file is missing is an error naming it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'singers-'));
    try {
      writeFileSync(join(dir, 'singers.json'), JSON.stringify([{ id: 'x', name: 'X', description: 'd', source: 's', audio: 'x.mp3', meta: 'x.json' }]));
      expect(() => readSingers(dir)).toThrow(/X \(x\) names x\.mp3, which is not in/u);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a singer's voice comes with its formant shift: 0 for a built-in one or one without, its own for one with (the cartoon singer)", () => {
    const voices = join(__dirname, '../../models/services/vocals/voices');
    const own = (formantSemitones?: number) => UserSingerSchema.parse({
      id: 'u-750a7a0fc664', name: 'Cartoon singer', description: 'd', source: 's', audio: 'voice.wav', meta: 'voice.json', testLine: 'test_line.wav', original: 'original.mp3',
      reference: { choice: 'best', startSeconds: 0, endSeconds: 1, recordingStartSeconds: 0, recordingEndSeconds: 1, seconds: 1 }, transcription: 'words', heard: 'la', createdAt: 'now',
      ...(formantSemitones === undefined ? {} : { formantSemitones }),
    });
    const users = (s: ReturnType<typeof own>) => ({ hiddenBuiltIns: () => new Set<string>(), get: () => s, dir: () => '/singers/u' }) as unknown as UserSingers;
    expect(singerVoice(voices, undefined, 'o', 'yue2_female_dry2').formantSemitones).toBe(0);
    expect(singerVoice(voices, users(own()), 'o', 'u-750a7a0fc664')).toEqual({ audio: '/singers/u/voice.wav', meta: '/singers/u/voice.json', formantSemitones: 0 });
    expect(singerVoice(voices, users(own(3)), 'o', 'u-750a7a0fc664').formantSemitones).toBe(3);
    expect(() => own(13)).toThrow();
  });
});
