import type { SongGenre } from '@casperaki/song-schema/genres';
import { MELODY_STYLE_PARAM, type MelodyStyle } from '@casperaki/song-schema/melody-styles';

export type MelodyChoice = MelodyStyle | 'catchyHook';

/** Casperaki Techno keeps its own melodies. */
export const hasMelodyStyles = (genre: SongGenre): boolean => genre !== 'casperakiTechno';

/** What POST /api/songs/generate is sent for the chosen style: nothing for Catchy hook, the standard. */
export const melodyStyleParams = (genre: SongGenre, choice: MelodyChoice): { params?: Record<string, unknown> } =>
  choice === 'catchyHook' || !hasMelodyStyles(genre) ? {} : { params: { [MELODY_STYLE_PARAM]: choice } };
