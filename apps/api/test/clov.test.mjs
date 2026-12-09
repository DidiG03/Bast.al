// Run with `npm test --workspace apps/api` (builds first). Clov Boss's rules (src/casino/clov.ts): the lines, the
// clover wild and how it grows on any of its reels, the two stars, where each special symbol lands, and the payout rate.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Clov = require("../dist/casino/clov.js");

/** A repeatable random draw (mulberry32). */
function seeded(seed) {
  let a = seed >>> 0;
  return (below) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
  };
}

/** A grid with no win. */
function quiet() {
  return [
    ["PLUM", "ORANGE", "BELL"],
    ["GRAPES", "BANANA", "STRAWBERRY"],
    ["ORANGE", "PLUM", "GRAPES"],
    ["BELL", "SEVEN", "BANANA"],
    ["STRAWBERRY", "GRAPES", "PLUM"],
  ];
}
const U = Clov.UNIT;
const linePay = (symbol, count) => Clov.LINE_PAYS[symbol][count - 2] * Clov.LINE_BET;

test("a quiet grid pays nothing", () => {
  const round = Clov.evaluate(quiet());
  assert.equal(round.lines.length, 0);
  assert.equal(round.scatters.length, 0);
  assert.equal(round.win, 0);
  assert.deepEqual(round.grown, []);
});

test("a line pays from the leftmost reel, in line bets", () => {
  const grid = quiet();
  for (let reel = 0; reel < 4; reel++) grid[reel][1] = "BELL";
  const middle = Clov.evaluate(grid).lines.find((won) => won.line === 0);
  assert.deepEqual(middle, { line: 0, symbol: "BELL", count: 4, win: linePay("BELL", 4) });
});

test("the V lines follow their shape", () => {
  const grid = quiet();
  [0, 1, 2, 1, 0].forEach((row, reel) => (grid[reel][row] = "SEVEN"));
  const v = Clov.evaluate(grid).lines.find((won) => won.line === 3);
  assert.deepEqual(v, { line: 3, symbol: "SEVEN", count: 5, win: linePay("SEVEN", 5) });
});

test("only the seven pays for two", () => {
  const grid = quiet();
  grid[0][0] = "SEVEN";
  grid[1][0] = "SEVEN";
  assert.deepEqual(Clov.lineWin(grid, 1), { line: 1, symbol: "SEVEN", count: 2, win: linePay("SEVEN", 2) });
  grid[0][0] = "CHERRY";
  grid[1][0] = "CHERRY";
  assert.equal(Clov.lineWin(grid, 1), null);
});

test("the pays are the game's paytable: at a 200 bet, five sevens on a line pay 120,000", () => {
  const at200 = (symbol, count) => (linePay(symbol, count) / U) * 200;
  assert.deepEqual([2, 3, 4, 5].map((count) => at200("SEVEN", count)), [400, 2000, 8000, 120000]);
  for (const symbol of ["GRAPES", "STRAWBERRY"]) assert.deepEqual([3, 4, 5].map((count) => at200(symbol, count)), [1600, 4000, 20000]);
  assert.deepEqual([3, 4, 5].map((count) => at200("BELL", count)), [800, 2000, 8000]);
  for (const symbol of ["BANANA", "PLUM", "ORANGE", "CHERRY"]) assert.deepEqual([3, 4, 5].map((count) => at200(symbol, count)), [400, 1200, 4000]);
  assert.deepEqual([3, 4, 5].map((count) => Clov.STAR_PAYS[count] * 200), [600, 4000, 20000]);
  assert.equal(Clov.BLUE_STAR_PAY * 200, 4000);
});

test("a clover stands in for the symbol it joins", () => {
  const grid = quiet();
  grid[0][0] = "PLUM";
  grid[1][0] = "CLOVER";
  grid[2][0] = "PLUM";
  assert.deepEqual(Clov.lineWin(grid, 1), { line: 1, symbol: "PLUM", count: 3, win: linePay("PLUM", 3) });
});

test("a clover grows to fill its reel, and the wins count on the grown reel", () => {
  const grid = quiet();
  grid[0][0] = "SEVEN";
  grid[1][0] = "SEVEN";
  grid[2][2] = "CLOVER";
  const round = Clov.evaluate(grid);
  assert.deepEqual(round.grown, [2]);
  assert.deepEqual(round.grid[2], ["CLOVER", "CLOVER", "CLOVER"]);
  assert.deepEqual(round.landed[2], ["ORANGE", "PLUM", "CLOVER"]);
  assert.deepEqual(
    round.lines.find((won) => won.line === 1),
    { line: 1, symbol: "SEVEN", count: 3, win: linePay("SEVEN", 3) },
  );
});

test("clovers on reels 2 and 4 grow too, each filling its own reel", () => {
  const grid = quiet();
  grid[0][0] = "PLUM";
  grid[1][0] = "CLOVER";
  grid[2][0] = "PLUM";
  grid[3][2] = "CLOVER";
  const round = Clov.evaluate(grid);
  assert.deepEqual(round.grown, [1, 3]);
  assert.deepEqual(round.grid[1], ["CLOVER", "CLOVER", "CLOVER"]);
  assert.deepEqual(round.grid[3], ["CLOVER", "CLOVER", "CLOVER"]);
  assert.deepEqual(round.grid[0], round.landed[0]);
  // The top line: plum, clover, plum, clover: four plums.
  assert.deepEqual(Clov.lineWin(round.grid, 1), { line: 1, symbol: "PLUM", count: 4, win: linePay("PLUM", 4) });
});

test("stars break a line and clovers don't stand in for them", () => {
  const grid = quiet();
  grid[0][1] = "STAR";
  grid[1][1] = "CLOVER";
  grid[3][1] = "STAR";
  assert.equal(Clov.lineWin(grid, 0), null);
});

test("gold stars pay for 3, 4 and 5 anywhere, in times the bet", () => {
  for (const count of [3, 4, 5]) {
    const grid = quiet();
    for (let reel = 0; reel < count; reel++) grid[reel][reel % 3] = "STAR";
    const stars = Clov.evaluate(grid).scatters.find((won) => won.symbol === "STAR");
    assert.equal(stars.cells.length, count);
    assert.equal(stars.win, Clov.STAR_PAYS[count] * U);
  }
  const two = quiet();
  two[0][0] = "STAR";
  two[4][2] = "STAR";
  assert.equal(Clov.evaluate(two).scatters.length, 0);
});

test("blue stars pay only on all three of their reels", () => {
  const grid = quiet();
  grid[0][2] = "BLUE_STAR";
  grid[2][0] = "BLUE_STAR";
  assert.equal(Clov.evaluate(grid).scatters.length, 0);
  grid[4][1] = "BLUE_STAR";
  const blue = Clov.evaluate(grid).scatters.find((won) => won.symbol === "BLUE_STAR");
  assert.equal(blue.win, Clov.BLUE_STAR_PAY * U);
  assert.equal(Clov.evaluate(grid).win, Clov.BLUE_STAR_PAY * U);
});

test("line wins and star wins add up", () => {
  const grid = quiet();
  for (let reel = 0; reel < 3; reel++) grid[reel][1] = "GRAPES";
  grid[0][0] = "STAR";
  grid[3][0] = "STAR";
  grid[4][2] = "STAR";
  const round = Clov.evaluate(grid);
  assert.equal(round.win, linePay("GRAPES", 3) + Clov.STAR_PAYS[3] * U);
});

test("each special symbol lands only where it may, at most one star of each kind a reel", () => {
  const draw = seeded(3);
  for (let i = 0; i < 20_000; i++) {
    const grid = Clov.land(draw);
    grid.forEach((reel, r) => {
      if (!Clov.WILD_REELS.includes(r)) assert.ok(!reel.includes("CLOVER"), `a clover on reel ${r + 1}`);
      if (!Clov.BLUE_STAR_REELS.includes(r)) assert.ok(!reel.includes("BLUE_STAR"), `a blue star on reel ${r + 1}`);
      assert.ok(reel.filter((cell) => cell === "STAR").length <= 1);
      assert.ok(reel.filter((cell) => cell === "BLUE_STAR").length <= 1);
    });
  }
});

test("a draw out of range is refused", () => {
  assert.throws(() => Clov.land(() => -1), /out of range/);
});

test("the win in cents rounds down", () => {
  assert.equal(Clov.winCents(1000, 1500), 1500);
  assert.equal(Clov.winCents(333, 333), 110);
});

test("the payout rate is close to what the rules say", () => {
  const draw = seeded(7);
  const rounds = 300_000;
  let paid = 0;
  for (let i = 0; i < rounds; i++) paid += Clov.play(draw).win;
  const rate = (paid / rounds / U) * 100;
  assert.ok(Math.abs(rate - Clov.PAYOUT_RATE) < 2.5, `measured ${rate.toFixed(2)}%`);
});
