import { Navigate, Route, Routes } from 'react-router-dom';

import { DRUMS } from '../schools/drums/school';
import { PRODUCTION } from '../schools/production/school';
import { PIANO } from '../schools/piano/school';
import type { School, SchoolExercise } from '../schools/school';
import { SchoolExercisePage } from './SchoolExercisePage';
import { SchoolPage } from './SchoolPage';
import { SchoolVolumePage } from './SchoolVolumePage';

/** Everything under /schools. /schools itself is the start page's Schools section. An address that names no volume or
 *  exercise shows an error naming it. */
export function SchoolRoutes() {
  return (
    <Routes>
      {schoolRoutes(PIANO)}
      {schoolRoutes(DRUMS)}
      {/* The lesson route (:volume/:lesson) comes with the lesson page; until then a lesson's address goes to /. */}
      <Route key={PRODUCTION.id} path={PRODUCTION.id}>
        <Route index element={<SchoolPage school={PRODUCTION} />} />
        <Route path=":volume" element={<SchoolVolumePage school={PRODUCTION} />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function schoolRoutes<E extends SchoolExercise>(school: School<E>) {
  return (
    <Route key={school.id} path={school.id}>
      <Route index element={<SchoolPage school={school} />} />
      <Route path=":volume" element={<SchoolVolumePage key={school.id} school={school} />} />
      <Route path=":volume/:exercise" element={<SchoolExercisePage key={school.id} school={school} />} />
    </Route>
  );
}
