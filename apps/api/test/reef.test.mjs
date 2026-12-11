// Run with `npm test --workspace apps/api` (builds first). Great Blue TM's rules:
// 25 lines that pay for the same symbol in a row from the first reel, with no
// wild, scatter or bonus. The payout rate is measured by scripts/reef-rtp.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LINES, LINE_PAYS, LINE_SHAPES, MAX_WIN, REEL_STRIPS, SYMBOLS, costCents, evaluate, isLines, land, play, record, spin, winCents } from "../dist/casino/reef.js";

/** A grid from five columns written top to bottom: "M" orca (MANTA), "U" turtle, "O" shark, "R" starfish, "A" ace and so on. */
const CODES = { M: "MANTA", U: "TURTLE", S: "SHELL", O: "OCTOPUS", R: "CRAB", A: "ACE", Q: "QUEEN", T: "TEN", N: "NINE" };
const grid = (...columns) => columns.map((column) => [...column].map((code) => CODES[code]));
const middle = (result) => result.lines.find((line) => line.line === 0);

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

test("9 symbols, none of them wild or scatter", () => {
  assert.deepEqual([...SYMBOLS], ["MANTA", "TURTLE", "SHELL", "OCTOPUS", "CRAB", "ACE", "QUEEN", "TEN", "NINE"]);
  assert.ok(REEL_STRIPS.every((strip) => strip.every((symbol) => SYMBOLS.includes(symbol))));
});

test("25 different lines, each through one row of every reel", () => {
  assert.equal(LINE_SHAPES.length, LINES);
  assert.equal(new Set(LINE_SHAPES.map((shape) => shape.join(""))).size, LINES);
  for (const shape of LINE_SHAPES) assert.ok(shape.length === 5 && shape.every((row) => row >= 0 && row <= 2));
});

test("a line pays for the same symbol in a row from the first reel", () => {
  const three = evaluate(grid("QMT", "NMT", "QMA", "NAT", "QTT"));
  assert.deepEqual([middle(three).symbol, middle(three).count, middle(three).win], ["MANTA", 3, LINE_PAYS.MANTA[1]]);
  const five = evaluate(grid("QMT", "NMT", "QMA", "NMT", "QMN"));
  assert.deepEqual([middle(five).count, middle(five).win], [5, LINE_PAYS.MANTA[3]]);
});

test("the pearl shell is a line symbol: 3 or more in a row from the left reel pay, 2 don't", () => {
  const three = middle(evaluate(grid("QST", "NSA", "QST", "NAT", "QTN")));
  assert.deepEqual([three.symbol, three.count, three.win], ["SHELL", 3, LINE_PAYS.SHELL[1]]);
  assert.equal(middle(evaluate(grid("QST", "NSA", "QAT", "NQT", "QTN"))), undefined, "two shells pay nothing");
  assert.equal(middle(evaluate(grid("QAT", "NSA", "QST", "NST", "QSN"))), undefined, "not from the left reel");
  assert.ok(REEL_STRIPS.every((strip) => strip.includes("SHELL")), "on every reel");
});

test("two orcas or turtles pay, two cards don't, and a gap breaks the line", () => {
  assert.equal(middle(evaluate(grid("QUT", "NUA", "QAT", "NQT", "QTN"))).win, LINE_PAYS.TURTLE[0]);
  assert.equal(middle(evaluate(grid("QAT", "NAT", "QQT", "NQT", "QTN"))), undefined);
  assert.equal(middle(evaluate(grid("QMT", "NAT", "QMT", "NMT", "QMN"))), undefined);
});

test("a spin's win is its lines added up, and never past the cap", () => {
  const draw = seeded(11);
  for (let i = 0; i < 20_000; i++) {
    const round = play(draw);
    const [spun] = round.spins;
    assert.equal(round.spins.length, 1);
    assert.equal(spun.win, spun.lines.reduce((sum, line) => sum + line.win, 0));
    assert.ok(round.win <= MAX_WIN * LINES);
  }
});

test("the reels land on their strips, and a record is in times the bet", () => {
  const { grid: landed, stops } = land(seeded(5));
  landed.forEach((column, reel) => column.forEach((symbol, row) => assert.equal(symbol, REEL_STRIPS[reel][(stops[reel] + row) % REEL_STRIPS[reel].length])));
  const spun = spin(seeded(9));
  const kept = record({ spins: [spun], win: spun.win, capped: false });
  assert.equal(kept.win, spun.win / LINES);
  assert.equal(winCents(5000, LINES * 3), 15000, "3 times a bet of 50");
});

test("fewer lines play only the first ones, and cost that many line bets", () => {
  const draw = seeded(21);
  for (let i = 0; i < 5_000; i++) {
    const { grid: landed } = land(draw);
    const all = evaluate(landed);
    for (const lines of [1, 2, 7, 13, 24]) {
      const few = evaluate(landed, lines);
      assert.deepEqual(few.lines, all.lines.filter((won) => won.line < lines));
      assert.equal(few.win, few.lines.reduce((sum, won) => sum + won.win, 0));
    }
  }
  // Line 1 is the middle row: three orcas there pay on one line.
  const middleOnly = evaluate(grid("QMT", "NMT", "QMA", "NAT", "QTT"), 1);
  assert.deepEqual(middleOnly.lines.map((won) => [won.line, won.count]), [[0, 3]]);
  assert.equal(costCents(5000, 25), 5000);
  assert.equal(costCents(5000, 1), 200, "one line of a 50 bet is its line bet, 2");
  assert.equal(costCents(250000, 13), 130000);
  assert.ok([1, 25].every(isLines) && ![0, 26, 2.5, "5", null].some(isLines));
  assert.throws(() => evaluate(landed(), 0), RangeError);
  assert.throws(() => play(seeded(1), 26), RangeError);
  assert.equal(record(play(seeded(3), 9), 9).lines, 9);
});

test("the cap is MAX_WIN times what the spin cost, whatever the lines", () => {
  const draw = seeded(31);
  for (let i = 0; i < 20_000; i++) {
    const round = play(draw, 3);
    assert.ok(round.win <= MAX_WIN * 3);
  }
});

function landed() {
  return land(seeded(2)).grid;
}

test("the payout rate and the top win the rules state are the game's own, worked out over every stop of the five reels", async () => {
  const { PAYOUT_RATE } = await import("../dist/casino/reef.js");
  const index = Object.fromEntries(SYMBOLS.map((symbol, i) => [symbol, i]));
  const pays = SYMBOLS.map((symbol) => LINE_PAYS[symbol]);
  const windows = REEL_STRIPS.map((strip) => strip.map((_, stop) => [0, 1, 2].map((row) => index[strip[(stop + row) % strip.length]])));
  const lengths = REEL_STRIPS.map((strip) => strip.length);
  const grid = new Array(5);
  let total = 0;
  let combos = 0;
  let top = 0;
  let fiveOrcas = 0;
  for (let a = 0; a < lengths[0]; a++) {
    grid[0] = windows[0][a];
    for (let b = 0; b < lengths[1]; b++) {
      grid[1] = windows[1][b];
      for (let c = 0; c < lengths[2]; c++) {
        grid[2] = windows[2][c];
        for (let d = 0; d < lengths[3]; d++) {
          grid[3] = windows[3][d];
          for (let e = 0; e < lengths[4]; e++) {
            grid[4] = windows[4][e];
            let win = 0;
            for (const shape of LINE_SHAPES) {
              const first = grid[0][shape[0]];
              let count = 1;
              while (count < 5 && grid[count][shape[count]] === first) count++;
              if (count >= 2) win += pays[first][count - 2];
              if (count === 5 && first === 0) fiveOrcas++;
            }
            total += win;
            combos++;
            if (win > top) top = win;
          }
        }
      }
    }
  }
  const rate = (total / combos / LINES) * 100;
  assert.equal(Math.round(rate * 10) / 10, PAYOUT_RATE, `exact payout rate ${rate.toFixed(3)}%`);
  assert.equal(top / LINES, MAX_WIN, "the stated top win is the real one, and it can happen");
  assert.ok(fiveOrcas > 0, "the top line (five orcas) can land");
});
