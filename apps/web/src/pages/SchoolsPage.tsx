import { Link } from 'react-router-dom';
import { Card } from '@teamsuzie/ui';

import { AppHeader } from '../layout/AppHeader';
import { PIANO_SCHOOL } from '../schools/piano/volumes';

/**
 * Schools (docs/superpowers/specs/2026-11-29-piano-school-design.md): the piano school, a child (with a parent) learning
 * at the piano, one volume after the other. Only volume 1 has its exercises yet; volumes 2-8 show the shape of the
 * school, greyed out as "Coming soon" with their topic, and are not links.
 */
export function SchoolsPage() {
  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-bg text-white">
      <AppHeader />
      <main className="min-h-0 flex-1 overflow-y-auto bg-[#1b1c1f] px-4 py-8 sm:px-6">
        <div className="mx-auto flex max-w-[960px] flex-col gap-6">
          <div>
            <h1 className="text-[22px] font-semibold">Schools</h1>
            <p className="mt-1 text-[14px] text-white/55">Watch, listen, then play along on your own instrument.</p>
          </div>
          <section className="flex flex-col gap-4" aria-labelledby="piano-school">
            <div>
              <h2 id="piano-school" className="text-[18px] font-semibold">
                Piano
              </h2>
              <p className="mt-1 text-[14px] text-white/55">
                A piano school for a young child: from middle C, one hand at a time, up to a little minuet for both hands. Eight volumes of twenty
                exercises.
              </p>
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4">
              {PIANO_SCHOOL.map((v) => {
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
                  <Link key={v.number} to={`/schools/piano/${v.number}`} className="block min-h-[44px] rounded-[12px] focus-visible:outline-2 focus-visible:outline-white">
                    {body}
                  </Link>
                ) : (
                  <div key={v.number} aria-disabled="true">
                    {body}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
