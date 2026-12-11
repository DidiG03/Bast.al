// Run with `npm test --workspace apps/api` (builds first). Jungle Vault's rules (src/casino/vault.ts): what starts each
// bonus game, the respins, mysteries, pots, lines and multipliers, the GRAND and the cap, the sticky symbols between
// spins, and the payout rate.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Vault = require("../dist/casino/vault.js");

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
/** A draw that always says 0: the first entry of every table, and "nothing lands" never comes up first, so it is used with care. */
const zero = () => 0;
/** A draw that always says the highest value: nothing lands in a respin, and the last entry of every table. */
const top = (below) => below - 1;
const board = (cells) => {
  const out = Vault.emptyBoard();
  for (const [index, cell] of Object.entries(cells)) out[Number(index)] = cell;
  return out;
};

test("the rules' constants", () => {
  assert.equal(Vault.CELLS, 15);
  assert.equal(Vault.LINE_SHAPES.length, 10);
  assert.deepEqual([...Vault.LEVELS], [1, 2, 5, 10]);
  assert.deepEqual(Vault.JACKPOTS, { MINI: 10, MINOR: 20, MAJOR: 50 });
  assert.deepEqual([...Vault.LINE_PAYS], [2, 5, 10, 20]);
  assert.equal(Vault.GRAND, 750);
  for (const shape of Vault.LINE_SHAPES) assert.ok(shape.length === 5 && shape.every((row) => row >= 0 && row <= 2));
});

test("five bonus symbols don't start a bonus game; six do", () => {
  // Nothing lands on the free cells (top draw), so only the sticky ones count.
  const five = board(Object.fromEntries([0, 1, 2, 3, 4].map((i) => [i, { sym: "FIRE", value: 5, left: null }])));
  const round = Vault.play(1, five, top);
  assert.equal(round.coin, null);
  assert.equal(round.cat, null);
  assert.equal(round.win, 0);
  // The fire coins stay for the next spin.
  assert.equal(round.sticky.filter(Boolean).length, 5);

  const six = board(Object.fromEntries([0, 1, 2, 3, 4, 5].map((i) => [i, { sym: "FIRE", value: 5, left: null }])));
  const started = Vault.play(1, six, top);
  assert.ok(started.coin);
  // Three respins with nothing landing, then it pays the six fire coins; they go with the bonus game.
  assert.equal(started.coin.respins.length, 3);
  assert.deepEqual(started.coin.respins.map((r) => r.left), [2, 1, 0]);
  assert.equal(started.coin.win, 30);
  assert.equal(started.win, 30);
  assert.ok(started.sticky.every((cell) => cell === null));
});

test("a new symbol sets the respins back to 3", () => {
  let calls = 0;
  // The first empty cell of the first respin gets a coin (roll 0, then value index 0); everything else is nothing.
  const draw = (below) => {
    calls++;
    if (calls === 1) return 0;
    if (calls === 2) return 0;
    return below - 1;
  };
  const start = board(Object.fromEntries([0, 1, 2, 3, 4, 5].map((i) => [i, { sym: "COIN", value: 2 }])));
  const bonus = Vault.coinVault(start, draw);
  assert.deepEqual(bonus.respins.map((r) => r.left), [3, 2, 1, 0]);
  assert.deepEqual(bonus.respins[0].landed, [{ cell: 6, at: { sym: "COIN", value: 1 } }]);
  assert.equal(bonus.win, 6 * 2 + 1);
});

test("a pot collects every coin and fire coin and multiplies them; jackpots pay their prize", () => {
  const start = board({
    0: { sym: "COIN", value: 5 },
    1: { sym: "COIN", value: 4 },
    2: { sym: "FIRE", value: 10, left: null },
    3: { sym: "COIN", value: 3 },
    4: { sym: "COIN", value: 2 },
    5: { sym: "POT" },
    6: { sym: "MINOR" },
  });
  // Nothing lands, and the pot's multiplier is the last of its table: 10.
  const bonus = Vault.coinVault(start, top);
  assert.deepEqual(bonus.collected, [{ cell: 5, sum: 24, mult: 10, value: 240 }]);
  assert.deepEqual(bonus.jackpots, [{ cell: 6, jackpot: "MINOR", win: 20 }]);
  assert.equal(bonus.win, 24 + 240 + 20);
});

test("mysteries open one by one; a mystery is never a fire coin, a jackpot mystery always a jackpot", () => {
  const start = board({ 0: { sym: "MYSTERY" }, 1: { sym: "JP_MYSTERY" }, 2: { sym: "COIN", value: 1 }, 3: { sym: "COIN", value: 1 }, 4: { sym: "COIN", value: 1 }, 5: { sym: "COIN", value: 1 } });
  const bonus = Vault.coinVault(start, top);
  assert.deepEqual(
    bonus.opened.map((o) => [o.cell, o.from, o.to.sym]),
    [
      [0, "MYSTERY", "MAJOR"],
      [1, "JP_MYSTERY", "MAJOR"],
    ],
  );
  assert.equal(bonus.win, 4 + 50 + 50);
  const draw = seeded(3);
  for (let i = 0; i < 2000; i++) {
    const b = Vault.coinVault(start, draw);
    for (const o of b.opened) {
      assert.notEqual(o.to.sym, "FIRE");
      if (o.from === "JP_MYSTERY") assert.ok(["MINI", "MINOR", "MAJOR"].includes(o.to.sym));
    }
  }
});

test("Prowl pays its lines from the leftmost column, times the multiplier panthers on them", () => {
  // The middle row, columns 1-3: panther, multiplier panther, panther; plus three panthers off the lines' starts.
  const end = board({ 1: { sym: "CAT" }, 4: { sym: "CAT_MULT", mult: 3 }, 7: { sym: "CAT" } });
  assert.deepEqual(Vault.lineWin(end, 0), { line: 0, count: 3, mult: 3, win: 15 });
  // The top row starts on an empty cell: nothing.
  assert.equal(Vault.lineWin(end, 1), null);
  // Line 6 (1,2,2,2,1) has a panther then an empty cell: one in a row pays nothing.
  assert.equal(Vault.lineWin(end, 5), null);
});

test("panther mysteries open, panther jackpots pay as well as counting on lines", () => {
  const start = board({
    0: { sym: "CAT_JP" },
    3: { sym: "CAT" },
    6: { sym: "CAT" },
    9: { sym: "CAT_MULT" },
    12: { sym: "CAT" },
    14: { sym: "CAT_MYSTERY" },
  });
  const bonus = Vault.prowl(start, top);
  assert.deepEqual(
    bonus.opened.map((o) => [o.cell, o.to.sym]),
    [
      [0, "CAT_MAJOR"],
      [14, "CAT_MAJOR"],
    ],
  );
  assert.deepEqual(bonus.mults, [{ cell: 9, mult: 5 }]);
  // The top row: all five columns are panthers of some kind (0, 3, 6, 9, 12), the multiplier panther among them.
  assert.deepEqual(bonus.lines.find((l) => l.line === 1), { line: 1, count: 5, mult: 5, win: 100 });
  assert.equal(bonus.jackpots.length, 2);
  assert.equal(bonus.win, bonus.lines.reduce((s, l) => s + l.win, 0) + 100);
});

test("all 15 cells full pays the GRAND in place of everything else", () => {
  const full = board(Object.fromEntries(Array.from({ length: 14 }, (_, i) => [i, { sym: "COIN", value: 5 }])));
  // The last cell gets a coin on the first respin.
  let calls = 0;
  const draw = (below) => (++calls <= 2 ? 0 : below - 1);
  const bonus = Vault.coinVault(full, draw);
  assert.equal(bonus.grand, true);
  assert.equal(bonus.win, 750);
  assert.equal(bonus.respins.length, 1);
  const cats = board(Object.fromEntries(Array.from({ length: 15 }, (_, i) => [i, { sym: "CAT" }])));
  const prowled = Vault.prowl(cats, top);
  assert.equal(prowled.grand, true);
  assert.equal(prowled.respins.length, 0);
  assert.equal(prowled.win, 750);
});

test("a spin never pays more than 750 times the bet", () => {
  const sticky = board({
    ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((i) => [i, { sym: "FIRE", value: 10, left: null }])),
    ...Object.fromEntries([7, 8, 9, 10, 11, 12, 13, 14].map((i) => [i, { sym: "CAT_MULT", left: null }])),
  });
  const round = Vault.play(1, sticky, top);
  assert.ok(round.coin && round.cat);
  assert.equal(round.win, Math.min(750, round.total));
  for (const r of [round]) assert.ok(r.win <= 750);
});

test("timed sticky panthers count down and go; infinite ones stay until a Prowl ends", () => {
  const sticky = board({ 0: { sym: "CAT_MULT", left: 2 }, 1: { sym: "CAT_JP", left: null }, 2: { sym: "CAT_JP", left: 1 } });
  const first = Vault.play(1, sticky, top);
  assert.deepEqual(first.expired, [2]);
  assert.deepEqual(first.held[0], { sym: "CAT_MULT", left: 1 });
  assert.deepEqual(first.sticky[1], { sym: "CAT_JP", left: null });
  const second = Vault.play(1, first.sticky, top);
  assert.deepEqual(second.expired, [0]);
  assert.deepEqual(second.sticky.filter(Boolean), [{ sym: "CAT_JP", left: null }]);
});

test("stored sticky symbols are read back strictly", () => {
  const carry = Vault.readCarry({ carry: { "1000:1": board({ 0: { sym: "FIRE", value: 7, left: null }, 1: { sym: "CAT_MULT", left: 4 }, 2: { sym: "COIN", value: 3 } }), bad: [], "1000:2": "x" } });
  assert.deepEqual(Object.keys(carry), ["1000:1"]);
  assert.deepEqual(carry["1000:1"].slice(0, 3), [{ sym: "FIRE", value: 7, left: null }, { sym: "CAT_MULT", left: 4 }, null]);
  assert.deepEqual(Vault.readCarry({ carry: { "1000:1": board({ 0: { sym: "FIRE", value: 99, left: null } }) } }), {});
  assert.deepEqual(Vault.readCarry(null), {});
  // A sticky panther with ∞ is kept; one counting from more than 9 is not.
  const kept = Vault.readCarry({ carry: { "1000:1": board({ 0: { sym: "CAT_JP", left: null }, 1: { sym: "CAT_MULT", left: 12 } }) } });
  assert.deepEqual(kept["1000:1"].slice(0, 2), [{ sym: "CAT_JP", left: null }, null]);
});

test("record keeps every other bet and level's sticky symbols", () => {
  const other = board({ 3: { sym: "FIRE", value: 5, left: null } });
  const round = Vault.play(1, Vault.emptyBoard(), seeded(1));
  const stored = Vault.record(round, { "2500:5": other }, "1000:1");
  assert.deepEqual(stored.carry["2500:5"], other);
});

test("in the base game, fire coins and sticky panthers only land sticky; jackpots never land", () => {
  const draw = seeded(5);
  let sticky = Vault.emptyBoard();
  let timed = 0;
  let infinite = 0;
  for (let i = 0; i < 20000; i++) {
    const round = Vault.play(10, sticky, draw);
    round.landed.forEach((cell, index) => {
      if (!cell || round.held[index]) return;
      assert.ok(!["MINI", "MINOR", "MAJOR", "CAT_MINI", "CAT_MINOR", "CAT_MAJOR"].includes(cell.sym));
      if (cell.sym === "FIRE") assert.equal(cell.left, null);
      if (cell.sym === "CAT_JP" || cell.sym === "CAT_MULT") {
        assert.ok(cell.left === null || (cell.left >= 5 && cell.left <= 9));
        if (cell.left === null) infinite++;
        else timed++;
      }
      if (cell.sym === "COIN" || cell.sym === "CAT") assert.equal(cell.left, undefined);
    });
    sticky = round.sticky;
  }
  // Both kinds land: about 1 in 5 with ∞.
  const share = infinite / (timed + infinite);
  assert.ok(share > 0.15 && share < 0.25, `${(share * 100).toFixed(1)}% with ∞`);
});

test("the payout rate is about what the rules say, at every chance level and volatility", () => {
  for (const volatility of Vault.VOLATILITIES) for (const level of Vault.LEVELS) {
    const draw = seeded(100 + level + volatility.length);
    const spins = 600_000;
    let sticky = Vault.emptyBoard();
    let paid = 0;
    for (let i = 0; i < spins; i++) {
      const round = Vault.play(level, sticky, draw, volatility);
      sticky = round.sticky;
      paid += round.win / level;
    }
    const rate = (paid / spins) * 100;
    assert.ok(Math.abs(rate - Vault.PAYOUT_RATE) < 6, `${volatility} x${level}: ${rate.toFixed(2)}%`);
  }
});

test("each volatility keeps its own sticky symbols", () => {
  assert.equal(Vault.stickyKey(1000, 2), "1000:2");
  assert.equal(Vault.stickyKey(1000, 2, "high"), "1000:2:high");
  const board = Vault.emptyBoard();
  board[3] = { sym: "CAT_MULT", left: 4 };
  const carry = Vault.readCarry({ carry: { "1000:2": board, "1000:2:low": board, "1000:2:bogus": board } });
  assert.deepEqual(Object.keys(carry).sort(), ["1000:2", "1000:2:low"]);
});
