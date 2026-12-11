import { randomInt } from "crypto";

/**
 * Great Blue TM, Shtatat.al's own ocean slot: 5 reels, 3 rows, up to 25 lines and
 * 9 symbols: four sea creatures, a pearl shell and four card ranks. A line pays for 2 or 3
 * or more of the same symbol in a row from the first reel. There's no wild,
 * no scatter and no bonus: every spin is settled on its own.
 *
 * This file is the game's whole definition, used as it is by the API, the
 * tests and the payout-rate script (scripts/reef-rtp.mjs), so what's measured
 * is what's played. It's pure: no database, no money. A spin never pays more
 * than MAX_WIN times the bet.
 *
 * Amounts here are in line bets. The Player picks how many lines to play, 1 to
 * LINES; a spin plays the first that many of LINE_SHAPES and costs that many line
 * bets. The bet the API takes is the one for all LINES lines (a line bet is a
 * LINES-th of it), so the bets and the limits are the same whatever the lines.
 * Every line pays back the same on average, so the payout rate doesn't depend on
 * how many are played.
 */

export const GAME_NAME = "Great Blue TM";
export const REELS = 5;
export const ROWS = 3;
export const LINES = 25;
/** What a spin on all 25 lines costs, in ALL, like every Casino game. A line bet is a 25th of it. */
export const BETS = [50, 100, 250, 500, 1000, 2500] as const;
/**
 * What spins pay back on average, in percent of what they cost: worked out exactly over every stop of the five reels
 * (85.545%; test/reef.test.mjs checks it), and measured by scripts/reef-rtp.mjs.
 */
export const PAYOUT_RATE = 85.5;
/**
 * The most a spin pays: this many times what it cost. It's the game's real top (five orcas on a line with the best
 * board around them, found by trying every stop of the five reels), not a cap nothing reaches: each reel shows at most
 * one orca, so the 5000× this used to say could never happen. test/reef.test.mjs checks it.
 */
export const MAX_WIN = 138.48;

/** The symbols, best paying first. MANTA is drawn as the orca, OCTOPUS as the shark and CRAB as the starfish; SHELL is the pearl shell, an ordinary line symbol. */
export const SYMBOLS = ["MANTA", "TURTLE", "SHELL", "OCTOPUS", "CRAB", "ACE", "QUEEN", "TEN", "NINE"] as const;
export type ReefSymbol = (typeof SYMBOLS)[number];

/** Line wins in line bets for [2, 3, 4, 5] of a kind from the first reel; 0 doesn't pay. */
export const LINE_PAYS: Record<ReefSymbol, [number, number, number, number]> = {
  MANTA: [6, 75, 300, 2250],
  TURTLE: [6, 75, 300, 1500],
  SHELL: [0, 75, 300, 1200],
  OCTOPUS: [0, 45, 225, 750],
  CRAB: [0, 45, 225, 750],
  ACE: [0, 15, 75, 450],
  QUEEN: [0, 15, 60, 300],
  TEN: [0, 15, 45, 300],
  NINE: [0, 15, 45, 300],
};

/** The 25 lines: for each reel, which row (0 top, 2 bottom) the line runs through. */
export const LINE_SHAPES: number[][] = [
  [1, 1, 1, 1, 1],
  [0, 0, 0, 0, 0],
  [2, 2, 2, 2, 2],
  [0, 1, 2, 1, 0],
  [2, 1, 0, 1, 2],
  [1, 0, 0, 0, 1],
  [1, 2, 2, 2, 1],
  [0, 0, 1, 2, 2],
  [2, 2, 1, 0, 0],
  [1, 2, 1, 0, 1],
  [1, 0, 1, 2, 1],
  [0, 1, 1, 1, 0],
  [2, 1, 1, 1, 2],
  [0, 1, 0, 1, 0],
  [2, 1, 2, 1, 2],
  [1, 1, 0, 1, 1],
  [1, 1, 2, 1, 1],
  [0, 0, 2, 0, 0],
  [2, 2, 0, 2, 2],
  [0, 2, 2, 2, 0],
  [2, 0, 0, 0, 2],
  [1, 2, 0, 2, 1],
  [1, 0, 2, 0, 1],
  [0, 2, 0, 2, 0],
  [2, 0, 2, 0, 2],
];

/**
 * How many of each symbol are on each reel. With the pays above, this sets
 * the payout rate (PAYOUT_RATE), measured by scripts/reef-rtp.mjs. Change a
 * number, run it again, and update PAYOUT_RATE.
 */
const FIRST: Record<ReefSymbol, number> = { MANTA: 2, TURTLE: 2, SHELL: 2, OCTOPUS: 2, CRAB: 2, ACE: 6, QUEEN: 7, TEN: 6, NINE: 6 };
const MIDDLE: Record<ReefSymbol, number> = { ...FIRST };
const FOURTH: Record<ReefSymbol, number> = { ...MIDDLE, MANTA: 1, TEN: 7, NINE: 7 };
/** The last reel carries fewer orcas and more low cards, so the big lines are finished less often. */
const LAST: Record<ReefSymbol, number> = { ...FIRST, MANTA: 1, TEN: 7, NINE: 7 };
const REEL_MAKEUP: Array<Record<ReefSymbol, number>> = [FIRST, MIDDLE, MIDDLE, FOURTH, LAST];

/** Lays a reel out from its makeup, spreading each symbol evenly so the same one rarely sits next to itself. Always the same order. */
export function layOut(makeup: Record<ReefSymbol, number>): ReefSymbol[] {
  const size = SYMBOLS.reduce((sum, symbol) => sum + makeup[symbol], 0);
  const slots: Array<{ at: number; symbol: ReefSymbol }> = [];
  SYMBOLS.forEach((symbol, order) => {
    for (let i = 0; i < makeup[symbol]; i++) slots.push({ at: ((i + 0.5) * size) / makeup[symbol] + order / 100, symbol });
  });
  return slots.sort((a, b) => a.at - b.at).map((slot) => slot.symbol);
}

/** The reels as they're printed: each one's symbols in order, wrapping round. */
export const REEL_STRIPS: ReefSymbol[][] = REEL_MAKEUP.map(layOut);

export type Draw = (below: number) => number;

export type WinningLine = {
  /** Index into LINE_SHAPES. */
  line: number;
  symbol: ReefSymbol;
  /** How many in a row, from the first reel. */
  count: number;
  win: number;
};

export type Spin = {
  /** grid[reel][row], top row first. */
  grid: ReefSymbol[][];
  /** Where each reel stopped on its strip, so a spin can be checked later. */
  stops: number[];
  lines: WinningLine[];
  /** Everything it pays, in line bets. */
  win: number;
};

export type Round = {
  /** The one spin; a list so a stored round reads like older ones. */
  spins: Spin[];
  /** What the round pays, in line bets, after the MAX_WIN cap. */
  win: number;
  /** Whether the cap was reached. */
  capped: boolean;
};

const checked = (draw: Draw, below: number) => {
  const value = draw(below);
  if (!Number.isInteger(value) || value < 0 || value >= below) throw new Error("The draw is out of range");
  return value;
};

/** Lands the reels: each one stops at a random place on its strip. */
export function land(draw: Draw = randomInt): { grid: ReefSymbol[][]; stops: number[] } {
  const stops = REEL_STRIPS.map((strip) => checked(draw, strip.length));
  const grid = REEL_STRIPS.map((strip, reel) => Array.from({ length: ROWS }, (_, row) => strip[(stops[reel] + row) % strip.length]));
  return { grid, stops };
}

const payOf = (symbol: ReefSymbol, count: number) => (count >= 2 ? LINE_PAYS[symbol][count - 2] : 0);

/** One line's win: the first reel's symbol, as many in a row as follow it. */
export function lineWin(grid: ReefSymbol[][], line: number): WinningLine | null {
  const symbols = LINE_SHAPES[line].map((row, reel) => grid[reel][row]);
  const symbol = symbols[0];
  let count = 1;
  while (count < REELS && symbols[count] === symbol) count++;
  const win = payOf(symbol, count);
  return win > 0 ? { line, symbol, count, win } : null;
}

/** Whether `lines` is a number of lines a spin can play: a whole number from 1 to LINES. */
export const isLines = (lines: unknown): lines is number => Number.isInteger(lines) && (lines as number) >= 1 && (lines as number) <= LINES;

function assertLines(lines: number) {
  if (!isLines(lines)) throw new RangeError(`A spin plays 1 to ${LINES} lines`);
}

/** Works out what a landed grid pays on its first `lines` lines. */
export function evaluate(grid: ReefSymbol[][], lines = LINES): Omit<Spin, "stops"> {
  assertLines(lines);
  const won = LINE_SHAPES.slice(0, lines)
    .map((_, line) => lineWin(grid, line))
    .filter((line): line is WinningLine => line !== null);
  return { grid, lines: won, win: won.reduce((sum, line) => sum + line.win, 0) };
}

/** One spin on the first `lines` lines. */
export function spin(draw: Draw = randomInt, lines = LINES): Spin {
  const landed = land(draw);
  return { ...evaluate(landed.grid, lines), stops: landed.stops };
}

/** A paid spin on the first `lines` lines, capped at MAX_WIN times what it cost (`lines` line bets). */
export function play(draw: Draw = randomInt, lines = LINES): Round {
  assertLines(lines);
  const cap = MAX_WIN * lines;
  const spun = spin(draw, lines);
  return { spins: [spun], win: Math.min(spun.win, cap), capped: spun.win >= cap };
}

/** What a round pays in cents, for a bet (on all LINES lines) in cents, rounded down to the cent. */
export const winCents = (betCents: number, lineBets: number) => Math.floor((betCents * lineBets) / LINES);

/** What a spin on `lines` lines costs in cents, for a bet (on all LINES lines) in cents: that many line bets. */
export function costCents(betCents: number, lines: number) {
  assertLines(lines);
  return Math.round((betCents * lines) / LINES);
}

/**
 * A round as stored and shown: its spin's grid and wins, in line bets turned into times the bet on all LINES lines
 * (the page multiplies by that bet), and how many lines it played.
 */
export function record(round: Round, lines = LINES) {
  const x = (lineBets: number) => lineBets / LINES;
  return {
    lines,
    win: x(round.win),
    capped: round.capped,
    spins: round.spins.map((spun) => ({
      grid: spun.grid,
      stops: spun.stops,
      lines: spun.lines.map((won) => ({ ...won, win: x(won.win) })),
      win: x(spun.win),
    })),
  };
}
