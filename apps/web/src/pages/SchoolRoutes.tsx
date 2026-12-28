import type { ReactElement } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';

import { DRUMS } from '../schools/drums/school';
import { PRODUCTION } from '../schools/production/school';
import { NoteGuessPage } from '../schools/piano/NoteGuessPage';
import { PiecePage, PiecesPage } from '../schools/piano/PiecesPage';
import { PIANO } from '../schools/piano/school';
import type { SchoolCatalogue, SchoolItem } from '../schools/school';
import { ProductionLessonPage } from './ProductionLessonPage';
import { SchoolExercisePage } from './SchoolExercisePage';
import { SchoolPage } from './SchoolPage';
import { SchoolVolumePage } from './SchoolVolumePage';

/** Everything under /schools. /schools itself goes to MAKE (/make), whose make·music has the schools as tabs. An address that
 *  names no volume or item shows an error naming it. */
export function SchoolRoutes() {
  return (
    <Routes>
      <Route path="piano/notes" element={<NoteGuessPage />} />
      <Route path="piano/pieces" element={<PiecesPage />} />
      <Route path="piano/pieces/:piece" element={<PiecePage />} />
      {schoolRoutes(PIANO, 'exercise', <SchoolExercisePage key={PIANO.id} school={PIANO} />)}
      {schoolRoutes(DRUMS, 'exercise', <SchoolExercisePage key={DRUMS.id} school={DRUMS} />)}
      {schoolRoutes(PRODUCTION, 'lesson', <ProductionLessonPage />)}
      <Route path="*" element={<Navigate to="/make" replace />} />
    </Routes>
  );
}

/** A school's pages: its volumes, a volume's items, and one item (`/:volume/:<param>`) on the school's own page. */
function schoolRoutes<I extends SchoolItem>(school: SchoolCatalogue<I>, param: 'exercise' | 'lesson', itemPage: ReactElement) {
  return (
    <Route key={school.id} path={school.id}>
      <Route index element={<SchoolPage school={school} />} />
      <Route path=":volume" element={<SchoolVolumePage key={school.id} school={school} />} />
      <Route path={`:volume/:${param}`} element={itemPage} />
    </Route>
  );
}
