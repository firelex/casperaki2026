// Solo in the detail view (MIDI keyboard note entry, Task 9): on, Play plays the open track alone (its pattern song on
// the detail player), as before; off, the whole song plays on the song's player, looping the section from the cursor,
// so the lead can be played in over the backing (a take too, ruling R23). The choice is remembered in this browser.
// The web tests run in node without a DOM: the decision and the players' calls are tested with fake players and a fake
// store, the button through its markup.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { playRange, SoloButton } from '../src/editor/sequencer/ClipDetail';
import {
  detailPlan,
  endDetailView,
  heldRecorder,
  isDetailDialog,
  playsAlone,
  readSolo,
  SongLoan,
  SOLO_STORAGE,
  songBeatInSection,
  startDetailPlay,
  writeSolo,
  type DetailPlayer,
  type LeadMuteMemo,
  type TakePlayer,
} from '../src/editor/sequencer/soloPlay';

/** A player that writes down what it is asked to do; `loop`: the timeline's loop it starts with; `at`: its playhead
 *  (with a song loaded). */
function fakePlayer(
  loaded = true,
  loop: { loopRange: { start: number; end: number } | undefined; looping: boolean } = { loopRange: undefined, looping: false },
  at = 42,
) {
  const log: string[] = [];
  const state = { ...loop, key: 'song:0' as string | undefined };
  const player = {
    getState: () => state,
    position: () => at,
    stop: () => void log.push('stop'),
    pause: () => {
      log.push('pause');
      return Promise.resolve();
    },
    setLoopRange: (r: { start: number; end: number } | undefined) => {
      log.push(r ? `loop ${r.start}-${r.end}` : 'loop none');
      state.loopRange = r;
      if (!r) state.looping = false;
    },
    setLooping: (on: boolean) => {
      log.push(`looping ${on}`);
      state.looping = on;
    },
    isLoaded: () => loaded,
    startsIn: () => 0,
    seek: (s: number) => void log.push(`seek ${s}`),
    play: (key: string) => {
      log.push(`play ${key}`);
      return Promise.resolve();
    },
  } as unknown as DetailPlayer;
  return { player, log, state };
}

const fetch = () => Promise.reject(new Error('not fetched in this test'));

/** 120 BPM: 2 s a bar, 0.5 s a beat. The section starts at bar 8 (16 s) and is 4 bars long. */
const SONG_SPB = 2;
const SECTION_START = 8;

describe('Play in the detail view, Solo on and off', () => {
  // The cursor at beat 6 of a 16-beat section: Play plays from the cursor to the section's end (playRange).
  const [fromBeat, toBeat] = playRange(undefined, 6, 16);

  it('Solo on: the pattern song loops from the cursor on the detail player; the song pauses', () => {
    const pattern = fakePlayer();
    const song = fakePlayer();
    const plan = detailPlan({ alone: true, fromBeat, toBeat, sectionStartBar: SECTION_START, patternSecondsPerBar: SONG_SPB, songSecondsPerBar: SONG_SPB, beatsPerBar: 4 });
    expect(plan).toEqual({ player: 'pattern', from: 3, to: 8 });
    startDetailPlay(plan, false, { pattern: { player: pattern.player, key: 'preview:1', fetch }, song: { player: song.player, key: 'song:1', fetch, loan: new SongLoan() } });
    expect(pattern.log).toEqual(['loop 3-8', 'looping true', 'seek 3', 'play preview:1']);
    expect(song.log).toEqual(['pause']);
  });

  it('Solo off: the whole song loops the section from the cursor (song seconds) on the song player; the pattern pauses', () => {
    const pattern = fakePlayer();
    const song = fakePlayer(false);
    const plan = detailPlan({ alone: false, fromBeat, toBeat, sectionStartBar: SECTION_START, patternSecondsPerBar: SONG_SPB, songSecondsPerBar: SONG_SPB, beatsPerBar: 4 });
    // Bar 8 is 16 s in; beat 6 of the section is 3 s later; the section ends 8 s after its start.
    expect(plan).toEqual({ player: 'song', from: 19, to: 24 });
    startDetailPlay(plan, false, { pattern: { player: pattern.player, key: 'preview:1', fetch }, song: { player: song.player, key: 'song:1', fetch, loan: new SongLoan() } });
    // Not loaded yet: play() starts at the loop's start by itself.
    expect(song.log).toEqual(['loop 19-24', 'looping true', 'play song:1']);
    expect(pattern.log).toEqual(['pause']);
  });

  it('Solo off: the whole song at its own tempo, whatever the practice tempo of the pattern', () => {
    expect(detailPlan({ alone: false, fromBeat: 0, toBeat: 16, sectionStartBar: 1, patternSecondsPerBar: 4, songSecondsPerBar: SONG_SPB, beatsPerBar: 4 })).toEqual({ player: 'song', from: 2, to: 10 });
  });

  it('a song not ready to play is said, not skipped', () => {
    const plan = detailPlan({ alone: false, fromBeat: 0, toBeat: 4, sectionStartBar: 0, patternSecondsPerBar: 2, songSecondsPerBar: 2, beatsPerBar: 4 });
    expect(() =>
      startDetailPlay(plan, false, { pattern: { player: fakePlayer().player, key: 'p', fetch }, song: { player: fakePlayer().player, key: undefined, fetch, loan: new SongLoan() } }),
    ).toThrow('The song is not ready to play.');
  });

  it('Learn and drums play the track alone whatever Solo says', () => {
    expect(playsAlone({ solo: false, learn: false, drums: false })).toBe(false);
    expect(playsAlone({ solo: true, learn: false, drums: false })).toBe(true);
    expect(playsAlone({ solo: false, learn: true, drums: false })).toBe(true);
    expect(playsAlone({ solo: false, learn: false, drums: true })).toBe(true);
  });

  it("the song's playhead as a beat of the section, none outside it", () => {
    expect(songBeatInSection(19, SECTION_START, 4, SONG_SPB, 4)).toBe(6);
    expect(songBeatInSection(15.9, SECTION_START, 4, SONG_SPB, 4)).toBeUndefined();
    expect(songBeatInSection(24, SECTION_START, 4, SONG_SPB, 4)).toBeUndefined();
  });
});

describe('Solo is remembered in this browser', () => {
  function store() {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
  }

  it('on by default (the view played the track alone before Solo existed)', () => {
    expect(readSolo(store())).toBe(true);
  });

  it('a choice survives a remount (read again from the store)', () => {
    const s = store();
    writeSolo(s, false);
    expect(s.m.get(SOLO_STORAGE)).toBe('off');
    expect(SOLO_STORAGE).toBe('casperaki.clipDetail.solo');
    expect(readSolo(s)).toBe(false);
    writeSolo(s, true);
    expect(readSolo(s)).toBe(true);
  });

  it('a stored value that is not on or off is an error', () => {
    const s = store();
    s.m.set(SOLO_STORAGE, 'maybe');
    expect(() => readSolo(s)).toThrow('"maybe"');
  });
});

describe('a take with Solo off records over the whole song (R23)', () => {
  function fakeTakePlayer(laneNames: string[], mutedAtStart: string[] = []) {
    const log: string[] = [];
    let muted = [...mutedAtStart];
    const ctx = { currentTime: 5, resume: () => Promise.resolve() };
    const player = {
      audioContext: () => ctx as unknown as AudioContext,
      pause: () => {
        log.push('pause');
        return Promise.resolve();
      },
      stop: () => void log.push('stop'),
      prepareAndWait: (key: string) => {
        log.push(`prepare ${key}`);
        return Promise.resolve();
      },
      setLoopRange: (r: { start: number; end: number } | undefined) => void log.push(r ? `loop ${r.start}-${r.end}` : 'loop none'),
      setLooping: (on: boolean) => void log.push(`looping ${on}`),
      play: (key: string, _f: unknown, opts?: { hold?: boolean }) => {
        log.push(`play ${key}${opts?.hold ? ' held' : ''}`);
        return Promise.resolve();
      },
      getState: () => ({ status: 'playing', laneNames, muted, error: undefined }),
      startHeld: (at: number) => {
        log.push(`start at ${at}`);
        return at;
      },
      startsIn: () => 0,
      setMuted: (lane: string, on: boolean) => {
        log.push(`${on ? 'mute' : 'unmute'} ${lane}`);
        muted = on ? [...muted, lane] : muted.filter((l) => l !== lane);
      },
    } as unknown as TakePlayer;
    return { player, log };
  }

  const memo = (): LeadMuteMemo => ({ before: undefined });
  const secOf = (beat: number) => SECTION_START * SONG_SPB + (beat / 4) * SONG_SPB;

  it('the song player is armed held over the section from the cursor, started at a set time; the pattern pauses', async () => {
    const song = fakeTakePlayer(['Drums', 'Vocal', 'Vocal wet']);
    const other = fakePlayer();
    const rec = heldRecorder({ player: song.player, other: other.player, key: 'song:1', fetch, secOf, lead: { track: 'Vocal' }, muteMemo: memo() });
    await rec.ready();
    await rec.arm(6, 16);
    expect(rec.startAt(7)).toBe(7);
    expect(other.log).toEqual(['pause']);
    expect(song.log).toEqual(['stop', 'prepare song:1', 'loop 19-24', 'looping true', 'play song:1 held', 'start at 7']);
  });

  it("without Overdub the lead vocal track (its own and sung-take lanes follow it) is muted, then unmuted", () => {
    const song = fakeTakePlayer(['Drums', 'Vocal', 'Vocal wet']);
    const rec = heldRecorder({ player: song.player, other: fakePlayer().player, key: 'song:1', fetch, secOf, lead: { track: 'Vocal' }, muteMemo: memo() });
    rec.muteLead(true);
    rec.muteLead(false);
    expect(song.log).toEqual(['mute Vocal', 'unmute Vocal']);
  });

  it('a lead the mixer had muted already stays muted after the take', () => {
    const song = fakeTakePlayer(['Vocal'], ['Vocal']);
    const rec = heldRecorder({ player: song.player, other: fakePlayer().player, key: 'song:1', fetch, secOf, lead: { track: 'Vocal' }, muteMemo: memo() });
    rec.muteLead(true);
    rec.muteLead(false);
    expect(song.log).toEqual(['mute Vocal']);
  });

  it('a song with nothing sung (no lead lane) records: the lead is silent there anyway', async () => {
    const song = fakeTakePlayer(['Drums']);
    const rec = heldRecorder({ player: song.player, other: fakePlayer().player, key: 'song:1', fetch, secOf, lead: { track: 'Vocal' }, muteMemo: memo() });
    rec.muteLead(true);
    await expect(rec.arm(0, 16)).resolves.toBeUndefined();
  });

  it("the pattern's piano preview lane must be there to be muted", async () => {
    const pattern = fakeTakePlayer(['Drums']);
    const rec = heldRecorder({ player: pattern.player, other: fakePlayer().player, key: 'p', fetch, secOf, lead: { lane: 'Keys' }, muteMemo: memo() });
    rec.muteLead(true);
    await expect(rec.arm(0, 16)).rejects.toThrow('no lane "Keys"');
  });
});

describe('the detail view leaves the timeline as it was (fix round 1: R24, R25)', () => {
  const plan = { player: 'song' as const, from: 19, to: 24 };

  it("the first Solo-off Play puts the user's timeline loop aside; giving the song back pauses it and puts the loop back", () => {
    const song = fakePlayer(true, { loopRange: { start: 2, end: 6 }, looping: true });
    const loan = new SongLoan();
    const players = { pattern: { player: fakePlayer().player, key: 'p', fetch }, song: { player: song.player, key: 'song:1', fetch, loan } };
    startDetailPlay(plan, false, players);
    // A second Play (another cursor) does not put the view's own loop aside as the user's.
    startDetailPlay({ player: 'song', from: 20, to: 24 }, false, players);
    expect(loan.lent()).toBe(true);
    expect(song.state).toMatchObject({ loopRange: { start: 20, end: 24 }, looping: true });
    song.log.length = 0;
    loan.giveBack(song.player);
    expect(loan.lent()).toBe(false);
    // The playhead last: where the timeline's was (42 s), not the loop's start.
    expect(song.log).toEqual(['pause', 'loop 2-6', 'looping true', 'seek 42']);
    expect(song.state).toMatchObject({ loopRange: { start: 2, end: 6 }, looping: true });
  });

  it('a timeline with no loop gets no loop back', () => {
    const song = fakePlayer(true);
    const loan = new SongLoan();
    startDetailPlay(plan, false, { pattern: { player: fakePlayer().player, key: 'p', fetch }, song: { player: song.player, key: 'song:1', fetch, loan } });
    loan.giveBack(song.player);
    expect(song.state).toMatchObject({ loopRange: undefined, looping: false });
  });

  it('a range the user had, not looping, stays not looping', () => {
    const song = fakePlayer(true, { loopRange: { start: 2, end: 6 }, looping: false });
    const loan = new SongLoan();
    startDetailPlay(plan, false, { pattern: { player: fakePlayer().player, key: 'p', fetch }, song: { player: song.player, key: 'song:1', fetch, loan } });
    loan.giveBack(song.player);
    expect(song.state).toMatchObject({ loopRange: { start: 2, end: 6 }, looping: false });
  });

  it('the view never started the song (opened and closed while the timeline plays): nothing is touched', () => {
    const song = fakePlayer(true, { loopRange: { start: 2, end: 6 }, looping: true });
    const loan = new SongLoan();
    loan.giveBack(song.player);
    expect(song.log).toEqual([]);
    expect(loan.lent()).toBe(false);
  });

  it('a Solo-on Play does not borrow the song', () => {
    const loan = new SongLoan();
    startDetailPlay({ player: 'pattern', from: 0, to: 2 }, false, { pattern: { player: fakePlayer().player, key: 'p', fetch }, song: { player: fakePlayer().player, key: 'song:1', fetch, loan } });
    expect(loan.lent()).toBe(false);
  });

  it("a take with Solo off borrows the song too (the user's loop put aside before the take's)", async () => {
    const song = fakePlayer(true, { loopRange: { start: 2, end: 6 }, looping: true });
    const loan = new SongLoan();
    const take = {
      ...(song.player as unknown as Record<string, unknown>),
      audioContext: () => ({ currentTime: 0, resume: () => Promise.resolve() }) as unknown as AudioContext,
      stop: () => undefined,
      prepareAndWait: () => Promise.resolve(),
      play: () => Promise.resolve(),
      getState: () => ({ ...song.state, status: 'playing', laneNames: [], muted: [] }),
    } as unknown as TakePlayer;
    const rec = heldRecorder({ player: take, other: fakePlayer().player, key: 'song:1', fetch, secOf: (b) => b, lead: { track: 'Vocal' }, muteMemo: { before: undefined }, loan });
    await rec.ready();
    await rec.arm(0, 4);
    expect(song.state.loopRange).toEqual({ start: 0, end: 4 });
    loan.giveBack(song.player);
    expect(song.state).toMatchObject({ loopRange: { start: 2, end: 6 }, looping: true });
  });

  it('a recorder built again mid-take still keeps a Vocal the user had muted muted (the memo outlives it)', () => {
    let muted = ['Vocal'];
    const log: string[] = [];
    const player = {
      getState: () => ({ muted }),
      setMuted: (lane: string, on: boolean) => {
        log.push(`${on ? 'mute' : 'unmute'} ${lane}`);
        muted = on ? [...muted, lane] : muted.filter((l) => l !== lane);
      },
    } as unknown as TakePlayer;
    const muteMemo: LeadMuteMemo = { before: undefined };
    const build = () => heldRecorder({ player, other: fakePlayer().player, key: 'song:1', fetch, secOf: (b) => b, lead: { track: 'Vocal' }, muteMemo });
    build().muteLead(true);
    // The view re-rendered with a new key or range: useLeadEntry stops the take through the new recorder.
    build().muteLead(false);
    expect(log).toEqual(['mute Vocal']);
    expect(muted).toContain('Vocal');
  });

  it('a recorder built again mid-take unmutes a Vocal the take muted', () => {
    let muted: string[] = [];
    const player = {
      getState: () => ({ muted }),
      setMuted: (lane: string, on: boolean) => void (muted = on ? [...muted, lane] : muted.filter((l) => l !== lane)),
    } as unknown as TakePlayer;
    const muteMemo: LeadMuteMemo = { before: undefined };
    const build = () => heldRecorder({ player, other: fakePlayer().player, key: 'song:1', fetch, secOf: (b) => b, lead: { track: 'Vocal' }, muteMemo });
    build().muteLead(true);
    build().muteLead(false);
    expect(muted).toEqual([]);
  });
});

describe('the view ends however it goes away (fix round 2)', () => {
  function afterSoloOffPlay() {
    const song = fakePlayer(true, { loopRange: { start: 2, end: 6 }, looping: true }, 42);
    const pattern = fakePlayer();
    const loan = new SongLoan();
    startDetailPlay({ player: 'song', from: 19, to: 24 }, false, { pattern: { player: pattern.player, key: 'p', fetch }, song: { player: song.player, key: 'song:1', fetch, loan } });
    song.log.length = 0;
    pattern.log.length = 0;
    let takeOn = true;
    const end = () => endDetailView({ pattern: pattern.player as never, song: song.player, loan, takeEnded: () => (takeOn = false) });
    return { song, pattern, loan, end, takeOn: () => takeOn };
  }

  it("Change sound… puts another dialog in the detail view's place: that ends the view", () => {
    expect(isDetailDialog({ kind: 'detail' })).toBe(true);
    expect(isDetailDialog({ kind: 'sound' })).toBe(false);
    expect(isDetailDialog(undefined)).toBe(false);
  });

  it('ending the view (Change sound…, close, or the page unmounting) gives the song back: paused, loop and playhead restored, no take lock', () => {
    const v = afterSoloOffPlay();
    v.end();
    expect(v.pattern.log).toEqual(['stop', 'loop none']);
    expect(v.song.log).toEqual(['pause', 'loop 2-6', 'looping true', 'seek 42']);
    expect(v.loan.lent()).toBe(false);
    expect(v.takeOn()).toBe(false);
  });

  it('ending it twice (the dialog goes, then the page unmounts) gives the song back once', () => {
    const v = afterSoloOffPlay();
    v.end();
    v.song.log.length = 0;
    v.end();
    expect(v.song.log).toEqual([]);
  });

  it('a song that was not loaded before the view played it goes back to the start', () => {
    const song = fakePlayer(true, { loopRange: undefined, looping: false }, 42);
    song.state.key = undefined;
    const loan = new SongLoan();
    loan.borrow(song.player, { key: 'song:1', fetch });
    loan.giveBack(song.player);
    expect(song.log).toEqual(['pause', 'loop none', 'seek 0']);
  });

  /** The song's player as a take uses it: stop() unloads it; play() loads it (held: silent and still, startsIn
   *  Infinity, until started); pause() pauses what plays. */
  function fakeSongForTake() {
    const log: string[] = [];
    const state = { key: 'song:0' as string | undefined, status: 'paused', loopRange: { start: 2, end: 6 } as { start: number; end: number } | undefined, looping: true, laneNames: ['Vocal'], muted: [] as string[], error: undefined };
    let held = false;
    const player = {
      audioContext: () => ({ currentTime: 0, resume: () => Promise.resolve() }) as unknown as AudioContext,
      getState: () => state,
      position: () => 42,
      stop: () => {
        log.push('stop');
        Object.assign(state, { key: undefined, status: 'idle' });
        held = false;
      },
      pause: () => {
        if (state.status === 'playing') {
          log.push('pause');
          state.status = 'paused';
        }
        return Promise.resolve();
      },
      prepareAndWait: () => Promise.resolve(),
      setLoopRange: (r: { start: number; end: number } | undefined) => {
        log.push(r ? `loop ${r.start}-${r.end}` : 'loop none');
        state.loopRange = r;
      },
      setLooping: (on: boolean) => {
        log.push(`looping ${on}`);
        state.looping = on;
      },
      play: (key: string, _f: unknown, opts?: { hold?: boolean }) => {
        log.push(`play ${key}${opts?.hold ? ' held' : ''}`);
        Object.assign(state, { key, status: 'playing' });
        held = opts?.hold === true;
        return Promise.resolve();
      },
      startHeld: (at: number) => at,
      startsIn: () => (held ? Infinity : 0),
      setMuted: () => undefined,
      seek: (sec: number) => void log.push(`seek ${sec}`),
      isLoaded: (key: string) => state.key === key,
    };
    return { player, log, state };
  }

  it("closing the view in a take's count-in (Solo off) gives the timeline its song back: loaded, paused where it was, its loop back (review M1)", async () => {
    const song = fakeSongForTake();
    const pattern = fakePlayer();
    const loan = new SongLoan();
    const rec = heldRecorder({ player: song.player as unknown as TakePlayer, other: pattern.player, key: 'song:1', fetch, secOf: (b) => b, lead: { track: 'Vocal' }, muteMemo: { before: undefined }, loan });
    await rec.ready();
    await rec.arm(0, 4);
    // The view closes before the take's music began: the child's release stops the held engine, then the page ends the view.
    rec.pause();
    song.log.length = 0;
    endDetailView({ pattern: pattern.player as never, song: song.player as never, loan, takeEnded: () => undefined });
    await new Promise((r) => setTimeout(r, 0));
    expect(song.log).toEqual(['loop 2-6', 'looping true', 'play song:1 held', 'pause', 'seek 42']);
    expect(song.state).toMatchObject({ key: 'song:1', status: 'paused', loopRange: { start: 2, end: 6 }, looping: true });
  });
});

describe('the Solo button', () => {
  it('shows whether Solo is on', () => {
    expect(renderToStaticMarkup(createElement(SoloButton, { solo: true, onSolo: () => undefined, locked: undefined }))).toContain('aria-pressed="true"');
    expect(renderToStaticMarkup(createElement(SoloButton, { solo: false, onSolo: () => undefined, locked: undefined }))).toContain('aria-pressed="false"');
  });

  it('locked (a take, Learn): disabled, saying why', () => {
    const html = renderToStaticMarkup(createElement(SoloButton, { solo: false, onSolo: () => undefined, locked: 'Not while a take is recorded: stop it first' }));
    expect(html).toContain('disabled');
    expect(html).toContain('Not while a take is recorded: stop it first');
  });
});

describe('Scale notes only: remembered in this browser', () => {
  const fake = (v: string | null) => ({ getItem: () => v });
  it('off until chosen, then as stored; a stored value that is neither is an error', async () => {
    const { readScaleOnly, writeScaleOnly, SCALE_ONLY_STORAGE } = await import('../src/editor/sequencer/soloPlay');
    expect(SCALE_ONLY_STORAGE).toBe('casperaki.clipDetail.scaleOnly');
    expect(readScaleOnly(fake(null))).toBe(false);
    expect(readScaleOnly(fake('on'))).toBe(true);
    expect(readScaleOnly(fake('off'))).toBe(false);
    expect(() => readScaleOnly(fake('maybe'))).toThrow(/casperaki\.clipDetail\.scaleOnly/);
    const set: string[] = [];
    writeScaleOnly({ setItem: (k, v) => void set.push(`${k}=${v}`) }, true);
    expect(set).toEqual(['casperaki.clipDetail.scaleOnly=on']);
  });
});
