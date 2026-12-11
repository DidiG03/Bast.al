/**
 * Jungle Vault's reel motion, timed from the reference recording. Each of the five columns moves as one: the cells in a
 * column are windows onto the same strip, so a symbol crossing from one row to the next stays in line.
 *
 * At normal speed (times in ms, distances in cells, down positive):
 * - Start, all columns together: a quick lift of 0.19 over 50 ms, a 30 ms hold, then 180 ms speeding up (ease-in) to
 *   the running speed of 10 cells a second.
 * - Landing: the new symbols ride in on the strip at full speed, slow over 90 ms (ease-out) to 0.1 past their row,
 *   hold 35 ms, and spring back up into place over 65 ms (ease-in).
 * Quick and turbo run the same motion faster, every time scaled by the speed's pace.
 *
 * The positions go to the board as CSS variables per column (--s0 … --s4 and friends), read by the cells' styles.
 */

const LIFT = 0.19;
const LIFT_MS = 50;
const HOLD_MS = 30;
const SPEED_UP_MS = 180;
/** Cells per ms at full speed. */
const RUN = 0.01;
/** How far the new symbols start above their row when a column is told to land. */
const RIDE_IN = 2.1;
const SLOW_MS = 90;
const OVERSHOOT = 0.1;
const SETTLE_HOLD_MS = 35;
const SETTLE_MS = 65;
/** The strip's length, in cells. */
const STRIP = 12;

/** Where a column is at `ms` (normal-speed time) after it started, before any landing. */
function running(ms: number) {
  if (ms <= 0) return 0;
  if (ms < LIFT_MS) {
    const x = ms / LIFT_MS;
    return -LIFT * (1 - (1 - x) * (1 - x));
  }
  if (ms < LIFT_MS + HOLD_MS) return -LIFT;
  // Ease-in (cubic) from rest to full speed: the distance that reaches RUN exactly at the end is RUN × time / 3.
  const reach = (RUN * SPEED_UP_MS) / 3;
  const t = ms - LIFT_MS - HOLD_MS;
  if (t < SPEED_UP_MS) return -LIFT + reach * (t / SPEED_UP_MS) ** 3;
  return -LIFT + reach + RUN * (t - SPEED_UP_MS);
}

type Landing = {
  /** Normal-speed ms (from the column's start) when the slow-down begins. */
  slowAt: number;
  /** Where the column comes to rest. */
  rest: number;
  touched: boolean;
  onTouch?: () => void;
  resolve: () => void;
};

/** `offset`: where on the strip the column starts, a whole number of cells, so each column shows its own symbols. */
type Column = { startedAt: number; pace: number; offset: number; landing: Landing | null; done: boolean };

const easeOutCubic = (x: number) => 1 - (1 - x) ** 3;
const easeInQuad = (x: number) => x * x;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export class VaultReels {
  private columns: (Column | null)[] = [null, null, null, null, null];
  private frame = 0;

  constructor(private readonly board: () => HTMLElement | null) {}

  /** Sets every column spinning from now. `pace` is the speed's time scale (1 normal, 0.5 quick, 0.25 turbo). */
  start(pace: number) {
    const now = performance.now();
    for (const column of this.columns) column?.landing?.resolve();
    this.columns = this.columns.map(() => ({ startedAt: now, pace, offset: Math.floor(Math.random() * STRIP), landing: null, done: false }));
    this.tick();
  }

  /**
   * Brings a column to rest. `onTouch` runs when its symbols reach their row (the moment for the stop sound); the
   * promise resolves once they have settled. With `instant` (skipped, or reduced motion) it all happens at once.
   */
  land(index: number, instant: boolean, onTouch?: () => void): Promise<void> {
    const column = this.columns[index];
    if (!column || column.done || instant) {
      if (column) column.done = true;
      onTouch?.();
      this.paint();
      return Promise.resolve();
    }
    column.landing?.resolve();
    const ms = (performance.now() - column.startedAt) / column.pace;
    const from = running(ms);
    const rest = from + RIDE_IN;
    // Full speed until 0.2 short of the row, then the slow-down: an ease-out over 0.3 cells (0.2 to the row, 0.1 past
    // it) that starts at full speed, as 3 × 0.3 / 90 ms is RUN. Told to land while still speeding up, it waits for the
    // running position to get there.
    let slowAt = ms + (rest - 0.2 - from) / RUN;
    if (running(slowAt) < rest - 0.2 - 1e-6) {
      let t = slowAt;
      while (running(t) < rest - 0.2) t += 1;
      slowAt = t;
    }
    return new Promise<void>((resolve) => {
      column.landing = { slowAt, rest, touched: false, onTouch, resolve };
      this.tick();
    });
  }

  /** Stops the frame loop and lets go of every column. */
  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    for (const column of this.columns) column?.landing?.resolve();
    this.columns = [null, null, null, null, null];
  }

  private tick() {
    if (this.frame) return;
    const loop = () => {
      this.frame = 0;
      if (this.paint()) this.frame = requestAnimationFrame(loop);
    };
    this.frame = requestAnimationFrame(loop);
  }

  /** Writes every column's position to the board. Returns whether any column is still moving. */
  private paint() {
    const el = this.board();
    const now = performance.now();
    let moving = false;
    this.columns.forEach((column, index) => {
      if (!column || column.done) return;
      const ms = (now - column.startedAt) / column.pace;
      let s = running(ms);
      let arrived = -9;
      const landing = column.landing;
      if (landing && ms >= landing.slowAt) {
        const t = ms - landing.slowAt;
        const from = landing.rest - 0.2;
        if (t < SLOW_MS) s = from + (0.2 + OVERSHOOT) * easeOutCubic(t / SLOW_MS);
        else if (t < SLOW_MS + SETTLE_HOLD_MS) s = landing.rest + OVERSHOOT;
        else if (t < SLOW_MS + SETTLE_HOLD_MS + SETTLE_MS) s = landing.rest + OVERSHOOT * (1 - easeInQuad((t - SLOW_MS - SETTLE_HOLD_MS) / SETTLE_MS));
        else s = landing.rest;
        if (!landing.touched && t >= SLOW_MS) {
          landing.touched = true;
          landing.onTouch?.();
        }
        if (t >= SLOW_MS + SETTLE_HOLD_MS + SETTLE_MS) {
          column.done = true;
          column.landing = null;
          landing.resolve();
        }
      }
      if (landing) arrived = s - landing.rest;
      if (!column.done) moving = true;
      if (!el) return;
      const strip = (((s + column.offset) % STRIP) + STRIP) % STRIP;
      el.style.setProperty(`--s${index}`, s.toFixed(4));
      el.style.setProperty(`--u${index}`, strip.toFixed(4));
      el.style.setProperty(`--n${index}`, arrived.toFixed(4));
      // The strip shows between the new symbols (above) and the old ones (below).
      el.style.setProperty(`--top${index}`, (landing ? clamp01(arrived + 1) : 0).toFixed(4));
      el.style.setProperty(`--bot${index}`, (1 - clamp01(s)).toFixed(4));
    });
    return moving;
  }
}
