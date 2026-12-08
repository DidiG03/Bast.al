import { randomInt } from "crypto";

/**
 * Fishin' Bonanza, Shtatat.al's own deep-sea slot. This file is the game's whole definition, used as it is by the API,
 * the tests and the payout-rate script (scripts/deep-rtp.mjs), so what's measured is what's played. It's pure: no
 * database, no money.
 *
 * - 5 reels, 3 rows, 10 fixed lines. A line pays for 3, 4 or 5 of a symbol in a row from the leftmost reel (the
 *   swordfish for 2 as well).
 * - GLOWFISH are cash symbols: each carries a value of 1, 2, 3 or 5 times the bet, shown on the fish. They also pay
 *   on lines like any other symbol (whatever their values).
 * - The four sea creatures carry a cash value too (CREATURE_VALUES), shown on them, but it only counts once the lamp
 *   meter has lit them up in free spins. Until then they're plain line symbols.
 * - CLAM, the scatter: 3, 4 or 5 anywhere (at most one on a reel) in a paid spin give 10, 15 or 20 free spins. Clams
 *   pay nothing themselves.
 * - In free spins the ANGLER lands: a wild for the creatures and the ship's things (not for glowfish or clams), at
 *   most one on a reel, that collects every cash value on the reels: each glowfish's, and each lit creature's. Two
 *   anglers collect them twice.
 * - The lamp meter: every clam that lands in free spins fills it. Every CLAMS_PER_STAGE clams light a stage, from the
 *   next spin on: stage 1 gives 10 more spins and lights the nautilus (10×), stage 2 gives 9 and the seahorse (15×),
 *   stage 3 gives 7 and the jellyfish (20×), stage 4 gives 5 and the swordfish (50×), and stage 5 gives 3 and turns
 *   every clam that lands into a glowfish. Lighting the fifth stage also opens the treasure: one of three chests,
 *   holding the Mini, Minor or Major prize.
 * - A paid spin, with all its free spins, never pays more than MAX_WIN times the bet. The free spins are played out
 *   at once, on the server, with the spin that gave them: nothing is left to finish.
 *
 * Amounts here are in thousandths of the bet (1000 = the bet back).
 */

export const GAME_NAME = "Fishin' Bonanza";
/** Amounts are in thousandths of the bet: this much is the bet back. */
export const UNIT = 1000;
export const REELS = 5;
export const ROWS = 3;
export const LINES = 10;
/** A line bet, in thousandths of the bet. */
export const LINE_BET = UNIT / LINES;
/** What a spin costs, in ALL, like every Casino game. The Player's max stake applies too. */
export const BETS = [50, 100, 250, 500, 1000, 2500] as const;
/** What spins pay back on average, in percent of what they cost, as measured by scripts/deep-rtp.mjs. */
export const PAYOUT_RATE = 86;
/** The most a paid spin, with its free spins, pays: this many times the bet. */
export const MAX_WIN = 2000;

export const HIGH = ["SWORDFISH", "JELLYFISH", "SEAHORSE", "NAUTILUS"] as const;
export const LOW = ["ANCHOR", "HELM", "COMPASS", "BOTTLE"] as const;
export type High = (typeof HIGH)[number];
export const WILD = "ANGLER";
export const MONEY = "GLOWFISH";
export const SCATTER = "CLAM";
/** The symbols that pay on lines: the creatures, the glowfish and the ship's things. */
export const PAYING = [...HIGH, MONEY, ...LOW] as const;
export type Paying = (typeof PAYING)[number];
export type Cell = Paying | typeof WILD | typeof SCATTER;

/** Line wins in line bets for [2, 3, 4, 5] in a row from the leftmost reel; 0 doesn't pay. */
export const LINE_PAYS: Record<Paying, [number, number, number, number]> = {
  SWORDFISH: [10, 90, 350, 1750],
  JELLYFISH: [0, 70, 230, 900],
  SEAHORSE: [0, 45, 170, 575],
  NAUTILUS: [0, 45, 170, 575],
  GLOWFISH: [0, 20, 70, 300],
  ANCHOR: [0, 24, 68, 265],
  HELM: [0, 24, 68, 265],
  COMPASS: [0, 10, 40, 160],
  BOTTLE: [0, 10, 40, 160],
};

/** The 10 lines: for each reel, which row (0 top, 2 bottom) the line runs through. */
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
];

/** Free spins for 3, 4 and 5 clams in a paid spin. Clams pay nothing themselves. */
export const SCATTER_SPINS: Record<3 | 4 | 5, number> = { 3: 10, 4: 15, 5: 20 };
export const MIN_SCATTERS = 3;

/** A glowfish's value in times the bet, and how often it's that, relative to the others. */
export const FISH_VALUES: Array<[times: number, weight: number]> = [
  [1, 45],
  [2, 30],
  [3, 15],
  [5, 10],
];

/** Each creature's cash value in times the bet, counted once the lamp meter has lit it. */
export const CREATURE_VALUES: Record<High, number> = { NAUTILUS: 10, SEAHORSE: 15, JELLYFISH: 20, SWORDFISH: 50 };

/** The lamp meter: clams to light each stage, and what each stage gives. */
export const CLAMS_PER_STAGE = 3;
export const STAGES: ReadonlyArray<{ spins: number; lights: High | null }> = [
  { spins: 10, lights: "NAUTILUS" },
  { spins: 9, lights: "SEAHORSE" },
  { spins: 7, lights: "JELLYFISH" },
  { spins: 5, lights: "SWORDFISH" },
  // The last stage turns every clam that lands from then on into a glowfish.
  { spins: 3, lights: null },
];
/** The most free spins one paid spin can play: 20, then every stage's. */
export const MAX_FREE_SPINS = 20 + STAGES.reduce((sum, stage) => sum + stage.spins, 0);

/** The treasure, opened when the fifth stage lights: each prize in times the bet, and how often it's that one. */
export const JACKPOTS: Array<{ name: "MINI" | "MINOR" | "MAJOR"; times: number; weight: number }> = [
  { name: "MINI", times: 100, weight: 70 },
  { name: "MINOR", times: 250, weight: 25 },
  { name: "MAJOR", times: 500, weight: 5 },
];
export type JackpotName = (typeof JACKPOTS)[number]["name"];

/**
 * How often each symbol lands in a cell, relative to the others: in a paid spin and in a free one. With the pays above,
 * these set the payout rate (PAYOUT_RATE), measured by scripts/deep-rtp.mjs: change a number, run it again, and update
 * PAYOUT_RATE.
 */
type Weights = Record<Cell, number>;
export const WEIGHTS: { base: Weights; free: Weights } = {
  base: { SWORDFISH: 30, JELLYFISH: 40, SEAHORSE: 50, NAUTILUS: 50, GLOWFISH: 45, ANCHOR: 80, HELM: 80, COMPASS: 90, BOTTLE: 90, ANGLER: 0, CLAM: 17 },
  free: { SWORDFISH: 30, JELLYFISH: 40, SEAHORSE: 50, NAUTILUS: 50, GLOWFISH: 60, ANGLER: 9, ANCHOR: 80, HELM: 80, COMPASS: 90, BOTTLE: 90, CLAM: 8 },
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
export type Grid = Cell[][];
/** Each cell's glowfish value in thousandths of the bet; 0 where there's no glowfish. */
export type Values = number[][];

/** The symbols to draw from, with or without the clam and the angler (a reel has at most one of each). */
function tableOf(feel: Feel, clam: boolean, angler: boolean): Array<readonly [Cell, number]> {
  return (Object.entries(WEIGHTS[feel]) as Array<[Cell, number]>).filter(([cell, weight]) => weight > 0 && (clam || cell !== SCATTER) && (angler || cell !== WILD));
}

/**
 * A fresh grid and its glowfish values. `clamsToFish`: the meter's last stage is lit, and a clam that lands turns into
 * a glowfish (with a value of its own).
 */
export function land(feel: Feel, draw: Draw = randomInt, clamsToFish = false): { grid: Grid; values: Values } {
  const grid: Grid = [];
  const values: Values = [];
  for (let reel = 0; reel < REELS; reel++) {
    const cells: Cell[] = [];
    const drawn: Cell[] = [];
    const worth: number[] = [];
    for (let row = 0; row < ROWS; row++) {
      const landed = pick(tableOf(feel, !drawn.includes(SCATTER), !drawn.includes(WILD)), draw);
      drawn.push(landed);
      const cell: Cell = landed === SCATTER && clamsToFish ? MONEY : landed;
      cells.push(cell);
      worth.push(cell === MONEY ? pick(FISH_VALUES, draw) * UNIT : 0);
    }
    grid.push(cells);
    values.push(worth);
  }
  return { grid, values };
}

export type WinningLine = {
  /** Index into LINE_SHAPES. */
  line: number;
  symbol: Paying;
  /** How many in a row from the leftmost reel, anglers included. */
  count: number;
  /** In thousandths of the bet. */
  win: number;
};

const payOf = (symbol: Paying, count: number) => (count >= 2 ? LINE_PAYS[symbol][count - 2] * LINE_BET : 0);
/** What the angler stands in for: the creatures and the ship's things, not glowfish or clams. */
const wildFor = (cell: Cell) => (HIGH as readonly string[]).includes(cell) || (LOW as readonly string[]).includes(cell);

/** One line's win: the first symbol that isn't an angler sets it; anglers stand in for it where they can. */
export function lineWin(grid: Grid, line: number): WinningLine | null {
  const cells = LINE_SHAPES[line].map((row, reel) => grid[reel][row]);
  const lead = cells.find((cell) => cell !== WILD);
  // Anglers alone, or anglers before a clam, pay nothing.
  if (lead === undefined || lead === SCATTER) return null;
  const symbol = lead as Paying;
  const matches = (cell: Cell) => cell === symbol || (cell === WILD && wildFor(symbol));
  let count = 0;
  while (count < REELS && matches(cells[count])) count++;
  const win = payOf(symbol, count);
  return win > 0 ? { line, symbol, count, win } : null;
}

export const cellOf = (reel: number, row: number) => reel * ROWS + row;

const cellsWhere = (grid: Grid, keep: (cell: Cell) => boolean) => grid.flatMap((reel, r) => reel.flatMap((cell, row) => (keep(cell) ? [cellOf(r, row)] : [])));

export type Scatter = { count: number; cells: number[]; spins: number };

/** The clams on a paid spin's grid, and the free spins they give if there are enough. */
export function scatterOn(grid: Grid): Scatter | null {
  const cells = cellsWhere(grid, (cell) => cell === SCATTER);
  if (cells.length < MIN_SCATTERS) return null;
  return { count: cells.length, cells, spins: SCATTER_SPINS[Math.min(cells.length, 5) as 3 | 4 | 5] };
}

export type Collect = {
  /** The anglers' cells. */
  anglers: number[];
  /** The cells whose cash the anglers collect: glowfish and lit creatures. */
  fish: number[];
  /** Those values added up, in thousandths of the bet. */
  total: number;
  /** total × anglers. */
  win: number;
};

/** The meter after a free spin: clams so far, stages lit, spins those stages just added, spins left, and the treasure if it opened. */
export type Meter = { clams: number; stage: number; added: number; left: number; jackpot: { name: JackpotName; win: number } | null };

export type SpinResult = {
  free: boolean;
  grid: Grid;
  values: Values;
  lines: WinningLine[];
  /** Clams that gave free spins (paid spins only). */
  scatter: Scatter | null;
  /** Clams that landed in a free spin: they fill the meter. */
  clams: number[];
  /** The anglers' collect, when at least one angler landed in a free spin with cash on the reels. */
  collect: Collect | null;
  /** Everything this spin pays, in thousandths of the bet (the treasure too), before the MAX_WIN cap. */
  win: number;
  meter?: Meter;
};

/** The cash a cell holds for the anglers, with these creatures lit; 0 if none. */
export function cashOf(grid: Grid, values: Values, reel: number, row: number, lit: readonly High[]): number {
  const cell = grid[reel][row];
  if (cell === MONEY) return values[reel][row];
  return (lit as readonly string[]).includes(cell) ? CREATURE_VALUES[cell as High] * UNIT : 0;
}

/** Works out what a landed grid pays: in a free spin, with these creatures lit. */
export function evaluate(grid: Grid, values: Values, free: boolean, lit: readonly High[] = []): Omit<SpinResult, "meter"> {
  const lines = LINE_SHAPES.map((_, line) => lineWin(grid, line)).filter((won): won is WinningLine => won !== null);
  const scatter = free ? null : scatterOn(grid);
  const clams = free ? cellsWhere(grid, (cell) => cell === SCATTER) : [];
  let collect: Collect | null = null;
  if (free) {
    const anglers = cellsWhere(grid, (cell) => cell === WILD);
    const fish: number[] = [];
    let total = 0;
    grid.forEach((reel, r) =>
      reel.forEach((_, row) => {
        const cash = cashOf(grid, values, r, row, lit);
        if (cash > 0) {
          fish.push(cellOf(r, row));
          total += cash;
        }
      }),
    );
    if (anglers.length > 0 && total > 0) collect = { anglers, fish, total, win: total * anglers.length };
  }
  const win = lines.reduce((sum, won) => sum + won.win, 0) + (collect?.win ?? 0);
  return { free, grid, values, lines, scatter, clams, collect, win };
}

/** The creatures lit once this many stages are. */
export const litAt = (stage: number): High[] => STAGES.slice(0, stage).flatMap((s) => (s.lights ? [s.lights] : []));

/** One spin, paid or free; crypto.randomInt unless a test or the simulation passes its own draw. */
export function spinOnce(free: boolean, stage = 0, draw: Draw = randomInt): SpinResult {
  const { grid, values } = land(free ? "free" : "base", draw, free && stage >= STAGES.length);
  return evaluate(grid, values, free, free ? litAt(stage) : []);
}

/** The treasure: one of the three prizes, in thousandths of the bet. */
export function openTreasure(draw: Draw): { name: JackpotName; win: number } {
  const prize = pick(
    JACKPOTS.map((jackpot) => [jackpot, jackpot.weight] as const),
    draw,
  );
  return { name: prize.name, win: prize.times * UNIT };
}

export type Round = {
  /** The paid spin, then each free spin it gave, in order. */
  spins: SpinResult[];
  /** What the whole round pays, in thousandths of the bet, after the MAX_WIN cap. */
  win: number;
  /** Whether the cap was reached (the free spins stop there). */
  capped: boolean;
};

/**
 * The free spins: each at the meter's stage, every clam filling it. A stage lit adds its spins and lights its creature
 * from the next spin on; the fifth opens the treasure at once.
 */
export function freeSpins(spins: number, draw: Draw, already: number, cap: number): SpinResult[] {
  const played: SpinResult[] = [];
  let left = spins;
  let stage = 0;
  let clams = 0;
  let total = already;
  while (left > 0 && total < cap && played.length < MAX_FREE_SPINS) {
    const spun = spinOnce(true, stage, draw);
    left -= 1;
    clams = Math.min(clams + spun.clams.length, STAGES.length * CLAMS_PER_STAGE);
    let added = 0;
    let jackpot: Meter["jackpot"] = null;
    while (stage < STAGES.length && clams >= (stage + 1) * CLAMS_PER_STAGE) {
      added += STAGES[stage].spins;
      stage += 1;
      if (stage === STAGES.length) jackpot = openTreasure(draw);
    }
    left += added;
    const win = spun.win + (jackpot?.win ?? 0);
    total += win;
    played.push({ ...spun, win, meter: { clams, stage, added, left, jackpot } });
  }
  return played;
}

/** A paid spin and every free spin it gives, played out. */
export function play(draw: Draw = randomInt): Round {
  const cap = MAX_WIN * UNIT;
  const first = spinOnce(false, 0, draw);
  const spins = [first, ...(first.scatter ? freeSpins(first.scatter.spins, draw, first.win, cap) : [])];
  const total = spins.reduce((sum, spun) => sum + spun.win, 0);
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
    freeSpins: round.spins.filter((spun) => spun.free).length,
    jackpot: round.spins.find((spun) => spun.meter?.jackpot)?.meter?.jackpot?.name ?? null,
    spins: round.spins.map((spun) => ({
      free: spun.free,
      grid: spun.grid,
      values: spun.values.map((reel) => reel.map(x)),
      lines: spun.lines.map((won) => ({ ...won, win: x(won.win) })),
      scatter: spun.scatter,
      clams: spun.clams,
      collect: spun.collect ? { ...spun.collect, total: x(spun.collect.total), win: x(spun.collect.win) } : null,
      win: x(spun.win),
      ...(spun.meter ? { meter: { ...spun.meter, jackpot: spun.meter.jackpot ? { name: spun.meter.jackpot.name, win: x(spun.meter.jackpot.win) } : null } } : {}),
    })),
  };
}
