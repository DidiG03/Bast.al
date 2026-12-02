/**
 * Sweet Bonanza 2500's candies: every candy is WebP artwork; a multiplier candy is the rainbow bomb with its value on it.
 */
import type { CandyCell } from "../lib/api";

const ART: Record<string, string> = {
  HEART: "/casino/candy/heart.webp",
  STAR: "/casino/candy/star.webp",
  MOON: "/casino/candy/moon.webp?v=2",
  GEM: "/casino/candy/gem.webp?v=2",
  ORANGE: "/casino/candy/orange.webp",
  LEMON: "/casino/candy/lemon.webp?v=2",
  MINT: "/casino/candy/mint.webp?v=2",
  GRAPE: "/casino/candy/grape.webp",
  PEACH: "/casino/candy/peach.webp?v=2",
  LOLLIPOP: "/casino/candy/lollipop.webp?v=2",
};

/** A candy's picture, for use outside the board (the candies flying out of the free spins card). */
export const candyArt = (cell: string): string | undefined => ART[cell];

/** The multiplier candy: a rainbow candy bomb. */
const BOMB = "/casino/candy/bomb.webp";

/**
 * How much of its square each picture fills, out of 100. The grapes (whose picture is wide, so already small),
 * the lollipop and the bombs fill it; the others are drawn smaller, centred.
 */
const FULL_SIZE = new Set(["GRAPE", "LOLLIPOP"]);
const SMALLER = 82;

/** One candy. A multiplier candy shows its value on the bomb art. */
export function CandyIcon({ cell, className }: { cell: CandyCell; className?: string }) {
  const multiplier = cell.startsWith("X") ? cell.slice(1) : null;
  const art = multiplier ? null : ART[cell];
  const size = multiplier || FULL_SIZE.has(cell) ? 100 : SMALLER;
  const inset = (100 - size) / 2;
  return (
    <svg className={`candy-icon${multiplier ? " is-multiplier" : ""}${className ? ` ${className}` : ""}`} viewBox="0 0 100 100" aria-hidden="true">
      <image href={art ?? BOMB} x={inset} y={inset} width={size} height={size} preserveAspectRatio="xMidYMid meet" />
      {multiplier ? (
        <text x="46" y="62" textAnchor="middle" dominantBaseline="middle" className="candy-multiplier-text" fontSize={multiplier.length > 2 ? 27 : 34}>
          {multiplier}X
        </text>
      ) : null}
    </svg>
  );
}

/** Each candy's name, for the rules and for screen readers. */
export const CANDY_NAMES: Record<string, string> = {
  HEART: "Heart",
  STAR: "Star",
  MOON: "Moon",
  GEM: "Gem",
  ORANGE: "Apple",
  LEMON: "Banana",
  MINT: "Watermelon",
  GRAPE: "Grapes",
  PEACH: "Plum",
  LOLLIPOP: "Lollipop",
};
