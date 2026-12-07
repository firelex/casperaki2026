// Every page carries the site's header (src/layout/SiteHeader.tsx). Its two menus are @teamsuzie/ui dropdowns, which
// load their own copy of React under Node and cannot render here: they stand in as marked spans, named for what they are.
import { createElement } from 'react';
import { vi } from 'vitest';

vi.mock('../src/layout/AccountMenu', () => ({ AccountMenu: () => createElement('span', { 'data-account-menu': '' }) }));
vi.mock('../src/layout/SectionsMenu', () => ({ SectionsMenu: () => createElement('span', { 'data-sections-menu': '' }) }));
