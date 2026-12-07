// The top of 1 in 360's pages: the site's header (SiteHeader, as on every page) with 1 in 360's two places in its row
// under it, Your castings and Your singers; then, inside the page, the breadcrumbs (TalentTop).
import { SectionNav, SiteHeader } from '../layout/SiteHeader';
import { Breadcrumbs, type Crumb } from './Breadcrumbs';

export function TalentHeader() {
  return (
    <SiteHeader>
      <SectionNav
        label="1 in 360"
        links={[
          { label: 'Your castings', to: '/talent', end: true },
          { label: 'Your singers', to: '/talent/singers' },
        ]}
      />
    </SiteHeader>
  );
}

/** Where a 1 in 360 page sits, at the top of its content (`trail`: the crumbs after "1 in 360"). The header
 *  (TalentHeader) is above the page's content. */
export function TalentTop({ trail, className = 'mb-8' }: { trail: readonly Crumb[]; className?: string }) {
  return (
    <div className={className}>
      <Breadcrumbs trail={trail} />
    </div>
  );
}
