// Dev-only shifted server clock (never in production): now() = Date.now() + offset. Lets a
// local server cross a Taipei midnight or a Monday week rollover end to end (daily limits,
// guild boss week, weekly boards, MVP schedule) without editing the database. The offset
// starts at DEV_CLOCK_OFFSET_MS and only moves forward (POST /v1/admin/dev/clock), so
// timestamps already written are never in the future of the clock.
export class DevClock {
  constructor(
    private offset = 0,
    private readonly base: () => number = () => Date.now(),
  ) {
    if (!Number.isFinite(offset) || offset < 0) throw new Error('dev clock offset must be >= 0');
  }

  readonly now = (): number => this.base() + this.offset;

  get offsetMs(): number {
    return this.offset;
  }

  /** Moves the clock forward by ms (>= 0); returns the new offset. */
  advance(ms: number): number {
    if (!Number.isFinite(ms) || ms < 0) throw new Error('the dev clock only moves forward');
    this.offset += ms;
    return this.offset;
  }
}
