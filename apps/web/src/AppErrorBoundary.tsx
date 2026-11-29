import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '@teamsuzie/ui';

// The top-level error boundary: when rendering throws anywhere in the app, the page shows the error's message and a
// Reload button instead of going blank. It does not retry: the page stays on the error until the person reloads.

/** What the page shows after a render threw: the message, and Reload. */
export function AppErrorView({ message }: { message: string }) {
  return (
    <div role="alert" className="fixed inset-0 flex flex-col items-center justify-center gap-4 bg-bg px-6 text-center text-fg">
      <p className="text-[15px] font-semibold">Something went wrong.</p>
      <p className="max-w-[640px] whitespace-pre-wrap break-words font-mono text-[13px] text-muted">{message}</p>
      <Button type="button" onClick={() => window.location.reload()}>
        Reload
      </Button>
    </div>
  );
}

export class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | undefined }> {
  override state: { error: Error | undefined } = { error: undefined };

  /** A thrown value that is not an Error is shown as its text. */
  static getDerivedStateFromError(thrown: unknown): { error: Error } {
    return { error: thrown instanceof Error ? thrown : new Error(String(thrown)) };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    // Kept in the console with where it happened (React logs the error itself too).
    console.error('The app failed to render:', error, info.componentStack);
  }

  override render(): ReactNode {
    const { error } = this.state;
    return error === undefined ? this.props.children : <AppErrorView message={error.message} />;
  }
}
