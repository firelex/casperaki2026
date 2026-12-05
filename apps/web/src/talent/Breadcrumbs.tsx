// Where a 1 in 360 page sits: "1 in 360 › Your singers › Mia". Every crumb but the last is a link.
import { Fragment } from 'react';
import { Link } from 'react-router-dom';

export interface Crumb {
  readonly label: string;
  /** Where the crumb leads; the last crumb (this page) has none. */
  readonly to?: string;
}

/** The trail after "1 in 360" (which always comes first and leads to /talent). */
export function Breadcrumbs({ trail }: { trail: readonly Crumb[] }) {
  const crumbs: readonly Crumb[] = [{ label: '1 in 360', to: '/talent' }, ...trail];
  return (
    <nav aria-label="Breadcrumbs" className="text-[14px] text-white/55">
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <Fragment key={`${i}-${c.label}`}>
              {i > 0 ? (
                <li aria-hidden="true" className="text-white/35">
                  ›
                </li>
              ) : null}
              <li className="min-w-0 truncate">
                {last || c.to === undefined ? (
                  <span aria-current={last ? 'page' : undefined} className={last ? 'text-white/85' : undefined}>
                    {c.label}
                  </span>
                ) : (
                  <Link to={c.to} className="hover:text-white">
                    {c.label}
                  </Link>
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
