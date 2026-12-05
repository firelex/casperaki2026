// The live casting's clock (docs/superpowers/specs/2026-12-05-realtime-casting-design.md, "The live player"): the
// audio context's time since Play, minus the time spent paused, so the pictures follow the sound and never drift.

export class LiveClock {
  private startedAt: number | null = null;
  private before = 0;

  constructor(private readonly ctx: { readonly currentTime: number }) {}

  get running(): boolean {
    return this.startedAt !== null;
  }

  /** Seconds of the show played so far (0 before the first start). */
  get seconds(): number {
    return this.before + (this.startedAt === null ? 0 : this.ctx.currentTime - this.startedAt);
  }

  start(): void {
    if (this.startedAt !== null) throw new Error('LiveClock: already running');
    this.startedAt = this.ctx.currentTime;
  }

  /** Jumps to `seconds` of the show; a running clock runs on from there. */
  seek(seconds: number): void {
    if (!(seconds >= 0)) throw new Error(`LiveClock: cannot seek to ${seconds} s`);
    this.before = seconds;
    if (this.startedAt !== null) this.startedAt = this.ctx.currentTime;
  }

  pause(): void {
    if (this.startedAt === null) throw new Error('LiveClock: not running');
    this.before += this.ctx.currentTime - this.startedAt;
    this.startedAt = null;
  }
}
