// Great Blue TM's payout rate, by simulation: `node scripts/reef-rtp.mjs [rounds] [seed] [lines]`
// after `nest build` (it plays the rules in dist/casino/reef.js, exactly as the API does).
// Prints the payout rate with its standard error, how much each symbol makes of it, how
// often a spin wins, and the biggest win.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Reef = require(process.env.REEF_JS ?? "../dist/casino/reef.js");

const rounds = Number(process.argv[2] ?? 2_000_000);
const seed = Number(process.argv[3] ?? 7);
/** How many lines each spin plays (1 to 25); the rate is per what was staked, so it should come out the same. */
const lines = Number(process.argv[4] ?? Reef.LINES);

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
let hits = 0;
let capped = 0;
let biggest = 0;
const bySymbol = Object.fromEntries(Reef.SYMBOLS.map((symbol) => [symbol, 0]));
const started = Date.now();
for (let i = 0; i < rounds; i++) {
  const round = Reef.play(draw, lines);
  // In times what the spin cost: `lines` line bets.
  const x = round.win / lines;
  paid += x;
  squares += x * x;
  if (round.win > 0) hits++;
  if (round.capped) capped++;
  if (x > biggest) biggest = x;
  for (const line of round.spins[0].lines) bySymbol[line.symbol] += line.win / lines;
}
const mean = paid / rounds;
const se = Math.sqrt((squares / rounds - mean * mean) / rounds);
const pct = (value) => `${(value * 100).toFixed(2)}%`;
console.log(`${Reef.GAME_NAME}, ${lines} lines: ${rounds.toLocaleString()} rounds in ${((Date.now() - started) / 1000).toFixed(1)}s`);
console.log(`  payout rate ${pct(mean)} ± ${pct(se)} (the rules say ${Reef.PAYOUT_RATE}%)`);
console.log(`  by symbol: ${Object.entries(bySymbol).map(([symbol, value]) => `${symbol} ${pct(value / rounds)}`).join(", ")}`);
console.log(`  a spin wins 1 in ${(rounds / Math.max(hits, 1)).toFixed(2)}; biggest ${biggest.toFixed(1)}× the bet; ${capped} reached the ${Reef.MAX_WIN}× cap`);
