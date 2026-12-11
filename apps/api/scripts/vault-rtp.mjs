// Jungle Vault's payout rate, by simulation: `node scripts/vault-rtp.mjs [spins] [seed] [level]` after `nest build` (it
// plays the rules in dist/casino/vault.js, exactly as the API does). Each chance level is one long run of spins at one
// bet, the sticky symbols carried from spin to spin as in play. Prints each level's payout rate with its standard
// error, how often each bonus game starts (and against x1), what each pays on average, and how often the GRAND lands.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Vault = require(process.env.VAULT_JS ?? "../dist/casino/vault.js");

const spins = Number(process.argv[2] ?? 2_000_000);
const seed = Number(process.argv[3] ?? 7);
const only = process.argv[4] ? [Number(process.argv[4])] : Vault.LEVELS;
// The volatility: low, standard or high (standard when left out).
const volatility = process.argv[5] ?? "standard";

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

const pct = (v) => `${(v * 100).toFixed(2)}%`;
let base = null;
for (const level of only) {
  const draw = seeded(seed + level);
  let sticky = Vault.emptyBoard();
  let paid = 0;
  let squares = 0;
  let coins = 0;
  let cats = 0;
  let coinWin = 0;
  let catWin = 0;
  let grands = 0;
  let capped = 0;
  let biggest = 0;
  const started = Date.now();
  for (let i = 0; i < spins; i++) {
    const round = Vault.play(level, sticky, draw, volatility);
    sticky = round.sticky;
    // Per bet staked: a spin costs `level` bets.
    const x = round.win / level;
    paid += x;
    squares += x * x;
    if (round.coin) {
      coins++;
      coinWin += round.coin.win;
      if (round.coin.grand) grands++;
    }
    if (round.cat) {
      cats++;
      catWin += round.cat.win;
      if (round.cat.grand) grands++;
    }
    if (round.capped) capped++;
    if (round.win > biggest) biggest = round.win;
  }
  const mean = paid / spins;
  const se = Math.sqrt((squares / spins - mean * mean) / spins);
  if (level === 1) base = { coins, cats };
  console.log(`x${level}: ${spins.toLocaleString()} spins in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  console.log(`  payout rate ${pct(mean)} ± ${pct(se)} (1 standard error); the rules say ${Vault.PAYOUT_RATE}%`);
  console.log(`  Coin Vault 1 in ${(spins / Math.max(1, coins)).toFixed(0)}${base ? ` (${(coins / base.coins).toFixed(2)}× x1)` : ""}, pays ${(coinWin / Math.max(1, coins)).toFixed(1)}× on average: ${pct(coinWin / spins / level)} of the rate`);
  console.log(`  Prowl 1 in ${(spins / Math.max(1, cats)).toFixed(0)}${base ? ` (${(cats / base.cats).toFixed(2)}× x1)` : ""}, pays ${(catWin / Math.max(1, cats)).toFixed(1)}× on average: ${pct(catWin / spins / level)} of the rate`);
  console.log(`  GRAND 1 in ${grands ? (spins / grands).toFixed(0) : "never"} spins; capped ${capped}; biggest ${biggest}× the bet`);
}
