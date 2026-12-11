import type { VaultCell, VaultSym } from "../lib/api";

/** Jungle Vault's symbols, drawn in code: coins for the Coin Vault, square tiles with the panther for Prowl. */

export const VAULT_NAMES: Record<VaultSym, string> = {
  COIN: "Coin",
  FIRE: "Fire coin",
  MINI: "MINI",
  MINOR: "MINOR",
  MAJOR: "MAJOR",
  POT: "Pot",
  MYSTERY: "Mystery",
  JP_MYSTERY: "Jackpot mystery",
  CAT: "Panther",
  CAT_MYSTERY: "Panther mystery",
  CAT_JP: "Panther jackpot mystery",
  CAT_MULT: "Multiplier panther",
  CAT_MINI: "MINI panther",
  CAT_MINOR: "MINOR panther",
  CAT_MAJOR: "MAJOR panther",
};

export const isCoinSym = (sym: VaultSym) => !sym.startsWith("CAT");

/** An amount on a coin: short, with no currency (2,500 · 12.5K). */
export function coinAmount(amount: number) {
  if (amount >= 100_000) return `${Math.round(amount / 1000)}K`;
  if (amount >= 10_000) return `${Math.round(amount / 100) / 10}K`;
  return amount.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

/** The panther's head, facing out: the emblem on the jackpot coins and the face of every panther tile. */
export function PantherHead({ eyes = "#ffd23a" }: { eyes?: string }) {
  return (
    <svg className="vault-panther" viewBox="0 0 100 100" aria-hidden="true">
      {/* Ears */}
      <path d="M17 38 L22 12 L42 27 Z" fill="#141414" />
      <path d="M83 38 L78 12 L58 27 Z" fill="#141414" />
      <path d="M23 33 L25 19 L36 27 Z" fill="#5a2340" />
      <path d="M77 33 L75 19 L64 27 Z" fill="#5a2340" />
      {/* Head and muzzle */}
      <path d="M50 22 C74 22 88 38 86 58 C84 77 68 90 50 90 C32 90 16 77 14 58 C12 38 26 22 50 22 Z" fill="#1c1c1f" />
      <path d="M50 28 C68 28 79 40 78 56 C77 70 66 80 50 80 C34 80 23 70 22 56 C21 40 32 28 50 28 Z" fill="#26262b" />
      <ellipse cx="50" cy="71" rx="15" ry="11" fill="#2f2f35" />
      {/* Eyes */}
      <path d="M27 50 Q35 41 44 49 Q36 56 27 50 Z" fill={eyes} />
      <path d="M73 50 Q65 41 56 49 Q64 56 73 50 Z" fill={eyes} />
      <ellipse cx="36" cy="49.5" rx="1.8" ry="4.2" fill="#111" />
      <ellipse cx="64" cy="49.5" rx="1.8" ry="4.2" fill="#111" />
      {/* Nose and mouth */}
      <path d="M44 62 L56 62 L50 69 Z" fill="#6b3a4a" />
      <path d="M50 69 L50 73 M50 73 Q44 78 39 74 M50 73 Q56 78 61 74" stroke="#0c0c0c" strokeWidth="2" fill="none" strokeLinecap="round" />
      {/* Whisker dots and a highlight on the brow */}
      <circle cx="40" cy="72" r="1" fill="#555" />
      <circle cx="60" cy="72" r="1" fill="#555" />
      <path d="M36 36 Q50 30 64 36" stroke="#3a3a42" strokeWidth="3" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** The infinite multiplier panther's ∞, in its stone ring: a thick red-orange loop in a gold rim with a dark edge. */
function InfinityMark({ className = "vault-video-infinity" }: { className?: string }) {
  const loop = "M50 25 C40 10 14 8 14 25 C14 42 40 40 50 25 C60 10 86 8 86 25 C86 42 60 40 50 25 Z";
  return (
    <svg className={className} viewBox="0 0 100 50" aria-hidden="true">
      <defs>
        <linearGradient id="vault-inf-gold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff1a0" />
          <stop offset="0.45" stopColor="#ffc83a" />
          <stop offset="1" stopColor="#d88a12" />
        </linearGradient>
        <linearGradient id="vault-inf-fire" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ff8a24" />
          <stop offset="0.5" stopColor="#e3261a" />
          <stop offset="1" stopColor="#ff6a1c" />
        </linearGradient>
      </defs>
      <path d={loop} fill="none" stroke="#2a0d02" strokeWidth="19" strokeLinejoin="round" />
      <path d={loop} fill="none" stroke="url(#vault-inf-gold)" strokeWidth="15" strokeLinejoin="round" />
      <path d={loop} fill="none" stroke="url(#vault-inf-fire)" strokeWidth="9" strokeLinejoin="round" />
    </svg>
  );
}

/** One cell's symbol. `bet` turns a coin's times-the-bet value into the amount written on it. */
export function VaultSymbol({ cell, bet, sticky = false }: { cell: VaultCell; bet: number; sticky?: boolean }) {
  const { sym } = cell;
  // The infinite multiplier panther shows its ∞ in its own stone ring instead, so it gets no corner badge.
  const ringInfinite = sym === "CAT_MULT" && cell.left === null && !cell.mult;
  // The panther jackpot mystery shows its count (or ∞) in its own stone, so it gets no corner badge either.
  const badge =
    sticky && cell.left !== undefined && sym !== "FIRE" && sym !== "CAT_JP" && !ringInfinite ? <span className={`vault-sticky${cell.left === null ? " is-infinite" : ""}`}>{cell.left === null ? "∞" : cell.left}</span> : null;
  // The gold coin, the fire coin (a red coin), the plain panther, the mystery coin, the MAJOR coin, the pot (a money bag
  // on a green coin) and the multiplier panther are the user's own animated art, played as looping videos. The MAJOR
  // coin has its name drawn in.
  if (sym === "COIN" || sym === "FIRE" || sym === "CAT" || sym === "MYSTERY" || sym === "JP_MYSTERY" || sym === "MAJOR" || sym === "POT" || sym === "CAT_MULT") {
    const art =
      sym === "COIN"
        ? "coin"
        : sym === "FIRE"
          ? "fire"
          : sym === "CAT"
            ? "panther"
            : sym === "MAJOR"
              ? "major"
              : sym === "POT"
                ? "pot"
                : sym === "CAT_MULT"
                  ? "multiplier"
                  : sym === "JP_MYSTERY"
                    ? "jp-mystery"
                    : "mystery";
    // The jackpot mystery's clip has no background: Safari plays it from HEVC with its transparency (a .mov other
    // browsers skip), the rest from VP9 WebM with its own.
    const clear = art === "jp-mystery";
    // A pot shows nothing written until it has collected; then its total, with its multiplier under it.
    const amount = sym === "COIN" || sym === "FIRE" || (sym === "POT" && cell.value !== undefined) ? coinAmount((cell.value ?? 0) * bet) : null;
    const mult = sym === "POT" && cell.value !== undefined && cell.mult ? `×${cell.mult}` : null;
    // The multiplier panther's stone ring: its number once drawn at the end of Prowl; before that ∞ for one that
    // stays until a Prowl ends, "?" for one that counts down.
    const ring = sym === "CAT_MULT" ? (cell.mult ? String(cell.mult) : ringInfinite ? "∞" : "?") : null;
    const label = amount ? (mult ? `${amount} ${mult}` : amount) : sym === "CAT_MULT" && cell.mult ? `${VAULT_NAMES[sym]} ×${cell.mult}` : VAULT_NAMES[sym];
    return (
      <span className={`vault-video is-${art}`} aria-label={label}>
        {/* Keyed by its clip: a video doesn't reload when only its sources change, so a cell that turns from one
            symbol into another (a coin into a multiplier panther) would go on playing the old clip. */}
        <video key={art} className="vault-video-clip" autoPlay loop muted playsInline preload="auto" aria-hidden="true">
          {/* H.264 first: every browser decodes it in hardware, which keeps a full board of clips smooth on phones. */}
          {clear ? <source src={`/casino/vault/${art}.mov`} type='video/quicktime; codecs="hvc1"' /> : <source src={`/casino/vault/${art}.mp4`} type="video/mp4" />}
          <source src={`/casino/vault/${art}.webm`} type="video/webm" />
        </video>
        {/* The coin's art has a blank face: its value is written over it, a dark outline under a gold fill. */}
        {amount !== null ? (
          <span className="vault-video-value" style={{ ["--len" as string]: amount.length }} aria-hidden="true">
            <span className="vault-video-value-edge">{amount}</span>
            <span className="vault-video-value-fill">{amount}</span>
          </span>
        ) : null}
        {mult ? <em className="vault-video-mult">{mult}</em> : null}
        {/* The fire coin stays until a Coin Vault ends: its ∞ sits under its value. */}
        {sym === "FIRE" ? <InfinityMark className="vault-fire-infinity" /> : null}
        {ring === "∞" ? (
          <InfinityMark />
        ) : ring !== null ? (
          <span className="vault-video-ring" aria-hidden="true">
            {ring}
          </span>
        ) : null}
        {badge}
      </span>
    );
  }
  // The MINI and MINOR coins: the green and blue jaguar medallions with their names, cut from the user's reference.
  if (sym === "MINI" || sym === "MINOR") {
    return (
      <span className="vault-video is-jackpot-coin" aria-label={VAULT_NAMES[sym]}>
        {/* eslint-disable-next-line @next/next/no-img-element -- the user's coin art */}
        <img className="vault-video-clip" src={`/casino/vault/coin-${sym.toLowerCase()}.webp`} alt="" draggable={false} />
        {badge}
      </span>
    );
  }
  // The MAJOR, MINOR and MINI jaguars: the leaping jaguar on purple, blue or green with its name, in its gold frame.
  if (sym === "CAT_MAJOR" || sym === "CAT_MINOR" || sym === "CAT_MINI") {
    return (
      <span className="vault-video is-jaguar-jackpot" aria-label={VAULT_NAMES[sym]}>
        {/* eslint-disable-next-line @next/next/no-img-element -- the user's tile art */}
        <img className="vault-video-clip" src={`/casino/vault/${sym === "CAT_MAJOR" ? "cat-major" : sym === "CAT_MINOR" ? "cat-minor" : "cat-mini"}.webp`} alt="" draggable={false} />
        {badge}
      </span>
    );
  }
  // The panther jackpot mystery: JAGUAR MYSTERY JACKPOT with a purple stone under its paws, where its spins left are
  // written (∞ for one that stays until a Prowl ends; "?" in a bonus game, where it no longer counts down).
  if (sym === "CAT_JP") {
    return (
      <span className="vault-video is-cat-jp" aria-label={VAULT_NAMES[sym]}>
        {/* eslint-disable-next-line @next/next/no-img-element -- the user's tile art, its own number painted out */}
        <img className="vault-video-clip" src="/casino/vault/cat-jp.webp" alt="" draggable={false} />
        {cell.left === null ? (
          <InfinityMark className="vault-video-infinity" />
        ) : (
          <span className="vault-video-ring" aria-hidden="true">
            {cell.left ?? "?"}
          </span>
        )}
      </span>
    );
  }
  // The panther mystery is the user's own art (JAGUAR MYSTERY drawn in, in its gold frame), filling the cell.
  if (sym === "CAT_MYSTERY") {
    return (
      <span className="vault-video is-jaguar-mystery" aria-label={VAULT_NAMES[sym]}>
        {/* eslint-disable-next-line @next/next/no-img-element -- the user's tile art */}
        <img className="vault-video-clip" src="/casino/vault/jaguar-mystery.webp" alt="" draggable={false} />
        {badge}
      </span>
    );
  }
  // Every symbol has its art above; a symbol from a newer game version would show as a plain panther head.
  return (
    <span className="vault-tile is-jungle">
      <PantherHead />
      {badge}
    </span>
  );
}
