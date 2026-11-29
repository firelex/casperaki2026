// A top-level error boundary: when rendering throws, the page shows the error's message and a Reload button (no blank
// page, no swallowing, no retry loop).

import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { AppErrorBoundary, AppErrorView } from '../src/AppErrorBoundary';

describe('the top-level error boundary', () => {
  it('keeps the thrown error, and a thrown non-error as its text', () => {
    const err = new Error('the vocal-fx artifact "x" has no vocalFx');
    expect(AppErrorBoundary.getDerivedStateFromError(err)).toEqual({ error: err });
    expect(AppErrorBoundary.getDerivedStateFromError('boom').error.message).toBe('boom');
  });

  it('renders its children while nothing has thrown', () => {
    const html = renderToStaticMarkup(createElement(AppErrorBoundary, null, createElement('p', null, 'the app')));
    expect(html).toBe('<p>the app</p>');
  });

  it('after a throw, shows only the message and a Reload button', () => {
    const b = new AppErrorBoundary({ children: createElement('p', null, 'the app') });
    b.state = AppErrorBoundary.getDerivedStateFromError(new Error('the vocal-fx artifact "x" has no vocalFx'));
    const html = renderToStaticMarkup(b.render() as React.ReactElement);
    expect(html).toContain('the vocal-fx artifact &quot;x&quot; has no vocalFx');
    expect(html).toContain('>Reload<');
    expect(html).not.toContain('the app');
    expect(html).toContain('role="alert"');
  });

  it('the error view names the message', () => {
    const html = renderToStaticMarkup(createElement(AppErrorView, { message: 'broken' }));
    expect(html).toContain('broken');
    expect(html).toContain('>Reload<');
  });
});
