import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Song } from '@casperaki/song-schema';

import { playbackApi } from '../../api/playback';
import { livePlayer } from '../../audio/livePlayer';
import { resolveEngineNotes } from '../../audio/resolveNotes';
import { fnv1a } from '../../audio/useLiveTransport';
import { RAP_TRACK } from '@casperaki/song-schema/ace-layer';
import { LEAD_VOCAL_NAME } from '../../types/song';
import { chordStepInBar } from '../sequencer/ChordLane';
import { Score } from '../sequencer/Score';
import { DrumKit3D } from '../sequencer/DrumKit3D';
import { isKitDrum, stickDrums, type DrumHit } from '../sequencer/drumNotation';
import { fingerRightHand } from '../sequencer/fingering';
import { BASS_TUNING, fretNotes, GUITAR_TUNING, learnKind } from '../sequencer/fretboard';
import { Fretboard3D } from '../sequencer/FretboardLearnView';
import { PianoHand } from '../sequencer/PianoHand';
import { trackSong } from '../sequencer/preview';
import type { FrettedNote } from '../sequencer/TabStrip';
import type { SequencerModel } from '../sequencerModel';

/** A fretted part's notes over the whole song (the engine's, for that track alone), or why there are none. */
function useFretted(song: Song, kind: 'guitar' | 'bass'): { notes: FrettedNote[]; track: string } | { missing: string } | undefined {
  const track = song.instrumentDefinitions.find((d) => learnKind(d.lowLevelType) === kind)?.name;
  const [out, setOut] = useState<{ notes: FrettedNote[]; track: string } | { missing: string } | undefined>(undefined);
  useEffect(() => {
    if (!track) {
      setOut({ missing: `No ${kind} in this song.` });
      return;
    }
    let cancelled = false;
    setOut(undefined);
    const alone = trackSong(song, track);
    livePlayer
      .payloadOf(`band:${fnv1a(JSON.stringify(alone))}`, (signal) => playbackApi.forSong(alone, signal))
      .then(resolveEngineNotes)
      .then(
        (notes) => {
          if (cancelled) return;
          const pos = fretNotes(notes, kind === 'bass' ? BASS_TUNING : GUITAR_TUNING);
          setOut({ track, notes: notes.map((n, i) => ({ start: n.start, length: n.length, pos: pos[i] })) });
        },
        (err: unknown) => !cancelled && setOut({ missing: `The ${kind} could not be read: ${err instanceof Error ? err.message : String(err)}` }),
      );
    return () => {
      cancelled = true;
    };
  }, [song, track, kind]);
  return out;
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex min-h-0 flex-col overflow-hidden rounded-[10px] border border-line/60 bg-[#1a1b1e]">
      <h2 className="shrink-0 px-3 pt-2 text-[12px] font-semibold uppercase tracking-wide text-white/55">{title}</h2>
      <div className="min-h-0 flex-1">{children}</div>
    </section>
  );
}

const Note = ({ text }: { text: string }) => <p className="flex h-full items-center justify-center px-4 text-center text-[13px] text-white/45">{text}</p>;

/**
 * The band view (owner 2026-11-29: "a button for a band view, which shows the lead vocals played by piano hand, the
 * drums, the guitar and the bass in full-screen view... just the visualizations and perhaps the lead vocals with lyrics
 * scrolling"): the whole song, following the song's player; the lead's melody on the piano with one hand under its
 * words, the drum kit, the guitar's neck and the bass's.
 */
export function BandView({
  song,
  model,
  title,
  bpm,
  beat,
  playing,
  onPlayPause,
  onClose,
}: {
  song: Song;
  model: SequencerModel;
  title: string;
  bpm: number;
  /** The song's position in beats (undefined while stopped). */
  beat: number | undefined;
  playing: boolean;
  onPlayPause(): void;
  onClose(): void;
}) {
  const totalBeats = model.totalBars * model.beatsPerBar;
  // Esc closes; Space plays and pauses (the timeline's own Space is held off while the band view is open).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        e.stopImmediatePropagation();
        onPlayPause();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, onPlayPause]);

  // The rapped sections (owner 2026-11-29: no keyboard hand while the melody is blocked by a rap; the words are the
  // rap's then): where the Rap track has a take that plays, with its lines (one a bar).
  const raps = useMemo(() => {
    const t = model.tracks.find((x) => x.name === RAP_TRACK);
    return (t?.clips ?? [])
      .filter((c) => !c.wordsOnly && !c.muted)
      .map((c) => ({ start: c.startBar * model.beatsPerBar, end: (c.startBar + c.bars) * model.beatsPerBar, lines: c.text ?? [] }));
  }, [model]);
  const rapAt = (b: number) => raps.find((r) => b >= r.start && b < r.end);

  // The lead: its melody (the song's own notes, with the words) outside the rapped sections, fingered for the right
  // hand.
  const vocal = useMemo(() => {
    const t = model.tracks.find((x) => x.name === LEAD_VOCAL_NAME);
    const notes = (t?.clips ?? [])
      .flatMap((c) => c.notes)
      .flatMap((n) => (n.pitch === null || raps.some((r) => n.start >= r.start && n.start < r.end) ? [] : [{ pitch: n.pitch, start: n.start, length: n.length, ...(n.label ? { label: n.label } : {}) }]));
    const f = fingerRightHand(notes);
    return { notes: notes.map((n, i) => ({ ...n, finger: f[i] })) };
  }, [model, raps]);

  // The melody's notation along the top (owner 2026-11-29: "the vocal melody shown in ABC notation at the top
  // scrolling through ... and the chords as well"): its words under it, the song's chords over it.
  const scoreNotes = useMemo(() => vocal.notes.map((n) => ({ pitch: n.pitch, start: n.start, length: n.length, ...(n.label ? { lyric: n.label } : {}) })), [vocal]);
  const chords = useMemo(() => {
    const out = new Map<number, string>();
    let last: string | undefined;
    for (const sec of model.sections) {
      sec.chordsByBar.forEach((bar, b) => {
        bar.forEach((symbol, j) => {
          if (symbol === last) return;
          out.set((sec.startBar + b) * model.beatsPerBar * 4 + chordStepInBar(model.timeSignature, j, bar.length), symbol);
          last = symbol;
        });
      });
    }
    return out;
  }, [model]);

  // The drums: every hit of the song's drum track that has a place on the kit.
  const drums = useMemo(() => {
    const t = model.tracks.find((x) => x.isDrums);
    if (!t) return undefined;
    const hits: DrumHit[] = [];
    for (const c of t.clips) for (const n of c.notes) if (n.pitch !== null && isKitDrum(n.pitch)) hits.push({ pitch: n.pitch, start: n.start });
    const ordered = hits.sort((a, b) => a.start - b.start || b.pitch - a.pitch);
    return { hits: ordered, sticking: stickDrums(ordered) };
  }, [model]);

  const guitar = useFretted(song, 'guitar');
  const bass = useFretted(song, 'bass');

  // The sung words are under the score; in a rapped section the rap's lines scroll up in place of the hand, the
  // bar's line red in the middle (owner 2026-11-29: "for the rap we replace the piano hand with the rap lines scrolling
  // up").
  const at = beat ?? 0;
  const rap = rapAt(at);
  const rapIdx = rap && rap.lines.length ? Math.min(rap.lines.length - 1, Math.floor(((at - rap.start) / (rap.end - rap.start)) * rap.lines.length)) : 0;
  // The rap's lines wrap (owner 2026-11-29: no ellipsis), so the current one is centred by its measured place.
  const rapScroll = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = rapScroll.current;
    if (!box) return;
    const line = box.querySelector<HTMLElement>(`[data-rap-line="${rapIdx}"]`);
    if (!line) throw new Error(`Band view: rap line ${rapIdx} is not drawn`);
    box.style.transform = `translateY(${-(line.offsetTop + line.offsetHeight / 2)}px)`;
  }, [rap, rapIdx]);

  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-[#111214] text-white" role="dialog" aria-label="Band view">
      <header className="flex shrink-0 items-center gap-3 px-5 py-3">
        <button type="button" onClick={onPlayPause} className="h-9 rounded-full bg-accent px-5 text-[14px] font-semibold text-white hover:bg-[#e00000]">
          {playing ? '❚❚ Pause' : '▶ Play'}
        </button>
        <h1 className="app-heading truncate text-[20px]">{title}</h1>
        <span className="ml-auto text-[12px] text-white/45">Space plays and pauses · Esc closes</span>
        <button type="button" onClick={onClose} className="h-9 rounded-full border border-line px-4 text-[13px] text-white/80 hover:border-white/50" aria-label="Close the band view">
          ✕ Close
        </button>
      </header>
      {scoreNotes.length ? (
        <div className="shrink-0">
          <Score notes={scoreNotes} beats={Math.max(model.beatsPerBar, totalBeats)} songKey={song.key} bpm={bpm} timeSignature={model.timeSignature} beat={beat} chords={chords} voice oneLine caption="" />
        </div>
      ) : null}
      <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-2 gap-3 px-5 pb-5">
        <Panel title={rap ? 'Lead vocal (rap)' : 'Lead vocal (piano)'}>
          <div className="relative h-full">
            {/* The hand stays loaded (no new 3D scene each rap) but is hidden while the melody is rapped over. */}
            <div className="h-full" style={{ visibility: rap ? 'hidden' : 'visible' }}>
              {vocal.notes.length ? <PianoHand notes={vocal.notes} beat={beat} bpm={bpm} /> : <Note text="The lead vocal has no melody yet." />}
            </div>
            {rap ? (
              <div className="absolute inset-0 overflow-hidden">
                <div ref={rapScroll} className="absolute inset-x-0 top-1/2 px-6 text-center transition-transform duration-500 ease-out">
                  {rap.lines.map((l, k) => (
                    <p key={k} data-rap-line={k} className={`py-1.5 text-[24px] font-semibold leading-tight ${k === rapIdx ? 'text-[#ff2a2a]' : k < rapIdx ? 'text-white/25' : 'text-white/60'}`}>
                      {l}
                    </p>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </Panel>
        <Panel title="Drums">{drums && drums.hits.length ? <DrumKit3D hits={drums.hits} sticking={drums.sticking} beat={beat} bpm={bpm} loopBeats={Math.max(4, totalBeats)} /> : <Note text="No drums in this song." />}</Panel>
        <Panel title={guitar && 'track' in guitar ? `Guitar · ${guitar.track}` : 'Guitar'}>
          {guitar === undefined ? <Note text="Reading the guitar…" /> : 'missing' in guitar ? <Note text={guitar.missing} /> : <Fretboard3D notes={guitar.notes} kind="guitar" beat={beat} bpm={bpm} />}
        </Panel>
        <Panel title={bass && 'track' in bass ? `Bass · ${bass.track}` : 'Bass'}>
          {bass === undefined ? <Note text="Reading the bass…" /> : 'missing' in bass ? <Note text={bass.missing} /> : <Fretboard3D notes={bass.notes} kind="bass" beat={beat} bpm={bpm} />}
        </Panel>
      </div>
    </div>
  );
}
