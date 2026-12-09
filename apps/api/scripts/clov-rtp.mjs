// Clov Boss's payout rate, by simulation: `node scripts/clov-rtp.mjs [rounds] [seed]` after `nest build` (it plays the
// rules in dist/casino/clov.js, exactly as the API does). Prints the payout rate with its standard error, how much of
// it lines and stars make, how often a round wins, how often a clover grows, and the biggest win.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Clov = require(process.env.CLOV_JS ?? "../dist/casino/clov.js");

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
let fromStars = 0;
let hits = 0;
let grown = 0;
let starWins = 0;
let blueWins = 0;
let biggest = 0;
const started = Date.now();
for (let i = 0; i < rounds; i++) {
  const round = Clov.play(draw);
  const x = round.win / Clov.UNIT;
  paid += x;
  squares += x * x;
  if (round.win > 0) hits++;
  if (round.grown.length > 0) grown++;
  for (const won of round.scatters) {
    fromStars += won.win / Clov.UNIT;
    if (won.symbol === "STAR") starWins++;
    else blueWins++;
  }
  if (x > biggest) biggest = x;
}
const mean = paid / rounds;
const se = Math.sqrt((squares / rounds - mean * mean) / rounds);
const pct = (v) => `${(v * 100).toFixed(2)}%`;
console.log(`${rounds.toLocaleString()} rounds in ${((Date.now() - started) / 1000).toFixed(1)}s`);
console.log(`payout rate ${pct(mean)} ± ${pct(se)} (1 standard error); the rules say ${Clov.PAYOUT_RATE}%`);
console.log(`  lines ${pct((paid - fromStars) / rounds)}, stars ${pct(fromStars / rounds)}`);
console.log(`  a win in ${pct(hits / rounds)} of rounds; a clover grows in ${pct(grown / rounds)}`);
console.log(`  gold stars pay 1 in ${(rounds / Math.max(1, starWins)).toFixed(0)}, blue stars 1 in ${(rounds / Math.max(1, blueWins)).toFixed(0)}`);
console.log(`  biggest round ${biggest.toFixed(2)}× the bet`);
