// Learn for drums, in 3D (owner 2026-11-29: "a similar 3D visualization ... for drums"; floating sticks and a kick
// pedal, no drummer): a drum kit built from plain shapes, seen from above and in front, the two sticks swinging from hit
// to hit (drumMotion.ts) and the kick's beater swinging on the kick's hits. A struck drum's head and a struck cymbal
// flash Casperaki red, cymbals wobble, and an R or L badge shows over the stick that is hitting.

import {
  AmbientLight,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Sprite,
  SpriteMaterial,
  Vector3,
  WebGLRenderer,
} from 'three';

import { stickAt, type StickHit } from './drumMotion';
import { drumPart, type DrumHit, type DrumPiece, type Sticking } from './drumNotation';

const RED = new Color('#ff0000');
const HEAD = new Color('#ecebe6');
const BRONZE = new Color('#c9a04a');
/** Drum shells: light metallic grey, so they stand out against the dark background (owner 2026-11-29: "the bodies of some drums are dark and hard to make out"). */
const SHELL = new Color('#a7aab3');
/** How long a struck piece stays red (beats). */
const FLASH_BEATS = 0.18;

interface PieceShape {
  /** Where a stick strikes it (the top of its head or bow). */
  readonly at: Vector3;
  readonly radius: number;
  readonly cymbal: boolean;
}

/** The kit around a drummer sitting at +z, facing -z (metres). */
const KIT: Readonly<Record<Exclude<DrumPiece, 'kick'>, PieceShape>> = {
  snare: { at: new Vector3(-0.27, 0.64, 0.12), radius: 0.17, cymbal: false },
  hat: { at: new Vector3(-0.56, 0.86, 0.02), radius: 0.18, cymbal: true },
  tom1: { at: new Vector3(-0.14, 0.82, -0.22), radius: 0.13, cymbal: false },
  tom2: { at: new Vector3(0.17, 0.82, -0.22), radius: 0.14, cymbal: false },
  tom3: { at: new Vector3(0.44, 0.58, 0.12), radius: 0.2, cymbal: false },
  crash: { at: new Vector3(-0.42, 1.08, -0.38), radius: 0.24, cymbal: true },
  ride: { at: new Vector3(0.64, 0.96, -0.16), radius: 0.27, cymbal: true },
  perc: { at: new Vector3(0.06, 0.95, 0.26), radius: 0.05, cymbal: false },
};
const KICK = { center: new Vector3(0, 0.27, -0.12), radius: 0.27, length: 0.4 };

/** Where each hand holds its stick, relative to the stick's tip (towards the drummer, to its side, above). */
const GRIP: Readonly<Record<'R' | 'L', Vector3>> = { R: new Vector3(0.16, 0.16, 0.36), L: new Vector3(-0.16, 0.16, 0.36) };
const STICK_LENGTH = 0.41;
const LIFT = 0.2;

export class DrumKitScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(32, 1, 0.05, 20);
  private readonly heads = new Map<DrumPiece, Mesh>();
  private readonly cymbals = new Map<DrumPiece, Group>();
  private readonly sticks: Record<'R' | 'L', Mesh>;
  private readonly badges: Record<'R' | 'L', Sprite>;
  private readonly beater: Group;
  private hits: { R: StickHit[]; L: StickHit[]; F: StickHit[] } = { R: [], L: [], F: [] };
  private all: { beat: number; piece: DrumPiece }[] = [];
  /** How long the part runs before it repeats (beats): the one bar the preview loops, or the whole song. */
  private loop = 4;
  private clock = { beat: undefined as number | undefined, at: 0, bpm: 120, playing: false };
  private frame = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.scene.add(new HemisphereLight(0xffffff, 0x303038, 1.5));
    this.scene.add(new AmbientLight(0xffffff, 0.35));
    const sun = new DirectionalLight(0xffffff, 2.2);
    sun.position.set(-1, 3, 2);
    this.scene.add(sun);
    this.buildKit();
    const stick = () => {
      const m = new Mesh(new CylinderGeometry(0.006, 0.009, STICK_LENGTH, 10), new MeshStandardMaterial({ color: 0xd9b27c, roughness: 0.6 }));
      this.scene.add(m);
      return m;
    };
    this.sticks = { R: stick(), L: stick() };
    const badge = (label: 'R' | 'L') => {
      const s = new Sprite(new SpriteMaterial({ map: badgeTexture(label), depthTest: false, transparent: true }));
      s.scale.set(0.09, 0.09, 1);
      s.renderOrder = 10;
      s.visible = false;
      this.scene.add(s);
      return s;
    };
    this.badges = { R: badge('R'), L: badge('L') };
    // The kick pedal's beater: a shaft from the pedal's axle, a felt head at its end.
    this.beater = new Group();
    const shaft = new Mesh(new CylinderGeometry(0.006, 0.006, 0.22, 8), new MeshStandardMaterial({ color: 0x9a9aa2, metalness: 0.6, roughness: 0.4 }));
    shaft.position.y = 0.11;
    const felt = new Mesh(new CylinderGeometry(0.03, 0.03, 0.05, 16), new MeshStandardMaterial({ color: 0xf0f0ea }));
    felt.rotation.z = Math.PI / 2;
    felt.position.y = 0.22;
    this.beater.add(shaft, felt);
    this.beater.position.set(KICK.center.x, 0.05, KICK.center.z + KICK.length / 2 + 0.16);
    this.scene.add(this.beater);
    // From above and in front, the whole kit in view.
    this.camera.position.set(0.04, 2.75, 2.05);
    this.camera.lookAt(0.04, 0.5, -0.12);
  }

  /** The part to play: its hits, who plays each, and how long it runs before it repeats (beats). */
  setBar(hits: readonly DrumHit[], sticking: readonly Sticking[], loopBeats = 4): void {
    this.loop = loopBeats;
    const by: { R: StickHit[]; L: StickHit[]; F: StickHit[] } = { R: [], L: [], F: [] };
    hits.forEach((h, i) => {
      const who = sticking[i];
      if (who) by[who].push({ beat: h.start, piece: drumPart(h.pitch).piece });
    });
    this.hits = by;
    this.all = hits.map((h) => ({ beat: h.start, piece: drumPart(h.pitch).piece }));
  }

  setBeat(beat: number | undefined, bpm: number, playing: boolean): void {
    this.clock = { beat, at: performance.now(), bpm, playing: playing && beat !== undefined };
  }

  resize(width: number, height: number): void {
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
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
    for (const b of Object.values(this.badges)) {
      b.material.map?.dispose();
      b.material.dispose();
    }
    this.renderer.dispose();
  }

  private beatNow(): number | undefined {
    const c = this.clock;
    if (c.beat === undefined) return undefined;
    return c.playing ? c.beat + ((performance.now() - c.at) / 1000) * (c.bpm / 60) : c.beat;
  }

  private update(): void {
    const now = this.beatNow();
    const beat = now === undefined ? undefined : ((now % this.loop) + this.loop) % this.loop;
    // Struck pieces: red for a moment; cymbals wobble, dying away.
    const since = (piece: DrumPiece) => {
      if (beat === undefined) return Infinity;
      let best = Infinity;
      for (const h of this.all) {
        if (h.piece !== piece) continue;
        const d = (((beat - h.beat) % this.loop) + this.loop) % this.loop;
        best = Math.min(best, d);
      }
      return best;
    };
    for (const [piece, head] of this.heads) {
      const mat = head.material as MeshStandardMaterial;
      mat.color.copy(since(piece) < FLASH_BEATS ? RED : piece === 'kick' || !this.isCymbal(piece) ? HEAD : BRONZE);
    }
    for (const [piece, g] of this.cymbals) {
      const d = since(piece);
      const wobble = d === Infinity ? 0 : Math.exp(-d * 3) * Math.sin(d * 18) * 0.12;
      g.rotation.x = -0.12 + wobble;
      const mat = (g.children[0] as Mesh).material as MeshStandardMaterial;
      mat.color.copy(d < FLASH_BEATS ? RED : BRONZE);
    }
    // The sticks.
    for (const hand of ['R', 'L'] as const) {
      const stick = this.sticks[hand];
      const badge = this.badges[hand];
      const s = beat === undefined ? undefined : stickAt(this.hits[hand], beat, this.loop);
      const rest = hand === 'R' ? KIT.hat.at.clone().add(new Vector3(0.45, 0, 0)) : KIT.snare.at;
      const from = s ? this.strikePoint(s.from) : this.hits[hand][0] ? this.strikePoint(this.hits[hand][0]!.piece) : rest;
      const to = s ? this.strikePoint(s.to) : from;
      const u = s ? s.u : 0;
      const e = u * u * (3 - 2 * u);
      const tip = from.clone().lerp(to, e);
      tip.y += (s ? s.lift : 0.4) * LIFT;
      const grip = tip.clone().add(GRIP[hand]);
      grip.y -= (s ? s.lift : 0.4) * LIFT * 0.5;
      this.placeStick(stick, grip, tip);
      badge.visible = s !== undefined && s.lift < 0.35;
      badge.position.copy(tip).add(new Vector3(0, 0.12, 0));
    }
    // The kick's beater: back, then forward onto the head on each kick.
    const k = beat === undefined ? undefined : stickAt(this.hits.F, beat, this.loop);
    this.beater.rotation.x = -(k ? k.lift : 0.5) * 0.9;
  }

  private isCymbal(piece: DrumPiece): boolean {
    return piece !== 'kick' && KIT[piece].cymbal;
  }

  /** Where a stick strikes a piece (the kick is played by the foot; a stick never goes there). */
  private strikePoint(piece: DrumPiece): Vector3 {
    if (piece === 'kick') return KIT.snare.at.clone();
    const p = KIT[piece];
    // Cymbals are struck towards their edge nearest the drummer; drums in the middle of the head.
    return p.cymbal ? p.at.clone().add(new Vector3(0, 0, p.radius * 0.55)) : p.at.clone();
  }

  private placeStick(stick: Mesh, grip: Vector3, tip: Vector3): void {
    const dir = tip.clone().sub(grip);
    stick.position.copy(grip).add(dir.clone().normalize().multiplyScalar(STICK_LENGTH / 2));
    stick.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), dir.normalize()));
  }

  private buildKit(): void {
    const mat = (color: Color, o: Partial<{ metalness: number; roughness: number }> = {}) => new MeshStandardMaterial({ color, roughness: o.roughness ?? 0.5, metalness: o.metalness ?? 0 });
    // Drums: a shell with a head on top.
    for (const piece of ['snare', 'tom1', 'tom2', 'tom3', 'perc'] as const) {
      const p = KIT[piece];
      const depth = piece === 'tom3' ? 0.36 : piece === 'snare' ? 0.13 : piece === 'perc' ? 0.14 : 0.16;
      const shell = new Mesh(new CylinderGeometry(p.radius, p.radius, depth, 32), mat(SHELL, { roughness: 0.3, metalness: 0.2 }));
      shell.position.copy(p.at).add(new Vector3(0, -depth / 2 - 0.004, 0));
      const head = new Mesh(new CylinderGeometry(p.radius * 0.98, p.radius * 0.98, 0.008, 32), mat(HEAD.clone()));
      head.position.copy(p.at);
      this.scene.add(shell, head);
      this.heads.set(piece, head);
    }
    // Cymbals: a thin bronze disc, tilted a little towards the drummer, on a stand.
    for (const piece of ['hat', 'crash', 'ride'] as const) {
      const p = KIT[piece];
      const g = new Group();
      const disc = new Mesh(new CylinderGeometry(p.radius, p.radius * 0.96, 0.006, 40), mat(BRONZE.clone(), { metalness: 0.7, roughness: 0.35 }));
      g.add(disc);
      g.position.copy(p.at);
      this.scene.add(g);
      this.cymbals.set(piece, g);
      const stand = new Mesh(new CylinderGeometry(0.008, 0.008, p.at.y, 8), mat(new Color(0x9a9aa2), { metalness: 0.6, roughness: 0.4 }));
      stand.position.set(p.at.x, p.at.y / 2, p.at.z);
      this.scene.add(stand);
    }
    // The kick: lying on its side, its batter head towards the drummer.
    const kick = new Mesh(new CylinderGeometry(KICK.radius, KICK.radius, KICK.length, 40), mat(SHELL, { roughness: 0.3, metalness: 0.2 }));
    kick.rotation.x = Math.PI / 2;
    kick.position.copy(KICK.center);
    const kickHead = new Mesh(new CylinderGeometry(KICK.radius * 0.98, KICK.radius * 0.98, 0.008, 40), mat(HEAD.clone()));
    kickHead.rotation.x = Math.PI / 2;
    kickHead.position.copy(KICK.center).add(new Vector3(0, 0, KICK.length / 2 + 0.005));
    this.scene.add(kick, kickHead);
    this.heads.set('kick', kickHead);
  }
}

/** An R or L badge: white on Casperaki red. */
function badgeTexture(label: string): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  if (!g) throw new Error('badgeTexture: no 2D canvas');
  g.fillStyle = '#ff0000';
  g.beginPath();
  g.arc(32, 32, 28, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = 4;
  g.strokeStyle = '#ffffff';
  g.stroke();
  g.fillStyle = '#ffffff';
  g.font = 'bold 34px Archivo, system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(label, 32, 34);
  return new CanvasTexture(c);
}
