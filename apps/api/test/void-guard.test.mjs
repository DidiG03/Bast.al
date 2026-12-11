// Void-vs-paid guard. Bet vorho9fb was paid as a win on a pick the late check had voided (placed after a goal).
// Whatever route settlement takes, the last step before money moves (SettlementService.move) now refuses to pay a
// bet voided by hand or by the late check, or a single on a void, withdrawn or cancelled pick. These tests drive
// move() itself against an in-memory stand-in for the database, so they need no Postgres.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
require("reflect-metadata");
const { Prisma } = require("@prisma/client");
const { payBlockedReason } = require("../dist/bets/grading.js");
const { SettlementService } = require("../dist/bets/settlement.service.js");

const D = (value) => new Prisma.Decimal(value);
const LATE = "placed after a goal that hadn't shown yet";

test("payBlockedReason: a voided bet, or a single on a void pick, is never a winner", () => {
  const won = { withdrawn: false, result: "WON", eventStatus: "COMPLETED" };
  assert.equal(payBlockedReason({ kind: "single", voidReason: null }, [won]), null, "an ordinary winner is paid");
  assert.match(payBlockedReason({ kind: "single", voidReason: LATE }, [won]), /voided/, "a post-goal void stays void");
  assert.match(payBlockedReason({ kind: "single", voidReason: null }, [{ ...won, result: "VOID" }]), /pick was voided/);
  assert.match(payBlockedReason({ kind: "single", voidReason: null }, [{ ...won, withdrawn: true }]), /withdrawn/);
  assert.match(payBlockedReason({ kind: "single", voidReason: null }, [{ ...won, eventStatus: "CANCELLED" }]), /cancelled/);
  assert.match(payBlockedReason({ kind: "single", voidReason: null }, [{ ...won, result: null }]), /hasn't won/);

  // An accumulator may win with a void leg (it counts at 1.00)...
  const leg = (selection, result, voidReason = null) => ({ ...selection, leg: { result, voidReason } });
  assert.equal(payBlockedReason({ kind: "multi", voidReason: null }, [leg(won, "WON"), leg({ ...won, result: "VOID" }, "VOID")]), null);
  assert.equal(payBlockedReason({ kind: "multi", voidReason: null }, [leg(won, "WON"), leg(won, "VOID", LATE)]), null, "a late-voided leg counted as void");
  // ...but never with a void pick graded as a winner, or a voided leg counted as anything but void.
  assert.match(payBlockedReason({ kind: "multi", voidReason: null }, [leg(won, "WON"), leg({ ...won, eventStatus: "CANCELLED" }, "WON")]), /void pick/);
  assert.match(payBlockedReason({ kind: "multi", voidReason: null }, [leg(won, "WON"), leg(won, "WON", LATE)]), /voided leg/);
  assert.match(payBlockedReason({ kind: "multi", voidReason: "Voided by Super Admin" }, [leg(won, "WON")]), /voided/);
});

/** Just enough of Prisma for move(): one bet, its pick(s), the Player's balance, and what got written. */
function fakeDb({ bet, selection, legs = [] }) {
  const state = { bet: { ...bet }, balance: D(0), ledger: [], audits: [] };
  const tx = {
    bet: {
      updateMany: async ({ where, data }) => {
        const b = state.bet;
        const same = b.id === where.id && b.status === where.status && b.payout.equals(where.payout) && (where.voidReason === undefined || b.voidReason === where.voidReason);
        if (!same) return { count: 0 };
        Object.assign(b, data);
        return { count: 1 };
      },
      update: async () => state.bet,
    },
    user: { update: async ({ data }) => (state.balance = state.balance.add(data.balance.increment)) },
    balanceTransaction: { create: async ({ data }) => state.ledger.push(data) },
    settlementEntry: { count: async () => 1, create: async () => undefined, createMany: async () => undefined },
  };
  const prisma = {
    ...tx,
    bet: {
      ...tx.bet,
      findUnique: async () => ({
        voidReason: state.bet.voidReason,
        selection: legs.length ? null : selection,
        legs: legs.map((l) => ({ result: l.result, voidReason: l.voidReason ?? null, selection: l.selection })),
      }),
    },
    $transaction: async (fn) => fn(tx),
  };
  const audit = { log: async (entry) => state.audits.push(entry) };
  return { state, prisma, audit };
}

const baseBet = {
  id: "vorho9fb",
  playerId: "p1",
  stake: D(10),
  payout: D(0),
  status: "OPEN",
  description: "Home",
  settledAt: null,
  ownerId: "o1",
  managerId: "m1",
  ownerRate: 0,
  managerRate: 0,
  voidReason: null,
};
const pick = (overrides = {}) => ({ withdrawn: false, result: "WON", market: { event: { status: "COMPLETED" } }, ...overrides });

function service(db) {
  const s = new SettlementService(db.prisma, {}, {}, {}, db.audit);
  // Quiet: a refused payout logs an error on purpose.
  s["logger"] = { error: () => undefined, warn: () => undefined, log: () => undefined, debug: () => undefined };
  return s;
}

test("bet vorho9fb: a post-goal void is never settled as won or paid", async () => {
  const db = fakeDb({ bet: { ...baseBet, status: "VOID", payout: D(10), voidReason: LATE }, selection: pick() });
  const settlement = service(db);
  assert.equal(await settlement["move"](db.state.bet, "WON", D(80), null), null, "the win is refused");
  assert.equal(db.state.bet.status, "VOID");
  assert.ok(db.state.bet.payout.equals(D(10)), "only the refunded stake");
  assert.equal(db.state.ledger.length, 0, "no money moved");
  assert.equal(db.state.audits[0]?.action, "bet.pay_refused");
  // Nor can the automatic sweep put it back to open (only Super Admin's own re-check, with an actor, can).
  assert.equal(await settlement["move"](db.state.bet, "OPEN", D(0), null, null, true), null);
  assert.equal(db.state.bet.status, "VOID");
});

test("a single on a cancelled, withdrawn or voided pick is refunded, never paid", async () => {
  for (const selection of [pick({ market: { event: { status: "CANCELLED" } } }), pick({ withdrawn: true }), pick({ result: "VOID" })]) {
    const db = fakeDb({ bet: baseBet, selection });
    const change = await service(db)["move"](db.state.bet, "WON", D(80), null);
    assert.equal(db.state.bet.status, "VOID", "voided instead");
    assert.ok(db.state.bet.payout.equals(D(10)), "the stake back, not the winnings");
    assert.ok(change && change.delta.equals(D(10)));
    assert.equal(db.state.ledger.length, 1);
  }
});

test("a void landing between reading a bet and paying it wins: the payout doesn't go through", async () => {
  const db = fakeDb({ bet: baseBet, selection: pick() });
  const stale = { ...db.state.bet };
  db.state.bet.voidReason = "Voided by Super Admin";
  db.state.bet.status = "OPEN";
  assert.equal(await service(db)["move"](stale, "WON", D(80), null), null);
  assert.equal(db.state.ledger.length, 0);
});

test("an ordinary winner is still paid, and an accumulator with a void leg still wins", async () => {
  const single = fakeDb({ bet: baseBet, selection: pick() });
  await service(single)["move"](single.state.bet, "WON", D(80), null);
  assert.equal(single.state.bet.status, "WON");
  assert.ok(single.state.balance.equals(D(80)));

  const acca = fakeDb({ bet: baseBet, legs: [{ result: "WON", selection: pick() }, { result: "VOID", voidReason: LATE, selection: pick() }] });
  await service(acca)["move"](acca.state.bet, "WON", D(20), null);
  assert.equal(acca.state.bet.status, "WON");

  const bad = fakeDb({ bet: baseBet, legs: [{ result: "WON", selection: pick() }, { result: "WON", selection: pick({ market: { event: { status: "CANCELLED" } } }) }] });
  assert.equal(await service(bad)["move"](bad.state.bet, "WON", D(40), null), null, "an accumulator paying on a cancelled leg waits for Super Admin");
  assert.equal(bad.state.bet.status, "OPEN");
});
