import { END_FILL_SLOT } from '@casperaki/song-edit';
import { deletesSelection, togglesFollow } from './shortcuts';
import { asSung } from '../api/asSung';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import type { AdlibsSettings, Song } from '@casperaki/song-schema';
import { tightenedVocals } from '@casperaki/song-schema/genres';
import { isTighteningOn, vocalSwitchesAvailable } from '@casperaki/song-schema/vocal-switches';
import { playedMelodyOf } from '@casperaki/song-schema/sung-melody';
import { noteLevelsOfSong } from '@casperaki/song-schema/note-levels';
import { editablePart, partTrackRefusal } from '@casperaki/song-schema/part-notes';
import { PianoVoice } from '../audio/pianoVoice';
import { finalChoruses, type AceInstrument } from '@casperaki/song-schema/ace-layer';
import { ADLIBS_TRACK, adlibsOf } from '@casperaki/song-schema/adlibs';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@teamsuzie/ui';

import { soundsApi, soundsQueryKeys } from '../api/sounds';
import { firstVocalTrack, VocalSwitches } from './sequencer/VocalSwitches';
import { livePlayer, patternPlayer, type LaneMeters, type MixConfigJson, type ResolvedMix, type SampledAutomation } from '../audio/livePlayer';
import { fnv1a, useLiveTransport } from '../audio/useLiveTransport';
import { useLivePosition, useLiveState } from '../audio/useLivePlayer';
import { playbackApi } from '../api/playback';
import { songsApi, songsQueryKeys } from '../api/songs';
import { resolveEngineEvents, resolveEngineNotes } from '../audio/resolveNotes';
import type { PlaybackPayload } from '../api/playback';
import { downloadBytes, fileStem } from '../export/exportMidi';
import type { ExportItem } from '../export/ExportMenu';
import { buildSongMidi } from '../export/midi';
import { encodeWav24 } from '../export/wav';
import { drumBarNotes, patternSong, trackSong } from './sequencer/preview';
import { detailPlan, endDetailView, heldRecorder, isDetailDialog, playsAlone, SongLoan, songBeatInSection, startDetailPlay, useSolo, type LeadMuteMemo } from './sequencer/soloPlay';
import { TrackOverview } from './sequencer/TrackOverview';
import { drumBarPattern } from './sequencer/ClipDetail';
import { indexInstrumentDefinitions, LEAD_VOCAL_NAME } from '../types/song';
import { TASK_LABELS, tasksApi, tasksQueryKey, type BackgroundTask } from '../api/tasks';
import { takeJustApplied, useJustApplied, useTasks } from '../state/tasks';
import { bytesToBase64, hasFreshLeadTake, lyricsFirstType, lyricsWritten, melodyCopyable, rapLyricsIn, resingRequest, resingingRanges, sectionsSharingTake, type PendingResing, staleLinesOf, staleTakes, sungTakes, transcribeSections, vocalFxMenu, vocalMenu, type MenuState, type VocalMenu } from './singing';
import { hasNotes } from './audioOnlyTracks';
import { useStartOnSaved } from './startJob';
import { TranscribeDialog } from './sequencer/TranscribeDialog';
import { AceLayerDialog } from './sequencer/AceLayerDialog';
import { RapDialog, RapWordsDialog, WriteRapLyricsDialog } from './sequencer/RapDialog';
import { AdlibsDialog, adlibLanes, adlibsDeleteOp, adlibsMenu, applyAdlibs } from './sequencer/AdlibsDialog';
import { SingerDialog } from './sequencer/SingerDialog';
import { useSession } from '../state/session';
import { firstTicked, LyricsDialog, lyricsPartOf, lyricsPartsOf, MelodyDialog, melodyTypesOf } from './sequencer/MelodyDialog';
import { LyricsWindow } from './sequencer/LyricsWindow';
import { scopeChoice, type ScopeChoice } from './sectionScope';
import { ChopsDialog, type ChopsPlace } from './sequencer/ChopsDialog';
import { applyCommand, initEditState, sectionEffectOf } from '../state/song-edit';
import { carryChopEdits, chopEdit, type ChopAction } from './sequencer/chopEdits';
import { ChopsWindow } from './sequencer/ChopsWindow';
import { CHOP_ECHO_BEATS } from '@casperaki/song-schema/schemas';
import { ScopeDialog } from './sequencer/ScopeDialog';
import { DrumSectionDialog } from './sequencer/DrumSectionDialog';
import { BEATS_PER_BAR, buildSequencerModel, clipTakes, trackOffersRap, type SeqNote, type SeqSection, type SeqTrack } from './sequencerModel';
import { ClipDetail } from './sequencer/ClipDetail';
import { ADD_ROW_H, BARS_H, CHORD_H, HEADER_W, LOOP_H, MARKERS_H, MAX_PX_PER_BAR, MAX_ROW_H, MIN_PX_PER_BAR, MIN_ROW_H, RULER_H, TIME_H, TRACK_DIVIDER_H } from './sequencer/layout';
import { beginRangeDrag } from './sequencer/rangeDrag';
import { SelectionOverlay } from './sequencer/Selection';
import { fmtBar, Ruler, type BarRange } from './sequencer/Ruler';
import { ChordLane } from './sequencer/ChordLane';
import { Mixer, ProBar, type OpenDevice } from './sequencer/Mixer';
import { Transport } from '../layout/Transport';
import { DeviceWindow } from './devices/DeviceWindow';
import { Logical4Panel } from './devices/Logical4Panel';
import { DevicePanel } from './devices/DevicePanel';
import { ReverbPanel } from './devices/ReverbPanel';
import { DEVICES } from './devices/deviceDefs';
import { ProParams } from './devices/ProParams';
import { changeBusParam, currentProMix, openProMix, resetProMix, useProMix } from '../audio/proMix';
import { loudnessApi, sectionBadge, verseOf, type LoudnessCheckResult } from '../api/loudness';
import { LoudnessWindow } from './sequencer/LoudnessWindow';
import { TrackCanvas } from './sequencer/TrackCanvas';
import { AddTrackDialog, ChangeSoundDialog, DrumKitDialog, DrumSoundDialog } from './sequencer/TrackDialogs';
import { AddSectionDialog, RenameSectionDialog } from './sequencer/SectionDialogs';
import { TransitionsWindow } from './sequencer/TransitionsWindow';
import { VocalFxWindow } from './sequencer/VocalFxWindow';
import { addEffectMenu, everyLabel, playingTakes } from './sequencer/vocalFxPlace';
import { linesOf, type Line, type PlaceMoment } from '@casperaki/song-schema/vocal-fx-moments';
import { SEND_STRIP_H, VocalFxBlocks, VocalSendStrip } from './sequencer/VocalFxLane';
import { vocalFxBlocks, vocalSendSections } from './sequencer/vocalFxTimeline';
import { makeSectionChops, tracksApi, uploadTrackAudio, type ChopOptions, type DrumKitRow, type InstrumentFamily } from '../api/tracks';
import { UserTrackDialog, type UserTrackChoice } from './sequencer/UserTrackDialog';
import { dragTargetIndex, fadeFromDrag, nudgedStart, reordered, rowTops, trimmedEdge } from './sequencer/dragging';
import { DeleteTrackDialog } from './sequencer/DeleteTrackDialog';
import { BandView } from './bandView/BandView';
import { usePlayClock } from './sequencer/playClock';
import { usePracticeTempo } from './sequencer/practiceTempo';
import { learnKind } from './sequencer/fretboard';
import { CleanUpDialog } from './sequencer/CleanUpDialog';
import { CopyPartDialog } from './sequencer/CopyPartDialog';
import { playTakeWithSong, startTrackRecording } from './recordTrack';
import { leadNotesOf, type LeadRecorder } from './sequencer/useLeadEntry';
import type { SetSectionChords } from './sequencer/chordProposal';
import type { Note } from './sequencer/noteEntry';
import { isEmptySong, sectionChopsOf, USER_AUDIO_GROUPS, userAudioTracks, type UserAudioGroup } from '@casperaki/song-schema/user-audio';
import { useTrackEdits } from './sequencer/useTrackEdits';
import { BringInDialog } from './sequencer/BringInDialog';

type Dialog =
  | { kind: 'detail'; track: string; section: number; /** Draw notes here: a section where the track has no clip. */ draw?: true }
  | { kind: 'overview'; track: string }
  | { kind: 'sound'; track: string }
  /** Change sound on the drum track: the whole kit (owner 2026-12-13). */
  | { kind: 'kit'; track: string }
  | { kind: 'add'; sections: string[] }
  /** Copy part to… on a clip (Plan 2 Task 3). */
  | { kind: 'copyPart'; track: string; section: number }
  /** Bring in from another song… (Plan 2 Task 5). */
  | { kind: 'bringIn' };

/** Tracks 60 % / mixer 40 % of the view by default. */
const DEFAULT_MIXER_SHARE = 0.4;
const MENU = 'z-50 min-w-[220px] rounded-[10px] border border-line bg-panel p-1 text-white shadow-2xl';
const ITEM = 'cursor-pointer rounded-[6px] px-3 py-2 text-[14px] outline-none data-[highlighted]:bg-white/10 data-[disabled]:opacity-40';

/** The detail window's player plays only the open pattern's renders: every key it holds is ours. */
const ownsAnyKey = () => true;

/**
 * Sequencer (Timeline tab): the whole song on one time axis, laid out like a
 * DAW. The ruler shows sections, bars|beats and minutes:seconds; drag across
 * its bottom strip to choose a loop range. Each track is a row with a clip
 * per section it plays in. Double-click a clip to look inside it (drum grid
 * or piano roll); right-click a track for its menu (open, loop, change the
 * sound, new pattern, remove, add a track).
 */
export function TimelineView() {
  const { viewSong, activeSong, activeSegment, setActiveSegment, applyEdit, editor } = useSession();
  // Sung takes whose section changed since they were sung are drawn greyed.
  // The song's artwork, shown in the timeline's top-left corner (owner 2026-11-28), from the list of songs.
  const songs = useQuery({ queryKey: songsQueryKeys.list, queryFn: ({ signal }) => songsApi.list(signal), staleTime: 30_000 });
  const art = songs.data?.projects.find((p) => p.id === activeSong?.project.id)?.artwork;
  const artUrl = art?.state === 'done' ? art.url : undefined;
  const stale = useQuery({
    queryKey: ['stale-takes', viewSong ? fnv1a(JSON.stringify(viewSong)) : undefined],
    queryFn: () => staleTakes(viewSong!),
    enabled: Boolean(viewSong && viewSong.aiArtifacts.length > 0),
  });
  const model = useMemo(() => (viewSong ? buildSequencerModel(viewSong, stale.data) : undefined), [viewSong, stale.data]);
  const defs = useMemo(() => indexInstrumentDefinitions(viewSong), [viewSong]);
  const { currentSeconds, playing, isThisSong, seek, liveKey, fetchPayload, editorDirty, live, playPause } = useLiveTransport();
  // The Tightening and Dry buttons (they act on every vocal track): on the first vocal track's header and the mixer's Vocal strip.
  const firstVocal = model ? firstVocalTrack(model.tracks) : undefined;
  const vocalSwitches = (inline: boolean) =>
    viewSong ? (
      <VocalSwitches
        inline={inline}
        available={vocalSwitchesAvailable(viewSong)} // from the song on screen, so the buttons work before Play
        tightening={isTighteningOn(viewSong)}
        dry={live.dryVocals}
        showTightening={tightenedVocals(viewSong.genre)}
        onTightening={(on) => applyEdit({ kind: 'replaceSong', song: { ...viewSong, vocals: { tightening: on } } })}
        onDry={(on) => void livePlayer.setDryVocals(on)}
      />
    ) : undefined;
  const edits = useTrackEdits(liveKey);
  const [meters, setMeters] = useState<LaneMeters | undefined>(undefined);
  const [metersError, setMetersError] = useState<string | undefined>(undefined);
  // The mix as the engine resolves it, read straight from the lowered song (fast).
  const [mix, setMix] = useState<ResolvedMix | undefined>(undefined);
  const [mixError, setMixError] = useState<string | undefined>(undefined);
  /** The standard mix's FX bus chains (Pro mode marks and resets plugin changes against them). */
  const [standardChains, setStandardChains] = useState<MixConfigJson['rackChains'] | undefined>(undefined);
  // Pro mode: the song's own mix changes (saved with the project).
  const pro = useProMix();
  useEffect(() => {
    if (activeSong) openProMix(activeSong.id, activeSong.project.mixOverrides);
  }, [activeSong]);
  // Pro mode shows the vocal effects on the Vocal track and its sends in a strip under it (vocalFxTimeline.ts).
  const leadInModel = model?.tracks.some((t) => t.name === LEAD_VOCAL_NAME) ?? false;
  const fxBlocks = useMemo(
    () => (pro.pro && leadInModel && viewSong && stale.data ? vocalFxBlocks(viewSong, stale.data) : undefined),
    [pro.pro, leadInModel, viewSong, stale.data],
  );
  const sendSections = useMemo(
    () => (pro.pro && leadInModel && viewSong && stale.data ? vocalSendSections(viewSong, stale.data, pro.mix) : undefined),
    [pro.pro, leadInModel, viewSong, stale.data, pro.mix],
  );
  const sendStripH = sendSections && sendSections.length > 0 ? SEND_STRIP_H : 0;
  useEffect(() => {
    setMix(undefined);
    setMixError(undefined);
    if (!liveKey) return;
    let cancelled = false;
    const t = setTimeout(() => {
      livePlayer.mixOf(liveKey, fetchPayload).then(
        (m) => !cancelled && setMix(m),
        (err: unknown) => !cancelled && setMixError(err instanceof Error ? err.message : String(err)),
      );
      livePlayer.payloadOf(liveKey, fetchPayload).then(
        (p) => !cancelled && setStandardChains(p.standardRackChains),
        (err: unknown) => !cancelled && setMixError(err instanceof Error ? err.message : String(err)),
      );
    }, editorDirty ? 1200 : 0);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [liveKey, fetchPayload, editorDirty, pro.version]);
  const [dialog, setDialog] = useState<Dialog | undefined>(undefined);
  /** The section dialogs (from the ruler's right-click menu). */
  const [sectionDialog, setSectionDialog] = useState<
    { kind: 'rename'; name: string } | { kind: 'add'; index: number; where: string } | { kind: 'transitions'; name: string } | undefined
  >(undefined);
  /** The open device view (a plugin on a bus), if any. */
  const [device, setDevice] = useState<OpenDevice | undefined>(undefined);
  // The engine's automation per track (filter sweeps, volume fades), from the resolved mix.
  const automationByTrack = useMemo(() => {
    const m = new Map<string, { lowPass?: SampledAutomation; volume?: SampledAutomation }>();
    for (const l of mix?.lanes ?? []) {
      if (!l.lowPass && !l.volume) continue;
      const cur = m.get(l.lane) ?? {};
      m.set(l.lane, { lowPass: cur.lowPass ?? l.lowPass, volume: cur.volume ?? l.volume });
    }
    return m;
  }, [mix]);
  const soundNames = useSoundNames((model?.tracks ?? []).map((t) => ({ name: t.name, catalogId: catalogIdOf(defs.get(t.name)?.id) })));
  const detailSound = useSoundName(dialog?.kind === 'detail' ? catalogIdOf(defs.get(dialog.track)?.id) : undefined);
  // The drum kit (each drum's sound), while a drum pattern is open.
  const drumsOpen = (dialog?.kind === 'detail' && dialog.track.toLowerCase().startsWith('drum')) || dialog?.kind === 'kit';
  const drumsDef = drumsOpen ? defs.get(dialog.track) : undefined;
  const drumKit = useQuery({
    queryKey: ['drum-kit', viewSong?.genre, JSON.stringify(drumsDef ?? null)],
    queryFn: ({ signal }) => {
      if (!viewSong) throw new Error('No song is open.');
      return tracksApi.drumKit(viewSong, signal);
    },
    enabled: Boolean(drumsOpen && viewSong),
    staleTime: Infinity,
  });
  const [drumDialog, setDrumDialog] = useState<DrumKitRow | undefined>(undefined);
  // Every section's transitions with their sounds, while the transitions window is open.
  const transitionsOpen = sectionDialog?.kind === 'transitions';
  const transitionState = useQuery({
    queryKey: ['transition-state', JSON.stringify(viewSong ? Object.fromEntries(Object.entries(viewSong.arrangement).map(([k, v]) => [k, v.transitions ?? {}])) : null), viewSong?.songStructure.map((x) => x.name).join(',')],
    queryFn: ({ signal }) => {
      if (!viewSong) throw new Error('No song is open.');
      return tracksApi.transitionState(viewSong, signal);
    },
    enabled: Boolean(transitionsOpen && viewSong),
    staleTime: Infinity,
    placeholderData: (prev) => prev,
  });
  const [selectedTrack, setSelectedTrack] = useState<string | undefined>(undefined);
  /** Where the last right-click landed: which track, which section. */
  /** Where a per-section edit goes (owner 2026-12-13): the scope dialog while it asks. */
  const [scopeAsk, setScopeAsk] = useState<ScopeAsk | undefined>(undefined);
  /** The Vocal chops dialog: which syllables, then make them (owner 2026-12-13). */
  const [chopsAsk, setChopsAsk] = useState<{ section: string; place: ChopsPlace; changing?: string; made?: ChopOptions } | undefined>(undefined);
  const [menuAt, setMenuAt] = useState<{ track: string; section: number | undefined; empty?: number; inSelection: boolean } | undefined>(undefined);
  /** Drum pattern… or New fill… asking what and where (owner 2026-12-13). */
  const [drumAsk, setDrumAsk] = useState<{ kind: 'pattern' | 'fill'; section: string } | undefined>(undefined);

  // Per-track waveforms: measured in a background worker for the version on
  // screen (a moment after editing stops), filling in as it runs.
  useEffect(() => {
    setMeters(undefined);
    setMetersError(undefined);
    if (!liveKey) return;
    let cancel: (() => void) | undefined;
    const t = setTimeout(() => {
      cancel = livePlayer.meters(liveKey, fetchPayload, setMeters, setMetersError);
    }, editorDirty ? 1500 : 0);
    return () => {
      clearTimeout(t);
      cancel?.();
    };
  }, [liveKey, fetchPayload, editorDirty]);
  const meterMax = useMemo(() => {
    let m = 0;
    for (const arr of meters?.peaks ?? []) for (const v of arr) if (v > m) m = v;
    return m;
  }, [meters]);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [pxPerBar, setPxPerBar] = useState<number | undefined>(undefined);
  // Row height: every track fits the space between the ruler and the mixer.
  const [areaH, setAreaH] = useState(0);
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAreaH(el.clientHeight));
    ro.observe(el);
    setAreaH(el.clientHeight);
    return () => ro.disconnect();
  }, [viewSong]);
  const trackCount = model?.tracks.length ?? 0;
  // Vertical zoom scales the fitted height (1 = every track fits).
  const [vZoom, setVZoom] = useState(1);
  const fittedRowH = trackCount
    ? Math.max(MIN_ROW_H, Math.min(MAX_ROW_H, Math.floor((areaH - RULER_H - ADD_ROW_H - CHORD_H - 14 - sendStripH) / trackCount) - TRACK_DIVIDER_H))
    : MAX_ROW_H;
  const rowH = Math.max(18, Math.min(220, Math.round(fittedRowH * vZoom)));
  /** A track's row height with its divider: the Vocal row also holds the Pro-mode send strip. */
  const rowHeightOf = (t: SeqTrack) => rowH + (t.name === LEAD_VOCAL_NAME ? sendStripH : 0) + TRACK_DIVIDER_H;
  const [follow, setFollow] = useState(true);
  // F toggles Follow playhead (owner 2026-11-28).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!togglesFollow({ code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, repeat: e.repeat, target: e.target as HTMLElement | null })) return;
      e.preventDefault();
      setFollow((f) => !f);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  // Delete or Backspace asks to delete the selected track's clip in the selected section, or the whole track.
  const deleteKey = useRef<() => void>(() => undefined);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const dialogOpen = document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;
      if (!deletesSelection({ dialogOpen }, { code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, repeat: e.repeat, target: e.target as HTMLElement | null })) return;
      e.preventDefault();
      deleteKey.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  const [mixerOpen, setMixerOpen] = useState(() => readPref('casperaki.mixerOpen', true));
  // Mixer height as a share of the view (default 40 %: tracks 60 / mixer 40); drag the
  // divider to change it, remembered as a share so it fits any window.
  const [mixerShare, setMixerShare] = useState(() => readNumberPref('casperaki.mixerShare', DEFAULT_MIXER_SHARE));
  const rootRef = useRef<HTMLDivElement>(null);
  const [rootH, setRootH] = useState(0);
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setRootH(el.clientHeight));
    ro.observe(el);
    setRootH(el.clientHeight);
    return () => ro.disconnect();
    // Re-measure once the song is there (before it, a placeholder renders without the ref).
  }, [viewSong !== undefined]);
  /** The share at which the mixer fills the view but for the toolbar and a little of the tracks. */
  const largeShare = rootH > 0 ? Math.max(DEFAULT_MIXER_SHARE, (rootH - 160) / rootH) : 0.8;
  const mixerH = Math.round(Math.max(150, Math.min(Math.max(150, rootH - 160), (rootH || 900) * mixerShare)));
  const showMixer = useCallback((open: boolean, share?: number) => {
    setMixerOpen(open);
    writePref('casperaki.mixerOpen', open);
    if (share !== undefined) {
      setMixerShare(share);
      writeNumberPref('casperaki.mixerShare', share);
    }
  }, []);
  /** Double-click on the divider: default (60/40) → large → hidden (X or the Mixer button bring it back). */
  const cycleMixer = () => {
    if (Math.abs(mixerShare - DEFAULT_MIXER_SHARE) < 0.02) showMixer(true, largeShare);
    else if (mixerShare >= largeShare - 0.02) showMixer(false, DEFAULT_MIXER_SHARE);
    else showMixer(true, DEFAULT_MIXER_SHARE);
  };
  const startMixerDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (rootH <= 0) throw new Error('The track view has no height yet.');
    e.preventDefault();
    const y0 = e.clientY;
    const h0 = mixerH;
    let share = mixerShare;
    const move = (ev: PointerEvent) => {
      const h = Math.max(150, Math.min(rootH - 160, h0 + (y0 - ev.clientY)));
      share = h / rootH;
      setMixerShare(share);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.style.cursor = '';
      writeNumberPref('casperaki.mixerShare', share);
    };
    document.body.style.cursor = 'row-resize';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const toggleMixer = useCallback(() => {
    setMixerOpen((o) => {
      writePref('casperaki.mixerOpen', !o);
      return !o;
    });
  }, []);
  // X shows or hides the mixer (as in Logic); Shift+X switches between the
  // tracks filling the view and the mixer filling it.
  const mixerFull = mixerOpen && mixerShare >= largeShare - 0.02;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'KeyX' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
      e.preventDefault();
      if (!e.shiftKey) toggleMixer();
      else if (mixerFull) showMixer(false);
      else showMixer(true, largeShare);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const bpm = viewSong?.bpm ?? 120;
  const secondsPerBar = (BEATS_PER_BAR * 60) / bpm;

  const fit = useCallback(() => {
    const el = scrollerRef.current;
    if (!el || !model || model.totalBars === 0) return;
    const fitted = (el.clientWidth - HEADER_W - 24) / model.totalBars;
    setPxPerBar(Math.min(MAX_PX_PER_BAR, Math.max(MIN_PX_PER_BAR, fitted)));
  }, [model]);

  // Start fitted to the window.
  useLayoutEffect(() => {
    if (pxPerBar === undefined) fit();
  }, [fit, pxPerBar]);

  const px = pxPerBar ?? 24;
  const playheadBar = isThisSong ? currentSeconds / secondsPerBar : 0;
  const playheadX = HEADER_W + playheadBar * px;

  // Keep the playhead in view while playing.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || !follow || !playing) return;
    const left = el.scrollLeft + HEADER_W;
    const right = el.scrollLeft + el.clientWidth - 80;
    if (playheadX < left || playheadX > right) el.scrollLeft = Math.max(0, playheadX - HEADER_W - 120);
  }, [playheadX, follow, playing]);

  const range: BarRange | undefined = live.loopRange
    ? { start: live.loopRange.start / secondsPerBar, end: live.loopRange.end / secondsPerBar }
    : undefined;
  const setRange = useCallback(
    (r: BarRange | undefined) => livePlayer.setLoopRange(r ? { start: r.start * secondsPerBar, end: r.end * secondsPerBar } : undefined),
    [secondsPerBar],
  );

  const selectionBase: Omit<SelectionActions, 'aceLayer'> = {
    label: range ? `Selection ${fmtBar(range.start)} – ${fmtBar(range.end)}` : '',
    looping: live.looping,
    onLoop: () => {
      if (!range) return;
      livePlayer.setLooping(true);
      if (!playing) {
        if (liveKey && livePlayer.isLoaded(liveKey)) playPause();
        else seek(range.start * secondsPerBar);
      }
    },
    onPlay: () => {
      if (!range) return;
      seek(range.start * secondsPerBar);
      if (!playing && liveKey && livePlayer.isLoaded(liveKey)) playPause();
    },
    onClear: () => setRange(undefined),
  };

  const detailOpen = dialog?.kind === 'detail' ? dialog : undefined;
  /** Learn is open in the detail window (its part plays on the grand piano: see below). */
  const [learnMode, setLearnMode] = useState(false);
  /** Learn's practice tempo (owner 2026-11-29: "the ability to change the tempo in the learn function for practice"):
   *  the preview plays at it; undefined: the song's. */
  const [practiceBpm, setPracticeBpm] = useState<number | undefined>(undefined);
  const previewSecondsPerBar = (BEATS_PER_BAR * 60) / (practiceBpm ?? bpm);
  // The open track's pattern in the open section, as a song of its own: what
  // the detail window plays. Drums: exactly the bar shown (the bar the engine repeats).
  const preview = useMemo(() => {
    if (!viewSong || !model || !detailOpen) return undefined;
    const sec = model.sections[detailOpen.section];
    const t = model.tracks.find((x) => x.name === detailOpen.track);
    const clip = t?.clips.find((c) => c.section === detailOpen.section);
    if (!sec || !t || !clip) return undefined;
    const song = t.isDrums
      ? patternSong(viewSong, sec.name, t.name, {
          bars: 1,
          overrideBars: [drumBarNotes(drumBarPattern(clip.notes.map((n) => ({ ...n, start: n.start - clip.startBar * BEATS_PER_BAR })), clip.bars))],
        })
      : patternSong(viewSong, sec.name, t.name, { takes: t.isVocal && !learnMode && practiceBpm === undefined });
    const played = practiceBpm === undefined ? song : { ...song, bpm: practiceBpm as typeof song.bpm };
    // A vocal part plays its takes where it has some in the section, else on a piano (the engine does not sing).
    const sung = t.isVocal && played.aiArtifacts.length > 0;
    return { song: played, track: t.name, isVocal: t.isVocal, sung, key: `preview:${fnv1a(JSON.stringify(played))}` };
  }, [viewSong, model, detailOpen, practiceBpm, learnMode]);
  // Sung parts play on a piano (the engine does not sing yet).
  const [previewPiano, setPreviewPiano] = useState<string | undefined>(undefined);
  const fetchPreview = useCallback(
    async (signal: AbortSignal) => {
      if (!preview) throw new Error('No section is open.');
      if (!preview.isVocal || preview.sung) {
        setPreviewPiano(undefined);
        return playbackApi.forSong(preview.song, signal);
      }
      const piano = await tracksApi.vocalAsPiano(preview.song, preview.track, signal);
      setPreviewPiano(piano.pianoName);
      return playbackApi.forSong(piano.song, signal);
    },
    [preview],
  );
  /** The open part as the engine plays it on notes: a vocal part on its piano, without its takes (owner 2026-12-13:
   *  with Solo playing the takes, the keys found no piano). What the keys sound on and the engine's notes come from. */
  const notesKey = preview ? (preview.sung ? `${preview.key}:piano` : preview.key) : undefined;
  const fetchNotesPayload = useCallback(
    async (signal: AbortSignal) => {
      if (!preview) throw new Error('No section is open.');
      if (!preview.sung) return fetchPreview(signal);
      const piano = await tracksApi.vocalAsPiano({ ...preview.song, aiArtifacts: [] }, preview.track, signal);
      return playbackApi.forSong(piano.song, signal);
    },
    [preview, fetchPreview],
  );
  // The detail window has its own player (patternPlayer): its loop, playhead
  // and transport have nothing to do with the song's.
  const pattern = useLiveState(patternPlayer);
  // Solo off (Task 9): the detail view plays the whole song on the song's player instead, the section from the cursor.
  /** Learn is open in the detail window: an instrument's part plays on the concert grand (owner 2026-11-29: "Always a
   *  grand piano"), the notes the engine plays for it. Sung parts play on the grand anyway. */
  const [solo, setSolo] = useSolo();
  const detailTrackIsDrums = detailOpen ? model?.tracks.find((t) => t.name === detailOpen.track)?.isDrums === true : false;
  const alone = playsAlone({ solo, learn: learnMode, drums: detailTrackIsDrums });
  const detailSection = detailOpen ? model?.sections[detailOpen.section] : undefined;
  // The lead's line takes in the open section: which sung lines are out of date (grey) and what Re-sing sends.
  const leadDetailSection = detailOpen?.track === LEAD_VOCAL_NAME ? detailSection?.name : undefined;
  const sectionLines = useQuery({
    queryKey: ['stale-lines', viewSong ? fnv1a(JSON.stringify(viewSong)) : undefined, leadDetailSection],
    queryFn: () => staleLinesOf(viewSong!, leadDetailSection!),
    enabled: Boolean(viewSong && leadDetailSection),
  });
  // The song's player is the view's only once the view started it (R25): the timeline playing when the view opens is
  // not the view's playback, and the view leaves it alone; what the view started it gives back as it was.
  const songLoan = useRef(new SongLoan()).current;
  const songLent = useSyncExternalStore(songLoan.subscribe, () => songLoan.lent());
  // Whether the lead was muted before a take muted it, per player: kept here, so a recorder built again mid-take still
  // puts back what was there (R24).
  const patternMuteMemo = useRef<LeadMuteMemo>({ before: undefined }).current;
  const songMuteMemo = useRef<LeadMuteMemo>({ before: undefined }).current;
  /** A take is being recorded in the detail view: the mix's controls that would swap the song wait (R26). */
  const [takeOn, setTakeOn] = useState(false);
  const takeLock = takeOn ? 'Not while a take is recorded: stop it first' : undefined;
  // (While an edit is swapped in, the previous version keeps playing: still "playing".)
  const previewPlaying = alone ? pattern.status === 'playing' : songLent && live.status === 'playing';
  const previewLoaded = pattern.key !== undefined && pattern.status !== 'loading' && pattern.status !== 'idle';
  const previewSeconds = useLivePosition(pattern.status === 'playing', patternPlayer);

  // What the engine plays for the open pattern (pitched tracks): its own
  // resolver's notes, so the piano roll shows chord voicings exactly as heard.
  const [engineNotes, setEngineNotes] = useState<{ key: string; notes: SeqNote[] } | { key: string; error: string } | undefined>(undefined);
  useEffect(() => {
    if (!preview || !detailOpen || model?.tracks.find((t) => t.name === detailOpen.track)?.isDrums) return;
    let cancelled = false;
    patternPlayer
      .payloadOf(notesKey!, fetchNotesPayload)
      .then(resolveEngineNotes)
      .then(
        (notes) => {
          if (cancelled) return;
          const next = notes.map((n) => ({ start: n.start, length: n.length, pitch: n.pitch, kind: 'note' as const, velocity: n.velocity }));
          // The same notes again (the preview rebuilt with nothing changed): keep the ones shown, so the score and the
          // hand are not redrawn.
          setEngineNotes((was) => (was && 'notes' in was && was.key === preview.key && JSON.stringify(was.notes) === JSON.stringify(next) ? was : { key: preview.key, notes: next }));
        },
        (err: unknown) => !cancelled && setEngineNotes({ key: preview.key, error: err instanceof Error ? err.message : String(err) }),
      );
    return () => {
      cancelled = true;
    };
  }, [preview, detailOpen, model, notesKey, fetchNotesPayload]);

  // The lead's detail view: the piano the MIDI keyboard's keys sound on, the one its preview plays on (pianoZones from
  // the preview's payload), loaded once the preview is known.
  const leadDetailOpen = detailOpen?.track === LEAD_VOCAL_NAME;
  const [leadKeys, setLeadKeys] = useState<{ voice: PianoVoice; unlock(): Promise<void> } | { error: string } | undefined>(undefined);
  useEffect(() => {
    if (!preview || !leadDetailOpen) return;
    const ac = new AbortController();
    patternPlayer
      .payloadOf(notesKey!, fetchNotesPayload)
      .then((payload) => LEAD_KEYS.load(payload, ac.signal))
      .then(
        () => !ac.signal.aborted && setLeadKeys({ voice: LEAD_KEYS, unlock: () => LEAD_KEYS.unlock() }),
        (err: unknown) => !ac.signal.aborted && setLeadKeys({ error: err instanceof Error ? err.message : String(err) }),
      );
    return () => ac.abort();
  }, [preview, leadDetailOpen, notesKey, fetchNotesPayload]);

  // The whole-track view: the engine's notes for the track alone, across the song.
  const overviewTrack = dialog?.kind === 'overview' ? dialog.track : undefined;
  const [overviewNotes, setOverviewNotes] = useState<{ track: string; notes: SeqNote[] } | { track: string; error: string } | undefined>(undefined);
  useEffect(() => {
    if (!viewSong || !overviewTrack) return;
    let cancelled = false;
    const song = trackSong(viewSong, overviewTrack);
    livePlayer
      .payloadOf(`track:${fnv1a(JSON.stringify(song))}`, (signal) => playbackApi.forSong(song, signal))
      .then(resolveEngineNotes)
      .then(
        (notes) =>
          !cancelled &&
          setOverviewNotes({
            track: overviewTrack,
            notes: notes.map((n) => ({ start: n.start, length: n.length, pitch: n.pitch, kind: 'note' as const, velocity: n.velocity })),
          }),
        (err: unknown) => !cancelled && setOverviewNotes({ track: overviewTrack, error: err instanceof Error ? err.message : String(err) }),
      );
    return () => {
      cancelled = true;
    };
  }, [viewSong, overviewTrack]);

  const songTitle = activeSong?.project.title ?? 'Untitled';
  /** Export a lowered song (a pattern, a track) as MIDI or WAV, from the given player's cache. */
  const exportItemsFor = (
    player: typeof livePlayer,
    key: string,
    fetch: (signal: AbortSignal) => Promise<PlaybackPayload>,
    what: { track: string; sections: { name: string; startBar: number }[]; fileName: string },
  ): ExportItem[] => [
    {
      label: 'MIDI',
      hint: 'as played',
      run: async () => {
        if (!viewSong) throw new Error('No song is open.');
        const events = await resolveEngineEvents(await player.payloadOf(key, fetch));
        const bytes = buildSongMidi(events, { title: what.fileName, key: viewSong.key, instruments: [what.track], sections: what.sections });
        downloadBytes(bytes, `${fileStem(what.fileName)}.mid`, 'audio/midi');
      },
    },
    {
      label: 'Audio (WAV)',
      hint: '24-bit, with effects',
      run: async (progress) => {
        const pcm = await player.renderAudio(key, fetch, progress);
        downloadBytes(encodeWav24(pcm.left, pcm.right, pcm.sampleRate), `${fileStem(what.fileName)}.wav`, 'audio/wav');
      },
    },
  ];

  const grand = useMemo(() => {
    // (Drums keep their kit: Learn for drums plays the bar as it is.)
    if (!preview || preview.isVocal || !learnMode || model?.tracks.find((t) => t.name === preview.track)?.isDrums) return undefined;
    // (Guitar and bass are learnt on their own sound, on the fretboard.)
    if (learnKind(defs.get(preview.track)?.lowLevelType) !== 'piano') return undefined;
    if (!engineNotes || !('notes' in engineNotes) || engineNotes.key !== preview.key) return undefined;
    const notes = engineNotes.notes.flatMap((n) => (n.pitch === null ? [] : [{ pitch: n.pitch, start: n.start, length: n.length }]));
    if (notes.length === 0) return undefined;
    const song = preview.song;
    return {
      key: `${preview.key}:grand`,
      fetch: async (signal: AbortSignal) => playbackApi.forSong((await tracksApi.notesAsPiano(song, notes, signal)).song, signal),
    };
  }, [preview, learnMode, engineNotes, model, defs]);
  const playKey = grand?.key ?? preview?.key;
  const playFetch = grand?.fetch ?? fetchPreview;

  /** The detail window's Play: loop `from`–`to` (seconds into the pattern); `resume` (Space in Learn): go on from where
   *  it was paused rather than from `from`. */
  const playPreview = useCallback(
    (fromBeat: number, toBeat: number, resume = false) => {
      if (!detailSection) throw new Error('No section is open.');
      const plan = detailPlan({ alone, fromBeat, toBeat, sectionStartBar: detailSection.startBar, patternSecondsPerBar: previewSecondsPerBar, songSecondsPerBar: secondsPerBar });
      // One thing plays at a time: the other player pauses where it is.
      startDetailPlay(plan, resume, {
        pattern: { player: patternPlayer, key: playKey, fetch: playFetch },
        song: { player: livePlayer, key: liveKey, fetch: fetchPayload, loan: songLoan },
      });
    },
    [songLoan, alone, detailSection, previewSecondsPerBar, secondsPerBar, playKey, playFetch, liveKey, fetchPayload],
  );

  // An edit while the pattern plays (or Learn switched on or off): render the new version and switch to it at the
  // same position, without stopping. A new practice tempo is swapped in at the same place in the music, the loop
  // stretched with it (owner 2026-11-29: the drums lost "coordination" when the tempo changed); until the swap is done
  // the clock and the click go by the tempo of the audio still playing (practiceTempo.ts).
  const previewAudioBpm = usePracticeTempo({ player: patternPlayer, playKey, playFetch, bpm: practiceBpm ?? bpm, owns: ownsAnyKey });
  const previewAudioSecondsPerBar = (BEATS_PER_BAR * 60) / previewAudioBpm;

  /** The lead's take (MIDI keyboard recording, spec 2026-12-11), on the player that plays: alone, the detail window's
   *  (the lead's preview is its melody on a piano, in the lane vocalAsPiano names "Keys"); Solo off, the song's (ruling
   *  R23: held and started the same way, on its own clock; the lead vocal track muted, its sung-take lanes with it). */
  const leadRecorder = useMemo<LeadRecorder | undefined>(() => {
    if (alone) {
      if (!playKey) return undefined;
      return heldRecorder({
        player: patternPlayer,
        other: livePlayer,
        key: playKey,
        fetch: playFetch,
        secOf: (beat) => (beat / BEATS_PER_BAR) * previewSecondsPerBar,
        lead: { lane: 'Keys' },
        muteMemo: patternMuteMemo,
      });
    }
    if (!liveKey || !detailSection) return undefined;
    const sectionAt = detailSection.startBar * secondsPerBar;
    return heldRecorder({
      player: livePlayer,
      other: patternPlayer,
      key: liveKey,
      fetch: fetchPayload,
      secOf: (beat) => sectionAt + (beat / BEATS_PER_BAR) * secondsPerBar,
      lead: { track: LEAD_VOCAL_NAME },
      muteMemo: songMuteMemo,
      loan: songLoan,
    });
  }, [patternMuteMemo, songMuteMemo, songLoan, alone, playKey, playFetch, previewSecondsPerBar, liveKey, fetchPayload, detailSection, secondsPerBar]);

  /** Leaving the detail window: stop its player. The song's is untouched, unless the window started it (Solo off):
   *  then it pauses and the timeline's loop is put back as it was. */
  const endPreview = useCallback(
    () => endDetailView({ pattern: patternPlayer, song: livePlayer, loan: songLoan, takeEnded: () => setTakeOn(false) }),
    [songLoan],
  );
  // Run whenever the detail view stops being shown, whatever closed it (its close button, Change sound… putting another
  // dialog in its place), and when the page unmounts with it open: the song's player is module-wide and would play on.
  /** The vocal chops window open on this chops track (double-click a Chops clip). */
  const [chopsWindow, setChopsWindow] = useState<string | undefined>(undefined);
  const detailShown = isDetailDialog(dialog);
  useEffect(() => {
    if (!detailShown) return;
    return endPreview;
  }, [detailShown, endPreview]);
  // The chops window plays the song the same way: closing it gives the timeline its loop back.
  const chopsShown = chopsWindow !== undefined;
  /** A click in the chops window before the song was loaded: where to go once it plays. */
  const chopsSeekAfterLoad = useRef<number | undefined>(undefined);
  useEffect(() => {
    const at = chopsSeekAfterLoad.current;
    if (at === undefined || live.status !== 'playing' || !liveKey || !livePlayer.isLoaded(liveKey)) return;
    chopsSeekAfterLoad.current = undefined;
    livePlayer.seek(at);
  }, [live.status, liveKey]);
  useEffect(() => {
    if (!chopsShown) return;
    return endPreview;
  }, [chopsShown, endPreview]);

  /** Play from a section's start: playing on from there, or starting the playback there when stopped. */
  const playSection = useCallback(
    (sec: SeqSection) => {
      if (!playing && liveKey && livePlayer.isLoaded(liveKey)) {
        livePlayer.seek(sec.startBar * secondsPerBar);
        playPause();
      } else seek(sec.startBar * secondsPerBar);
    },
    [playing, liveKey, secondsPerBar, playPause, seek],
  );

  const loopSection = useCallback(
    (sec: SeqSection) => {
      setRange({ start: sec.startBar, end: sec.startBar + sec.bars });
      livePlayer.setLooping(true);
      setActiveSegment(sec.name);
      if (!playing) {
        if (liveKey && livePlayer.isLoaded(liveKey)) {
          livePlayer.seek(sec.startBar * secondsPerBar);
          playPause();
        } else seek(sec.startBar * secondsPerBar);
      }
    },
    [setRange, setActiveSegment, playing, liveKey, secondsPerBar, playPause, seek],
  );

  if (!viewSong || !model) {
    return <div className="flex h-full items-center justify-center text-[15px] text-muted">No song loaded.</div>;
  }

  const width = model.totalBars * px;
  const sectionIndexAt = (bar: number) => model.sections.findIndex((s) => bar >= s.startBar && bar < s.startBar + s.bars);
  const barFromEvent = (e: ReactMouseEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(model.totalBars, (e.clientX - rect.left) / px));
  };
  const zoom = (factor: number) => setPxPerBar(Math.min(MAX_PX_PER_BAR, Math.max(MIN_PX_PER_BAR, px * factor)));
  const editable = (track: string) => edits.options.data?.tracks[track]?.editable === true;
  /** Whether other sounds can be offered (drum kits are fixed per genre). */
  const canChangeSound = (track: string) => {
    const info = edits.options.data?.tracks[track];
    if (!info?.editable || !info.family) return false;
    // the drum track: the whole kit (DrumKitDialog)
    if (info.family === 'drums') return true;
    return (edits.options.data?.families.find((f) => f.family === info.family)?.sounds.length ?? 0) > 0;
  };
  const openDetail = (track: SeqTrack, section: number) => {
    if (track.clips.some((c) => c.section === section)) setDialog({ kind: 'detail', track: track.name, section });
  };
  /** A Rap track clip with words opens them (RapWordsDialog). */
  const [rapWordsOpen, setRapWordsOpen] = useState<{ section: string; lines: readonly string[] } | undefined>(undefined);
  /** Open: the notes of a note track's clip, or the words of a Rap clip. */
  const openClip = (track: SeqTrack, section: number) => {
    if (track.userAudio?.chopsOf !== undefined) {
      setChopsWindow(track.name);
      return;
    }
    const clip = track.clips.find((c) => c.section === section);
    if (clip?.text) setRapWordsOpen({ section: model!.sections[section]!.name, lines: clip.text });
    else if (hasNotes(track)) openDetail(track, section);
  };

  const detail = dialog?.kind === 'detail' ? dialog : undefined;
  const detailTrack = detail ? model.tracks.find((t) => t.name === detail.track) : undefined;
  /** Whether `track` takes notes drawn one by one (song-schema partTrackRefusal, the rule the edits keep) and the roll
   *  knows where its sound plays them (the track options' octave shift). */
  const drawable = (track: SeqTrack) =>
    viewSong !== undefined && !track.userAudio && partTrackRefusal(viewSong, track.name) === undefined && edits.options.data?.tracks[track.name]?.octaveShift !== undefined;
  // Draw notes here (review 2026-12-14): a section where the track has no clip opens an empty roll; the first note
  // drawn makes the clip.
  const detailClip =
    detail && detailTrack
      ? (detailTrack.clips.find((c) => c.section === detail.section) ??
        (detail.draw && drawable(detailTrack) ? { section: detail.section, startBar: model.sections[detail.section]!.startBar, bars: model.sections[detail.section]!.bars, notes: [] } : undefined))
      : undefined;
  // A melodic part's piano roll (Plan 2 Task 2): its notes as the song writes them (a pattern as the engine resolves
  // it), shown where the sound plays them and edited note by note. A part that cannot be written out note by note (a
  // note walked along the chord, a chord the engine does not know, an arpeggiator) shows the engine's notes
  // read-only, with why.
  const partEdits = (() => {
    if (!detail || !detailTrack || !viewSong || !drawable(detailTrack)) return undefined;
    const section = model.sections[detail.section]!.name;
    const view = editablePart(viewSong, detailTrack.name, section);
    if (view === undefined) return undefined;
    if ('readOnly' in view) return { kind: 'readOnly' as const, readOnly: view.readOnly };
    return { kind: 'notes' as const, octaveShift: edits.options.data!.tracks[detailTrack.name]!.octaveShift!, section, notes: view.notes };
  })();
  const partView = partEdits?.kind === 'notes' ? partEdits : undefined;

  /** Copy part to… on a clip of a track that takes notes; disabled, with why, for a part that cannot be written out as
   *  notes (the brain's copyPart refuses it too). */
  const copyPartItem = (track: SeqTrack, section: number): CopyPartItem | undefined => {
    if (!viewSong || !track.clips.some((c) => c.section === section)) return undefined;
    const view = editablePart(viewSong, track.name, model.sections[section]!.name);
    if (view === undefined) return undefined;
    const onSelect = () => setDialog({ kind: 'copyPart', track: track.name, section });
    return 'readOnly' in view ? { onSelect, disabled: view.readOnly } : { onSelect };
  };
  const newPattern = (track: string) => edits.runShown({ kind: 'newPattern', track }, `New pattern for ${track}`);
  /** A new melody for every section of the clicked section's type ("chorus2" → all choruses). */
  const newMelody = (section: string) => edits.runShown({ kind: 'newMelody', section }, `Writing a new melody for all ${plural(section)}`, activeSong?.id);
  /** Another rhythm bent to the words of every section of the clicked section's type (lyrics written first). */
  const copyMelody = (section: string) =>
    edits.runShown({ kind: 'copyLeadMelody', section }, `Giving the other ${plural(section)} the melody line of ${section}`, activeSong?.id);
  const newRhythm = (section: string) => edits.runShown({ kind: 'newRhythm', section }, `Bending a new rhythm to the words of all ${plural(section)}`, activeSong?.id);
  // The Vocal track's steps (docs/superpowers/specs/2026-11-25-vocal-tasks-design.md): Write melody is an edit; Write
  // lyrics a background task on the song (the Tasks menu shows it; its words go in when playback stops).
  const queryClient = useQueryClient();
  const { data: tasks } = useTasks();
  const [taskError, setTaskError] = useState<string | undefined>(undefined);
  // A task on this song that failed in the last ten minutes is said here (the Tasks menu lists only tasks under way).
  const [dismissedFailures, setDismissedFailures] = useState<ReadonlySet<string>>(new Set());
  const failedTask = tasks?.find(
    (t) => t.songId === activeSong?.id && t.state === 'failed' && t.finishedAt !== undefined && Date.now() - Date.parse(t.finishedAt) < 10 * 60_000 && !dismissedFailures.has(t.id),
  );
  const failedNotice = failedTask ? `${TASK_LABELS[failedTask.kind]} failed: ${failedTask.message ?? 'no reason given'}` : undefined;
  const melodyShown = viewSong ? !vocalMelodyHidden(viewSong) : false;
  const lyricsTask = tasks?.find((t) => t.kind === 'writeLyrics' && t.songId === activeSong?.id && (t.state === 'running' || t.state === 'ready'));
  // Write melody on a song with a melody asks which kinds of section first (owner 2026-11-28: it had overwritten the
  // whole melody); a song without one gets it everywhere.
  // It starts with only the kind of the section right-clicked ticked (owner 2026-12-12); every chorus shares the melody.
  const [choosingMelody, setChoosingMelody] = useState<{ types: string[]; ticked: string[] } | undefined>(undefined);
  const writeMelody = (clicked: number | undefined) => {
    const lead = model?.tracks.find((t) => t.name === LEAD_VOCAL_NAME);
    const sung = (lead?.clips ?? []).filter((c) => c.notes.length > 0).map((c) => model!.sections[c.section]!.name);
    if (melodyShown && sung.length > 0) {
      const types = melodyTypesOf(sung);
      setChoosingMelody({ types, ticked: firstTicked(types, clicked === undefined ? undefined : melodyTypesOf([model!.sections[clicked]!.name])[0]) });
    }
    else edits.runShown({ kind: 'writeMelody' }, 'Writing the melody', activeSong?.id);
  };
  const writeMelodyOf = (types: string[]) => {
    setChoosingMelody(undefined);
    edits.runShown({ kind: 'writeMelody', types }, 'Writing the melody', activeSong?.id);
  };
  /** Re-sings started from the detail view: their lines show grey until the new take is in (owner 2026-12-12). */
  const [pendingResings, setPendingResings] = useState<readonly PendingResing[]>([]);
  const singTask = tasks?.find((t) => t.kind === 'sing' && t.songId === activeSong?.id && t.state === 'running');
  const transcribeTask = tasks?.find((t) => t.kind === 'transcribe' && t.songId === activeSong?.id && (t.state === 'running' || t.state === 'ready'));
  const menu = vocalMenu({
    melodyShown,
    lyricsWritten: viewSong ? lyricsWritten(viewSong) : false,
    hasSungTakes: viewSong ? sungTakes(viewSong).length > 0 : false,
    singTask,
    lyricsTask,
    transcribeTask,
    sungSections: viewSong ? transcribeSections(viewSong).length : 0,
  });
  /** Transcribe melody's dialog, open on the clicked section (if any). */
  const [transcribing, setTranscribing] = useState<{ section: string | undefined } | undefined>(undefined);
  /** Sing and Transcribe melody start on the saved song: unsaved edits are saved first (editor/singing.ts), with the
   *  autosave held until the task has started (a save in flight is waited for; the ids as the saver knows them). */
  /** Check loudness (the Pro bar). */
  const [checkingLoudness, setCheckingLoudness] = useState(false);
  /** The last Check loudness of the open song and the song it measured (its badges grey once the song changes). */
  const [lastCheck, setLastCheck] = useState<{ songId: string; song: Song; result: LoudnessCheckResult } | undefined>(undefined);
  /** Each section's effect on all its tracks (a filter sweep or a fade), for the section menu's tick. */
  const sectionEffects = useMemo(
    () => (viewSong ? Object.fromEntries(viewSong.songStructure.map((x) => [x.name, sectionEffectOf(viewSong, x.name)])) : {}),
    [viewSong],
  );
  const checkBadges = useMemo(() => {
    if (!lastCheck || !activeSong || lastCheck.songId !== activeSong.id || !viewSong) return undefined;
    const verse = verseOf(lastCheck.result.check.againstVerse);
    const text = Object.fromEntries(lastCheck.result.check.againstVerse.map((v) => [v.section, sectionBadge(v, v.section === verse)]));
    const same = (a: Song, b: Song) => a === b || (JSON.stringify(a.arrangement) === JSON.stringify(b.arrangement) && JSON.stringify(a.songStructure) === JSON.stringify(b.songStructure) && JSON.stringify(a.aiArtifacts) === JSON.stringify(b.aiArtifacts) && a.bpm === b.bpm);
    return { text, stale: !same(lastCheck.song, viewSong) };
  }, [lastCheck, activeSong, viewSong]);
  const startOnSavedSong = useStartOnSaved();
  const onSaved = <T,>(start: (songId: string, song: Song) => Promise<T>): Promise<T> => {
    if (!activeSong || !viewSong) throw new Error('No song is open.');
    return startOnSavedSong(start);
  };
  /** The Lyrics window (owner 2026-12-05): opens as Write lyrics starts, and from the Vocal track's menu. */
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const startTask = async (kind: 'writeLyrics', label: string, types?: string[], about?: string) => {
    if (!activeSong || !viewSong) throw new Error('No song is open.');
    setTaskError(undefined);
    try {
      // on the saved song (unsaved edits saved first), like Sing and Rap
      await onSaved((songId, song) => tasksApi.start(kind, songId, song, types, about));
      await queryClient.invalidateQueries({ queryKey: tasksQueryKey });
      setLyricsOpen(true);
    } catch (err) {
      setTaskError(`${label} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  /** Add ACE layer's dialog (open: true), and the song's ACE layer task while it runs (one at a time). */
  const [layering, setLayering] = useState(false);
  /** The band view (owner 2026-11-29): the whole song as the band playing it, full window. */
  const [bandOpen, setBandOpen] = useState(false);
  const bandBeat = usePlayClock(bandOpen && isThisSong && playing ? (currentSeconds / secondsPerBar) * BEATS_PER_BAR : undefined, bpm);
  /** Upload track… / Record track… (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md): the dialog,
   *  with the track it was opened on (the new one is listed after it) and that track's group. */
  const [userTrack, setUserTrack] = useState<{ kind: 'upload' | 'record'; after: string | undefined; group: UserAudioGroup | undefined } | undefined>(undefined);
  /** An uploaded clip being dragged left or right (px so far), or a track being dragged up or down (rows so far). */
  const [clipDrag, setClipDrag] = useState<{ track: string; dx: number } | undefined>(undefined);
  /** A track being dragged: how far its handle is drawn moved (px). */
  const [trackDrag, setTrackDrag] = useState<{ track: string; dy: number } | undefined>(undefined);
  /** An uploaded clip's edge or fade handle being dragged: the window and fades it would have. */
  const [clipEdit, setClipEdit] = useState<{ track: string; startSec: number; offsetSec: number; lengthSec: number; fadeInSec: number; fadeOutSec: number } | undefined>(undefined);
  /** Press on an edge or a fade handle of an uploaded clip: dragging trims it (snapped to 16ths; Shift: freely) or sets
   *  the fade; the edit goes in on release. */
  const beginClipHandle = (e: ReactPointerEvent<HTMLElement>, t: SeqTrack, handle: 'left' | 'right' | 'fadeIn' | 'fadeOut') => {
    const u = t.userAudio;
    if (e.button !== 0 || !u) return;
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const at = (ev: PointerEvent) => {
      const dx = ev.clientX - x0;
      if (handle === 'left' || handle === 'right') {
        const w = trimmedEdge(u, handle, dx, px, secondsPerBar, ev.shiftKey);
        const k = Math.min(1, w.lengthSec / Math.max(1e-9, u.fadeInSec + u.fadeOutSec));
        return { track: t.name, ...w, fadeInSec: u.fadeInSec * k, fadeOutSec: u.fadeOutSec * k };
      }
      const fadeInSec = handle === 'fadeIn' ? fadeFromDrag(u.fadeInSec, dx, px, secondsPerBar, u.lengthSec - u.fadeOutSec) : u.fadeInSec;
      const fadeOutSec = handle === 'fadeOut' ? fadeFromDrag(u.fadeOutSec, -dx, px, secondsPerBar, u.lengthSec - u.fadeInSec) : u.fadeOutSec;
      return { track: t.name, startSec: u.startSec, offsetSec: u.offsetSec, lengthSec: u.lengthSec, fadeInSec, fadeOutSec };
    };
    const move = (ev: PointerEvent) => setClipEdit(at(ev));
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setClipEdit(undefined);
      if (Math.abs(ev.clientX - x0) < 2) return;
      const w = at(ev);
      if (handle === 'left' || handle === 'right') {
        edits.runShown({ kind: 'trimUserAudio', track: t.name, startSec: w.startSec, offsetSec: w.offsetSec, lengthSec: w.lengthSec }, `Trimming ${t.name}`);
      } else edits.runShown({ kind: 'setUserAudioFades', track: t.name, fadeInSec: w.fadeInSec, fadeOutSec: w.fadeOutSec }, `Fading ${t.name}`);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  /** Press on an uploaded clip: dragging moves it (snapped to 16ths; Shift: freely); a press that doesn't move is a click. */
  const beginClipDrag = (e: ReactPointerEvent<HTMLElement>, t: SeqTrack) => {
    if (e.button !== 0 || !t.userAudio) return;
    e.stopPropagation();
    const x0 = e.clientX;
    const startSec = t.userAudio.startSec;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 4) return;
      moved = true;
      setClipDrag({ track: t.name, dx: ev.clientX - x0 });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setClipDrag(undefined);
      if (!moved) return;
      const to = nudgedStart(startSec, ev.clientX - x0, px, secondsPerBar, ev.shiftKey);
      if (to !== startSec) edits.runShown({ kind: 'moveUserAudio', track: t.name, startSec: to }, `Moving ${t.name}`);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  /** Press on a track's handle: dragging moves the track up or down the list (only the order changes). */
  const beginTrackDrag = (e: ReactPointerEvent<HTMLElement>, t: SeqTrack) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const y0 = e.clientY;
    // Rows differ in height (the Vocal row with its send strip): where each starts, as drawn now.
    const tops = rowTops(model.tracks.map(rowHeightOf));
    const names = model.tracks.map((x) => x.name);
    const from = names.indexOf(t.name);
    const targetOf = (ev: PointerEvent) => dragTargetIndex(tops, from, ev.clientY - y0);
    const move = (ev: PointerEvent) => setTrackDrag({ track: t.name, dy: tops[targetOf(ev)]! - tops[from]! });
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setTrackDrag(undefined);
      const target = targetOf(ev);
      if (target === from) return;
      edits.runShown({ kind: 'setTrackOrder', order: reordered(names, t.name, target) }, `Moving ${t.name}`);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  /** Delete… (the key or the track menu): the track, and the section whose clip can go on its own. */
  const [deleting, setDeleting] = useState<{ track: string; section: string | undefined } | undefined>(undefined);
  /** Clean up… on an uploaded track. */
  const [cleaning, setCleaning] = useState<{ track: string; vocal: boolean } | undefined>(undefined);
  /** The section of a track's clip that can be deleted on its own: one it has a clip in (an uploaded track is one clip). */
  const clipSectionOf = (track: SeqTrack, section: number | undefined): string | undefined =>
    section === undefined || track.userAudio || !track.clips.some((c) => c.section === section) ? undefined : model.sections[section]!.name;
  const startCleanUp = async (track: string, steps: { separate: boolean; dereverb: boolean; chain: boolean }) => {
    setCleaning(undefined);
    setTaskError(undefined);
    try {
      await onSaved((songId, song) => tasksApi.startCleanTrack(songId, song, { track, ...steps }));
      await queryClient.invalidateQueries({ queryKey: tasksQueryKey });
    } catch (err) {
      setTaskError(`Clean up failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  deleteKey.current = () => {
    const t = model.tracks.find((x) => x.name === selectedTrack);
    if (!t) return;
    const si = model.sections.findIndex((x) => x.name === activeSegment);
    setDeleting({ track: t.name, section: clipSectionOf(t, si >= 0 ? si : undefined) });
  };
  /** An uploaded vocal waiting to be transcribed once it is in the working song. */
  const [toTranscribe, setToTranscribe] = useState<string | undefined>(undefined);
  /** The group bus a track plays through (the engine's resolved mix), when it is one an upload can use. */
  const groupOf = (track: string): UserAudioGroup | undefined => {
    const bus = mix?.lanes.find((l) => l.track === track)?.fxGroup;
    return bus !== undefined && (USER_AUDIO_GROUPS as readonly string[]).includes(bus) ? (bus as UserAudioGroup) : undefined;
  };
  /** An empty song (no generated tracks): only uploaded and recorded tracks can be added. */
  const emptySong = viewSong ? isEmptySong(viewSong) : false;
  const openUserTrack = (kind: 'upload' | 'record', after: string | undefined) => setUserTrack({ kind, after, group: after === undefined ? undefined : groupOf(after) });
  const secondsOfSection = (name: string) => {
    const sec = model.sections.find((x) => x.name === name);
    if (!sec) throw new Error(`The song has no section "${name}"`);
    return sec.startBar * secondsPerBar;
  };
  const recordUserTrack = (o: { section: string; countIn: boolean; click: boolean }) => {
    if (!viewSong || !liveKey) throw new Error('No song is open.');
    const key = liveKey;
    return startTrackRecording({
      startSec: secondsOfSection(o.section),
      bpm: viewSong.bpm,
      countIn: o.countIn,
      click: o.click,
      play: async (sec) => {
        await livePlayer.play(key, fetchPayload);
        livePlayer.seek(sec);
      },
      pause: () => void livePlayer.pause(),
    });
  };
  const previewUserTrack = (o: { take: Blob; section: string; onEnded(): void }) => {
    if (!liveKey) throw new Error('No song is open.');
    const key = liveKey;
    return playTakeWithSong({
      take: o.take,
      startSec: secondsOfSection(o.section),
      play: async (sec) => {
        await livePlayer.play(key, fetchPayload);
        livePlayer.seek(sec);
      },
      pause: () => void livePlayer.pause(),
      onEnded: o.onEnded,
    });
  };
  const addUserTrack = async (audio: Blob, choice: UserTrackChoice) => {
    if (!viewSong || !userTrack) throw new Error('No song is open.');
    const up = await uploadTrackAudio(audio, choice.group);
    const op = {
      kind: 'addUserAudio' as const,
      track: choice.name,
      group: choice.group,
      startSec: secondsOfSection(choice.section),
      ...up,
      ...(userTrack.after !== undefined ? { after: userTrack.after, order: model.tracks.map((t) => t.name) } : {}),
    };
    const { song } = await tracksApi.edit(viewSong, op);
    await edits.runSongEdit(`Adding ${choice.name}`, async () => song);
    setUserTrack(undefined);
    if (choice.group === 'vocals') setToTranscribe(choice.name);
  };
  // An uploaded vocal is transcribed on the saved song once it is in the working song.
  useEffect(() => {
    if (!toTranscribe || !viewSong || !userAudioTracks(viewSong).some((a) => a.attachedTo.instrument === toTranscribe)) return;
    const track = toTranscribe;
    setToTranscribe(undefined);
    void (async () => {
      try {
        await onSaved((songId, song) => tasksApi.startTranscribeTrack(songId, song, track));
        await queryClient.invalidateQueries({ queryKey: tasksQueryKey });
      } catch (err) {
        setTaskError(`Writing out the notes of ${track} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    })();
  }, [toTranscribe, viewSong]);
  const aceTask = tasks?.find((t) => t.kind === 'aceLayer' && t.songId === activeSong?.id && t.state === 'running');
  const addAceLayer = async (instrument: AceInstrument, words: string, bars: { startBar: number; endBar: number } | undefined, kinds: string[] | undefined, hears: string[]) => {
    setLayering(false);
    setTaskError(undefined);
    try {
      await onSaved((songId, song) => tasksApi.startAceLayer(songId, song, instrument, words, bars, kinds, hears));
      await queryClient.invalidateQueries({ queryKey: tasksQueryKey });
    } catch (err) {
      setTaskError(`Add AI track failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  const aceLayerItem: AceLayerItem = { disabled: Boolean(aceTask), onSelect: () => setLayering(true) };
  /** Ad-libs sung by SoulX (docs/superpowers/specs/2026-12-13-soulx-adlibs-design.md): Add / Edit ad-libs… writes
   *  them on the Ad-libs lane (one undo) and then sings them; Sing ad-libs again when a take is missing or stale. */
  const [adlibbing, setAdlibbing] = useState(false);
  const adlibStored = viewSong ? adlibsOf(viewSong) : undefined;
  const adlibTask = tasks?.find((t) => t.kind === 'adlibs' && t.songId === activeSong?.id && (t.state === 'running' || t.state === 'ready'));
  const adlibSections = useMemo(
    // the sections the lead sings in (its lane has notes there)
    () => (viewSong ? viewSong.songStructure.map((x) => x.name).filter((n) => (viewSong.arrangement[n]?.overrides?.['Vocal']?.bars ?? []).some((b) => Object.keys(b.notes ?? {}).length > 0)) : []),
    [viewSong],
  );
  const leadSingers = useMemo(
    () => [...new Set((viewSong?.aiArtifacts ?? []).flatMap((a) => (a.attachedTo.scope === 'segment' && a.attachedTo.instrument === 'Vocal' && typeof a.singerId === 'string' ? [a.singerId] : [])))],
    [viewSong],
  );
  const singAdlibs = async () => {
    setTaskError(undefined);
    try {
      await onSaved((songId, song) => tasksApi.startSingAdlibs(songId, song));
      await queryClient.invalidateQueries({ queryKey: tasksQueryKey });
    } catch (err) {
      setTaskError(`Sing ad-libs failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  // Apply writes the ad-libs, then sings them once the editor shows them (the save starts from the page as rendered).
  // It waits for the written lanes themselves: the same settings sung again are already on the page before the rewrite.
  const [pendingAdlibs, setPendingAdlibs] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!pendingAdlibs || !viewSong) return;
    if (adlibLanes(viewSong) !== pendingAdlibs) return;
    setPendingAdlibs(undefined);
    void singAdlibs();
    // singAdlibs reads the page as rendered; the effect runs once the written ad-libs are shown
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAdlibs, viewSong]);
  const applyAdlibsDialog = (settings: AdlibsSettings) => {
    let written: string | undefined;
    setAdlibbing(false);
    setTaskError(undefined);
    void applyAdlibs(settings, {
      write: async (s) => {
        let answer: { empty: readonly string[] } | undefined;
        await edits.runSongEdit('Writing the ad-libs', async (song) => {
          const r = await tracksApi.edit(song, { kind: 'setAdlibs', settings: s });
          if (r.empty === undefined) throw new Error('the ad-libs edit answered without its empty sections');
          answer = { empty: r.empty };
          written = adlibLanes(r.song);
          return r.song;
        });
        if (answer === undefined) throw new Error('the ad-libs could not be written');
        return answer;
      },
      sing: async () => {
        if (written === undefined) throw new Error('the ad-libs were not written');
        setPendingAdlibs(written);
      },
    })
      .then(({ empty }) => {
        if (empty.length > 0) setTaskError(`No ad-lib fitted in ${empty.join(', ')}: the others are being sung.`);
      })
      .catch((err: unknown) => setTaskError(`Ad-libs failed: ${err instanceof Error ? err.message : String(err)}`));
  };
  /** A section's vocal chops cut by the brain with `options` and put on its chops track, replacing `changing` (the old
   *  chops track) in the same edit, so one undo brings the old ones back. */
  const cutChops = (name: string, options: ChopOptions, withSinging: boolean, changing: string | undefined, label: string): Promise<void> =>
    edits.runSongEdit(label, async (song) => {
      const { chops: chopList, ...chops } = await makeSectionChops(song, name, options);
      const base = changing !== undefined ? (await tracksApi.edit(song, { kind: 'deleteUserAudio', track: changing })).song : song;
      return (await tracksApi.edit(base, { kind: 'addSectionChops', section: name, ...chops, chopList, ...(withSinging ? { withSinging } : {}), options })).song;
    });
  /** A track turned into another kind of instrument (owner 2026-12-13): a new track of that kind with `soundId` in the
   *  sections the old one plays, put where the old one was in the list; the old one removed. One undo. */
  const replaceTrackKind = (track: string, family: InstrumentFamily, soundId: string, name: string): Promise<void> => {
    const old = model.tracks.find((t) => t.name === track);
    if (!old) throw new Error(`The song has no track "${track}"`);
    const segments = [...new Set(old.clips.map((c) => model.sections[c.section]!.name))];
    if (segments.length === 0) throw new Error(`${track} plays in no section`);
    const order = model.tracks.map((t) => t.name);
    return edits.runSongEdit(`Turning ${track} into ${name}`, async (song) => {
      const added = await tracksApi.edit(song, { kind: 'addTrack', family, segments, soundId });
      const without = applyCommand(initEditState(added.song), { kind: 'removeTrack', track }).working;
      const newTracks = without.instrumentDefinitions.map((d) => d.name).filter((n) => !order.includes(n));
      const placed = order.flatMap((n) => (n === track ? newTracks : [n]));
      return (await tracksApi.edit(without, { kind: 'setTrackOrder', order: placed })).song;
    });
  };
  /** The vocal chops window (double-click a chops clip; owner 2026-12-13), by its track. */
  /** Chops muted, unmuted or deleted (owner 2026-12-13): the section's chops cut again without them. */
  const changeChops = (section: string, keys: readonly string[], action: ChopAction): Promise<void> => {
    const stored = viewSong ? sectionChopsOf(viewSong, section) : undefined;
    if (stored?.options === undefined) throw new Error(`The vocal chops of ${section} have no options to cut them again with`);
    const verb: Record<ChopAction, string> = { mute: 'Muting', unmute: 'Unmuting', delete: 'Deleting', overlap: 'Running into the next word:', clean: 'Cutting clean:' };
    return cutChops(section, chopEdit(stored.options, keys, action), stored.withSinging, stored.track, `${verb[action]} ${keys.length === 1 ? 'a chop' : `${keys.length} chops`} in ${section}`);
  };
  /** Delete on the Ad-libs track removes the ad-libs (settings and sung takes too); false for any other track. */
  const deleteAdlibs = (track: string, sections?: readonly string[]): boolean => {
    const op = adlibsDeleteOp(track, sections);
    if (op === undefined) return false;
    void edits.runSongEdit('Removing the ad-libs', async (song) => (await tracksApi.edit(song, op)).song);
    return true;
  };
  const adlibItems: (AceLayerItem & { label: string; hint: string })[] = adlibsMenu({
    has: adlibStored !== undefined,
    sections: adlibStored?.sections.filter((x) => viewSong?.arrangement[x]?.overrides?.[ADLIBS_TRACK] !== undefined) ?? [],
    sung: new Set((viewSong?.aiArtifacts ?? []).flatMap((a) => (a.attachedTo.scope === 'segment' && a.attachedTo.instrument === ADLIBS_TRACK ? [a.attachedTo.segment] : []))),
    stale: stale.data ?? new Set(),
  }).map((i) => ({
    label: i.label,
    disabled: i.action !== 'remove' && adlibTask !== undefined,
    hint: i.action !== 'remove' && adlibTask !== undefined ? (adlibTask.state === 'running' ? 'being sung' : 'sung, being put in') : '',
    onSelect: () => {
      if (i.action === 'open') setAdlibbing(true);
      // rewritten first (the same settings and take), so notes made before a lead change fit the lead as it is now
      else if (i.action === 'sing') applyAdlibsDialog(adlibStored!);
      else void edits.runSongEdit('Removing the ad-libs', async (song) => (await tracksApi.edit(song, { kind: 'removeAdlibs' })).song);
    },
  }));
  /** Rap like singing (docs/superpowers/specs/2026-11-28-rap-like-singing-design.md): Write rap lyrics… writes the
   *  chosen sections' words into the song; Rap… raps the chosen sections with their words onto the "Rap" track. */
  const [writingRap, setWritingRap] = useState(false);
  const [rapping, setRapping] = useState(false);
  const rapLyricsTask = tasks?.find((t) => t.kind === 'writeRapLyrics' && t.songId === activeSong?.id && (t.state === 'running' || t.state === 'ready'));
  const rapItems: RapItems = {
    write: {
      label: 'Write rap lyrics…',
      disabled: Boolean(rapLyricsTask),
      hint: rapLyricsTask ? (rapLyricsTask.state === 'running' ? 'being written' : 'written, being put in') : '',
      onSelect: () => setWritingRap(true),
    },
    rap: {
      label: 'Rap…',
      disabled: Boolean(aceTask) || Boolean(rapLyricsTask),
      hint: aceTask ? 'an AI track is being made' : rapLyricsTask ? 'the rap lyrics are being written' : '',
      onSelect: () => setRapping(true),
    },
  };
  const writeRapLyrics = async (style: string, chosen: string[]) => {
    if (!activeSong || !viewSong) throw new Error('No song is open.');
    setWritingRap(false);
    setTaskError(undefined);
    try {
      // On the saved song (unsaved edits saved first), like Sing and Rap: its sections are the project's.
      await onSaved((songId, song) => tasksApi.startWriteRapLyrics(songId, song, style, chosen));
      await queryClient.invalidateQueries({ queryKey: tasksQueryKey });
    } catch (err) {
      setTaskError(`Write rap lyrics failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  const addRap = async (style: string, chosen: string[], words: Record<string, string>) => {
    setRapping(false);
    setTaskError(undefined);
    try {
      await onSaved((songId, song) => tasksApi.startRap(songId, song, style, chosen, words));
      await queryClient.invalidateQueries({ queryKey: tasksQueryKey });
    } catch (err) {
      setTaskError(`Rap failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  /** Add vocal FX (docs/superpowers/specs/2026-11-29-vocal-fx-design.md): a background task on the saved song, and its
   *  list (Vocal FX…), which opens by itself once the task's result has gone into this song. */
  const [vocalFxOpen, setVocalFxOpen] = useState(false);
  /** The effect clicked on the timeline (Pro mode): its row is highlighted in the list. */
  const [vocalFxFocus, setVocalFxFocus] = useState<string | undefined>(undefined);
  const openVocalFx = (focusId: string | undefined) => {
    setVocalFxFocus(focusId);
    setVocalFxOpen(true);
  };
  const vocalFxTask = tasks?.find((t) => t.kind === 'vocalFx' && t.songId === activeSong?.id && (t.state === 'running' || t.state === 'ready'));
  const vocalFxItems = vocalFxMenu({
    genre: viewSong?.genre,
    freshLeadTake: viewSong !== undefined && stale.data !== undefined && hasFreshLeadTake(viewSong, stale.data),
    hasVocalFx: viewSong?.aiArtifacts.some((a) => a.kind === 'vocal-fx') ?? false,
    task: vocalFxTask,
  });
  const addVocalFx = async () => {
    setTaskError(undefined);
    try {
      await onSaved((songId, song) => tasksApi.startVocalFx(songId, song));
      await queryClient.invalidateQueries({ queryKey: tasksQueryKey });
    } catch (err) {
      setTaskError(`Add vocal FX failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  /** Add vocal FX on exactly these moments (owner 2026-11-29: the piano roll's Add vocal effect, Approve in every
   *  Chorus, an older effect approved): they arrive approved, added beside the song's effects. Errors go to the caller. */
  const startPlace = async (place: readonly PlaceMoment[]) => {
    await onSaved((songId, song) => tasksApi.startVocalFx(songId, song, place));
    await queryClient.invalidateQueries({ queryKey: tasksQueryKey });
  };
  /** The song's sung lines for the piano roll's Add vocal effect menu, or why there are none (a sung note without a
   *  word: linesOf says which). */
  const sungLines = useMemo((): { lines: Line[] } | { error: string } | undefined => {
    if (!viewSong) return undefined;
    try {
      return { lines: linesOf(viewSong) };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }, [viewSong]);
  const justApplied = useJustApplied();
  useEffect(() => {
    if (activeSong && takeJustApplied('vocalFx', activeSong.id)) openVocalFx(undefined);
  }, [justApplied, activeSong]);
  /** "▶ in song": the song plays from `sec`. */
  const playFrom = (sec: number) => {
    if (!liveKey) throw new Error('No song is open.');
    const key = liveKey;
    void (async () => {
      await livePlayer.play(key, fetchPayload);
      livePlayer.seek(sec);
    })().catch((err: unknown) => setTaskError(`Could not play the song: ${err instanceof Error ? err.message : String(err)}`));
  };
  /** Right-click a clip with takes: Mute clip / Unmute clip (every take of the track in that section). */
  const sectionNames = model.sections.map((s) => s.name);
  /** The sections (by name) `track` has a clip in. */
  const clipSections = (track: SeqTrack): Set<string> => new Set(track.clips.map((c) => model.sections[c.section]!.name));
  /** Add <track> here (owner 2026-12-13): a generated track put into a section where it is silent, here or in every
   *  silent section of the kind, with its own pattern and sound. */
  const addHere = (track: SeqTrack, section: number) => {
    const name = model.sections[section]!.name;
    const has = clipSections(track);
    const scope = scopeChoice(sectionNames, name, (n) => !has.has(n));
    const apply = (segments: readonly string[]) => {
      setScopeAsk(undefined);
      edits.runShown({ kind: 'addClip', track: track.name, segments }, `Adding ${track.name} to ${segments.join(', ')}`, activeSong?.id);
    };
    if (scope.all) setScopeAsk({ title: `Add ${track.name}`, description: `${track.name} plays its own pattern there. In which sections?`, scope, onPick: apply });
    else apply([name]);
  };
  /** Mute clip / Unmute clip on any track (owner 2026-12-13): a section with sung or recorded takes mutes its takes; a
   *  generated track's clip is muted in the song (mutes). Here or in every section of its kind with a clip of the same
   *  sort; the clicked clip says whether they are muted or unmuted. */
  const clipMute = (track: SeqTrack, section: number): ClipMute | undefined => {
    if (!viewSong) return undefined;
    const name = model?.sections[section]?.name;
    const clip = track.clips.find((c) => c.section === section);
    if (!name || !clip) return undefined;
    const withTakes = (n: string) => clipTakes(viewSong, track.name, n).length > 0;
    const takes = withTakes(name);
    if (!takes && (track.userAudio || track.audioOnly)) return undefined;
    const muted = clip.muted === true;
    const has = clipSections(track);
    const scope = scopeChoice(sectionNames, name, (n) => has.has(n) && withTakes(n) === takes);
    const verb = muted ? 'Unmute' : 'Mute';
    const apply = (segments: readonly string[]) => {
      setScopeAsk(undefined);
      const label = `${muted ? 'Unmuting' : 'Muting'} ${track.name} in ${segments.join(', ')}`;
      if (takes) void edits.runAndSave(segments.map((segment) => ({ kind: 'setTakesMuted' as const, track: track.name, segment, muted: !muted })), label).catch(() => undefined);
      else applyEdit({ kind: 'setClipsMuted', track: track.name, segments: [...segments], muted: !muted });
    };
    return {
      muted,
      onToggle: () =>
        scope.all
          ? setScopeAsk({ title: `${verb} clip`, description: `${verb} ${track.name} in which sections?`, scope, onPick: apply })
          : apply([name]),
    };
  };
  /** Vocal chops on the lead's sung section (owner 2026-12-13): Turn into vocal chops (they replace its singing) or Add
   *  vocal chops (under it); the brain cuts them from the section's own take onto a track of their own. A section with
   *  chops: Chops only / Chops and singing, and Remove vocal chops (deletes that track). */
  const sectionChops = (track: SeqTrack, section: number): SectionChopsItem[] => {
    if (!viewSong || track.name !== LEAD_VOCAL_NAME) return [];
    const name = model?.sections[section]?.name;
    const clip = track.clips.find((c) => c.section === section);
    if (!name || !clip || clipTakes(viewSong, track.name, name).length === 0) return [];
    const has = sectionChopsOf(viewSong, name);
    if (has) {
      const mode = (withSinging: boolean): SectionChopsItem => ({
        label: withSinging ? 'Chops and singing' : 'Chops only',
        hint: has.withSinging === withSinging ? 'now' : '',
        disabled: has.withSinging === withSinging,
        onSelect: () => edits.runShown({ kind: 'setChopsWithSinging', section: name, withSinging }, withSinging ? `Singing ${name} over its chops` : `${name}: chops only`, activeSong?.id),
      });
      return [
        { label: 'Edit vocal chops…', hint: 'words, riff, sound', onSelect: () => setChopsAsk({ section: name, place: has.withSinging ? 'under' : 'replace', changing: has.track, ...(has.options ? { made: has.options } : {}) }) },
        mode(false),
        mode(true),
        { label: 'Remove vocal chops', hint: '', onSelect: () => edits.runShown({ kind: 'deleteUserAudio', track: has.track }, `Removing the vocal chops of ${name}`, activeSong?.id) },
      ];
    }
    const why = clip.stale ? 'sing it again first: it changed' : clip.muted ? 'unmute it first' : undefined;
    const make = (withSinging: boolean): SectionChopsItem => ({
      label: withSinging ? 'Add vocal chops' : 'Turn into vocal chops',
      hint: why ?? (withSinging ? 'under its singing' : 'replaces its singing'),
      disabled: why !== undefined,
      onSelect: () => setChopsAsk({ section: name, place: withSinging ? 'under' : 'replace' }),
    });
    return [make(false), make(true)];
  };
  const selectionMenu: SelectionActions = { ...selectionBase, aceLayer: aceLayerItem };
  // Write lyrics asks which kinds of section first (owner 2026-11-28: it had rewritten every section's words).
  // It starts with only the kind of the section right-clicked ticked (owner 2026-12-12: to be selective in rewriting).
  const [choosingLyrics, setChoosingLyrics] = useState<{ types: string[]; ticked: string[] } | undefined>(undefined);
  const writeLyrics = (clicked: number | undefined) => {
    const lead = model?.tracks.find((t) => t.name === LEAD_VOCAL_NAME);
    const sung = (lead?.clips ?? []).filter((c) => c.notes.length > 0).map((c) => model!.sections[c.section]!.name);
    if (sung.length === 0) return startTask('writeLyrics', 'Write lyrics');
    const types = lyricsPartsOf(sung);
    setChoosingLyrics({ types, ticked: firstTicked(types, clicked === undefined ? undefined : lyricsPartOf(model!.sections[clicked]!.name)) });
    return Promise.resolve();
  };
  const writeLyricsOf = (types: string[], about: string | undefined) => {
    setChoosingLyrics(undefined);
    void startTask('writeLyrics', 'Write lyrics', types, about);
  };
  /** Sing asks which singer first (SingerDialog), preselecting the one this song last sang with. */
  const [choosingSinger, setChoosingSinger] = useState(false);
  const lastSinger = tasks?.filter((t) => t.kind === 'sing' && t.songId === activeSong?.id && t.singerId).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]?.singerId;
  const sing = () => setChoosingSinger(true);
  const startSing = async (singerId: string, sections: string[]) => {
    setChoosingSinger(false);
    setTaskError(undefined);
    try {
      await onSaved((songId, song) => tasksApi.startSing(songId, song, singerId, sections));
      await queryClient.invalidateQueries({ queryKey: tasksQueryKey });
    } catch (err) {
      setTaskError(`Sing failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  const transcribe = async (section: string, file: File, hasBacking: boolean) => {
    if (!activeSong || !viewSong) throw new Error('No song is open.');
    setTranscribing(undefined);
    setTaskError(undefined);
    try {
      const data = bytesToBase64(new Uint8Array(await file.arrayBuffer()));
      await onSaved((songId, song) => tasksApi.startTranscribe(songId, song, section, { name: file.name, type: file.type, data }, hasBacking));
      await queryClient.invalidateQueries({ queryKey: tasksQueryKey });
    } catch (err) {
      setTaskError(`Transcribe melody failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div ref={rootRef} className="flex h-full flex-col text-white">
      <div className="flex shrink-0 items-center gap-2 border-b border-line/50 px-4 py-2 text-[13px]">
        <span className="mr-2 text-white/55">
          {model.tracks.length} tracks · {model.totalBars} bars · {Math.floor((model.totalBars * secondsPerBar) / 60)}:
          {String(Math.round(model.totalBars * secondsPerBar) % 60).padStart(2, '0')}
        </span>
        {range ? (
          <span className="mr-2 font-mono text-[12px] text-sky-300/90" title="Loop range (bars|beats)">
            Range {fmtBar(range.start)} – {fmtBar(range.end)}
          </span>
        ) : null}
        {edits.busy ? (
          <span className="flex items-center gap-2 text-white/70" role="status">
            <span className="h-2 w-2 animate-pulse rounded-full bg-white/60" aria-hidden="true" />
            {edits.busy}…
          </span>
        ) : editor?.lastError ? (
          <span className="text-err" role="alert">{editor.lastError}</span>
        ) : taskError || failedNotice || stale.error ? (
          <span className="flex items-center gap-2 text-err" role="alert">
            {taskError ?? failedNotice ?? `Could not check the sung takes: ${stale.error instanceof Error ? stale.error.message : String(stale.error)}`}
            <button
              type="button"
              onClick={() => {
                if (taskError) setTaskError(undefined);
                else if (failedTask) setDismissedFailures(new Set([...dismissedFailures, failedTask.id]));
              }}
              className="text-white/60 hover:text-white"
              aria-label="Dismiss"
            >
              ✕
            </button>
          </span>
        ) : edits.error ? (
          <span className="flex items-center gap-2 text-err" role="alert">
            {edits.error}
            <button type="button" onClick={edits.clearError} className="text-white/60 hover:text-white" aria-label="Dismiss">
              ✕
            </button>
          </span>
        ) : meters && !meters.done ? (
          <span className="text-white/45" role="status">
            Measuring track levels {Math.round((meters.doneBins / Math.max(1, meters.binCount)) * 100)}%
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => setBandOpen(true)}
            disabled={!viewSong}
            title="The whole band playing: the lead's melody on the piano with its words, the drums, the guitar and the bass"
            className="mr-2 h-8 rounded-full border border-white/30 px-3.5 text-[13px] font-semibold text-white hover:border-white/60 disabled:opacity-40"
          >
            Band view
          </button>
          <AddTrackMenu
            onMidi={() => setDialog({ kind: 'add', sections: model.sections.map((s) => s.name) })}
            onUserTrack={(kind) => openUserTrack(kind, undefined)}
            onBringIn={() => setDialog({ kind: 'bringIn' })}
            producer="add-track"
            noMidi={emptySong}
            ai={aceLayerItem}
            disabled={!edits.options.data || Boolean(edits.busy)}
            className="mr-3 h-8 rounded-full border border-white/30 px-3.5 text-[13px] font-semibold text-white hover:border-white/60 disabled:opacity-40"
          />
          <span className="mr-1 text-[12px] text-white/55">Width</span>
          <ToolButton onClick={() => zoom(1 / 1.5)} label="Zoom out">−</ToolButton>
          <ToolButton onClick={() => zoom(1.5)} label="Zoom in">+</ToolButton>
          <span className="ml-2 mr-1 text-[12px] text-white/55">Height</span>
          <ToolButton onClick={() => setVZoom((z) => Math.max(0.5, z / 1.25))} label="Tracks lower">−</ToolButton>
          <ToolButton onClick={() => setVZoom((z) => Math.min(4, z * 1.25))} label="Tracks taller">+</ToolButton>
          <ToolButton
            onClick={() => {
              fit();
              setVZoom(1);
            }}
            label="Fit the whole song and every track to the window"
          >
            Fit
          </ToolButton>
          <label className="ml-3 flex cursor-pointer items-center gap-2 text-white/70">
            <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} className="accent-[#ff0000]" />
            Follow playhead (F)
          </label>
          <button
            type="button"
            onClick={toggleMixer}
            aria-pressed={mixerOpen}
            title="Show or hide the mixer (X). Shift+X: tracks or mixer full view"
            className={`ml-3 h-8 rounded-[5px] border border-black/60 px-3 text-[12px] font-semibold ${mixerOpen ? 'bg-[#4a4c53] text-white' : 'bg-[#2b2c31] text-[#c4c5cb] hover:text-white'}`}
          >
            Mixer
          </button>
        </div>
      </div>

      <div ref={scrollerRef} className="relative min-h-0 flex-1 overflow-auto bg-[#18191c]">
        <div ref={contentRef} className="relative" style={{ width: HEADER_W + width, minHeight: '100%' }}>
          {/* Ruler. */}
          <div className="sticky top-0 z-30 bg-[#1b1c1f]" style={{ height: RULER_H + CHORD_H }}>
          <div className="flex" style={{ height: RULER_H }}>
            {artUrl ? (
              // The song's artwork in Casperaki's colours (as its cover on the Songs page); the rows' names on hover.
              <div
                className="ck-duotone sticky left-0 z-40 shrink-0 overflow-hidden border-b border-r border-line/60"
                style={{ width: HEADER_W }}
                title="Sections · Bars|beats · Min:sec · Loop (drag)"
              >
                <img src={artUrl} alt="" className="h-full w-full object-cover" />
              </div>
            ) : (
              <div
                className="sticky left-0 z-40 flex shrink-0 flex-col border-b border-r border-line/60 bg-[#1b1c1f] px-3 text-[10px] text-white/40"
                style={{ width: HEADER_W }}
              >
                <span style={{ height: MARKERS_H, lineHeight: `${MARKERS_H}px` }}>Sections</span>
                <span style={{ height: BARS_H, lineHeight: `${BARS_H}px` }}>Bars|beats</span>
                <span style={{ height: TIME_H, lineHeight: `${TIME_H}px` }}>Min:sec</span>
                <span className="text-sky-300/70" style={{ height: LOOP_H, lineHeight: `${LOOP_H}px` }}>Loop (drag)</span>
              </div>
            )}
            <SelectionMenu selection={range ? selectionMenu : undefined}>
            <div className="border-b border-line/60">
              <Ruler
                model={model}
                px={px}
                secondsPerBar={secondsPerBar}
                activeSegment={activeSegment}
                range={range}
                looping={live.looping}
                onSeekBar={(bar) => seek(bar * secondsPerBar)}
                onSelectSection={setActiveSegment}
                onRangeChange={setRange}
                onMoveSection={(name, targetIndex) => applyEdit({ kind: 'moveSegment', segmentName: name, targetIndex })}
                {...(checkBadges ? { badges: checkBadges } : {})}
                sectionEffects={sectionEffects}
                onSectionEffect={(name, effect) => applyEdit({ kind: 'setSectionEffect', segments: [name], effect })}
                onSectionAction={(action, name, index) => {
                  const sec = model.sections[index]!;
                  if (action === 'play') playSection(sec);
                  else if (action === 'loop') loopSection(sec);
                  else if (action === 'rename') setSectionDialog({ kind: 'rename', name });
                  else if (action === 'transitions') setSectionDialog({ kind: 'transitions', name });
                  else if (action === 'duplicate') applyEdit({ kind: 'duplicateSegment', segmentName: name });
                  else if (action === 'addBar') applyEdit({ kind: 'changeBarCount', segmentName: name, delta: 1 });
                  else if (action === 'removeBar') applyEdit({ kind: 'changeBarCount', segmentName: name, delta: -1 });
                  else if (action === 'delete') applyEdit({ kind: 'deleteSegment', segmentName: name });
                  else setSectionDialog({ kind: 'add', index: action === 'addBefore' ? index : index + 1, where: `${action === 'addBefore' ? 'Before' : 'After'} ${name}` });
                }}
              />
            </div>
            </SelectionMenu>
            {isThisSong && playheadX >= HEADER_W ? (
              <span
                className="pointer-events-none absolute top-[22px] z-[35] h-0 w-0 -translate-x-1/2 border-x-[6px] border-t-[8px] border-x-transparent border-t-accent"
                style={{ left: playheadX + 0.5 }}
                aria-hidden="true"
              />
            ) : null}
          </div>
          {/* Chords, under the ruler and sticky with it. */}
          <div className="flex border-b border-line/60" style={{ height: CHORD_H }}>
            <div
              className="sticky left-0 z-40 flex shrink-0 items-center border-r border-line/60 bg-[#1b1c1f] px-3 text-[10px] text-white/40"
              style={{ width: HEADER_W }}
            >
              Chords
            </div>
            <ChordLane
              model={model}
              px={px}
              playheadBar={isThisSong ? playheadBar : undefined}
              onSeekBar={(bar) => seek(bar * secondsPerBar)}
              onRangeChange={setRange}
            />
          </div>
          </div>

          {/* The selection across the tracks (drag its edges to adjust). */}
          {range ? (
            <SelectionOverlay
              range={range}
              pxPerUnit={px}
              total={model.totalBars}
              offsetPx={HEADER_W}
              top={RULER_H + CHORD_H}
              looping={live.looping}
              originX={() => contentRef.current!.getBoundingClientRect().left + HEADER_W}
              onChange={setRange}
            />
          ) : null}

          {model.tracks.map((t, i) => (
            <TrackMenu
              key={t.name}
              track={t}
              section={menuAt?.track === t.name ? menuAt.section : undefined}
              emptySection={menuAt?.track === t.name ? menuAt.empty : undefined}
              onAddHere={editable(t.name) && !t.userAudio ? (s) => addHere(t, s) : undefined}
              onDrawHere={drawable(t) ? (s) => setDialog({ kind: 'detail', track: t.name, section: s, draw: true }) : undefined}
              copyPart={drawable(t) ? (s) => copyPartItem(t, s) : undefined}
              drums={t.isDrums && editable(t.name) ? { onPattern: (s) => setDrumAsk({ kind: 'pattern', section: model.sections[s]!.name }), onFill: (s) => setDrumAsk({ kind: 'fill', section: model.sections[s]!.name }) } : undefined}
              selection={menuAt?.track === t.name && menuAt.inSelection ? selectionMenu : undefined}
              sections={model.sections}
              editable={editable(t.name)}
              soundChangeable={canChangeSound(t.name)}
              busy={Boolean(edits.busy) || !edits.options.data}
              onOpen={(s) => openClip(t, s)}
              onLoop={(s) => loopSection(model.sections[s]!)}
              onChangeSound={() => setDialog({ kind: edits.options.data?.tracks[t.name]?.family === 'drums' ? 'kit' : 'sound', track: t.name })}
              onNewPattern={() => newPattern(t.name)}
              onNewMelody={t.name === LEAD_VOCAL_NAME ? (s) => newMelody(model.sections[s]!.name) : undefined}
              onNewRhythm={
                t.name === LEAD_VOCAL_NAME && viewSong
                  ? (s) => (lyricsFirstType(viewSong, model.sections[s]!.name) ? () => newRhythm(model.sections[s]!.name) : undefined)
                  : undefined
              }
              onCopyMelody={
                t.name === LEAD_VOCAL_NAME && viewSong
                  ? (s) => (melodyCopyable(viewSong, model.sections[s]!.name) ? () => copyMelody(model.sections[s]!.name) : undefined)
                  : undefined
              }
              vocal={
                t.name === LEAD_VOCAL_NAME
                  ? {
                      menu,
                      onWriteMelody: () => writeMelody(menuAt?.track === t.name ? menuAt.section : undefined),
                      onWriteLyrics: () => void writeLyrics(menuAt?.track === t.name ? menuAt.section : undefined),
                      onLyrics: () => setLyricsOpen(true),
                      onSing: () => void sing(),
                      onTranscribe: (s) => setTranscribing({ section: s === undefined ? undefined : model.sections[s]!.name }),
                      vocalFx: vocalFxItems,
                      onAddVocalFx: () => void addVocalFx(),
                      onVocalFx: () => openVocalFx(undefined),
                    }
                  : undefined
              }
              onRemove={(s) => setDeleting({ track: t.name, section: clipSectionOf(t, s) })}
              onCleanUp={t.userAudio ? () => setCleaning({ track: t.name, vocal: t.userAudio!.group === 'vocals' }) : undefined}
              onUserTrack={(kind) => openUserTrack(kind, t.name)}
              noMidi={emptySong}
              aceLayer={aceLayerItem}
              adlibs={adlibItems}
              rap={rapItems}
              clipMute={(s) => clipMute(t, s)}
              sectionChops={(s) => sectionChops(t, s)}
              onOverview={t.isDrums ? undefined : () => setDialog({ kind: 'overview', track: t.name })}
              onAdd={(s) =>
                setDialog({ kind: 'add', sections: s === undefined ? model.sections.map((x) => x.name) : [model.sections[s]!.name] })
              }
            >
              <div
                className={`relative flex flex-col ${i % 2 ? 'bg-white/[0.015]' : ''}`}
                style={{ height: rowHeightOf(t) }}
                onContextMenu={(e) => {
                  const lane = (e.target as HTMLElement).closest('[data-lane]');
                  const bar = lane ? (e.clientX - lane.getBoundingClientRect().left) / px : undefined;
                  const s = bar === undefined ? -1 : sectionIndexAt(bar);
                  setMenuAt({
                    track: t.name,
                    section: s >= 0 && t.clips.some((c) => c.section === s) ? s : undefined,
                    ...(s >= 0 && !t.clips.some((c) => c.section === s) ? { empty: s } : {}),
                    inSelection: Boolean(range && bar !== undefined && bar >= range.start && bar <= range.end),
                  });
                  setSelectedTrack(t.name);
                }}
              >
                <div className="flex" style={{ height: rowH }}>
                <div
                  data-producer="track-header"
                  data-producer-key={t.name}
                  className={`sticky left-0 z-10 flex shrink-0 cursor-default items-center gap-2.5 border-b border-r border-line/40 pr-3 ${
                    selectedTrack === t.name ? 'bg-[#3a3c43]' : 'bg-[#2a2b30]'
                  }`}
                  style={{ width: HEADER_W }}
                  onClick={() => setSelectedTrack(t.name)}
                >
                  <span className="h-full w-[4px] shrink-0" style={{ background: t.color }} aria-hidden="true" />
                  <span
                    className={`w-4 shrink-0 cursor-grab select-none text-right font-mono text-[11px] ${trackDrag?.track === t.name ? 'text-accent' : 'text-white/35'}`}
                    style={trackDrag?.track === t.name ? { transform: `translateY(${trackDrag.dy}px)` } : undefined}
                    title="Drag up or down to move the track"
                    onPointerDown={(e) => beginTrackDrag(e, t)}
                  >
                    {i + 1}
                  </span>
                  <TrackName
                    name={t.name}
                    catalogId={catalogIdOf(defs.get(t.name)?.id)}
                    notPlayed={Boolean(meters?.done && !meters.names.includes(t.name))}
                  />
                  <MuteSolo lane={t.name} muted={live.muted.includes(t.name)} solo={live.solo.includes(t.name)} anySolo={live.solo.length > 0} />
                  {t.name === firstVocal ? vocalSwitches(true) : null}
                </div>
                <div
                  data-lane
                  className="relative shrink-0 cursor-pointer border-b border-line/25"
                  style={{ width }}
                  onPointerDown={(e) =>
                    beginRangeDrag(e, {
                      el: e.currentTarget,
                      pxPerBar: px,
                      totalBars: model.totalBars,
                      onRange: setRange,
                      onClick: (bar) => {
                        setSelectedTrack(t.name);
                        const s = sectionIndexAt(bar);
                        if (s >= 0) setActiveSegment(model.sections[s]!.name);
                      },
                    })
                  }
                  onDoubleClick={(e) => {
                    const s = sectionIndexAt(barFromEvent(e));
                    // An audio-only track (ad-libs) has no notes to open; a Rap clip opens its words.
                    if (s >= 0) openClip(t, s);
                  }}
                  title="Drag to select a range · double-click a clip to open it · right-click for more"
                >
                  <TrackCanvas
                    track={t}
                    model={model}
                    px={px}
                    secondsPerBar={secondsPerBar}
                    peaks={meters?.peaks[meters.names.indexOf(t.name)]}
                    binSec={meters?.binSec ?? 0}
                    meterMax={meterMax}
                    dimmed={live.solo.length > 0 ? !live.solo.includes(t.name) : live.muted.includes(t.name)}
                    selectedSection={selectedTrack === t.name ? model.sections.findIndex((s) => s.name === activeSegment) : undefined}
                    rowH={rowH}
                    automation={automationByTrack.get(t.name)}
                  />
                  {t.name === LEAD_VOCAL_NAME && fxBlocks && fxBlocks.length > 0 ? (
                    <VocalFxBlocks blocks={fxBlocks} px={px} secondsPerBar={secondsPerBar} rowH={rowH} laneW={width} color={t.color} onOpen={openVocalFx} />
                  ) : null}
                  {/* Each clip's place, clear (the canvas draws it): the producer right-clicks it (a stale or muted one
                      says so on hover). */}
                  {/* Each section where the track has no clip (Draw notes here): the producer right-clicks it there. */}
                  {model.sections.map((sec, si) =>
                    t.clips.some((c) => c.section === si) ? null : (
                      <div key={`empty-${si}`} data-producer="empty-section" data-producer-key={`${t.name}/${sec.name}`} className="absolute top-0 bottom-0" style={{ left: sec.startBar * px, width: sec.bars * px }} />
                    ),
                  )}
                  {t.clips.map((c) => (
                    <div
                      key={c.section}
                      data-producer="clip"
                      data-producer-key={`${t.name}/${model.sections[c.section]!.name}`}
                      className="absolute top-0 bottom-0"
                      style={{ left: c.startBar * px, width: c.bars * px }}
                      {...(c.stale || c.muted ? { title: c.muted ? 'muted (right-click: Unmute clip)' : 'not sung (changed since it was sung)' } : {})}
                    />
                  ))}
                  {t.userAudio
                    ? (() => {
                        const u = t.userAudio;
                        const e = clipEdit?.track === t.name ? clipEdit : u;
                        const left = (e.startSec / secondsPerBar) * px + (clipDrag?.track === t.name ? clipDrag.dx : 0);
                        const w = (e.lengthSec / secondsPerBar) * px;
                        const fin = (e.fadeInSec / secondsPerBar) * px;
                        const fout = (e.fadeOutSec / secondsPerBar) * px;
                        const active = clipDrag?.track === t.name || clipEdit?.track === t.name;
                        return (
                          <div
                            className={`group absolute top-0 bottom-0 cursor-grab rounded-[3px] ${active ? 'border-2 border-accent bg-accent/10' : 'border border-white/25'}`}
                            style={{ left, width: w }}
                            title={u.stale ? 'The tempo changed since this was added: it does not play. Upload or record it again.' : `${u.chopsOf !== undefined ? 'Double-click to mute or delete single chops. ' : ''}Drag to move it, its edges to trim it, its top corners to fade it (Shift: off the grid)`}
                            onPointerDown={(ev) => beginClipDrag(ev, t)}
                          >
                            {/* Fade ramps. */}
                            <svg className="pointer-events-none absolute inset-0 h-full w-full" preserveAspectRatio="none" aria-hidden="true">
                              {fin > 0 ? <polygon points={`0,0 ${fin},0 0,${rowH}`} className="fill-black/45" /> : null}
                              {fout > 0 ? <polygon points={`${w - fout},0 ${w},0 ${w},${rowH}`} className="fill-black/45" /> : null}
                              {fin > 0 ? <line x1={0} y1={rowH} x2={fin} y2={0} className="stroke-white/70" strokeWidth={1} /> : null}
                              {fout > 0 ? <line x1={w - fout} y1={0} x2={w} y2={rowH} className="stroke-white/70" strokeWidth={1} /> : null}
                            </svg>
                            {/* Single vocal chops, as a picture (double-click the clip to change them; owner 2026-12-13). */}
                            {u.chopsOf !== undefined
                              ? (u.chops ?? [])
                                  .filter((c) => c.atSec + c.lengthSec > e.offsetSec && c.atSec < e.offsetSec + e.lengthSec)
                                  .map((c) => (
                                    <span
                                      key={c.key}
                                      className={`pointer-events-none absolute top-[22%] bottom-[22%] rounded-[2px] border ${c.muted ? 'border-white/30 border-dashed' : 'border-white/50 bg-white/35'}`}
                                      style={{ left: ((c.atSec - e.offsetSec) / secondsPerBar) * px, width: Math.max(3, (c.lengthSec / secondsPerBar) * px - 1) }}
                                    />
                                  ))
                              : null}
                            {/* Trim edges. */}
                            <div className="absolute top-0 bottom-0 left-0 w-[6px] cursor-col-resize hover:bg-white/30" onPointerDown={(ev) => beginClipHandle(ev, t, 'left')} title="Drag to trim the start" />
                            <div className="absolute top-0 bottom-0 right-0 w-[6px] cursor-col-resize hover:bg-white/30" onPointerDown={(ev) => beginClipHandle(ev, t, 'right')} title="Drag to trim the end" />
                            {/* Fade handles at the top corners (at the end of each fade). */}
                            <div
                              className="absolute top-0 h-[8px] w-[8px] -translate-x-1/2 cursor-ew-resize rounded-[2px] border border-white/80 bg-panel opacity-0 group-hover:opacity-100"
                              style={{ left: Math.max(4, fin) }}
                              onPointerDown={(ev) => beginClipHandle(ev, t, 'fadeIn')}
                              title="Drag to fade in"
                            />
                            <div
                              className="absolute top-0 h-[8px] w-[8px] translate-x-1/2 cursor-ew-resize rounded-[2px] border border-white/80 bg-panel opacity-0 group-hover:opacity-100"
                              style={{ right: Math.max(4, fout) }}
                              onPointerDown={(ev) => beginClipHandle(ev, t, 'fadeOut')}
                              title="Drag to fade out"
                            />
                          </div>
                        );
                      })()
                    : null}
                </div>
                </div>
                {t.name === LEAD_VOCAL_NAME && sendSections && sendSections.length > 0 ? (
                  <div className="flex" style={{ height: SEND_STRIP_H }}>
                    <div
                      className="sticky left-0 z-10 flex shrink-0 items-center justify-end border-r border-b border-line/40 bg-panel-2 pr-3 text-[10px] text-white/55"
                      style={{ width: HEADER_W }}
                      title="The Vocal track's reverb (R) and delay (D) sends per sung section, in dB: hover a section for how each is made up"
                    >
                      Sends: reverb · delay
                    </div>
                    <VocalSendStrip sections={sendSections} px={px} secondsPerBar={secondsPerBar} width={width} color={t.color} />
                  </div>
                ) : null}
                {/* Divider between tracks: a dark channel with a hairline highlight. */}
                <div className="shrink-0 border-t border-black/80 bg-[#0e0f12] shadow-[inset_0_-1px_0_rgba(255,255,255,0.05)]" style={{ height: TRACK_DIVIDER_H }} aria-hidden="true" />
              </div>
            </TrackMenu>
          ))}

          {/* Add a track. */}
          <div className="relative flex" style={{ height: ADD_ROW_H }}>
            <div className="sticky left-0 z-10 flex shrink-0 items-center border-b border-r border-line/40 bg-[#2a2b30] px-4" style={{ width: HEADER_W }}>
              <AddTrackMenu
                onMidi={() => setDialog({ kind: 'add', sections: model.sections.map((s) => s.name) })}
                onUserTrack={(kind) => openUserTrack(kind, undefined)}
                onBringIn={() => setDialog({ kind: 'bringIn' })}
                noMidi={emptySong}
                ai={aceLayerItem}
                disabled={!edits.options.data || Boolean(edits.busy)}
                className="text-[13px] text-white/55 hover:text-white disabled:opacity-40"
              />
            </div>
            <div className="shrink-0 border-b border-line/25" style={{ width }} />
          </div>

          {/* Playhead: a line through the tracks with a marker on the ruler. */}
          {isThisSong ? (
            <div
              className="pointer-events-none absolute top-0 bottom-0 z-20 w-px bg-accent shadow-[0_0_6px_rgba(255,0,0,0.6)]"
              style={{ left: playheadX }}
              aria-hidden="true"
            />
          ) : null}
        </div>
      </div>

      {/* The control bar: transport buttons at the left edge, the position counter always centred, the mix's Pro controls at the right edge. */}
      <div className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 border-t-2 border-black/80 bg-gradient-to-b from-[#34363c] to-[#2a2b30] px-3 py-1.5">
        <Transport />
        <div className="justify-self-end">
          <ProBar
            pro={pro}
            locked={takeLock}
            layoutChanged={!mixerOpen || Math.abs(mixerShare - DEFAULT_MIXER_SHARE) > 0.001}
            {...(activeSong ? { onCheckLoudness: () => setCheckingLoudness(true) } : {})}
            onReset={(mixChanged) => {
              // The standard split of tracks and mixer, and (if changed) the standard mix.
              showMixer(true, DEFAULT_MIXER_SHARE);
              if (mixChanged) void resetProMix(liveKey, fetchPayload);
            }}
          />
        </div>
      </div>

      {checkingLoudness && activeSong && viewSong ? (
        <LoudnessWindow
          last={lastCheck?.songId === activeSong.id ? lastCheck.result : undefined}
          onCheck={async (groups) => {
            const song = viewSong;
            const result = await loudnessApi.check(activeSong.id, song, currentProMix(), groups);
            setLastCheck({ songId: activeSong.id, song, result });
            return result;
          }}
          onClose={() => setCheckingLoudness(false)}
        />
      ) : null}

      {mixerOpen ? (
        <div className="relative shrink-0 border-t border-black/80" style={{ height: mixerH }} aria-label="Mixer">
          {/* Divider: drag to share the height between tracks and mixer. */}
          <div
            className="absolute inset-x-0 -top-[5px] z-20 h-[8px] cursor-row-resize hover:bg-white/15"
            onPointerDown={startMixerDrag}
            onDoubleClick={cycleMixer}
            role="separator"
            aria-orientation="horizontal"
            aria-label="Drag to resize the mixer (double-click: default, large, hidden)"
            title="Drag to resize the mixer. Double-click: default → large → hidden. X shows/hides it; Shift+X: tracks or mixer full view"
          />
          <Mixer tracks={model.tracks.filter((t) => !t.wordsOnly)} mix={mix} meters={meters} error={mixError ?? (mix ? undefined : metersError)} seconds={currentSeconds} playing={playing} muted={live.muted} solo={live.solo} soundNames={soundNames} onOpenDevice={setDevice} pro={pro} liveKey={liveKey} fetchPayload={fetchPayload} locked={takeLock}
            vocalSwitches={vocalSwitches(false)}
          />
        </div>
      ) : null}

      {bandOpen && viewSong ? (
        <BandView
          song={viewSong}
          model={model}
          title={songTitle}
          bpm={bpm}
          beat={bandBeat}
          playing={isThisSong && playing}
          onPlayPause={playPause}
          onClose={() => setBandOpen(false)}
        />
      ) : null}
      {drumAsk ? (
        <DrumSectionDialog
          kind={drumAsk.kind}
          scope={scopeChoice(sectionNames, drumAsk.section, (n) => {
            const d = model.tracks.find((x) => x.isDrums);
            return d !== undefined && clipSections(d).has(n);
          })}
          onPattern={(sections, pattern) => {
            setDrumAsk(undefined);
            edits.runShown({ kind: 'setDrumPattern', sections, pattern }, `Setting the drum pattern of ${sections.join(', ')}`, activeSong?.id);
          }}
          onFill={(sections, size) => {
            setDrumAsk(undefined);
            edits.runShown({ kind: 'newSectionFill', sections, size }, `${size === null ? 'Taking out the fill' : 'A new fill'} in ${sections.join(', ')}`, activeSong?.id);
          }}
          onClose={() => setDrumAsk(undefined)}
        />
      ) : null}
      {chopsWindow !== undefined
        ? (() => {
            const t = model.tracks.find((x) => x.name === chopsWindow);
            const u = t?.userAudio;
            if (!u || u.chopsOf === undefined) return null;
            const section = u.chopsOf;
            const sec = model.sections.find((x) => x.name === section);
            if (!sec) throw new Error(`The song has no section ${section}`);
            // the song's player, lent as to the piano roll with Solo off: the section looped, never outside it
            const chopsPlaying = songLent && live.status === 'playing';
            const inClip = isThisSong ? currentSeconds - u.startSec : undefined;
            const playSection = (resume: boolean) =>
              startDetailPlay(
                detailPlan({ alone: false, fromBeat: 0, toBeat: sec.bars * BEATS_PER_BAR, sectionStartBar: sec.startBar, patternSecondsPerBar: previewSecondsPerBar, songSecondsPerBar: secondsPerBar }),
                resume,
                { pattern: { player: patternPlayer, key: playKey, fetch: playFetch }, song: { player: livePlayer, key: liveKey, fetch: fetchPayload, loan: songLoan } },
              );
            return (
              <ChopsWindow
                section={section}
                chops={u.chops}
                window={{ offsetSec: u.offsetSec, lengthSec: u.lengthSec }}
                secondsPerBar={secondsPerBar}
                echoSec={(() => {
                  const delay = viewSong ? sectionChopsOf(viewSong, section)?.options?.delay : undefined;
                  return delay ? (CHOP_ECHO_BEATS[delay] * secondsPerBar) / BEATS_PER_BAR : undefined;
                })()}
                playing={chopsPlaying}
                playheadSec={inClip !== undefined && inClip >= 0 && inClip <= u.lengthSec ? inClip : undefined}
                follow={follow}
                onFollow={setFollow}
                // the playhead inside the section (paused there, or put there by a click): on from it
                onPlay={() => playSection(isThisSong && songBeatInSection(currentSeconds, sec.startBar, sec.bars, secondsPerBar) !== undefined)}
                onPause={() => void livePlayer.pause()}
                onSeek={(clipSec) => {
                  const at = u.startSec + clipSec;
                  if (!liveKey || !livePlayer.isLoaded(liveKey)) {
                    // not loaded yet: play the section, then go to the point once it plays
                    chopsSeekAfterLoad.current = at;
                    playSection(false);
                    return;
                  }
                  // the song playing elsewhere: the section's loop first
                  if (live.status === 'playing' && !songLent) playSection(false);
                  livePlayer.seek(at);
                }}
                onChange={(keys, action) => changeChops(section, keys, action)}
                onEditAll={() => {
                  setChopsWindow(undefined);
                  const has = viewSong ? sectionChopsOf(viewSong, section) : undefined;
                  if (!has) throw new Error(`${section} has no vocal chops`);
                  setChopsAsk({ section, place: has.withSinging ? 'under' : 'replace', changing: has.track, ...(has.options ? { made: has.options } : {}) });
                }}
                onClose={() => setChopsWindow(undefined)}
              />
            );
          })()
        : null}
      {chopsAsk && viewSong ? (
        <ChopsDialog
          song={viewSong}
          section={chopsAsk.section}
          place={chopsAsk.place}
          changing={chopsAsk.changing !== undefined}
          {...(chopsAsk.made ? { made: chopsAsk.made } : {})}
          onClose={() => setChopsAsk(undefined)}
          onMake={(options, place) => {
            const { section: name, changing } = chopsAsk;
            setChopsAsk(undefined);
            const withSinging = place !== 'replace';
            const label = changing !== undefined ? `Remaking the vocal chops of ${name}` : withSinging ? `Adding vocal chops to ${name}` : `Turning ${name} into vocal chops`;
            // changing: the chops muted or deleted one by one stay so, unless the riff changed
            const kept = changing !== undefined && viewSong ? sectionChopsOf(viewSong, name)?.options : undefined;
            void cutChops(name, changing !== undefined ? carryChopEdits(kept, options) : options, withSinging, changing, label);
          }}
        />
      ) : null}
      {scopeAsk ? (
        <ScopeDialog
          title={scopeAsk.title}
          description={scopeAsk.description}
          scope={scopeAsk.scope}
          onPick={scopeAsk.onPick}
          {...(scopeAsk.onTrack ? { onTrack: scopeAsk.onTrack } : {})}
          danger={scopeAsk.danger === true}
          onClose={() => setScopeAsk(undefined)}
        />
      ) : null}
      {deleting && deleting.section ? (
        <ScopeDialog
          title="Delete"
          description={`Delete ${deleting.track}'s clip here, in every section of its kind, or the whole track? Ctrl+Z brings it back.`}
          scope={scopeChoice(sectionNames, deleting.section, (n) => {
            const t = model.tracks.find((x) => x.name === deleting.track);
            return t !== undefined && clipSections(t).has(n);
          })}
          onPick={(segments) => {
            if (!deleteAdlibs(deleting.track, segments)) applyEdit({ kind: 'removeClip', track: deleting.track, segments: [...segments] });
            setDeleting(undefined);
          }}
          onTrack={() => {
            if (!deleteAdlibs(deleting.track)) edits.removeTrack(deleting.track);
            setDeleting(undefined);
          }}
          danger
          onClose={() => setDeleting(undefined)}
        />
      ) : deleting ? (
        <DeleteTrackDialog
          track={deleting.track}
          section={deleting.section}
          onClip={() => {
            if (!deleteAdlibs(deleting.track, [deleting.section!])) applyEdit({ kind: 'removeClip', track: deleting.track, segments: [deleting.section!] });
            setDeleting(undefined);
          }}
          onTrack={() => {
            if (!deleteAdlibs(deleting.track)) edits.removeTrack(deleting.track);
            setDeleting(undefined);
          }}
          onClose={() => setDeleting(undefined)}
        />
      ) : null}
      {vocalFxOpen && viewSong && activeSong ? (
        <VocalFxWindow
          song={viewSong}
          songId={activeSong.id}
          focusId={vocalFxFocus}
          onClose={() => {
            setVocalFxOpen(false);
            setVocalFxFocus(undefined);
          }}
          runEdit={(ops, label) => edits.runAndSave(ops, label)}
          startPlace={startPlace}
          playFrom={playFrom}
        />
      ) : null}
      {cleaning ? <CleanUpDialog track={cleaning.track} vocal={cleaning.vocal} onStart={(steps) => void startCleanUp(cleaning.track, steps)} onClose={() => setCleaning(undefined)} /> : null}
      {userTrack && viewSong ? (
        <UserTrackDialog
          kind={userTrack.kind}
          sections={model.sections.map((x) => x.name)}
          defaultGroup={userTrack.group}
          taken={[...model.tracks.map((t) => t.name), ...viewSong.instrumentDefinitions.map((d) => d.name), 'Rap']}
          onRecord={recordUserTrack}
          onPreview={previewUserTrack}
          onAdd={addUserTrack}
          onClose={() => setUserTrack(undefined)}
        />
      ) : null}
      {choosingMelody ? <MelodyDialog types={choosingMelody.types} ticked={choosingMelody.ticked} onClose={() => setChoosingMelody(undefined)} onStart={writeMelodyOf} /> : null}
      {choosingLyrics ? <LyricsDialog types={choosingLyrics.types} ticked={choosingLyrics.ticked} about={activeSong?.project.lyricsAbout ?? null} onClose={() => setChoosingLyrics(undefined)} onStart={writeLyricsOf} /> : null}
      {lyricsOpen && viewSong && activeSong ? (
        <LyricsWindow
          song={viewSong}
          songId={activeSong.id}
          title={activeSong.project.title}
          task={lyricsTask}
          onClose={() => setLyricsOpen(false)}
          runEdit={(ops, label) => edits.runAndSave(ops, label)}
          applySong={(song) => applyEdit({ kind: 'replaceSong', song })}
        />
      ) : null}
      {choosingSinger && viewSong ? (
        <SingerDialog preselected={lastSinger} sections={transcribeSections(viewSong)} onClose={() => setChoosingSinger(false)} onStart={(id, secs) => void startSing(id, secs)} />
      ) : null}
      {adlibbing && viewSong ? (
        <AdlibsDialog
          song={viewSong}
          sections={adlibSections}
          finals={finalChoruses(viewSong.songStructure.map((x) => x.name))}
          stored={adlibStored}
          leadSingers={leadSingers}
          onClose={() => setAdlibbing(false)}
          onApply={applyAdlibsDialog}
        />
      ) : null}
      {rapWordsOpen ? (
        <RapWordsDialog
          section={rapWordsOpen.section}
          lines={rapWordsOpen.lines}
          onClose={() => setRapWordsOpen(undefined)}
          onSave={(lines) => {
            setRapWordsOpen(undefined);
            edits.runShown({ kind: 'setRapLyrics', lyrics: { [rapWordsOpen.section]: lines } }, `Saving the rap words of ${rapWordsOpen.section}`);
          }}
        />
      ) : null}
      {writingRap && viewSong ? (
        <WriteRapLyricsDialog
          sections={model.sections.map((s) => ({ name: s.name, bars: s.bars }))}
          hasSung={sungTakes(viewSong).length > 0}
          onClose={() => setWritingRap(false)}
          onStart={(st, ch) => void writeRapLyrics(st, ch)}
        />
      ) : null}
      {rapping && viewSong ? (
        <RapDialog
          sections={model.sections.map((s) => ({ name: s.name, bars: s.bars }))}
          rapLyrics={rapLyricsIn(viewSong)}
          onClose={() => setRapping(false)}
          onStart={(st, ch, w) => void addRap(st, ch, w)}
        />
      ) : null}
      {layering ? (
        <AceLayerDialog
          selection={range ? { startBar: range.start, endBar: range.end } : undefined}
          sections={model.sections.map((s) => s.name)}
          tracks={model.tracks.filter((t) => !t.wordsOnly).map((t) => t.name)}
          onClose={() => setLayering(false)}
          onStart={(instrument, words, bars, kinds, hears) => void addAceLayer(instrument, words, bars, kinds, hears)}
        />
      ) : null}
      {transcribing && viewSong ? (
        <TranscribeDialog
          sections={transcribeSections(viewSong)}
          initialSection={transcribing.section}
          onClose={() => setTranscribing(undefined)}
          onStart={(section, file, hasBacking) => void transcribe(section, file, hasBacking)}
        />
      ) : null}
      {sectionDialog?.kind === 'rename' ? (
        <RenameSectionDialog
          name={sectionDialog.name}
          taken={model.sections.map((x) => x.name)}
          onClose={() => setSectionDialog(undefined)}
          onRename={(newName) => {
            applyEdit({ kind: 'renameSegment', segmentName: sectionDialog.name, newName });
            setSectionDialog(undefined);
          }}
        />
      ) : sectionDialog?.kind === 'transitions' ? (
        <TransitionsWindow
          song={viewSong}
          songStyle={viewSong.genre}
          section={sectionDialog.name}
          sections={model.sections.map((x) => ({ name: x.name, kind: x.kind }))}
          state={transitionState.data ?? (transitionState.isError ? { error: transitionState.error.message } : undefined)}
          busy={edits.busy}
          error={edits.error}
          onSelectSection={(name) => setSectionDialog({ kind: 'transitions', name })}
          onClose={() => setSectionDialog(undefined)}
          onSet={(op) =>
            void edits.runSongEdit(op.on ? (op.soundId ? 'Changing the sound' : 'Adding the transition') : 'Removing the transition', async (song) =>
              (await tracksApi.setTransition(song, op)).song,
            )
          }
          onSetRoll={(request) => void edits.runSongEdit('Changing the snare roll', async (song) => (await tracksApi.setRoll(song, request)).song)}
        />
      ) : sectionDialog?.kind === 'add' ? (
        <AddSectionDialog
          where={sectionDialog.where}
          onClose={() => setSectionDialog(undefined)}
          onAdd={(type, bars) => {
            const index = sectionDialog.index;
            setSectionDialog(undefined);
            void edits.runSongEdit('Writing a new section', async (song) => (await tracksApi.addSection(song, type, index, bars)).song);
          }}
        />
      ) : null}

      {device ? (() => {
        // In Pro mode the plugin shows (and plays) the song's own settings.
        const params = pro.mix.buses[device.bus]?.[String(device.slot)] ?? device.params;
        const standard = standardChains?.find((c) => c.bus === device.bus)?.plugins[device.slot]?.params;
        const devicePro = pro.pro && standard ? { standard, onChange: (i: number, v: number) => changeBusParam(liveKey, device.bus, device.slot, params, i, v) } : undefined;
        return (
        <DeviceWindow
          title={device.factory === 'makeLogical4' ? 'Logical4' : (DEVICES[device.factory]?.title ?? device.factory)}
          subtitle={`${device.bus === 'master' ? 'Master' : `${device.bus} bus`} · slot ${device.slot + 1}${device.sharedBy ? ` · shared by ${device.sharedBy.join(', ')}` : ''}`}
          onClose={() => setDevice(undefined)}
        >
          {devicePro && device.sharedBy ? (
            <p className="mx-4 mt-3 rounded-[6px] border border-[#ffb347]/50 bg-[#ffb347]/10 px-3 py-2 text-[12px] text-[#ffd08a]" role="note">
              This plugin is on the {device.bus} group bus: a change here affects every track on it ({device.sharedBy.join(', ')}).
            </p>
          ) : null}
          {device.factory === 'makeLogical4' ? (
            <Logical4Panel key={`${device.bus}:${device.slot}`} bus={device.bus} slot={device.slot} params={params} pro={devicePro} />
          ) : DEVICES[device.factory]?.kind === 'reverb' ? (
            <ReverbPanel key={`${device.bus}:${device.slot}`} def={DEVICES[device.factory]!} factory={device.factory} bus={device.bus} slot={device.slot} params={params} pro={devicePro} />
          ) : DEVICES[device.factory] ? (
            <DevicePanel key={`${device.bus}:${device.slot}`} def={DEVICES[device.factory]!} bus={device.bus} slot={device.slot} params={params} bpm={bpm} pro={devicePro} />
          ) : (
            <p className="p-6 text-[13px] text-err">No device view for {device.factory}.</p>
          )}
          {devicePro && standard ? (
            <ProParams factory={device.factory} params={params} standard={standard} onChange={devicePro.onChange} />
          ) : null}
        </DeviceWindow>
        );
      })() : null}

      {detail && detailTrack && detailClip ? (
        <ClipDetail
          track={detailTrack}
          clip={detailClip}
          section={model.sections[detail.section]!}
          sameKind={model.sections.filter((x) => x.kind === model.sections[detail.section]!.kind).map((x) => x.name)}
          onSetDrumHit={(segments, pitch, step, on, bars) => applyEdit({ kind: 'setDrumHit', segments, pitch, step, on, ...(bars !== undefined ? { bars } : {}) })}
          fill={
            detailTrack.isDrums && viewSong
              ? {
                  lanes: viewSong.arrangement[model.sections[detail.section]!.name]?.fills?.Drums?.patterns?.[END_FILL_SLOT],
                  onSetCell: (pitch, step, cell) => applyEdit({ kind: 'setFillCell', segment: model.sections[detail.section]!.name, pitch, step, cell }),
                }
              : undefined
          }
          editError={editor?.lastError}
          engineNotes={
            detailTrack.isVocal
              ? { notes: detailClip.notes.filter((n) => n.pitch !== null).map((n) => ({ ...n, start: n.start - detailClip.startBar * BEATS_PER_BAR })) }
              : partView
                ? { notes: partView.notes.map((n) => ({ start: n.start, length: n.duration, pitch: n.midi + 12 * partView.octaveShift, kind: 'note' as const })) }
                : engineNotes && engineNotes.key === preview?.key
                ? engineNotes
                : undefined
          }
          notesFromSong={detailTrack.isVocal}
          onEditLyrics={
            detailTrack.name === LEAD_VOCAL_NAME
              ? (syllables) => edits.runShown({ kind: 'editLyrics', section: model.sections[detail.section]!.name, syllables }, `Changing the words of ${model.sections[detail.section]!.name}`, activeSong?.id)
              : undefined
          }
          onSetLeadPitch={
            detailTrack.name === LEAD_VOCAL_NAME
              ? async (start, midi) => {
                  const section = model.sections[detail.section]!.name;
                  await edits.run({ kind: 'setLeadPitch', section, start, midi }, `Moving a note of ${section}`, activeSong?.id);
                }
              : undefined
          }
          onSetLeadTiming={
            detailTrack.name === LEAD_VOCAL_NAME
              ? async (start, to, duration) => {
                  const section = model.sections[detail.section]!.name;
                  await edits.run({ kind: 'setLeadTiming', section, start, to, duration }, `Changing a note of ${section}`, activeSong?.id);
                }
              : undefined
          }
          noteLevels={
            detailTrack.name === LEAD_VOCAL_NAME
              ? (() => {
                  const section = model.sections[detail.section]!.name;
                  return {
                    levels: new Map((noteLevelsOfSong(viewSong)[section] ?? []).map((m) => [m.start, m.gainDb])),
                    every: everyLabel(viewSong, section),
                    onSet: async (starts: number[], gainDb: number | null, everywhere: boolean) => {
                      const what = gainDb === null ? 'back to its level' : `${gainDb} dB quieter`;
                      await edits.run({ kind: 'setNoteLevel', section, starts, gainDb, everywhere }, `${starts.length === 1 ? 'A note' : `${starts.length} notes`} of ${section}${everywhere ? ' and its kind' : ''} ${what}`, activeSong?.id);
                    },
                  };
                })()
              : undefined
          }
          onAddLeadNote={
            detailTrack.name === LEAD_VOCAL_NAME
              ? async (start, duration, midi) => {
                  const section = model.sections[detail.section]!.name;
                  await edits.run({ kind: 'addLeadNote', section, start, duration, midi }, `Adding a note to ${section}`, activeSong?.id);
                }
              : undefined
          }
          onMoveLeadNotes={
            detailTrack.name === LEAD_VOCAL_NAME
              ? async (starts, rows, shift) => {
                  const section = model.sections[detail.section]!.name;
                  await edits.run({ kind: 'moveLeadNotes', section, starts, rows, shift }, `Moving notes of ${section}`, activeSong?.id);
                }
              : undefined
          }
          partReadOnly={partEdits?.kind === 'readOnly' ? partEdits.readOnly : undefined}
          part={
            partView
              ? {
                  octaveShift: partView.octaveShift,
                  onAdd: async (start, duration, midi) => {
                    await edits.run({ kind: 'addPartNote', track: detailTrack.name, section: partView.section, start, duration, midi }, `Adding a note to ${detailTrack.name} in ${partView.section}`, activeSong?.id);
                  },
                  onMove: async (start, midi, to) => {
                    await edits.run({ kind: 'movePartNote', track: detailTrack.name, section: partView.section, start, midi, to }, `Moving a note of ${detailTrack.name} in ${partView.section}`, activeSong?.id);
                  },
                  onDelete: async (notes) => {
                    await edits.run(
                      { kind: 'deletePartNotes', track: detailTrack.name, section: partView.section, starts: notes.map((n) => n.start), midis: notes.map((n) => n.midi) },
                      `Deleting ${notes.length === 1 ? 'a note' : `${notes.length} notes`} of ${detailTrack.name} in ${partView.section}`,
                      activeSong?.id,
                    );
                  },
                }
              : undefined
          }
          onSetLeadMelody={
            detailTrack.name === LEAD_VOCAL_NAME
              ? async (sections, notes) => {
                  const section = model.sections[detail.section]!.name;
                  await edits.run({ kind: 'setLeadMelody', section, sections, notes }, `Playing in the melody of ${section}`, activeSong?.id);
                }
              : undefined
          }
          lead={
            detailTrack.name === LEAD_VOCAL_NAME
              ? (() => {
                  const section = model.sections[detail.section]!.name;
                  const played = new Set(Object.keys(playedMelodyOf((viewSong.generator?.params as { params?: Record<string, unknown> } | undefined)?.params)));
                  return {
                    sections: leadSectionsOf(model, detailTrack),
                    played,
                    // A played section whose takes are not fresh needs Sing (its old takes are silent). Without any
                    // takes there is nothing to check; until the check has run it is not known.
                    needsSing: !played.has(section)
                      ? false
                      : viewSong.aiArtifacts.length === 0
                        ? true
                        : stale.data === undefined
                          ? undefined
                          : !hasFreshLeadTake({ aiArtifacts: viewSong.aiArtifacts.filter((a) => a.attachedTo.scope === 'segment' && a.attachedTo.segment === section) }, stale.data),
                    piano: leadKeys,
                    recorder: leadRecorder,
                    onRefitLyrics: async (sections: readonly string[]) => {
                      const answer = await edits.run({ kind: 'refitLyrics', section, sections }, `Refitting the lyrics of ${section}`, activeSong?.id);
                      if (answer.dropped === undefined || answer.spare === undefined) throw new Error('Refit lyrics: the brain did not say how many syllables were dropped');
                      return { dropped: answer.dropped, spare: answer.spare };
                    },
                    // Detect chords fits the melody as the song has it now (the view locks it while edits are on
                    // their way); Apply is one undoable edit.
                    chordFit: (name: string, signal: AbortSignal) => {
                      if (!viewSong) throw new Error('Detect chords: no song is open.');
                      return tracksApi.chordFit(viewSong, name, signal);
                    },
                    onSetSectionChords: (op: SetSectionChords) => edits.run(op, `Setting the chords of ${section}`, activeSong?.id),
                  };
                })()
              : undefined
          }
          vocalFx={
            detailTrack.name === LEAD_VOCAL_NAME && viewSong && sungLines
              ? {
                  menu: (starts) =>
                    'error' in sungLines
                      ? { none: sungLines.error }
                      : stale.data === undefined
                        ? { none: 'Checking the sung takes…' }
                        : addEffectMenu(
                            { song: viewSong, lines: sungLines.lines, playing: playingTakes(viewSong, stale.data) },
                            model.sections[detail.section]!.name,
                            starts,
                            detailClip.notes.filter((n) => n.pitch !== null).map((n) => n.start - detailClip.startBar * BEATS_PER_BAR).sort((a, b) => a - b),
                          ),
                  onPlace: startPlace,
                }
              : undefined
          }
          resing={
            detailTrack.name === LEAD_VOCAL_NAME
              ? {
                  lines: sectionLines.error
                    ? { error: `Could not check the sung lines: ${sectionLines.error instanceof Error ? sectionLines.error.message : String(sectionLines.error)}` }
                    : sectionLines.data,
                  singing: singTask !== undefined,
                  resinging: resingingRanges(pendingResings, tasks, model.sections[detail.section]!.name),
                  sharedBy: viewSong ? sectionsSharingTake(viewSong, model.sections[detail.section]!.name) : [],
                  // A lines re-sing sings with the take's own singer (recorded on the take).
                  onResing: async (indexes: readonly number[]) => {
                    const section = model.sections[detail.section]!.name;
                    const lines = sectionLines.data;
                    if (!lines) throw new Error(`The sung lines of ${section} are not known yet`);
                    const job = resingRequest(section, lines, indexes);
                    const { task } = await onSaved((songId, song) => tasksApi.startSing(songId, song, job.singerId, job.sections, job.lines));
                    const ranges = indexes.map((i) => {
                      const r = lines.lines[i];
                      if (!r) throw new Error(`${section} has no line ${i}`);
                      return r;
                    });
                    const sections = viewSong ? sectionsSharingTake(viewSong, section) : [section];
                    setPendingResings((p) => [...p, { taskId: task.id, sections, ranges }]);
                    await queryClient.invalidateQueries({ queryKey: tasksQueryKey });
                  },
                }
              : undefined
          }
          asSung={
            detailTrack.name === LEAD_VOCAL_NAME && activeSong?.id
              ? { key: `${activeSong.id}/${model.sections[detail.section]!.name}`, load: () => asSung(activeSong.id, model.sections[detail.section]!.name) }
              : undefined
          }
          pianoName={detailTrack.isVocal ? previewPiano : undefined}
          soundName={detailSound}
          drumKit={drumKit.data ?? (drumKit.isError ? { error: drumKit.error.message } : undefined)}
          onDrumSound={(row, action) =>
            action === 'replace'
              ? setDrumDialog(row)
              : edits.runShown({ kind: 'setDrumSound', role: row.role, soundId: null }, `Putting the style's own ${row.label.toLowerCase()} back`)
          }
          songKey={viewSong.key}
          bpm={alone ? previewAudioBpm : bpm}
          exportItems={
            preview
              ? exportItemsFor(patternPlayer, preview.key, fetchPreview, {
                  track: detailTrack.name,
                  sections: [{ name: model.sections[detail.section]!.name, startBar: 0 }],
                  fileName: `${songTitle} ${detailTrack.name} ${model.sections[detail.section]!.name}`,
                })
              : []
          }
          onClose={() => {
            setDialog(undefined);
          }}
          previewPlaying={previewPlaying}
          follow={follow}
          onFollow={setFollow}
          onLearnChange={(on) => {
            setLearnMode(on);
            if (!on) setPracticeBpm(undefined);
          }}
          songBpm={bpm}
          learnKind={learnKind(defs.get(detailTrack.name)?.lowLevelType)}
          practiceBpm={practiceBpm}
          onPracticeBpm={setPracticeBpm}
          previewBeat={
            alone
              ? previewLoaded
                ? (previewSeconds / previewAudioSecondsPerBar) * BEATS_PER_BAR
                : undefined
              : songLent && isThisSong
                ? songBeatInSection(currentSeconds, model.sections[detail.section]!.startBar, model.sections[detail.section]!.bars, secondsPerBar)
                : undefined
          }
          onPlay={playPreview}
          onPause={() => {
            if (alone) void patternPlayer.pause();
            else if (songLent) void livePlayer.pause();
          }}
          solo={solo}
          onSolo={(on) => {
            // A switch while playing: what the view played stops; the next Play plays the other way. Solo on: the song
            // goes back to the timeline as it was.
            void patternPlayer.pause();
            if (on) songLoan.giveBack(livePlayer);
            setSolo(on);
          }}
          onTakeChange={setTakeOn}
          onNewPattern={() => newPattern(detailTrack.name)}
          onChangeSound={() => setDialog({ kind: edits.options.data?.tracks[detailTrack.name]?.family === 'drums' ? 'kit' : 'sound', track: detailTrack.name })}
          editable={editable(detailTrack.name)}
          soundChangeable={canChangeSound(detailTrack.name)}
          busy={Boolean(edits.busy)}
        />
      ) : null}
      {dialog?.kind === 'overview' ? (
        <TrackOverview
          track={model.tracks.find((t) => t.name === dialog.track)!}
          sections={model.sections}
          totalBars={model.totalBars}
          songTitle={songTitle}
          soundName={soundNames[dialog.track]}
          songKey={viewSong.key}
          bpm={bpm}
          notes={(() => {
            const t = model.tracks.find((x) => x.name === dialog.track)!;
            // Sung parts: the song's own notes (the engine does not sing yet), placed in song time.
            if (t.isVocal) return { notes: t.clips.flatMap((c) => c.notes.filter((n) => n.pitch !== null)) };
            return overviewNotes && overviewNotes.track === dialog.track ? overviewNotes : undefined;
          })()}
          playheadBeat={isThisSong && playing ? (currentSeconds / secondsPerBar) * BEATS_PER_BAR : undefined}
          onClose={() => setDialog(undefined)}
          exportItems={(() => {
            const song = trackSong(viewSong, dialog.track);
            return exportItemsFor(livePlayer, `track:${fnv1a(JSON.stringify(song))}`, (signal) => playbackApi.forSong(song, signal), {
              track: dialog.track,
              sections: model.sections.map((x) => ({ name: x.name, startBar: x.startBar })),
              fileName: `${songTitle} ${dialog.track}`,
            });
          })()}
        />
      ) : null}
      {drumDialog ? (
        <DrumSoundDialog
          row={drumDialog}
          songStyle={viewSong.genre}
          onClose={() => setDrumDialog(undefined)}
          onPick={(soundId, name) => {
            const row = drumDialog;
            setDrumDialog(undefined);
            edits.runShown({ kind: 'setDrumSound', role: row.role, soundId }, `Putting ${name} in as ${row.label.toLowerCase()}`);
          }}
        />
      ) : null}
      {dialog?.kind === 'kit' ? (
        <DrumKitDialog
          kits={drumKit.data?.kits ?? (drumKit.isError ? { error: drumKit.error.message } : undefined)}
          onClose={() => setDialog(undefined)}
          onPick={(kit, label) => {
            setDialog(undefined);
            edits.runShown({ kind: 'setDrumKit', kit }, kit === null ? "Putting the song's own drum kit back" : `Putting in the ${label} drum kit`);
          }}
        />
      ) : null}
      {dialog?.kind === 'sound' && edits.options.data ? (
        <ChangeSoundDialog
          track={dialog.track}
          songStyle={viewSong.genre}
          options={edits.options.data}
          notes={(model.tracks.find((t) => t.name === dialog.track)?.clips ?? []).flatMap((c) => c.notes.flatMap((n) => (n.kind === 'note' && n.pitch !== null ? [n.pitch] : [])))}
          onClose={() => setDialog(undefined)}
          onPick={(soundId) => {
            setDialog(undefined);
            edits.runShown({ kind: 'changeSound', track: dialog.track, soundId }, `Changing the sound of ${dialog.track}`);
          }}
          onPickKind={(family, soundId, name) => {
            setDialog(undefined);
            void replaceTrackKind(dialog.track, family, soundId, name);
          }}
        />
      ) : null}
      {dialog?.kind === 'bringIn' ? (
        <BringInDialog
          currentProjectId={activeSong?.project.projectId}
          onClose={() => setDialog(undefined)}
          onBring={({ fromProjectId, title, vocals, userAudio }) => {
            setDialog(undefined);
            edits.runShown({ kind: 'bringIn', fromProjectId, vocals, userAudio }, `Bringing in from ${title}`);
          }}
        />
      ) : null}
      {dialog?.kind === 'copyPart' ? (
        <CopyPartDialog
          track={dialog.track}
          sections={model.sections}
          from={model.sections[dialog.section]!.name}
          onClose={() => setDialog(undefined)}
          onCopy={(to, bars) => {
            const from = model.sections[dialog.section]!.name;
            setDialog(undefined);
            edits.runShown({ kind: 'copyPart', track: dialog.track, from, to, ...(bars !== undefined ? { bars } : {}) }, `Copying ${dialog.track} from ${from}`);
          }}
        />
      ) : null}
      {dialog?.kind === 'add' && edits.options.data ? (
        <AddTrackDialog
          options={edits.options.data}
          hasDrums={model.tracks.some((t) => t.name === 'Drums')}
          sections={model.sections}
          initialSections={dialog.sections}
          onClose={() => setDialog(undefined)}
          onAdd={(family, segments, soundId) => {
            setDialog(undefined);
            edits.runShown({ kind: 'addTrack', family, segments, ...(soundId ? { soundId } : {}) }, 'Adding a track');
          }}
        />
      ) : null}
    </div>
  );
}

/** Right-click menu for a track row. `section` is the clip under the pointer, if any. */
function TrackMenu({
  track,
  section,
  selection,
  sections,
  editable,
  soundChangeable,
  busy,
  onOpen,
  onLoop,
  onChangeSound,
  onNewPattern,
  onNewMelody,
  onNewRhythm,
  onCopyMelody,
  emptySection,
  onAddHere,
  onDrawHere,
  copyPart,
  drums,
  vocal,
  onRemove,
  onCleanUp,
  onAdd,
  noMidi,
  onUserTrack,
  aceLayer,
  adlibs,
  rap,
  clipMute,
  sectionChops,
  onOverview,
  children,
}: {
  track: SeqTrack;
  section: number | undefined;
  /** Set when the right-click landed inside the selected range. */
  selection: SelectionActions | undefined;
  sections: readonly SeqSection[];
  editable: boolean;
  soundChangeable: boolean;
  busy: boolean;
  onOpen(section: number): void;
  onLoop(section: number): void;
  onChangeSound(): void;
  onNewPattern(): void;
  /** The lead vocal: a new melody for every section of the clicked section's type. */
  onNewMelody: ((section: number) => void) | undefined;
  /** Per section: New rhythm, when its type's lyrics were written first. */
  onNewRhythm: ((section: number) => (() => void) | undefined) | undefined;
  /** The section right-clicked where the track has no clip (Add here). */
  emptySection: number | undefined;
  /** Add <track> here, for a generated track. */
  onAddHere: ((section: number) => void) | undefined;
  /** Draw notes here, for a track that takes notes: an empty piano roll for the section (the first note makes the clip). */
  onDrawHere: ((section: number) => void) | undefined;
  /** Per clip: Copy part to… (a track that takes notes), disabled with why for a part that is not notes. */
  copyPart: ((section: number) => CopyPartItem | undefined) | undefined;
  /** The Drums track: Drum pattern… and New fill… per section. */
  drums: { onPattern(section: number): void; onFill(section: number): void } | undefined;
  /** Per section: Copy melody to other verses (its pitches; their rhythm and words stay), when another of its kind has
   *  a melody of its own. */
  onCopyMelody: ((section: number) => (() => void) | undefined) | undefined;
  /** The lead vocal's steps: Write melody, Write lyrics (with why they cannot be done now). */
  vocal: VocalSteps | undefined;
  /** Delete…: asks whether the clip in `section` or the whole track. */
  onRemove(section: number | undefined): void;
  /** Clean up… (uploaded tracks): voice separation, room de-reverb, the vocal chain. */
  onCleanUp: (() => void) | undefined;
  onAdd(section: number | undefined): void;
  /** An empty song: no MIDI tracks (they are generated from the song's generator). */
  noMidi: boolean;
  /** Upload track… / Record track… (listed after this track). */
  onUserTrack(kind: 'upload' | 'record'): void;
  /** Add ACE layer… (disabled while the song's ACE layer task runs). */
  aceLayer: AceLayerItem;
  /** Add ad-libs… / Edit ad-libs…, Sing ad-libs again, Remove ad-libs (disabled with why). */
  adlibs: readonly (AceLayerItem & { label: string; hint: string })[];
  /** Write rap lyrics… and Rap… (disabled with why). */
  rap: RapItems;
  /** Per section: Mute clip / Unmute clip, when the track has takes there. */
  clipMute: (section: number) => ClipMute | undefined;
  /** Per section of the lead: its vocal chops entries (none elsewhere). */
  sectionChops: (section: number) => SectionChopsItem[];
  /** Whole-track piano roll / score (pitched tracks). */
  onOverview: (() => void) | undefined;
  children: ReactNode;
}) {
  // The section's and the track's items (beside the vocal tools, or alone), from the narrowest reach to the widest
  // (owner 2026-12-13: "organized more logically"): this clip, every section of its kind, its chops, the whole track,
  // then a new track.
  const chopsItems = section !== undefined ? sectionChops(section) : [];
  const trackItems = (
    <>
        {emptySection !== undefined && (onAddHere || onDrawHere) ? (
          <>
            <MenuHeading>This section · {sections[emptySection]!.name}</MenuHeading>
            {onAddHere ? (
              <ContextMenuItem className={ITEM} disabled={busy} onSelect={() => onAddHere(emptySection)}>
                Add {track.name} here
              </ContextMenuItem>
            ) : null}
            {onDrawHere ? (
              <ContextMenuItem className={ITEM} data-producer="track-menu-draw-here" disabled={busy} onSelect={() => onDrawHere(emptySection)}>
                Draw notes here <MenuHint text="an empty piano roll" />
              </ContextMenuItem>
            ) : null}
            <ContextMenuSeparator className="my-1 h-px bg-line" />
          </>
        ) : null}
        {section !== undefined ? (
          <>
            <MenuHeading>This section · {sections[section]!.name}</MenuHeading>
            {hasNotes(track) || track.clips.find((c) => c.section === section)?.text ? (
              <ContextMenuItem className={ITEM} data-producer="track-menu-open" onSelect={() => onOpen(section)}>
                Open <span className="ml-auto pl-6 text-[12px] text-white/40">Double-click</span>
              </ContextMenuItem>
            ) : null}
            <ContextMenuItem className={ITEM} onSelect={() => onLoop(section)}>
              Loop {sections[section]!.name}
            </ContextMenuItem>
            {(() => {
              const m = clipMute(section);
              return m ? (
                <ContextMenuItem className={ITEM} disabled={busy} onSelect={m.onToggle}>
                  {m.muted ? 'Unmute clip' : 'Mute clip'}
                </ContextMenuItem>
              ) : null;
            })()}
            {(() => {
              const c = copyPart?.(section);
              return c ? (
                <ContextMenuItem className={ITEM} data-producer="track-menu-copy-part" disabled={busy || c.disabled !== undefined} onSelect={c.onSelect}>
                  Copy part to… <MenuHint text={c.disabled ?? 'other sections'} />
                </ContextMenuItem>
              ) : null;
            })()}
            {drums ? (
              <>
                <ContextMenuItem className={ITEM} disabled={busy} onSelect={() => drums.onPattern(section)}>
                  Drum pattern…
                </ContextMenuItem>
                <ContextMenuItem className={ITEM} disabled={busy} onSelect={() => drums.onFill(section)}>
                  New fill…
                </ContextMenuItem>
              </>
            ) : null}
            <ContextMenuSeparator className="my-1 h-px bg-line" />
            {onNewMelody ? (
              <>
                <MenuHeading>All {plural(sections[section]!.name)}</MenuHeading>
                <ContextMenuItem className={ITEM} data-producer="track-menu-change-melody" disabled={busy} onSelect={() => onNewMelody(section)}>
                  Change melody
                </ContextMenuItem>
                {onNewRhythm?.(section) ? (
                  <ContextMenuItem className={ITEM} disabled={busy} onSelect={() => onNewRhythm(section)?.()}>
                    New rhythm
                  </ContextMenuItem>
                ) : null}
                {onCopyMelody?.(section) ? (
                  <ContextMenuItem className={ITEM} disabled={busy} onSelect={() => onCopyMelody(section)?.()}>
                    Copy melody to other {plural(sections[section]!.name)} <span className="ml-auto pl-6 text-[12px] text-white/40">their rhythm stays</span>
                  </ContextMenuItem>
                ) : null}
                <ContextMenuSeparator className="my-1 h-px bg-line" />
              </>
            ) : null}
            {chopsItems.length > 0 ? (
              <>
                <MenuHeading>Vocal chops</MenuHeading>
                {chopsItems.map((c) => (
                  <ContextMenuItem key={c.label} className={ITEM} disabled={busy || c.disabled === true} onSelect={c.onSelect}>
                    {c.label} <MenuHint text={c.hint} />
                  </ContextMenuItem>
                ))}
                <ContextMenuSeparator className="my-1 h-px bg-line" />
              </>
            ) : null}
          </>
        ) : null}
        <MenuHeading>Whole track</MenuHeading>
        {/* An audio-only track (ad-libs) has no notes, sound or pattern: none of these apply. */}
        {hasNotes(track) ? (
          <>
            <ContextMenuItem className={ITEM} disabled={!onOverview} onSelect={() => onOverview?.()}>
              Show whole track… <span className="ml-auto pl-6 text-[12px] text-white/40">roll / score</span>
            </ContextMenuItem>
            <ContextMenuItem className={ITEM} data-producer="track-menu-change-sound" disabled={!soundChangeable || busy} onSelect={onChangeSound}>
              Change sound…
            </ContextMenuItem>
            <ContextMenuItem className={ITEM} data-producer="track-menu-new-pattern" disabled={!editable || busy} onSelect={onNewPattern}>
              New pattern
            </ContextMenuItem>
          </>
        ) : null}
        {onCleanUp ? (
          <ContextMenuItem className={ITEM} disabled={busy} onSelect={onCleanUp}>
            Clean up… <span className="ml-auto pl-6 text-[12px] text-white/40">de-reverb, vocal chain</span>
          </ContextMenuItem>
        ) : null}
        <ContextMenuItem className={`${ITEM} text-err`} data-producer="track-menu-delete" disabled={busy} onSelect={() => onRemove(section)}>
          Delete… <span className="ml-auto pl-6 text-[12px] text-white/40">Del</span>
        </ContextMenuItem>
        <ContextMenuSeparator className="my-1 h-px bg-line" />
        <ContextMenuSub>
          <ContextMenuSubTrigger className={ITEM} data-producer="track-menu-add-track" disabled={busy}>
            Add track
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className={MENU}>
            <ContextMenuItem className={ITEM} data-producer="track-menu-add-midi-track" disabled={noMidi} onSelect={() => onAdd(section)}>
              MIDI track… <MenuHint text={noMidi ? 'not in an empty song' : 'an instrument playing notes'} />
            </ContextMenuItem>
            <ContextMenuItem className={ITEM} disabled={aceLayer.disabled} onSelect={aceLayer.onSelect}>
              AI track… <MenuHint text={aceLayer.disabled ? 'one is being made' : 'a part AI plays over the song'} />
            </ContextMenuItem>
            <ContextMenuItem className={ITEM} onSelect={() => onUserTrack('upload')}>
              Upload track… <MenuHint text="your own audio" />
            </ContextMenuItem>
            <ContextMenuItem className={ITEM} onSelect={() => onUserTrack('record')}>
              Record track… <MenuHint text="from the microphone" />
            </ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>
    </>
  );
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className={MENU}>
        <ContextMenuLabel className="px-3 py-2 text-[12px] font-normal text-white/50">
          {track.name}
          {section !== undefined ? ` · ${sections[section]!.name}` : ''}
        </ContextMenuLabel>
        {selection ? (
          <>
            <SelectionItems selection={selection} />
            <ContextMenuSeparator className="my-1 h-px bg-line" />
          </>
        ) : null}
        {/* The lead's vocal tools get a column of their own (owner 2026-12-13: "the context menu is now getting pretty
            big, so maybe we need two columns"); the section's and the track's items stand beside them. */}
        {vocal ? (
          <div className="flex gap-1">
            <div className="flex min-w-[230px] flex-col border-r border-line pr-1">
            {/* The song's vocals, in the order of the work: write, sing, effects, more voices. */}
            <MenuHeading>Write</MenuHeading>
            <ContextMenuItem className={ITEM} data-producer="track-menu-write-melody" disabled={busy || vocal.menu.writeMelody.disabled} onSelect={vocal.onWriteMelody}>
              Write melody <MenuHint text={vocal.menu.writeMelody.hint} />
            </ContextMenuItem>
            <ContextMenuItem className={ITEM} data-producer="track-menu-write-lyrics" disabled={busy || vocal.menu.writeLyrics.disabled} onSelect={vocal.onWriteLyrics}>
              Write lyrics <MenuHint text={vocal.menu.writeLyrics.hint} />
            </ContextMenuItem>
            <ContextMenuItem className={ITEM} disabled={busy} onSelect={vocal.onLyrics}>
              Lyrics…
            </ContextMenuItem>
            <ContextMenuItem className={ITEM} disabled={busy || vocal.menu.transcribe.disabled} onSelect={() => vocal.onTranscribe(section)}>
              Transcribe melody <MenuHint text={vocal.menu.transcribe.hint} />
            </ContextMenuItem>
            <ContextMenuSeparator className="my-1 h-px bg-line" />
            <MenuHeading>Sing</MenuHeading>
            <ContextMenuItem className={ITEM} data-producer="track-menu-sing" disabled={busy || vocal.menu.sing.disabled} onSelect={vocal.onSing}>
              {vocal.menu.sing.label} <MenuHint text={vocal.menu.sing.hint} />
            </ContextMenuItem>
            <ContextMenuSeparator className="my-1 h-px bg-line" />
            <MenuHeading>Effects</MenuHeading>
            <ContextMenuItem className={ITEM} disabled={busy || vocal.vocalFx.add.disabled} onSelect={vocal.onAddVocalFx}>
              Add vocal FX <MenuHint text={vocal.vocalFx.add.hint} />
            </ContextMenuItem>
            <ContextMenuItem className={ITEM} data-producer="track-menu-vocal-fx" disabled={vocal.vocalFx.list.disabled} onSelect={vocal.onVocalFx}>
              Vocal FX… <MenuHint text={vocal.vocalFx.list.hint} />
            </ContextMenuItem>
            <ContextMenuSeparator className="my-1 h-px bg-line" />
            <MenuHeading>More voices</MenuHeading>
            {adlibs.map((a) => (
              <ContextMenuItem key={a.label} className={ITEM} disabled={a.disabled} onSelect={a.onSelect}>
                {a.label} <MenuHint text={a.hint} />
              </ContextMenuItem>
            ))}
            <ContextMenuItem className={ITEM} disabled={busy || rap.write.disabled} onSelect={rap.write.onSelect}>
              {rap.write.label} <MenuHint text={rap.write.hint} />
            </ContextMenuItem>
            <ContextMenuItem className={ITEM} disabled={rap.rap.disabled} onSelect={rap.rap.onSelect}>
              {rap.rap.label} <MenuHint text={rap.rap.hint} />
            </ContextMenuItem>
            </div>
            <div className="flex min-w-[260px] flex-col">{trackItems}</div>
          </div>
        ) : (
          <>
            {trackOffersRap(track.name, LEAD_VOCAL_NAME) ? (
          // The Rap track's own menu offers them too (owner 2026-11-28).
          <>
            <MenuHeading>Rap</MenuHeading>
            <ContextMenuItem className={ITEM} disabled={busy || rap.write.disabled} onSelect={rap.write.onSelect}>
              {rap.write.label} <MenuHint text={rap.write.hint} />
            </ContextMenuItem>
            <ContextMenuItem className={ITEM} disabled={rap.rap.disabled} onSelect={rap.rap.onSelect}>
              {rap.rap.label} <MenuHint text={rap.rap.hint} />
            </ContextMenuItem>
            <ContextMenuSeparator className="my-1 h-px bg-line" />
          </>
        ) : null}
            {trackItems}
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** A section's kind in words: "chorus2" → "chorus", "preChorus1" → "pre-chorus". */
function sectionKind(section: string): string {
  return (/^[A-Za-z]+/u.exec(section)?.[0] ?? section).replace(/([a-z])([A-Z])/gu, '$1-$2').toLowerCase();
}

/** "chorus2" → "choruses", "preChorus1" → "pre-choruses", "verse3" → "verses". */
function plural(section: string): string {
  const kind = sectionKind(section);
  return /(s|sh|ch|x)$/u.test(kind) ? `${kind}es` : `${kind}s`;
}

interface SelectionActions {
  readonly label: string;
  readonly looping: boolean;
  onPlay(): void;
  onLoop(): void;
  onClear(): void;
  /** Add ACE layer… over the selection (or the whole song). */
  readonly aceLayer: AceLayerItem;
}

/** The Vocal track menu's Write rap lyrics… and Rap… items. */
type RapItems = { readonly write: AceLayerItem & { label: string; hint: string }; readonly rap: AceLayerItem & { label: string; hint: string } };
/** A clip's Mute clip / Unmute clip item. */
type ClipMute = { readonly muted: boolean; onToggle(): void };
type SectionChopsItem = { readonly label: string; readonly hint: string; readonly disabled?: boolean; onSelect(): void };
/** The scope dialog's question (owner 2026-12-13). */
type ScopeAsk = {
  readonly title: string;
  readonly description: string;
  readonly scope: ScopeChoice;
  onPick(sections: readonly string[]): void;
  onTrack?: () => void;
  readonly danger?: boolean;
};

interface AceLayerItem {
  readonly disabled: boolean;
  onSelect(): void;
}

/** "+ Add track": a MIDI track (an instrument playing notes, the add-track dialog) or an AI track (a part an AI
 *  model plays over the song). Owner 2026-11-28: "the Add track should offer either Midi track or AI track". */
function AddTrackMenu({ onMidi, noMidi, onUserTrack, onBringIn, ai, disabled, className, producer }: { onMidi(): void; noMidi: boolean; onUserTrack(kind: 'upload' | 'record'): void; onBringIn(): void; ai: AceLayerItem; disabled: boolean; className: string; /** The producer's label (one of the two menus has it). */ producer?: 'add-track' }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button type="button" disabled={disabled} className={className} {...(producer ? { 'data-producer': producer } : {})}>
          + Add track
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className={MENU} align="start">
        <DropdownMenuItem className={ITEM} disabled={noMidi} onSelect={onMidi}>
          MIDI track… <span className="ml-auto pl-6 text-[12px] text-white/40">{noMidi ? 'not in an empty song' : 'an instrument playing notes'}</span>
        </DropdownMenuItem>
        <DropdownMenuItem className={ITEM} disabled={ai.disabled} onSelect={ai.onSelect}>
          AI track… <span className="ml-auto pl-6 text-[12px] text-white/40">{ai.disabled ? 'one is being made' : 'a part AI plays over the song'}</span>
        </DropdownMenuItem>
        <DropdownMenuItem className={ITEM} onSelect={() => onUserTrack('upload')}>
          Upload track… <span className="ml-auto pl-6 text-[12px] text-white/40">your own audio</span>
        </DropdownMenuItem>
        <DropdownMenuItem className={ITEM} onSelect={() => onUserTrack('record')}>
          Record track… <span className="ml-auto pl-6 text-[12px] text-white/40">from the microphone</span>
        </DropdownMenuItem>
        <DropdownMenuItem className={ITEM} data-producer="add-track-bring-in" onSelect={onBringIn}>
          Bring in from another song… <span className="ml-auto pl-6 text-[12px] text-white/40">its vocals or uploads</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function AceLayerMenuItem({ item }: { item: AceLayerItem }) {
  return (
    <ContextMenuItem className={ITEM} disabled={item.disabled} onSelect={item.onSelect}>
      Add AI track… {item.disabled ? <MenuHint text="one is being made" /> : null}
    </ContextMenuItem>
  );
}

function SelectionItems({ selection }: { selection: SelectionActions }) {
  return (
    <>
      <ContextMenuLabel className="px-3 pb-1 pt-2 font-mono text-[11px] font-normal text-sky-300/80">{selection.label}</ContextMenuLabel>
      <ContextMenuItem className={ITEM} onSelect={selection.onPlay}>
        Play from selection start
      </ContextMenuItem>
      {selection.looping ? null : (
        <ContextMenuItem className={ITEM} onSelect={selection.onLoop}>
          Loop selection <span className="ml-auto pl-6 text-[12px] text-white/40">L</span>
        </ContextMenuItem>
      )}
      <ContextMenuItem className={ITEM} onSelect={selection.onClear}>
        Clear selection
      </ContextMenuItem>
      <AceLayerMenuItem item={selection.aceLayer} />
    </>
  );
}

/** Right-click menu for the ruler while a range is selected. */
function SelectionMenu({ selection, children }: { selection: SelectionActions | undefined; children: ReactNode }) {
  // Always the same tree, switched off without a selection: swapping the
  // wrapper in would remount the ruler mid-drag and break the drag.
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={!selection}>
        {children}
      </ContextMenuTrigger>
      {selection ? (
        <ContextMenuContent className={MENU}>
          <SelectionItems selection={selection} />
        </ContextMenuContent>
      ) : null}
    </ContextMenu>
  );
}

const CATALOG_ID = /^[0-9a-f]{16}$/u;
function catalogIdOf(id: unknown): string | undefined {
  return typeof id === 'string' && CATALOG_ID.test(id) ? id : undefined;
}

/** Track name, with the public name of its sound underneath when it is a catalog sound. */
/** Public sound name per track (tracks without a catalog sound, or still loading, are left out). */
function useSoundNames(tracks: readonly { name: string; catalogId: string | undefined }[]): Record<string, string> {
  const withIds = tracks.filter((t): t is { name: string; catalogId: string } => Boolean(t.catalogId));
  const results = useQueries({
    queries: withIds.map((t) => ({
      queryKey: soundsQueryKeys.item(t.catalogId),
      queryFn: ({ signal }: { signal: AbortSignal }) => soundsApi.get(t.catalogId, signal),
      staleTime: Infinity,
    })),
  });
  const out: Record<string, string> = {};
  withIds.forEach((t, i) => {
    const name = results[i]?.data?.name;
    if (name) out[t.name] = name;
  });
  return out;
}

/** Public name of a catalog sound (undefined while loading or for non-catalog sounds). */
function useSoundName(catalogId: string | undefined): string | undefined {
  const entry = useQuery({
    queryKey: soundsQueryKeys.item(catalogId ?? ''),
    queryFn: ({ signal }) => soundsApi.get(catalogId as string, signal),
    enabled: Boolean(catalogId),
    staleTime: Infinity,
  });
  return entry.data?.name;
}

function TrackName({ name, catalogId, notPlayed }: { name: string; catalogId: string | undefined; notPlayed: boolean }) {
  const sound = useSoundName(catalogId);
  return (
    <span className="flex min-w-0 flex-col leading-tight">
      <span className="truncate text-[13px] font-semibold text-white/90" title={name}>{name}</span>
      {notPlayed ? (
        <span className="truncate text-[11px] text-white/35" title="The playback engine has no voice for this track yet">
          Not in playback yet
        </span>
      ) : sound ? (
        <span className="truncate text-[11px] text-white/45" title={sound}>{sound}</span>
      ) : null}
    </span>
  );
}

/** Mute / solo for a track; applies live to the playing song. */
function MuteSolo({ lane, muted, solo, anySolo }: { lane: string; muted: boolean; solo: boolean; anySolo: boolean }) {
  const btn = 'h-6 w-6 rounded-[4px] border text-[11px] font-bold leading-none';
  return (
    <span className="ml-auto flex shrink-0 gap-1">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          livePlayer.setMuted(lane, !muted);
        }}
        aria-pressed={muted}
        data-producer={muted ? 'track-unmute' : 'track-mute'}
        data-producer-key={lane}
        aria-label={`${muted ? 'Unmute' : 'Mute'} ${lane}`}
        title={muted ? 'Unmute' : 'Mute'}
        className={`${btn} ${muted ? 'border-yellow-400 bg-yellow-400 text-black' : anySolo && !solo ? 'border-line text-white/30' : 'border-line text-white/60 hover:text-white'}`}
      >
        M
      </button>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          livePlayer.setSolo(lane, !solo);
        }}
        aria-pressed={solo}
        data-producer={solo ? 'track-unsolo' : 'track-solo'}
        data-producer-key={lane}
        aria-label={`${solo ? 'Unsolo' : 'Solo'} ${lane}`}
        title={solo ? 'Unsolo' : 'Solo (hear only soloed tracks)'}
        className={`${btn} ${solo ? 'border-emerald-400 bg-emerald-400 text-black' : 'border-line text-white/60 hover:text-white'}`}
      >
        S
      </button>
    </span>
  );
}

function ToolButton({ onClick, label, children }: { onClick(): void; label: string; children: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="h-8 min-w-8 rounded-[6px] border border-line px-2 text-[14px] text-white/85 hover:border-white/50"
    >
      {children}
    </button>
  );
}

/** A remembered view preference (localStorage may be unavailable: then the default). */
function readPref(key: string, fallback: boolean): boolean {
  try {
    const v = window.localStorage.getItem(key);
    return v === null ? fallback : v === '1';
  } catch {
    return fallback;
  }
}
function writePref(key: string, value: boolean): void {
  try {
    window.localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // Not stored (private window, blocked storage): the choice lasts this visit.
  }
}
function readNumberPref(key: string, fallback: number): number {
  try {
    const v = Number(window.localStorage.getItem(key));
    return Number.isFinite(v) && v > 0 ? v : fallback;
  } catch {
    return fallback;
  }
}
function writeNumberPref(key: string, value: number): void {
  try {
    window.localStorage.setItem(key, String(Math.round(value)));
  } catch {
    // Not stored (private window, blocked storage): the height lasts this visit.
  }
}


/** The lead vocal's steps in its menu. */
interface VocalSteps {
  /** What each item offers now, and why not (editor/singing.ts). */
  readonly menu: VocalMenu;
  onWriteMelody(): void;
  onWriteLyrics(): void;
  /** Opens the Lyrics window (the words, editable, with the lyrics chat). */
  onLyrics(): void;
  onSing(): void;
  /** Opens Transcribe melody's dialog on the clicked section (undefined: the track header). */
  onTranscribe(section: number | undefined): void;
  /** Add vocal FX and Vocal FX… (editor/singing.ts vocalFxMenu). */
  readonly vocalFx: { readonly add: MenuState; readonly list: MenuState };
  onAddVocalFx(): void;
  onVocalFx(): void;
}

/** A group's heading in a menu (owner 2026-12-13: the track menu grouped by what an item reaches). */
function MenuHeading({ children }: { children: ReactNode }) {
  return <ContextMenuLabel className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-white/40 uppercase">{children}</ContextMenuLabel>;
}

/** A clip's Copy part to… item. */
interface CopyPartItem {
  onSelect(): void;
  /** Why it is disabled (a part that cannot be written out as notes). */
  disabled?: string;
}

function MenuHint({ text }: { text: string }) {
  return text ? <span className="ml-auto pl-6 text-[12px] text-white/40">{text}</span> : null;
}

/** Whether the song's vocal melody is hidden (generator param vocalMelody: false, packages/arrangement). */
function vocalMelodyHidden(song: { readonly generator?: { readonly params?: unknown } }): boolean {
  const inner = (song.generator?.params as { params?: Record<string, unknown> } | undefined)?.params;
  return inner?.vocalMelody === false;
}

/** The key piano of the lead's detail view (MIDI step entry); its own, so the Piano School's is left alone. */
const LEAD_KEYS = new PianoVoice();

/** Every section's lead vocal (beats from the section start), its type and length: to find the sections an edit of the
 *  lead changes along with the one shown. */
function leadSectionsOf(model: { readonly sections: readonly SeqSection[] }, lead: SeqTrack): { name: string; type: string; lead: Note[]; beats: number }[] {
  return model.sections.map((sec, i) => {
    const clip = lead.clips.find((c) => c.section === i);
    const from = sec.startBar * BEATS_PER_BAR;
    return {
      name: sec.name,
      type: sec.kind,
      beats: sec.bars * BEATS_PER_BAR,
      lead: clip ? leadNotesOf(clip.notes.filter((n) => n.pitch !== null).map((n) => ({ ...n, start: n.start - from }))) : [],
    };
  });
}
