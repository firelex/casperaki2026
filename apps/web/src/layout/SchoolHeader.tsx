import { SCHOOL_ENTRIES } from '../schools/entries';
import { SectionNav, SiteHeader } from './SiteHeader';

/** The schools' header: the site's header (SiteHeader, as on every page) with the schools in Learn's row under it. */
export function SchoolHeader() {
  return (
    <SiteHeader>
      <SectionNav label="Schools" links={SCHOOL_ENTRIES.map((s) => ({ label: s.name, to: s.to }))} />
    </SiteHeader>
  );
}
