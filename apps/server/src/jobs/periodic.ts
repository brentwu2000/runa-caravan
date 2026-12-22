// A job loop that never overlaps itself and can be drained on shutdown: start() runs the
// task now and then every intervalMs (skipped while the previous run is still going), stop()
// cancels future runs, drain() waits for the run in flight so its Redis lock is released.
export class Periodic {
  private timer: NodeJS.Timeout | undefined;
  private inflight: Promise<void> | undefined;

  constructor(
    private readonly intervalMs: number,
    private readonly task: () => Promise<unknown>,
    private readonly onError: (err: unknown) => void,
  ) {}

  /** Runs the task unless a run is in flight. */
  run(): void {
    if (this.inflight !== undefined) return;
    this.inflight = this.task()
      .then(() => undefined)
      .catch(this.onError)
      .finally(() => {
        this.inflight = undefined;
      });
  }

  start(): void {
    this.timer = setInterval(() => this.run(), this.intervalMs);
    this.timer.unref();
    this.run();
  }

  stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }

  async drain(): Promise<void> {
    await this.inflight;
  }
}
