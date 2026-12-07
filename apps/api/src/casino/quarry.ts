import { randomInt } from "crypto";

/**
 * Crystal Quarry, Shtatat.al's own mining slot. This file is the game's whole definition, used as it is by the API,
 * the tests and the payout-rate script (scripts/quarry-rtp.mjs), so what's measured is what's played. It's pure: no
 * database, no money.
 *
 * - 6 reels. Every spin each reel lands 2 to 7 rows high (the stones on a reel are all one size, so a reel of 2 has
 *   big stones and a reel of 7 small ones). The ways to win are the reels' heights multiplied together: up to
 *   7^6 = 117,649.
 * - No lines: a symbol pays when it's on 3 or more adjacent reels from the leftmost, wherever it is on each reel.
 *   What it pays (PAYS, by how many reels) is paid once for every way: the counts of it on each of those reels,
 *   multiplied together.
 * - Rockfall: winning stones shatter, the stones above fall down, and new ones drop in from above, keeping each
 *   reel's height, and the reels pay again for as long as they win. Each rockfall raises the multiplier on the next
 *   win: x1, x2, x3, then x5 (in free spins x3, x6, x9, then x15), starting again on every spin.
 * - WILD stands in for every symbol, the geode included. At most one is on reels 1–3 and one on reels 4–6 at a time.
 *   Wilds never shatter: they stay (and fall) while the stones round them break.
 * - GEODE: 3 or more adjacent reels from the leftmost with a geode or a wild on them, once the rockfalls are over,
 *   give 9 free spins, and 3 more for each reel past the third. At most one geode lands on a reel. Free spins are won
 *   again the same way.
 * - Tremor: now and then a paid spin shakes as it lands, and every low stone on it (the four carved tools) crumbles
 *   and a high one (a gem) takes its place, before anything is paid. Until that spin's rockfalls end, low stones drop
 *   in far less often.
 * - A paid spin, with all the free spins it gives, never pays more than MAX_WIN times the bet. The free spins are
 *   played out at once, on the server, with the spin that gave them: nothing is left to finish.
 *
 * Amounts here are in thousandths of the bet (1000 = the bet back).
 */

export const GAME_NAME = "Crystal Quarry";
/** Amounts are in thousandths of the bet: this much is the bet back. */
export const UNIT = 1000;
export const REELS = 6;
export const MIN_ROWS = 2;
export const MAX_ROWS = 7;
/** The most ways a spin can have: every reel 7 high. */
export const MAX_WAYS = MAX_ROWS ** REELS;
/** What a spin costs, in ALL, like every Casino game. The Player's max stake applies too. */
export const BETS = [50, 100, 250, 500, 1000, 2500] as const;
/** What spins pay back on average, in percent of what they cost, as measured by scripts/quarry-rtp.mjs. */
export const PAYOUT_RATE = 85.4;
/** The most a paid spin, with its free spins, pays: this many times the bet. */
export const MAX_WIN = 10000;
/** The fewest adjacent reels from the leftmost a win (or the geodes) needs. */
export const MIN_REELS = 3;
/** Free spins for 3 reels of geodes, and how many more each reel past the third adds. */
export const FREE_SPINS = 9;
export const MORE_PER_REEL = 3;
/** The most free spins one paid spin can play, however many times they're won again. */
export const MAX_FREE_SPINS = 100;
/** The rockfall multipliers: the first win, then after each rockfall; the last one stays for every rockfall after. */
export const BASE_MULTIPLIERS = [1, 2, 3, 5] as const;
export const FREE_MULTIPLIERS = [3, 6, 9, 15] as const;
/** The reels a wild may land on, two groups: at most one wild in each. */
export const WILD_GROUPS: readonly (readonly number[])[] = [
  [0, 1, 2],
  [3, 4, 5],
];

export const HIGH = ["RUBY", "SAPPHIRE", "EMERALD", "AMETHYST", "TOPAZ"] as const;
export const LOW = ["PICK", "LANTERN", "CART", "HELMET"] as const;
export const PAYING = [...HIGH, ...LOW] as const;
export type Paying = (typeof PAYING)[number];
export const WILD = "WILD";
export const SCATTER = "GEODE";
export type Cell = Paying | typeof WILD | typeof SCATTER;
const isLow = (cell: Cell) => (LOW as readonly string[]).includes(cell);

/** What a symbol pays for every way, on 3, 4, 5 and 6 reels, in thousandths of the bet. */
export const PAYS: Record<Paying, [number, number, number, number]> = {
  RUBY: [60, 150, 350, 1200],
  SAPPHIRE: [45, 90, 180, 360],
  EMERALD: [35, 55, 110, 180],
  AMETHYST: [28, 45, 70, 110],
  TOPAZ: [22, 35, 55, 90],
  PICK: [18, 28, 45, 70],
  LANTERN: [14, 22, 35, 55],
  CART: [11, 18, 28, 45],
  HELMET: [9, 14, 22, 35],
};

/** How often a reel lands each height, relative to the others. */
export const HEIGHTS: Array<[rows: number, weight: number]> = [
  [2, 8],
  [3, 18],
  [4, 26],
  [5, 24],
  [6, 16],
  [7, 8],
];

/** How often a tremor shakes a paid spin: TREMOR[0] in TREMOR[1]. */
export const TREMOR: [number, number] = [1, 150];

/** Which gem takes a crumbled stone's place in a tremor, relative to the others. */
export const TREMOR_GEMS: Record<(typeof HIGH)[number], number> = { RUBY: 1, SAPPHIRE: 2, EMERALD: 3, AMETHYST: 4, TOPAZ: 5 };

/**
 * How often each stone lands, relative to the others: in a paid spin, in a free one, and in the rockfalls of a paid
 * spin that a tremor shook. With the pays above, these set the payout rate (PAYOUT_RATE), measured by
 * scripts/quarry-rtp.mjs: change a number, run it again, and update PAYOUT_RATE.
 */
type Weights = Record<Cell, number>;
export const WEIGHTS: { base: Weights; free: Weights; tremor: Weights } = {
  base: { RUBY: 40, SAPPHIRE: 50, EMERALD: 60, AMETHYST: 70, TOPAZ: 80, PICK: 110, LANTERN: 120, CART: 130, HELMET: 140, WILD: 8, GEODE: 12 },
  // Free spins land wilds about three times as often.
  free: { RUBY: 40, SAPPHIRE: 50, EMERALD: 60, AMETHYST: 70, TOPAZ: 80, PICK: 110, LANTERN: 120, CART: 130, HELMET: 140, WILD: 23, GEODE: 12 },
  // After a tremor, low stones drop in about a tenth as often.
  tremor: { RUBY: 40, SAPPHIRE: 50, EMERALD: 60, AMETHYST: 70, TOPAZ: 80, PICK: 15, LANTERN: 15, CART: 15, HELMET: 15, WILD: 8, GEODE: 12 },
};
export type Feel = keyof typeof WEIGHTS;

export type Draw = (below: number) => number;

const checked = (draw: Draw, below: number) => {
  const value = draw(below);
  if (!Number.isInteger(value) || value < 0 || value >= below) throw new Error("The draw is out of range");
  return value;
};

/** Picks one entry of a weighted list. */
function pick<T>(entries: ReadonlyArray<readonly [T, number]>, draw: Draw): T {
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = checked(draw, total);
  for (const [value, weight] of entries) {
    if (roll < weight) return value;
    roll -= weight;
  }
  throw new Error("The weights don't add up");
}

/** The reels, left to right, each top to bottom. */
export type Board = Cell[][];

/** A cell's number in a record: reel × MAX_ROWS + row. */
export const cellOf = (reel: number, row: number) => reel * MAX_ROWS + row;

/**
 * The stones to draw from, as a list: with or without the geode and the wild (when the reel has its geode, or the
 * group its wild). Made once per set of weights (the payout-rate script may swap them for others).
 */
const tables = new WeakMap<Weights, Array<ReadonlyArray<readonly [Cell, number]>>>();
function tableOf(weights: Weights, geode: boolean, wild: boolean) {
  let made = tables.get(weights);
  if (!made) {
    const list = (withGeode: boolean, withWild: boolean) =>
      (Object.entries(weights) as Array<[Cell, number]>).filter(([cell, weight]) => weight > 0 && (withGeode || cell !== SCATTER) && (withWild || cell !== WILD));
    made = [list(false, false), list(false, true), list(true, false), list(true, true)];
    tables.set(weights, made);
  }
  return made[(geode ? 2 : 0) + (wild ? 1 : 0)];
}

const groupOf = (reel: number) => WILD_GROUPS.findIndex((group) => group.includes(reel));

/**
 * One new stone for `reel`, where `reelSoFar` is what that reel already has and `wildIn` which wild groups already
 * have one: no second geode on a reel, no second wild in a group.
 */
function dropOne(feel: Feel, reel: number, reelSoFar: readonly Cell[], wildIn: boolean[], draw: Draw): Cell {
  const cell = pick(tableOf(WEIGHTS[feel], !reelSoFar.includes(SCATTER), !wildIn[groupOf(reel)]), draw);
  if (cell === WILD) wildIn[groupOf(reel)] = true;
  return cell;
}

const wildGroups = (board: Board) => WILD_GROUPS.map((group) => group.some((reel) => board[reel]?.includes(WILD)));

/** Each reel's height for a new spin. */
export function heightsOf(draw: Draw): number[] {
  return Array.from({ length: REELS }, () => pick(HEIGHTS, draw));
}

/** A fresh board of these heights. */
export function land(feel: Feel, heights: readonly number[], draw: Draw = randomInt): Board {
  const wildIn = WILD_GROUPS.map(() => false);
  return heights.map((height, reel) => {
    const cells: Cell[] = [];
    for (let row = 0; row < height; row++) cells.push(dropOne(feel, reel, cells, wildIn, draw));
    return cells;
  });
}

/** The number of ways: the reels' heights multiplied together. */
export const waysOf = (board: Board) => board.reduce((product, reel) => product * reel.length, 1);

export type Win = {
  symbol: Paying;
  /** How many adjacent reels from the leftmost it's on. */
  reels: number;
  /** How many ways it wins: the counts of it (wilds too) on each of those reels, multiplied together. */
  ways: number;
  /** The winning cells, as cellOf numbers. */
  cells: number[];
  /** PAYS for its reels, times its ways, in thousandths of the bet, before the rockfall multiplier. */
  pay: number;
};

/** For `matches`, the counts on each adjacent reel from the leftmost, while every reel has at least one. */
function run(board: Board, matches: (cell: Cell) => boolean) {
  const counts: number[] = [];
  for (const reel of board) {
    const count = reel.filter(matches).length;
    if (count === 0) break;
    counts.push(count);
  }
  return counts;
}

const cellsOf = (board: Board, reels: number, matches: (cell: Cell) => boolean) =>
  board.slice(0, reels).flatMap((reel, r) => reel.flatMap((cell, row) => (matches(cell) ? [cellOf(r, row)] : [])));

/** What a symbol pays per way on this many reels, in thousandths of the bet. */
export const payFor = (symbol: Paying, reels: number) => (reels < MIN_REELS ? 0 : PAYS[symbol][Math.min(reels, REELS) - MIN_REELS]);

/** The wins on a board: every symbol on MIN_REELS or more adjacent reels from the leftmost. */
export function winsOn(board: Board): Win[] {
  const wins: Win[] = [];
  for (const symbol of PAYING) {
    const matches = (cell: Cell) => cell === symbol || cell === WILD;
    const counts = run(board, matches);
    if (counts.length < MIN_REELS) continue;
    // Wilds alone don't pay as a symbol: the symbol itself has to be in the run (with two wilds at most, in two
    // groups, a run of 3 always has it anyway).
    if (!board.slice(0, counts.length).some((reel) => reel.includes(symbol))) continue;
    const ways = counts.reduce((product, count) => product * count, 1);
    wins.push({ symbol, reels: counts.length, ways, cells: cellsOf(board, counts.length, matches), pay: payFor(symbol, counts.length) * ways });
  }
  return wins;
}

export type Trigger = { reels: number; cells: number[]; spins: number };

/** The geodes (wilds standing in) on MIN_REELS or more adjacent reels from the leftmost, and the free spins they give. */
export function triggerOn(board: Board): Trigger | null {
  const matches = (cell: Cell) => cell === SCATTER || cell === WILD;
  const reels = run(board, matches).length;
  if (reels < MIN_REELS || !board.slice(0, reels).some((reel) => reel.includes(SCATTER))) return null;
  return { reels, cells: cellsOf(board, reels, matches), spins: FREE_SPINS + MORE_PER_REEL * (reels - MIN_REELS) };
}

/**
 * A rockfall: the winning stones (not wilds) shatter, on each reel the rest fall to the bottom, and new stones drop
 * in above them, so every reel keeps its height.
 */
export function rockfall(board: Board, wins: Win[], feel: Feel, draw: Draw = randomInt): Board {
  const gone = new Set(wins.flatMap((win) => win.cells));
  const wildIn = wildGroups(board);
  return board.map((reel, r) => {
    const kept = reel.filter((cell, row) => cell === WILD || !gone.has(cellOf(r, row)));
    const fresh: Cell[] = [];
    for (let i = kept.length; i < reel.length; i++) fresh.push(dropOne(feel, r, [...fresh, ...kept], wildIn, draw));
    return [...fresh, ...kept];
  });
}

/** A tremor: every low stone crumbles and a gem takes its place (no wilds or geodes: only gems). */
export function shake(board: Board, draw: Draw = randomInt): Board {
  const gems = HIGH.map((gem) => [gem, TREMOR_GEMS[gem]] as const).filter(([, weight]) => weight > 0);
  return board.map((reel) => reel.map((cell) => (isLow(cell) ? pick(gems, draw) : cell)));
}

/** One look at the reels: the wins on it (none on the last one), and the multiplier they're paid at. */
export type Step = { board: Board; wins: Win[]; multiplier: number; win: number };

export type SpinResult = {
  free: boolean;
  /** Each reel's height this spin, and the ways they make. */
  heights: number[];
  ways: number;
  /** A tremor: the board as it landed, before its low stones crumbled (steps[0] is after). */
  tremor?: Board;
  /** The board as it landed (after any tremor), then after each rockfall; every step but the last has wins. */
  steps: Step[];
  /** The geodes on the final board that gave free spins, if they did. */
  trigger: Trigger | null;
  /** Everything this spin pays, in thousandths of the bet, before the MAX_WIN cap. */
  win: number;
  freeSpinsWon: number;
};

/** One spin, paid or free, with all its rockfalls. crypto.randomInt unless a test or the simulation passes its own draw. */
export function spinOnce(free: boolean, draw: Draw = randomInt, start?: Board): SpinResult {
  const ladder = free ? FREE_MULTIPLIERS : BASE_MULTIPLIERS;
  let feel: Feel = free ? "free" : "base";
  const heights = start ? start.map((reel) => reel.length) : heightsOf(draw);
  let board = start ?? land(feel, heights, draw);
  let tremor: Board | undefined;
  if (!free && !start && checked(draw, TREMOR[1]) < TREMOR[0] && board.some((reel) => reel.some(isLow))) {
    tremor = board;
    board = shake(board, draw);
    feel = "tremor";
  }
  const steps: Step[] = [];
  let win = 0;
  // Every rockfall takes 3 or more stones away and new ones can win again: bounded all the same.
  for (let falls = 0; falls < 1000; falls++) {
    const wins = winsOn(board);
    const multiplier = ladder[Math.min(falls, ladder.length - 1)];
    const stepWin = wins.reduce((sum, w) => sum + w.pay, 0) * multiplier;
    steps.push({ board, wins, multiplier, win: stepWin });
    if (wins.length === 0) break;
    win += stepWin;
    board = rockfall(board, wins, feel, draw);
  }
  const trigger = triggerOn(steps[steps.length - 1].board);
  return { free, heights, ways: waysOf(board), ...(tremor ? { tremor } : {}), steps, trigger, win, freeSpinsWon: trigger?.spins ?? 0 };
}

export type Round = {
  /** The paid spin, then each free spin it gave, in order. */
  spins: SpinResult[];
  /** What the whole round pays, in thousandths of the bet, after the MAX_WIN cap. */
  win: number;
  /** Whether the cap was reached (the free spins stop there). */
  capped: boolean;
};

/** A paid spin and every free spin it gives, played out. */
export function play(draw: Draw = randomInt): Round {
  const cap = MAX_WIN * UNIT;
  const first = spinOnce(false, draw);
  const spins = [first];
  let total = first.win;
  let remaining = first.freeSpinsWon;
  let played = 0;
  while (remaining > 0 && total < cap && played < MAX_FREE_SPINS) {
    const next = spinOnce(true, draw);
    spins.push(next);
    total += next.win;
    played += 1;
    remaining += next.freeSpinsWon - 1;
  }
  return { spins, win: Math.min(total, cap), capped: total >= cap };
}

/** What a round pays in cents, for a stake in cents, rounded down to the cent. */
export const winCents = (stakeCents: number, win: number) => Math.floor((stakeCents * win) / UNIT);

/** A round as stored and shown: amounts in times the bet. */
export function record(round: Round) {
  const x = (amount: number) => amount / UNIT;
  return {
    win: x(round.win),
    capped: round.capped,
    freeSpins: round.spins.filter((spin) => spin.free).length,
    tremor: round.spins.some((spin) => spin.tremor !== undefined),
    spins: round.spins.map((spin) => ({
      free: spin.free,
      heights: spin.heights,
      ways: spin.ways,
      ...(spin.tremor ? { tremor: spin.tremor } : {}),
      steps: spin.steps.map((step) => ({
        board: step.board,
        multiplier: step.multiplier,
        win: x(step.win),
        wins: step.wins.map((w) => ({ symbol: w.symbol, reels: w.reels, ways: w.ways, cells: w.cells, pay: x(w.pay) })),
      })),
      trigger: spin.trigger,
      win: x(spin.win),
      freeSpinsWon: spin.freeSpinsWon,
    })),
  };
}
