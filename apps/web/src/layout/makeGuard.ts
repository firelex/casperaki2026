import { useEffect } from 'react';

import { suiteGuard } from '@casperaki64/suite/suite.js';

import { CASPERAKI64 } from './suite';

/**
 * The parents' rules for MAKE (make·words, make·music and its lessons): while a page with Casperaki 64's bar is open,
 * suiteGuard (firelex/casperaki64 packages/suite) counts the child's minutes and covers MAKE when the parents switched
 * it off or the day's time is up. It asks this app's brain (/api/parent/, which asks the parent server), and only for
 * a Casperaki 64 login (/api/parent/who): casperaki.com's other visitors are not guarded. One guard for all the bars
 * on screen, kept across a move from one MAKE page to the next.
 */
let users = 0;
let stop: (() => void) | null = null;
let starting = false;

function start() {
  starting = true;
  void fetch('/api/parent/who', { cache: 'no-store' })
    .then(async (r) => {
      if (!r.ok) throw new Error(`MAKE's guard: /api/parent/who answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
      return (await r.json()) as { login: string | null };
    })
    .then(({ login }) => {
      starting = false;
      if (login && users > 0 && !stop) stop = suiteGuard('make', { api: '/api/parent', home: CASPERAKI64 });
    });
}

export function useMakeGuard() {
  useEffect(() => {
    users += 1;
    if (!stop && !starting) start();
    return () => {
      users -= 1;
      // The next MAKE page mounts its bar straight after: stop only if none has by then.
      setTimeout(() => {
        if (users === 0 && stop) {
          stop();
          stop = null;
        }
      }, 0);
    };
  }, []);
}
