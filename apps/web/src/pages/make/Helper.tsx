import { useEffect, useRef } from 'react';

import { HelperPanel, askStream } from '@casperaki64/suite/helper.js';
import '@casperaki64/suite/helper.css';

import { useAuth } from '../../auth/AuthContext';

/**
 * MAKE's right panel: the helper (POST /api/assistant/make-chat), which explains and asks, and never does the work.
 * It is Casperaki 64's helper panel (HelperPanel from firelex/casperaki64 packages/suite, the same as casperaki code's
 * "Ask for help"); it is sent what is open (`work`) as each message goes, and which tab the child is on (`part`).
 * Signed out it asks to sign in. The chat is not saved: a new tab or page starts it again.
 * `route`: another helper route instead (a class play's, which reads the play itself): its address and what it is sent
 * besides the message and the history.
 */
export interface HelperRoute {
  readonly url: string;
  readonly extra: Record<string, unknown>;
}

export function Helper({ part, hello, work, route }: { part: string; hello: string; work: { title: string; text: string } | null; route?: HelperRoute }) {
  const { user, signIn } = useAuth();
  const box = useRef<HTMLDivElement>(null);
  // What is open when a message is sent, not when the panel was made.
  const workNow = useRef(work);
  workNow.current = work;

  useEffect(() => {
    if (!user) return;
    const root = box.current;
    if (!root) throw new Error('Helper: its box is not mounted');
    const history: { role: 'user' | 'assistant'; content: string }[] = [{ role: 'assistant', content: hello }];
    const stop = new AbortController();
    const panel = new HelperPanel(root, {
      hello,
      ask: async (question: string) => {
        panel.question(question);
        panel.setBusy(true);
        let answer: string;
        try {
          const body = route ? { message: question, history: history.slice(), chatId: null, ...route.extra } : { message: question, history: history.slice(), part, work: workNow.current, chatId: null };
          answer = await askStream(route?.url ?? '/api/assistant/make-chat', body, (sofar) => panel.partial(sofar), stop.signal);
        } catch (e) {
          if (stop.signal.aborted) return; // the panel has gone (another tab)
          panel.setBusy(false);
          panel.problem(`The helper could not answer: ${(e as Error).message}`);
          return;
        }
        panel.setBusy(false);
        panel.answer(answer);
        history.push({ role: 'user', content: question }, { role: 'assistant', content: answer });
      },
    });
    return () => {
      stop.abort();
      root.replaceChildren();
    };
  }, [user, part, hello, route?.url, JSON.stringify(route?.extra)]);

  if (!user) {
    return (
      <>
        <h2 className="helper-title">Ask for help</h2>
        <div className="make-panel-body">
          <p className="make-bubble">{hello}</p>
          <button type="button" className="make-go" onClick={signIn}>
            Sign in to ask
          </button>
        </div>
      </>
    );
  }
  return <div ref={box} className="make-chat" />;
}
