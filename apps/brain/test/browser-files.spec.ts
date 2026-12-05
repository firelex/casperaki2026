// Real-time casting: textures shrunk for the browser (the live casting's shared files).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { glbParts, optimizeForBrowser } from '../src/casting/browserFiles.js';

const pad4 = (b: Buffer, fill: number) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, fill)]);

/** A GLB with a mesh buffer view, then one image (PNG), then another buffer view. */
function glb(png: Buffer): Buffer {
  const a = Buffer.alloc(12, 7);
  const c = Buffer.alloc(8, 9);
  const bin = Buffer.concat([a, pad4(png, 0), c]);
  const json = {
    asset: { version: '2.0' },
    extensionsUsed: ['VRMC_vrm'],
    extensions: { VRMC_vrm: { kept: true } },
    buffers: [{ byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 12 },
      { buffer: 0, byteOffset: 12, byteLength: png.length },
      { buffer: 0, byteOffset: 12 + pad4(png, 0).length, byteLength: 8 },
    ],
    images: [{ bufferView: 1, mimeType: 'image/png' }],
  };
  const j = pad4(Buffer.from(JSON.stringify(json)), 0x20);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + j.length + 8 + bin.length, 8);
  const ch = (len: number, type: number) => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(len, 0);
    b.writeUInt32LE(type, 4);
    return b;
  };
  return Buffer.concat([header, ch(j.length, 0x4e4f534a), j, ch(bin.length, 0x004e4942), bin]);
}

describe('optimizeForBrowser', () => {
  let dir: string;
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'browser-files-'))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const image = (name: string, size: number, alpha: boolean) => {
    const p = join(dir, name);
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc=size=${size}x${size}:rate=1,noise=alls=30:allf=t`, '-frames:v', '1', ...(alpha ? ['-pix_fmt', 'rgba'] : []), p]);
    return p;
  };

  it('shrinks an opaque texture inside a VRM to 1024 as JPEG, keeping the rest of the file', async () => {
    const vrm = join(dir, 'a.vrm');
    writeFileSync(vrm, glb(readFileSync(image('big.png', 2048, false))));
    const before = readFileSync(vrm).length;
    await optimizeForBrowser(vrm, join(dir, 'cache'), 'ffmpeg');
    const { json, bin } = glbParts(readFileSync(vrm));
    expect(readFileSync(vrm).length).toBeLessThan(before / 2);
    expect(json.images[0].mimeType).toBe('image/jpeg');
    expect(json.extensions).toEqual({ VRMC_vrm: { kept: true } });
    const views = json.bufferViews as { byteOffset: number; byteLength: number }[];
    expect(bin.subarray(views[0]!.byteOffset, views[0]!.byteOffset + 12)).toEqual(Buffer.alloc(12, 7));
    expect(bin.subarray(views[2]!.byteOffset, views[2]!.byteOffset + 8)).toEqual(Buffer.alloc(8, 9));
    expect(views[2]!.byteOffset % 4).toBe(0);
    const jpg = join(dir, 'out.jpg');
    writeFileSync(jpg, bin.subarray(views[1]!.byteOffset, views[1]!.byteOffset + views[1]!.byteLength));
    expect(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width', '-of', 'csv=p=0', jpg]).toString().trim()).toBe('1024');
  });

  it('keeps a transparent texture PNG (shrunk), and leaves small ones as they are', async () => {
    const vrm = join(dir, 'b.vrm');
    writeFileSync(vrm, glb(readFileSync(image('alpha.png', 2048, true))));
    await optimizeForBrowser(vrm, join(dir, 'cache'), 'ffmpeg');
    expect(glbParts(readFileSync(vrm)).json.images[0].mimeType).toBe('image/png');
    const small = join(dir, 'c.vrm');
    const original = glb(readFileSync(image('small.png', 512, false)));
    writeFileSync(small, original);
    await optimizeForBrowser(small, join(dir, 'cache'), 'ffmpeg');
    expect(readFileSync(small)).toEqual(original);
  });

  it('shrinks the sets’ furniture textures to 512, and stores a gzipped copy of each JSON file beside it', async () => {
    mkdirSync(join(dir, 'casting-assets', 'chair'), { recursive: true });
    const jpg = join(dir, 'casting-assets', 'chair', 'wood.jpg');
    writeFileSync(jpg, readFileSync(image('wood.jpg', 1024, false)));
    await optimizeForBrowser(jpg, join(dir, 'cache'), 'ffmpeg');
    expect(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width', '-of', 'csv=p=0', jpg]).toString().trim()).toBe('512');
    const json = join(dir, 'clip.json');
    writeFileSync(json, JSON.stringify({ frames: Array.from({ length: 500 }, (_, i) => i) }));
    await optimizeForBrowser(json, join(dir, 'cache'), 'ffmpeg');
    expect(gunzipSync(readFileSync(`${json}.gz`))).toEqual(readFileSync(json));
  });

  it('shrinks a loose image over 2048 in place, and answers from its cache the second time', async () => {
    const jpg = image('huge.jpg', 4096, false);
    const copy = join(dir, 'huge2.jpg');
    writeFileSync(copy, readFileSync(jpg));
    await optimizeForBrowser(jpg, join(dir, 'cache'), 'ffmpeg');
    expect(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width', '-of', 'csv=p=0', jpg]).toString().trim()).toBe('2048');
    await optimizeForBrowser(copy, join(dir, 'cache'), 'no-such-ffmpeg');
    expect(readFileSync(copy)).toEqual(readFileSync(jpg));
  });
});
