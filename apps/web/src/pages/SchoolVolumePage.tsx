import { Link, useParams } from 'react-router-dom';

import { SchoolHeader } from '../layout/SchoolHeader';
import { ReadAboutVolume } from '../learn/ReadAboutIt';
import { findVolume, type SchoolCatalogue, type SchoolItem } from '../schools/school';

/** A volume of a school: its exercises as cards (number, title and what each teaches), each opening the
 *  exercise, in the look of the school's page (Discover's, in MAKE's purple). An address that names no volume shows
 *  an error naming it. */
export function SchoolVolumePage<I extends SchoolItem>({ school }: { school: SchoolCatalogue<I> }) {
  const params = useParams<{ volume: string }>();
  if (params.volume === undefined) throw new Error('SchoolVolumePage: the route has no :volume');
  const found = findVolume(school, params.volume);
  return (
    <div className="suite-page flex h-screen w-screen flex-col overflow-hidden text-white">
      <SchoolHeader />
      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="sc-main flex flex-col gap-6">
          <nav className="sc-back" aria-label="Breadcrumb">
            <Link to={`/schools/${school.id}`} className="inline-flex min-h-[44px] items-center">
              ‹ {school.title}
            </Link>
          </nav>
          {'error' in found ? (
            <p className="sc-lead" role="alert">
              {found.error}
            </p>
          ) : (
            <>
              <div className="-mt-4 flex flex-col gap-3">
                <small className="sc-kicker">Volume {found.volume.number}</small>
                <h1 className="sc-title sc-title-volume">{found.volume.title}</h1>
                <p className="sc-lead">{found.volume.topic}</p>
              </div>
              <ReadAboutVolume school={school.id} volume={found.volume.number} />
              {found.volume.exercises.length === 0 ? (
                <p className="sc-card sc-card-soon sc-lead">
                  Coming soon: the {school.itemName}s of this volume are not written yet.
                </p>
              ) : (
                <div className="sc-cards sc-cards-small">
                  {found.volume.exercises.map((e) => (
                    <Link
                      key={e.number}
                      to={`/schools/${school.id}/${found.volume.number}/${e.number}`}
                      className="sc-card sc-card-small"
                      data-exercise-card
                    >
                      <span className="sc-badge">{e.number}</span>
                      <b className="sc-card-name">{e.title}</b>
                      <span className="sc-card-topic">{e.teaches}</span>
                      <small className="sc-card-foot">{school.cardNote(e)}</small>
                    </Link>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
