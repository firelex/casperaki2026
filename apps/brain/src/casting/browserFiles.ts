// Files made lighter for the live casting's browser (docs/superpowers/specs/2026-12-05-realtime-casting-design.md):
// textures inside avatar files (.vrm, .glb) shrunk to at most EMBEDDED_MAX pixels, as JPEG unless they are
// transparent, their morph targets' normals dropped, loose images shrunk to at most LOOSE_MAX (furniture
// FURNITURE_MAX), JSON gzipped beside itself. The MP4 keeps the originals; this only touches the live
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
export const BROWSER_FILES_VERSION = 3;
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

/** Extensions that point at accessors or buffer views in ways compact() does not follow. */
const UNFOLLOWED = ['EXT_mesh_gpu_instancing', 'KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_meshopt_compression'];

/** The morph targets' normals and tangents removed (mouths then shade a little wrong as they move: lighter files).
 *  True when there were any. */
function dropMorphNormals(json: GltfJson): boolean {
  let dropped = false;
  for (const mesh of json.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      for (const target of prim.targets ?? []) {
        for (const key of ['NORMAL', 'TANGENT']) {
          if (key in target) {
            delete target[key];
            dropped = true;
          }
        }
      }
    }
  }
  return dropped;
}

/**
 * The GLB again with only the accessors and buffer views still used, the buffer views laid out anew in their order
 * (each on a 4-byte boundary), `replaced` buffer views' bytes swapped in.
 */
function compact(json: GltfJson, bin: Buffer, replaced: ReadonlyMap<number, Buffer>): Buffer {
  const unfollowed = ((json.extensionsUsed ?? []) as string[]).filter((e) => UNFOLLOWED.includes(e));
  if (unfollowed.length) throw new Error(`browser files: cannot compact a GLB using ${unfollowed.join(', ')}`);
  if ((json.buffers ?? []).length !== 1) throw new Error(`browser files: a GLB with ${(json.buffers ?? []).length} buffers (one expected)`);
  // Accessors still used, renumbered in their old order.
  const accessorRefs: { get: () => number; set: (n: number) => void }[] = [];
  const ref = (o: Record<string, number>, k: string) => accessorRefs.push({ get: () => o[k]!, set: (n) => (o[k] = n) });
  for (const mesh of json.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      for (const k of Object.keys(prim.attributes ?? {})) ref(prim.attributes, k);
      if (prim.indices !== undefined) ref(prim, 'indices');
      for (const target of prim.targets ?? []) for (const k of Object.keys(target)) ref(target, k);
    }
  }
  for (const skin of json.skins ?? []) if (skin.inverseBindMatrices !== undefined) ref(skin, 'inverseBindMatrices');
  for (const anim of json.animations ?? []) for (const sampler of anim.samplers ?? []) {
    ref(sampler, 'input');
    ref(sampler, 'output');
  }
  const accessors = (json.accessors ?? []) as GltfJson[];
  const keptAccessors = [...new Set(accessorRefs.map((r) => r.get()))].sort((a, b) => a - b);
  const newAccessor = new Map(keptAccessors.map((old, i) => [old, i]));
  for (const r of accessorRefs) r.set(newAccessor.get(r.get())!);
  json.accessors = keptAccessors.map((i) => accessors[i]);
  // Buffer views still used (by the kept accessors, their sparse parts, the images).
  const viewRefs: { get: () => number; set: (n: number) => void }[] = [];
  const vref = (o: Record<string, number>) => viewRefs.push({ get: () => o.bufferView!, set: (n) => (o.bufferView = n) });
  for (const a of json.accessors) {
    if (a.bufferView !== undefined) vref(a);
    if (a.sparse) {
      vref(a.sparse.indices);
      vref(a.sparse.values);
    }
  }
  for (const img of json.images ?? []) if (img.bufferView !== undefined) vref(img);
  const views = (json.bufferViews ?? []) as { buffer: number; byteOffset?: number; byteLength: number }[];
  const keptViews = [...new Set(viewRefs.map((r) => r.get()))].sort((a, b) => (views[a]!.byteOffset ?? 0) - (views[b]!.byteOffset ?? 0));
  const newView = new Map(keptViews.map((old, i) => [old, i]));
  for (const r of viewRefs) r.set(newView.get(r.get())!);
  const parts: Buffer[] = [];
  let at = 0;
  json.bufferViews = keptViews.map((k) => {
    const v = views[k]!;
    const data = replaced.get(k) ?? bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
    const padded = pad4(data, 0);
    parts.push(padded);
    const out = { ...v, byteOffset: at, byteLength: data.length };
    at += padded.length;
    return out;
  });
  json.buffers[0].byteLength = at;
  return glbFrom(json, Buffer.concat(parts));
}

/** The GLB lighter for the browser: its textures shrunk, its morph targets' normals dropped; null when neither applied. */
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
  const dropped = dropMorphNormals(json);
  if (replaced.size === 0 && !dropped) return null;
  return compact(json, bin, replaced);
}

/** Makes `file` lighter for the browser in place (unchanged when it is light enough or not an image or avatar file). */
export async function optimizeForBrowser(file: string, cacheDir: string, ffmpegBin: string): Promise<void> {
  const ext = extname(file).toLowerCase();
  if (ext === '.json') {
    // Moves and clips are long JSON: a gzipped copy beside the file, which the brain sends to browsers taking gzip.
    writeFileSync(`${file}.gz`, gzipSync(readFileSync(file), { level: 9 }));
    return;
  }
  if (!SHRUNK_EXTENSIONS.includes(ext)) return;
  const looseMax = file.split(sep).includes('casting-assets') ? FURNITURE_MAX : LOOSE_MAX;
  copyFileSync(browserCopy(file, cacheDir, ffmpegBin, looseMax), file);
}

/** The files browserCopy makes lighter: avatar files and images. */
export const SHRUNK_EXTENSIONS: readonly string[] = ['.vrm', '.glb', '.png', '.jpg', '.jpeg'];

/**
 * The path of a lighter copy of `file` for the browser (an avatar file's textures shrunk to EMBEDDED_MAX and its morph
 * targets' normals dropped; a loose image shrunk to `looseMax`), kept in `cacheDir` by the original's hash so each file
 * is shrunk once. The copy is the original's bytes when nothing applied. Throws for a file of another kind.
 */
export function browserCopy(file: string, cacheDir: string, ffmpegBin: string, looseMax: number): string {
  const ext = extname(file).toLowerCase();
  if (!SHRUNK_EXTENSIONS.includes(ext)) throw new Error(`browser files: ${file} is not an avatar file or image (${SHRUNK_EXTENSIONS.join(', ')})`);
  const avatar = ext === '.vrm' || ext === '.glb';
  const original = readFileSync(file);
  const cached = join(cacheDir, `${createHash('sha1').update(`v${VERSION}\0${looseMax}\0`).update(original).digest('hex')}${ext}`);
  if (existsSync(cached)) return cached;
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
    return cached;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
