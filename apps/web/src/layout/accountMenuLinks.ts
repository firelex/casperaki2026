/** A link in the account menu. */
export interface AccountMenuLink {
  readonly label: string;
  readonly to: string;
}

/** The account menu's links: for admins, Suggestions and the sample catalog (the pages of each section are in the
 *  header, SiteHeader). */
export function accountMenuLinks({ isAdmin }: { isAdmin: boolean }): AccountMenuLink[] {
  return isAdmin
    ? [
        { label: 'Suggestions', to: '/suggestions' },
        { label: 'Sample catalog', to: '/catalog' },
      ]
    : [];
}
