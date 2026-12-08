import { randomInt } from "crypto";

/**
 * Zeus Vs Hades Gods Of War 250, Shtatat.al's own sky slot. This file is the game's whole definition, used as it is by the API, the
 * tests and the payout-rate script (scripts/eclipse-rtp.mjs), so what's measured is what's played. It's pure: no
 * database, no money.
 *
 * - 5 reels of 5 rows and 15 fixed lines. A line pays for 3, 4 or 5 of a symbol in a row from the left reel.
 * - The Player picks a side, MOON (Olympus) or SUN (Hades). The pays and the base game are the same; only the look
 *   and the free spins differ: on the Moon side free spins come more often but pay less on average, on the Sun side
 *   they come about half as often and pay about twice as much.
 * - WILD stands in for every symbol but the scatter, on every reel, and pays on its own like the top symbol.
 * - The eclipse (XWILD) is an expanding wild, on every reel. When one lands and the reel filled with wilds would be
 *   part of a winning line, it fills its reel and gets a multiplier (2x to 250x). The multiplier multiplies every
 *   line win it's part of; when several are part of one line, their multipliers add up. Only the best win on a line
 *   is paid, before the multiplier.
 * - The scatter lands on reels 1, 3 and 5 of a paid spin only. Three give 10 free spins, played on their own reels.
 *   In free spins every eclipse that lands fills its reel, whatever it wins, and stays there with its multiplier for
 *   the rest of the free spins. Free spins can't be won again.
 * - Special bets (each paid spin costs more): Super spin 1 lands one eclipse with a random multiplier on every spin;
 *   Super spin 2 lands one with 250x. They expand when they'd be part of a win. No scatters while they're on.
 * - Buying free spins: standard free spins; super free spins 1 (the first free spin is sure of an eclipse with a
 *   random multiplier); super free spins 2 (sure of one with 100x on the Moon side, 250x on the Sun side). The price
 *   depends on the side.
 * - A round (the paid spin with its free spins, or the free spins bought) never pays more than MAX_WIN times the
 *   bet: the free spins stop as soon as it's reached. They're played out at once, on the server.
 *
 * Amounts here are in hundredths of the bet (100 = the bet back).
 */

export const GAME_NAME = "Zeus Vs Hades Gods Of War 250";
export const REELS = 5;
export const ROWS = 5;
export const LINES = 15;
/** What a normal spin costs, in ALL, like every Casino game. */
export const BETS = [50, 100, 250, 500, 1000, 2500] as const;
/** What rounds pay back on average, in percent of what they cost, as measured by scripts/eclipse-rtp.mjs (every side and mode but super spins 2). */
export const PAYOUT_RATE = 96.56;
/** Super spins 2's own payout rate. */
export const SPINS2_PAYOUT_RATE = 96.6;
/** The most a round pays: this many times the bet. */
export const MAX_WIN = 25000;
export const FREE_SPINS = 10;
/** Scatters for free spins, and the reels they land on (0-based). */
export const SCATTERS_FOR_FREE = 3;
export const SCATTER_REELS: readonly number[] = [0, 2, 4];

export const PROFILES = ["SUN", "MOON"] as const;
export type Profile = (typeof PROFILES)[number];

/**
 * How a round is played:
 * - NORMAL: a paid spin (free spins if it lands three scatters).
 * - SPINS1, SPINS2: super spins 1 and 2, the special bets.
 * - BUY, SUPER1, SUPER2: free spins bought outright.
 */
export const MODES = ["NORMAL", "SPINS1", "SPINS2", "BUY", "SUPER1", "SUPER2"] as const;
export type Mode = (typeof MODES)[number];
/** What a round costs, in times the bet, by side. */
export const COST: Record<Profile, Record<Mode, number>> = {
  SUN: { NORMAL: 1, SPINS1: 10, SPINS2: 300, BUY: 150, SUPER1: 300, SUPER2: 3500 },
  MOON: { NORMAL: 1, SPINS1: 10, SPINS2: 300, BUY: 75, SUPER1: 300, SUPER2: 1750 },
};
export const SPECIAL_MODES: readonly Mode[] = ["SPINS1", "SPINS2"];
export const BOUGHT_MODES: readonly Mode[] = ["BUY", "SUPER1", "SUPER2"];
export const isBoughtMode = (mode: Mode) => BOUGHT_MODES.includes(mode);
/** A special bet or a purchase can't cost more than this, in ALL (so the biggest purchases are only open at the lower bets). */
export const MAX_FEATURE_COST = 250_000;

/** The eclipse's multiplier in super spins 2, and in super free spins 2 by side. */
export const SPINS2_MULTIPLIER = 250;
export const SUPER2_MULTIPLIER: Record<Profile, number> = { SUN: 250, MOON: 100 };

export const PAYING = ["ORB", "PLANET", "COMET", "STAR", "HOURGLASS", "ACE", "KING", "QUEEN", "JACK", "TEN"] as const;
export type Paying = (typeof PAYING)[number];
export const WILD = "WILD";
export const XWILD = "XWILD";
export const SCATTER = "SCATTER";
export const SYMBOLS = [...PAYING, WILD, XWILD, SCATTER] as const;
export type Cell = (typeof SYMBOLS)[number];

/** What 3, 4 and 5 in a row pay, in hundredths of the bet. Both wilds pay like the top symbol. */
export const PAYS: Record<Paying | typeof WILD, [number, number, number]> = {
  ORB: [500, 2500, 5000],
  PLANET: [250, 1250, 2500],
  COMET: [125, 625, 1250],
  STAR: [250, 1250, 2500],
  HOURGLASS: [125, 625, 1250],
  ACE: [25, 125, 250],
  KING: [25, 125, 250],
  QUEEN: [25, 125, 250],
  JACK: [25, 125, 250],
  TEN: [25, 125, 250],
  WILD: [500, 2500, 5000],
};

/** The 15 lines: for each reel, which row (0 top, 4 bottom) the line runs through. */
export const LINE_SHAPES: number[][] = [
  [0, 0, 0, 0, 0],
  [1, 1, 1, 1, 1],
  [2, 2, 2, 2, 2],
  [3, 3, 3, 3, 3],
  [4, 4, 4, 4, 4],
  [0, 1, 2, 3, 4],
  [4, 3, 2, 1, 0],
  [0, 1, 0, 1, 0],
  [1, 0, 1, 0, 1],
  [1, 2, 1, 2, 1],
  [2, 1, 2, 1, 2],
  [2, 3, 2, 3, 2],
  [3, 2, 3, 2, 3],
  [3, 4, 3, 4, 3],
  [4, 3, 4, 3, 4],
];

/** The eclipse's multipliers. */
export const MULTIPLIER_VALUES = [2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 25, 50, 100, 250] as const;

type Weights = Record<string, number>;
/**
 * How often each multiplier is drawn, relative to the others: in a paid spin (and super spins 1), and in free spins
 * on each side. With the reels below, these set the payout rate; change one, run scripts/eclipse-rtp.mjs again, and
 * update PAYOUT_RATE.
 */
export const MULTIPLIER_WEIGHTS: { base: Weights; spins1: Weights; SUN: Weights; MOON: Weights } = {
  base: { 2: 580, 3: 330, 4: 170, 5: 100, 6: 56, 7: 36, 8: 25, 9: 16, 10: 12, 20: 4.4, 25: 3, 50: 1.4, 100: 0.42, 250: 0.13 },
  // Super spins 1's sure eclipse.
  spins1: { 2: 150, 3: 130, 4: 115, 5: 100, 6: 80, 7: 65, 8: 55, 9: 45, 10: 50, 20: 30, 25: 22, 50: 15.2, 100: 6, 250: 3 },
  // Free spins (and super free spins 1's sure eclipse), by side.
  MOON: { 2: 400, 3: 300, 4: 200, 5: 140, 6: 90, 7: 60, 8: 45, 9: 35, 10: 30, 20: 10, 25: 6, 50: 2, 100: 0.6, 250: 0.2 },
  SUN: { 2: 200, 3: 170, 4: 140, 5: 120, 6: 90, 7: 70, 8: 55, 9: 45, 10: 40, 20: 22, 25: 16, 50: 8, 100: 3, 250: 1 },
};

/**
 * How many of each symbol are on each reel, for each set of reels. With the pays and multipliers above, these set
 * the payout rate (PAYOUT_RATE), measured by scripts/eclipse-rtp.mjs: change a number, run it again, and update
 * PAYOUT_RATE. Each reel is laid out evenly, so an eclipse never shows twice on one reel at once.
 */
type Makeup = Partial<Record<Cell, number>>;
const LOW: Makeup = { ORB: 9, PLANET: 12, COMET: 15, STAR: 12, HOURGLASS: 15, ACE: 24, KING: 24, QUEEN: 27, JACK: 27, TEN: 27 };
const each = (makeup: (reel: number) => Makeup) => [0, 1, 2, 3, 4].map(makeup);
/** The ordinary symbols, `times` as many of each: a longer reel makes its eclipses rarer. */
const low = (times: number): Makeup => Object.fromEntries(Object.entries(LOW).map(([symbol, count]) => [symbol, Math.round(count! * times)]));
const onScatterReel = (reel: number, makeup: Makeup): Makeup => (SCATTER_REELS.includes(reel) ? makeup : {});
/**
 * The paid spin's reels: the same on both sides but for the scatters on reels 1, 3 and 5. The Sun side has fewer, and
 * as many more tens in their place, so its reels are as long and everything else lands as often.
 */
const BASE = { times: 2, tens: -1, wild: 6, xwild: 1, scatters: { SUN: 11, MOON: 14 } };
const MOST_SCATTERS = Math.max(...Object.values(BASE.scatters));
const base = (side: Profile) =>
  each((reel) => {
    const ordinary = { ...low(BASE.times) };
    ordinary.TEN = ordinary.TEN! + BASE.tens;
    const extra = MOST_SCATTERS - BASE.scatters[side];
    return { ...ordinary, WILD: BASE.wild, XWILD: BASE.xwild, ...onScatterReel(reel, { SCATTER: BASE.scatters[side], TEN: ordinary.TEN! + extra }) };
  });
export const REEL_MAKEUP = {
  SUN: base("SUN"),
  MOON: base("MOON"),
  // Super spins: no scatters, and no eclipse but the one the spin is sure of.
  spins: each(() => ({ ...low(1.57), WILD: 2 })),
  // Free spins, won or bought (BUY): no scatters ("special reels"). The Sun side's land eclipses more often.
  freeSUN: each(() => ({ ...low(1.69), WILD: 1, XWILD: 1 })),
  freeMOON: each(() => ({ ...low(2.02), WILD: 1, XWILD: 1 })),
  // Super free spins 1 and 2, bought: the eclipse they're sure of is worth a lot, so the reels land fewer of their own.
  super1SUN: each(() => ({ ...low(3.47), WILD: 2, XWILD: 1 })),
  super1MOON: each(() => ({ ...low(2.6), WILD: 2, XWILD: 1 })),
  super2SUN: each(() => ({ ...low(8), XWILD: 1 })),
  super2MOON: each(() => ({ ...low(6), XWILD: 1 })),
} satisfies Record<string, Makeup[]>;
export type ReelSet = keyof typeof REEL_MAKEUP;

/** Lays a reel out from its makeup, spreading each symbol evenly so the same one rarely sits next to itself. Always the same order. */
export function layOut(makeup: Makeup): Cell[] {
  const size = SYMBOLS.reduce((sum, symbol) => sum + (makeup[symbol] ?? 0), 0);
  const slots: Array<{ at: number; symbol: Cell }> = [];
  SYMBOLS.forEach((symbol, order) => {
    const count = makeup[symbol] ?? 0;
    for (let i = 0; i < count; i++) slots.push({ at: ((i + 0.5) * size) / count + order / 100, symbol });
  });
  return slots.sort((a, b) => a.at - b.at).map((slot) => slot.symbol);
}

/** The strips, made again only when a makeup is replaced (the payout-rate script tries others). */
let strips: { from: Makeup[][]; set: Record<ReelSet, Cell[][]> } | null = null;
export function reelStrips(): Record<ReelSet, Cell[][]> {
  const sets = Object.keys(REEL_MAKEUP) as ReelSet[];
  const from = sets.map((set) => REEL_MAKEUP[set]);
  if (!strips || from.some((part, i) => strips!.from[i] !== part)) {
    strips = { from, set: Object.fromEntries(sets.map((set) => [set, REEL_MAKEUP[set].map(layOut)])) as Record<ReelSet, Cell[][]> };
  }
  return strips.set;
}

export type Draw = (below: number) => number;

const checked = (draw: Draw, below: number) => {
  const value = draw(below);
  if (!Number.isInteger(value) || value < 0 || value >= below) throw new Error("The draw is out of range");
  return value;
};

/** Draws a multiplier from a table (weights may be fractions: they're scaled to whole numbers first). */
export function drawMultiplier(table: keyof typeof MULTIPLIER_WEIGHTS, draw: Draw): number {
  const weights = MULTIPLIER_WEIGHTS[table];
  const entries = MULTIPLIER_VALUES.map((value) => [value, Math.round((weights[value] ?? 0) * 10)] as const).filter(([, weight]) => weight > 0);
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = checked(draw, total);
  for (const [value, weight] of entries) {
    if (roll < weight) return value;
    roll -= weight;
  }
  throw new Error("The weights don't add up");
}

export const isWild = (cell: Cell) => cell === WILD || cell === XWILD;

export type WinningLine = {
  /** Index into LINE_SHAPES. */
  line: number;
  /** The symbol paid, or WILD for a line of wilds alone. */
  symbol: Paying | typeof WILD;
  /** How many in a row, from the left reel. */
  count: number;
  /** What the line pays before any multiplier, in hundredths of the bet. */
  base: number;
  /** The expanded eclipses' multipliers on the paying part of the line, added up; 1 when there are none. */
  multiplier: number;
  win: number;
};

/** What a line of symbols pays at best, before any multiplier: wilds alone, or a symbol with the wilds standing in for it. */
export function bestOnLine(cells: Cell[]): { symbol: Paying | typeof WILD; count: number; base: number } | null {
  let wilds = 0;
  while (wilds < cells.length && isWild(cells[wilds])) wilds++;
  const wildPay = wilds >= 3 ? PAYS.WILD[wilds - 3] : 0;
  const first = cells.find((cell) => !isWild(cell));
  let symbolPay = 0;
  let count = 0;
  if (first && first !== SCATTER) {
    while (count < cells.length && (cells[count] === first || isWild(cells[count]))) count++;
    symbolPay = count >= 3 ? PAYS[first as Paying][count - 3] : 0;
  }
  if (wildPay > 0 && wildPay >= symbolPay) return { symbol: WILD, count: wilds, base: wildPay };
  if (symbolPay > 0) return { symbol: first as Paying, count, base: symbolPay };
  return null;
}

/**
 * The lines a grid pays. `multipliers[reel]` is the multiplier of an eclipse filling that reel (0 for none); the grid
 * must already show those reels filled with XWILD.
 */
export function linesOn(grid: Cell[][], multipliers: number[]): WinningLine[] {
  const won: WinningLine[] = [];
  LINE_SHAPES.forEach((shape, line) => {
    const best = bestOnLine(shape.map((row, reel) => grid[reel][row]));
    if (!best) return;
    const sum = multipliers.slice(0, best.count).reduce((total, value) => total + value, 0);
    const multiplier = sum > 0 ? sum : 1;
    won.push({ line, ...best, multiplier, win: best.base * multiplier });
  });
  return won;
}

const filled = (grid: Cell[][], reels: Iterable<number>) => {
  const next = grid.map((column) => [...column]);
  for (const reel of reels) next[reel] = Array.from({ length: ROWS }, () => XWILD);
  return next;
};

/**
 * In a paid spin: which of the eclipses that landed (`candidates`) expand. An eclipse expands when its filled reel is
 * part of a winning line; one that wouldn't be is taken back, and the rest are looked at again without it.
 */
export function expanding(grid: Cell[][], candidates: number[], multipliers: number[]): number[] {
  let kept = [...candidates];
  for (let guard = 0; guard < REELS + 1; guard++) {
    const mults = Array.from({ length: REELS }, (_, reel) => (kept.includes(reel) ? multipliers[reel] : 0));
    const won = linesOn(filled(grid, kept), mults);
    const used = kept.filter((reel) => won.some((line) => line.count > reel));
    if (used.length === kept.length) return kept;
    kept = used;
  }
  return kept;
}

export type Eclipse = {
  reel: number;
  multiplier: number;
  /** Landed this spin (as opposed to staying from an earlier free spin). */
  fresh: boolean;
  /** The row it landed on, when fresh. */
  row?: number;
};

export type SpinResult = {
  free: boolean;
  /** How the reels landed, grid[reel][row], before any eclipse filled its reel (reels held by a sticky eclipse show XWILD). */
  landed: Cell[][];
  /** The grid paid: the expanded eclipses' reels filled with XWILD. */
  grid: Cell[][];
  /** Every eclipse filling a reel on this spin, the ones staying from earlier free spins first. */
  eclipses: Eclipse[];
  /** Eclipses that landed and didn't expand (they still stand in as wilds, without a multiplier). */
  idle: Array<{ reel: number; row: number }>;
  scatters: number;
  lines: WinningLine[];
  /** Everything this spin pays, in hundredths of the bet. */
  win: number;
  freeSpinsWon: number;
};

/** Where each reel stops on its strip: the grid, top row first. */
function land(set: ReelSet, draw: Draw): Cell[][] {
  return reelStrips()[set].map((strip) => {
    const stop = checked(draw, strip.length);
    return Array.from({ length: ROWS }, (_, row) => strip[(stop + row) % strip.length]);
  });
}

/** Puts a sure eclipse in a cell drawn at random (on a reel no sticky eclipse holds). */
function placeSure(grid: Cell[][], draw: Draw, held: Set<number> = new Set()): { reel: number; row: number } {
  const open = Array.from({ length: REELS }, (_, reel) => reel).filter((reel) => !held.has(reel));
  const reel = open[checked(draw, open.length)];
  const row = checked(draw, ROWS);
  // One eclipse to a reel: the sure one takes the place of any that landed there.
  grid[reel] = grid[reel].map((cell) => (cell === XWILD ? WILD : cell));
  grid[reel][row] = XWILD;
  return { reel, row };
}

/** A paid spin: normal, or super spins 1 or 2. */
export function paidSpin(profile: Profile, mode: "NORMAL" | "SPINS1" | "SPINS2", draw: Draw = randomInt): SpinResult {
  const landed = land(mode === "NORMAL" ? profile : "spins", draw);
  const multipliers: number[] = Array.from({ length: REELS }, () => 0);
  const rowOf: number[] = [];
  if (mode !== "NORMAL") {
    const sure = placeSure(landed, draw);
    multipliers[sure.reel] = mode === "SPINS2" ? SPINS2_MULTIPLIER : drawMultiplier("spins1", draw);
  }
  const candidates: number[] = [];
  landed.forEach((column, reel) => {
    const row = column.indexOf(XWILD);
    if (row < 0) return;
    candidates.push(reel);
    rowOf[reel] = row;
    if (multipliers[reel] === 0) multipliers[reel] = drawMultiplier("base", draw);
  });
  const kept = expanding(landed, candidates, multipliers);
  const grid = filled(landed, kept);
  const lines = linesOn(grid, Array.from({ length: REELS }, (_, reel) => (kept.includes(reel) ? multipliers[reel] : 0)));
  const scatters = landed.reduce((sum, column) => sum + column.filter((cell) => cell === SCATTER).length, 0);
  return {
    free: false,
    landed,
    grid,
    eclipses: kept.map((reel) => ({ reel, multiplier: multipliers[reel], fresh: true, row: rowOf[reel] })),
    idle: candidates.filter((reel) => !kept.includes(reel)).map((reel) => ({ reel, row: rowOf[reel] })),
    scatters,
    lines,
    win: lines.reduce((sum, line) => sum + line.win, 0),
    freeSpinsWon: mode === "NORMAL" && scatters >= SCATTERS_FOR_FREE ? FREE_SPINS : 0,
  };
}

/**
 * One free spin. `sticky` maps each reel an eclipse already holds to its multiplier; the eclipses landing now join
 * it. `sure`: the multiplier of an eclipse this spin is sure of (super free spins), placed at random.
 */
export function freeSpin(profile: Profile, sticky: Map<number, number>, draw: Draw = randomInt, sure?: number, mode: Mode = "BUY"): SpinResult {
  const landed = land(mode === "SUPER1" || mode === "SUPER2" ? (`${mode === "SUPER1" ? "super1" : "super2"}${profile}` as ReelSet) : profile === "SUN" ? "freeSUN" : "freeMOON", draw);
  const before = new Set(sticky.keys());
  for (const reel of before) landed[reel] = Array.from({ length: ROWS }, () => XWILD);
  const fresh: Eclipse[] = [];
  if (sure !== undefined) {
    const placed = placeSure(landed, draw, before);
    fresh.push({ reel: placed.reel, multiplier: sure, fresh: true, row: placed.row });
  }
  landed.forEach((column, reel) => {
    if (before.has(reel) || fresh.some((eclipse) => eclipse.reel === reel)) return;
    const row = column.indexOf(XWILD);
    if (row >= 0) fresh.push({ reel, multiplier: drawMultiplier(profile, draw), fresh: true, row });
  });
  for (const eclipse of fresh) sticky.set(eclipse.reel, eclipse.multiplier);
  const grid = filled(landed, sticky.keys());
  const lines = linesOn(grid, Array.from({ length: REELS }, (_, reel) => sticky.get(reel) ?? 0));
  const held = [...before].sort((a, b) => a - b).map((reel) => ({ reel, multiplier: sticky.get(reel)!, fresh: false }));
  return {
    free: true,
    landed,
    grid,
    eclipses: [...held, ...fresh.sort((a, b) => a.reel - b.reel)],
    idle: [],
    scatters: 0,
    lines,
    win: lines.reduce((sum, line) => sum + line.win, 0),
    freeSpinsWon: 0,
  };
}

export type Round = {
  profile: Profile;
  mode: Mode;
  /** Free spins bought outright. */
  bought: boolean;
  /** The paid spin, then each free spin it gave; a bought round has only free spins. */
  spins: SpinResult[];
  /** What the round pays, in hundredths of the bet, after the MAX_WIN cap. */
  win: number;
  capped: boolean;
};

/** A paid spin and the free spins it gives, played out; or the free spins bought, played out. */
export function play(draw: Draw = randomInt, profile: Profile = "SUN", mode: Mode = "NORMAL"): Round {
  const cap = MAX_WIN * 100;
  const bought = isBoughtMode(mode);
  const spins: SpinResult[] = [];
  let total = 0;
  let remaining = FREE_SPINS;
  if (!bought) {
    const first = paidSpin(profile, mode as "NORMAL" | "SPINS1" | "SPINS2", draw);
    spins.push(first);
    total = first.win;
    remaining = first.freeSpinsWon;
  }
  const sticky = new Map<number, number>();
  for (let played = 0; played < remaining && total < cap; played++) {
    const sure = played > 0 ? undefined : mode === "SUPER1" ? drawMultiplier(profile, draw) : mode === "SUPER2" ? SUPER2_MULTIPLIER[profile] : undefined;
    const next = freeSpin(profile, sticky, draw, sure, mode);
    spins.push(next);
    total += next.win;
  }
  return { profile, mode, bought, spins, win: Math.min(total, cap), capped: total >= cap };
}

export const isProfile = (value: unknown): value is Profile => (PROFILES as readonly unknown[]).includes(value);
export const isMode = (value: unknown): value is Mode => (MODES as readonly unknown[]).includes(value);

/** What a round costs, in cents, for a bet in cents. */
export const costCents = (betCents: number, profile: Profile, mode: Mode) => Math.round(betCents * COST[profile][mode]);

/** What a round pays in cents, for a bet in cents, rounded down to the cent. */
export const winCents = (betCents: number, winHundredths: number) => Math.floor((betCents * winHundredths) / 100);

/** A round as stored and shown, amounts in times the bet. */
export function record(round: Round) {
  const x = (hundredths: number) => hundredths / 100;
  return {
    profile: round.profile,
    mode: round.mode,
    bought: round.bought,
    win: x(round.win),
    capped: round.capped,
    freeSpins: round.spins.filter((spin) => spin.free).length,
    spins: round.spins.map((spin) => ({
      free: spin.free,
      landed: spin.landed,
      eclipses: spin.eclipses,
      idle: spin.idle,
      scatters: spin.scatters,
      lines: spin.lines.map((line) => ({ ...line, base: x(line.base), win: x(line.win) })),
      win: x(spin.win),
      freeSpinsWon: spin.freeSpinsWon,
    })),
  };
}
