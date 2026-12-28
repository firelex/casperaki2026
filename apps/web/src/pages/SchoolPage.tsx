import { Link } from 'react-router-dom';

import { SchoolHeader } from '../layout/SchoolHeader';
import { SchoolBooks } from '../learn/ReadAboutIt';
import type { SchoolCatalogue, SchoolItem } from '../schools/school';
import { srcSet } from './start/images';

/** Each school's picture, lit magenta and violet like Studio's (owner, 2026-12-21). */
const PICTURE: Record<SchoolCatalogue<SchoolItem>['id'], string> = {
  piano: '/make/piano.webp',
  drums: '/make/drums.webp',
  production: '/make/production.webp',
};

/**
 * A school (docs/superpowers/specs/2026-11-29-piano-school-design.md), in the look of Casperaki 64's Discover (owner,
 * 2026-12-28), in MAKE's purple: the school's name large in the pixel font with its intro beside a picture card that
 * starts the first volume with exercises, its settings, then the volumes as glowing cards. Volumes without exercises
 * yet show the shape of the school, marked "Coming soon", and are not links.
 */
export function SchoolPage<I extends SchoolItem>({ school }: { school: SchoolCatalogue<I> }) {
  const first = school.volumes.find((v) => v.exercises.length > 0);
  const picture = PICTURE[school.id];
  return (
    <div className="suite-page flex h-screen w-screen flex-col overflow-hidden text-white">
      <SchoolHeader />
      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="sc-main">
          <section className="sc-hero">
            <div className="sc-hero-text">
              <h1 className="sc-title">{school.title}</h1>
              <p className="sc-lead">{school.intro}</p>
              <SchoolBooks school={school.id} />
            </div>
            {first ? (
              <Link to={`/schools/${school.id}/${first.number}`} className="sc-start">
                <img src={picture} srcSet={srcSet(picture)} sizes="(max-width: 900px) 100vw, 26vw" alt="" className="sc-start-pic" />
                <span className="sc-start-text">
                  <small>Start here</small>
                  <b>{first.title}</b>
                  <span>
                    Volume {first.number}: {first.topic}
                  </span>
                </span>
              </Link>
            ) : (
              <img src={picture} srcSet={srcSet(picture)} sizes="(max-width: 900px) 100vw, 26vw" alt="" className="sc-start sc-start-pic" />
            )}
          </section>
          {school.Settings ? (
            <div className="sc-settings">
              <school.Settings />
            </div>
          ) : null}
          <h2 className="sc-section">Volumes</h2>
          <div className="sc-cards">
            {school.volumes.map((v) => {
              const ready = v.exercises.length > 0;
              const body = (
                <>
                  <span className="sc-badge">{v.number}</span>
                  <b className="sc-card-title">{v.title}</b>
                  <span className="sc-card-topic">{v.topic}</span>
                  <small className="sc-card-foot">{ready ? `${v.exercises.length} ${school.itemName}s` : 'Coming soon'}</small>
                </>
              );
              return ready ? (
                <Link key={v.number} to={`/schools/${school.id}/${v.number}`} className="sc-card" aria-label={`Volume ${v.number}: ${v.title}`}>
                  {body}
                </Link>
              ) : (
                <div key={v.number} className="sc-card sc-card-soon" aria-disabled="true">
                  {body}
                </div>
              );
            })}
          </div>
          {school.sections?.length ? (
            <>
              <h2 className="sc-section">More</h2>
              <div className="sc-cards">
                {school.sections.map((s) => (
                  <Link key={s.to} to={s.to} className="sc-card sc-card-section">
                    <b className="sc-card-title">{s.title}</b>
                    <span className="sc-card-topic">{s.topic}</span>
                    <small className="sc-card-foot">{s.note}</small>
                  </Link>
                ))}
              </div>
            </>
          ) : null}
        </div>
      </main>
    </div>
  );
}
