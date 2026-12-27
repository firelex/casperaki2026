// The music library's host part in Casperaki (docs/music-code-studio.md): the studio as a sound source for a
// program that makes a song. The games console's host (casperaki64 apps/code/src/music/host.ts) plays notes on the
// chip as they are made; this one plays nothing. The program runs once, as fast as it can, to the end of its
// arrangement (or a chosen number of bars), and every note is collected into a MusicPiece.
//
// music.lua calls these functions by the names it registers under (__music_*); the contract is the console's, with
// the studio's settings (pan, cutoff, echo, chorus, echo time, drum kit) after the chip's.
import { createRng, type Rng } from '@casperaki/music-theory';

import { ScriptError } from '../errors.js';
import type { HostFn, LuaValue } from '../lua.js';
import type { MusicPiece, PieceNote, PieceSection, PieceSettings, StudioSounds } from './piece.js';

/** The drum names of the music library (music.lua DRUM_LIST). */
export const MUSIC_DRUMS = ['kick', 'kick2', 'snare', 'snare2', 'clap', 'snap', 'hat', 'hat2', 'openhat', 'ride', 'crash', 'crash2', 'shaker', 'tom1', 'tom2', 'tom3'] as const;

/** The common sound names every source has its own version of (the chip's recipes, the studio's library sounds). */
export const COMMON_SOUNDS = ['bass', 'lead', 'pad', 'keys', 'pluck', 'strings', 'brass', 'organ'] as const;

/** The music library's tempo when a program sets none (the console's host starts at 120 too). */
export const LIBRARY_TEMPO = 120;

/** The most lines and characters one run may print (as for song scripts). */
const MAX_LINES = 1_000;
const MAX_CHARS = 100_000;
/** The loudest a note can be: full volume (1) with an accent (1.4 times). */
export const MAX_VOLUME = 1.4;
/** The most notes one program may make for a song. */
export const MAX_PIECE_NOTES = 50_000;

const CHIP_HERE =
  'the chip is the games console\'s own sound chip: music.use("chip") programs play in casperaki code (Casperaki 64). ' +
  'Here in Casperaki the music plays on the studio\'s instruments: write music.use("studio")';

/** What the studio does with the settings: everything but the chip's own (music.lua turns those into errors). */
const HONOURED = 'volume,length,attack,release,pan,cutoff,reverb,echo,chorus,echo_time';
const IMPOSSIBLE = 'wave_fx,detune,buzz,noiz,channel';

function num(v: LuaValue | undefined, what: string): number {
  if (typeof v !== 'number') throw new Error(`music host: ${what} must be a number, got ${JSON.stringify(v)}`);
  return v;
}

function optNum(v: LuaValue | undefined, what: string): number | null {
  if (v === null || v === undefined) return null;
  return num(v, what);
}

interface SoundEntry {
  /** The name music.lua knows the sound by. */
  readonly name: string;
  readonly kind: 'common' | 'library' | 'kit' | 'drum';
  /** The library sound or kit name (common names: the library sound that stands for them). */
  readonly target: string;
}

export class StudioHost {
  private readonly sounds: SoundEntry[];
  private bpm = LIBRARY_TEMPO;
  private tempoSet = false;
  private bpb = 4;
  private started = false;
  private horizonBar = 0;
  private readonly loopNames = new Map<number, string>();
  private readonly loopOrder: string[] = [];
  private readonly settingsById = new Map<number, PieceSettings & { readonly kit: string | null }>();
  private readonly notes: PieceNote[] = [];
  private arrangement: MusicPiece['arrangement'] = null;
  private reports: string[] = [];
  private drawsPictures = false;
  private seedPicked = false;
  private printedChars = 0;
  private rng: Rng;
  /** An error music.lua reported while it made notes (a loop that failed in its first cycle). */
  private failure: ScriptError | null = null;
  readonly output: string[] = [];

  private readonly lines: string[];

  constructor(
    studio: StudioSounds,
    private readonly seed: number,
    /** The program's text: music.lua reads a function loop's lines from it (__music_source). */
    code: string,
  ) {
    this.lines = code.split('\n');
    if (!Number.isInteger(seed) || seed < 1 || seed > 32767) throw new Error(`the run's seed must be a whole number from 1 to 32767, not ${seed}`);
    this.rng = createRng(seed);
    const entries: SoundEntry[] = [];
    for (const c of COMMON_SOUNDS) {
      const target = studio.common[c];
      // A common name the studio has no sound for is not offered (music.lua then lists what there is).
      if (target !== undefined) entries.push({ name: c, kind: 'common', target });
    }
    for (const n of studio.instruments) entries.push({ name: `studio.${n}`, kind: 'library', target: n });
    for (const k of studio.kits) entries.push({ name: `studio.kit.${k}`, kind: 'kit', target: k });
    for (const d of MUSIC_DRUMS) entries.push({ name: d, kind: 'drum', target: d });
    const seen = new Set<string>();
    for (const e of entries) {
      // music.lua reads the names as one comma-separated list.
      if (e.name.includes(',')) throw new Error(`studio sound name ${JSON.stringify(e.name)} has a comma, which the music library cannot read`);
      if (seen.has(e.name)) throw new Error(`studio sound name ${JSON.stringify(e.name)} is listed twice`);
      seen.add(e.name);
    }
    for (const [c, target] of Object.entries(studio.common)) {
      if (!(COMMON_SOUNDS as readonly string[]).includes(c)) throw new Error(`"${c}" is not one of the common sound names (${COMMON_SOUNDS.join(', ')})`);
      if (!studio.instruments.includes(target)) throw new Error(`the studio's ${c} is "${target}", which is not one of its library sounds`);
    }
    this.sounds = entries;
  }

  /** The functions to register in the Lua state, by their global names. */
  functions(): Record<string, HostFn> {
    return {
      __host_print: ([s]) => this.print(typeof s === 'string' ? s : String(s)),
      __host_rnd: ([x]) => this.rnd(x ?? null),
      __host_seed: ([n]) => this.srand(n ?? null),
      __music_use: ([name]) => this.use(name ?? null),
      __music_active: () => undefined,
      __music_bpb: ([n]) => {
        this.bpb = num(n, 'beats per bar');
      },
      __music_tempo: (a) => this.tempo(num(a[0], 'tempo'), num(a[1], 'bars')),
      __music_get_tempo: () => this.bpm,
      __music_settings: (a) => this.settings(a),
      __music_loop: ([id, name]) => {
        if (typeof name !== 'string') throw new Error('music host: a loop needs a name');
        this.loopNames.set(num(id, 'loop id'), name);
        this.loopOrder.push(name);
      },
      __music_note: (a) =>
        this.note(num(a[0], 'loop'), num(a[1], 'bar'), num(a[2], 'tick'), num(a[3], 'sound'), optNum(a[4], 'pitch'), num(a[5], 'volume'), num(a[6], 'length'), num(a[7], 'settings')),
      __music_horizon: () => {
        if (this.horizonBar < 1) throw new Error('music host: the music was asked for notes before its length was known');
        return [this.horizonBar, 0];
      },
      __music_start: () => {
        if (this.started) throw new Error('music host: started twice');
        this.started = true;
      },
      __music_heard: () => {
        throw new Error('bar(), beat() and section() tell where the music is while it plays; a program that makes a song plays nothing while it runs, so use cycle(), first_of() or last_of() inside a loop instead');
      },
      __music_since: () => {
        throw new Error('music.since tells how long ago a loop was heard while the music plays; a program that makes a song plays nothing while it runs');
      },
      __music_fail: ([line, msg]) => {
        this.failure = new ScriptError('runtime', line === null || line === undefined ? null : num(line, 'line'), String(msg));
      },
      __music_finish: () => undefined,
      __music_channels: () => {
        throw new Error('internal: music.channels reached the studio');
      },
      __music_pattern_playing: () => false,
      __music_counts: () => '',
      __music_status: () => {
        throw new Error('internal: the music screen was drawn while a song was being made');
      },
      // A function loop's text, lines from-to: part of the loop's signature, which live changes compare.
      __music_source: (a) => {
        const from = num(a[0], 'first line'), to = num(a[1], 'last line');
        if (!(from >= 1 && to >= from && to <= this.lines.length)) throw new Error(`music host: lines ${from}-${to} are not in the program (${this.lines.length} lines)`);
        return this.lines.slice(from - 1, to).join('\n');
      },
      // A loop that failed after its first cycle: music.lua reports it too (the piece's reports), so nothing more here.
      __music_notice: () => undefined,
      // Live changes (Ctrl+Enter while the music plays) are the console's: a song is made in one run.
      __music_now: () => {
        throw new Error('internal: a live change reached a program that makes a song');
      },
      __music_drop: () => {
        throw new Error('internal: a live change reached a program that makes a song');
      },
      __music_live: () => {
        throw new Error('internal: a live change reached a program that makes a song');
      },
      __music_pick_seed: () => {
        this.seedPicked = true;
        return this.seed;
      },
      __song_arrangement: (a) => this.takeArrangement(a),
      __song_reports: ([r]) => {
        this.reports = typeof r === 'string' && r !== '' ? r.split('\n') : [];
      },
      __song_draws: ([d]) => {
        this.drawsPictures = d === true;
      },
    };
  }

  /** The arrangement's length in bars (null without one), read once the program's top level has run. */
  arrangementBars(): number | null {
    return this.arrangement === null ? null : this.arrangement.sections.reduce((n, s) => n + s.bars, 0);
  }

  /** Whether the program made any loop (else there is no music to make a song of). */
  get hasMusic(): boolean {
    return this.started;
  }

  /** Make notes up to the end of bar `bars`. */
  setLength(bars: number): void {
    if (!Number.isInteger(bars) || bars < 1) throw new Error(`a song's length must be a whole number of bars, not ${bars}`);
    this.horizonBar = bars + 1;
  }

  /** The error music.lua reported while it made notes, if any. */
  takeFailure(): ScriptError | null {
    return this.failure;
  }

  /** The line to add to the output when the program did not choose its seed. */
  seedNote(): string | undefined {
    if (!this.seedPicked) return undefined;
    return `The random choices came from seed ${this.seed}. Put seed(${this.seed}) at the top of the program to get the same song again.`;
  }

  piece(): MusicPiece {
    const settings: PieceSettings[] = [];
    const index = new Map<number, number>();
    for (const [id, s] of this.settingsById) {
      index.set(id, settings.length);
      const { kit: _kit, ...rest } = s;
      settings.push(rest);
    }
    const notes = this.notes.map((n) => {
      const i = index.get(n.settings);
      if (i === undefined) throw new Error(`music host: settings ${n.settings} were never sent`);
      return { ...n, settings: i };
    });
    return {
      bpm: this.bpm,
      tempoUnset: !this.tempoSet,
      beatsPerBar: this.bpb,
      bars: this.horizonBar - 1,
      arrangement: this.arrangement,
      loops: [...this.loopOrder],
      notes,
      settings,
      reports: [...this.reports],
      seed: this.seed,
      drawsPictures: this.drawsPictures,
    };
  }

  private print(s: string): void {
    if (this.output.length >= MAX_LINES) throw new Error(`the program printed more than ${MAX_LINES} lines and was stopped`);
    this.printedChars += s.length;
    if (this.printedChars > MAX_CHARS) throw new Error(`the program printed more than ${MAX_CHARS} characters and was stopped`);
    this.output.push(s);
  }

  private rnd(x: LuaValue): number {
    if (typeof x !== 'number' || x <= 0) throw new Error(`rnd(x): x must be a number above 0, not ${JSON.stringify(x)}`);
    return Math.floor(this.rng.next() * x * 65536) / 65536;
  }

  private srand(n: LuaValue): void {
    if (typeof n !== 'number' || !Number.isInteger(n)) throw new Error(`srand(n): n must be a whole number, not ${JSON.stringify(n)}`);
    this.rng = createRng(n);
  }

  private use(name: LuaValue): LuaValue[] {
    if (name === 'chip') return [null, CHIP_HERE];
    if (name !== null && name !== 'studio') throw new Error(`music host: unknown sound source ${JSON.stringify(name)}`);
    // The last value is the sounds made with the noise wave (the only ones the chip's noiz changes): the studio has none.
    return ['studio', this.sounds.map((s) => s.name).join(','), MUSIC_DRUMS.join(','), HONOURED, '', IMPOSSIBLE, 0, 127, 0, ''];
  }

  private tempo(bpm: number, glideBars: number): void {
    if (glideBars > 0) {
      throw new Error(`tempo(${bpm}, ${glideBars}) glides the tempo over ${glideBars} bars, but a Casperaki song has one tempo; write tempo(${bpm}) for the song's tempo`);
    }
    if (this.started) {
      // Inside a loop that has played a cycle, music.lua would only silence the loop for a cycle (D12); a song cannot
      // hold a second tempo at all, so the whole run stops. (Lua's line is not known here, nor the bar: when a song is
      // made, every bar is made at once, so music.lua's "next bar" is the end of the song.)
      const message = `a Casperaki song has one tempo, so the tempo cannot change while the music plays (tempo(${bpm}) in a loop); set the tempo once, at the top of the program`;
      this.failure ??= new ScriptError('runtime', null, message);
      throw new Error(message);
    }
    this.bpm = bpm;
    this.tempoSet = true;
  }

  private settings(a: readonly LuaValue[]): void {
    const id = num(a[0], 'settings id');
    // a[1..8] are the chip's (wave effect, detune, buzz, noiz, reverb, attack, release, channel); the studio's follow.
    const kitId = optNum(a[14], 'kit');
    let kit: string | null = null;
    if (kitId !== null) {
      const e = this.sounds[kitId];
      if (!e || e.kind !== 'kit') throw new Error(`music host: sound ${kitId} is not a drum kit`);
      kit = e.target;
    }
    this.settingsById.set(id, {
      reverb: optNum(a[5], 'reverb'),
      attack: optNum(a[6], 'attack'),
      release: optNum(a[7], 'release'),
      pan: optNum(a[9], 'pan'),
      cutoff: optNum(a[10], 'cutoff'),
      echo: optNum(a[11], 'echo'),
      chorus: optNum(a[12], 'chorus'),
      echoTime: optNum(a[13], 'echo_time'),
      kit,
    });
  }

  private note(loop: number, bar: number, tick: number, sound: number, pitch: number | null, volume: number, length: number, sid: number): void {
    const name = this.loopNames.get(loop);
    if (name === undefined) throw new Error(`music host: loop ${loop} was never named`);
    const s = this.settingsById.get(sid);
    if (!s) throw new Error(`music host: settings ${sid} were never sent`);
    const e = this.sounds[sound];
    if (!e) throw new Error(`music host: sound ${sound} is not a studio sound`);
    // The library makes volumes up to 1.4 (full volume with an accent), as the console's host expects.
    if (!(volume >= 0 && volume <= MAX_VOLUME)) throw new Error(`music host: volume ${volume} is outside 0 to ${MAX_VOLUME}`);
    if (this.notes.length >= MAX_PIECE_NOTES) throw new Error(`the program made more than ${MAX_PIECE_NOTES} notes, more than a song can hold; make it shorter or with fewer notes`);
    if (e.kind === 'drum') {
      this.notes.push({ loop: name, bar, tick, length, kind: 'drum', asked: e.name, sound: e.target, pitch: null, kit: s.kit, volume, settings: sid });
      return;
    }
    if (e.kind === 'kit') throw new Error(`music host: the kit ${e.name} was played as a note`);
    if (pitch === null) throw new Error(`music host: the sound ${e.name} needs a pitch`);
    this.notes.push({ loop: name, bar, tick, length, kind: 'note', asked: e.name, sound: e.target, pitch, kit: null, volume, settings: sid });
  }

  private takeArrangement(a: readonly LuaValue[]): void {
    if (a.length === 0) {
      this.arrangement = null;
      return;
    }
    const repeat = a[0];
    if (typeof repeat !== 'boolean') throw new Error('music host: the arrangement starts with whether it repeats');
    const sections: PieceSection[] = [];
    for (let i = 1; i < a.length; i += 2) {
      const name = a[i];
      if (typeof name !== 'string') throw new Error('music host: a section needs a name');
      sections.push({ name, bars: num(a[i + 1], 'section bars') });
    }
    this.arrangement = { repeat, sections };
  }
}
