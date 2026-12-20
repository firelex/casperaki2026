import { Link } from 'react-router-dom';
import { Card } from '@teamsuzie/ui';

import { SchoolHeader } from '../layout/SchoolHeader';
import type { SchoolCatalogue, SchoolItem } from '../schools/school';

/**
 * A school (docs/superpowers/specs/2026-11-29-piano-school-design.md): its volumes, one after the other. Those without
 * exercises yet show the shape of the school, greyed out as "Coming soon" with their topic, and are not links.
 */
export function SchoolPage<I extends SchoolItem>({ school }: { school: SchoolCatalogue<I> }) {
  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-bg text-white">
      <SchoolHeader />
      <main className="min-h-0 flex-1 overflow-y-auto bg-[#1b1c1f] px-4 py-8 sm:px-6">
        <div className="mx-auto flex max-w-[960px] flex-col gap-6">
          <div>
            <h1 className="text-[22px] font-semibold">{school.title}</h1>
            <p className="mt-1 max-w-[70ch] text-[14px] text-white/55">{school.intro}</p>
          </div>
          {school.Settings ? <school.Settings /> : null}
            <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4">
              {school.volumes.map((v) => {
                const ready = v.exercises.length > 0;
                const body = (
                  <Card
                    className={`flex h-full flex-col gap-2 rounded-[12px] border-line p-5 ${
                      ready ? 'bg-panel text-white transition-colors hover:border-white/50' : 'bg-panel/50 text-white/40'
                    }`}
                  >
                    <span className={`text-[12px] font-semibold uppercase tracking-wide ${ready ? 'text-accent' : 'text-white/35'}`}>Volume {v.number}</span>
                    <span className={`text-[17px] font-semibold ${ready ? 'text-white' : 'text-white/45'}`}>{v.title}</span>
                    <span className="text-[13px] leading-snug">{v.topic}</span>
                    <span className={`mt-auto pt-2 text-[13px] ${ready ? 'text-white/70' : 'italic text-white/40'}`}>
                      {ready ? `${v.exercises.length} exercises` : 'Coming soon'}
                    </span>
                  </Card>
                );
                return ready ? (
                  <Link key={v.number} to={`/schools/${school.id}/${v.number}`} className="block min-h-[44px] rounded-[12px] focus-visible:outline-2 focus-visible:outline-white">
                    {body}
                  </Link>
                ) : (
                  <div key={v.number} aria-disabled="true">
                    {body}
                  </div>
                );
              })}
              {(school.sections ?? []).map((s) => (
                <Link key={s.to} to={s.to} className="block min-h-[44px] rounded-[12px] focus-visible:outline-2 focus-visible:outline-white">
                  <Card className="flex h-full flex-col gap-2 rounded-[12px] border-line bg-panel p-5 text-white transition-colors hover:border-white/50">
                    <span className="text-[12px] font-semibold uppercase tracking-wide text-accent">Section</span>
                    <span className="text-[17px] font-semibold text-white">{s.title}</span>
                    <span className="text-[13px] leading-snug">{s.topic}</span>
                    <span className="mt-auto pt-2 text-[13px] text-white/70">{s.note}</span>
                  </Card>
                </Link>
              ))}
            </div>
        </div>
      </main>
    </div>
  );
}
