/** The schools' entrances (the start page's Schools section, the schools' header). Apart from the schools themselves, so
 *  the start page does not load their scores and 3D scenes. */
export const SCHOOL_ENTRIES = [
  { to: '/schools/piano', name: 'Piano', body: 'Your first songs, from middle C.', image: '/start/piano-school.webp', focus: '85% 50%' },
  { to: '/schools/drums', name: 'Drums', body: 'Your first beats, from one snare drum.', image: '/start/drum-school.webp', focus: '60% 50%' },
  { to: '/schools/production', name: 'Music Production', body: 'Mix your first song: what each part does, and how to balance them.', image: '/start/production-school.webp', focus: '70% 50%' },
] as const;
