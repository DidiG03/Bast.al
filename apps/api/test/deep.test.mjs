// Run with `npm test --workspace apps/api` (builds first). Fishin' Bonanza's rules (src/casino/deep.ts): the lines, the
// clams, the anglers' collect, the lamp meter, the treasure, the cap and the payout rate.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Deep = require("../dist/casino/deep.js");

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

/** A grid with no line win. */
function quiet() {
  return [
    ["ANCHOR", "HELM", "COMPASS"],
    ["BOTTLE", "SEAHORSE", "NAUTILUS"],
    ["JELLYFISH", "ANCHOR", "HELM"],
    ["COMPASS", "BOTTLE", "SEAHORSE"],
    ["NAUTILUS", "JELLYFISH", "ANCHOR"],
  ];
}
const noValues = () => Array.from({ length: 5 }, () => [0, 0, 0]);
const U = Deep.UNIT;

test("a quiet grid pays nothing", () => {
  const spun = Deep.evaluate(quiet(), noValues(), false);
  assert.equal(spun.lines.length, 0);
  assert.equal(spun.win, 0);
});

test("a line pays from the leftmost reel, in line bets", () => {
  const grid = quiet();
  for (let reel = 0; reel < 4; reel++) grid[reel][1] = "JELLYFISH";
  grid[4][1] = "ANCHOR";
  const middle = Deep.evaluate(grid, noValues(), false).lines.find((won) => won.line === 0);
  assert.deepEqual(middle, { line: 0, symbol: "JELLYFISH", count: 4, win: Deep.LINE_PAYS.JELLYFISH[2] * Deep.LINE_BET });
});

test("only the swordfish pays for two", () => {
  const grid = quiet();
  grid[0][1] = "SWORDFISH";
  grid[1][1] = "SWORDFISH";
  assert.deepEqual(Deep.lineWin(grid, 0), { line: 0, symbol: "SWORDFISH", count: 2, win: Deep.LINE_PAYS.SWORDFISH[0] * Deep.LINE_BET });
  grid[0][1] = "JELLYFISH";
  grid[1][1] = "JELLYFISH";
  assert.equal(Deep.lineWin(grid, 0), null);
});

test("glowfish pay on lines like any symbol", () => {
  const grid = quiet();
  for (let reel = 0; reel < 3; reel++) grid[reel][1] = "GLOWFISH";
  assert.deepEqual(Deep.lineWin(grid, 0), { line: 0, symbol: "GLOWFISH", count: 3, win: Deep.LINE_PAYS.GLOWFISH[1] * Deep.LINE_BET });
});

test("the angler is wild for creatures and the ship's things, not for glowfish or clams; anglers alone pay nothing", () => {
  const grid = quiet();
  grid[0][1] = "ANGLER";
  grid[1][1] = "SEAHORSE";
  grid[2][1] = "ANGLER";
  assert.equal(Deep.lineWin(grid, 0).count, 3);
  grid[1][1] = "GLOWFISH";
  grid[2][1] = "GLOWFISH";
  assert.equal(Deep.lineWin(grid, 0), null, "an angler doesn't start a glowfish line");
  grid[0][1] = "GLOWFISH";
  grid[3][1] = "ANGLER";
  assert.equal(Deep.lineWin(grid, 0).count, 3, "an angler doesn't extend a glowfish line");
  for (let reel = 0; reel < 5; reel++) grid[reel][1] = "ANGLER";
  assert.equal(Deep.lineWin(grid, 0), null);
  grid[2][1] = "CLAM";
  assert.equal(Deep.lineWin(grid, 0), null);
});

test("3, 4 and 5 clams in a paid spin give 10, 15 and 20 free spins and pay nothing", () => {
  for (const [count, spins] of [[2, null], [3, 10], [4, 15], [5, 20]]) {
    const grid = quiet();
    for (let reel = 0; reel < count; reel++) grid[reel][reel % 3] = "CLAM";
    const spun = Deep.evaluate(grid, noValues(), false);
    assert.equal(spun.scatter?.spins ?? null, spins);
    assert.equal(spun.win, 0);
  }
});

test("a reel never holds two clams or two anglers", () => {
  const draw = seeded(5);
  for (let i = 0; i < 20000; i++) {
    const { grid } = Deep.land("free", draw);
    for (const reel of grid) {
      assert.ok(reel.filter((cell) => cell === "CLAM").length <= 1);
      assert.ok(reel.filter((cell) => cell === "ANGLER").length <= 1);
    }
  }
});

test("anglers never land in a paid spin; glowfish values are 1, 2, 3 or 5 times the bet", () => {
  const draw = seeded(6);
  const allowed = new Set(Deep.FISH_VALUES.map(([times]) => times * U));
  for (let i = 0; i < 20000; i++) {
    const { grid, values } = Deep.land("base", draw);
    grid.forEach((reel, r) =>
      reel.forEach((cell, row) => {
        assert.notEqual(cell, "ANGLER");
        if (cell === "GLOWFISH") assert.ok(allowed.has(values[r][row]));
        else assert.equal(values[r][row], 0);
      }),
    );
  }
});

test("in free spins the anglers collect every glowfish, each angler once more", () => {
  const grid = quiet();
  const values = noValues();
  grid[1][0] = "GLOWFISH";
  values[1][0] = 2 * U;
  grid[3][2] = "GLOWFISH";
  values[3][2] = 5 * U;
  grid[4][1] = "ANGLER";
  const one = Deep.evaluate(grid, values, true);
  assert.deepEqual(one.collect, { anglers: [Deep.cellOf(4, 1)], fish: [Deep.cellOf(1, 0), Deep.cellOf(3, 2)], total: 7 * U, win: 7 * U });
  grid[2][0] = "ANGLER";
  assert.equal(Deep.evaluate(grid, values, true).collect.win, 14 * U);
  // No collect in a paid spin, nor with no cash on the reels.
  assert.equal(Deep.evaluate(grid, values, false).collect, null);
  assert.equal(Deep.evaluate(grid, noValues(), true).collect, null);
});

test("lit creatures carry their cash value for the anglers; unlit ones don't", () => {
  const grid = quiet();
  grid[2][1] = "ANGLER";
  // quiet() has 2 nautili, 2 seahorses and 2 jellyfish.
  assert.equal(Deep.evaluate(grid, noValues(), true, []).collect, null);
  assert.equal(Deep.evaluate(grid, noValues(), true, ["NAUTILUS"]).collect.total, 2 * Deep.CREATURE_VALUES.NAUTILUS * U);
  assert.equal(
    Deep.evaluate(grid, noValues(), true, Deep.litAt(3)).collect.total,
    2 * (Deep.CREATURE_VALUES.NAUTILUS + Deep.CREATURE_VALUES.SEAHORSE + Deep.CREATURE_VALUES.JELLYFISH) * U,
  );
});

test("the stages light the creatures in order and add 10, 9, 7, 5 and 3 spins", () => {
  assert.deepEqual(Deep.litAt(0), []);
  assert.deepEqual(Deep.litAt(4), ["NAUTILUS", "SEAHORSE", "JELLYFISH", "SWORDFISH"]);
  assert.deepEqual(Deep.litAt(5), Deep.litAt(4));
  assert.deepEqual(Deep.STAGES.map((stage) => stage.spins), [10, 9, 7, 5, 3]);
  assert.equal(Deep.MAX_FREE_SPINS, 54);
});

test("once the last stage is lit, clams land as glowfish", () => {
  const draw = seeded(8);
  let fish = 0;
  for (let i = 0; i < 5000; i++) {
    const { grid, values } = Deep.land("free", draw, true);
    grid.forEach((reel, r) => reel.forEach((cell, row) => {
      assert.notEqual(cell, "CLAM");
      if (cell === "GLOWFISH") {
        fish++;
        assert.ok(values[r][row] > 0);
      }
    }));
  }
  assert.ok(fish > 0);
});

test("free spins follow the meter: clams fill it, each stage adds spins, the fifth opens the treasure", () => {
  let checkedStage = 0;
  let treasures = 0;
  for (let seed = 1; seed < 4000 && (checkedStage < 3 || treasures < 1); seed++) {
    const draw = seeded(seed);
    const round = Deep.play(draw);
    const frees = round.spins.filter((spun) => spun.free);
    if (frees.length === 0) continue;
    let left = round.spins[0].scatter.spins;
    let clams = 0;
    let stage = 0;
    for (const spun of frees) {
      const { meter } = spun;
      // The spin is played at the stage before it: only those creatures count.
      if (spun.collect) {
        const lit = Deep.litAt(stage);
        for (const cell of spun.collect.fish) {
          const sym = spun.grid[Math.floor(cell / 3)][cell % 3];
          assert.ok(sym === "GLOWFISH" || lit.includes(sym), `${sym} collected at stage ${stage}`);
        }
      }
      clams = Math.min(clams + spun.clams.length, 15);
      assert.equal(meter.clams, clams);
      const reached = Math.min(5, Math.floor(clams / Deep.CLAMS_PER_STAGE));
      const added = Deep.STAGES.slice(stage, reached).reduce((sum, s) => sum + s.spins, 0);
      assert.equal(meter.stage, reached);
      assert.equal(meter.added, added);
      if (reached > stage) checkedStage++;
      assert.equal(meter.jackpot !== null, stage < 5 && reached === 5);
      if (meter.jackpot) {
        treasures++;
        assert.ok(Deep.JACKPOTS.some((j) => j.name === meter.jackpot.name && j.times * U === meter.jackpot.win));
        assert.equal(spun.win, Deep.evaluate(spun.grid, spun.values, true, Deep.litAt(stage)).win + meter.jackpot.win);
      }
      stage = reached;
      left = left - 1 + added;
      assert.equal(meter.left, left);
    }
    if (!round.capped) assert.equal(left, 0);
  }
  assert.ok(checkedStage >= 3, "some rounds lit stages");
  assert.ok(treasures >= 1, "some round opened the treasure");
});

test("a round never pays more than the cap", () => {
  const draw = seeded(11);
  for (let i = 0; i < 20000; i++) assert.ok(Deep.play(draw).win <= Deep.MAX_WIN * U);
});

test("the record shows amounts in times the bet", () => {
  const draw = seeded(3);
  let round;
  do round = Deep.play(draw);
  while (!round.spins[0].scatter);
  const shown = Deep.record(round);
  assert.equal(shown.win, round.win / U);
  assert.equal(shown.freeSpins, round.spins.length - 1);
  assert.equal(shown.spins[1].meter.left, round.spins[1].meter.left);
  assert.equal(shown.spins[0].win, round.spins[0].win / U);
});

test("the payout rate is near the stated one", () => {
  const draw = seeded(2024);
  const rounds = 600000;
  let paid = 0;
  for (let i = 0; i < rounds; i++) paid += Deep.play(draw).win;
  const rate = (paid / (rounds * U)) * 100;
  // A wide band: the long runs in scripts/deep-rtp.mjs pin it down.
  assert.ok(Math.abs(rate - Deep.PAYOUT_RATE) < 6, `measured ${rate.toFixed(2)}%`);
});
