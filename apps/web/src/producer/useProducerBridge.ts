import { useEffect, useRef, useSyncExternalStore } from 'react';

import { livePlayer } from '../audio/livePlayer';
import { useLiveState } from '../audio/useLivePlayer';
import { useApplying, useTasks } from '../state/tasks';
import { useSaver } from '../state/autosave';
import { installProducerBridge, type ProducerEditState, type ProducerInputs, type SongFacts } from './bridge';
import { editsInFlight, subscribeEditsInFlight } from './editsInFlight';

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
        read: () => latest.current,
      }),
    [],
  );
}

/** Gathers what the Studio already keeps about edits and tasks, for useProducerBridge. */
export function useProducerState(): { state: ProducerEditState; tasks: ProducerInputs['tasks'] } {
  const live = useLiveState();
  const { status } = useSaver();
  const applying = useApplying();
  const editing = useSyncExternalStore(subscribeEditsInFlight, editsInFlight) > 0;
  const { data: tasks } = useTasks();
  return {
    state: { playing: live.status === 'playing', editing, saveState: status.state, applying: applying.songId !== undefined, loading: live.status === 'loading' },
    tasks,
  };
}
