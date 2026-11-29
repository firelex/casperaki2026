// The learn view's 3D piano and hands (owner 2026-11-29: "draw a piano and a human hand with fingers playing the
// melody"). The keyboard is built at real size (metres); the hands are the WebXR generic hands (public/hands, MIT): the
// right one always, the left one too for a part that has left-hand notes (the piano school).
// Its 25 joints are siblings (each is posed directly, as WebXR hand tracking does), so the fingers are posed here: each
// finger's joints bend about the finger's own bending axis (curled as on a piano, further down while it presses), and
// the finger turns sideways at its knuckle to reach its key. The hand glides along the keyboard
// (pianoHandMotion.ts). The model's axes: fingers along -Y, the palm facing -X, index to little finger along +Z; it is
// turned so the fingers point into the keyboard (-Z), the palm faces down and the little finger is towards the high
// notes (+X). The left model is the right one mirrored (its palm faces +X); turned the same way, its little finger is
// towards the low notes, and the same bends and sideways turns (about the palm's normal, which points down for both)
// pose it as the right hand's mirror image. Both hands share one scene, keyboard, lights and renderer.

import {
  AmbientLight,
  BoxGeometry,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  Quaternion,
  CanvasTexture,
  Scene,
  SkinnedMesh,
  Sprite,
  SpriteMaterial,
  Vector3,
  WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

import { handXAt, keyCenter, leadHandAt, notesOfHand, pressAt, WHITE_W, type FingeredNote, type Hand } from './pianoHandMotion';

const WHITE_L = 0.15;
const WHITE_H = 0.022;
const BLACK_W = WHITE_W * 0.6;
const BLACK_L = 0.095;
const BLACK_H = 0.012;
/** How far a key goes down when pressed. */
const KEY_DIP = 0.007;
/** Casperaki red: a pressed key. */
const PRESSED = new Color('#ff0000');
const WHITE = new Color('#f4f4f2');
const BLACK = new Color('#1b1c20');
/** Where the fingertips touch a white key (from its front edge) and a black key. */
const WHITE_TOUCH_Z = -0.045;
const BLACK_TOUCH_Z = -0.085;
/** The thumb lands at least this far behind the keyboard's front edge. */
const THUMB_TOUCH_Z = -0.025;

const FINGERS = {
  1: ['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'],
  2: ['index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 'index-finger-tip'],
  3: ['middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip'],
  4: ['ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 'ring-finger-tip'],
  5: ['pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip'],
} as const satisfies Record<number, readonly string[]>;
type Finger = keyof typeof FINGERS;
const FINGER_IDS: readonly Finger[] = [1, 2, 3, 4, 5];

/** A piano curl: the bend at each joint after the metacarpal (radians), and how much more the knuckle bends to press. */
const CURL: Readonly<Record<Finger, { readonly bends: readonly number[]; readonly press: number }>> = {
  1: { bends: [0.15, 0.25], press: 0.3 },
  2: { bends: [0.45, 0.65, 0.35], press: 0.22 },
  3: { bends: [0.45, 0.65, 0.35], press: 0.22 },
  4: { bends: [0.45, 0.65, 0.35], press: 0.22 },
  5: { bends: [0.4, 0.6, 0.3], press: 0.24 },
};
/** How far a finger may turn sideways at its knuckle to reach its key (radians). */
const MAX_SPREAD = 0.45;
/** The thumb swings further (it reaches under the hand on scales). */
const THUMB_MAX_SPREAD = 0.8;
/** Each model's axes turned into the world (columns: where model X, Y and Z go) and its palm's normal in the model. */
const MODEL_AXES: Readonly<Record<Hand, { readonly x: Vector3; readonly y: Vector3; readonly z: Vector3; readonly palm: Vector3 }>> = {
  // X (palm out) -> up, Y (wrist to fingers reversed) -> towards the viewer, Z (index to little finger) -> high notes.
  right: { x: new Vector3(0, 1, 0), y: new Vector3(0, 0, 1), z: new Vector3(1, 0, 0), palm: new Vector3(-1, 0, 0) },
  // Mirrored: X (the back of the hand) -> up, Z (index to little finger) -> low notes.
  left: { x: new Vector3(0, -1, 0), y: new Vector3(0, 0, 1), z: new Vector3(-1, 0, 0), palm: new Vector3(1, 0, 0) },
};
/** Two hands around middle C (the piano school: both thumbs belong on it): the hand without the keys (leadHandAt) keeps
 *  its thumb's tip at least a key's width from the other thumb's (over the next key out), moving outward when it must... */
const THUMB_GAP = 1.4 * WHITE_W;
/** ...and, while it presses nothing, hovers this much higher. */
const IDLE_LIFT = 0.018;
/** How far ahead the hand about to play takes the keys (seconds). */
const LEAD_SEC = 0.25;
/** Where a hand without notes in the part rests: its thumb over middle C (the piano school's home position). */
const MIDDLE_C = 60;

interface Joint {
  readonly node: Object3D;
  readonly restPos: Vector3;
  readonly restQuat: Quaternion;
}

/** The hand's bend for one frame: how far each finger presses (0..1) and how far it turns sideways (radians; positive:
 *  towards the high notes, turning about the palm's normal, which points down). */
interface FingerPose {
  readonly press: number;
  readonly spread: number;
}

export interface PianoHandOptions {
  /** The hand models (glTF) URLs: the right hand always, the left hand for a part with left-hand notes. */
  readonly handUrls: { readonly right: string; readonly left?: string };
}

/** One hand: its model, joints, what it plays and its measurements. */
interface Rig {
  readonly hand: Hand;
  readonly root: Group;
  readonly palm: Vector3;
  readonly joints: Readonly<Record<Finger, Joint[]>>;
  notes: readonly FingeredNote[];
  /** Where each fingertip sits sideways from the hand's origin when curled (world metres). */
  readonly tips: Record<number, number>;
  tipLow: number;
  tipZ: number;
  thumbZ: number;
  /** How far forward each fingertip reaches from the hand's origin when curled (world metres along -Z). */
  readonly tipZs: Record<number, number>;
  /** How far the thumb is raised at its base so its tip is level with the fingertips (radians, found on load). */
  thumbLift: number;
  /** How far the hand is moved aside to make room for the other one (metres, smoothed). */
  aside: number;
  /** The finger number over each pressing fingertip (owner 2026-11-29: "show the active finger number in the 3D view"). */
  readonly badges: Map<number, Sprite>;
}

export class PianoHandScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(28, 1, 0.01, 10);
  private readonly keyboard = new Group();
  private readonly keys = new Map<number, Mesh>();
  private rigs: Rig[] = [];
  private notes: readonly FingeredNote[] = [];
  private range = { low: 60, high: 83 };
  private clock = { beat: undefined as number | undefined, at: 0, bpm: 120, playing: false };
  private lastBeat = 0;
  private frame = 0;
  private disposed = false;
  /** The finger badges' looks (white on red), one per finger, shared by both hands. */
  private readonly badgeMaterials = new Map<number, SpriteMaterial>();

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.scene.add(new HemisphereLight(0xffffff, 0x303038, 1.6));
    this.scene.add(new AmbientLight(0xffffff, 0.35));
    const sun = new DirectionalLight(0xffffff, 2.2);
    sun.position.set(-0.4, 1.2, 0.8);
    this.scene.add(sun);
    this.scene.add(this.keyboard);
    for (const f of FINGER_IDS) this.badgeMaterials.set(f, new SpriteMaterial({ map: badgeTexture(f), depthTest: false, transparent: true }));
  }

  /** Loads the hand models. */
  async load(opts: PianoHandOptions): Promise<void> {
    const hands: [Hand, string][] = [['right', opts.handUrls.right]];
    if (opts.handUrls.left !== undefined) hands.push(['left', opts.handUrls.left]);
    const loaded = await Promise.all(hands.map(async ([hand, url]) => [hand, await new GLTFLoader().loadAsync(url)] as const));
    this.rigs = loaded.map(([hand, gltf]) => this.rig(hand, gltf.scene));
  }

  /** Sets one hand up: turned into the world, its joints found, and the curled hand measured. */
  private rig(hand: Hand, model: Object3D): Rig {
    const axes = MODEL_AXES[hand];
    model.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(axes.x, axes.y, axes.z));
    model.traverse((o) => {
      if (o instanceof SkinnedMesh) {
        o.material = new MeshStandardMaterial({ color: 0xe8b496, roughness: 0.55, metalness: 0 });
        o.frustumCulled = false;
      }
    });
    const joints = {} as Record<Finger, Joint[]>;
    for (const f of FINGER_IDS) {
      joints[f] = FINGERS[f].map((name) => {
        const node = model.getObjectByName(name);
        if (!node) throw new Error(`the ${hand} hand model has no joint "${name}"`);
        return { node, restPos: node.position.clone(), restQuat: node.quaternion.clone() };
      });
    }
    const root = new Group();
    root.add(model);
    this.scene.add(root);
    const badges = new Map<number, Sprite>();
    for (const f of FINGER_IDS) {
      const badge = new Sprite(this.badgeMaterials.get(f)!);
      badge.scale.set(0.03, 0.03, 1);
      badge.renderOrder = 10;
      badge.visible = false;
      this.scene.add(badge);
      badges.set(f, badge);
    }
    const r: Rig = { hand, root, palm: axes.palm, joints, notes: [], tips: {}, tipLow: 0, tipZ: 0, thumbZ: 0, tipZs: {}, thumbLift: 0, aside: 0, badges };
    // Measure the curled hand (at the origin): where each fingertip sits sideways and how low and how far forward the
    // tips reach.
    const tip = (f: Finger) => {
      this.poseFingers(r, new Map());
      root.updateMatrixWorld(true);
      return joints[f][joints[f].length - 1]!.node.getWorldPosition(new Vector3());
    };
    r.tipLow = Math.min(...[2, 3, 4, 5].map((f) => tip(f as Finger).y));
    // The thumb's base raised (or lowered) until its tip is level with the fingertips (its tip drops as the angle grows).
    let lo = -1.2;
    let hi = 0.8;
    for (let i = 0; i < 30; i++) {
      r.thumbLift = (lo + hi) / 2;
      if (tip(1).y > r.tipLow + 0.002) lo = r.thumbLift;
      else hi = r.thumbLift;
    }
    for (const f of FINGER_IDS) {
      const t = tip(f);
      r.tips[f] = t.x;
      r.tipZs[f] = t.z;
    }
    r.tipZ = tip(3).z;
    r.thumbZ = tip(1).z;
    return r;
  }

  /** The part to play (fingered, each note with its hand) and the keyboard range it is drawn over. */
  setNotes(notes: readonly FingeredNote[], range: { low: number; high: number }): void {
    if (this.rigs.length === 0) throw new Error('setNotes: the hands are not loaded yet');
    if (notes.some((n) => n.hand === 'left') && !this.rigs.some((r) => r.hand === 'left')) {
      throw new Error('setNotes: the part has left-hand notes but no left hand was loaded');
    }
    this.notes = notes;
    for (const r of this.rigs) r.notes = notesOfHand(notes, r.hand);
    this.range = range;
    this.buildKeyboard();
    this.fitCamera();
  }

  /** The player's position (undefined: stopped); between calls the scene runs on at the tempo while playing. */
  setBeat(beat: number | undefined, bpm: number, playing: boolean): void {
    this.clock = { beat, at: performance.now(), bpm, playing: playing && beat !== undefined };
  }

  resize(width: number, height: number): void {
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(1, height);
    this.fitCamera();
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
    for (const m of this.badgeMaterials.values()) {
      m.map?.dispose();
      m.dispose();
    }
    this.renderer.dispose();
  }

  /** The beat now: the last one given, run on at the tempo while playing. */
  private beatNow(): number | undefined {
    const c = this.clock;
    if (c.beat === undefined) return undefined;
    return c.playing ? c.beat + ((performance.now() - c.at) / 1000) * (c.bpm / 60) : c.beat;
  }

  private update(): void {
    if (this.rigs.length === 0 || this.notes.every((n) => n.finger === undefined)) return;
    const beat = this.beatNow();
    if (beat !== undefined) this.lastBeat = beat;
    const at = beat ?? this.lastBeat;
    const spb = 60 / this.clock.bpm;
    const two = this.rigs.length === 2;
    const lead = two ? leadHandAt(this.notes, at, LEAD_SEC / spb) : 'right';
    // Where each hand goes along the keyboard: over its notes (a hand with none in the part rests with its thumb over
    // middle C).
    const plans = this.rigs.map((r) => ({
      r,
      presses: pressAt(r.notes, beat, 0.08 / spb, 0.04 / spb),
      x: r.notes.some((n) => n.finger !== undefined) ? handXAt(r.notes, at, this.range, r.tips, 0.18 / spb) : keyCenter(MIDDLE_C, this.range).x - r.tips[1]!,
    }));
    for (const plan of plans) {
      const { r, presses } = plan;
      // The hand without the keys makes room: outward until its thumb is clear of the other's, and lifted while idle.
      let aside = 0;
      let lift = 0;
      if (two && r.hand !== lead) {
        const other = plans.find((p) => p !== plan)!;
        const apart = r.hand === 'right' ? plan.x + r.tips[1]! - (other.x + other.r.tips[1]!) : other.x + other.r.tips[1]! - (plan.x + r.tips[1]!);
        const need = Math.max(0, THUMB_GAP - apart);
        aside = r.hand === 'right' ? need : -need;
        if (presses.size === 0) lift = IDLE_LIFT;
      }
      r.aside += (aside - r.aside) * 0.35;
      this.placeHand(r, plan.x + r.aside, presses, lift);
    }
    // The keys: pressed ones down and red.
    const down = new Set(plans.flatMap((p) => [...p.presses.values()].map((q) => q.pitch)));
    for (const [midi, mesh] of this.keys) {
      const isBlack = keyCenter(midi, this.range).black;
      const base = isBlack ? WHITE_H + BLACK_H / 2 : WHITE_H / 2;
      mesh.position.y = down.has(midi) ? base - KEY_DIP : base;
      (mesh.material as MeshStandardMaterial).color.copy(down.has(midi) ? PRESSED : isBlack ? BLACK : WHITE);
    }
  }

  /** One hand at `x` along the keyboard, its pressing fingers reaching their keys, and their badges. */
  private placeHand(r: Rig, x: number, presses: ReadonlyMap<number, { amount: number; pitch: number }>, lift: number): void {
    // Back a little for black keys, just above the keys.
    const black = [...presses.values()].some((p) => keyCenter(p.pitch, this.range).black);
    // Far enough back that every pressing finger reaches its key (the thumb is the shortest: on a black key the hand
    // goes back until the thumb's tip is on it), and the thumb lands on the keys, not in front of them.
    const reach = [...presses].map(([f, p]) => (keyCenter(p.pitch, this.range).black ? BLACK_TOUCH_Z : WHITE_TOUCH_Z) - r.tipZs[f]!);
    const z = Math.min((black ? BLACK_TOUCH_Z : WHITE_TOUCH_Z) - r.tipZ, THUMB_TOUCH_Z - r.thumbZ, ...reach);
    const y = WHITE_H + 0.004 - r.tipLow + (black ? BLACK_H * 0.6 : 0) + lift;
    const hand = r.root.position;
    hand.set(x, hand.y + (y - hand.y) * 0.35, hand.z + (z - hand.z) * 0.35);
    // Each pressing finger reaches sideways to its key: aimed from where its tip rests, then corrected twice from where
    // the tip actually lands (bending a finger, the thumb most, also moves its tip sideways).
    const pose = new Map<Finger, FingerPose>();
    const clamp = (a: number, f: number) => Math.max(-(f === 1 ? THUMB_MAX_SPREAD : MAX_SPREAD), Math.min(f === 1 ? THUMB_MAX_SPREAD : MAX_SPREAD, a));
    for (const [f, p] of presses) {
      const want = keyCenter(p.pitch, this.range).x - (hand.x + r.tips[f]!);
      pose.set(f as Finger, { press: p.amount, spread: clamp(Math.atan2(want, f === 1 ? 0.07 : 0.09), f) });
    }
    for (let pass = 0; pass < 3 && pose.size > 0; pass++) {
      this.poseFingers(r, pose);
      r.root.updateMatrixWorld(true);
      for (const [f, p] of presses) {
        const chain = r.joints[f as Finger];
        const tipX = chain[chain.length - 1]!.node.getWorldPosition(new Vector3()).x;
        const err = keyCenter(p.pitch, this.range).x - tipX;
        const was = pose.get(f as Finger)!;
        pose.set(f as Finger, { ...was, spread: clamp(was.spread + Math.atan2(err, f === 1 ? 0.07 : 0.09), f) });
      }
    }
    this.poseFingers(r, pose);
    // The finger numbers over the pressing fingertips.
    r.root.updateMatrixWorld(true);
    for (const f of FINGER_IDS) {
      const badge = r.badges.get(f)!;
      const p = presses.get(f);
      badge.visible = p !== undefined && p.amount > 0.2;
      if (!badge.visible) continue;
      const chain = r.joints[f];
      chain[chain.length - 1]!.node.getWorldPosition(badge.position);
      badge.position.y += 0.035;
    }
  }

  /** Every finger of one hand curled as on a piano; the ones in `pose` pressing further and turned sideways. */
  private poseFingers(r: Rig, pose: ReadonlyMap<Finger, FingerPose>): void {
    for (const f of FINGER_IDS) {
      const chain = r.joints[f];
      const pos = chain.map((j) => j.restPos.clone());
      const quat = chain.map((j) => j.restQuat.clone());
      const p = pose.get(f);
      // The finger's bending axis: across the finger, in the palm's plane.
      const dir = pos[pos.length - 1]!.clone().sub(pos[1]!).normalize();
      const axis = new Vector3().crossVectors(dir, r.palm).normalize();
      const rotateFrom = (k: number, about: Vector3, angle: number) => {
        if (angle === 0) return;
        const q = new Quaternion().setFromAxisAngle(about, angle);
        const pivot = pos[k]!.clone();
        for (let i = k + 1; i < pos.length; i++) pos[i]!.sub(pivot).applyQuaternion(q).add(pivot);
        for (let i = k; i < quat.length; i++) quat[i]!.premultiply(q);
      };
      // Sideways at the knuckle (the joint after the metacarpal; the thumb swings at its base, where it has the reach),
      // then the bends from the knuckle out.
      const knuckle = 1;
      if (p) {
        rotateFrom(f === 1 ? 0 : knuckle, r.palm, p.spread);
        axis.applyQuaternion(new Quaternion().setFromAxisAngle(r.palm, p.spread));
      }
      // The thumb is first raised at its base to the fingertips' level.
      if (f === 1) rotateFrom(0, axis, r.thumbLift);
      const curl = CURL[f];
      curl.bends.forEach((b, i) => rotateFrom(knuckle + i, axis, b + (i === 0 && p ? curl.press * p.press : 0)));
      chain.forEach((j, i) => {
        j.node.position.copy(pos[i]!);
        j.node.quaternion.copy(quat[i]!);
      });
    }
  }

  private buildKeyboard(): void {
    for (const m of this.keys.values()) {
      this.keyboard.remove(m);
      m.geometry.dispose();
      (m.material as MeshStandardMaterial).dispose();
    }
    this.keys.clear();
    for (let midi = this.range.low; midi <= this.range.high; midi++) {
      const { x, black } = keyCenter(midi, this.range);
      const geo = black ? new BoxGeometry(BLACK_W, BLACK_H, BLACK_L) : new BoxGeometry(WHITE_W * 0.95, WHITE_H, WHITE_L);
      const mesh = new Mesh(geo, new MeshStandardMaterial({ color: black ? BLACK : WHITE, roughness: black ? 0.35 : 0.5 }));
      mesh.position.set(x, black ? WHITE_H + BLACK_H / 2 : WHITE_H / 2, black ? -WHITE_L + BLACK_L / 2 : -WHITE_L / 2);
      this.keyboard.add(mesh);
      this.keys.set(midi, mesh);
    }
  }

  /** The whole keyboard in view, from above and in front. */
  private fitCamera(): void {
    const whites = [...this.keys.keys()].filter((m) => !keyCenter(m, this.range).black).length;
    const width = Math.max(1, whites) * WHITE_W;
    const vfov = (this.camera.fov * Math.PI) / 180;
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    // The keyboard plus room at either end, seen from steeply above (about 75 degrees down; owner 2026-11-29: "make
    // the zoom smaller on the piano hand and adjust the viewport so it's a steeper angle").
    const d = ((width + 0.3) * 0.55) / Math.tan(hfov / 2);
    const cx = width / 2;
    // Owner 2026-11-29: "maybe use an even steeper angle": about 83 degrees down.
    this.camera.position.set(cx, d, d * 0.12);
    this.camera.lookAt(cx, 0, -0.06);
    this.camera.updateProjectionMatrix();
  }
}

/** A finger number as a badge: white on Casperaki red. */
function badgeTexture(finger: number): CanvasTexture {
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
  g.font = 'bold 36px Archivo, system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(finger), 32, 34);
  return new CanvasTexture(c);
}
