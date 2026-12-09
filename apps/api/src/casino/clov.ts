import { randomInt } from "crypto";

/**
 * 5 Clover Fire, Shtatat.al's own clover and fruit slot. This file is the game's whole definition, used as it is by the API,
 * the tests and the payout-rate script (scripts/clov-rtp.mjs), so what's measured is what's played. It's pure: no
 * database, no money.
 *
 * - 5 reels, 3 rows, 5 fixed lines: 1 the middle row, 2 the top, 3 the bottom, 4 the V and 5 the upside-down V.
 *   A line pays for 3, 4 or 5 of a symbol in a row from the leftmost reel (the seven for 2 as well).
 * - CLOVER, the wild, lands on reels 2, 3 and 4 only, and stands in for every fruit, the bell and the seven (not the
 *   stars). It's an expanding wild: a clover on any of its reels grows to fill that whole reel before the lines are
 *   counted.
 * - STAR, the gold scatter, can land on any reel (at most one a reel): 3, 4 or 5 anywhere pay 3, 20 or 100 times the bet.
 * - BLUE_STAR, the blue scatter, lands on reels 1, 3 and 5 only: all three pay 20 times the bet.
 * - The pays are the game's own paytable: at a 200 bet, a line of five sevens pays 120,000.
 * - Scatter wins add to the line wins. There are no free spins: every round is one spin.
 *
 * Amounts here are in thousandths of the bet (1000 = the bet back).
 */

export const GAME_NAME = "5 Clover Fire";
/** Amounts are in thousandths of the bet: this much is the bet back. */
export const UNIT = 1000;
export const REELS = 5;
export const ROWS = 3;
export const LINES = 5;
/** A line bet, in thousandths of the bet. */
export const LINE_BET = UNIT / LINES;
/** What a spin costs, in ALL, like every Casino game. The Player's max stake applies too. */
export const BETS = [10, 25, 50, 100, 250, 500, 1000] as const;
/** What spins pay back on average, in percent of what they cost, as measured by scripts/clov-rtp.mjs. */
export const PAYOUT_RATE = 88;

export const WILD = "CLOVER";
export const STAR = "STAR";
export const BLUE_STAR = "BLUE_STAR";
/** The symbols that pay on lines, best first. */
export const PAYING = ["SEVEN", "GRAPES", "STRAWBERRY", "BELL", "BANANA", "PLUM", "ORANGE", "CHERRY"] as const;
export type Paying = (typeof PAYING)[number];
export type Cell = Paying | typeof WILD | typeof STAR | typeof BLUE_STAR;

/** Line wins in line bets for [2, 3, 4, 5] in a row from the leftmost reel; 0 doesn't pay. */
export const LINE_PAYS: Record<Paying, [number, number, number, number]> = {
  SEVEN: [10, 50, 200, 3000],
  GRAPES: [0, 40, 100, 500],
  STRAWBERRY: [0, 40, 100, 500],
  BELL: [0, 20, 50, 200],
  BANANA: [0, 10, 30, 100],
  PLUM: [0, 10, 30, 100],
  ORANGE: [0, 10, 30, 100],
  CHERRY: [0, 10, 30, 100],
};

/** The 5 lines: for each reel, which row (0 top, 2 bottom) the line runs through. */
export const LINE_SHAPES: number[][] = [
  [1, 1, 1, 1, 1],
  [0, 0, 0, 0, 0],
  [2, 2, 2, 2, 2],
  [0, 1, 2, 1, 0],
  [2, 1, 0, 1, 2],
];

/** The gold star pays for 3, 4 and 5 anywhere, in times the bet. */
export const STAR_PAYS: Record<3 | 4 | 5, number> = { 3: 3, 4: 20, 5: 100 };
/** The blue star pays when it's on all three of its reels, in times the bet. */
export const BLUE_STAR_PAY = 20;
/** The reels (0 is the leftmost) each special symbol can land on. */
export const WILD_REELS = [1, 2, 3];
export const BLUE_STAR_REELS = [0, 2, 4];

/**
 * How often each symbol lands in a cell, relative to the others. With the pays above, these set the payout rate
 * (PAYOUT_RATE), measured by scripts/clov-rtp.mjs: change a number, run it again, and update PAYOUT_RATE.
 */
export const WEIGHTS: Record<Cell, number> = {
  SEVEN: 6,
  GRAPES: 18,
  STRAWBERRY: 18,
  BELL: 16,
  BANANA: 24,
  PLUM: 36,
  ORANGE: 36,
  CHERRY: 38,
  CLOVER: 4,
  STAR: 10,
  BLUE_STAR: 10,
};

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
export type Grid = Cell[][];

/** What can land on this reel, leaving out a star or blue star already on it (at most one of each a reel). */
function tableOf(reel: number, drawn: readonly Cell[]): Array<readonly [Cell, number]> {
  return (Object.entries(WEIGHTS) as Array<[Cell, number]>).filter(([cell, weight]) => {
    if (weight <= 0) return false;
    if (cell === WILD) return WILD_REELS.includes(reel);
    if (cell === BLUE_STAR) return BLUE_STAR_REELS.includes(reel) && !drawn.includes(BLUE_STAR);
    if (cell === STAR) return !drawn.includes(STAR);
    return true;
  });
}

/** A fresh grid, as it lands (before the clovers grow). */
export function land(draw: Draw = randomInt): Grid {
  const grid: Grid = [];
  for (let reel = 0; reel < REELS; reel++) {
    const cells: Cell[] = [];
    for (let row = 0; row < ROWS; row++) cells.push(pick(tableOf(reel, cells), draw));
    grid.push(cells);
  }
  return grid;
}

/** The grid once each clover has grown to fill its reel, and which reels grew (left to right). */
export function expand(grid: Grid): { grid: Grid; grown: number[] } {
  const grown = grid.flatMap((reel, r) => (reel.includes(WILD) ? [r] : []));
  return { grid: grid.map((reel, r) => (grown.includes(r) ? reel.map(() => WILD) : [...reel])), grown };
}

export type WinningLine = {
  /** Index into LINE_SHAPES. */
  line: number;
  symbol: Paying;
  /** How many in a row from the leftmost reel, clovers included. */
  count: number;
  /** In thousandths of the bet. */
  win: number;
};

const payOf = (symbol: Paying, count: number) => (count >= 2 ? LINE_PAYS[symbol][count - 2] * LINE_BET : 0);
const isPaying = (cell: Cell): cell is Paying => (PAYING as readonly string[]).includes(cell);

/** One line's win: the first symbol that isn't a clover sets it; clovers stand in for it. Stars break a line. */
export function lineWin(grid: Grid, line: number): WinningLine | null {
  const cells = LINE_SHAPES[line].map((row, reel) => grid[reel][row]);
  const lead = cells.find((cell) => cell !== WILD);
  if (lead === undefined || !isPaying(lead)) return null;
  let count = 0;
  while (count < REELS && (cells[count] === lead || cells[count] === WILD)) count++;
  const win = payOf(lead, count);
  return win > 0 ? { line, symbol: lead, count, win } : null;
}

export const cellOf = (reel: number, row: number) => reel * ROWS + row;

const cellsWhere = (grid: Grid, keep: (cell: Cell) => boolean) => grid.flatMap((reel, r) => reel.flatMap((cell, row) => (keep(cell) ? [cellOf(r, row)] : [])));

/** A scatter win: the cells that made it and what it pays, in thousandths of the bet. */
export type ScatterWin = { symbol: typeof STAR | typeof BLUE_STAR; cells: number[]; win: number };

/** The stars' wins on a grid: the gold star for 3 or more anywhere, the blue star on all three of its reels. */
export function scatterWins(grid: Grid): ScatterWin[] {
  const wins: ScatterWin[] = [];
  const stars = cellsWhere(grid, (cell) => cell === STAR);
  if (stars.length >= 3) wins.push({ symbol: STAR, cells: stars, win: STAR_PAYS[Math.min(stars.length, 5) as 3 | 4 | 5] * UNIT });
  const blue = cellsWhere(grid, (cell) => cell === BLUE_STAR);
  if (blue.length === BLUE_STAR_REELS.length) wins.push({ symbol: BLUE_STAR, cells: blue, win: BLUE_STAR_PAY * UNIT });
  return wins;
}

export type Round = {
  /** The grid as it landed. */
  landed: Grid;
  /** The grid the wins are counted on: every clover grown to fill its reel. */
  grid: Grid;
  /** The reels a clover grew to fill, left to right. */
  grown: number[];
  lines: WinningLine[];
  scatters: ScatterWin[];
  /** Everything the spin pays, in thousandths of the bet. */
  win: number;
};

/** Works out what a landed grid pays. */
export function evaluate(landed: Grid): Round {
  const { grid, grown } = expand(landed);
  const lines = LINE_SHAPES.map((_, line) => lineWin(grid, line)).filter((won): won is WinningLine => won !== null);
  const scatters = scatterWins(grid);
  const win = lines.reduce((sum, won) => sum + won.win, 0) + scatters.reduce((sum, won) => sum + won.win, 0);
  return { landed, grid, grown, lines, scatters, win };
}

/** One paid spin; crypto.randomInt unless a test or the simulation passes its own draw. */
export function play(draw: Draw = randomInt): Round {
  return evaluate(land(draw));
}

/** What a round pays in cents, for a stake in cents, rounded down to the cent. */
export const winCents = (stakeCents: number, win: number) => Math.floor((stakeCents * win) / UNIT);

/** A round as stored and shown: amounts in times the bet. */
export function record(round: Round) {
  const x = (amount: number) => amount / UNIT;
  return {
    win: x(round.win),
    landed: round.landed,
    grid: round.grid,
    grown: round.grown,
    lines: round.lines.map((won) => ({ ...won, win: x(won.win) })),
    scatters: round.scatters.map((won) => ({ ...won, win: x(won.win) })),
  };
}
