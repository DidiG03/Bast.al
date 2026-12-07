// Run with `npm test --workspace apps/api` (builds first). Crystal Quarry's rules (src/casino/quarry.ts): the ways,
// the rockfalls and their multipliers, the wilds, the geodes, the tremor, the cap and the payout rate.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Quarry = require("../dist/casino/quarry.js");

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

/**
 * Reels with no win and no geodes: reels 1 and 2 have only CART and HELMET, reel 3 neither, so nothing reaches
 * 3 adjacent reels. `heights` sets each reel's height.
 */
function quiet(heights = [3, 3, 3, 3, 3, 3]) {
  const fills = [
    ["CART", "HELMET"],
    ["CART", "HELMET"],
    ["RUBY", "SAPPHIRE"],
    ["EMERALD", "AMETHYST"],
    ["TOPAZ", "PICK"],
    ["LANTERN", "RUBY"],
  ];
  return heights.map((height, reel) => Array.from({ length: height }, (_, row) => fills[reel][row % 2]));
}

test("the ways are the reels' heights multiplied together, up to 117,649", () => {
  assert.equal(Quarry.MAX_WAYS, 117649);
  assert.equal(Quarry.waysOf(quiet([2, 3, 4, 5, 6, 7])), 2 * 3 * 4 * 5 * 6 * 7);
  assert.deepEqual(Quarry.winsOn(quiet()), []);
  assert.equal(Quarry.triggerOn(quiet()), null);
  // Every reel lands 2 to 7 high, and every height comes up.
  const draw = seeded(5);
  const seen = new Set();
  for (let i = 0; i < 2000; i++) {
    for (const height of Quarry.heightsOf(draw)) {
      assert.ok(height >= Quarry.MIN_ROWS && height <= Quarry.MAX_ROWS);
      seen.add(height);
    }
  }
  assert.equal(seen.size, 6);
});

test("a symbol pays on 3 or more adjacent reels from the leftmost, once for every way", () => {
  // Rubies: 2 on reel 1, 1 on reel 2, 3 on reel 3, none on reel 4: 3 reels, 2 × 1 × 3 = 6 ways.
  const board = quiet([3, 3, 3, 3, 3, 3]);
  board[0][0] = "RUBY";
  board[0][2] = "RUBY";
  board[1][1] = "RUBY";
  board[2] = ["RUBY", "RUBY", "RUBY"];
  const wins = Quarry.winsOn(board);
  assert.equal(wins.length, 1);
  assert.equal(wins[0].symbol, "RUBY");
  assert.equal(wins[0].reels, 3);
  assert.equal(wins[0].ways, 6);
  assert.equal(wins[0].pay, Quarry.PAYS.RUBY[0] * 6);
  assert.deepEqual(wins[0].cells.sort((a, b) => a - b), [Quarry.cellOf(0, 0), Quarry.cellOf(0, 2), Quarry.cellOf(1, 1), Quarry.cellOf(2, 0), Quarry.cellOf(2, 1), Quarry.cellOf(2, 2)]);
  // Not starting on the leftmost reel: no win.
  const later = quiet();
  later[1][0] = "TOPAZ";
  later[2][0] = "TOPAZ";
  later[3][0] = "TOPAZ";
  assert.deepEqual(Quarry.winsOn(later), []);
  // Every symbol pays more the more reels, the gems more than the tools, and the ruby most.
  for (const symbol of Quarry.PAYING) {
    const pays = Quarry.PAYS[symbol];
    assert.ok(pays.every((pay, i) => i === 0 || pay > pays[i - 1]), symbol);
    assert.equal(Quarry.payFor(symbol, 2), 0);
    assert.equal(Quarry.payFor(symbol, 6), pays[3]);
  }
  for (const gem of Quarry.HIGH) for (const tool of Quarry.LOW) assert.ok(Quarry.PAYS[gem][3] > Quarry.PAYS[tool][3], `${gem} over ${tool}`);
});

test("a wild stands in on its reel for every symbol, and counts in the ways", () => {
  const board = quiet();
  // Sapphire on reels 1 and 3, a wild on reel 2 (and a sapphire there too): 1 × 2 × 1 = 2 ways.
  board[0][0] = "SAPPHIRE";
  board[1] = ["WILD", "SAPPHIRE", "CART"];
  board[2] = ["SAPPHIRE", "RUBY", "RUBY"];
  const sapphire = Quarry.winsOn(board).find((win) => win.symbol === "SAPPHIRE");
  assert.equal(sapphire.ways, 2);
  assert.equal(sapphire.reels, 3);
  // The wild makes CART and HELMET wins too, if they reach a third reel: here they don't.
  assert.equal(Quarry.winsOn(board).length, 1);
});

test("winning stones shatter, the rest fall, wilds stay, and every reel keeps its height", () => {
  const board = quiet([4, 4, 4, 4, 4, 4]);
  board[0] = ["CART", "RUBY", "HELMET", "CART"];
  board[1] = ["RUBY", "WILD", "HELMET", "CART"];
  board[2] = ["SAPPHIRE", "RUBY", "SAPPHIRE", "RUBY"];
  const wins = Quarry.winsOn(board).filter((win) => win.symbol === "RUBY");
  assert.equal(wins.length, 1);
  const next = Quarry.rockfall(board, wins, "base", seeded(9));
  assert.deepEqual(next.map((reel) => reel.length), [4, 4, 4, 4, 4, 4]);
  // Reel 1: the ruby (row 1) shatters; CART falls onto HELMET, so the bottom three are CART, HELMET, CART.
  assert.deepEqual(next[0].slice(1), ["CART", "HELMET", "CART"]);
  // Reel 2: the ruby shatters, the wild stays (and falls into the gap above HELMET).
  assert.deepEqual(next[1].slice(1), ["WILD", "HELMET", "CART"]);
  // Reel 3: both rubies shatter, the sapphires fall to the bottom.
  assert.deepEqual(next[2].slice(2), ["SAPPHIRE", "SAPPHIRE"]);
  // Reels beyond the win aren't touched.
  assert.deepEqual(next.slice(3), board.slice(3));
});

test("at most one wild on reels 1–3, one on reels 4–6, and one geode a reel, however the stones land", () => {
  const draw = seeded(21);
  for (let i = 0; i < 3000; i++) {
    const free = i % 2 === 1;
    const spin = Quarry.spinOnce(free, draw);
    for (const step of spin.steps) {
      for (const group of Quarry.WILD_GROUPS) {
        const wilds = group.reduce((sum, reel) => sum + step.board[reel].filter((cell) => cell === "WILD").length, 0);
        assert.ok(wilds <= 1, `two wilds on reels ${group.map((r) => r + 1).join(", ")}`);
      }
      for (const reel of step.board) assert.ok(reel.filter((cell) => cell === "GEODE").length <= 1, "two geodes on a reel");
      assert.deepEqual(step.board.map((reel) => reel.length), spin.heights);
    }
  }
});

test("the multiplier climbs with each rockfall: 1, 2, 3, 5 (3, 6, 9, 15 in free spins)", () => {
  const draw = seeded(4);
  let checkedLong = false;
  for (let i = 0; i < 20000 && !checkedLong; i++) {
    const free = i % 2 === 1;
    const spin = Quarry.spinOnce(free, draw);
    const ladder = free ? Quarry.FREE_MULTIPLIERS : Quarry.BASE_MULTIPLIERS;
    spin.steps.forEach((step, k) => {
      assert.equal(step.multiplier, ladder[Math.min(k, 3)]);
      assert.equal(step.win, step.wins.reduce((sum, win) => sum + win.pay, 0) * step.multiplier);
    });
    assert.equal(spin.win, spin.steps.reduce((sum, step) => sum + step.win, 0));
    assert.equal(spin.steps[spin.steps.length - 1].wins.length, 0);
    if (spin.steps.length >= 6) checkedLong = true;
  }
  assert.ok(checkedLong, "no spin with 5 rockfalls in 20,000");
});

test("geodes on 3 adjacent reels give 9 free spins, 3 more a reel, and a wild stands in for one", () => {
  const board = quiet();
  board[0][1] = "GEODE";
  board[1][0] = "GEODE";
  board[2][2] = "GEODE";
  assert.equal(Quarry.triggerOn(board).spins, 9);
  board[3][0] = "GEODE";
  assert.equal(Quarry.triggerOn(board).spins, 12);
  board[4][1] = "GEODE";
  board[5][2] = "GEODE";
  assert.equal(Quarry.triggerOn(board).spins, 18);
  // 2 geodes and a wild.
  const two = quiet();
  two[0][0] = "GEODE";
  two[1][0] = "WILD";
  two[2][0] = "GEODE";
  const trigger = Quarry.triggerOn(two);
  assert.equal(trigger.spins, 9);
  assert.equal(trigger.cells.length, 3);
  // A gap on reel 2: nothing.
  const gap = quiet();
  gap[0][0] = "GEODE";
  gap[2][0] = "GEODE";
  gap[3][0] = "GEODE";
  assert.equal(Quarry.triggerOn(gap), null);
  // A spin that lands them: spinOnce from a set board.
  const spin = Quarry.spinOnce(false, seeded(1), board);
  assert.equal(spin.freeSpinsWon, 18);
});

test("a tremor turns every low stone into a gem before anything pays", () => {
  const board = quiet([5, 5, 5, 5, 5, 5]);
  board[0][0] = "WILD";
  board[1][1] = "GEODE";
  const shaken = Quarry.shake(board, seeded(2));
  shaken.forEach((reel, r) =>
    reel.forEach((cell, row) => {
      if (Quarry.LOW.includes(board[r][row])) assert.ok(Quarry.HIGH.includes(cell), `${board[r][row]} became ${cell}`);
      else assert.equal(cell, board[r][row]);
    }),
  );
  // Paid spins only, about 1 in TREMOR[1], and steps[0] is the shaken board.
  const draw = seeded(8);
  let tremors = 0;
  const spins = 30000;
  for (let i = 0; i < spins; i++) {
    const spin = Quarry.spinOnce(false, draw);
    if (spin.tremor) {
      tremors++;
      assert.ok(spin.steps[0].board.every((reel) => reel.every((cell) => !Quarry.LOW.includes(cell))));
      assert.deepEqual(spin.tremor.map((reel) => reel.length), spin.heights);
    }
  }
  const expected = (spins * Quarry.TREMOR[0]) / Quarry.TREMOR[1];
  assert.ok(Math.abs(tremors - expected) < expected * 0.25, `${tremors} tremors, about ${expected} expected`);
  for (let i = 0; i < 3000; i++) assert.equal(Quarry.spinOnce(true, draw).tremor, undefined);
});

test("a round plays every free spin it gives, never pays over the cap, and records in times the bet", () => {
  const draw = seeded(12);
  let withFree = 0;
  for (let i = 0; i < 20000; i++) {
    const round = Quarry.play(draw);
    assert.equal(round.spins[0].free, false);
    assert.ok(round.win <= Quarry.MAX_WIN * Quarry.UNIT);
    const free = round.spins.slice(1);
    assert.ok(free.every((spin) => spin.free));
    if (free.length > 0) {
      withFree++;
      // As many free spins as were won (unless capped), never more than MAX_FREE_SPINS.
      const won = round.spins.reduce((sum, spin) => sum + spin.freeSpinsWon, 0);
      assert.ok(free.length <= Math.min(won, Quarry.MAX_FREE_SPINS));
      if (!round.capped) assert.equal(free.length, Math.min(won, Quarry.MAX_FREE_SPINS));
    } else assert.equal(round.spins[0].freeSpinsWon, 0);
    if (!round.capped) assert.equal(round.win, round.spins.reduce((sum, spin) => sum + spin.win, 0));
    const record = Quarry.record(round);
    assert.equal(record.win, round.win / Quarry.UNIT);
    assert.equal(record.freeSpins, free.length);
  }
  assert.ok(withFree > 40, `free spins in only ${withFree} of 20,000 rounds`);
  assert.equal(Quarry.winCents(10000, 1500), 15000);
  assert.equal(Quarry.winCents(5000, 1), 5);
});

test("the payout rate is about what the rules say", () => {
  const draw = seeded(77);
  const rounds = 400000;
  let paid = 0;
  let squares = 0;
  for (let i = 0; i < rounds; i++) {
    const x = Quarry.play(draw).win / Quarry.UNIT;
    paid += x;
    squares += x * x;
  }
  const mean = paid / rounds;
  const se = Math.sqrt((squares / rounds - mean * mean) / rounds);
  assert.ok(Math.abs(mean - Quarry.PAYOUT_RATE / 100) < 4 * se + 0.005, `measured ${(mean * 100).toFixed(2)}% ± ${(se * 100).toFixed(2)}%`);
});
