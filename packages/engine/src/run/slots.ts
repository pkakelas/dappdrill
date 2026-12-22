/**
 * Which tests go at the same time. So many work at once, each in a browser of its own. A test that only waits
 * (a bridge on its way) leaves its place to the next one while its browser stays open, up to `open` browsers.
 */
export class Slots {
  private working = 0;
  private opened = 0;
  private wake: (() => void)[] = [];

  constructor(
    private readonly atOnce: number,
    private readonly open = atOnce,
  ) {}

  /** Waits for a place and takes it. Give it back with leave(). */
  async take(): Promise<void> {
    while (this.working >= this.atOnce || this.opened >= this.open) await new Promise<void>((free) => this.wake.push(free));
    this.working++;
    this.opened++;
  }

  leave(): void {
    this.working--;
    this.opened--;
    this.free();
  }

  /**
   * Waits without holding the place. The test goes on the moment its wait is over, even when that is one more at
   * work than `atOnce` for a while: being held up would change what it sees.
   */
  readonly rest = async <T>(wait: () => Promise<T>): Promise<T> => {
    this.working--;
    this.free();
    try {
      return await wait();
    } finally {
      this.working++;
    }
  };

  private free(): void {
    const waiting = this.wake;
    this.wake = [];
    for (const go of waiting) go();
  }
}
