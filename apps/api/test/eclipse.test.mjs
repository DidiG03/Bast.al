// Run with `npm test --workspace apps/api` (builds first). Zeus Vs Hades Gods Of War 250's rules: 15 lines, wilds, eclipses that fill
// their reel with an adding multiplier, three scatters for 10 free spins with sticky eclipses, super spins, buying free
// spins on two sides, and the 25,000× cap. The payout rate is measured by scripts/eclipse-rtp.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COST,
  FREE_SPINS,
  LINES,
  LINE_SHAPES,
  MAX_WIN,
  MODES,
  MULTIPLIER_VALUES,
  PAYS,
  PROFILES,
  ROWS,
  SCATTER_REELS,
  SPINS2_MULTIPLIER,
  SUPER2_MULTIPLIER,
  bestOnLine,
  costCents,
  expanding,
  freeSpin,
  linesOn,
  paidSpin,
  play,
  record,
  reelStrips,
  winCents,
} from "../dist/casino/eclipse.js";

/** A grid from five columns written top to bottom: "O" orb, "P" planet, "A" ace, "K" king, "Q" queen, "J" jack, "T" ten, "W" wild, "X" eclipse, "S" scatter. */
const CODES = { O: "ORB", P: "PLANET", C: "COMET", R: "STAR", H: "HOURGLASS", A: "ACE", K: "KING", Q: "QUEEN", J: "JACK", T: "TEN", W: "WILD", X: "XWILD", S: "SCATTER" };
const grid = (...columns) => columns.map((column) => [...column].map((code) => CODES[code]));
const cells = (codes) => [...codes].map((code) => CODES[code]);
const none = [0, 0, 0, 0, 0];

/** A repeatable random draw. */
function seeded(start) {
  let a = start >>> 0;
  return (below) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
  };
}

test("5 rows and 15 different lines, each through one row of every reel: the five rows, the two diagonals and eight zigzags", () => {
  assert.equal(ROWS, 5);
  assert.equal(LINE_SHAPES.length, LINES);
  assert.equal(LINES, 15);
  assert.equal(new Set(LINE_SHAPES.map((shape) => shape.join(""))).size, LINES);
  for (const shape of LINE_SHAPES) assert.ok(shape.length === 5 && shape.every((row) => row >= 0 && row <= 4));
  assert.deepEqual(LINE_SHAPES.slice(0, 5), [0, 1, 2, 3, 4].map((row) => [row, row, row, row, row]));
  assert.deepEqual(LINE_SHAPES[5], [0, 1, 2, 3, 4]);
  assert.deepEqual(LINE_SHAPES[6], [4, 3, 2, 1, 0]);
  assert.deepEqual(LINE_SHAPES[14], [4, 3, 4, 3, 4]);
});

test("a line pays 3, 4 or 5 in a row from the left; wilds stand in, and the best win on the line is paid", () => {
  assert.deepEqual(bestOnLine(cells("AAAKQ")), { symbol: "ACE", count: 3, base: PAYS.ACE[0] });
  assert.equal(bestOnLine(cells("AAKAA")), null);
  assert.deepEqual(bestOnLine(cells("AWAWA")), { symbol: "ACE", count: 5, base: PAYS.ACE[2] });
  // Three wilds alone pay like the top symbol, more than the four kings they'd make.
  assert.deepEqual(bestOnLine(cells("WWXKQ")), { symbol: "WILD", count: 3, base: PAYS.WILD[0] });
  // Four orbs with the wilds beat the three wilds alone.
  assert.deepEqual(bestOnLine(cells("WWWOQ")), { symbol: "ORB", count: 4, base: PAYS.ORB[1] });
  // The scatter breaks a line and isn't stood in for.
  assert.equal(bestOnLine(cells("WSAAA")), null);
});

test("an eclipse's multiplier multiplies the lines it's part of; two on a line add up", () => {
  // Reels 2 and 3 filled with eclipses (×3 and ×5): the middle row (line 3) has kings on reels 1, 4 and 5.
  const filled = grid("AJKQT", "XXXXX", "XXXXX", "QAKJT", "JQKAT");
  const middle = linesOn(filled, [0, 3, 5, 0, 0]).find((line) => line.line === 2);
  assert.deepEqual([middle.symbol, middle.count, middle.multiplier, middle.win], ["KING", 5, 8, PAYS.KING[2] * 8]);
  // A line that stops after reel 3 only gets reels 2 and 3's: the top row is ace, eclipse, eclipse, queen.
  const top = linesOn(filled, [0, 3, 5, 0, 0]).find((line) => line.line === 0);
  assert.deepEqual([top.count, top.multiplier], [3, 8]);
  // No eclipse on the line: no multiplier.
  const plain = linesOn(grid("AJKQT", "AJKQT", "AJKQT", "TQJAK", "TQJAK"), none).find((line) => line.line === 0);
  assert.equal(plain.multiplier, 1);
});

test("in a paid spin an eclipse fills its reel only when that's part of a win", () => {
  // Kings on reels 1 and 3 of the middle row: the eclipse on reel 2 joins them.
  assert.deepEqual(expanding(grid("AJKQT", "TQXJA", "QAKJT", "JTAQK", "TJQAK"), [1], [0, 4, 0, 0, 0]), [1]);
  // Nothing on reel 1 matches reel 3 on any line through reel 2: it stays put.
  assert.deepEqual(expanding(grid("AAAAA", "TQXJA", "OPCRH", "JTAQK", "TJQAK"), [1], [0, 4, 0, 0, 0]), []);
});

test("reels: scatters only on reels 1, 3 and 5 of a paid spin; none on super spins or free spins", () => {
  const strips = reelStrips();
  for (const side of PROFILES) {
    strips[side].forEach((strip, reel) => assert.equal(strip.includes("SCATTER"), SCATTER_REELS.includes(reel)));
    for (const set of ["spins", `free${side}`, `super1${side}`, `super2${side}`]) assert.ok(strips[set].every((strip) => !strip.includes("SCATTER")), set);
  }
  assert.ok(strips.spins.every((strip) => !strip.includes("XWILD")));
  // One eclipse and one scatter to a reel at most at a time: the strips space them out by more than the 5 rows.
  for (const set of Object.values(strips)) for (const strip of set) {
    strip.forEach((cell, at) => {
      if (cell === "XWILD" || cell === "SCATTER") for (let step = 1; step < 5; step++) assert.notEqual(strip[(at + step) % strip.length], cell);
    });
  }
  // Both sides play the same normal spins: their reels differ only in scatters, swapped for tens.
  for (let reel = 0; reel < 5; reel++) {
    const count = (side) => strips[side][reel].reduce((tally, cell) => ({ ...tally, [cell]: (tally[cell] ?? 0) + 1 }), {});
    const sun = count("SUN");
    const moon = count("MOON");
    assert.equal(strips.SUN[reel].length, strips.MOON[reel].length);
    for (const symbol of Object.keys(sun)) if (symbol !== "SCATTER" && symbol !== "TEN") assert.equal(sun[symbol], moon[symbol], symbol);
    // The Moon (Olympus) side's free spins come more often.
    if (SCATTER_REELS.includes(reel)) assert.ok(moon.SCATTER > sun.SCATTER);
  }
});

test("three scatters give 10 free spins, played out at once, that can't be won again", () => {
  const draw = seeded(3);
  let seen = 0;
  for (let i = 0; i < 20000 && seen < 5; i++) {
    const round = play(draw, "SUN", "NORMAL");
    const [first, ...free] = round.spins;
    if (first.scatters >= 3) {
      seen++;
      assert.equal(first.freeSpinsWon, FREE_SPINS);
      assert.ok(round.capped || free.length === FREE_SPINS);
      assert.ok(free.every((spin) => spin.free && spin.freeSpinsWon === 0 && spin.scatters === 0));
    } else assert.equal(round.spins.length, 1);
  }
  assert.ok(seen > 0);
});

test("in free spins every eclipse fills its reel and stays, with its multiplier, to the end", () => {
  const draw = seeded(11);
  const sticky = new Map();
  let landed = 0;
  for (let i = 0; i < 40; i++) {
    const before = new Map(sticky);
    const spin = freeSpin("MOON", sticky, draw);
    for (const [reel, multiplier] of before) {
      const held = spin.eclipses.find((eclipse) => eclipse.reel === reel);
      assert.deepEqual([held.multiplier, held.fresh], [multiplier, false]);
      assert.ok(spin.landed[reel].every((cell) => cell === "XWILD"));
    }
    for (const eclipse of spin.eclipses.filter((eclipse) => eclipse.fresh)) {
      landed++;
      assert.ok(MULTIPLIER_VALUES.includes(eclipse.multiplier));
      assert.ok(!before.has(eclipse.reel));
    }
    assert.equal(spin.eclipses.length, sticky.size);
  }
  assert.ok(landed > 0);
});

test("super spins: every spin lands one eclipse, Super spin 2's at 250×, and no scatters", () => {
  const draw = seeded(5);
  for (let i = 0; i < 300; i++) {
    for (const mode of ["SPINS1", "SPINS2"]) {
      const spin = paidSpin("SUN", mode, draw);
      const eclipses = spin.landed.flat().filter((cell) => cell === "XWILD").length;
      assert.equal(eclipses, 1);
      assert.equal(spin.scatters, 0);
      assert.equal(spin.freeSpinsWon, 0);
      assert.equal(spin.eclipses.length + spin.idle.length, 1);
      if (mode === "SPINS2" && spin.eclipses.length) assert.equal(spin.eclipses[0].multiplier, SPINS2_MULTIPLIER);
    }
  }
});

test("buying free spins: 10 of them; super free spins are sure of an eclipse on the first, at 100× (Moon) or 250× (Sun) for super 2", () => {
  const draw = seeded(9);
  for (const side of PROFILES) {
    for (const mode of ["BUY", "SUPER1", "SUPER2"]) {
      for (let i = 0; i < 30; i++) {
        const round = play(draw, side, mode);
        assert.ok(round.bought);
        assert.ok(round.spins.every((spin) => spin.free));
        assert.ok(round.capped || round.spins.length === FREE_SPINS);
        const fresh = round.spins[0].eclipses.filter((eclipse) => eclipse.fresh);
        if (mode !== "BUY") assert.ok(fresh.length >= 1);
        if (mode === "SUPER2") assert.ok(fresh.some((eclipse) => eclipse.multiplier === SUPER2_MULTIPLIER[side]));
      }
    }
  }
});

test("a round never pays more than 25,000× the bet, and stops its free spins there", () => {
  assert.equal(MAX_WIN, 25000);
  const draw = seeded(1);
  let capped = 0;
  for (let i = 0; i < 400; i++) {
    const round = play(draw, "SUN", "SUPER2");
    assert.ok(round.win <= MAX_WIN * 100);
    if (round.capped) {
      capped++;
      assert.equal(round.win, MAX_WIN * 100);
      const before = round.spins.slice(0, -1).reduce((sum, spin) => sum + spin.win, 0);
      assert.ok(before < MAX_WIN * 100, "the free spins stop on the one that reaches the cap");
    }
  }
  assert.ok(capped > 0);
});

test("prices by side, and money in cents", () => {
  // Olympus (the Moon) and Hades (the Sun), as the rules give them.
  assert.deepEqual(COST.MOON, { NORMAL: 1, SPINS1: 10, SPINS2: 300, BUY: 75, SUPER1: 300, SUPER2: 1750 });
  assert.deepEqual(COST.SUN, { NORMAL: 1, SPINS1: 10, SPINS2: 300, BUY: 150, SUPER1: 300, SUPER2: 3500 });
  assert.deepEqual(SUPER2_MULTIPLIER, { MOON: 100, SUN: 250 });
  // The paytable's tiers: Zeus / the fire king and the wilds 10:5:1 at the top; Pegasus / the wolves and the eagle half
  // that; the helmet and the chalice a quarter; the card ranks a twentieth.
  assert.deepEqual(PAYS.ORB, [500, 2500, 5000]);
  assert.deepEqual(PAYS.WILD, PAYS.ORB);
  for (const symbol of ["STAR", "PLANET"]) assert.deepEqual(PAYS[symbol], [250, 1250, 2500], symbol);
  for (const symbol of ["COMET", "HOURGLASS"]) assert.deepEqual(PAYS[symbol], [125, 625, 1250], symbol);
  for (const symbol of ["ACE", "KING", "QUEEN", "JACK", "TEN"]) assert.deepEqual(PAYS[symbol], [25, 125, 250], symbol);
  assert.deepEqual([...MODES], ["NORMAL", "SPINS1", "SPINS2", "BUY", "SUPER1", "SUPER2"]);
  assert.equal(costCents(5000, "SUN", "BUY"), 750000);
  assert.equal(winCents(5000, 250), 12500);
  assert.equal(winCents(333, 25), 83);
});

test("the same draws play the same round, and the record keeps it in times the bet", () => {
  const a = play(seeded(42), "SUN", "SUPER1");
  const b = play(seeded(42), "SUN", "SUPER1");
  assert.deepEqual(a, b);
  const kept = record(a);
  assert.equal(kept.win, a.win / 100);
  assert.equal(kept.freeSpins, FREE_SPINS - (a.capped ? FREE_SPINS - a.spins.length : 0));
  assert.equal(kept.spins[0].win, a.spins[0].win / 100);
  assert.ok(kept.spins.every((spin) => Array.isArray(spin.landed) && spin.landed.length === 5 && spin.landed.every((column) => column.length === 5)));
});
