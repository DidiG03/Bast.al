"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { HouseHistory, HousePage, RulesSheet, useHouseGame } from "./house-game";
import { useI18n } from "./i18n-provider";
import { PageLoading } from "./loading-spinner";
import { QUARRY_NAMES, QuarryIcon, stoneKind } from "./quarry-symbols";
import { slotSound } from "./slot-sounds";
import { useCasinoSession } from "./use-casino-session";
import { useFullScreen } from "./use-full-screen";
import type { QuarryBoard, QuarryCell, QuarryPaying, QuarryRecord, QuarrySpinResult, QuarryState, QuarryWin } from "../lib/api";
import { formatMoney } from "../lib/format";
import "@fontsource/lilita-one/400.css";
import "./casino-quarry.css";

const GAME = "Crystal Quarry";
/** The temple behind the cabinet: a looping video, with a still of the same frame until it plays. */
const BACKGROUND = { video: "/casino/quarry/background.mp4", poster: "/casino/quarry/background.jpg" };
const REELS = 6;
/** A cell's number in the API's wins: reel × MAX_ROWS + row. */
const MAX_ROWS = 7;
/** The multiplier ladders, if the API doesn't say. */
const BASE_LADDER = [1, 2, 3, 5];
const FREE_LADDER = [3, 6, 9, 15];
/**
 * How the stones move, ms. A fall of one cell takes FALL_MS, of n cells FALL_MS × √n; landing takes LAND_MS more.
 * On a new spin the old reels fall out first, then each reel drops in REEL_STAGGER_MS after the one on its left.
 */
const FALL_MS = 210;
const LAND_MS = 150;
const REEL_STAGGER_MS = 95;
const ROW_STAGGER_MS = 22;
const FOLLOW_MS = 300;
/** In a rockfall, how far behind the stones above the new ones drop in. */
const REFILL_LAG_MS = 70;
const GLOW_MS = 950;
const SHATTER_MS = 320;
const AFTER_LANDING_MS = 160;
const SHAKE_MS = 900;
const CRUMBLE_MS = 420;
const BETWEEN_FREE_MS = 420;
/** Turbo (Space held): every pause this much shorter. */
const TURBO = 0.35;
const AUTO_COUNTS = [10, 25, 50, 100] as const;
/** A spin that wins this many times the bet or more gets a celebration, with the biggest title it reaches. */
const BIG_WINS = [
  { times: 100, title: "Motherlode!" },
  { times: 50, title: "Mega win!" },
  { times: 20, title: "Big win!" },
] as const;
const CELEBRATE_MS = 4200;
const AUTO_CONTINUE_MS = 2600;

/** The screens over the game: free spins won, what they won in all, and a big win. A press anywhere goes on. */
type Celebration = { kind: "free"; count: number } | { kind: "end"; amount: number; spins: number } | { kind: "big"; amount: number; title: string };

/**
 * A stone on the reels: an id that stays the same while it's there, so when stones under it shatter it visibly falls
 * from where it was to where it lands. `h` is its reel's height that spin (it's drawn 1/h of the reel high); rows
 * above the reel are negative.
 */
type Piece = { id: number; cell: QuarryCell; reel: number; row: number; h: number; mark?: "win" | "trigger" };

const cellOf = (reel: number, row: number) => reel * MAX_ROWS + row;
/** Where a stone is drawn: it is one cell high, so 100% moves it one cell. */
const place = (row: number, extra = "") => `translateY(${row * 100}%)${extra}`;
/** Easing that speeds up like a falling thing (ease-in quad), so stones falling together keep their spacing. */
const GRAVITY = "cubic-bezier(0.11, 0, 0.5, 0)";

function piecesOf(board: QuarryBoard, firstId: number): Piece[] {
  let id = firstId;
  return board.flatMap((reel, r) => reel.map((cell, row) => ({ id: id++, cell, reel: r, row, h: reel.length })));
}

/** A stone falling from row `from` to row `to`, then settling with a little squash. */
function fall(from: number, to: number) {
  const fallMs = FALL_MS * Math.sqrt(Math.max(0.2, to - from));
  const duration = fallMs + LAND_MS;
  const landed = fallMs / duration;
  const keyframes: Keyframe[] = [
    { transform: place(from), offset: 0, easing: GRAVITY },
    { transform: place(to, " scaleY(0.92)"), offset: landed, easing: "ease-out" },
    { transform: place(to - 0.03, " scaleY(1.02)"), offset: landed + (1 - landed) * 0.45, easing: "ease-in-out" },
    { transform: place(to), offset: 1 },
  ];
  return { keyframes, duration, fallMs };
}

/** The reels shown before the first spin: nothing on them wins. */
const OPENING: QuarryBoard = [
  ["RUBY", "PICK", "TOPAZ", "CART", "LANTERN"],
  ["SAPPHIRE", "HELMET", "EMERALD", "LANTERN"],
  ["AMETHYST", "CART", "GEODE", "RUBY", "HELMET", "PICK"],
  ["TOPAZ", "LANTERN", "SAPPHIRE", "WILD", "CART"],
  ["EMERALD", "PICK", "HELMET", "AMETHYST"],
  ["CART", "RUBY", "LANTERN", "TOPAZ", "GEODE", "HELMET"],
];

/** A number counting up to `to`: a big win's amount. */
function CountUp({ to }: { to: number }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setShown(to);
      return;
    }
    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const progress = Math.min(1, (now - start) / 1600);
      setShown(Math.round(to * (1 - (1 - progress) ** 3) * 100) / 100);
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [to]);
  return <>{formatMoney(shown)}</>;
}

/** Gems scattering over a celebration: where each starts, how fast it falls, and which gem. Fixed, so they don't jump on a re-render. */
const SHOWER = Array.from({ length: 22 }, (_, i) => ({
  left: (i * 41) % 100,
  delay: ((i * 53) % 100) / 70,
  duration: 1.7 + ((i * 29) % 10) / 10,
  size: 1.8 + ((i * 17) % 10) / 7,
  cell: (["RUBY", "SAPPHIRE", "EMERALD", "TOPAZ", "AMETHYST"] as const)[i % 5],
}));

function QuarryCelebration({ screen, onPress }: { screen: Celebration; onPress: () => void }) {
  const { t } = useI18n();
  return (
    <div className={`quarry-celebrate is-${screen.kind}`} role="dialog" aria-modal="true" aria-live="assertive" onClick={onPress}>
      <div className="quarry-shower" aria-hidden="true">
        {SHOWER.map((gem, i) => (
          <span key={i} style={{ left: `${gem.left}%`, width: `${gem.size}rem`, height: `${gem.size}rem`, animationDelay: `${gem.delay}s`, animationDuration: `${gem.duration}s` }}>
            <QuarryIcon cell={gem.cell} />
          </span>
        ))}
      </div>
      <div className="quarry-plaque">
        {screen.kind === "free" ? (
          <>
            <span className="quarry-plaque-geode" aria-hidden="true">
              <QuarryIcon cell="GEODE" />
            </span>
            <h2>{t("Congratulations")}</h2>
            <p className="quarry-plaque-line">{t("You have won")}</p>
            <p className="quarry-plaque-big">{screen.count}</p>
            <p className="quarry-plaque-line">{t("Free spins")}</p>
            <p className="quarry-plaque-note">{t("Rockfall multipliers ×3, ×6, ×9 and ×15")}</p>
          </>
        ) : screen.kind === "end" ? (
          <>
            <h2>{t("Congratulations")}</h2>
            <p className="quarry-plaque-line">{t("You have won")}</p>
            <p className="quarry-plaque-big is-money">{formatMoney(screen.amount)}</p>
            <p className="quarry-plaque-line">{t("In {count} free spins", { count: screen.spins })}</p>
          </>
        ) : (
          <>
            <h2 className="quarry-plaque-title">{screen.title}</h2>
            <p className="quarry-plaque-big is-money">
              <CountUp to={screen.amount} />
            </p>
          </>
        )}
        <p className="quarry-plaque-press">{t("Press anywhere to continue")}</p>
      </div>
    </div>
  );
}

/** The thick clockwise arrow on the white spin button. */
function SpinArrows() {
  return (
    <svg viewBox="0 0 80 80" aria-hidden="true" className="quarry-spin-arrows">
      <path d="M40 14.5a25.5 25.5 0 1 0 18 7.4" fill="none" stroke="currentColor" strokeWidth="9" strokeLinecap="round" />
      <path d="M51.2 6.2 72.4 20.6 50.6 26.2Z" fill="currentColor" />
    </svg>
  );
}

function Chevron({ down }: { down?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="quarry-chevron">
      <path d={down ? "M6 9.2 12 15.2 18 9.2" : "M6 14.8 12 8.8 18 14.8"} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The circular arrow on Auto: a ring and a triangular head. */
function LoopIcon() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className="quarry-loop">
      <path d="M16 6.2a9.8 9.8 0 1 0 6.9 2.7" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" />
      <path d="M20.4 3.6 28 9.4 19.2 11.2Z" fill="currentColor" />
    </svg>
  );
}

/** The speedometer on Turbo: an arc and a needle pointing left. */
function GaugeIcon() {
  return (
    <svg viewBox="0 0 36 36" aria-hidden="true" className="quarry-gauge">
      <path d="M7.2 24.2a10.8 10.8 0 0 1 21.6 0" fill="none" stroke="currentColor" strokeWidth="2.7" strokeLinecap="round" />
      <path d="M18 24.2 8.6 16.4" fill="none" stroke="currentColor" strokeWidth="2.7" strokeLinecap="round" />
      <circle cx="18" cy="24.2" r="2.15" fill="currentColor" />
    </svg>
  );
}

export function QuarryGame() {
  useCasinoSession("quarry", GAME);
  const { t, tn } = useI18n();
  const g = useHouseGame<QuarryState>("/casino/quarry");
  const { ref: cabinet, mode: fullScreen } = useFullScreen<HTMLElement>();
  const [pieces, setPieces] = useState<Piece[]>(() => piecesOf(OPENING, 0));
  const [ways, setWays] = useState(OPENING.reduce((product, reel) => product * reel.length, 1));
  /** Which rung of the multiplier ladder the next win is paid at (0 to 3). */
  const [level, setLevel] = useState(0);
  /** This step's win, over the reels while the winners glow. */
  const [flash, setFlash] = useState<{ id: number; text: string; multiplier: number } | null>(null);
  const [tremor, setTremor] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone?: "win" | "big" | "free" } | null>(null);
  /** The wins of this step, for the tray under the reels. */
  const [tray, setTray] = useState<Array<QuarryWin & { id: number; money: number }>>([]);
  const [roundWin, setRoundWin] = useState(0);
  /** During free spins: how many are left and what they've won. */
  const [free, setFree] = useState<{ left: number; won: number } | null>(null);
  const [celebrate, setCelebrate] = useState<Celebration | null>(null);
  const pressRef = useRef<(() => void) | null>(null);
  const [playing, setPlaying] = useState(false);
  const [rules, setRules] = useState(false);
  const [autoLeft, setAutoLeft] = useState(0);
  const [autoMenu, setAutoMenu] = useState(false);
  const [turbo, setTurbo] = useState(false);
  const skip = useRef(false);
  const alive = useRef(true);
  const nextId = useRef(1000);
  const piecesRef = useRef(pieces);
  const nodes = useRef(new Map<number, HTMLElement>());
  const reelsRef = useRef<HTMLDivElement | null>(null);
  const running = useRef(new Set<Animation>());
  const drawn = useRef<(() => void)[]>([]);
  const reducedMotion = useRef(false);
  const autoRef = useRef(0);
  autoRef.current = autoLeft;
  const held = useRef(false);
  const speed = useRef(1);
  /** Turbo latched by the Turbo button. Holding Space forces it on, then this comes back. */
  const turboOn = useRef(false);

  useEffect(() => {
    alive.current = true;
    reducedMotion.current = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    return () => {
      alive.current = false;
      pressRef.current?.();
    };
  }, []);

  /** Waits (shorter in turbo), unless the Player asked to skip to the end or the page is hidden. */
  const wait = useCallback((ms: number) => (skip.current || document.hidden ? Promise.resolve() : new Promise<void>((resolve) => window.setTimeout(resolve, ms * speed.current))), []);

  /** Puts a screen over the game until the Player presses anywhere; in autoplay or after a skip it goes on by itself. */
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

  // Once a change to the reels is on screen (and before it's painted), whoever waited for it carries on.
  useLayoutEffect(() => {
    const waiting = drawn.current;
    drawn.current = [];
    for (const resolve of waiting) resolve();
  }, [pieces]);

  const draw = useCallback(
    (next: Piece[]) =>
      new Promise<void>((resolve) => {
        piecesRef.current = next;
        drawn.current.push(resolve);
        setPieces(next);
      }),
    [],
  );

  /** Moves an element (shorter in turbo); nothing moves when skipping, with the page hidden, or for reduced motion. */
  const animate = useCallback((node: HTMLElement | null | undefined, keyframes: Keyframe[], options: { duration: number; delay?: number; fill?: FillMode }): Animation | null => {
    if (!node || skip.current || document.hidden || reducedMotion.current || typeof node.animate !== "function") return null;
    const animation = node.animate(keyframes, { ...options, duration: options.duration * speed.current, delay: (options.delay ?? 0) * speed.current });
    running.current.add(animation);
    const done = () => running.current.delete(animation);
    animation.finished.then(done, done);
    return animation;
  }, []);
  const move = useCallback((id: number, keyframes: Keyframe[], options: { duration: number; delay?: number; fill?: FillMode }) => animate(nodes.current.get(id), keyframes, options), [animate]);

  const landedAll = (animations: (Animation | null)[]) => Promise.all(animations.map((animation) => animation?.finished.then(() => undefined, () => undefined))).then(() => undefined);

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

  /** A thunk as each reel's first stone lands (`impacts`: per reel, ms after the moves start, unscaled). */
  const landingSounds = useCallback((impacts: Map<number, number>) => {
    for (const [reel, ms] of Array.from(impacts)) {
      window.setTimeout(() => {
        if (!skip.current && alive.current && !document.hidden) slotSound.reelStop(reel);
      }, ms * speed.current);
    }
  }, []);

  /** A new spin: the stones on the reels fall out of the bottom, and the new reels drop in from above, left to right. */
  const dropIn = useCallback(
    async (board: QuarryBoard) => {
      const leaving = piecesRef.current.map((piece) => ({ ...piece, mark: undefined }));
      const arriving = piecesOf(board, nextId.current);
      nextId.current += arriving.length;
      await draw([...leaving, ...arriving]);
      const moves: (Animation | null)[] = [];
      for (const piece of leaving) {
        const out = piece.h - piece.row + 0.2;
        moves.push(
          move(piece.id, [{ transform: place(piece.row), easing: GRAVITY }, { transform: place(piece.row + out) }], {
            duration: FALL_MS * Math.sqrt(out),
            delay: piece.reel * REEL_STAGGER_MS * 0.5,
            fill: "forwards",
          }),
        );
      }
      const impacts = new Map<number, number>();
      for (const piece of arriving) {
        // A whole reel drops in together, from just above it, the bottom stone a beat ahead of the ones above.
        const { keyframes, duration, fallMs } = fall(piece.row - piece.h - 0.2, piece.row);
        const delay = FOLLOW_MS + piece.reel * REEL_STAGGER_MS + (piece.h - 1 - piece.row) * ROW_STAGGER_MS;
        const animation = move(piece.id, keyframes, { duration, delay, fill: "backwards" });
        moves.push(animation);
        if (animation) impacts.set(piece.reel, Math.min(impacts.get(piece.reel) ?? Infinity, delay + fallMs));
      }
      landingSounds(impacts);
      await landedAll(moves);
      await draw(arriving);
    },
    [draw, move, landingSounds],
  );

  /**
   * A rockfall: the winning stones (not the wilds) shatter, the stones above fall straight down their reel into the
   * gaps, and new stones drop in from above to fill what's left.
   */
  const rockfall = useCallback(
    async (gone: Set<number>, next: QuarryBoard) => {
      const current = piecesRef.current;
      slotSound.ignite();
      const pops = current
        .filter((piece) => gone.has(cellOf(piece.reel, piece.row)))
        .map((piece, i) =>
          move(
            piece.id,
            [
              { transform: place(piece.row), opacity: 1 },
              { transform: place(piece.row, " scale(1.14) rotate(-3deg)"), opacity: 1, offset: 0.3 },
              { transform: place(piece.row + 0.25, " scale(0.35) rotate(10deg)"), opacity: 0 },
            ],
            { duration: SHATTER_MS, delay: (i % 5) * 18, fill: "forwards" },
          ),
        );
      await landedAll(pops);
      if (!alive.current) return;
      setFlash(null);
      const after: Piece[] = [];
      const moves: Array<{ id: number; from: number; to: number; delay: number; reel: number }> = [];
      for (let reel = 0; reel < REELS; reel++) {
        const h = next[reel].length;
        const staying = current.filter((piece) => piece.reel === reel && !gone.has(cellOf(reel, piece.row))).sort((a, b) => a.row - b.row);
        const fresh = h - staying.length;
        const delay = reel * 30;
        staying.forEach((piece, index) => {
          const row = fresh + index;
          after.push({ ...piece, row, cell: next[reel][row], mark: undefined });
          if (row !== piece.row) moves.push({ id: piece.id, from: piece.row, to: row, delay, reel });
        });
        for (let row = 0; row < fresh; row++) {
          const id = nextId.current++;
          after.push({ id, cell: next[reel][row], reel, row, h });
          moves.push({ id, from: row - fresh - 0.15, to: row, delay: delay + REFILL_LAG_MS, reel });
        }
      }
      await draw(after.sort((a, b) => a.id - b.id));
      const impacts = new Map<number, number>();
      const falls = moves.map((m) => {
        const { keyframes, duration, fallMs } = fall(m.from, m.to);
        const animation = move(m.id, keyframes, { duration, delay: m.delay, fill: "backwards" });
        if (animation) impacts.set(m.reel, Math.min(impacts.get(m.reel) ?? Infinity, m.delay + fallMs));
        return animation;
      });
      landingSounds(impacts);
      await landedAll(falls);
    },
    [draw, move, landingSounds],
  );

  /** A tremor: the reels shake, every low stone crumbles, and a gem rises in its place. */
  const shake = useCallback(
    async (shaken: QuarryBoard) => {
      setTremor(true);
      setMessage({ text: t("Tremor! Every low stone crumbles into a gem."), tone: "big" });
      slotSound.explosion();
      const rumble = animate(
        reelsRef.current,
        [0, -6, 7, -8, 6, -7, 5, -4, 3, -2, 0].map((x, i) => ({ transform: `translate(${x}px, ${i % 2 ? 3 : -3}px)` })),
        { duration: SHAKE_MS },
      );
      await wait(SHAKE_MS * 0.45);
      const current = piecesRef.current;
      const crumbling = current.filter((piece) => shaken[piece.reel][piece.row] !== piece.cell);
      const crumbles = crumbling.map((piece, i) =>
        move(
          piece.id,
          [
            { transform: place(piece.row), opacity: 1 },
            { transform: place(piece.row + 0.18, " scale(0.82) rotate(4deg)"), opacity: 0 },
          ],
          { duration: CRUMBLE_MS, delay: (i % 7) * 35, fill: "forwards" },
        ),
      );
      await landedAll([...crumbles, rumble]);
      if (!alive.current) return;
      const fresh = new Map<number, number>();
      const after = current.map((piece) => {
        if (shaken[piece.reel][piece.row] === piece.cell) return piece;
        const id = nextId.current++;
        fresh.set(id, piece.reel * 40 + piece.row * 25);
        return { ...piece, id, cell: shaken[piece.reel][piece.row] };
      });
      await draw(after);
      slotSound.expand(3);
      const rowOf = new Map(after.map((piece) => [piece.id, piece.row]));
      const rises = Array.from(fresh, ([id, delay]) => {
        const row = rowOf.get(id) ?? 0;
        return move(
          id,
          [
            { transform: place(row, " scale(0.3)"), opacity: 0 },
            { transform: place(row, " scale(1.1)"), opacity: 1, offset: 0.65 },
            { transform: place(row), opacity: 1 },
          ],
          { duration: 420, delay, fill: "backwards" },
        );
      });
      await landedAll(rises);
      setTremor(false);
    },
    [animate, draw, move, t, wait],
  );

  /** Plays a round back from what the API sent: every spin, every rockfall, and the screens between. */
  const playBack = useCallback(
    async (result: QuarrySpinResult) => {
      const bet = result.bet;
      const money = (times: number) => Math.round(times * bet * 100) / 100;
      let total = 0;
      let freeLeft = 0;
      let freePlayed = 0;
      let freeWon = 0;
      let trayId = 0;
      const spins = result.round.spins;
      for (let s = 0; s < spins.length && alive.current; s++) {
        const spin = spins[s];
        if (spin.free) {
          freeLeft -= 1;
          freePlayed += 1;
          setFree((current) => ({ left: Math.max(0, freeLeft), won: current?.won ?? 0 }));
          await wait(BETWEEN_FREE_MS);
        }
        setLevel(0);
        setMessage(null);
        setTray([]);
        setFlash(null);
        slotSound.spinStart();
        setWays(spin.ways);
        await dropIn(spin.tremor ?? spin.steps[0].board);
        if (spin.tremor) {
          await wait(AFTER_LANDING_MS);
          await shake(spin.steps[0].board);
          setMessage(null);
        }
        let spinWin = 0;
        for (let i = 0; i < spin.steps.length && alive.current; i++) {
          const step = spin.steps[i];
          setLevel(Math.min(i, 3));
          if (step.wins.length === 0) break;
          await wait(AFTER_LANDING_MS);
          const winning = new Set(step.wins.flatMap((win) => win.cells));
          await draw(piecesRef.current.map((piece) => ({ ...piece, mark: winning.has(cellOf(piece.reel, piece.row)) ? "win" : undefined })));
          spinWin += step.win;
          setFlash({ id: trayId, text: formatMoney(money(step.win)), multiplier: step.multiplier });
          setTray(step.wins.map((win) => ({ ...win, id: trayId++, money: money(win.pay * step.multiplier) })));
          setMessage({
            text:
              step.multiplier > 1
                ? t("{win} × {multiplier} = {total}", { win: formatMoney(money(step.win / step.multiplier)), multiplier: step.multiplier, total: formatMoney(money(step.win)) })
                : t("You won {amount}", { amount: formatMoney(money(step.win)) }),
            tone: step.multiplier > 1 ? "big" : "win",
          });
          setRoundWin(Math.round((total + spinWin * bet) * 100) / 100);
          slotSound.win(step.win >= 5);
          await wait(GLOW_MS);
          // Wilds never shatter.
          const gone = new Set(Array.from(winning).filter((cell) => step.board[Math.floor(cell / MAX_ROWS)][cell % MAX_ROWS] !== "WILD"));
          await rockfall(gone, spin.steps[i + 1].board);
        }
        setFlash(null);
        total = Math.round((total + spin.win * bet) * 100) / 100;
        setRoundWin(total);
        if (spin.free) {
          freeWon = Math.round((freeWon + spin.win * bet) * 100) / 100;
          setFree((current) => (current ? { ...current, won: freeWon } : current));
        }
        const big = BIG_WINS.find((tier) => spin.win >= tier.times);
        if (big && alive.current) {
          slotSound.win(true);
          await announce({ kind: "big", amount: money(spin.win), title: t(big.title) }, CELEBRATE_MS);
        }
        if (spin.trigger && spin.freeSpinsWon > 0) {
          // The geodes (and the wilds standing in) that gave free spins light up.
          const lit = new Set(spin.trigger.cells);
          await draw(piecesRef.current.map((piece) => ({ ...piece, mark: lit.has(cellOf(piece.reel, piece.row)) ? "trigger" : undefined })));
          slotSound.freeSpinsWon();
          setMessage({ text: t("Geodes on {count} reels!", { count: spin.trigger.reels }), tone: "free" });
          await wait(1500);
          await draw(piecesRef.current.map((piece) => ({ ...piece, mark: undefined })));
          freeLeft += spin.freeSpinsWon;
          if (spin.free) {
            setFree((current) => ({ left: freeLeft, won: current?.won ?? 0 }));
            setMessage({ text: t("+{count} free spins!", { count: spin.freeSpinsWon }), tone: "free" });
            await wait(1200);
          } else {
            await announce({ kind: "free", count: spin.freeSpinsWon });
            setFree({ left: freeLeft, won: 0 });
          }
        }
      }
      setTray([]);
      setLevel(0);
      if (freePlayed > 0 && alive.current) await announce({ kind: "end", amount: freeWon, spins: freePlayed });
      setFree(null);
      const won = result.win;
      setRoundWin(won);
      if (won > 0) {
        const times = Math.round((won / bet) * 100) / 100;
        setMessage({
          text: result.round.capped ? t("Top win! {amount}", { amount: formatMoney(won) }) : times >= 20 ? t("Big win! {amount} ({times}×)", { amount: formatMoney(won), times }) : t("You won {amount}", { amount: formatMoney(won) }),
          tone: times >= 20 ? "big" : "win",
        });
      } else setMessage(null);
    },
    [t, wait, draw, dropIn, rockfall, shake, announce],
  );

  const problem = g.stakeProblem;

  const play = useCallback(async () => {
    if (!g.state) return;
    if (pressRef.current) {
      pressRef.current();
      return;
    }
    if (playing) {
      skip.current = true;
      finishMoves();
      return;
    }
    if (problem) return;
    skip.current = false;
    setAutoMenu(false);
    setPlaying(true);
    g.setBusy(true);
    slotSound.unlock();
    setMessage(null);
    setRoundWin(0);
    const bet = g.stake;
    const response = await g.send<QuarrySpinResult>("spin", { bet });
    if (!response) {
      setPlaying(false);
      g.setBusy(false);
      setAutoLeft(0);
      held.current = false;
      return;
    }
    const paid = response.cost ?? bet;
    g.setBalance(Math.round((g.balance - paid) * 100) / 100);
    await playBack(response);
    if (!alive.current) return;
    g.setBalance(response.balance);
    g.tally(paid, response.win);
    g.setState((current) =>
      current
        ? {
            ...current,
            balance: response.balance,
            recent: [
              { id: response.id, bet: paid, win: response.win, round: { game: "quarry" as const, win: response.round.win, capped: response.round.capped, freeSpins: response.round.freeSpins, tremor: response.round.tremor }, createdAt: new Date().toISOString() },
              ...current.recent,
            ].slice(0, 20),
          }
        : current,
    );
    skip.current = false;
    setPlaying(false);
    g.setBusy(false);
  }, [g, playBack, playing, problem, finishMoves]);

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
        void play();
      },
      held.current ? 120 : 500,
    );
    return () => window.clearTimeout(timer);
  }, [playing, autoLeft, g.state, problem, play, turbo]);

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
      void play();
    };
    const up = (event: KeyboardEvent) => {
      if (event.code !== "Space") return;
      held.current = false;
      speed.current = turboOn.current ? TURBO : 1;
      setTurbo(turboOn.current);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [play]);

  const state = g.state;
  const allowed = useMemo(() => (state ? state.game.bets.filter((value) => value <= state.tableMax) : []), [state]);
  const byReel = useMemo(() => Array.from({ length: REELS }, (_, reel) => pieces.filter((piece) => piece.reel === reel)), [pieces]);

  if (!state) return <PageLoading label="Loading the Casino" />;
  const ladder = free ? state.game.freeMultipliers ?? FREE_LADDER : state.game.baseMultipliers ?? BASE_LADDER;
  const stakeIndex = allowed.indexOf(g.stake);
  const stepStake = (by: number) => {
    const next = allowed[stakeIndex + by];
    if (next === undefined || playing || autoLeft > 0) return;
    g.setStake(next);
    slotSound.click();
  };
  const paying = [...state.game.high, ...state.game.low] as QuarryPaying[];

  return (
    <HousePage
      title={GAME}
      intro={t("6 reels of 2 to 7 stones: up to {ways} ways. Wins shatter, the stones fall and the multiplier climbs.", { ways: state.game.maxWays.toLocaleString() })}
      closed={state.closed}
      onRules={() => setRules(true)}
      cabinet={
        <section ref={cabinet} className={`quarry-cabinet${fullScreen !== "off" ? " is-full" : ""}${free ? " is-free" : ""}${turbo ? " is-turbo" : ""}`} aria-label={GAME}>
          <video
            className="quarry-bg-video"
            src={BACKGROUND.video}
            poster={BACKGROUND.poster}
            autoPlay
            loop
            muted
            playsInline
            preload="auto"
            disablePictureInPicture
            aria-hidden="true"
          />
          <header className="quarry-top">
            <Link className="quarry-key quarry-exit" href="/dashboard/casino" aria-label={t("Leave the game")}>
              ‹
            </Link>
            <div className="quarry-logo" aria-hidden="true">
              <span>Crystal</span>
              <strong>Quarry</strong>
            </div>
            <div className="quarry-ways" aria-live="polite">
              <strong>{ways.toLocaleString()}</strong>
              <small>{t("ways")}</small>
            </div>
          </header>

          <div className="quarry-ladder" aria-label={t("Rockfall multiplier")}>
            {ladder.map((value, i) => (
              <span key={`${free ? "f" : "b"}${i}`} className={`quarry-rung${i === level ? " is-on" : ""}${i < level ? " is-past" : ""}`}>
                ×{value}
              </span>
            ))}
          </div>

          {free ? (
            <div className="quarry-free-bar" aria-live="polite">
              <span>
                {t("Free spins left")} <b>{free.left}</b>
              </span>
              <span>
                {t("Total win")} <b>{formatMoney(free.won)}</b>
              </span>
            </div>
          ) : null}

          <div className={`quarry-frame${tremor ? " is-tremor" : ""}`}>
            <div className="quarry-reels" ref={reelsRef} role="img" aria-label={t("The reels")}>
              {byReel.map((reelPieces, reel) => (
                <div className="quarry-reel" key={reel}>
                  {reelPieces.map((piece) => (
                    <span
                      key={piece.id}
                      ref={(node) => {
                        if (node) nodes.current.set(piece.id, node);
                        else nodes.current.delete(piece.id);
                      }}
                      className={`quarry-piece is-${stoneKind(piece.cell)}${piece.mark ? ` is-${piece.mark}` : ""}${piece.h >= 6 ? " is-small" : ""}`}
                      style={{ height: `${100 / piece.h}%`, transform: place(piece.row) }}
                    >
                      <span className="quarry-stone">
                        <QuarryIcon cell={piece.cell} />
                      </span>
                    </span>
                  ))}
                </div>
              ))}
            </div>
            {flash ? (
              <div className="quarry-flash" key={flash.id} aria-hidden="true">
                <span>{flash.text}</span>
                {flash.multiplier > 1 ? <small>×{flash.multiplier}</small> : null}
              </div>
            ) : null}
          </div>

          <div className="quarry-tray" aria-live="polite">
            {tray.length > 0 ? (
              tray.map((win) => (
                <span key={win.id} className="quarry-tray-win">
                  <QuarryIcon cell={win.symbol} className="quarry-tray-icon" />
                  <span>
                    {t("{reels} reels", { reels: win.reels })} · {tn(win.ways, "{count} way", "{count} ways")}
                  </span>
                  <b>{formatMoney(win.money)}</b>
                </span>
              ))
            ) : (
              <span className={`quarry-say${message?.tone ? ` is-${message.tone}` : ""}`}>{problem && !playing ? problem : message ? message.text : turbo ? t("Turbo spin") : t("Hold Space for turbo spin")}</span>
            )}
          </div>

          <footer className="quarry-bar">
            <div className="quarry-cluster">
              <div className="quarry-stake-set">
                <button type="button" className="quarry-glass quarry-round" onClick={() => stepStake(-1)} disabled={playing || autoLeft > 0 || stakeIndex <= 0} aria-label={t("Lower the bet")}>
                  <Chevron down />
                </button>
                <div className="quarry-stake">
                  <small>{t("Stake")}</small>
                  <strong>{formatMoney(g.stake)}</strong>
                  <span className="quarry-stake-meter" aria-hidden="true">
                    <span style={{ width: `${allowed.length === 0 ? 0 : ((Math.max(stakeIndex, 0) + 1) / allowed.length) * 100}%` }} />
                  </span>
                </div>
                <button type="button" className="quarry-glass quarry-round" onClick={() => stepStake(1)} disabled={playing || autoLeft > 0 || stakeIndex >= allowed.length - 1} aria-label={t("Raise the bet")}>
                  <Chevron />
                </button>
              </div>
              <div className="quarry-auto-slot">
                {autoLeft > 0 ? (
                  <button type="button" className="quarry-glass quarry-auto is-on" onClick={() => setAutoLeft(0)} aria-label={t("Stop ({count} left)", { count: autoLeft })}>
                    <LoopIcon />
                    {autoLeft}
                  </button>
                ) : (
                  <button type="button" className="quarry-glass quarry-auto" disabled={playing || !!problem} aria-expanded={autoMenu} onClick={() => setAutoMenu((open) => !open)}>
                    <LoopIcon />
                    {t("Auto")}
                  </button>
                )}
                {autoMenu && autoLeft === 0 ? (
                  <div className="quarry-auto-menu" role="menu" aria-label={t("Spins to play")}>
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
            </div>

            <dl className="quarry-money">
              <div>
                <dt>{t("Credit")}</dt>
                <dd>{formatMoney(g.balance)}</dd>
              </div>
              <div>
                <dt>{t("Win")}</dt>
                <dd className={roundWin > 0 ? "is-win" : undefined}>{formatMoney(roundWin)}</dd>
              </div>
            </dl>

            <div className="quarry-play">
              <button
                type="button"
                className={`quarry-turbo${turbo ? " is-on" : ""}`}
                aria-pressed={turbo}
                onClick={() => {
                  const next = !turboOn.current;
                  turboOn.current = next;
                  if (!held.current) speed.current = next ? TURBO : 1;
                  setTurbo(held.current || next);
                  slotSound.click();
                }}
              >
                <GaugeIcon />
                {t("Turbo")}
              </button>
              <button type="button" className={`quarry-spin${playing ? " is-spinning" : ""}`} disabled={!!problem && !playing} onClick={() => void play()} aria-label={playing ? t("Skip") : t("Spin {amount}", { amount: formatMoney(g.stake) })}>
                <SpinArrows />
              </button>
            </div>
          </footer>

          {celebrate ? <QuarryCelebration screen={celebrate} onPress={() => pressRef.current?.()} /> : null}
        </section>
      }
      history={
        <HouseHistory<QuarryRecord>
          title="Your last spins"
          help="Your newest Crystal Quarry spins, with the free spins they gave. They're also in My money, as one Crystal Quarry line for each day."
          empty="No spins yet."
          rows={state.recent}
          describe={(round) => ({
            head: round && round.win > 0 ? `${Math.round(round.win * 100) / 100}×` : "—",
            detail: [t("Spin"), ...(round?.tremor ? [t("Tremor")] : []), ...(round && round.freeSpins > 0 ? [tn(round.freeSpins, "{count} free spin", "{count} free spins")] : [])].join(" · "),
          })}
        />
      }
      rules={
        rules ? (
          <RulesSheet onClose={() => setRules(false)}>
            <p>
              {t(
                "6 reels, and every spin each one lands 2 to 7 stones high. There are no lines: a symbol pays when it's on {min} or more adjacent reels from the leftmost, anywhere on each reel. Its pay is paid once for every way: the number of it on each of those reels, multiplied together. The ways a spin has are the reels' heights multiplied together, up to {ways}.",
                { min: state.game.minReels, ways: state.game.maxWays.toLocaleString() },
              )}
            </p>
            <div className="quarry-paytable">
              <div className="quarry-paytable-head">
                <span />
                {[3, 4, 5, 6].map((reels) => (
                  <small key={reels}>{t("{reels} reels", { reels })}</small>
                ))}
              </div>
              {paying.map((symbol) => (
                <div className="quarry-paytable-row" key={symbol}>
                  <span className={`quarry-paytable-icon is-${stoneKind(symbol)}`} title={t(QUARRY_NAMES[symbol])}>
                    <QuarryIcon cell={symbol} />
                  </span>
                  {state.game.pays[symbol].map((pay, i) => (
                    <strong key={i}>{formatMoney(Math.round(pay * g.stake * 100) / 100)}</strong>
                  ))}
                </div>
              ))}
            </div>
            <p className="muted">{t("Pays for every way, shown for a stake of {amount}.", { amount: formatMoney(g.stake) })}</p>
            <p>
              <strong>{t("Rockfall")}:</strong>{" "}
              {t("the winning stones shatter, the stones above fall into the gaps and new ones drop in, and the reels pay again for as long as they win. Each rockfall raises the multiplier on the next win: ×{a}, ×{b}, ×{c}, then ×{d} for every rockfall after. It starts again on every spin.", {
                a: state.game.baseMultipliers[0],
                b: state.game.baseMultipliers[1],
                c: state.game.baseMultipliers[2],
                d: state.game.baseMultipliers[3],
              })}
            </p>
            <p className="quarry-rule-line">
              <span className="quarry-paytable-icon is-wild">
                <QuarryIcon cell="WILD" />
              </span>
              <span>{t("The wild stands in for every symbol, the geode too. At most one is on reels 1–3 and one on reels 4–6. Wilds never shatter when they're part of a win: they stay on the reels.")}</span>
            </p>
            <p className="quarry-rule-line">
              <span className="quarry-paytable-icon is-geode">
                <QuarryIcon cell="GEODE" />
              </span>
              <span>
                {t("Golden geodes (a wild can stand in for one) on {min} or more adjacent reels from the leftmost, once the rockfalls are over, give {count} free spins, and {more} more for each reel past the third. In free spins the rockfall multiplier is ×{a}, ×{b}, ×{c}, then ×{d}, and free spins are won again the same way.", {
                  min: state.game.minReels,
                  count: state.game.freeSpins,
                  more: state.game.morePerReel,
                  a: state.game.freeMultipliers[0],
                  b: state.game.freeMultipliers[1],
                  c: state.game.freeMultipliers[2],
                  d: state.game.freeMultipliers[3],
                })}
              </span>
            </p>
            <p>
              <strong>{t("Tremor")}:</strong> {t("now and then a paid spin shakes as it lands: every low stone (the four tools) crumbles and a gem takes its place, before anything is paid. Until that spin's rockfalls end, low stones drop in far less often.")}
            </p>
            <p>{t("Spin with the round button, or press Space; press again to skip to the end. Turbo plays each spin faster, and holding Space keeps spinning until you let go. The arrows change the stake; Auto plays 10 to 100 spins.")}</p>
            <p>{t("A spin, with every free spin it gives, pays at most {times} times the stake. The free spins play out with the spin that gave them, so a spin is settled at once, even if you leave.", { times: state.game.maxWin.toLocaleString() })}</p>
            <p className="muted">{t("Pays back about {rate}% of what's staked, over many spins.", { rate: state.game.payoutRate })}</p>
          </RulesSheet>
        ) : null
      }
    />
  );
}
