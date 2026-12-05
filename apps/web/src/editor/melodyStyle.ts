import type { SongGenre } from '@casperaki/song-schema/genres';
import { defaultMelodyStyle, MELODY_STYLE_PARAM, MELODY_STYLES, type MelodyStyle } from '@casperaki/song-schema/melody-styles';

export type MelodyChoice = MelodyStyle | 'catchyHook';

/** Casperaki Techno keeps its own melodies. */
export const hasMelodyStyles = (genre: SongGenre): boolean => genre !== 'casperakiTechno';

/** The style a genre's songs get when none is picked: Schlager for Schlager, Catchy hook for the others. */
export const standardMelody = (genre: SongGenre): MelodyChoice => defaultMelodyStyle(genre) ?? 'catchyHook';

/** The styles the New song dialog offers, the genre's standard first (a Schlager song has no Catchy hook). */
export const melodyChoices = (genre: SongGenre): MelodyChoice[] => {
  const standard = standardMelody(genre);
  return [standard, ...(['catchyHook', ...MELODY_STYLES] as const).filter((m) => m !== standard && !(standard !== 'catchyHook' && m === 'catchyHook'))];
};

/** The style after the genre changes: the new genre's standard when the old one's standard was chosen (the user never
 *  picked it) or the new genre does not offer the choice; otherwise the user's pick stays. */
export const melodyAfterGenre = (from: SongGenre, to: SongGenre, choice: MelodyChoice): MelodyChoice =>
  choice === standardMelody(from) || !melodyChoices(to).includes(choice) ? standardMelody(to) : choice;

/** What POST /api/songs/generate is sent for the chosen style: nothing for the genre's standard. */
export const melodyStyleParams = (genre: SongGenre, choice: MelodyChoice): { params?: Record<string, unknown> } =>
  choice === standardMelody(genre) || !hasMelodyStyles(genre) ? {} : { params: { [MELODY_STYLE_PARAM]: choice } };
