import { useSyncExternalStore } from 'react';

import { useLiveState } from '../audio/useLivePlayer';
import { useSaver } from '../state/autosave';
import { useSession } from '../state/session';
import { useApplying, useTasks } from '../state/tasks';
import { tasksOnSong, type ProducerEditState, type ProducerInputs } from './bridge';
import { editsInFlight, subscribeEditsInFlight } from './editsInFlight';

/** Gathers what the Studio already keeps about edits and tasks, for useProducerBridge: the open song's tasks only,
 *  and a task result going into the open song only. */
export function useProducerState(): { state: ProducerEditState; tasks: ProducerInputs['tasks'] } {
  const live = useLiveState();
  const { saver, status } = useSaver();
  const { activeSong, editorDirty } = useSession();
  const applying = useApplying();
  const editing = useSyncExternalStore(subscribeEditsInFlight, editsInFlight) > 0;
  const { data: tasks } = useTasks();
  const openId = activeSong ? saver.versionOf(activeSong.id) : undefined;
  return {
    state: {
      playing: live.status === 'playing',
      ended: live.status === 'ended',
      editing,
      saveState: status.state,
      applying: openId !== undefined && applying.songId !== undefined && saver.versionOf(applying.songId) === openId,
      loading: live.status === 'loading',
      unsaved: editorDirty,
      muted: live.muted,
      soloed: live.solo,
    },
    tasks: tasks && (openId !== undefined ? tasksOnSong(tasks, openId, (id) => saver.versionOf(id)) : []),
  };
}
