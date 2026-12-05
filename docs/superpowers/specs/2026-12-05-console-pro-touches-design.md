# Studio console: pro touches

Date: 2026-12-05. Status: approved by the owner ("1-4, okay").

Studio's mixer (apps/web/src/editor/sequencer/Mixer.tsx) gets four habits Logic and Pro Tools users expect. Interface
only: no engine changes.

1. **Peak hold and clip lights.** Every meter (tracks, group buses, returns, master) holds its highest reading for
   about 1.5 s (a thin line), and a red clip light at the top latches when a reading reaches 0 dBFS or above, until
   the user clicks it (clicking any clip light clears all, as in Pro Tools: Option/Alt-click clears all; a plain click
   clears that one — builder's call, say which).
2. **Fader handling.** In Pro mode: Shift-drag (or Cmd/Ctrl-drag) moves the fader in fine steps (a quarter of the
   normal speed); Option/Alt-click resets it to the standard level (double-click keeps working); clicking the dB value
   under the fader opens a small number field: type a value in dB, Enter applies, Escape cancels, out-of-range values
   are refused with a message (no silent clamping). Sends get the same Shift/Alt behaviour.
3. **Solo and mute shortcuts.** Option/Alt-click Solo: solo only this track (all other solos off). Cmd/Ctrl-click
   Mute: mute every other track (this one unmuted). Returns (reverb, delay, chorus) stay audible when tracks are
   soloed ("solo safe"), so a soloed track keeps its reverb; check whether this is already so and make it so if not.
4. **A/B with the standard mix.** A two-state button in the Pro bar: "Your mix" / "Standard mix". While "Standard mix"
   is on, the song plays with the standard mix (no overrides), the console shows the standard values, and controls are
   read-only; switching back restores the user's mix exactly. Works while playing, without reloading the song. The
   user's overrides are never changed or saved by switching.

Constraints: same look as the console now; keyboard focus visible; tooltips name the shortcuts; no fallbacks; tests
for the pure logic (peak hold timing, clip latch, fine-drag maths, typed-value parsing, solo/mute rules, A/B state).
