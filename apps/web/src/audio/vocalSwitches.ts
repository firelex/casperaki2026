// The Dry switch (docs/superpowers/specs/2026-12-05-vocal-render-design.md): while on, the playback requests ask the
// brain for the song with its vocals dry (no vocal chain, no vocal FX) and the live player switches the engine's vocal
// group dry (no reverb, delay or chorus sends, its bus plugins bypassed). Listening only: never saved, never in a
// render or export. Set through livePlayer.setDryVocals, which reloads what plays.
let dry = false;

export const dryVocalsSwitch = {
  get: (): boolean => dry,
  set: (on: boolean): void => {
    dry = on;
  },
};
