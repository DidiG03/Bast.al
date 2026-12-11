"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { CANDY_NAMES, CandyIcon, candyArt } from "./candy-symbols";
import { HouseHistory, HousePage, RulesSheet, useHouseGame } from "./house-game";
import { useI18n } from "./i18n-provider";
import { PageLoading } from "./loading-spinner";
import { slotSound } from "./slot-sounds";

/** Sweet Bonanza 2500's background music, looped while the game is open. */
const MUSIC = "/casino/candy/music.m4a";
/** The sound of a winning combination bursting. */
const BURST_SOUND = "/casino/candy/burst.m4a";
/** The sound of candies landing: once as a new board drops in, and once as the gaps fill after a win. */
const LAND_SOUND = "/casino/candy/land.m4a";
/** The "You have won … free spins" card; the number goes on its pink bar. */
const FREE_SPINS_CARD = "/casino/candy/free-spins-card.webp";
import { useCasinoSession } from "./use-casino-session";
import { FullScreenIcon, useFullScreen } from "./use-full-screen";
import type { CandyCell, CandyMode, CandyPaying, CandyRecord, CandySpinResult, CandyState, CandyStep } from "../lib/api";
import { formatMoney } from "../lib/format";
import "@fontsource/lilita-one/400.css";

const COLUMNS = 6;
const ROWS = 5;
/**
 * How the candies move, ms. A fall of one row takes FALL_MS, of n rows FALL_MS × √n; landing takes LAND_MS more.
 * Columns start STAGGER_MS apart, and on a new spin each row up a little later than the one under it.
 */
const FALL_MS = 260;
const LAND_MS = 170;
const COLUMN_STAGGER_MS = 75;
const ROW_STAGGER_MS = 35;
/**
 * On a new spin, the new candies drop in one at a time, bottom first, this far apart, each from just above
 * the board, so they fall with gaps between them rather than as a solid stack.
 */
const DROP_GAP_MS = 185;
const CASCADE_STAGGER_MS = 28;
/** On a new spin, how long after a column's old candies start to fall out its new ones start to drop in: the board empties first. */
const FOLLOW_MS = 430;
/** In a tumble, how far behind the candies above that fall the new ones drop in. */
const REFILL_LAG_MS = 80;
/** The winners glowing with their pay shown, then bursting, then a beat after everything lands. */
const GLOW_MS = 900;
const BURST_MS = 320;
const AFTER_LANDING_MS = 160;
const MULTIPLIER_MS = 1100;
const BETWEEN_FREE_MS = 450;
/** Turbo (Space held): every pause this much shorter. */
const TURBO = 0.35;
const AUTO_COUNTS = [10, 25, 50, 100] as const;
/** What each way to play costs, in times the bet, if the API doesn't say. */
const COST: Record<CandyMode, number> = { NORMAL: 1, ANTE1: 2.5, ANTE2: 12, SPINS1: 20, SPINS2: 250, BUY: 100, SUPER1: 500, SUPER2: 1000 };
/** The Special Bets menu's options, in order: while one is on, every spin is played that way. */
type SpecialMode = "ANTE1" | "ANTE2" | "SPINS1" | "SPINS2";
const SPECIAL: SpecialMode[] = ["ANTE1", "ANTE2", "SPINS1", "SPINS2"];
/** How many times as often the ante bets give free spins, and the smallest super spins 2 multiplier, if the API doesn't say. */
const ANTE_CHANCE = { ANTE1: 6, ANTE2: 8 } as const;
const SPINS2_MIN = 25;
/** The Buy Feature menu's options, in order. */
type BoughtMode = "BUY" | "SUPER1" | "SUPER2";
const BOUGHT: BoughtMode[] = ["BUY", "SUPER1", "SUPER2"];
/** The smallest multiplier candy in each kind of super free spins, if the API doesn't say. */
const SUPER_MIN = { SUPER1: 20, SUPER2: 10 } as const;
const MAX_BUY_BET = 500;
/** A spin that wins this many times the bet or more gets a celebration, with the biggest title it reaches. */
const BIG_WINS = [
  { times: 100, title: "Sensational!" },
  { times: 50, title: "Superb!" },
  { times: 25, title: "Mega win!" },
  { times: 10, title: "Big win!" },
] as const;
/** How long a celebration stays up on its own, and how long a press-to-continue screen waits in autoplay or a skip. */
const CELEBRATE_MS = 4500;
const AUTO_CONTINUE_MS = 2600;

/**
 * The screens over the game: free spins won (press anywhere to go on), what the free spins won in all, and a
 * big win's celebration.
 */
type Celebration =
  | { kind: "free"; count: number; super: boolean }
  | { kind: "end"; amount: number; spins: number }
  | { kind: "big"; amount: number; title: string };

/**
 * A candy on the board: a piece with an id that stays the same while it's on the board, so when candies
 * under it burst it visibly falls from where it was to where it lands. Positions are column and row; rows
 * above the board are negative.
 */
type Piece = { id: number; cell: CandyCell; column: number; row: number; win: boolean };

const at = (column: number, row: number) => column * ROWS + row;

/** Where a piece is drawn: it is one cell big, so 100% moves it one cell. */
const place = (column: number, row: number, extra = "") => `translate(${column * 100}%, ${row * 100}%)${extra}`;

/** The pieces for a whole board, numbered on from `firstId`. */
function piecesOf(board: CandyCell[], firstId: number): Piece[] {
  return board.map((cell, index) => ({ id: firstId + index, cell, column: Math.floor(index / ROWS), row: index % ROWS, win: false }));
}

/** Easing that speeds up like a falling thing (ease-in quad), so pieces dropping together keep their spacing. */
const GRAVITY = "cubic-bezier(0.11, 0, 0.5, 0)";

/**
 * A piece falling from row `from` to row `to` in its column, then settling: a quick squash as it lands and a
 * small give back. The fall's time grows with the square root of the distance, as a real fall's does, so
 * pieces that start together fall at the same speed and never run into each other.
 */
function fall(column: number, from: number, to: number) {
  const fallMs = FALL_MS * Math.sqrt(to - from);
  const duration = fallMs + LAND_MS;
  const landed = fallMs / duration;
  const keyframes: Keyframe[] = [
    { transform: place(column, from), offset: 0, easing: GRAVITY },
    { transform: place(column, to, " scale(1.05, 0.9)"), offset: landed, easing: "ease-out" },
    { transform: place(column, to - 0.04, " scale(0.98, 1.03)"), offset: landed + (1 - landed) * 0.45, easing: "ease-in-out" },
    { transform: place(column, to), offset: 1 },
  ];
  return { keyframes, duration, fallMs };
}

const quietBoard = (): CandyCell[] => Array.from({ length: COLUMNS * ROWS }, (_, i) => (["PEACH", "GRAPE", "MINT", "LEMON", "ORANGE", "GEM", "MOON", "STAR", "HEART"] as CandyCell[])[(i * 7) % 9]);

/** The two curved arrows on the spin button, with broad arrow heads. */
/** A number counting up to `to` over `ms`: a big win's amount. */
function CountUp({ to }: { to: number }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (reduced) {
      setShown(to);
      return;
    }
    const ms = 1600;
    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const progress = Math.min(1, (now - start) / ms);
      // Fast at first, easing into the final amount.
      setShown(Math.round(to * (1 - (1 - progress) ** 3) * 100) / 100);
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [to]);
  return <>{formatMoney(shown)}</>;
}

/** Coins raining over a big win: where each one falls, how fast, and how it turns. Fixed, so they don't jump on a re-render. */
const COINS = Array.from({ length: 26 }, (_, i) => ({
  left: (i * 37) % 100,
  delay: ((i * 53) % 100) / 60,
  duration: 1.6 + ((i * 29) % 10) / 10,
  size: 1.6 + ((i * 17) % 10) / 8,
  spin: i % 2 ? 1 : -1,
}));

/** A star's outline: `points` tips, `outer` and `inner` radii, centred on (cx, cy). */
function starPath(cx: number, cy: number, outer: number, inner: number, points = 5): string {
  const corners = Array.from({ length: points * 2 }, (_, i) => {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (i * Math.PI) / points;
    return `${(cx + radius * Math.cos(angle)).toFixed(2)},${(cy + radius * Math.sin(angle)).toFixed(2)}`;
  });
  return `M${corners.join("L")}Z`;
}

/** The big win's letters: each one the next of these candy colours. */
const LETTER_COLOURS = ["#ff6fbf", "#2ad4ff", "#b8ec2c", "#ff4766", "#c77dff", "#ffb22e"];

/** Little pink stars twinkling around a big win: where (% of the area), how big (rem), and when. */
const SPARKLES = [
  { x: 12, y: 30, size: 1.6, delay: 0 },
  { x: 18, y: 46, size: 2.2, delay: 0.5 },
  { x: 80, y: 24, size: 1.4, delay: 0.3 },
  { x: 84, y: 42, size: 2.4, delay: 0.9 },
  { x: 8, y: 66, size: 1.2, delay: 1.2 },
  { x: 90, y: 68, size: 1.3, delay: 0.7 },
  { x: 30, y: 14, size: 1, delay: 1.5 },
  { x: 70, y: 12, size: 1.1, delay: 0.2 },
];

const GOLD_STAR = starPath(50, 53, 45, 25);
const GOLD_STAR_SHINE = starPath(50, 53, 30, 17);

/** A shiny gold star with a rounded, glossy look; the three over a big win pop in one after another. */
function GoldStar() {
  return (
    <svg viewBox="0 0 100 100" className="candy-gold-star">
      <path d={GOLD_STAR} fill="url(#candy-star-gold)" stroke="#e07a00" strokeWidth="9" strokeLinejoin="round" paintOrder="stroke" />
      <path d={GOLD_STAR_SHINE} fill="url(#candy-star-shine)" opacity="0.85" />
      <ellipse cx="38" cy="36" rx="8" ry="5" fill="#fff" opacity="0.7" transform="rotate(-30 38 36)" />
    </svg>
  );
}

/** Candy splashing off an end of the amount's bar: a blob with arms and loose drops. */
function Splash({ side }: { side: "left" | "right" }) {
  return (
    <svg viewBox="0 0 80 90" className={`candy-big-splash is-${side}`} aria-hidden="true">
      <g fill="url(#candy-splash-pink)">
        <ellipse cx="62" cy="45" rx="22" ry="30" />
        <ellipse cx="34" cy="26" rx="22" ry="8" transform="rotate(-28 34 26)" />
        <ellipse cx="30" cy="48" rx="24" ry="7" />
        <ellipse cx="36" cy="68" rx="20" ry="7" transform="rotate(26 36 68)" />
        <circle cx="10" cy="14" r="6" />
        <circle cx="6" cy="44" r="5" />
        <circle cx="12" cy="80" r="6" />
        <circle cx="22" cy="6" r="3.5" />
      </g>
      <ellipse cx="58" cy="30" rx="10" ry="5" fill="#fff" opacity="0.45" />
    </svg>
  );
}

/** The gradients the big win's stars and splashes are painted with, defined once. */
function BigWinPaints() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
      <defs>
        <linearGradient id="candy-star-gold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff7a8" />
          <stop offset="0.45" stopColor="#ffd21a" />
          <stop offset="1" stopColor="#f28a00" />
        </linearGradient>
        <radialGradient id="candy-star-shine" cx="0.4" cy="0.35" r="0.7">
          <stop offset="0" stopColor="#fffbe0" />
          <stop offset="1" stopColor="#ffd84a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="candy-splash-pink" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ff7fe0" />
          <stop offset="0.55" stopColor="#f02cc0" />
          <stop offset="1" stopColor="#b80f92" />
        </linearGradient>
      </defs>
    </svg>
  );
}

/**
 * The candies that fly out from behind the free spins card: which, where they end up (from the card's middle, in cqi:
 * the card is 100 wide and 68 high), how far they turn, and when they set off. They stop peeking out past its edges.
 */
const CARD_CANDIES = [
  { cell: "ORANGE", x: -44, y: -32, turn: -18, delay: 0 },
  { cell: "MOON", x: -50, y: -4, turn: 14, delay: 0.08 },
  { cell: "GRAPE", x: -50, y: 20, turn: -10, delay: 0.16 },
  { cell: "STAR", x: -36, y: 34, turn: 12, delay: 0.24 },
  { cell: "LEMON", x: -10, y: 35, turn: -16, delay: 0.32 },
  { cell: "MINT", x: 18, y: 35, turn: 10, delay: 0.4 },
  { cell: "LOLLIPOP", x: 42, y: 32, turn: 16, delay: 0.48 },
  { cell: "PEACH", x: 50, y: 8, turn: -12, delay: 0.56 },
  { cell: "GEM", x: 48, y: -22, turn: 18, delay: 0.64 },
  { cell: "HEART", x: 28, y: -35, turn: -14, delay: 0.72 },
] as const;

/** The screens over the game: free spins won, what they won in all, and a big win. A press anywhere goes on. */
function CandyCelebration({ screen, onPress }: { screen: Celebration; onPress: () => void }) {
  const { t } = useI18n();
  return (
    <div className={`candy-celebrate is-${screen.kind}`} role="dialog" aria-modal="true" aria-live="assertive" onClick={onPress}>
      {screen.kind === "big" ? (
        <>
          <BigWinPaints />
          <div className="candy-coins" aria-hidden="true">
            {COINS.map((coin, i) => (
              <span
                key={i}
                className="candy-coin"
                style={{ left: `${coin.left}%`, width: `${coin.size}rem`, animationDelay: `${coin.delay}s`, animationDuration: `${coin.duration}s`, "--turn": coin.spin } as CSSProperties}
              />
            ))}
          </div>
          <div className="candy-big">
            <div className="candy-big-burst" aria-hidden="true" />
            <div className="candy-big-sparkles" aria-hidden="true">
              {SPARKLES.map((sparkle, i) => (
                <svg key={i} viewBox="0 0 24 24" style={{ left: `${sparkle.x}%`, top: `${sparkle.y}%`, width: `${sparkle.size}rem`, animationDelay: `${sparkle.delay}s` }}>
                  <path d={starPath(12, 12, 11, 5)} />
                </svg>
              ))}
            </div>
            <div className="candy-big-stars" aria-hidden="true">
              <GoldStar />
              <GoldStar />
              <GoldStar />
            </div>
            <h2 className="candy-big-title" aria-label={screen.title}>
              {/* The red sticker behind the letters, then the letters, each its own candy colour. Words wrap alike in both. */}
              <span className="candy-big-plate" aria-hidden="true">
                {screen.title.split(" ").map((word, w) => (
                  <span key={w} className="candy-big-word">
                    {word}
                  </span>
                ))}
              </span>
              <span className="candy-big-letters" aria-hidden="true">
                {screen.title.split(" ").map((word, w, words) => {
                  const first = words.slice(0, w).join("").length;
                  return (
                    <span key={w} className="candy-big-word">
                      {Array.from(word).map((letter, i) => (
                        <span key={i} style={{ "--candy": LETTER_COLOURS[(first + i) % LETTER_COLOURS.length] } as CSSProperties}>
                          {letter}
                        </span>
                      ))}
                    </span>
                  );
                })}
              </span>
            </h2>
            <p className="candy-big-amount">
              <Splash side="left" />
              <span className="candy-big-pill">
                <CountUp to={screen.amount} />
              </span>
              <Splash side="right" />
            </p>
          </div>
        </>
      ) : screen.kind === "free" ? (
        // Free spins won: the card artwork, with the number of spins on its pink bar (and "Super" above, for super free spins).
        <div className="candy-free-card">
          <div className="candy-free-card-candies" aria-hidden="true">
            {CARD_CANDIES.map((candy) => (
              // Each one a shooting star: the candy, with a glowing tail behind it pointing back along its path.
              <span
                key={candy.cell}
                className="candy-shot"
                style={
                  {
                    "--x": `${candy.x}cqi`,
                    "--y": `${candy.y}cqi`,
                    "--turn": `${candy.turn}deg`,
                    "--angle": `${(Math.atan2(candy.y, candy.x) * 180) / Math.PI}deg`,
                    "--delay": `${0.3 + candy.delay}s`,
                  } as CSSProperties
                }
              >
                <span className="candy-shot-tail" />
                <img src={candyArt(candy.cell)} alt="" draggable={false} />
              </span>
            ))}
          </div>
          <img src={FREE_SPINS_CARD} alt="" draggable={false} />
          <span className="candy-free-card-congrats" aria-hidden="true">
            {t("Congratulations")}
          </span>
          {screen.super ? (
            <span className="candy-free-card-super" aria-hidden="true">
              {t("Super")}
            </span>
          ) : null}
          <span className="candy-free-card-count" aria-hidden="true">
            {screen.count}
          </span>
          <p className="sr-only">
            {t("Congratulations")}! {t("You have won")} {screen.count} {screen.super ? t("Super free spins") : t("Free spins")}. {t("Press anywhere to continue")}
          </p>
        </div>
      ) : (
        <div className="candy-congrats">
          <span className="candy-congrats-star is-a" aria-hidden="true">★</span>
          <span className="candy-congrats-star is-b" aria-hidden="true">★</span>
          <span className="candy-congrats-star is-c" aria-hidden="true">★</span>
          <span className="candy-congrats-star is-d" aria-hidden="true">★</span>
          <h2>{t("Congratulations")}</h2>
          <p className="candy-congrats-line">{t("You have won")}</p>
          <p className="candy-splash">{formatMoney(screen.amount)}</p>
          <p className="candy-congrats-line">{t("In {count} free spins", { count: screen.spins })}</p>
          <p className="candy-congrats-press">{t("Press anywhere to continue")}</p>
        </div>
      )}
    </div>
  );
}

/** +, − or ×, drawn rather than typed so it sits dead centre in its round button (a font's glyphs don't). */
function Mark({ kind }: { kind: "plus" | "minus" | "close" }) {
  return (
    <svg className="candy-mark" viewBox="0 0 24 24" aria-hidden="true">
      {kind === "close" ? <path d="M6 6l12 12M18 6L6 18" /> : <path d={kind === "plus" ? "M4 12h16M12 4v16" : "M4 12h16"} />}
    </svg>
  );
}

function SpinArrows() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className="candy-spin-arrows">
      <path d="M8.5 21A16 16 0 0 1 35 12.5" fill="none" stroke="currentColor" strokeWidth="5.5" />
      <path d="M31 4.5 43 15.5 27.5 19.5Z" fill="currentColor" />
      <path d="M39.5 27A16 16 0 0 1 13 35.5" fill="none" stroke="currentColor" strokeWidth="5.5" />
      <path d="M17 43.5 5 32.5 20.5 28.5Z" fill="currentColor" />
    </svg>
  );
}

/** A thin minus or plus for the bet keys. */
function StepGlyph({ plus }: { plus?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="candy-step-glyph">
      <path d={plus ? "M4 12h16M12 4v16" : "M4 12h16"} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

/** Stars over a special-bet option, matching the candy cabinet look. */
function SpecialStars({ count, gold = false }: { count: number; gold?: boolean }) {
  if (count <= 0) return null;
  return (
    <span className={`candy-special-stars${gold ? " is-gold" : ""}`} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <span key={i}>★</span>
      ))}
    </span>
  );
}

/** Sweet Bonanza 2500 for a Player: 8 or more of a candy anywhere pay, winners burst and new candies tumble in. */
export function CandyGame() {
  useCasinoSession("candy", "Sweet Bonanza 2500");
  const { t, tn } = useI18n();
  const g = useHouseGame<CandyState>("/casino/candy");
  const { ref: cabinet, mode: fullScreen, toggle: toggleFullScreen } = useFullScreen<HTMLElement>();
  const [pieces, setPieces] = useState<Piece[]>(() => piecesOf(quietBoard(), 0));
  /** The pay of each win while its candies glow, shown over the middle of them. */
  const [pays, setPays] = useState<{ id: number; x: number; y: number; text: string }[]>([]);
  const [message, setMessage] = useState<{ text: string; tone?: "win" | "big" | "free" } | null>(null);
  const [roundWin, setRoundWin] = useState(0);
  /** During free spins: how many are left, what they've won, and (super free spins 2) the total multiplier so far. */
  const [free, setFree] = useState<{ left: number; won: number; total?: number } | null>(null);
  /** The screen over the game, if one is up, and what closes it (a press anywhere, or its timer). */
  const [celebrate, setCelebrate] = useState<Celebration | null>(null);
  const pressRef = useRef<(() => void) | null>(null);
  /** This spin's wins so far (newest last), for the win tray, and what its tumbles have won, for the headline. */
  const [tumbles, setTumbles] = useState<{ id: number; symbol: CandyPaying; count: number; pay: number }[]>([]);
  const [tumbleWin, setTumbleWin] = useState(0);
  const [multiplier, setMultiplier] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [rules, setRules] = useState(false);
  const [autoLeft, setAutoLeft] = useState(0);
  const [autoMenu, setAutoMenu] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [turbo, setTurbo] = useState(false);
  /** The special bet that's on, if any: every spin is played (and costs) that way. */
  const [special, setSpecial] = useState<SpecialMode | null>(null);
  /** The menus: closed, the Special Bet's, Buy Feature's, or a purchase to confirm. */
  const [buying, setBuying] = useState<null | "special" | "features" | BoughtMode>(null);
  const skip = useRef(false);
  const alive = useRef(true);
  const nextId = useRef(1000);
  const piecesRef = useRef(pieces);
  /** Each piece's element, by id, to move it. */
  const nodes = useRef(new Map<number, HTMLElement>());
  /** The moves under way, so a skip can finish them all at once. */
  const running = useRef(new Set<Animation>());
  /** Whoever is waiting for the board to be drawn after a change. */
  const drawn = useRef<(() => void)[]>([]);
  const reducedMotion = useRef(false);
  const autoRef = useRef(0);
  autoRef.current = autoLeft;
  /** Space held down: spins follow one another at turbo speed until it's let go. */
  const held = useRef(false);
  const speed = useRef(1);

  useEffect(() => {
    alive.current = true;
    setSoundOn(slotSound.on);
    // The game's music: it starts as the game opens (or on the first tap, if the browser holds it back) and stops when they leave.
    slotSound.startMusic(MUSIC);
    slotSound.preload(BURST_SOUND);
    slotSound.preload(LAND_SOUND);
    // The free spins card, fetched now so it's there the moment free spins are won.
    new Image().src = FREE_SPINS_CARD;
    reducedMotion.current = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    return () => {
      alive.current = false;
      slotSound.stopMusic();
      pressRef.current?.();
    };
  }, []);

  /** Waits (shorter in turbo), unless the Player asked to skip to the end or the page is hidden. */
  const wait = useCallback((ms: number) => (skip.current || document.hidden ? Promise.resolve() : new Promise<void>((resolve) => window.setTimeout(resolve, ms * speed.current))), []);

  /**
   * Puts a screen over the game until the Player presses anywhere (or the spin button, or Space). In autoplay or
   * after a skip it goes on by itself; a celebration always does, after `autoMs`.
   */
  const announce = useCallback((next: Celebration, autoMs?: number) => {
    if (!alive.current || document.hidden) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let timer = 0;
      const done = () => {
        window.clearTimeout(timer);
        if (pressRef.current === done) pressRef.current = null;
        if (alive.current) setCelebrate(null);
        resolve();
      };
      pressRef.current = done;
      setCelebrate(next);
      const auto = skip.current ? 1200 : autoMs ?? (autoRef.current > 0 ? AUTO_CONTINUE_MS : null);
      if (auto !== null) timer = window.setTimeout(done, auto * speed.current);
    });
  }, []);

  // Once a change to the board is on screen (and before it's painted), whoever waited for it carries on.
  useLayoutEffect(() => {
    const waiting = drawn.current;
    drawn.current = [];
    for (const resolve of waiting) resolve();
  }, [pieces]);

  /** Puts these pieces on the board and resolves once they're drawn, so they can be moved before anyone sees them. */
  const draw = useCallback(
    (next: Piece[]) =>
      new Promise<void>((resolve) => {
        piecesRef.current = next;
        drawn.current.push(resolve);
        setPieces(next);
      }),
    [],
  );

  /** Moves a piece (shorter in turbo); nothing moves when skipping, with the page hidden, or for reduced motion. */
  const move = useCallback((id: number, keyframes: Keyframe[], options: { duration: number; delay?: number; fill?: FillMode }): Animation | null => {
    const node = nodes.current.get(id);
    if (!node || skip.current || document.hidden || reducedMotion.current || typeof node.animate !== "function") return null;
    const animation = node.animate(keyframes, { ...options, duration: options.duration * speed.current, delay: (options.delay ?? 0) * speed.current });
    running.current.add(animation);
    const done = () => running.current.delete(animation);
    animation.finished.then(done, done);
    return animation;
  }, []);

  /** Resolves once all of these moves are over (or were cut short). */
  const landedAll = (animations: (Animation | null)[]) =>
    Promise.all(animations.map((animation) => animation?.finished.then(() => undefined, () => undefined))).then(() => undefined);

  /** A second press: every move under way jumps to its end. */
  const finishMoves = useCallback(() => {
    for (const animation of Array.from(running.current)) {
      try {
        animation.finish();
      } catch {
        animation.cancel();
      }
    }
  }, []);

  /**
   * The landing sound, as the first of these falling candies hits the board (`impact`: ms after the fall starts,
   * unscaled). Not when nothing moves, nor once the Player has skipped to the end.
   */
  const landingSound = useCallback((drops: { animation: Animation | null; impact: number }[]) => {
    const impacts = drops.filter((drop) => drop.animation).map((drop) => drop.impact);
    if (impacts.length === 0) return;
    window.setTimeout(() => {
      if (!skip.current && alive.current && !document.hidden) slotSound.sample(LAND_SOUND);
    }, Math.min(...impacts) * speed.current);
  }, []);

  /** A new spin: the candies on the board fall out of the bottom and the new board drops in from above, column by column. */
  const dropIn = useCallback(
    async (board: CandyCell[]) => {
      const leaving = piecesRef.current.map((piece) => ({ ...piece, win: false }));
      const arriving = piecesOf(board, nextId.current);
      nextId.current += board.length;
      await draw([...leaving, ...arriving]);
      const moves: (Animation | null)[] = [];
      // Bottom row first, then each row above a little later; each column a little after the one before.
      const delayOf = (piece: Piece) => piece.column * COLUMN_STAGGER_MS + (ROWS - 1 - piece.row) * ROW_STAGGER_MS;
      for (const piece of leaving) {
        const out = ROWS + 0.2;
        moves.push(
          move(piece.id, [{ transform: place(piece.column, piece.row), easing: GRAVITY }, { transform: place(piece.column, piece.row + out) }], {
            duration: FALL_MS * Math.sqrt(out),
            delay: delayOf(piece),
            fill: "forwards",
          }),
        );
      }
      const drops: { animation: Animation | null; impact: number }[] = [];
      for (const piece of arriving) {
        // Each new candy drops on its own from just above the board, the bottom one first and each one
        // above it a beat later. The lower ones are always ahead and falling faster, so the gaps only grow.
        const { keyframes, duration, fallMs } = fall(piece.column, -1, piece.row);
        const delay = FOLLOW_MS + piece.column * COLUMN_STAGGER_MS + (ROWS - 1 - piece.row) * DROP_GAP_MS;
        const animation = move(piece.id, keyframes, { duration, delay, fill: "backwards" });
        moves.push(animation);
        drops.push({ animation, impact: delay + fallMs });
      }
      landingSound(drops);
      await landedAll(moves);
      await draw(arriving);
    },
    [draw, move, landingSound],
  );

  /**
   * A tumble: the winners burst, the candies above them fall straight down their own column into the gaps, in the
   * same order, and new candies drop in from a stack above the column to fill what's left.
   */
  const tumble = useCallback(
    async (winning: Set<number>, next: CandyCell[]) => {
      const current = piecesRef.current;
      // The pop: a quick swell, then gone. The rest stay where they are meanwhile.
      slotSound.sample(BURST_SOUND);
      const pops = current
        .filter((piece) => winning.has(at(piece.column, piece.row)))
        .map((piece) =>
          move(
            piece.id,
            [
              { transform: place(piece.column, piece.row), opacity: 1 },
              { transform: place(piece.column, piece.row, " scale(1.2)"), opacity: 1, offset: 0.35 },
              { transform: place(piece.column, piece.row, " scale(0.15)"), opacity: 0 },
            ],
            { duration: BURST_MS, fill: "forwards" },
          ),
        );
      await landedAll(pops);
      if (!alive.current) return;
      setPays([]);
      const after: Piece[] = [];
      const moves: { id: number; column: number; from: number; to: number; delay: number }[] = [];
      for (let column = 0; column < COLUMNS; column++) {
        const staying = current.filter((piece) => piece.column === column && !winning.has(at(column, piece.row))).sort((a, b) => a.row - b.row);
        const fresh = ROWS - staying.length;
        const delay = column * CASCADE_STAGGER_MS;
        staying.forEach((piece, index) => {
          const row = fresh + index;
          after.push({ ...piece, row, cell: next[at(column, row)], win: false });
          if (row !== piece.row) moves.push({ id: piece.id, column, from: piece.row, to: row, delay });
        });
        for (let row = 0; row < fresh; row++) {
          const id = nextId.current++;
          after.push({ id, cell: next[at(column, row)], column, row, win: false });
          // Stacked above the column in the order they'll land, the lowest just over the top edge.
          moves.push({ id, column, from: row - fresh, to: row, delay: delay + REFILL_LAG_MS });
        }
      }
      await draw(after.sort((a, b) => a.id - b.id));
      const drops = moves.map((m) => {
        const { keyframes, duration, fallMs } = fall(m.column, m.from, m.to);
        return { animation: move(m.id, keyframes, { duration, delay: m.delay, fill: "backwards" }), impact: m.delay + fallMs };
      });
      landingSound(drops);
      await landedAll(drops.map((drop) => drop.animation));
    },
    [draw, move, landingSound],
  );

  /** Plays a round back from what the API sent: every spin, every tumble, and the screens between. */
  const playBack = useCallback(
    async (result: CandySpinResult) => {
      const bet = result.bet;
      const money = (times: number) => Math.round(times * bet * 100) / 100;
      let total = 0;
      let freeLeft = result.round.bought ?? 0;
      let freePlayed = 0;
      let freeWon = 0;
      let winId = 0;
      const spins = result.round.spins;
      const mode = result.round.mode;
      const progressive = mode === "SUPER2";
      /** The lollipops that gave free spins light up, then the screen says how many. */
      const freeSpinsWon = async (count: number, superSpins: boolean) => {
        if (piecesRef.current.some((piece) => piece.cell === "LOLLIPOP")) {
          await draw(piecesRef.current.map((piece) => ({ ...piece, win: piece.cell === "LOLLIPOP" })));
          slotSound.win(true);
          await wait(1500);
          await draw(piecesRef.current.map((piece) => ({ ...piece, win: false })));
        }
        await announce({ kind: "free", count, super: superSpins });
      };
      if (freeLeft > 0) {
        // Bought: a spin lands the lollipops that give them (only a picture, it pays nothing), then the free spins.
        if (result.round.intro) {
          slotSound.spinStart();
          await dropIn(result.round.intro);
          await wait(AFTER_LANDING_MS);
        }
        await freeSpinsWon(freeLeft, mode !== "BUY");
        setFree({ left: freeLeft, won: 0, ...(progressive ? { total: 0 } : {}) });
      }
      for (let s = 0; s < spins.length && alive.current; s++) {
        const spin = spins[s];
        if (spin.free) {
          freeLeft -= 1;
          freePlayed += 1;
          setFree((current) => ({ ...current, left: Math.max(0, freeLeft), won: current?.won ?? 0 }));
          await wait(BETWEEN_FREE_MS);
        }
        setMultiplier(null);
        setMessage(null);
        setTumbles([]);
        setTumbleWin(0);
        slotSound.spinStart();
        await dropIn(spin.steps[0].board);
        let spinWin = 0;
        for (let i = 0; i < spin.steps.length && alive.current; i++) {
          const step = spin.steps[i];
          if (step.wins.length === 0) break;
          await wait(AFTER_LANDING_MS);
          const winning = new Set(step.wins.flatMap((win) => win.cells));
          await draw(piecesRef.current.map((piece) => ({ ...piece, win: winning.has(at(piece.column, piece.row)) })));
          setPays(
            step.wins.map((win, index) => {
              const columns = win.cells.map((cell) => Math.floor(cell / ROWS));
              const rows = win.cells.map((cell) => cell % ROWS);
              const mean = (list: number[]) => list.reduce((sum, n) => sum + n, 0) / list.length;
              return { id: nextId.current + index, x: ((mean(columns) + 0.5) / COLUMNS) * 100, y: ((mean(rows) + 0.5) / ROWS) * 100, text: formatMoney(win.pay * bet) };
            }),
          );
          const stepPay = step.wins.reduce((sum, win) => sum + win.pay, 0);
          spinWin += stepPay;
          setTumbles((list) => [...list, ...step.wins.map((win) => ({ id: winId++, symbol: win.symbol, count: win.count, pay: money(win.pay) }))].slice(-3));
          setTumbleWin(money(spinWin));
          setMessage({ text: step.wins.map((win) => `${win.count} × ${t(CANDY_NAMES[win.symbol])}: ${formatMoney(win.pay * bet)}`).join(" · "), tone: "win" });
          setRoundWin(Math.round((total + spinWin * bet) * 100) / 100);
          slotSound.win(stepPay >= 5);
          await wait(GLOW_MS);
          await tumble(winning, spin.steps[i + 1].board);
        }
        // Super free spins 2: this spin's multipliers (if it won) join the total that stays.
        if (spin.total !== undefined) {
          const total = spin.total;
          setFree((current) => (current ? { ...current, total } : current));
        }
        // A free spin or a super spin that won: the multipliers on the board add up (or, in super free spins 2, the total does).
        if (spin.multiplier > 1 && spin.tumbleWin > 0) {
          setMultiplier(spin.multiplier);
          setTumbleWin(money(spin.tumbleWin * spin.multiplier));
          setMessage({ text: t("{win} × {multiplier} = {total}", { win: formatMoney(spin.tumbleWin * bet), multiplier: spin.multiplier, total: formatMoney(spin.tumbleWin * spin.multiplier * bet) }), tone: "big" });
          slotSound.win(true);
          await wait(MULTIPLIER_MS);
        }
        if (spin.scatterPay > 0) {
          setMessage({ text: t("{count} lollipops: {amount}", { count: spin.scatters, amount: formatMoney(spin.scatterPay * bet) }), tone: "win" });
          await wait(GLOW_MS);
        }
        total = Math.round((total + spin.win * bet) * 100) / 100;
        setRoundWin(total);
        if (spin.free) {
          freeWon = Math.round((freeWon + spin.win * bet) * 100) / 100;
          setFree((current) => (current ? { ...current, won: freeWon } : current));
        }
        // A big win: the celebration, then on.
        const big = BIG_WINS.find((tier) => spin.win >= tier.times);
        if (big && alive.current) {
          slotSound.win(true);
          await announce({ kind: "big", amount: money(spin.win), title: t(big.title) }, CELEBRATE_MS);
        }
        if (spin.freeSpinsWon > 0) {
          freeLeft += spin.freeSpinsWon;
          if (spin.free) {
            // More in free spins: said in the bar, and the count goes up.
            setFree((current) => ({ ...current, left: freeLeft, won: current?.won ?? 0 }));
            setMessage({ text: t("+{count} free spins!", { count: spin.freeSpinsWon }), tone: "free" });
            slotSound.win(true);
            await wait(1400);
          } else {
            await freeSpinsWon(spin.freeSpinsWon, mode === "ANTE2");
            setFree({ left: freeLeft, won: 0 });
          }
        }
      }
      setTumbleWin(0);
      // The free spins are over: what they won in all.
      if (freePlayed > 0 && alive.current) await announce({ kind: "end", amount: freeWon, spins: freePlayed });
      setMultiplier(null);
      setFree(null);
      const won = result.win;
      setRoundWin(won);
      if (won > 0) {
        const times = Math.round((won / bet) * 100) / 100;
        setMessage({ text: result.round.capped ? t("Top win! {amount}", { amount: formatMoney(won) }) : times >= 20 ? t("Big win! {amount} ({times}×)", { amount: formatMoney(won), times }) : t("You won {amount}", { amount: formatMoney(won) }), tone: times >= 20 ? "big" : "win" });
      } else setMessage(null);
    },
    [t, wait, draw, dropIn, tumble, announce],
  );

  const costTable = g.state?.game.cost ?? COST;
  const costOf = useCallback((mode: CandyMode) => Math.round(g.stake * 100 * costTable[mode]) / 100, [g.stake, costTable]);
  const spinMode: CandyMode = special ?? "NORMAL";
  const maxBuyBet = g.state?.game.maxBuyBet ?? MAX_BUY_BET;
  /** The purchases and the special bets that cost 10 times the bet or more: only at bets up to maxBuyBet. */
  const limited = (mode: CandyMode) => costTable[mode] >= 10;
  /** Why a spin can't be played now: the bet over the max, a costly special bet over its bet limit, or the cost over the balance. */
  const problem =
    g.stakeProblem ??
    (special && limited(special) && g.stake > maxBuyBet
      ? t("This special bet can be played at a bet of up to {amount}.", { amount: formatMoney(maxBuyBet) })
      : g.state && costOf(spinMode) > g.balance + 1e-9
        ? t("Your balance is too low for this stake.")
        : null);

  const play = useCallback(async (mode: CandyMode) => {
    if (!g.state) return;
    if (pressRef.current) {
      // A screen is up (free spins won, a big win): the press goes on from it.
      pressRef.current();
      return;
    }
    if (playing) {
      // A second press while it plays: straight to the end.
      skip.current = true;
      finishMoves();
      return;
    }
    if (mode === spinMode ? problem : costOf(mode) > g.balance + 1e-9) return;
    skip.current = false;
    setAutoMenu(false);
    setPlaying(true);
    g.setBusy(true);
    slotSound.unlock();
    setMessage(null);
    setRoundWin(0);
    const bet = g.stake;
    const cost = costOf(mode);
    const response = await g.send<CandySpinResult>("spin", { bet, mode });
    if (!response) {
      setPlaying(false);
      g.setBusy(false);
      setAutoLeft(0);
      held.current = false;
      return;
    }
    const paid = response.cost ?? cost;
    g.setBalance(Math.round((g.balance - paid) * 100) / 100);
    await playBack(response);
    if (!alive.current) return;
    g.setBalance(response.balance);
    g.tally(paid, response.win);
    g.setState((current) =>
      current
        ? { ...current, balance: response.balance, recent: [{ id: response.id, bet: paid, win: response.win, round: { game: "candy" as const, win: response.round.win, freeSpins: response.round.freeSpins, capped: response.round.capped, mode, bet }, createdAt: new Date().toISOString() }, ...current.recent].slice(0, 20) }
        : current,
    );
    skip.current = false;
    setPlaying(false);
    g.setBusy(false);
  }, [g, playBack, playing, spinMode, problem, costOf, finishMoves]);

  const spin = useCallback(() => play(spinMode), [play, spinMode]);

  // Autoplay, and Space held down: the next spin once one ends.
  useEffect(() => {
    if (playing || !g.state) return;
    if (autoLeft <= 0 && !held.current) return;
    if (problem) {
      setAutoLeft(0);
      held.current = false;
      return;
    }
    const timer = window.setTimeout(
      () => {
        if (autoRef.current > 0) setAutoLeft((left) => left - 1);
        else if (!held.current) return;
        void spin();
      },
      held.current ? 120 : 500,
    );
    return () => window.clearTimeout(timer);
  }, [playing, autoLeft, g.state, problem, spin, turbo]);

  // Space: a press spins (or skips to the end); held down, it keeps spinning in turbo until it's let go.
  useEffect(() => {
    const typing = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      return !!el && ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
    };
    const down = (event: KeyboardEvent) => {
      if (event.code !== "Space" || typing(event.target)) return;
      event.preventDefault();
      if (event.repeat) {
        if (!held.current) {
          held.current = true;
          speed.current = TURBO;
          setTurbo(true);
        }
        return;
      }
      void spin();
    };
    const up = (event: KeyboardEvent) => {
      if (event.code !== "Space") return;
      held.current = false;
      speed.current = 1;
      setTurbo(false);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [spin]);

  const state = g.state;
  const payRows = useMemo(() => (state ? state.game.paying.map((symbol) => [symbol, state.game.pays[symbol]] as [CandyPaying, [number, number, number]]) : []), [state]);
  const allowed = useMemo(() => (state ? state.game.bets.filter((value) => value <= state.tableMax) : []), [state]);

  if (!state) return <PageLoading label="Loading the Casino" />;
  const stakeIndex = allowed.indexOf(g.stake);
  const stepStake = (by: number) => {
    const next = allowed[stakeIndex + by];
    if (next === undefined || playing || autoLeft > 0) return;
    g.setStake(next);
    slotSound.click();
  };
  const hint = turbo ? t("Turbo spin") : t("Hold Space for turbo spin");
  const buyNote = g.stake > maxBuyBet ? t("Bets up to {amount}", { amount: formatMoney(maxBuyBet) }) : null;
  const canSpecial = !playing && autoLeft === 0 && !free;
  const openSpecial = () => {
    if (!canSpecial) return;
    setBuying("special");
    slotSound.click();
  };
  const openFeatures = () => {
    if (!canSpecial) return;
    setBuying("features");
    slotSound.click();
  };
  const overLimit = g.stake > maxBuyBet;
  const anteChance = state.game.anteChance ?? ANTE_CHANCE;
  const specials = {
    ANTE1: { stars: 0, name: t("Ante bet 1"), blurb: t("About {times}× the chance of free spins", { times: anteChance.ANTE1 }) },
    ANTE2: { stars: 2, name: t("Ante bet 2"), blurb: t("About {times}× the chance of super free spins with minimum {min}× multiplier", { times: anteChance.ANTE2, min: state.game.super1Multipliers?.[0] ?? SUPER_MIN.SUPER1 }) },
    SPINS1: { stars: 3, name: t("Super spins 1"), blurb: t("1 multiplier guaranteed to hit every spin") },
    SPINS2: { stars: 4, name: t("Super spins 2"), blurb: t("1 multiplier guaranteed to hit every spin with minimum {min}×", { min: state.game.spins2Multipliers?.[0] ?? SPINS2_MIN }) },
  } satisfies Record<SpecialMode, { stars: number; name: string; blurb: string }>;
  const superMin = (mode: "SUPER1" | "SUPER2") => (mode === "SUPER1" ? state.game.super1Multipliers : state.game.super2Multipliers)?.[0] ?? SUPER_MIN[mode];
  const bought = {
    BUY: { stars: 0, name: t("Free spins"), blurb: t("Standard free spins") },
    SUPER1: { stars: 2, name: t("Super free spins 1"), blurb: t("Minimum multiplier {min}×", { min: superMin("SUPER1") }) },
    SUPER2: { stars: 3, name: t("Super free spins 2"), blurb: t("Minimum multiplier {min}× and progressive total multiplier", { min: superMin("SUPER2") }) },
  } satisfies Record<BoughtMode, { stars: number; name: string; blurb: string }>;
  const baseBet = (
    <div className="candy-special-base">
      <span>{t("Base bet")}</span>
      <div className="candy-special-base-row">
        <button type="button" className="candy-special-step" onClick={() => stepStake(-1)} disabled={stakeIndex <= 0} aria-label={t("Lower the bet")}>
          <Mark kind="minus" />
        </button>
        <strong>{formatMoney(g.stake)}</strong>
        <button type="button" className="candy-special-step" onClick={() => stepStake(1)} disabled={stakeIndex >= allowed.length - 1} aria-label={t("Raise the bet")}>
          <Mark kind="plus" />
        </button>
      </div>
    </div>
  );

  return (
    <HousePage
      title="Sweet Bonanza 2500"
      intro={t("8 or more of a candy anywhere pay. Winners burst and new candies tumble in.")}
      closed={state.closed}
      onRules={() => setRules(true)}
      cabinet={
        <section ref={cabinet} className={`candy-cabinet${fullScreen !== "off" ? " is-full" : ""}${free ? " is-free" : ""}`} aria-label="Sweet Bonanza 2500">
          <header className="candy-top">
            <Link className="candy-round-key candy-exit" href="/dashboard/casino" aria-label={t("Leave the game")}>
              ‹
            </Link>
            {tumbleWin > 0 ? (
              <p className="candy-headline is-tumble" aria-live="polite">
                <span>{t("Tumble win")}</span> <strong>{formatMoney(tumbleWin)}</strong>
              </p>
            ) : (
              <p className="candy-headline">{t("Win up to {times}× bet", { times: state.game.maxWin.toLocaleString() })}</p>
            )}
          </header>

          <div className="candy-middle">
            {/* Beside the board on a wide screen: Buy Feature, Special Bet, and the win or the free spins. */}
            <aside className="candy-side">
              {free ? (
                <div className="candy-free-left" aria-live="polite">
                  <span>{t("Free spins left")}</span>
                  <strong>{free.left}</strong>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    className="candy-special-art is-buy"
                    onClick={openFeatures}
                    disabled={!canSpecial}
                    title={buyNote ?? undefined}
                    aria-label={t("Buy feature")}
                  >
                    <img src="/casino/candy/buy-feature.webp" alt="" width={600} height={546} draggable={false} />
                  </button>
                  <button
                    type="button"
                    className={`candy-special-art${special ? " is-on" : ""}`}
                    onClick={openSpecial}
                    disabled={!canSpecial}
                    title={special ? specials[special].name : undefined}
                    aria-label={t("Special Bet")}
                  >
                    <img src="/casino/candy/special-bets.webp" alt="" width={600} height={546} draggable={false} />
                  </button>
                </>
              )}
              <div className={`candy-box is-info${free ? " is-free" : ""}`} aria-live="polite">
                {tumbles.length > 0 ? (
                  <ul className="candy-tumbles" aria-label={t("This spin's wins")}>
                    {tumbles.map((win) => (
                      <li key={win.id}>
                        <span className="candy-tumble-count">{win.count}</span>
                        <CandyIcon cell={win.symbol} className="candy-tumble-icon" />
                        <span className="candy-tumble-pay">{formatMoney(win.pay)}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {free ? (
                  <>
                    <small>{t("Total win")}</small>
                    <strong className={tumbles.length > 0 ? undefined : "candy-side-big is-money"}>{formatMoney(free.won)}</strong>
                    {free.total !== undefined ? (
                      <>
                        <small>{t("Total multiplier")}</small>
                        <strong className="candy-side-total">×{free.total}</strong>
                      </>
                    ) : null}
                  </>
                ) : (
                  <>
                    <small>{t("Win")}</small>
                    <strong className={tumbles.length > 0 ? undefined : "candy-side-big is-money"}>{formatMoney(roundWin)}</strong>
                  </>
                )}
              </div>
            </aside>

            <div className="candy-board-wrap">
              {/* On a phone: Buy Feature and Special Bet, small, over the board. */}
              <div className="candy-extras" hidden={!!free}>
                <button type="button" className="candy-chip is-buy" onClick={openFeatures} disabled={!canSpecial}>
                  {t("Buy feature")}
                </button>
                <button type="button" className={`candy-chip is-ante${special ? " is-on" : ""}`} onClick={openSpecial} disabled={!canSpecial}>
                  {special ? specials[special].name : t("Special Bet")}
                </button>
              </div>
              {!free ? (
                <div className="candy-phone-win" aria-hidden="true">
                  {t("Win")} <span>{formatMoney(roundWin)}</span>
                </div>
              ) : null}
              {free ? (
                <div className="candy-free-strip" aria-hidden="true">
                  {tn(free.left, "{count} free spin left", "{count} free spins left")} · {formatMoney(free.won)}
                  {free.total !== undefined ? ` · ×${free.total}` : ""}
                </div>
              ) : null}
              <div className={`candy-board${free ? " is-free" : ""}`} role="img" aria-label={t("The board")}>
                <img className="candy-cream" src="/casino/candy/cream.webp" alt="" aria-hidden="true" draggable={false} />
                {/* The pieces sit in one layer clipped to the board: what's above or below it doesn't show. */}
                <div className="candy-grid" style={{ "--speed": turbo ? TURBO : 1 } as CSSProperties}>
                  {pieces.map((piece) => (
                    <span
                      key={piece.id}
                      ref={(node) => {
                        if (node) nodes.current.set(piece.id, node);
                        else nodes.current.delete(piece.id);
                      }}
                      className={`candy-piece${piece.win ? " is-win" : ""}${piece.cell === "LOLLIPOP" ? ` is-scatter${piece.row === 0 ? " is-top" : piece.row === ROWS - 1 ? " is-bottom" : ""}` : ""}`}
                      style={{ transform: place(piece.column, piece.row) }}
                    >
                      <CandyIcon cell={piece.cell} />
                    </span>
                  ))}
                  {pays.map((pay) => (
                    <span key={pay.id} className="candy-pay" style={{ left: `${pay.x}%`, top: `${pay.y}%` }}>
                      {pay.text}
                    </span>
                  ))}
                </div>
                {multiplier ? (
                  <div className="candy-multiplier-burst" aria-live="polite">
                    ×{multiplier}
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <footer className="candy-bar">
            <div className="candy-keys">
              <button type="button" className="candy-round-key" onClick={() => setRules(true)} aria-label={t("Pays and rules")} title={t("Pays and rules")}>
                i
              </button>
              <button
                type="button"
                className="candy-round-key"
                aria-pressed={soundOn}
                aria-label={soundOn ? t("Sound on. Tap to turn it off.") : t("Sound off. Tap to turn it on.")}
                title={soundOn ? t("Sound on. Tap to turn it off.") : t("Sound off. Tap to turn it on.")}
                onClick={() => {
                  slotSound.setOn(!soundOn);
                  setSoundOn(!soundOn);
                  if (!soundOn) slotSound.click();
                }}
              >
                <span aria-hidden="true">{soundOn ? "🔊" : "🔇"}</span>
              </button>
              <button type="button" className="candy-round-key" onClick={() => void toggleFullScreen()} aria-label={fullScreen === "off" ? t("Full screen") : t("Exit full screen")} title={fullScreen === "off" ? t("Full screen") : t("Exit full screen")}>
                <FullScreenIcon exit={fullScreen !== "off"} />
              </button>
            </div>

            <dl className="candy-money">
              <div>
                <dt>{t("Credit")}</dt>
                <dd>{formatMoney(g.balance)}</dd>
              </div>
              <div>
                <dt>{t("Bet")}</dt>
                <dd>{formatMoney(costOf(spinMode))}</dd>
              </div>
            </dl>

            <p className={`candy-say${message?.tone ? ` is-${message.tone}` : ""}`} aria-live="polite">
              {free && message?.tone !== "big" && message?.tone !== "free" ? (
                <span className="candy-free-status">
                  <span>
                    {t("Win")} <b>{formatMoney(roundWin)}</b>
                  </span>
                  <span>{t("Free spins left {count}", { count: free.left })}</span>
                </span>
              ) : problem && !playing ? (
                problem
              ) : message ? (
                message.text
              ) : (
                <span className="candy-hint">{hint}</span>
              )}
            </p>

            <div className="candy-spin-group">
              <button type="button" className="candy-step" onClick={() => stepStake(-1)} disabled={playing || autoLeft > 0 || stakeIndex <= 0} aria-label={t("Lower the bet")}>
                <StepGlyph />
              </button>
              <div className="candy-spin-stack">
                <button type="button" className={`candy-spin${playing ? " is-spinning" : ""}`} disabled={!!problem && !playing} onClick={() => void spin()} aria-label={playing ? t("Skip") : t("Spin {amount}", { amount: formatMoney(g.stake) })}>
                  <SpinArrows />
                </button>
                {autoLeft > 0 ? (
                  <button type="button" className="candy-auto-pill is-on" onClick={() => setAutoLeft(0)}>
                    {t("Stop ({count} left)", { count: autoLeft })}
                  </button>
                ) : (
                  <button type="button" className="candy-auto-pill" disabled={playing || !!problem} aria-expanded={autoMenu} onClick={() => setAutoMenu((open) => !open)}>
                    <span className="candy-auto-chevrons" aria-hidden="true">›››</span>
                    {t("Autoplay")}
                  </button>
                )}
                {autoMenu && autoLeft === 0 ? (
                  <div className="candy-auto-menu" role="menu" aria-label={t("Spins to play")}>
                    {AUTO_COUNTS.map((count) => (
                      <button
                        type="button"
                        role="menuitem"
                        key={count}
                        onClick={() => {
                          setAutoMenu(false);
                          setAutoLeft(count);
                        }}
                      >
                        {count}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <button type="button" className="candy-step" onClick={() => stepStake(1)} disabled={playing || autoLeft > 0 || stakeIndex >= allowed.length - 1} aria-label={t("Raise the bet")}>
                <StepGlyph plus />
              </button>
            </div>
          </footer>

          {celebrate ? <CandyCelebration screen={celebrate} onPress={() => pressRef.current?.()} /> : null}

          {buying ? (
            <div className="candy-buy-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setBuying(null)}>
              <div
                className={`candy-special${buying === "special" ? " is-specials" : buying === "features" ? " is-features" : " is-confirm"}`}
                role="dialog"
                aria-modal="true"
                aria-label={buying === "special" ? t("Select a special bet") : buying === "features" ? t("Buy feature") : t("Confirm buy")}
              >
                {buying !== "special" && buying !== "features" ? (
                  <button type="button" className="candy-confirm-back" onClick={() => setBuying("features")} aria-label={t("Back to the features")}>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M15 5 8 12l7 7" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                ) : null}
                <button type="button" className="candy-special-close" onClick={() => setBuying(null)} aria-label={t("Close")}>
                  <Mark kind="close" />
                </button>
                <h2>{buying === "special" ? t("Select a special bet") : buying === "features" ? t("Buy feature") : t("Confirm buy")}</h2>
                {buying === "special" ? (
                  <>
                    <div className="candy-special-options">
                      {SPECIAL.map((mode) => {
                        const picked = special === mode;
                        const capped = limited(mode) && overLimit;
                        return (
                          <button
                            key={mode}
                            type="button"
                            className={`candy-special-option is-${mode.toLowerCase()}${picked ? " is-picked" : ""}`}
                            aria-pressed={picked}
                            onClick={() => {
                              // A second press turns it off again.
                              setSpecial(picked ? null : mode);
                              slotSound.click();
                              setBuying(null);
                            }}
                            disabled={!picked && (capped || costOf(mode) > g.balance + 1e-9)}
                            title={capped ? t("Bets up to {amount}", { amount: formatMoney(maxBuyBet) }) : undefined}
                          >
                            <SpecialStars count={specials[mode].stars} gold={mode === "SPINS2"} />
                            <span className="candy-special-name">{specials[mode].name}</span>
                            <strong className="candy-special-price">{formatMoney(costOf(mode))}</strong>
                            <span className="candy-special-blurb">{specials[mode].blurb}</span>
                            {picked ? <span className="candy-special-on">{t("On · tap to turn off")}</span> : null}
                          </button>
                        );
                      })}
                    </div>
                    {baseBet}
                  </>
                ) : buying === "features" ? (
                  <>
                    <div className="candy-special-options">
                      {BOUGHT.map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          className={`candy-special-option is-${mode.toLowerCase()}`}
                          onClick={() => setBuying(mode)}
                          disabled={!!buyNote || costOf(mode) > g.balance + 1e-9}
                          title={buyNote ?? undefined}
                        >
                          <SpecialStars count={bought[mode].stars} gold={mode === "SUPER2"} />
                          <span className="candy-special-name">{bought[mode].name}</span>
                          <strong className="candy-special-price">{formatMoney(costOf(mode))}</strong>
                          <span className="candy-special-blurb">{bought[mode].blurb}</span>
                        </button>
                      ))}
                    </div>
                    {baseBet}
                  </>
                ) : (
                  <>
                    <div className="candy-confirm-panel">
                      <span className="candy-confirm-name">{bought[buying].name}</span>
                      <strong className="candy-confirm-price">{formatMoney(costOf(buying))}</strong>
                      <span className="candy-confirm-blurb">{bought[buying].blurb}</span>
                    </div>
                    <p className="candy-confirm-note">{t("That's {times}× your bet of {bet}. The free spins play out at that bet.", { times: costTable[buying], bet: formatMoney(g.stake) })}</p>
                    <div className="candy-confirm-actions">
                      <button type="button" className="candy-confirm-cancel" onClick={() => setBuying(null)}>
                        {t("Cancel")}
                      </button>
                      <button
                        type="button"
                        className="candy-confirm-yes"
                        onClick={() => {
                          const mode = buying;
                          setBuying(null);
                          void play(mode);
                        }}
                      >
                        {t("Yes")}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          ) : null}
        </section>
      }
      history={
        <HouseHistory<CandyRecord>
          title="Your last spins"
          help="Your newest Sweet Bonanza 2500 spins, with the free spins they gave. They're also in My money, as one Sweet Bonanza 2500 line for each day."
          empty="No spins yet."
          rows={state.recent}
          describe={(round) => ({
            head: round && round.win > 0 ? `${Math.round(round.win * 100) / 100}×` : "—",
            detail: [
              round?.mode === "BUY"
                ? t("Bought free spins")
                : round?.mode === "SUPER1"
                  ? t("Bought super free spins 1")
                  : round?.mode === "SUPER2"
                    ? t("Bought super free spins 2")
                    : round?.mode === "SUPER"
                      ? t("Bought super free spins")
                      : round?.mode === "ANTE"
                        ? t("Special Bet")
                        : round?.mode === "ANTE1" || round?.mode === "ANTE2" || round?.mode === "SPINS1" || round?.mode === "SPINS2"
                          ? specials[round.mode].name
                          : t("Spin"),
              ...(round && round.freeSpins > 0 && (round.mode ?? "NORMAL") !== "BUY" && !round.mode?.startsWith("SUPER") ? [tn(round.freeSpins, "{count} free spin", "{count} free spins")] : []),
            ].join(" · "),
          })}
        />
      }
      rules={
        rules ? (
          <RulesSheet onClose={() => setRules(false)}>
              <p>{t("6 columns of 5 candies, and no lines: 8 or more of one candy anywhere on the board pay. The winning candies burst, the rest fall down and new candies drop in, and the board pays again for as long as it has a win.")}</p>
            <div className="candy-paytable">
              <div className="candy-paytable-head">
                <span />
                <small>8–9</small>
                <small>10–11</small>
                <small>12+</small>
              </div>
              {payRows.map(([symbol, pays]) => (
                <div className="candy-paytable-row" key={symbol}>
                  <span title={t(CANDY_NAMES[symbol])}>
                    <CandyIcon cell={symbol} />
                  </span>
                  {pays.map((pay, i) => (
                    <strong key={i}>{formatMoney(pay * g.stake)}</strong>
                  ))}
                </div>
              ))}
            </div>
            <p className="muted">{t("Pays shown for a stake of {amount}.", { amount: formatMoney(g.stake) })}</p>
            <p className="candy-rule-line">
              <CandyIcon cell="LOLLIPOP" />
              <span>
                {t("The lollipop pays anywhere, once the tumbles are over: 4 pay {four}, 5 pay {five}, 6 or more pay {six}. 4 or more give {count} free spins.", {
                  four: `${state.game.scatterPays["4"]}×`,
                  five: `${state.game.scatterPays["5"]}×`,
                  six: `${state.game.scatterPays["6"]}×`,
                  count: state.game.freeSpins,
                })}
              </span>
            </p>
            <p className="candy-rule-line">
              <CandyIcon cell="X10" />
              <span>
                {t("In free spins, multiplier candies from {min}× to {max}× drop in too. They don't burst, so they stay on the board through that spin's tumbles (not into the next spin). When the tumbles end with a win, every multiplier on the board adds up and multiplies that spin's candy wins. {count} or more lollipops in a free spin give {more} more.", {
                  min: state.game.multipliers[0],
                  max: state.game.multipliers[state.game.multipliers.length - 1],
                  count: state.game.scattersForMore,
                  more: state.game.moreFreeSpins,
                })}
              </span>
            </p>
            <p>
              <strong>{t("Special bets")}:</strong>{" "}
              {t("pick one and every spin is played that way, at a higher cost, until you turn it off; wins are counted from your bet, as usual. Ante bet 1, {ante1}× your bet: about {chance1}× the chance of free spins. Ante bet 2, {ante2}×: about {chance2}× the chance of free spins, and they're super free spins 1 (every multiplier candy {min1}× or more). Super spins 1, {spins1}×: no lollipops, but every spin lands at least one multiplier candy, and a spin that wins is multiplied by every multiplier on the board. Super spins 2, {spins2}×: the same, with every multiplier candy {min2}× or more. Ante bet 2 and the super spins can be played at bets up to {max}.", {
                ante1: costTable.ANTE1,
                ante2: costTable.ANTE2,
                spins1: costTable.SPINS1,
                spins2: costTable.SPINS2,
                chance1: anteChance.ANTE1,
                chance2: anteChance.ANTE2,
                min1: superMin("SUPER1"),
                min2: state.game.spins2Multipliers?.[0] ?? SPINS2_MIN,
                max: formatMoney(maxBuyBet),
              })}
            </p>
            <p>
              <strong>{t("Buy feature")}:</strong>{" "}
              {t("three ways to start {count} free spins straight away. Free spins, for {buy}× your bet. Super free spins 1, for {super1}×: every multiplier candy is {min1}× or more. Super free spins 2, for {super2}×: every multiplier candy is {min2}× or more, and the multipliers of each free spin that wins add to a total that stays for the rest of the free spins and multiplies every win. Free spins can be bought at bets up to {max}, and ask you to confirm first.", {
                count: state.game.freeSpins,
                buy: costTable.BUY,
                super1: costTable.SUPER1,
                super2: costTable.SUPER2,
                min1: superMin("SUPER1"),
                min2: superMin("SUPER2"),
                max: formatMoney(state.game.maxBuyBet ?? MAX_BUY_BET),
              })}
            </p>
            <p>{t("Spin with the round button, or press Space; press again to skip to the end. Hold Space down for turbo spins, one after another, until you let go. − and + change the bet; Autoplay plays 10 to 100 spins.")}</p>
            <p>{t("A spin, with every free spin it gives, pays at most {times} times the stake. The free spins play out with the spin that gave them, so a spin is settled at once, even if you leave.", { times: state.game.maxWin.toLocaleString() })}</p>
          </RulesSheet>
        ) : null
      }
    />
  );
}
