// Zeus Vs Hades Gods Of War 250's payout rate, by simulation: `node scripts/eclipse-rtp.mjs [rounds] [seed] [side] [mode]` after
// `nest build` (it plays the rules in dist/casino/eclipse.js, exactly as the API does). With no side or mode it
// measures every side and mode. Prints each one's payout rate with its standard error, how often free spins come
// and what they pay on average, and the biggest win.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Eclipse = require(process.env.ECLIPSE_JS ?? "../dist/casino/eclipse.js");

const rounds = Number(process.argv[2] ?? 1_000_000);
const seed = Number(process.argv[3] ?? 7);
const sides = process.argv[4] ? [process.argv[4]] : Eclipse.PROFILES;
const modes = process.argv[5] ? [process.argv[5]] : Eclipse.MODES;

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

const pct = (value) => `${(value * 100).toFixed(2)}%`;
for (const side of sides) {
  for (const mode of modes) {
    const draw = seeded(seed);
    const cost = Eclipse.COST[side][mode];
    // The buys and the big special bet are measured over fewer rounds: each is many spins' worth.
    const count = cost >= 50 ? Math.max(20_000, Math.round(rounds / 10)) : rounds;
    let paid = 0;
    let squares = 0;
    let hits = 0;
    let features = 0;
    let featurePaid = 0;
    let capped = 0;
    let biggest = 0;
    const started = Date.now();
    for (let i = 0; i < count; i++) {
      const round = Eclipse.play(draw, side, mode);
      const x = round.win / 100 / cost;
      paid += x;
      squares += x * x;
      if (round.win > 0) hits++;
      if (round.capped) capped++;
      if (round.win / 100 > biggest) biggest = round.win / 100;
      const free = round.spins.filter((spin) => spin.free);
      if (free.length > 0) {
        features++;
        featurePaid += free.reduce((sum, spin) => sum + spin.win, 0) / 100;
      }
    }
    const mean = paid / count;
    const se = Math.sqrt((squares / count - mean * mean) / count);
    const feature = features > 0 ? `free spins 1 in ${(count / features).toFixed(0)}, paying ${(featurePaid / features).toFixed(1)}× the bet on average` : "no free spins";
    console.log(
      `${side} ${mode.padEnd(6)} at ${cost}×, ${count.toLocaleString()} rounds in ${((Date.now() - started) / 1000).toFixed(1)}s: ${pct(mean)} ± ${pct(se)}; wins 1 in ${(count / Math.max(hits, 1)).toFixed(2)}; ${feature}; biggest ${biggest.toFixed(0)}×, ${capped} capped`,
    );
  }
}
console.log(`(the rules say ${Eclipse.PAYOUT_RATE}%, and ${Eclipse.SPINS2_PAYOUT_RATE}% for super spins 2)`);
