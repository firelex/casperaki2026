import { useEffect, useRef } from 'react';

import { livePlayer } from '../audio/livePlayer';
import { installProducerBridge, type ProducerEditState, type ProducerInputs, type SongFacts } from './bridge';

/** Installs the producer bridge on `window` while mounted, when the session flag is set (bridge.ts). */
export function useProducerBridge(facts: SongFacts, state: ProducerEditState, tasks: ProducerInputs['tasks']): void {
  const latest = useRef<ProducerInputs>({ facts, state, tasks });
  latest.current = { facts, state, tasks };
  useEffect(
    () =>
      installProducerBridge({
        window,
        storage: window.sessionStorage,
        now: () => performance.timeOrigin + performance.now(),
        tapOutput: () => livePlayer.tapOutput(),
        closeTap: () => livePlayer.closeTap(),
        read: () => latest.current,
      }),
    [],
  );
}
