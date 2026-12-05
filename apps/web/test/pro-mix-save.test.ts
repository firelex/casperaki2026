import { afterEach, describe, expect, it, vi } from 'vitest';

const saveMix = vi.fn(async (_id: string, _mix: unknown) => undefined);
vi.mock('../src/api/songs', () => ({ songsApi: { saveMix: (id: string, mix: unknown) => saveMix(id, mix) } }));
vi.mock('../src/audio/livePlayer', () => ({ livePlayer: { proMix: () => undefined, forgetMixes: () => undefined, getState: () => ({ key: undefined, status: 'idle' }) } }));

const { changeLane, openProMix, setProMixVersionOf } = await import('../src/audio/proMix');

describe('saving the Pro mix', () => {
  afterEach(() => {
    vi.useRealTimers();
    saveMix.mockClear();
  });

  it("keeps a recipe's appended plugins when every fader is back at the standard level", async () => {
    vi.useFakeTimers();
    setProMixVersionOf((id) => id);
    const inserts = { electricGuitars: [{ factory: 'makeHuge', params: [0.5] }] };
    openProMix('song-1', { lanes: {}, buses: {}, inserts });
    changeLane(undefined, ['Guitar'], { volumeDb: 2 });
    changeLane(undefined, ['Guitar'], { volumeDb: 0 });
    await vi.runAllTimersAsync();
    expect(saveMix).toHaveBeenCalled();
    expect(saveMix.mock.calls.at(-1)![1]).toEqual({ lanes: {}, buses: {}, inserts });
  });

  it('saves "no changes" when nothing at all is changed', async () => {
    vi.useFakeTimers();
    setProMixVersionOf((id) => id);
    openProMix('song-2', { lanes: {}, buses: {} });
    changeLane(undefined, ['Bass'], { volumeDb: 3 });
    changeLane(undefined, ['Bass'], { volumeDb: 0 });
    await vi.runAllTimersAsync();
    expect(saveMix.mock.calls.at(-1)![1]).toBeNull();
  });
});
