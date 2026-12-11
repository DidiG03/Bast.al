// Run with `npm test --workspace apps/api` (builds first). How goals reach us sooner and are timed fairly:
// background requests never starve the live ones (odds/minute-guard.ts), goal delays measured on slow
// reading don't count (OddsSyncService lagCounts), and which time the feed's match clock goes with
// (odds/live-polling.ts clockPairing).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { isLiveRequest, withMinuteGuard, BULK_MINUTE_RESERVE } = require("../dist/odds/minute-guard.js");
const { lagCounts } = require("../dist/odds/odds-sync.service.js");
const { PollingStats, clockPairing } = require("../dist/odds/live-polling.js");

test("live prices, the live scores list and live fixtures by id are live requests; date and league syncs are background", () => {
  assert.equal(isLiveRequest("/odds/live", {}), true);
  assert.equal(isLiveRequest("/odds/live", { fixture: 1 }), true);
  assert.equal(isLiveRequest("/fixtures", { live: "all" }), true);
  assert.equal(isLiveRequest("/fixtures", { ids: "1-2" }), true);
  assert.equal(isLiveRequest("/fixtures", { date: "2026-12-11", timezone: "UTC" }), false);
  assert.equal(isLiveRequest("/odds", { date: "2026-12-11", page: 2 }), false);
});

test("background requests wait while the minute is nearly used up; live ones never wait", async () => {
  const minute = { left: 100, limit: 450 };
  const sent = [];
  const sleeps = [];
  const fetchJson = async (path) => {
    sent.push(path);
    return { response: [] };
  };
  const guarded = withMinuteGuard(fetchJson, { left: () => minute.left, limit: () => minute.limit, spend: () => (minute.left -= 1) }, async (ms) => {
    sleeps.push(ms);
    // Live reads go on meanwhile; the next minute frees room.
    if (sleeps.length === 2) minute.left = 400;
  });
  assert.ok(100 < Math.ceil(450 * BULK_MINUTE_RESERVE), "100 left of 450 is under the reserve");
  await guarded("/odds/live", {});
  assert.deepEqual(sleeps, [], "a live request goes at once");
  await guarded("/odds", { date: "2026-12-11" });
  assert.equal(sleeps.length, 2, "the background request waited for room");
  assert.deepEqual(sent, ["/odds/live", "/odds"]);
  assert.equal(minute.left, 399, "each request counts against the minute until the next answer says otherwise");
  // Unknown limits never hold anything back.
  const open = withMinuteGuard(fetchJson, { left: () => null, limit: () => null, spend: () => undefined }, async () => assert.fail("no wait"));
  await open("/fixtures", { date: "2026-12-11" });
});

test("a goal's delay counts only when the reading that brought it followed the one before quickly", () => {
  assert.equal(lagCounts("odds", 3_100), true);
  assert.equal(lagCounts("odds", 20_000), false, "nobody on the site: prices every 20 s");
  assert.equal(lagCounts("odds", Number.POSITIVE_INFINITY), false, "the first reading of the match");
  assert.equal(lagCounts("odds", null), false);
  assert.equal(lagCounts("scores", 15_200), true);
  assert.equal(lagCounts("scores", 45_000), false);
  assert.equal(lagCounts("centre", 1_000), false, "match centres come every 30 s");
});

test("the polling summary tells which time the match clock goes with", () => {
  const second = Date.UTC(2026, 11, 11, 15, 0, 0);
  const clockAt = (ms) => {
    const elapsed = 45 * 60 + Math.round(ms / 1000);
    return `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;
  };
  // The clock goes with the bookmaker's update; we read each 3 s, 0–40 s after it.
  const stats = new PollingStats();
  for (let i = 0; i < 8; i++) {
    const update = second + 600_000 + i * 20_000;
    stats.note("m", new Date(update + (i * 5_000) % 40_000), new Date(update), clockAt(update - second));
  }
  const [summary] = stats.current();
  assert.equal(summary.clock.pairsWith, "update");
  assert.equal(summary.clock.spreadMs.update, 0);
  assert.ok(summary.clock.spreadMs.read >= 30_000);
  // Too few readings, or nothing moved: no verdict.
  assert.equal(clockPairing(null), null);
  const few = new PollingStats();
  few.note("m", new Date(second + 60_000), new Date(second + 60_000), "46:00");
  assert.equal(few.current()[0].clock, null);
});
