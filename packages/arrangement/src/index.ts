// Public barrel for @casperaki/arrangement.
//
// Phase 3 step 2 — skeleton + shared types. Concrete generators land in
// subsequent steps (structure, chords, patterns, vocals, orchestrate).

export type { FreshChoice, GenerateParams, GeneratorContext, Seeded } from './context.js';
export { freshGenerateParams, metresOfGenre, RECIPE_LESSONS_PARAM } from './context.js';
export { DataAssetError } from './data/loader.js';
export type { DataAssetMeta } from './data/loader.js';
export { generateSongStructure, REAL_FORMS_MARK, SECTION_TYPES, STRUCTURE_PARAM } from './structure/index.js';
export { generateChords } from './chords/index.js';
export {
  loadChordBank,
  filterBankByRole,
  selectBankEntry,
  resolveBankEntry,
  type BankEntry,
  type BankRole,
} from './chords/bank.js';
export {
  loadInstrumentCatalogSnapshot,
  loadEffectiveCatalogSnapshot,
} from './catalog/snapshot.js';
export {
  buildUnionCatalog,
  parseDiskFilename,
  isVariantRender,
  type UnionBuildInput,
  type UnionBuildResult,
  type ParsedDiskFields,
} from './catalog/build-union.js';
export { RECIPE_ONLY_STYLES, isGeneralSound } from './catalog/pack-styles.js';
export { addImportedSounds, removeImportedSounds, IMPORT_SOURCE_ROW_BASE, type ImportedSound, type AddImportsResult } from './catalog/add-imports.js';
export {
  loadValidatedCatalog,
  ValidatedCatalogEntrySchema,
  type ValidatedCatalog,
  type ValidatedCatalogEntry,
} from './catalog/validated-catalog.js';
export {
  AssetResolutionSchema,
  AssetResolutionProvenanceSchema,
  MatchKindSchema,
  ResolvedAssetSchema,
  UnresolvedAssetSchema,
  UnresolvedAssetDiagnosticsSchema,
  buildAssetResolver,
  getDefaultAssetResolver,
  resolveAssetPath,
  type AssetResolution,
  type AssetResolutionProvenance,
  type AssetResolver,
  type AssetResolverInput,
  type MatchKind,
  type ResolvedAsset,
  type UnresolvedAsset,
  type UnresolvedAssetDiagnostics,
} from './catalog/asset-resolver.js';
export {
  auditSampleLibrary,
  expectedRelativePaths,
  preferredExpectedPath,
  SampleLibraryAuditReportSchema,
  type SampleLibraryAuditReport,
  type DiskIndex,
  type AuditProvenance,
  type AuditSummary,
  type LowLevelAlias,
  type MatchedRow,
  type MissingRow,
  type AmbiguousRow,
  type DuplicateCandidate,
  type UnmatchedFile,
  type FamilySummary,
} from './catalog/audit-sample-library.js';
export {
  buildInstrumentCatalogSnapshot,
  recomputeContentHash,
  type BuildSnapshotInput,
  type SheetRows,
} from './catalog/build-snapshot.js';
export { loadPublicNames, publicNameOf } from './catalog/public-names.js';
export {
  loadLabPatterns,
  loadPatternProposals,
  metreLabPatterns,
  previewParamsFor,
  proposalMetre,
  PatternProposalSchema,
  PROPOSALS_DIR,
  DRUM_BANK_DIR,
  BASS_BANK_DIR,
  authoredStyleName,
  type PatternProposal,
} from './patterns/proposals.js';
export { AUTHORED_DRUM_ALGOS } from './patterns/drums-authored.js';
export { exportApprovedPatterns, PATTERN_LIBRARY_DIRS, type PatternLibraryDirs } from './patterns/export-approved.js';
export { AUTHORED_BANK_DIR, authoredStyleNames } from './patterns/authored-bank.js';
export {
  CHORD_TONE_FAMILIES,
  resolveChordTone,
  sectionEnergy,
  type ChordTonePattern,
  STRUM_STROKES,
  type GuitarPickPattern,
  type GuitarStrumPattern,
  type StrumStroke,
} from './patterns/chord-tones.js';
export {
  resolveAliases,
  buildAliasRegistry,
  deriveSoundIdentity,
  baseNameFor,
  nameSpaceSize,
  poolForFamily,
  familyClassWord,
  type Pool,
  ALIAS_REGISTRY_DESCRIPTION,
  ALIAS_GENERATOR_ID,
  type AliasRegistry,
  type ResolveAliasesInput,
  type ResolveAliasesResult,
} from './catalog/alias.js';
export {
  catalogToWorkbook,
  workbookToCatalog,
  META_SHEET_NAME,
  ALIAS_HEADER,
  ROLE_CLASS_HEADER,
  DISK_PATH_HEADER,
  ON_DISK_HEADER,
  SOUND_IDENTITY_HEADER,
  type Cell,
  type WorkbookModel,
  type WorkbookSheetRows,
  type CatalogToWorkbookOptions,
  type WorkbookToCatalogResult,
} from './catalog/xlsx-roundtrip.js';
export {
  InstrumentCatalogSnapshotSchema,
  InstrumentEntrySchema,
  InstrumentSheetFamilySchema,
  MainStyleSchema,
  AddStyleSchema,
  VocabularySchema,
  LegacyProvenanceSchema,
  UnionProvenanceSchema,
  LOOP_FAMILIES,
  isLoopFamily,
  assertLoopTimeSignatures,
  type AddStyle,
  type InstrumentCatalogSnapshot,
  type InstrumentEntry,
  type InstrumentSheetFamily,
  type LegacyProvenance,
  type MainStyle,
  type UnionProvenance,
  type Vocabulary,
} from './catalog/types.js';
export { selectInstruments } from './selection/index.js';
export {
  generatePatterns,
  generateDrumPattern,
  generateBassPattern,
  generateKeysPattern,
  generatePadPattern,
} from './patterns/index.js';
export {
  describeDrumBank,
  selectDrumBlueprint,
  type DrumBlueprint,
  type DrumBankSelection,
  type DrumStyleBank,
} from './patterns/drums-bank.js';
export {
  describeBassBank,
  selectBassPattern,
  type BassHit,
  type BassPattern as BassBankPattern,
  type BassBankSelection,
  type BassStyleBank,
} from './patterns/bass-bank.js';
export {
  describeKeysBank,
  resolveKeysStyle,
  selectKeysPattern,
  selectChordsStraightPattern,
  selectEdmHousePianoPattern,
  type EdmHouseChordSlot,
  type EdmHousePianoSelection,
  type KeysBankSelection,
  type KeysHitGroup,
  type KeysLengthCategory,
  type KeysLengthDurations,
  type KeysPattern as KeysBankPattern,
  type KeysStyleBank,
  type KeysStyleKind,
  type ResolvedKeysStyle,
} from './patterns/keys-bank.js';
export {
  generateKeysAlgoBlueprint,
  isKeysAlgoStyleName,
  KEYS_ALGO_STYLE_NAMES,
  type KeysAlgoBlueprint,
  type KeysAlgoEvent,
  type KeysAlgoStyleName,
} from './patterns/keys-algo.js';
export {
  describePadBank,
  selectPadStyle,
  type PadBankSelection,
  type PadChordVoicing,
  type PadStyle,
} from './patterns/pad-bank.js';
export {
  generateFills,
  generateMutes,
  generateTransitions,
  generateSignalProcessors,
  applyArrangementOverrides,
  decideDrumOverrides,
  decideBassOverrides,
  synthesizeBassOverrideForSegment,
  loadArrangementRules,
  loadFillBank,
  _resetArrangementPolishCache,
  segmentType,
  isTransitionAnchorSegment,
  type DrumOverrideDecision,
  type DrumMaskType,
  type BassOverrideType,
  type ArrangementFills,
  type ArrangementMutes,
  type ArrangementSignalProcessors,
  type ArrangementTransitions,
  EDM_SNARE_DRUM_ROLL,
  type ArrangementRules,
  type FillBank,
  type FillCategory,
  type FillVariant,
  type FillSegmentRule,
  type TransitionSegmentRule,
  type SignalProcessorChoice,
  type SegmentType,
} from './arrangement-polish/index.js';
export { generateVocalMelody, writeVocals } from './vocals/index.js';
// Vocal precedent banks (legacy remix patterns + our hooks) and the admin's edits overlay (melody library).
export {
  loadBankIndex,
  loadPrecedentBank,
  setPrecedentEdits,
  type BankIndex,
  type Precedent,
  type PrecedentEdit,
  type PrecedentSource,
} from './vocals/precedents.js';
export { checkPrecedentEntry, melodyStats, parseHookText, precedentEntryFromNotes, type HookEntry } from './vocals/hook-text.js';
// Hum to song: the chord fitter and the user's own chorus (see src/hum/index.ts).
export * as hum from './hum/index.js';
export {
  buildVocalScaffolding,
  type NoteScaffolding,
  type SegmentScaffolding,
  type SyllableType,
  type VocalScaffolding,
} from './vocals/scaffolding.js';
export {
  applyLyricsToSegments,
  loadSyllableBank,
  splitWordToSyllables,
  syllabifyPhrase,
  type AlignmentReport,
  type AttachResult,
  type PhrasePlan,
  type PhrasePlanLine,
  type SyllableBank,
  type SyllableEntry,
  type SyllableToken,
} from './vocals/syllabify.js';
export {
  loadSeedPhrasesBank,
  selectSeedPhrasePlan,
  selectSeedPhrasePlanWithReport,
  type RhymeLineReport,
  type RhymeReport,
  type SeedPhrase,
  type SeedPhrasePlanResult,
  type SeedPhrasesBank,
} from './vocals/lyrics-source/seed.js';
export {
  RhymeIndex,
  getRhymeIndex,
  loadDirtyRhymesBank,
  type DirtyRhymesBank,
} from './vocals/rhyme.js';
export {
  DISPLAY_NAMES,
  ORCHESTRATOR_NAME,
  ORCHESTRATOR_VERSION,
  arrangeParts,
  generatedSections,
  lowerToSong,
  orchestrate,
  type LowerInputs,
  instrumentDefinitionFromCatalog,
  vocalSelections,
} from './orchestrate/index.js';
export {
  VocalBarSchema,
  VocalResultSchema,
  VocalSegmentSchema,
  type VocalBar,
  type VocalResult,
  type VocalSegment,
} from './vocals/types.js';
export {
  BarPatternSchema,
  FamilyPatternSchema,
  PatternResultSchema,
  SegmentPatternsSchema,
  type BarPattern,
  type FamilyPattern,
  type PatternResult,
  type SegmentPatterns,
} from './patterns/types.js';
export {
  InstrumentFamilySchema,
  SegmentActivitySchema,
  SelectedInstrumentSchema,
  SelectedLoopSchema,
  SelectionResultSchema,
  type InstrumentFamily,
  type SegmentActivity,
  type SelectedInstrument,
  type SelectedLoop,
  type SelectionResult,
} from './selection/types.js';
export { LOOP_DISPLAY_NAME, LOOP_GENRES } from './selection/index.js';
export { familySoundPool, laneFamilyOf, LANE_BASE_NAMES, userSoundFamily, userSoundFor } from './selection/index.js';
export {
  applyTrackEditsToSelection,
  recordedTrackEdits,
  RecordedTrackEditSchema,
  TRACK_EDITS_PARAM,
  type RecordedTrackEdit,
} from './edits/recorded.js';
export {
  editTrack,
  refuseMusicProgramSong,
  FAMILY_LABELS,
  generatorParams,
  spliceTrack,
  TrackEditError,
  TrackEditRequestSchema,
  trackOptions,
  type TrackEditRequest,
  type TrackOptions,
} from './edits/track-edits.js';
export { addSection, nextSectionName } from './edits/add-section.js';
export { drumExerciseSong, MAX_DRUM_EXERCISE_BARS, SCHOOL_DRUM_SOUNDS, type DrumExerciseHit } from './edits/drum-exercise.js';
export { LEARN_PIANO_ID, notesAsPiano, MAX_EXERCISE_BEATS, pianoExerciseSong, SCHOOL_VELOCITY, type PianoExerciseNote, previewPiano, vocalAsPiano, wordlessMelodyAsPiano, STAND_IN_VELOCITY } from './edits/vocal-piano.js';
export {
  finalChordRootForSegment,
  isSwappableTransition,
  isTransitionSoundFor,
  pickSnareRollSounds,
  pickTransitionSound,
  resolveTransitionSound,
  transitionPackKey,
  transitionSoundChoices,
  TRANSITION_SOUND_LANES,
  PREVIEW_ONLY_TRANSITION_TAGS,
  type PickedTransitionSound,
  type TransitionSoundContext,
  type TransitionSoundLane,
} from './transitions/sound.js';
export { setTransition, TRANSITION_TYPES, type SetTransitionRequest, type TransitionPlacement as UserTransitionPlacement } from './edits/transitions.js';
export { carryNoteLevels, setNoteLevel } from './edits/note-levels.js';
export {
  DRUM_ROLE_FAMILIES,
  DRUM_ROLE_LABELS,
  DRUM_ROLES,
  DRUM_SOUNDS_DETAIL,
  defaultDrumEntry,
  drumKit,
  drumKits,
  drumRolesForFamily,
  drumSoundEntry,
  isDrumRole,
  songDrumSounds,
  type DrumKitSlot,
  type DrumRole,
  type StyleDrumKit,
} from './drums/kit.js';

// Written lyrics (language-model words checked against the melody) and vocal edits (Change lyrics / Change melody).
export {
  WRITTEN_LYRICS_PARAM,
  WrittenLyricsSchema,
  writtenLyricsOf,
  checkSectionLyrics,
  checkLyricLine,
  lineStressClashes,
  sungPronunciations,
  wordsRhyme,
  HELD_SYLLABLE,
  pronounce,
  pronounceLine,
  wordsOf,
  type WrittenLyrics,
  type LineProblem,
} from './vocals/written-lyrics.js';
export { lyricLines, lyricSlots, rhymeScheme, type LyricLine, type LyricSlot } from './vocals/lyric-lines.js';
export { gradeNote, gradeBar, legacyDuration, stressFits, wordRhythm, UNSTRESSED_SMALL_WORDS, type Stress, type BarNote } from './vocals/stress.js';
export { splitWord, contractSplit, type WordSplit } from './vocals/word-split.js';
export { MELODY_VARIANTS_PARAM, melodyVariantsOf } from './vocals/melody-variants.js';
export { laneWordsOn, PLAYED_MELODY_PARAM, playedMelodyOf, SUNG_MELODY_PARAM, SungMelodySchema, SungNoteSchema, sungMelodyOf, type SungMelody, type SungNote } from './vocals/sung-melody.js';
export { applyLyricsFirst, lyricsFirstParts, newRhythm, OWN_WORDS_TYPES, recutOfType, type LyricsByType } from './edits/vocal-edits.js';
export { bareLine, checkFreeLyrics, ECHO_TYPES, MAX_LINE_SYLLABLES, MIN_LINE_SYLLABLES, TUNE_LINE_SLACK, type FreeLyricsProblem } from './vocals/free-lyrics.js';
export { childrenTuneBounds, childrenTunes, childrenTuneSyllables, fitWordsToTune, lineSyllableCount, TUNE_FIT_MAX_CHANGES, TuneFitError, tuneChanges, tuneLineBounds, tuneLines, type TuneLineBounds } from './vocals/catchy/children-words.js';
export { CHILDREN_TUNES_PARAM, storedChildrenTunes } from './vocals/catchy/children-tunes.js';
export { isChildren } from './vocals/catchy/children-rules.js';
export { LYRIC_RHYTHMS_PARAM, lyricRhythmsOf, RHYTHM_VARIANTS_PARAM, rhythmVariantsOf, type LyricRhythms } from './vocals/lyric-rhythms.js';
export { lengthFits, lineLengthProblems, syllableLength, type SyllableLength } from './vocals/syllable-length.js';
export { applySungVocals, applySungVocalsOver, applyWrittenLyrics, editLyricSyllables, setLyricLines, type ApplySungOptions, lyricsTargets, newMelody, paramsWithLyrics, sungSections, vocalMelodyShown, writeMelody, type NewMelody, type SungSection, type SungTake } from './edits/vocal-edits.js';
export { habitGroup, loadHabits, type HabitGroup } from './vocals/catchy/habits.js';
export { generatorContext, storedMetreOf } from './context.js';
export { loadMelodyStyles, type StyleHabits } from './vocals/catchy/styles.js';
export { LINE_FORMS, type LineForm } from './vocals/catchy/measure.js';
export { hasPhrasing, isCatchy, melodyStyleOf } from './vocals/catchy/params.js';
export { loadProfile, profileOf, PROFILE_PARAM, RULES, type MelodyProfile, type RuleWeights } from './vocals/catchy/melody-profile.js';
export { lineSyllables as profileLineSyllables } from './vocals/catchy/profile-rules.js';
export { marksOf, splitMarks, SUB_PHRASES_PARAM, subPhrasesOf, withMarks } from './vocals/sub-phrases.js';
export { VOCAL_MELODY_PARAM } from './vocals/vocal-melody.js';
export { HOLD_BEATS } from './vocals/written-lyrics.js';
export { ACE_MODEL_ID, AceLayerResultSchema, applyAceLayer, type AceLayerResult } from './edits/ace-layer.js';
export { addedVocalFx, applyVocalFx, CHORUS_REVERB_LIFT, hasChorusLift, approveVocalFx, rejectVocalFx, unapproveVocalFx, sameRejection, setVocalFxOn, suggestedVocalFx, VOCAL_FX_MODEL_ID, VOCAL_FX_REJECTED_PARAM, VocalFxPatchSchema, VocalFxRejectedSchema, VocalFxRejectionSchema, vocalFxRejectedOf, VocalFxResultSchema, type VocalFxPatch, type VocalFxRejection, type VocalFxResult } from './edits/vocal-fx.js';
export {
  addSectionChops,
  setChopsWithSinging,
  addUserAudioTrack,
  deleteUserAudioTrack,
  moveUserAudio,
  setTrackOrder,
  setUserAudioNotes,
  setUserAudioTake,
  setUserAudioFades,
  trimUserAudio,
  takenTrackNames,
  type TranscribedNote,
  type UserAudioUpload,
} from './edits/user-audio.js';
export { coverUserAudio, EMPTY_SECTION_BARS, emptySong, tonicChord } from './edits/empty-song.js';
export { applyRapLyrics, muteUnderRap, RAP_LYRICS_PARAM, rapLyricsOf, rapSections, setTakesMuted } from './edits/rap.js';
export { LEAD_VOCAL_TRACK } from './edits/vocal-edits.js';
export { refitLyrics, setLeadMelody, type PlayedNote } from './edits/played-melody.js';
export { copyLeadMelody, pitchAt } from './edits/lead-melody-copy.js';
export { AI_MELODY_PARAM, aiLinesFor, aiMelodyOf, AiMelodySchema, AiSectionMelodySchema, wordsOnAiMelody, type AiMelody, type AiSectionMelody } from './vocals/ai-melody.js';
export { newSectionFill, setDrumPattern } from './edits/drum-sections.js';
export { DRUM_OVERRIDES_PARAM, DRUM_PATTERN_CHOICES, type DrumPatternChoice } from './arrangement-polish/overrides.js';
export { addLeadNote, moveLeadNotes, setLeadPitch, setLeadTiming } from './edits/lead-pitch.js';
export { setSectionChords } from './edits/section-chords.js';
export { AiMelodyResultSchema, AiSectionSchema, aiMelodyResultSchema, aiSectionSchema, applyAiMelody, applyHummedMelody, checkHumMetre, fitAiSection, tileNotes, type AiMelodyResult, type AiSection } from './edits/ai-melody-edit.js';
export { STRESS_LENGTHS_PARAM, stressGetsTheLength, type WordNote } from './vocals/stress-lengths.js';
export { AUDIT_TERMS, setTermsOffForAudit, type AuditTerm } from './vocals/catchy/rule-audit.js';
export { applyAdlibTakes, removeAdlibs, writeAdlibs, type AdlibRange } from './edits/adlibs.js';
