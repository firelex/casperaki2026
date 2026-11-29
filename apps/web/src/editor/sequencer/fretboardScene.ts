// Learn for guitar and bass, in 3D: the neck seen from in front and above (the nut on the left, the highest string at
// the top, as in the tablature), the notes sounding now pressed: a red dot on the string behind its fret with the
// fretting finger's number over it (1 index .. 4 little finger), an open string red with a 0 at the nut.

import {
  AmbientLight,
  BoxGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  WebGLRenderer,
} from 'three';

import { MAX_FRET } from './fretboard';
import type { FrettedNote } from './TabStrip';

const RED = new Color('#ff0000');
const STEEL = new Color('#c9ccd3');
const INLAYS = [3, 5, 7, 9, 15];

export class FretboardScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(30, 1, 0.01, 10);
  private strings: Mesh[] = [];
  private readonly dots: Mesh[] = [];
  private readonly badges: Sprite[] = [];
  private readonly textures = new Map<number, CanvasTexture>();
  private notes: readonly FrettedNote[] = [];
  private scale = 0.65;
  private width = 0.06;
  private count = 6;
  private clock = { beat: undefined as number | undefined, at: 0, bpm: 120, playing: false };
  private frame = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.scene.add(new HemisphereLight(0xffffff, 0x303038, 1.5));
    this.scene.add(new AmbientLight(0xffffff, 0.4));
    const sun = new DirectionalLight(0xffffff, 2);
    sun.position.set(0.3, 1.5, 1);
    this.scene.add(sun);
  }

  /** The instrument (its strings and scale length) and the notes it plays. */
  setPart(notes: readonly FrettedNote[], kind: 'guitar' | 'bass'): void {
    this.notes = notes;
    this.count = kind === 'bass' ? 4 : 6;
    this.scale = kind === 'bass' ? 0.86 : 0.65;
    this.width = kind === 'bass' ? 0.056 : 0.06;
    this.build();
  }

  setBeat(beat: number | undefined, bpm: number, playing: boolean): void {
    this.clock = { beat, at: performance.now(), bpm, playing: playing && beat !== undefined };
  }

  resize(width: number, height: number): void {
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(1, height);
    this.fit();
  }

  start(): void {
    const tick = () => {
      if (this.disposed) return;
      this.update();
      this.renderer.render(this.scene, this.camera);
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    for (const t of this.textures.values()) t.dispose();
    this.renderer.dispose();
  }

  /** Where fret n's wire is along the neck (metres from the nut). */
  private fretX(n: number): number {
    return this.scale * (1 - 2 ** (-n / 12));
  }

  /** Where a string runs across the neck (the lowest nearest the viewer). */
  private stringZ(s: number): number {
    return this.width / 2 - (s / (this.count - 1)) * this.width;
  }

  private build(): void {
    while (this.scene.children.length > 3) this.scene.remove(this.scene.children[3]!);
    this.strings = [];
    this.dots.length = 0;
    this.badges.length = 0;
    const length = this.fretX(MAX_FRET) + 0.02;
    const board = new Mesh(new BoxGeometry(length, 0.01, this.width + 0.016), new MeshStandardMaterial({ color: 0x5a3b26, roughness: 0.8 }));
    board.position.set(length / 2, -0.006, 0);
    this.scene.add(board);
    const nut = new Mesh(new BoxGeometry(0.004, 0.006, this.width + 0.016), new MeshStandardMaterial({ color: 0xf1eee3 }));
    nut.position.set(0, 0.001, 0);
    this.scene.add(nut);
    for (let n = 1; n <= MAX_FRET; n++) {
      const wire = new Mesh(new BoxGeometry(0.0015, 0.003, this.width + 0.014), new MeshStandardMaterial({ color: 0xd8d8de, metalness: 0.8, roughness: 0.3 }));
      wire.position.set(this.fretX(n), 0, 0);
      this.scene.add(wire);
    }
    const inlay = (n: number, z: number) => {
      const d = new Mesh(new CylinderGeometry(0.004, 0.004, 0.001, 20), new MeshStandardMaterial({ color: 0xece9df }));
      d.position.set((this.fretX(n - 1) + this.fretX(n)) / 2, 0, z);
      this.scene.add(d);
    };
    for (const n of INLAYS) inlay(n, 0);
    inlay(12, this.width * 0.25);
    inlay(12, -this.width * 0.25);
    for (let s = 0; s < this.count; s++) {
      const thick = 0.0006 + (this.count - 1 - s) * 0.00025 + (this.count === 4 ? 0.0006 : 0);
      const str = new Mesh(new CylinderGeometry(thick, thick, length + 0.02, 8), new MeshStandardMaterial({ color: STEEL.clone(), metalness: 0.8, roughness: 0.3 }));
      str.rotation.z = Math.PI / 2;
      str.position.set(length / 2 - 0.01, 0.003, this.stringZ(s));
      this.scene.add(str);
      this.strings.push(str);
    }
    this.fit();
  }

  private fit(): void {
    const length = this.fretX(MAX_FRET);
    const vfov = (this.camera.fov * Math.PI) / 180;
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    const d = ((length + 0.06) * 0.55) / Math.tan(hfov / 2);
    const cx = length / 2;
    this.camera.position.set(cx, d * 0.9, d * 0.42);
    this.camera.lookAt(cx, 0, 0);
    this.camera.updateProjectionMatrix();
  }

  private texture(finger: number): CanvasTexture {
    const had = this.textures.get(finger);
    if (had) return had;
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const g = c.getContext('2d');
    if (!g) throw new Error('fretboard: no 2D canvas');
    g.fillStyle = '#ff0000';
    g.beginPath();
    g.arc(32, 32, 28, 0, Math.PI * 2);
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = '#ffffff';
    g.stroke();
    g.fillStyle = '#ffffff';
    g.font = 'bold 36px Archivo, system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(finger), 32, 34);
    const t = new CanvasTexture(c);
    this.textures.set(finger, t);
    return t;
  }

  private update(): void {
    const c = this.clock;
    const beat = c.beat === undefined ? undefined : c.playing ? c.beat + ((performance.now() - c.at) / 1000) * (c.bpm / 60) : c.beat;
    const now = beat === undefined ? [] : this.notes.filter((n) => n.pos && beat >= n.start && beat < n.start + n.length);
    const open = new Set(now.filter((n) => n.pos!.fret === 0).map((n) => n.pos!.string));
    this.strings.forEach((s, i) => (s.material as MeshStandardMaterial).color.copy(open.has(i) ? RED : STEEL));
    while (this.dots.length < now.length) {
      const d = new Mesh(new SphereGeometry(0.0045, 16, 12), new MeshStandardMaterial({ color: RED, roughness: 0.4 }));
      this.scene.add(d);
      this.dots.push(d);
      const b = new Sprite(new SpriteMaterial({ depthTest: false, transparent: true }));
      b.scale.set(0.014, 0.014, 1);
      b.renderOrder = 10;
      this.scene.add(b);
      this.badges.push(b);
    }
    this.dots.forEach((d, i) => {
      const n = now[i];
      const b = this.badges[i]!;
      d.visible = Boolean(n && n.pos!.fret > 0);
      b.visible = Boolean(n);
      if (!n) return;
      const p = n.pos!;
      const x = p.fret === 0 ? -0.012 : this.fretX(p.fret - 1) + (this.fretX(p.fret) - this.fretX(p.fret - 1)) * 0.7;
      d.position.set(x, 0.005, this.stringZ(p.string));
      if (b.material.map !== this.texture(p.finger)) {
        b.material.map = this.texture(p.finger);
        b.material.needsUpdate = true;
      }
      b.position.set(x, 0.02, this.stringZ(p.string) - 0.006);
    });
  }
}
