/**
 * Fishin' Bonanza's symbols, drawn in SVG, each in a 100 × 100 box: four sea creatures (the high symbols), four ship's
 * things on brass discs (the low ones), the anglerfish (the free spins' wild, whose lantern collects), the glowfish
 * (it carries a cash value, drawn by the page on a tag) and the giant clam (the scatter). No filters: Safari keeps
 * them smooth while the reels move.
 */
import { useId } from "react";
import type { DeepCell } from "../lib/api";
import { msg } from "../lib/i18n/core";

export const DEEP_NAMES: Record<DeepCell, string> = {
  SWORDFISH: msg("Swordfish"),
  JELLYFISH: msg("Jellyfish"),
  SEAHORSE: msg("Seahorse"),
  NAUTILUS: msg("Crab"),
  ANCHOR: msg("Anchor"),
  HELM: msg("Ship's wheel"),
  COMPASS: msg("Compass"),
  BOTTLE: msg("Message in a bottle"),
  ANGLER: msg("Anglerfish"),
  GLOWFISH: msg("Glowfish"),
  CLAM: msg("Giant clam"),
};

/** A brass disc behind the low symbols. */
function Disc({ id, rim, face }: { id: string; rim: [string, string]; face: [string, string] }) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}-rim`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={rim[0]} />
          <stop offset="1" stopColor={rim[1]} />
        </linearGradient>
        <radialGradient id={`${id}-face`} cx="0.38" cy="0.32" r="0.8">
          <stop offset="0" stopColor={face[0]} />
          <stop offset="1" stopColor={face[1]} />
        </radialGradient>
      </defs>
      <circle cx="50" cy="52" r="41" fill="#021022" opacity="0.35" />
      <circle cx="50" cy="50" r="41" fill={`url(#${id}-rim)`} />
      <circle cx="50" cy="50" r="34" fill={`url(#${id}-face)`} />
      <path d="M22 38a32 32 0 0 1 44-20" fill="none" stroke="#fff" strokeOpacity="0.35" strokeWidth="3" strokeLinecap="round" />
    </>
  );
}

function Swordfish({ id }: { id: string }) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}-b`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1b3f9e" />
          <stop offset="0.5" stopColor="#3f8cff" />
          <stop offset="1" stopColor="#e6f2ff" />
        </linearGradient>
        <linearGradient id={`${id}-f`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7b5cff" />
          <stop offset="1" stopColor="#1a2f8a" />
        </linearGradient>
      </defs>
      {/* The sail, then the tail, the body and the long bill. */}
      <path d="M38 44 C40 18 58 10 70 14 C64 24 62 34 64 44 Z" fill={`url(#${id}-f)`} />
      <path d="M78 50 L96 30 L90 52 L96 74 Z" fill={`url(#${id}-f)`} />
      <path d="M20 52 C30 38 60 36 82 48 C84 50 84 52 82 54 C60 66 30 64 20 52 Z" fill={`url(#${id}-b)`} />
      <path d="M21 51 L2 47 L21 54 Z" fill="#c9d9ff" />
      <path d="M44 62 L52 74 L56 62 Z" fill={`url(#${id}-f)`} />
      <path d="M30 46 C44 42 62 42 76 48" fill="none" stroke="#bfe0ff" strokeOpacity="0.7" strokeWidth="2" />
      <circle cx="30" cy="50" r="4.2" fill="#fff" />
      <circle cx="31" cy="50" r="2.4" fill="#0a1636" />
    </>
  );
}

function Jellyfish({ id }: { id: string }) {
  return (
    <>
      <defs>
        <radialGradient id={`${id}-b`} cx="0.45" cy="0.3" r="0.75">
          <stop offset="0" stopColor="#ffe3f6" />
          <stop offset="0.55" stopColor="#ff7ad3" />
          <stop offset="1" stopColor="#a3238a" />
        </radialGradient>
      </defs>
      {[30, 40, 50, 60, 70].map((x, i) => (
        <path
          key={x}
          d={`M${x} 52 C${x - 6} 64 ${x + 6} 74 ${x} 86 C${x - 4} 92 ${x + 2} 95 ${x} 97`}
          fill="none"
          stroke={i % 2 ? "#ff9be0" : "#d25bd0"}
          strokeWidth={i % 2 ? 3 : 4}
          strokeLinecap="round"
        />
      ))}
      <path d="M18 54 C18 22 82 22 82 54 C74 50 68 58 60 54 C54 50 46 58 40 54 C32 50 26 58 18 54 Z" fill={`url(#${id}-b)`} />
      <path d="M30 34 C36 26 48 24 56 26" fill="none" stroke="#fff" strokeOpacity="0.7" strokeWidth="4" strokeLinecap="round" />
      <circle cx="40" cy="44" r="3" fill="#fff" opacity="0.6" />
      <circle cx="58" cy="40" r="2" fill="#fff" opacity="0.5" />
    </>
  );
}

function Seahorse({ id }: { id: string }) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}-b`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffd36b" />
          <stop offset="0.6" stopColor="#ff8a2a" />
          <stop offset="1" stopColor="#b84a10" />
        </linearGradient>
      </defs>
      {/* Head and snout, the body curving down into a curled tail, and the fin on its back. */}
      <path
        d="M40 14 C52 8 64 14 64 24 L82 26 C84 30 80 33 76 32 L62 32 C66 40 68 48 64 58 C60 70 50 74 50 84 C50 92 60 94 62 88 C64 84 58 82 56 86 C50 84 52 76 58 72 C40 78 34 66 38 56 C42 46 46 40 42 32 C36 30 34 20 40 14 Z"
        fill={`url(#${id}-b)`}
      />
      <path d="M38 40 C28 42 24 52 30 58 C32 52 34 48 40 46 Z" fill="#ffb347" />
      {[36, 44, 52, 60].map((y) => (
        <path key={y} d={`M${y < 50 ? 46 : 44} ${y} C52 ${y + 2} 58 ${y + 1} 62 ${y - 2}`} fill="none" stroke="#9c3e0c" strokeOpacity="0.45" strokeWidth="2" />
      ))}
      <path d="M44 12 L46 4 L50 12 L54 6 L55 14" fill="#ffb347" />
      <circle cx="50" cy="22" r="4.2" fill="#fff" />
      <circle cx="51" cy="22" r="2.3" fill="#2b1203" />
    </>
  );
}

function Nautilus({ id }: { id: string }) {
  return (
    <>
      <defs>
        <radialGradient id={`${id}-b`} cx="0.4" cy="0.35" r="0.75">
          <stop offset="0" stopColor="#fff6e6" />
          <stop offset="0.6" stopColor="#f2c88c" />
          <stop offset="1" stopColor="#a86a2c" />
        </radialGradient>
      </defs>
      <circle cx="52" cy="50" r="38" fill={`url(#${id}-b)`} />
      {/* Tiger stripes, swept round the shell, and the spiral's opening. */}
      {[0, 1, 2, 3, 4, 5].map((i) => {
        const a = (i * 52 + 200) * (Math.PI / 180);
        const x = 52 + Math.cos(a) * 36;
        const y = 50 + Math.sin(a) * 36;
        return <path key={i} d={`M${x.toFixed(1)} ${y.toFixed(1)} Q52 50 ${(52 + Math.cos(a + 0.6) * 14).toFixed(1)} ${(50 + Math.sin(a + 0.6) * 14).toFixed(1)}`} fill="none" stroke="#9b3d12" strokeWidth="5" strokeLinecap="round" opacity="0.75" />;
      })}
      <path d="M52 50 m-6 0 a6 6 0 1 1 12 0 a12 12 0 1 1 -24 0 a18 18 0 1 1 36 0" fill="none" stroke="#6b2a0a" strokeWidth="2.5" opacity="0.6" />
      <path d="M14 56 C10 70 22 86 36 84 C30 76 28 66 30 58 Z" fill="#e7a8a0" />
      {[18, 24, 30].map((x) => (
        <path key={x} d={`M${x} 74 C${x - 4} 82 ${x - 10} 86 ${x - 12} 92`} fill="none" stroke="#d98a86" strokeWidth="3" strokeLinecap="round" />
      ))}
      <circle cx="26" cy="66" r="3" fill="#2a1206" />
    </>
  );
}

function Anchor({ id }: { id: string }) {
  return (
    <>
      <Disc id={id} rim={["#ffe08a", "#8a5a12"]} face={["#2f6aa8", "#0b2348"]} />
      <g fill="none" stroke="#f4d58a" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="50" cy="27" r="6" />
        <path d="M50 33 V76" />
        <path d="M38 42 H62" />
        <path d="M28 60 C30 72 40 78 50 78 C60 78 70 72 72 60" />
        <path d="M24 64 L28 58 L34 64 M66 64 L72 58 L76 64" />
      </g>
    </>
  );
}

function Helm({ id }: { id: string }) {
  return (
    <>
      <Disc id={id} rim={["#ffe08a", "#8a5a12"]} face={["#2a8a7c", "#08332e"]} />
      <g stroke="#c98a3e" strokeWidth="5" strokeLinecap="round">
        {[0, 45, 90, 135].map((angle) => {
          const a = (angle * Math.PI) / 180;
          return <line key={angle} x1={50 - Math.cos(a) * 30} y1={50 - Math.sin(a) * 30} x2={50 + Math.cos(a) * 30} y2={50 + Math.sin(a) * 30} />;
        })}
      </g>
      <circle cx="50" cy="50" r="19" fill="none" stroke="#f4d58a" strokeWidth="6" />
      <circle cx="50" cy="50" r="6" fill="#f4d58a" />
    </>
  );
}

function Compass({ id }: { id: string }) {
  return (
    <>
      <Disc id={id} rim={["#ffe08a", "#8a5a12"]} face={["#fbf3dc", "#c9b48a"]} />
      <circle cx="50" cy="50" r="27" fill="none" stroke="#7a5a2a" strokeWidth="1.5" />
      <path d="M50 22 L57 50 L50 78 L43 50 Z" fill="#273a5a" />
      <path d="M50 22 L57 50 L43 50 Z" fill="#d1312f" />
      <path d="M22 50 L50 45 L78 50 L50 55 Z" fill="#7a5a2a" opacity="0.6" />
      <circle cx="50" cy="50" r="4" fill="#f4d58a" stroke="#7a5a2a" strokeWidth="1.5" />
    </>
  );
}

function Bottle({ id }: { id: string }) {
  return (
    <>
      <Disc id={id} rim={["#ffe08a", "#8a5a12"]} face={["#6b3fa8", "#25104a"]} />
      <g transform="rotate(-28 50 50)">
        <path d="M44 16 H56 V28 C64 32 66 40 66 46 V78 C66 82 63 84 60 84 H40 C37 84 34 82 34 78 V46 C34 40 36 32 44 28 Z" fill="#7fe0c8" fillOpacity="0.55" stroke="#c6fff0" strokeWidth="2.5" />
        <rect x="44" y="12" width="12" height="8" rx="2" fill="#a0683a" />
        <rect x="41" y="48" width="18" height="26" rx="2" fill="#f6e7c1" />
        <path d="M44 55 H56 M44 61 H56 M44 67 H52" stroke="#a0805a" strokeWidth="1.6" />
        <path d="M38 44 V74" stroke="#fff" strokeOpacity="0.6" strokeWidth="3" strokeLinecap="round" />
      </g>
    </>
  );
}

/** The anglerfish: dark and toothy, its glowing lure on a stalk over its head. */
function Angler({ id }: { id: string }) {
  return (
    <>
      <defs>
        <radialGradient id={`${id}-glow`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#fffbd0" />
          <stop offset="0.35" stopColor="#ffe55c" stopOpacity="0.9" />
          <stop offset="1" stopColor="#ffd000" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${id}-b`} cx="0.45" cy="0.35" r="0.7">
          <stop offset="0" stopColor="#5a6d9a" />
          <stop offset="0.6" stopColor="#26324f" />
          <stop offset="1" stopColor="#0c1122" />
        </radialGradient>
      </defs>
      <circle cx="70" cy="16" r="16" fill={`url(#${id}-glow)`} />
      <path d="M44 34 C46 16 60 10 70 16" fill="none" stroke="#3b4a70" strokeWidth="3" strokeLinecap="round" />
      <circle cx="70" cy="16" r="5.5" fill="#fff9b8" />
      {/* Tail and fins, then the body. */}
      <path d="M86 52 L99 38 L96 56 L99 72 Z" fill="#2b3a60" />
      <path d="M58 70 L66 86 L72 70 Z" fill="#2b3a60" />
      <path d="M10 56 C10 34 34 26 56 30 C76 34 88 44 88 56 C88 72 70 80 50 80 C28 80 10 74 10 56 Z" fill={`url(#${id}-b)`} />
      {/* The mouth open, with needle teeth top and bottom. */}
      <path d="M10 56 C18 50 32 50 44 58 C32 68 18 68 10 62 Z" fill="#3a0c1c" />
      <path d="M12 55 L15 61 L18 53 L22 61 L26 52 L30 61 L34 54 L38 61 L42 57" fill="#f6f1e6" />
      <path d="M13 63 L17 58 L21 64 L25 58 L29 65 L33 59 L37 64" fill="#f6f1e6" />
      <circle cx="44" cy="44" r="7.5" fill="#f5fbff" />
      <circle cx="45.5" cy="44" r="4.2" fill="#0a0f1c" />
      <circle cx="47" cy="42.5" r="1.4" fill="#fff" />
      <text x="52" y="96" textAnchor="middle" fontFamily="'Lilita One', system-ui, sans-serif" fontSize="16" fill="#ffe55c" stroke="#3a2400" strokeWidth="3" paintOrder="stroke">
        WILD
      </text>
    </>
  );
}

/** The glowfish: a round golden fish lit from inside; its value sits on a tag the page draws over it. */
function Glowfish({ id }: { id: string }) {
  return (
    <>
      <defs>
        <radialGradient id={`${id}-halo`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0.4" stopColor="#7dffe0" stopOpacity="0.45" />
          <stop offset="1" stopColor="#7dffe0" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${id}-b`} cx="0.4" cy="0.35" r="0.7">
          <stop offset="0" stopColor="#fffbe0" />
          <stop offset="0.45" stopColor="#ffd84a" />
          <stop offset="1" stopColor="#e07a10" />
        </radialGradient>
      </defs>
      <circle cx="48" cy="44" r="44" fill={`url(#${id}-halo)`} />
      <path d="M70 44 L92 26 L88 44 L92 62 Z" fill="#ff9d2e" />
      <path d="M40 22 C46 12 58 12 62 22 Z" fill="#ff9d2e" />
      <ellipse cx="44" cy="44" rx="30" ry="24" fill={`url(#${id}-b)`} />
      <path d="M58 30 C64 38 64 50 58 58" fill="none" stroke="#c96a0c" strokeWidth="2" opacity="0.5" />
      {[0, 1, 2].map((i) => (
        <circle key={i} cx={36 + i * 9} cy={56 - (i % 2) * 4} r="2.2" fill="#7dffe0" />
      ))}
      <circle cx="28" cy="40" r="6" fill="#fff" />
      <circle cx="27" cy="40" r="3.4" fill="#1a1206" />
      <path d="M16 48 C20 52 24 52 26 50" fill="none" stroke="#8a3a06" strokeWidth="2" strokeLinecap="round" />
    </>
  );
}

/** The giant clam, open, with a pearl: the scatter. */
function Clam({ id }: { id: string }) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}-s`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5ee8ff" />
          <stop offset="1" stopColor="#1d5ec9" />
        </linearGradient>
        <radialGradient id={`${id}-p`} cx="0.35" cy="0.3" r="0.7">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.6" stopColor="#f1e6ff" />
          <stop offset="1" stopColor="#b9a0e0" />
        </radialGradient>
        <radialGradient id={`${id}-in`} cx="0.5" cy="0.6" r="0.6">
          <stop offset="0" stopColor="#ffd4ef" />
          <stop offset="1" stopColor="#b24c9a" />
        </radialGradient>
      </defs>
      {/* The upper shell, open, with its ridges; the inside; the pearl; the lower shell. */}
      <path d="M8 52 C8 20 30 6 50 6 C70 6 92 20 92 52 Z" fill={`url(#${id}-s)`} />
      {[20, 32, 44, 56, 68, 80].map((x) => (
        <path key={x} d={`M50 50 L${x} ${x === 44 || x === 56 ? 8 : x === 32 || x === 68 ? 13 : 24}`} stroke="#0f3a7a" strokeWidth="2.4" opacity="0.5" />
      ))}
      <ellipse cx="50" cy="58" rx="40" ry="14" fill={`url(#${id}-in)`} />
      <circle cx="50" cy="54" r="12" fill={`url(#${id}-p)`} />
      <circle cx="46" cy="50" r="3" fill="#fff" />
      <path d="M8 58 C14 84 34 94 50 94 C66 94 86 84 92 58 C80 70 64 72 50 72 C36 72 20 70 8 58 Z" fill={`url(#${id}-s)`} />
      {[24, 37, 50, 63, 76].map((x) => (
        <path key={x} d={`M${x} 72 L${x + (x - 50) * 0.2} 90`} stroke="#0f3a7a" strokeWidth="2.4" opacity="0.45" />
      ))}
    </>
  );
}

/** Fishin' Bonanza art standing in for the matching symbol (the nautilus is drawn as the crab). The anglerfish has no picture yet. */
const PICTURES: Partial<Record<DeepCell, string>> = {
  SWORDFISH: "/casino/deep/symbols/turtle.webp",
  JELLYFISH: "/casino/deep/symbols/octopus.webp",
  SEAHORSE: "/casino/deep/symbols/ray.webp",
  NAUTILUS: "/casino/deep/symbols/crab.webp",
  ANCHOR: "/casino/deep/symbols/ace.webp",
  HELM: "/casino/deep/symbols/king.webp",
  COMPASS: "/casino/deep/symbols/queen.webp",
  BOTTLE: "/casino/deep/symbols/jack.webp",
  GLOWFISH: "/casino/deep/symbols/glowfish.webp",
  CLAM: "/casino/deep/symbols/scatter.webp",
};

const DRAWINGS: Record<DeepCell, (props: { id: string }) => React.ReactElement> = {
  SWORDFISH: Swordfish,
  JELLYFISH: Jellyfish,
  SEAHORSE: Seahorse,
  NAUTILUS: Nautilus,
  ANCHOR: Anchor,
  HELM: Helm,
  COMPASS: Compass,
  BOTTLE: Bottle,
  ANGLER: Angler,
  GLOWFISH: Glowfish,
  CLAM: Clam,
};

/** A symbol's picture, filling its box. */
export function DeepIcon({ cell, title }: { cell: DeepCell; title?: string }) {
  const picture = PICTURES[cell];
  const id = `deep${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const className = `deep-icon is-${cell.toLowerCase()}`;
  if (picture) {
    // eslint-disable-next-line @next/next/no-img-element -- a static picture from the art folder, already the size of a reel cell
    return <img src={picture} alt={title ?? ""} className={className} aria-hidden={title ? undefined : true} />;
  }
  const Drawing = DRAWINGS[cell];
  return (
    <svg viewBox="0 0 100 100" className={className} role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <Drawing id={id} />
    </svg>
  );
}
