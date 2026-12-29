/** A link in the account menu. */
export interface AccountMenuLink {
  readonly label: string;
  readonly to: string;
}

/** The account menu's links: Your account for the holder of a casperaki.com account (signed in here, not a child's
 *  or a login through the MAKE bridge), and for admins, Suggestions and the sample catalog (the pages of each section
 *  are in the header, SiteHeader). */
export function accountMenuLinks({ isAdmin, accountHolder = false }: { isAdmin: boolean; accountHolder?: boolean }): AccountMenuLink[] {
  return [
    ...(accountHolder ? [{ label: 'Your account', to: '/account' }] : []),
    ...(isAdmin
      ? [
          { label: 'Suggestions', to: '/suggestions' },
          { label: 'Sample catalog', to: '/catalog' },
        ]
      : []),
  ];
}
