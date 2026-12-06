// The MP4 export made in the browser (src/talent/exportMp4.ts): the pure parts. The encoding itself needs a browser's
// WebCodecs, which the owner checks in Chrome or Edge.
import { describe, expect, it } from 'vitest';

import { checkSoundtrackLength, EXPORT_FPS, exportFileName, exportFrameCount, exportUnsupported } from '../src/talent/exportMp4';

describe('exportFrameCount', () => {
  it('covers the whole casting at 30 frames a second', () => {
    expect(EXPORT_FPS).toBe(30);
    expect(exportFrameCount(10)).toBe(300);
    expect(exportFrameCount(10.01)).toBe(301);
  });
  it('refuses a casting with no length', () => {
    expect(() => exportFrameCount(0)).toThrow(/must be positive/);
  });
});

describe('exportFileName', () => {
  it('names the file after the song', () => {
    expect(exportFileName('Nobody knows')).toBe('Nobody knows - casting.mp4');
  });
  it('drops characters file systems refuse', () => {
    expect(exportFileName('AC/DC: "Live"?')).toBe('ACDC Live - casting.mp4');
  });
  it('refuses a title that leaves nothing', () => {
    expect(() => exportFileName('///')).toThrow(/leaves nothing/);
  });
});

describe('checkSoundtrackLength', () => {
  it('accepts a soundtrack within half a second of the casting', () => {
    expect(() => checkSoundtrackLength(100.3, 100)).not.toThrow();
  });
  it('refuses another length', () => {
    expect(() => checkSoundtrackLength(90, 100)).toThrow(/90.00 s long but the casting is 100.00 s/);
  });
});

describe('exportUnsupported', () => {
  it('says so plainly where the browser has no video encoder', async () => {
    expect(typeof VideoEncoder).toBe('undefined');
    expect(await exportUnsupported(1920, 1080, { sampleRate: 48000, numberOfChannels: 2 })).toMatch(/cannot make videos itself/);
  });
});
