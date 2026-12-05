/** The schools' entrances (the start page's Learn section, the schools' header). Apart from the schools themselves, so
 *  the start page does not load their scores and 3D scenes. */
export const SCHOOL_ENTRIES = [
  { to: '/schools/piano', name: 'Piano', body: 'Follow the keys on screen. One hand first, then both.', action: 'Learn piano', image: '/start/piano-school.webp', focus: '85% 50%' },
  { to: '/schools/drums', name: 'Drums', body: 'Start with one drum and one hand. Build up to full grooves and fills.', action: 'Learn drums', image: '/start/drum-school.webp', focus: '60% 50%' },
  { to: '/schools/production', name: 'Music Production', body: 'Mix a real song. Bring the vocals forward, balance the drums and make it stick.', action: 'Learn to mix', image: '/start/production-school.webp', focus: '70% 50%' },
] as const;
