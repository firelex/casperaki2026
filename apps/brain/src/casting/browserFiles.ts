// Files made lighter for the live casting's browser (docs/superpowers/specs/2026-12-05-realtime-casting-design.md):
// textures inside avatar files (.vrm, .glb) shrunk to at most EMBEDDED_MAX pixels, as JPEG unless they are
// transparent, and loose images shrunk to at most LOOSE_MAX. The MP4 keeps the originals; this only touches the live
// player's staged copies. Each result is kept by the original file's hash, so a file is shrunk once.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

/** The largest side of a texture inside an avatar file (the audience is seen small; faces still read at 1024). */
export const EMBEDDED_MAX = 1024;
/** The largest side of a loose image (the studio's panorama, the lighting). */
export const LOOSE_MAX = 2048;
/** The largest side of the sets' furniture textures (casting-assets/): furniture is seen small. */
export const FURNITURE_MAX = 512;
/** Bumped when the shrinking changes, so cached results are made again (and shared folders start afresh). */
export const BROWSER_FILES_VERSION = 2;
const VERSION = BROWSER_FILES_VERSION;

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GltfJson = any;

/** A GLB's JSON and binary chunk. */
export function glbParts(glb: Buffer): { json: GltfJson; bin: Buffer } {
  if (glb.readUInt32LE(0) !== GLB_MAGIC) throw new Error('browser files: not a GLB file');
  const jsonLength = glb.readUInt32LE(12);
  if (glb.readUInt32LE(16) !== JSON_CHUNK) throw new Error('browser files: the GLB does not start with its JSON chunk');
  const json = JSON.parse(glb.subarray(20, 20 + jsonLength).toString('utf8')) as GltfJson;
  const binAt = 20 + jsonLength;
  if (binAt >= glb.length) return { json, bin: Buffer.alloc(0) };
  if (glb.readUInt32LE(binAt + 4) !== BIN_CHUNK) throw new Error('browser files: the GLB has no binary chunk after its JSON');
  return { json, bin: glb.subarray(binAt + 8, binAt + 8 + glb.readUInt32LE(binAt)) };
}

const pad4 = (b: Buffer, fill: number) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, fill)]);

function glbFrom(json: GltfJson, bin: Buffer): Buffer {
  const j = pad4(Buffer.from(JSON.stringify(json)), 0x20);
  const b = pad4(bin, 0);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(GLB_MAGIC, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + j.length + 8 + b.length, 8);
  const chunk = (len: number, type: number) => {
    const c = Buffer.alloc(8);
    c.writeUInt32LE(len, 0);
    c.writeUInt32LE(type, 4);
    return c;
  };
  return Buffer.concat([header, chunk(j.length, JSON_CHUNK), j, chunk(b.length, BIN_CHUNK), b]);
}

/** An image's size and whether it has an alpha channel (ffprobe). */
function probe(ffmpegBin: string, file: string): { width: number; height: number; alpha: boolean } {
  const ffprobe = ffmpegBin.replace(/ffmpeg(\.exe)?$/u, 'ffprobe$1');
  const out = execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'stream=width,height,pix_fmt', '-of', 'csv=p=0', file]).toString().trim();
  const [w, h, fmt] = out.split(',');
  const width = Number(w);
  const height = Number(h);
  if (!(width > 0 && height > 0) || !fmt) throw new Error(`browser files: ffprobe could not read the image ${file}: "${out}"`);
  return { width, height, alpha: /a|ya8|pal8/u.test(fmt) && fmt !== 'gray' };
}

/** `file` shrunk so its longer side is at most `max`, written to `out` (format from out's extension). */
function shrink(ffmpegBin: string, file: string, out: string, max: number): void {
  execFileSync(ffmpegBin, ['-loglevel', 'error', '-y', '-i', file, '-vf', `scale='if(gte(iw,ih),min(${max},iw),-2)':'if(gte(iw,ih),-2,min(${max},ih))':flags=lanczos`, '-q:v', '3', '-frames:v', '1', out]);
}

/** The textures inside a GLB shrunk; null when none needed it. */
function shrinkGlb(ffmpegBin: string, glb: Buffer, work: string): Buffer | null {
  const { json, bin } = glbParts(glb);
  const images = (json.images ?? []) as { bufferView?: number; mimeType?: string }[];
  const views = (json.bufferViews ?? []) as { buffer: number; byteOffset?: number; byteLength: number }[];
  const replaced = new Map<number, Buffer>();
  images.forEach((img, i) => {
    if (img.bufferView === undefined) return;
    const v = views[img.bufferView]!;
    const data = bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
    const src = join(work, `in-${i}${img.mimeType === 'image/jpeg' ? '.jpg' : '.png'}`);
    writeFileSync(src, data);
    const { width, height, alpha } = probe(ffmpegBin, src);
    if (Math.max(width, height) <= EMBEDDED_MAX) return;
    const out = join(work, `out-${i}${alpha ? '.png' : '.jpg'}`);
    shrink(ffmpegBin, src, out, EMBEDDED_MAX);
    replaced.set(img.bufferView, readFileSync(out));
    img.mimeType = alpha ? 'image/png' : 'image/jpeg';
  });
  if (replaced.size === 0) return null;
  if ((json.buffers ?? []).length !== 1) throw new Error(`browser files: a GLB with ${(json.buffers ?? []).length} buffers (one expected)`);
  // Lay the buffer views out again in their order in the file, each on a 4-byte boundary.
  const order = views.map((_, k) => k).sort((a, b) => (views[a]!.byteOffset ?? 0) - (views[b]!.byteOffset ?? 0));
  const parts: Buffer[] = [];
  let at = 0;
  for (const k of order) {
    const v = views[k]!;
    const data = replaced.get(k) ?? bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
    const padded = pad4(data, 0);
    v.byteOffset = at;
    v.byteLength = data.length;
    parts.push(padded);
    at += padded.length;
  }
  json.buffers[0].byteLength = at;
  return glbFrom(json, Buffer.concat(parts));
}

/** Makes `file` lighter for the browser in place (unchanged when it is light enough or not an image or avatar file). */
export async function optimizeForBrowser(file: string, cacheDir: string, ffmpegBin: string): Promise<void> {
  const ext = extname(file).toLowerCase();
  if (ext === '.json') {
    // Moves and clips are long JSON: a gzipped copy beside the file, which the brain sends to browsers taking gzip.
    writeFileSync(`${file}.gz`, gzipSync(readFileSync(file), { level: 9 }));
    return;
  }
  const avatar = ext === '.vrm' || ext === '.glb';
  const looseMax = file.split(sep).includes('casting-assets') ? FURNITURE_MAX : LOOSE_MAX;
  if (!avatar && ext !== '.png' && ext !== '.jpg' && ext !== '.jpeg') return;
  const original = readFileSync(file);
  const cached = join(cacheDir, `${createHash('sha1').update(`v${VERSION}\0${looseMax}\0`).update(original).digest('hex')}${ext}`);
  if (existsSync(cached)) {
    copyFileSync(cached, file);
    return;
  }
  const work = mkdtempSync(join(tmpdir(), 'browser-files-'));
  try {
    let result: Buffer = original;
    if (avatar) {
      result = shrinkGlb(ffmpegBin, original, work) ?? original;
    } else {
      const { width, height } = probe(ffmpegBin, file);
      if (Math.max(width, height) > looseMax) {
        const out = join(work, `out${ext}`);
        shrink(ffmpegBin, file, out, looseMax);
        result = readFileSync(out);
      }
    }
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(`${cached}.tmp-${process.pid}`, result);
    renameSync(`${cached}.tmp-${process.pid}`, cached);
    if (result !== original) writeFileSync(file, result);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
