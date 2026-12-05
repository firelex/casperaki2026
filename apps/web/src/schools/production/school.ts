import type { SchoolCatalogue } from '../school';
import type { ProductionLesson } from './lesson';
import { PRODUCTION_SCHOOL } from './volumes';

/** The production school: lessons that mix theory with practice on a real song. */
export const PRODUCTION: SchoolCatalogue<ProductionLesson> = {
  id: 'production',
  title: 'Music production school',
  intro: 'Mix your first song. Learn what each part does, then balance, place and polish them yourself, one small step at a time.',
  volumes: PRODUCTION_SCHOOL,
  itemName: 'lesson',
  cardNote: () => 'Theory and practice',
};
