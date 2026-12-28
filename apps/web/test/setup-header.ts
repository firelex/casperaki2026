// Every page carries the site's header (src/layout/SiteHeader.tsx). Its two menus are @teamsuzie/ui dropdowns, which
// load their own copy of React under Node and cannot render here: they stand in as marked spans, named for what they are.
import { createElement } from 'react';
import { vi } from 'vitest';

vi.mock('../src/layout/AccountMenu', () => ({ AccountMenu: () => createElement('span', { 'data-account-menu': '' }) }));
vi.mock('../src/layout/SectionsMenu', () => ({ SectionsMenu: () => createElement('span', { 'data-sections-menu': '' }) }));

// Casperaki 64's menu and guard (@casperaki64/suite, src/layout/Casperaki64Bar.tsx) are browser code: the menu is a web
// component (it renders here as its bare <casperaki-menu> tag, its attributes checked) and the guard asks the parent
// server once a minute. Neither runs under Node: the bar's tests see the tag, and the guard does nothing.
vi.mock('@casperaki64/suite/menu.js', () => ({}));
vi.mock('@casperaki64/suite/suite.js', () => ({ suiteGuard: () => () => {} }));
vi.mock('@casperaki64/suite/suite.css', () => ({}));
vi.mock('@casperaki64/suite/book.css', () => ({}));
vi.mock('@casperaki64/suite/helper.css', () => ({}));
