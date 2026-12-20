// The timeline with a song, then with the song closed (React's rules of hooks): the view used to run some twenty hooks
// after its "No song loaded." return, so a song closing while the view was mounted threw "Rendered fewer hooks than
// expected". The view now renders the timeline as a component of its own, only while a song is open. The web tests run
// in node without a DOM: a minimal stand-in for the few DOM calls React makes is enough to mount, re-render and unmount
// the view for real (react-dom/client), with the timeline itself (TimelineBody) replaced by a stand-in that uses hooks.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement, useEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Root } from 'react-dom/client';

import { makeFixtureSong } from './fixture';

const session: { viewSong: unknown } = { viewSong: undefined };
vi.mock('../src/state/session', () => ({ useSession: () => session }));
vi.mock('../src/editor/TimelineBody', () => ({
  TimelineBody: ({ model }: { model: { totalBars: number } }) => {
    // Hooks of its own, as the real timeline has.
    const [n] = useState(1);
    const ref = useRef(0);
    const bars = useMemo(() => model.totalBars * n, [model, n]);
    useEffect(() => {
      ref.current = bars;
    }, [bars]);
    return createElement('p', null, `timeline of ${bars} bars`);
  },
}));

/** A DOM node: just what react-dom/client calls to mount, update and remove elements and text. */
class FakeNode {
  readonly childNodes: FakeNode[] = [];
  parentNode: FakeNode | null = null;
  readonly attributes: Record<string, string> = {};
  readonly style: Record<string, string> = {};
  readonly namespaceURI = 'http://www.w3.org/1999/xhtml';
  ownerDocument: FakeNode;
  data = '';
  constructor(
    readonly nodeType: number,
    readonly nodeName: string,
    doc?: FakeNode,
  ) {
    this.ownerDocument = doc ?? this;
  }
  get tagName() {
    return this.nodeName;
  }
  get textContent(): string {
    return this.nodeType === 3 ? this.data : this.childNodes.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes.length = 0;
    if (v !== '') this.appendChild(new FakeNode(3, '#text', this.ownerDocument)).data = v;
  }
  get nodeValue() {
    return this.data;
  }
  set nodeValue(v: string) {
    this.data = v;
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get documentElement() {
    return this;
  }
  appendChild(c: FakeNode) {
    c.parentNode?.removeChild(c);
    c.parentNode = this;
    this.childNodes.push(c);
    return c;
  }
  insertBefore(c: FakeNode, before: FakeNode | null) {
    if (!before) return this.appendChild(c);
    c.parentNode?.removeChild(c);
    c.parentNode = this;
    this.childNodes.splice(this.childNodes.indexOf(before), 0, c);
    return c;
  }
  removeChild(c: FakeNode) {
    const i = this.childNodes.indexOf(c);
    if (i < 0) throw new Error('removeChild: not a child');
    this.childNodes.splice(i, 1);
    c.parentNode = null;
    return c;
  }
  setAttribute(k: string, v: string) {
    this.attributes[k] = String(v);
  }
  removeAttribute(k: string) {
    delete this.attributes[k];
  }
  addEventListener() {}
  removeEventListener() {}
  createElement(tag: string) {
    return new FakeNode(1, tag.toUpperCase(), this);
  }
  createTextNode(text: string) {
    const t = new FakeNode(3, '#text', this);
    t.data = text;
    return t;
  }
}

let doc: FakeNode;
beforeAll(() => {
  doc = new FakeNode(9, '#document');
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', { document: doc, event: undefined, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
});

describe('TimelineView: a song closing while the view is open', () => {
  it('renders the timeline with a song, then "No song loaded." without one, and the timeline again, without throwing', async () => {
    const { createRoot } = await import('react-dom/client');
    const { TimelineView } = await import('../src/editor/TimelineView');
    const client = new QueryClient();
    const container = doc.createElement('div');
    const view = () => createElement(QueryClientProvider, { client }, createElement(TimelineView));
    const errors: unknown[] = [];
    root = createRoot(container as unknown as Element, { onUncaughtError: (e) => errors.push(e), onCaughtError: (e) => errors.push(e) });

    session.viewSong = makeFixtureSong().song;
    act(() => root!.render(view()));
    expect(container.textContent).toMatch(/^timeline of \d+ bars$/);

    session.viewSong = undefined;
    act(() => root!.render(view()));
    expect(container.textContent).toBe('No song loaded.');

    session.viewSong = makeFixtureSong().song;
    act(() => root!.render(view()));
    expect(container.textContent).toMatch(/^timeline of \d+ bars$/);
    expect(errors).toEqual([]);
  });
});
