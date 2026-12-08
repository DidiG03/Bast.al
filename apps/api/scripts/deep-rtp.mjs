// Fishin' Bonanza's payout rate, by simulation: `node scripts/deep-rtp.mjs [rounds] [seed]` after `nest build` (it plays
// the rules in dist/casino/deep.js, exactly as the API does). Each round is a paid spin with every free spin it gives.
// Prints the payout rate with its standard error, how much of it paid spins and free spins make, how often free
// spins come, how far the lamp meter gets and how often the treasure opens, and the biggest win.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Deep = require(process.env.DEEP_JS ?? "../dist/casino/deep.js");

const rounds = Number(process.argv[2] ?? 2_000_000);
const seed = Number(process.argv[3] ?? 7);

/** A repeatable random draw (mulberry32). */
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

const draw = seeded(seed);
let paid = 0;
let squares = 0;
let fromFree = 0;
let features = 0;
let freeSpins = 0;
let hits = 0;
let capped = 0;
let biggest = 0;
const stages = [0, 0, 0, 0, 0, 0];
const jackpots = { MINI: 0, MINOR: 0, MAJOR: 0 };
const started = Date.now();
for (let i = 0; i < rounds; i++) {
  const round = Deep.play(draw);
  const x = round.win / Deep.UNIT;
  const first = round.spins[0];
  paid += x;
  squares += x * x;
  if (round.win > 0) hits++;
  if (round.capped) capped++;
  if (x > biggest) biggest = x;
  if (round.spins.length > 1) {
    features++;
    freeSpins += round.spins.length - 1;
    fromFree += Math.max(0, x - first.win / Deep.UNIT);
    stages[round.spins[round.spins.length - 1].meter.stage]++;
    const opened = round.spins.find((spin) => spin.meter?.jackpot)?.meter.jackpot;
    if (opened) jackpots[opened.name]++;
  }
}
const mean = paid / rounds;
const se = Math.sqrt((squares / rounds - mean * mean) / rounds);
const pct = (v) => `${(v * 100).toFixed(2)}%`;
console.log(`${rounds.toLocaleString()} rounds in ${((Date.now() - started) / 1000).toFixed(1)}s`);
console.log(`payout rate ${pct(mean)} ± ${pct(se)} (1 standard error); the rules say ${Deep.PAYOUT_RATE}%`);
console.log(`  paid spins ${pct((paid - fromFree) / rounds)}, free spins ${pct(fromFree / rounds)}`);
console.log(`  a win in ${pct(hits / rounds)} of rounds`);
console.log(`  free spins 1 in ${(rounds / Math.max(1, features)).toFixed(0)}, ${(freeSpins / Math.max(1, features)).toFixed(1)} spins and ${(fromFree / Math.max(1, features)).toFixed(1)}× the bet on average`);
console.log(`  meter stages reached: ${stages.map((n, s) => `${s} ${pct(n / Math.max(1, features))}`).join(", ")}`);
console.log(`  treasure: ${Object.entries(jackpots).map(([name, n]) => `${name} ${n}`).join(", ")}`);
console.log(`  biggest round ${biggest.toFixed(2)}× the bet; ${capped} reached the ${Deep.MAX_WIN}× cap`);
