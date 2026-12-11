import { randomInt } from "crypto";

/**
 * Jungle Vault, a 15-cell hold-and-respin slot with two bonus games. This file is the game's whole definition, used
 * as it is by the API, the tests and the payout-rate script (scripts/vault-rtp.mjs), so what's measured is what's
 * played. It's pure: no database, no money.
 *
 * - 15 cells (5 columns, 3 rows), each spinning on its own. There are no regular symbols: prizes are only won in the
 *   two bonus games, and every bonus symbol pays only at the end of its bonus game.
 * - Coin Vault symbols: coins (1-5x the bet), fire coins (5-10x), MINI, MINOR and MAJOR jackpots (10x, 20x, 50x), the
 *   pot (collects every coin and fire coin and multiplies them by 1-10x), the mystery (opens to a coin, a pot or a
 *   jackpot) and the jackpot mystery (opens to a jackpot). 6 or more of them on the cells start the Coin Vault.
 *   Fire coins only land in the base game and stay on their cell until a Coin Vault ends. Jackpots only land in the
 *   bonus game.
 * - Prowl symbols: the panther, the panther mystery (opens to a panther or a MINI, MINOR or MAJOR panther), the panther
 *   jackpot mystery (opens to a MINI, MINOR or MAJOR panther) and the multiplier panther (2-5x, drawn at the end).
 *   6 or more of them start Prowl. In the base game the jackpot mystery and the multiplier panther always land
 *   sticky: most for 5-9 spins, some with ∞, staying until the next Prowl ends.
 * - A bonus game: every bonus symbol of its kind holds, 3 respins, each new symbol sets them back to 3; it ends when
 *   they run out or all 15 cells are full. Only its own symbols land during it. Mysteries open one by one at the end.
 * - Coin Vault pays the sum of its symbols. Prowl pays its 10 lines: 2, 3, 4 or 5 panthers of any kind in a row from
 *   the leftmost column pay 2, 5, 10 or 20 times the bet, times every multiplier panther on the line; panther
 *   jackpots pay their jackpot as well.
 * - All 15 cells full pays the GRAND, 750 times the bet, in place of everything else in that bonus game. 750 times
 *   the bet is also the most a spin can pay.
 * - Chance levels x2, x5 and x10 cost that many bets a spin and start both bonus games about that many times as often;
 *   every prize stays in times the (base) bet.
 * - Volatility, picked with the chillies: low starts the bonus games more often and they pay less, high starts them
 *   less often and they pay more (more symbols land in their respins). The payout rate is the same at every one.
 * - Sticky symbols belong to the bet, chance level and volatility they landed at.
 *
 * Amounts here are in times the bet: every prize is a whole number of bets.
 */

export const GAME_NAME = "Jungle Vault";
export const COLUMNS = 5;
export const ROWS = 3;
export const CELLS = COLUMNS * ROWS;
/** What a spin costs at the lowest chance level, in ALL. The Player's max stake applies to what a spin costs. */
export const BETS = [10, 25, 50, 100, 250, 500, 1000] as const;
/** The chance levels: what a spin costs, in bets. */
export const LEVELS = [1, 2, 5, 10] as const;
export type Level = (typeof LEVELS)[number];
export const isLevel = (value: unknown): value is Level => (LEVELS as readonly unknown[]).includes(value);
/** The volatilities, picked with the chillies: one, two or all three lit. */
export const VOLATILITIES = ["low", "standard", "high"] as const;
export type Volatility = (typeof VOLATILITIES)[number];
export const isVolatility = (value: unknown): value is Volatility => (VOLATILITIES as readonly unknown[]).includes(value);
/** What spins pay back on average, in percent of what they cost, at every chance level, as measured by scripts/vault-rtp.mjs. */
export const PAYOUT_RATE = 88;
/** How many bonus symbols start a bonus game. */
export const TRIGGER = 6;
export const RESPINS = 3;
/** The most a spin pays, and what all 15 cells full pays, in times the bet. */
export const GRAND = 750;
export const MAX_WIN = 750;
export const JACKPOTS = { MINI: 10, MINOR: 20, MAJOR: 50 } as const;
export type Jackpot = keyof typeof JACKPOTS;
/** What 2, 3, 4 and 5 panthers in a row pay on a line, in times the bet. */
export const LINE_PAYS = [2, 5, 10, 20] as const;
/** The 10 lines: for each column, which row (0 top, 2 bottom) the line runs through. */
export const LINE_SHAPES: number[][] = [
  [1, 1, 1, 1, 1],
  [0, 0, 0, 0, 0],
  [2, 2, 2, 2, 2],
  [0, 1, 2, 1, 0],
  [2, 1, 0, 1, 2],
  [1, 2, 2, 2, 1],
  [1, 0, 0, 0, 1],
  [2, 2, 1, 0, 0],
  [0, 0, 1, 2, 2],
  [2, 1, 1, 1, 0],
];

export const COIN_SYMBOLS = ["COIN", "FIRE", "MINI", "MINOR", "MAJOR", "POT", "MYSTERY", "JP_MYSTERY"] as const;
export const CAT_SYMBOLS = ["CAT", "CAT_MYSTERY", "CAT_JP", "CAT_MULT", "CAT_MINI", "CAT_MINOR", "CAT_MAJOR"] as const;
export type CoinSymbol = (typeof COIN_SYMBOLS)[number];
export type CatSymbol = (typeof CAT_SYMBOLS)[number];
export type Sym = CoinSymbol | CatSymbol;

/**
 * What's on a cell. `value`: a coin's or fire coin's prize, or a pot's once it has collected, in times the bet.
 * `mult`: a pot's multiplier, or a multiplier panther's once drawn. `left`: a sticky panther's spins to go, this one
 * included, or null for one with ∞ that stays until the next Prowl ends (a fire coin's is null too: it stays until the
 * next Coin Vault ends). A fire coin is always sticky.
 */
export type Cell = { sym: Sym; value?: number; mult?: number; left?: number | null };
export type Board = Array<Cell | null>;

export const isCoin = (cell: Cell | null): cell is Cell => cell !== null && (COIN_SYMBOLS as readonly string[]).includes(cell.sym);
export const isCat = (cell: Cell | null): cell is Cell => cell !== null && (CAT_SYMBOLS as readonly string[]).includes(cell.sym);
export const cellOf = (column: number, row: number) => column * ROWS + row;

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

// ——— What each symbol is worth when it's drawn ———

export const COIN_VALUES: ReadonlyArray<readonly [number, number]> = [
  [1, 40],
  [2, 26],
  [3, 16],
  [4, 11],
  [5, 7],
];
export const FIRE_VALUES: ReadonlyArray<readonly [number, number]> = [
  [5, 30],
  [6, 22],
  [7, 17],
  [8, 13],
  [9, 10],
  [10, 8],
];
export const POT_MULTS: ReadonlyArray<readonly [number, number]> = [
  [1, 24],
  [2, 22],
  [3, 16],
  [4, 11],
  [5, 9],
  [6, 6],
  [7, 5],
  [8, 3],
  [9, 2],
  [10, 2],
];
export const CAT_MULTS: ReadonlyArray<readonly [number, number]> = [
  [2, 48],
  [3, 28],
  [4, 14],
  [5, 10],
];
/** How many spins a timed sticky panther holds for, the spin it lands on included. */
export const STICKY_SPINS = [5, 6, 7, 8, 9] as const;
/** Out of 100 sticky panthers, how many land with ∞: they stay until the next Prowl ends instead of counting down. */
export const STICKY_INFINITE = 20;
/** What a mystery opens to (never a fire coin), and a jackpot mystery. */
export const MYSTERY_OPENS: ReadonlyArray<readonly [CoinSymbol, number]> = [
  ["COIN", 66],
  ["POT", 12],
  ["MINI", 14],
  ["MINOR", 6],
  ["MAJOR", 2],
];
export const JP_MYSTERY_OPENS: ReadonlyArray<readonly [Jackpot, number]> = [
  ["MINI", 70],
  ["MINOR", 24],
  ["MAJOR", 6],
];
export const CAT_MYSTERY_OPENS: ReadonlyArray<readonly [CatSymbol, number]> = [
  ["CAT", 72],
  ["CAT_MINI", 17],
  ["CAT_MINOR", 8],
  ["CAT_MAJOR", 3],
];
export const CAT_JP_OPENS: ReadonlyArray<readonly [CatSymbol, number]> = [
  ["CAT_MINI", 70],
  ["CAT_MINOR", 24],
  ["CAT_MAJOR", 6],
];

// ——— How often each symbol lands ———

/** The mix of each bonus game's symbols in the base game (relative within its family). */
export const BASE_COIN_MIX: Record<"COIN" | "FIRE" | "POT" | "MYSTERY" | "JP_MYSTERY", number> = { COIN: 70, FIRE: 4, POT: 8, MYSTERY: 12, JP_MYSTERY: 6 };
export const BASE_CAT_MIX: Record<"CAT" | "CAT_MYSTERY" | "CAT_JP" | "CAT_MULT", number> = {
  CAT: 72,
  CAT_MYSTERY: 18,
  CAT_JP: 3,
  CAT_MULT: 7,
};
/**
 * How often, out of 1,000,000, a free cell gets a Coin Vault symbol and a Prowl symbol in the base game, at each
 * chance level and volatility. With the bonus games' own odds below, these set the payout rate, measured by
 * scripts/vault-rtp.mjs; each level's pair is set so both bonus games start about that many times as often as at x1.
 * Against standard, low starts them about 1.2 times as often and high about 0.6 times as often.
 */
export const BASE_ODDS: Record<Volatility, Record<Level, { coin: number; cat: number }>> = {
  low: {
    1: { coin: 52_730, cat: 66_518 },
    2: { coin: 87_631, cat: 94_434 },
    5: { coin: 148_596, cat: 137_062 },
    10: { coin: 202_062, cat: 180_199 },
  },
  standard: {
    1: { coin: 44_221, cat: 58_992 },
    2: { coin: 76_086, cat: 85_700 },
    5: { coin: 134_775, cat: 126_973 },
    10: { coin: 186_395, cat: 166_964 },
  },
  high: {
    1: { coin: 29_272, cat: 43_123 },
    2: { coin: 52_545, cat: 66_617 },
    5: { coin: 101_900, cat: 104_692 },
    10: { coin: 150_172, cat: 137_997 },
  },
};
/** How often symbols land in the bonus games' respins, against standard: richer bonus games at high volatility. */
export const RESPIN_SCALE: Record<Volatility, { coin: number; cat: number }> = {
  low: { coin: 0.28, cat: 0.63 },
  standard: { coin: 1, cat: 1 },
  high: { coin: 2.37, cat: 1.76 },
};
/** What lands on each empty cell in a respin of the Coin Vault, out of 10,000 (the rest is nothing). */
export const COIN_RESPIN: Record<"COIN" | "POT" | "MYSTERY" | "JP_MYSTERY" | "MINI" | "MINOR" | "MAJOR", number> = {
  COIN: 250,
  POT: 20,
  MYSTERY: 30,
  JP_MYSTERY: 8,
  MINI: 14,
  MINOR: 6,
  MAJOR: 2,
};
/** What lands on each empty cell in a respin of Prowl, out of 10,000 (the rest is nothing). */
export const CAT_RESPIN: Record<"CAT" | "CAT_MYSTERY" | "CAT_JP" | "CAT_MULT", number> = { CAT: 200, CAT_MYSTERY: 45, CAT_JP: 9, CAT_MULT: 16 };
const RESPIN_OUT_OF = 10_000;
const BASE_OUT_OF = 1_000_000;

/** One cell as it lands; mysteries stay closed and multiplier panthers undrawn until their bonus game ends. */
function make(sym: Sym, draw: Draw, sticky = false): Cell {
  if (sym === "COIN") return { sym, value: pick(COIN_VALUES, draw) };
  if (sym === "FIRE") return { sym, value: pick(FIRE_VALUES, draw), left: null };
  if (sticky) return { sym, left: checked(draw, 100) < STICKY_INFINITE ? null : STICKY_SPINS[checked(draw, STICKY_SPINS.length)] };
  return { sym };
}

/** What lands on a free cell in the base game. */
function baseCell(level: Level, volatility: Volatility, draw: Draw): Cell | null {
  const odds = BASE_ODDS[volatility][level];
  const roll = checked(draw, BASE_OUT_OF);
  if (roll < odds.coin) {
    const sym = pick(Object.entries(BASE_COIN_MIX) as Array<[keyof typeof BASE_COIN_MIX, number]>, draw);
    return make(sym, draw);
  }
  if (roll < odds.coin + odds.cat) {
    const kind = pick(
      (Object.entries(BASE_CAT_MIX) as Array<[keyof typeof BASE_CAT_MIX, number]>).map(([key, weight]) => [key, Math.round(weight * 10)] as const),
      draw,
    );
    return make(kind, draw, kind === "CAT_JP" || kind === "CAT_MULT");
  }
  return null;
}

/** What lands on an empty cell in a respin. */
function respinCell(kind: "coin" | "cat", volatility: Volatility, draw: Draw): Cell | null {
  const table = kind === "coin" ? COIN_RESPIN : CAT_RESPIN;
  const scale = RESPIN_SCALE[volatility][kind];
  let roll = checked(draw, RESPIN_OUT_OF);
  for (const [sym, weight] of Object.entries(table) as Array<[Sym, number]>) {
    const scaled = Math.round(weight * scale);
    if (roll < scaled) return make(sym, draw);
    roll -= scaled;
  }
  return null;
}

// ——— Sticky symbols between paid spins ———

/** The sticky symbols on the cells between paid spins, for one bet, chance level and volatility. */
export type Sticky = Board;
/** Every bet, chance level and volatility's sticky symbols, by key (see stickyKey). */
export type Carry = Record<string, Sticky>;
/** "{bet in cents}:{chance level}", with ":low" or ":high" after it away from standard volatility. */
export const stickyKey = (betCents: number, level: Level, volatility: Volatility = "standard") =>
  volatility === "standard" ? `${betCents}:${level}` : `${betCents}:${level}:${volatility}`;
export const emptyBoard = (): Board => Array.from({ length: CELLS }, () => null);

/** Reads what a stored round left on the cells, checking it's the right shape (anything else counts as nothing). */
export function readCarry(stored: unknown): Carry {
  if (!stored || typeof stored !== "object") return {};
  const carry = (stored as { carry?: unknown }).carry;
  if (!carry || typeof carry !== "object") return {};
  const out: Carry = {};
  for (const [key, board] of Object.entries(carry as Record<string, unknown>)) {
    if (!/^\d+:\d+(:low|:high)?$/.test(key) || !Array.isArray(board) || board.length !== CELLS) continue;
    const cells = board.map((cell): Cell | null => {
      if (!cell || typeof cell !== "object") return null;
      const { sym, value, left } = cell as Cell;
      if (sym === "FIRE" && typeof value === "number" && FIRE_VALUES.some(([v]) => v === value)) return { sym, value, left: null };
      // Sticky panthers count down from 9 at most, or stay with ∞ (null) until the next Prowl ends.
      if ((sym === "CAT_JP" || sym === "CAT_MULT") && (left === null || (typeof left === "number" && Number.isInteger(left) && left >= 1 && left <= 9))) return { sym, left };
      return null;
    });
    if (cells.some((cell) => cell !== null)) out[key] = cells;
  }
  return out;
}

// ——— The bonus games ———

export type Respin = {
  /** The cells that landed on this respin. */
  landed: Array<{ cell: number; at: Cell }>;
  /** Respins left after it. */
  left: number;
};
export type Opened = { cell: number; from: Sym; to: Cell };
export type Collected = { cell: number; sum: number; mult: number; value: number };
export type LineWin = { line: number; count: number; mult: number; win: number };
export type JackpotWin = { cell: number; jackpot: Jackpot; win: number };

export type Bonus = {
  kind: "coin" | "cat";
  /** The cells as the bonus game starts. */
  start: Board;
  respins: Respin[];
  /** The mysteries as they open, one by one, in cell order. */
  opened: Opened[];
  /** Multiplier panthers' multipliers, as drawn at the end. */
  mults: Array<{ cell: number; mult: number }>;
  /** Each pot's collection (Coin Vault). */
  collected: Collected[];
  /** The winning lines (Prowl). */
  lines: LineWin[];
  jackpots: JackpotWin[];
  /** The cells as it ends, every mystery open. */
  end: Board;
  grand: boolean;
  /** What it pays, in times the bet. */
  win: number;
};

/** Plays the respins on a starting board of one bonus game's symbols. */
function respins(kind: "coin" | "cat", start: Board, volatility: Volatility, draw: Draw): { board: Board; respins: Respin[] } {
  const board = [...start];
  const played: Respin[] = [];
  let left = RESPINS;
  while (left > 0 && board.some((cell) => cell === null)) {
    const landed: Respin["landed"] = [];
    for (let cell = 0; cell < CELLS; cell++) {
      if (board[cell] !== null) continue;
      const at = respinCell(kind, volatility, draw);
      if (at) {
        board[cell] = at;
        landed.push({ cell, at });
      }
    }
    left = landed.length > 0 ? RESPINS : left - 1;
    played.push({ landed, left });
  }
  return { board, respins: played };
}

const jackpotOf = (sym: Sym): Jackpot | null => (sym === "MINI" || sym === "CAT_MINI" ? "MINI" : sym === "MINOR" || sym === "CAT_MINOR" ? "MINOR" : sym === "MAJOR" || sym === "CAT_MAJOR" ? "MAJOR" : null);

/** Opens the mysteries one by one, in cell order. */
function openMysteries(board: Board, draw: Draw): Opened[] {
  const opened: Opened[] = [];
  board.forEach((cell, index) => {
    if (!cell) return;
    let to: Cell | null = null;
    if (cell.sym === "MYSTERY") to = make(pick(MYSTERY_OPENS, draw), draw);
    else if (cell.sym === "JP_MYSTERY") to = { sym: pick(JP_MYSTERY_OPENS, draw) };
    else if (cell.sym === "CAT_MYSTERY") to = { sym: pick(CAT_MYSTERY_OPENS, draw) };
    else if (cell.sym === "CAT_JP") to = { sym: pick(CAT_JP_OPENS, draw) };
    if (!to) return;
    board[index] = to;
    opened.push({ cell: index, from: cell.sym, to });
  });
  return opened;
}

/** The Coin Vault, from its starting cells to what it pays. */
export function coinVault(start: Board, draw: Draw = randomInt, volatility: Volatility = "standard"): Bonus {
  const { board, respins: played } = respins("coin", start, volatility, draw);
  const grand = board.every((cell) => cell !== null);
  const end = board.map((cell) => (cell ? { ...cell } : null));
  const opened = openMysteries(end, draw);
  // Each pot collects every coin and fire coin (not other pots) and multiplies the sum.
  const sum = end.reduce((total, cell) => total + (cell && (cell.sym === "COIN" || cell.sym === "FIRE") ? (cell.value ?? 0) : 0), 0);
  const collected: Collected[] = [];
  end.forEach((cell, index) => {
    if (cell?.sym !== "POT") return;
    const mult = pick(POT_MULTS, draw);
    cell.mult = mult;
    cell.value = sum * mult;
    collected.push({ cell: index, sum, mult, value: sum * mult });
  });
  const jackpots: JackpotWin[] = [];
  end.forEach((cell, index) => {
    const jackpot = cell ? jackpotOf(cell.sym) : null;
    if (jackpot) jackpots.push({ cell: index, jackpot, win: JACKPOTS[jackpot] });
  });
  const total = end.reduce((t, cell) => t + (cell && (cell.sym === "COIN" || cell.sym === "FIRE" || cell.sym === "POT") ? (cell.value ?? 0) : 0), 0) + jackpots.reduce((t, won) => t + won.win, 0);
  return { kind: "coin", start, respins: played, opened, mults: [], collected, lines: [], jackpots, end, grand, win: grand ? GRAND : total };
}

/** One line's win in Prowl: panthers of any kind in a row from the leftmost column, times its multiplier panthers. */
export function lineWin(board: Board, line: number): LineWin | null {
  const cells = LINE_SHAPES[line].map((row, column) => board[cellOf(column, row)]);
  let count = 0;
  while (count < COLUMNS && isCat(cells[count])) count++;
  if (count < 2) return null;
  const mult = cells.slice(0, count).reduce((product, cell) => product * (cell?.sym === "CAT_MULT" ? (cell.mult ?? 1) : 1), 1);
  return { line, count, mult, win: LINE_PAYS[count - 2] * mult };
}

/** Prowl, from its starting cells to what it pays. */
export function prowl(start: Board, draw: Draw = randomInt, volatility: Volatility = "standard"): Bonus {
  const { board, respins: played } = respins("cat", start, volatility, draw);
  const grand = board.every((cell) => cell !== null);
  const end = board.map((cell) => (cell ? { sym: cell.sym } : null)) as Board;
  const opened = openMysteries(end, draw);
  const mults: Bonus["mults"] = [];
  end.forEach((cell, index) => {
    if (cell?.sym !== "CAT_MULT") return;
    cell.mult = pick(CAT_MULTS, draw);
    mults.push({ cell: index, mult: cell.mult });
  });
  const lines = LINE_SHAPES.map((_, line) => lineWin(end, line)).filter((won): won is LineWin => won !== null);
  const jackpots: JackpotWin[] = [];
  end.forEach((cell, index) => {
    const jackpot = cell ? jackpotOf(cell.sym) : null;
    if (jackpot) jackpots.push({ cell: index, jackpot, win: JACKPOTS[jackpot] });
  });
  const total = lines.reduce((t, won) => t + won.win, 0) + jackpots.reduce((t, won) => t + won.win, 0);
  return { kind: "cat", start, respins: played, opened, mults, collected: [], lines, jackpots, end, grand, win: grand ? GRAND : total };
}

// ——— A paid spin ———

export type Round = {
  level: Level;
  volatility: Volatility;
  /** The sticky symbols as the spin starts (after the timed ones have counted down). */
  held: Board;
  /** Timed sticky panthers that ran out as this spin started. */
  expired: number[];
  /** The cells once this spin has landed, sticky symbols included. */
  landed: Board;
  coin: Bonus | null;
  cat: Bonus | null;
  /** The bonus games' wins before the cap. */
  total: number;
  /** What the spin pays, in times the bet: at most MAX_WIN. */
  win: number;
  capped: boolean;
  /** The sticky symbols left on the cells for this bet and chance level's next spin. */
  sticky: Sticky;
};

/** Counts the timed sticky panthers down as a spin starts: one that has had its spins goes. */
export function countDown(sticky: Sticky): { held: Board; expired: number[] } {
  const expired: number[] = [];
  const held = sticky.map((cell, index) => {
    if (!cell) return null;
    if (typeof cell.left === "number") {
      if (cell.left <= 1) {
        expired.push(index);
        return null;
      }
      return { ...cell, left: cell.left - 1 };
    }
    return { ...cell };
  });
  return { held, expired };
}

/** One paid spin at a chance level and volatility, on the sticky symbols the last spin at this bet, level and volatility left. */
export function play(level: Level, sticky: Sticky = emptyBoard(), draw: Draw = randomInt, volatility: Volatility = "standard"): Round {
  const { held, expired } = countDown(sticky);
  const landed: Board = held.map((cell) => cell ?? baseCell(level, volatility, draw));
  const coins = landed.filter(isCoin).length;
  const cats = landed.filter(isCat).length;
  const coin = coins >= TRIGGER ? coinVault(landed.map((cell) => (isCoin(cell) ? cell : null)), draw, volatility) : null;
  const cat = cats >= TRIGGER ? prowl(landed.map((cell) => (isCat(cell) ? cell : null)), draw, volatility) : null;
  const total = (coin?.win ?? 0) + (cat?.win ?? 0);
  // A bonus game takes its own sticky symbols with it; the others stay.
  const next: Sticky = landed.map((cell) => {
    if (!cell || cell.left === undefined) return null;
    if (coin && isCoin(cell)) return null;
    if (cat && isCat(cell)) return null;
    return { ...cell };
  });
  return { level, volatility, held, expired, landed, coin, cat, total, win: Math.min(total, MAX_WIN), capped: total > MAX_WIN, sticky: next };
}

// ——— A bought Coin Vault ———

/** The shop's five Coin Vault buys, LOW to DOUBLE EXTREME: the symbols it starts with, as drawn on each card. */
export const BUYS = {
  low: { FIRE: 1, COIN: 5 },
  standard: { FIRE: 1, COIN: 5, MYSTERY: 1 },
  high: { FIRE: 3, COIN: 5, MYSTERY: 1 },
  extreme: { FIRE: 3, COIN: 5, MYSTERY: 1, JP_MYSTERY: 1 },
  double: { FIRE: 5, COIN: 2, MYSTERY: 2, JP_MYSTERY: 1 },
} as const satisfies Record<string, Partial<Record<CoinSymbol, number>>>;
export type Buy = keyof typeof BUYS;
export const isBuy = (value: unknown): value is Buy => typeof value === "string" && Object.prototype.hasOwnProperty.call(BUYS, value);
/**
 * What each buy costs, in bets, at each volatility (it plays at the one picked): what it pays on average over
 * PAYOUT_RATE, as measured by scripts/vault-rtp.mjs.
 */
export const BUY_PRICES: Record<Volatility, Record<Buy, number>> = {
  low: { low: 23, standard: 37, high: 58, extreme: 75, double: 111 },
  standard: { low: 33, standard: 47, high: 67, extreme: 82, double: 119 },
  high: { low: 76, standard: 86, high: 104, extreme: 117, double: 156 },
};

/**
 * A bought Coin Vault: the buy's symbols on cells picked at random, then the bonus game as usual. The base game's
 * sticky symbols are left as they were, for the next paid spin.
 */
export function buy(kind: Buy, sticky: Sticky = emptyBoard(), draw: Draw = randomInt, volatility: Volatility = "standard"): Round {
  const symbols = Object.entries(BUYS[kind]).flatMap(([sym, count]) => Array.from({ length: count }, () => sym as CoinSymbol));
  const cells = Array.from({ length: CELLS }, (_, index) => index);
  const start: Board = emptyBoard();
  for (const sym of symbols) {
    const at = cells.splice(checked(draw, cells.length), 1)[0];
    start[at] = make(sym, draw);
  }
  const coin = coinVault(start, draw, volatility);
  return {
    level: 1,
    volatility,
    held: emptyBoard(),
    expired: [],
    landed: start,
    coin,
    cat: null,
    total: coin.win,
    win: Math.min(coin.win, MAX_WIN),
    capped: coin.win > MAX_WIN,
    sticky: sticky.map((cell) => (cell ? { ...cell } : null)),
  };
}

/** What a round pays in cents, for a bet in cents. Every prize is a whole number of bets. */
export const winCents = (betCents: number, win: number) => Math.floor(betCents * win);
// ——— Double or nothing (x2) ———

/** A win can be doubled this many times in a row at most… */
export const GAMBLE_STEPS = 5;
/** …and never to more than this, in cents (50,000 ALL). */
export const GAMBLE_MAX_CENTS = 5_000_000;
/** A win in cents still open to double or nothing after `steps` doubles; null when there's none or it's at a limit. */
export const openAfter = (winCents: number, steps: number) => (winCents > 0 && steps < GAMBLE_STEPS && winCents * 2 <= GAMBLE_MAX_CENTS ? { cents: winCents, steps } : null);
export type Open = NonNullable<ReturnType<typeof openAfter>>;
/** The win open to double or nothing in a stored round, read strictly. */
export function readOpen(stored: unknown): Open | null {
  const open = stored && typeof stored === "object" ? (stored as { open?: unknown }).open : null;
  if (!open || typeof open !== "object") return null;
  const { cents, steps } = open as Open;
  return Number.isInteger(cents) && Number.isInteger(steps) ? openAfter(cents, steps) : null;
}

/** What a buy costs in cents. */
export const buyCents = (betCents: number, kind: Buy, volatility: Volatility) => betCents * BUY_PRICES[volatility][kind];
/** What a spin costs in cents. */
export const costCents = (betCents: number, level: Level) => betCents * level;

/** A round as stored and shown, with every bet and level's sticky symbols after it. */
export function record(round: Round, carry: Carry, key: string) {
  const next: Carry = { ...carry };
  if (round.sticky.some((cell) => cell !== null)) next[key] = round.sticky;
  else delete next[key];
  return {
    win: round.win,
    level: round.level,
    volatility: round.volatility,
    held: round.held,
    expired: round.expired,
    landed: round.landed,
    coin: round.coin,
    cat: round.cat,
    total: round.total,
    capped: round.capped,
    sticky: round.sticky,
    carry: next,
  };
}
