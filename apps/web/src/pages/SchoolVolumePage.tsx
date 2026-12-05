import { Link, useParams } from 'react-router-dom';
import { Card } from '@teamsuzie/ui';

import { SchoolHeader } from '../layout/SchoolHeader';
import { findVolume, type SchoolCatalogue, type SchoolItem } from '../schools/school';

/** A volume of a school: its exercises as cards (number, title and what each teaches), each opening the
 *  exercise. An address that names no volume shows an error naming it. */
export function SchoolVolumePage<I extends SchoolItem>({ school }: { school: SchoolCatalogue<I> }) {
  const params = useParams<{ volume: string }>();
  if (params.volume === undefined) throw new Error('SchoolVolumePage: the route has no :volume');
  const found = findVolume(school, params.volume);
  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-bg text-white">
      <SchoolHeader />
      <main className="min-h-0 flex-1 overflow-y-auto bg-[#1b1c1f] px-4 py-8 sm:px-6">
        <div className="mx-auto flex max-w-[1100px] flex-col gap-6">
          <nav className="text-[14px] text-white/55" aria-label="Breadcrumb">
            <Link to={`/schools/${school.id}`} className="inline-flex min-h-[44px] items-center hover:text-white">
              ‹ {school.title}
            </Link>
          </nav>
          {'error' in found ? (
            <p className="text-[15px] text-err" role="alert">
              {found.error}
            </p>
          ) : (
            <>
              <div className="-mt-4">
                <h1 className="text-[22px] font-semibold">
                  Volume {found.volume.number}: {found.volume.title}
                </h1>
                <p className="mt-1 text-[14px] text-white/55">{found.volume.topic}</p>
              </div>
              {found.volume.exercises.length === 0 ? (
                <p className="rounded-[12px] border border-dashed border-line bg-panel p-6 text-[14px] text-white/60">
                  Coming soon: the {school.itemName}s of this volume are not written yet.
                </p>
              ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4">
                  {found.volume.exercises.map((e) => (
                    <Link
                      key={e.number}
                      to={`/schools/${school.id}/${found.volume.number}/${e.number}`}
                      className="block min-h-[44px] rounded-[12px] focus-visible:outline-2 focus-visible:outline-white"
                      data-exercise-card
                    >
                      <Card className="flex h-full flex-col gap-1.5 rounded-[12px] border-line bg-panel p-4 text-white transition-colors hover:border-white/50">
                        <span className="flex items-baseline gap-2">
                          <span className="font-mono text-[20px] font-semibold text-accent">{e.number}</span>
                          <span className="text-[16px] font-semibold">{e.title}</span>
                        </span>
                        <span className="text-[13px] leading-snug text-white/60">{e.teaches}</span>
                        <span className="mt-auto pt-1 text-[12px] text-white/40">
                          {school.cardNote(e)}
                        </span>
                      </Card>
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
