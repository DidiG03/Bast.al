"use client";

import { Fredoka } from "next/font/google";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { HouseHistory, HousePage, RulesSheet, useHouseGame } from "./house-game";
import { useI18n } from "./i18n-provider";
import { PageLoading } from "./loading-spinner";
import { DEEP_NAMES, DeepIcon } from "./deep-symbols";
import { slotSound } from "./slot-sounds";
import { useCasinoSession } from "./use-casino-session";
import { FullScreenIcon, useFullScreen } from "./use-full-screen";
import { useGameKeys } from "./use-game-keys";
import type { DeepCell, DeepHigh, DeepJackpot, DeepRecord, DeepSpinPlay, DeepSpinResult, DeepState } from "../lib/api";
import { formatMoney } from "../lib/format";
import "@fontsource/lilita-one/400.css";
import "./casino-deep.css";

/** The rounded, heavy letters on the creatures' paper price tags. */
const tagFont = Fredoka({ subsets: ["latin"], weight: "700", variable: "--deep-tag-font" });

const GAME = "Fishin' Bonanza";
const REELS = 5;
const ROWS = 3;
/** A cell's number in the API's results: reel × 3 + row. */
const cellOf = (reel: number, row: number) => reel * ROWS + row;
const reelOf = (cell: number) => Math.floor(cell / ROWS);
const rowOf = (cell: number) => cell % ROWS;

/**
 * How the reels move, ms: they all start together, hold a beat, speed up into a fast run, and stop one by one,
 * left to right, each slowing smoothly to rest. Speeds in symbols a second. Turbo never makes the reels move faster: they
 * spin at the same speed, speed up and slow down the same way, but run for less time and stop closer together.
 */
const SPIN_HOLD_MS = 90;
const SPIN_SPEED_UP_MS = 300;
const SPIN_RUN_MS = 550;
const SPIN_SLOW_DOWN_MS = 450;
const REEL_STAGGER_MS = 420;
const SPIN_SPEED = 20;
const SHOW_WIN_MS = 1300;
const FLIGHT_MS = 620;
const BETWEEN_FREE_MS = 450;
/** Each winning line has the reels to itself for this long, one after another, with its amount on its last symbol. */
const LINE_MS = 1300;
/** The spin's total win counts up over the reels in this long. */
const TALLY_MS = 1400;
/**
 * The scatter tease: once two clams are down in a paid spin, each reel still to stop runs this much longer, one at a
 * time, glowing, while the rest of the reels go dim.
 */
const TEASE_MS = 1300;
/** Turbo: every pause this much shorter. */
const TURBO = 0.45;
/** Turbo's spin: the full-speed run and the gaps between the reels' stops this much shorter (the speed never changes). */
const TURBO_RUN = 0.15;
const TURBO_STAGGER = 0.3;
const AUTO_COUNTS = [5, 10, 25, 50, 100] as const;
/** Holding the spin button this long opens autoplay. */
const HOLD_MS = 550;
/** A round that pays this many times its bet or more gets a celebration, with the biggest title it reaches. */
const BIG_WINS = [
  { times: 100, title: "Leviathan win!" },
  { times: 50, title: "Mega win!" },
  { times: 20, title: "Big win!" },
] as const;
const AUTO_CONTINUE_MS = 2400;

/** How often each symbol runs past while the reels spin; looks only, the server decides where they stop. */
const RUN_WEIGHTS: Array<[DeepCell, number]> = [
  ["SWORDFISH", 3],
  ["JELLYFISH", 4],
  ["SEAHORSE", 5],
  ["NAUTILUS", 5],
  ["ANCHOR", 8],
  ["HELM", 8],
  ["COMPASS", 9],
  ["BOTTLE", 9],
  ["GLOWFISH", 6],
  ["CLAM", 2],
];
const RUN_WEIGHTS_FREE: Array<[DeepCell, number]> = [...RUN_WEIGHTS, ["ANGLER", 2]];
/** Once the meter's last stage is lit, clams land as glowfish: none run past either. */
const RUN_WEIGHTS_FISH: Array<[DeepCell, number]> = RUN_WEIGHTS_FREE.filter(([cell]) => cell !== "CLAM");

const HIGH: readonly DeepCell[] = ["SWORDFISH", "JELLYFISH", "SEAHORSE", "NAUTILUS"];
const isCreature = (cell: DeepCell): cell is DeepHigh => HIGH.includes(cell);
/** Creatures whose cash tag shows on every spin, not only in free spins: the turtle (swordfish), the octopus (jellyfish), the ray (seahorse) and the crab (nautilus). */
const ALWAYS_TAGGED: readonly DeepCell[] = ["SWORDFISH", "JELLYFISH", "SEAHORSE", "NAUTILUS"];
/** Creatures with their own win animation: a clip that takes the symbol's place while its win shows. */
const WIN_CLIPS: Partial<Record<DeepCell, string>> = {
  JELLYFISH: "/casino/deep/symbols/octopus-win.mp4",
  SWORDFISH: "/casino/deep/symbols/turtle-win.mp4",
  GLOWFISH: "/casino/deep/symbols/glowfish-win.mp4",
};
const JACKPOT_NAMES: Record<DeepJackpot, string> = { MINI: "Mini", MINOR: "Minor", MAJOR: "Major" };

/** The creatures lit once this many of the meter's stages are. */
const litAt = (stages: DeepState["game"]["stages"], stage: number) => stages.slice(0, stage).flatMap((s) => (s.lights ? [s.lights] : []));

type Slot = { cell: DeepCell; value: number };
/** The reels shown before the first spin: nothing on them wins. */
const OPENING: Slot[][] = [
  ["ANCHOR", "SEAHORSE", "COMPASS"],
  ["BOTTLE", "GLOWFISH", "NAUTILUS"],
  ["JELLYFISH", "HELM", "CLAM"],
  ["COMPASS", "BOTTLE", "SWORDFISH"],
  ["GLOWFISH", "JELLYFISH", "ANCHOR"],
].map((reel) => reel.map((cell, row) => ({ cell: cell as DeepCell, value: cell === "GLOWFISH" ? (row === 1 ? 5 : 10) : 0 })));

const slotsOf = (spin: DeepSpinPlay): Slot[][] => spin.grid.map((reel, r) => reel.map((cell, row) => ({ cell, value: spin.values[r][row] })));

/** A win in money: times the bet, rounded down to the cent like the server. */
const moneyOf = (times: number, bet: number) => Math.floor(times * bet * 100 + 1e-6) / 100;
/** An amount on a fish tag or the bar: the number only, the currency being the site's (ALL). */
const plain = (value: number) => formatMoney(value).split(" ")[0];

/** The screens over the game: free spins won, a stage of the lamp meter, the treasure, what the free spins won, a big win. */
type Screen =
  | { kind: "free"; count: number }
  | { kind: "stage"; added: number; lights: DeepHigh | null; value: number }
  | { kind: "treasure"; name: DeepJackpot; amount: number }
  | { kind: "end"; amount: number; spins: number }
  | { kind: "big"; amount: number; title: string };

/** A glowfish's value flying to an angler: from and to are cells. */
type Flight = { id: number; from: number; to: number; text: string; delay: number };

function pickRun(weights: Array<[DeepCell, number]>, fishValues: number[]): Slot {
  const total = weights.reduce((sum, [, w]) => sum + w, 0);
  let roll = Math.random() * total;
  for (const [cell, w] of weights) {
    if ((roll -= w) < 0) return { cell, value: cell === "GLOWFISH" ? fishValues[Math.floor(Math.random() * Math.min(5, fishValues.length))] : 0 };
  }
  return { cell: "ANCHOR", value: 0 };
}

/** A number counting up to `to`: a big win's amount. */
function CountUp({ to, ms = 1600, bare = false }: { to: number; ms?: number; bare?: boolean }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setShown(to);
      return;
    }
    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const progress = Math.min(1, (now - start) / ms);
      setShown(Math.round(to * (1 - (1 - progress) ** 3) * 100) / 100);
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [to, ms]);
  return <>{bare ? plain(shown) : formatMoney(shown)}</>;
}

/** The water behind the cabinet: a short loop, with a still of the same scene until it plays. */
const BACKGROUND = { video: "/casino/deep/background.mp4", poster: "/casino/deep/background.jpg" };
/** Fishin' Bonanza's background music, looped while the game is open. */
const MUSIC = "/casino/deep/music.m4a";
/** The sounds of the turbo (boost) button switching on and off. */
const BOOST_SOUNDS = { on: "/casino/deep/booston.m4a", off: "/casino/deep/boostoff.m4a" };
/**
 * The opening screen's panel: the anchors, the rope and the START porthole in one picture, with the two mode lights
 * cut out of it so the chosen one can glow. Positions are in the picture's own pixels (1730 × 576).
 */
/** The game's sign in the top left: the name on a wooden board. */
const SIGN = "/casino/deep/sign.webp?v=2";
const START_PANEL = { src: "/casino/deep/start/panel.webp", width: 1730, height: 576 };
/**
 * The modes to choose between on the opening screen, left to right: each has its light on the panel, and may have a
 * picture shown above START while it's the one chosen.
 */
const MODES: ReadonlyArray<{
  light: string;
  x: number;
  y: number;
  picture?: string;
  headline?: { src: string; text: string };
}> = [
  {
    light: "/casino/deep/start/light-red.webp",
    x: 555,
    y: 89,
    picture: "/casino/deep/start/mode-red.webp",
    headline: { src: "/casino/deep/start/headline-red.webp", text: "Reel in cash prizes" },
  },
  {
    light: "/casino/deep/start/light-blue.webp",
    x: 1124,
    y: 88,
    picture: "/casino/deep/start/mode-blue.webp",
    headline: { src: "/casino/deep/start/headline-blue.webp", text: "Net more free games and better cash prizes!" },
  },
];
const MODE_LIGHT_SIZE = 83;
/** The shuffle of the reels spinning: it starts with the spin and is cut off when the last reel stops. */
const SHUFFLE_SOUND = "/casino/deep/shuffle.m4a";

function DeepScreen({ screen, onPress }: { screen: Screen; onPress: () => void }) {
  const { t } = useI18n();
  return (
    <div className={`deep-screen is-${screen.kind}`} role="dialog" aria-modal="true" aria-live="assertive" onClick={onPress}>
      <div className="deep-plaque">
        {screen.kind === "free" ? (
          <>
            <span className="deep-plaque-icon" aria-hidden="true">
              <DeepIcon cell="CLAM" />
            </span>
            <h2>{t("The deep opens!")}</h2>
            <p className="deep-plaque-big">{screen.count}</p>
            <p className="deep-plaque-line">{t("Free spins")}</p>
            <p className="deep-plaque-note">{t("Anglers collect every glowfish. Every 3 clams light the lamp meter: more spins, and sea creatures worth cash.")}</p>
          </>
        ) : screen.kind === "stage" ? (
          <>
            <span className="deep-plaque-icon" aria-hidden="true">
              <DeepIcon cell={screen.lights ?? "GLOWFISH"} />
            </span>
            <h2>{t("The lamp burns brighter!")}</h2>
            <p className="deep-plaque-big">+{screen.added}</p>
            <p className="deep-plaque-line">{t("Free spins")}</p>
            <p className="deep-plaque-note">
              {screen.lights
                ? t("Every {name} now carries {amount} for the angler.", { name: t(DEEP_NAMES[screen.lights]), amount: formatMoney(screen.value) })
                : t("Every clam now lands as a glowfish!")}
            </p>
          </>
        ) : screen.kind === "treasure" ? (
          <>
            <span className="deep-plaque-chest" aria-hidden="true">
              <TreasureChest />
            </span>
            <h2>{t("The treasure opens!")}</h2>
            <p className="deep-plaque-line">{t("{name} prize", { name: t(JACKPOT_NAMES[screen.name]) })}</p>
            <p className="deep-plaque-big is-money">
              <CountUp to={screen.amount} />
            </p>
          </>
        ) : screen.kind === "end" ? (
          <>
            <h2>{t("Back to the surface")}</h2>
            <p className="deep-plaque-line">{t("You have won")}</p>
            <p className="deep-plaque-big is-money">{formatMoney(screen.amount)}</p>
            <p className="deep-plaque-line">{t("In {count} free spins", { count: screen.spins })}</p>
          </>
        ) : (
          <>
            <h2 className="deep-plaque-title">{t(screen.title)}</h2>
            <p className="deep-plaque-big is-money">
              <CountUp to={screen.amount} />
            </p>
          </>
        )}
        <p className="deep-plaque-press">{t("Press anywhere to continue")}</p>
      </div>
    </div>
  );
}

/**
 * The opening screen: the water behind the cabinet, and the START panel at the bottom. The anchors either side step
 * through the modes (so do the arrow keys), a light picks its mode straight away, and START (or Space) opens the game.
 */
function OpeningScreen({ mode, onMode, onStart }: { mode: number; onMode: (mode: number) => void; onStart: () => void }) {
  const { t } = useI18n();
  const { width, height } = START_PANEL;
  const step = (by: number) => onMode((mode + by + MODES.length) % MODES.length);
  const box = (x: number, y: number, w: number, h: number) => ({
    left: `${(x / width) * 100}%`,
    top: `${(y / height) * 100}%`,
    width: `${(w / width) * 100}%`,
    height: `${(h / height) * 100}%`,
  });
  const { picture, headline } = MODES[mode] ?? {};
  return (
    <div className="deep-opening">
      <div className="deep-mode-picture">
        {/* eslint-disable-next-line @next/next/no-img-element -- the chosen mode's picture, sized to the room above START */}
        {picture ? <img key={picture} className="deep-mode-art" src={picture} alt="" draggable={false} /> : null}
        {headline ? (
          // eslint-disable-next-line @next/next/no-img-element -- the chosen mode's headline, between its picture and START
          <img key={headline.src} className="deep-mode-headline" src={headline.src} alt={t(headline.text)} draggable={false} />
        ) : null}
      </div>
      <div className="deep-start-panel" style={{ aspectRatio: `${width} / ${height}` }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- the panel art, laid out by its own proportions */}
        <img className="deep-start-art" src={START_PANEL.src} alt="" draggable={false} />
        {MODES.map((m, i) => (
          <button
            key={m.light}
            type="button"
            className={`deep-start-light${i === mode ? " is-on" : ""}`}
            style={box(m.x, m.y, MODE_LIGHT_SIZE, MODE_LIGHT_SIZE)}
            aria-pressed={i === mode}
            aria-label={t("Mode {number}", { number: i + 1 })}
            onClick={() => onMode(i)}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- the light, cut from the panel art */}
            <img src={m.light} alt="" draggable={false} />
          </button>
        ))}
        <button type="button" className="deep-start-anchor is-left" style={box(85, 205, 440, 360)} data-key="ArrowLeft" aria-label={t("Previous mode")} onClick={() => step(-1)} />
        <button type="button" className="deep-start-anchor is-right" style={box(1205, 205, 440, 360)} data-key="ArrowRight" aria-label={t("Next mode")} onClick={() => step(1)} />
        <button type="button" className="deep-start-go" style={box(640, 52, 480, 480)} data-key="Space Enter" aria-label={t("Start")} onClick={onStart} />
      </div>
    </div>
  );
}

/** The treasure chest, drawn plainly (no filters: it animates in Safari too). */
function TreasureChest() {
  return (
    <svg viewBox="0 0 120 100">
      <path d="M14 46h92v42a6 6 0 0 1-6 6H20a6 6 0 0 1-6-6Z" fill="#8a4b12" stroke="#3a1e04" strokeWidth="4" />
      <path d="M14 46a46 30 0 0 1 92 0Z" fill="#b8661a" stroke="#3a1e04" strokeWidth="4" />
      <path d="M14 58h92M14 80h92" stroke="#e6b23c" strokeWidth="6" />
      <path d="M30 18v76M90 18v76" stroke="#e6b23c" strokeWidth="6" />
      <rect x="50" y="40" width="20" height="24" rx="4" fill="#ffe55c" stroke="#3a1e04" strokeWidth="3" />
      <circle cx="60" cy="50" r="3.5" fill="#3a1e04" />
      <circle cx="38" cy="30" r="3" fill="#fffbe0" />
      <circle cx="84" cy="26" r="2.4" fill="#fffbe0" />
    </svg>
  );
}

/** The lamp meter: a lamp for each clam towards the next stage, and what each stage gives. */
function LampMeter({ clams, stage, perStage, stages }: { clams: number; stage: number; perStage: number; stages: DeepState["game"]["stages"] }) {
  const { t } = useI18n();
  const top = stage >= stages.length;
  const lamps = top ? perStage : clams - stage * perStage;
  return (
    <div className="deep-meter" aria-label={t("Lamp meter: {count} of {all} clams to the next stage", { count: lamps, all: perStage })}>
      <div className="deep-lamps">
        {Array.from({ length: perStage }, (_, i) => (
          <span key={i} className={i < lamps ? "is-lit" : undefined} />
        ))}
      </div>
      <div className="deep-levels">
        {stages.map((s, i) => (
          <span key={i} className={i === stage ? "is-on" : i < stage ? "is-past" : undefined} title={s.lights ? t(DEEP_NAMES[s.lights]) : t("Clams turn into glowfish")}>
            <DeepIcon cell={s.lights ?? "GLOWFISH"} />+{s.spins}
          </span>
        ))}
      </div>
    </div>
  );
}

export function DeepGame() {
  useCasinoSession("deep", GAME);
  const { t, tn } = useI18n();
  const g = useHouseGame<DeepState>("/casino/deep");
  const { ref: cabinet, mode: fullScreen, toggle: toggleFullScreen } = useFullScreen<HTMLElement>();
  /** What each reel shows: its three symbols at rest, or a long strip while it spins. */
  const [strips, setStrips] = useState<Slot[][]>(OPENING);
  const stripsRef = useRef(strips);
  const [marks, setMarks] = useState<Map<number, string>>(new Map());
  const [flights, setFlights] = useState<Flight[]>([]);
  const [catches, setCatches] = useState<Map<number, string>>(new Map());
  /** The winning line on show: its amount, on the line's last symbol. */
  const [plaque, setPlaque] = useState<{ cell: number; text: string } | null>(null);
  /** The spin's win, counting up in big gold numbers over the reels, then fading out. */
  const [tally, setTally] = useState<{ id: number; amount: number; out: boolean } | null>(null);
  const reelsNode = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState<{ text: string; tone?: "win" | "free" } | null>(null);
  const [free, setFree] = useState<{ left: number; stage: number; clams: number; won: number; played: number } | null>(null);
  const [screen, setScreen] = useState<Screen | null>(null);
  const [playing, setPlaying] = useState(false);
  const [rules, setRules] = useState(false);
  const [autoLeft, setAutoLeft] = useState(0);
  const [autoMenu, setAutoMenu] = useState(false);
  const [betMenu, setBetMenu] = useState(false);
  const [turbo, setTurbo] = useState(false);
  /** The opening screen shows until the Player presses START; the mode is what they chose on it. */
  const [opening, setOpening] = useState(true);
  const [mode, setMode] = useState(0);
  const rail = useRef<HTMLDivElement>(null);
  /** Holding the spin button down opens autoplay; the click that ends the hold doesn't spin. */
  const holdTimer = useRef(0);
  const held = useRef(false);
  const pressRef = useRef<(() => void) | null>(null);
  const skip = useRef(false);
  const alive = useRef(true);
  const speed = useRef(1);
  speed.current = turbo ? TURBO : 1;
  const autoRef = useRef(0);
  autoRef.current = autoLeft;
  const stripNodes = useRef<Array<HTMLDivElement | null>>([]);
  const running = useRef(new Set<Animation>());
  const drawn = useRef<Array<() => void>>([]);
  const reducedMotion = useRef(false);
  const nextId = useRef(1);

  useEffect(() => {
    alive.current = true;
    reducedMotion.current = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    // The game's music: it starts as the game opens (or on the first tap, if the browser holds it back) and stops when they leave.
    slotSound.startMusic(MUSIC);
    slotSound.preload(BOOST_SOUNDS.on);
    slotSound.preload(BOOST_SOUNDS.off);
    slotSound.preload(SHUFFLE_SOUND);
    return () => {
      alive.current = false;
      slotSound.stopMusic();
      pressRef.current?.();
    };
  }, []);

  useEffect(() => () => window.clearTimeout(holdTimer.current), []);

  // Autoplay stops when the page is hidden: nobody is watching.
  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && setAutoLeft(0);
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, []);

  useGameKeys(rules || betMenu);
  useFitScreen(cabinet, fullScreen !== "off", !!g.state, opening);

  /** Waits (shorter in turbo), unless the Player asked to skip to the end or the page is hidden. */
  const wait = useCallback((ms: number) => (skip.current || document.hidden ? Promise.resolve() : new Promise<void>((resolve) => window.setTimeout(resolve, ms * speed.current))), []);

  /** Puts a screen over the game until the Player presses anywhere; in autoplay or after a skip it goes on by itself. */
  const announce = useCallback((next: Screen, autoMs?: number) => {
    if (!alive.current || document.hidden) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let timer = 0;
      const done = () => {
        window.clearTimeout(timer);
        if (pressRef.current === done) pressRef.current = null;
        if (alive.current) setScreen(null);
        resolve();
      };
      pressRef.current = done;
      setScreen(next);
      const auto = skip.current ? 1000 : autoMs ?? (autoRef.current > 0 ? AUTO_CONTINUE_MS : null);
      if (auto !== null) timer = window.setTimeout(done, auto * speed.current);
    });
  }, []);

  // Once new strips are on screen (and before they're painted), whoever waited for them carries on.
  useLayoutEffect(() => {
    const waiting = drawn.current;
    drawn.current = [];
    for (const resolve of waiting) resolve();
  }, [strips]);

  const draw = useCallback(
    (next: Slot[][]) =>
      new Promise<void>((resolve) => {
        drawn.current.push(resolve);
        stripsRef.current = next;
        setStrips(next);
      }),
    [],
  );

  const moving = () => !skip.current && !document.hidden && !reducedMotion.current;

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

  /** Spins the reels from what they show to `target`: each reel runs a strip of symbols and stops, left to right. */
  const spinTo = useCallback(
    async (target: Slot[][], weights: Array<[DeepCell, number]>, fishValues: number[], tease = false) => {
      const before = stripsRef.current.map((reel) => reel.slice(-ROWS));
      if (!moving()) {
        await draw(target);
        return;
      }
      // How far each reel runs, in symbols: the speed-up and slow-down each cover half what the full speed would.
      const rampIn = (SPIN_SPEED * SPIN_SPEED_UP_MS) / 2000;
      const rampOut = (SPIN_SPEED * SPIN_SLOW_DOWN_MS) / 2000;
      // Turbo shortens only how long they run at full speed (and the gaps between stops): the speed stays the same.
      const fast = speed.current < 1;
      const runMs = SPIN_RUN_MS * (fast ? TURBO_RUN : 1);
      const staggerMs = REEL_STAGGER_MS * (fast ? TURBO_STAGGER : 1);
      // The scatter tease: in a paid spin, every reel that stops after the second clam runs on, one at a time.
      const clamsBefore = target.map((_, reel) => target.slice(0, reel).filter((cells) => cells.some((slot) => slot.cell === "CLAM")).length);
      const teaseMs = TEASE_MS * (fast ? 0.5 : 1);
      let teased = 0;
      const extraMs = target.map((_, reel) => (tease && clamsBefore[reel] >= 2 ? ++teased * teaseMs : teased * teaseMs));
      const isTease = target.map((_, reel) => tease && clamsBefore[reel] >= 2);
      const distances = target.map((_, reel) => Math.round(rampIn + (SPIN_SPEED * (runMs + reel * staggerMs + extraMs[reel])) / 1000 + rampOut));
      // Each strip reads top to bottom: where it stops, the run, then what was showing (where it starts).
      const runs = distances.map((distance) => distance - ROWS);
      const stopShuffle = slotSound.startSample(SHUFFLE_SOUND);
      // When each reel comes to rest, ms from the start: the same sum its animation makes below.
      const stopsAt = distances.map((distance) => SPIN_HOLD_MS + SPIN_SPEED_UP_MS + ((distance - rampIn - rampOut) / SPIN_SPEED) * 1000 + SPIN_SLOW_DOWN_MS);
      const teaseTimers: number[] = [];
      const reelsEl = reelsNode.current;
      const endTease = () => {
        teaseTimers.forEach((timer) => window.clearTimeout(timer));
        reelsEl?.classList.remove("is-teasing");
        reelsEl?.querySelectorAll(".deep-reel.is-tease").forEach((node) => node.classList.remove("is-tease"));
      };
      if (isTease.some(Boolean) && reelsEl) {
        // A teased reel glows from the moment the reel before it stops until it stops itself.
        isTease.forEach((on, reel) => {
          if (!on) return;
          const node = reelsEl.children[reel];
          teaseTimers.push(
            window.setTimeout(() => {
              reelsEl.classList.add("is-teasing");
              node?.classList.add("is-tease");
            }, stopsAt[reel - 1] ?? 0),
            window.setTimeout(() => node?.classList.remove("is-tease"), stopsAt[reel]),
          );
        });
      }
      await draw(target.map((reel, r) => [...reel, ...Array.from({ length: runs[r] }, () => pickRun(weights, fishValues)), ...before[r]]));
      const animations = target.map((_, reel) => {
        const node = stripNodes.current[reel];
        if (!node || typeof node.animate !== "function") return null;
        const length = runs[reel] + ROWS * 2;
        const distance = distances[reel];
        // The full-speed stretch takes whatever time the whole symbols left need, so the speed never jumps.
        const run = ((distance - rampIn - rampOut) / SPIN_SPEED) * 1000;
        const total = SPIN_HOLD_MS + SPIN_SPEED_UP_MS + run + SPIN_SLOW_DOWN_MS;
        const at = (cells: number) => `translateY(${((cells - (length - ROWS)) / length) * 100}%)`;
        const from = at(0);
        node.style.transform = from;
        const animation = node.animate(
          [
            { transform: from, offset: 0 },
            // Quadratic ease-in and ease-out: they end and start at exactly the full speed.
            { transform: from, offset: SPIN_HOLD_MS / total, easing: "cubic-bezier(0.333, 0, 0.667, 0.333)" },
            { transform: at(rampIn), offset: (SPIN_HOLD_MS + SPIN_SPEED_UP_MS) / total, easing: "linear" },
            { transform: at(distance - rampOut), offset: (total - SPIN_SLOW_DOWN_MS) / total, easing: "cubic-bezier(0.333, 0.667, 0.667, 1)" },
            { transform: "translateY(0%)", offset: 1 },
          ],
          { duration: total },
        );
        running.current.add(animation);
        // While it runs at full speed the symbols smear (stretched and faded: no filters, for Safari).
        const fastOn = window.setTimeout(() => node.classList.add("is-fast"), SPIN_HOLD_MS + SPIN_SPEED_UP_MS * 0.6);
        const fastOff = window.setTimeout(() => node.classList.remove("is-fast"), total - SPIN_SLOW_DOWN_MS * 0.6);
        const settle = () => {
          window.clearTimeout(fastOn);
          window.clearTimeout(fastOff);
          node.classList.remove("is-fast");
          running.current.delete(animation);
          node.style.transform = "";
          if (alive.current && !skip.current) slotSound.reelStop(reel);
        };
        animation.finished.then(settle, settle);
        return animation;
      });
      await Promise.all(animations.map((animation) => animation?.finished.then(() => undefined, () => undefined)));
      stopShuffle();
      endTease();
      await draw(target);
    },
    [draw],
  );

  /** The angler's catch: each cash value (glowfish and lit creatures) flies into each angler in turn, and the angler shows what it caught. */
  const collect = useCallback(
    async (spin: DeepSpinPlay, stake: number, creatureValues: Record<DeepHigh, number>) => {
      const c = spin.collect;
      if (!c) return;
      const cashOf = (cell: number) => {
        const symbol = spin.grid[reelOf(cell)][rowOf(cell)];
        return isCreature(symbol) ? creatureValues[symbol] : spin.values[reelOf(cell)][rowOf(cell)];
      };
      const caught = new Map<number, string>();
      for (const angler of c.anglers) {
        const batch: Flight[] = c.fish.map((fish, i) => ({
          id: nextId.current++,
          from: fish,
          to: angler,
          text: plain(moneyOf(cashOf(fish), stake)),
          delay: i * 90,
        }));
        if (moving()) {
          setFlights(batch);
          slotSound.coinPop(1);
          await wait(FLIGHT_MS + batch.length * 90);
          setFlights([]);
        }
        caught.set(angler, plain(moneyOf(c.total, stake)));
        setCatches(new Map(caught));
        slotSound.coinPop(2);
        await wait(250);
      }
    },
    [wait],
  );

  /** Marks the wins on a landed spin and adds them to the balance; resolves once they've been shown a moment, unmarked. */
  const present = useCallback(
    async (spin: DeepSpinPlay, stake: number, shown: { balance: number }) => {
      const next = new Map<number, string>();
      for (const won of spin.lines) {
        const shape = g.state!.game.lineShapes[won.line];
        for (let reel = 0; reel < won.count; reel++) next.set(cellOf(reel, shape[reel]), "win");
      }
      if (spin.scatter) for (const cell of spin.scatter.cells) next.set(cell, "scatter");
      let anglers = 0;
      if (spin.free) {
        for (const cell of spin.collect?.fish ?? []) next.set(cell, "fish");
        for (const cell of spin.clams) next.set(cell, "scatter");
        spin.grid.forEach((reel, r) =>
          reel.forEach((cell, row) => {
            if (cell === "ANGLER") {
              anglers++;
              next.set(cellOf(r, row), "angler");
            }
          }),
        );
      }
      // Scatters, glowfish and anglers show all at once; line wins come after, one line at a time.
      const others = new Map(Array.from(next).filter(([, mark]) => mark !== "win"));
      if (others.size > 0) setMarks(next);
      const lineWin = spin.lines.reduce((sum, won) => sum + won.win, 0);
      if (spin.collect) await collect(spin, stake, g.state!.game.creatureValues);
      // The treasure is added once its own screen shows it.
      const won = moneyOf(spin.win - (spin.meter?.jackpot?.win ?? 0), stake);
      if (won > 0) {
        shown.balance = Math.round((shown.balance + won) * 100) / 100;
        g.setBalance(shown.balance);
        slotSound.coins(Math.min(2400, 600 + won * 4));
        setMessage({ text: t("Win {amount}", { amount: formatMoney(won) }), tone: "win" });
        if (!skip.current) setTally({ id: nextId.current++, amount: won, out: false });
      } else if (anglers > 0) {
        setMessage({ text: t("The angler found no fish this time") });
      }
      if (others.size > 0) await wait(spin.collect ? SHOW_WIN_MS : 700);
      // Each winning line in turn: just its symbols lit, framed, with what it paid on its last one.
      if (spin.lines.length > 0) {
        const shapes = g.state!.game.lineShapes;
        for (const line of spin.lines) {
          if (skip.current || !alive.current) break;
          const shape = shapes[line.line];
          const cells = new Map<number, string>();
          for (let reel = 0; reel < line.count; reel++) cells.set(cellOf(reel, shape[reel]), "win");
          setMarks(cells);
          setPlaque({ cell: cellOf(line.count - 1, shape[line.count - 1]), text: plain(moneyOf(line.win, stake)) });
          await wait(spin.lines.length === 1 ? Math.max(LINE_MS, SHOW_WIN_MS) : LINE_MS);
        }
      }
      // Once it's been shown, the dark lifts and the page goes back to normal (the win stays in the bar).
      setPlaque(null);
      setTally((current) => (current ? { ...current, out: true } : current));
      setMarks(new Map());
    },
    [collect, g, t, wait],
  );

  const clearMarks = () => {
    setMarks(new Map());
    setPlaque(null);
    setTally(null);
    setCatches(new Map());
    setFlights([]);
  };

  const play = useCallback(async () => {
    const state = g.state;
    if (!state || playing || g.stakeProblem) return;
    slotSound.unlock();
    skip.current = false;
    setPlaying(true);
    setAutoMenu(false);
    clearMarks();
    setMessage({ text: t("Good luck!") });
    const stake = g.stake;
    if (autoRef.current > 0) setAutoLeft((left) => Math.max(0, left - 1));
    const result = await g.send<DeepSpinResult>("spin", { bet: stake });
    if (!result || !alive.current) {
      setPlaying(false);
      setAutoLeft(0);
      setMessage(null);
      return;
    }
    const round = result.round;
    const shown = { balance: Math.round((result.balance - result.win) * 100) / 100 };
    g.setBalance(shown.balance);
    try {
      const [first, ...frees] = round.spins;
      await spinTo(slotsOf(first), RUN_WEIGHTS, state.game.fishValues, true);
      await present(first, stake, shown);
      if (frees.length > 0 && first.scatter) {
        slotSound.freeSpinsWon();
        await announce({ kind: "free", count: first.scatter.spins });
        let won = 0;
        setFree({ left: first.scatter.spins, stage: 0, clams: 0, won: 0, played: 0 });
        let stage = 0;
        for (let index = 0; index < frees.length; index++) {
          const spin = frees[index];
          if (!alive.current) break;
          clearMarks();
          setFree((current) => (current ? { ...current, left: current.left - 1, played: index + 1 } : current));
          setMessage({ text: tn(spin.meter?.left ?? 0, "{count} free spin left", "{count} free spins left"), tone: "free" });
          await spinTo(slotsOf(spin), stage >= state.game.stages.length ? RUN_WEIGHTS_FISH : RUN_WEIGHTS_FREE, state.game.fishValues);
          await present(spin, stake, shown);
          won = Math.round((won + moneyOf(spin.win, stake)) * 100) / 100;
          const meter = spin.meter;
          if (!meter) continue;
          setFree((current) => (current ? { ...current, left: meter.left, stage: meter.stage, clams: meter.clams, won } : current));
          // Each stage lit gets its own screen (a spin with 6 clams can light two), then the treasure if it opened.
          for (; stage < meter.stage; stage++) {
            const reached = state.game.stages[stage];
            slotSound.freeSpinsWon();
            await announce({ kind: "stage", added: reached.spins, lights: reached.lights, value: reached.lights ? moneyOf(state.game.creatureValues[reached.lights], stake) : 0 }, 2000);
          }
          if (meter.jackpot) {
            const prize = moneyOf(meter.jackpot.win, stake);
            slotSound.coins(2400);
            await announce({ kind: "treasure", name: meter.jackpot.name, amount: prize }, 2600);
            shown.balance = Math.round((shown.balance + prize) * 100) / 100;
            g.setBalance(shown.balance);
          }
          await wait(BETWEEN_FREE_MS);
        }
        clearMarks();
        await announce({ kind: "end", amount: moneyOf(round.spins.slice(1).reduce((sum, spin) => sum + spin.win, 0), stake), spins: frees.length });
        setFree(null);
      }
      const times = result.win / stake;
      const big = BIG_WINS.find((tier) => times >= tier.times);
      if (big) await announce({ kind: "big", amount: result.win, title: big.title }, autoRef.current > 0 ? AUTO_CONTINUE_MS : undefined);
      setMessage(result.win > 0 ? { text: t("Win {amount}", { amount: formatMoney(result.win) }), tone: "win" } : { text: t("No win this spin") });
    } finally {
      setFree(null);
      g.setBalance(result.balance);
      g.tally(result.cost, result.win);
      g.setState((current) =>
        current
          ? {
              ...current,
              balance: result.balance,
              recent: [
                { id: result.id, bet: result.cost, win: result.win, createdAt: new Date().toISOString(), round: { game: "deep" as const, win: round.win, capped: round.capped, freeSpins: round.freeSpins, jackpot: round.jackpot } },
                ...current.recent,
              ].slice(0, 20),
            }
          : current,
      );
      skip.current = false;
      setPlaying(false);
    }
  }, [g, playing, spinTo, present, announce, wait, t, tn]);

  // Autoplay: the next spin a moment after the last round ends, until its count runs out.
  useEffect(() => {
    if (autoLeft <= 0 || playing || !g.state) return;
    if (g.stakeProblem || g.state.closed) {
      setAutoLeft(0);
      return;
    }
    const timer = window.setTimeout(() => void play(), 450 * speed.current);
    return () => window.clearTimeout(timer);
  }, [autoLeft, playing, g.state, g.stakeProblem, play]);

  const spinOrSkip = () => {
    if (screen) {
      pressRef.current?.();
      return;
    }
    if (playing) {
      skip.current = true;
      finishMoves();
      return;
    }
    void play();
  };

  const state = g.state;
  if (!state) return <PageLoading label="Loading the Casino" />;
  const game = state.game;
  const allowed = game.bets.filter((value) => value <= state.tableMax);
  const pickStake = (next: number) => {
    if (next !== g.stake) g.setStake(next);
    setBetMenu(false);
  };
  const canChange = !playing && autoLeft === 0;
  const canAuto = canChange && !g.stakeProblem && !state.closed;
  const startHold = () => {
    held.current = false;
    window.clearTimeout(holdTimer.current);
    if (!canAuto) return;
    holdTimer.current = window.setTimeout(() => {
      held.current = true;
      slotSound.unlock();
      slotSound.click();
      setBetMenu(false);
      setAutoMenu(true);
    }, HOLD_MS);
  };
  const endHold = () => window.clearTimeout(holdTimer.current);
  const litCreatures = free ? litAt(game.stages, free.stage) : [];
  const text = message?.text ?? (g.stakeProblem ?? t("Press spin to dive"));

  const cabinetNode = (
    <section ref={cabinet} className={`deep-cabinet ${tagFont.variable}${free ? " is-free" : ""}${fullScreen !== "off" ? " is-full" : ""}${marks.size > 0 ? " is-showing" : ""}${opening ? " is-opening" : ""}`} aria-label={GAME}>
      {/* A win darkens everything but the symbols that made it. */}
      <span className="deep-shade" aria-hidden="true" />
      <video
        className="deep-bg-video"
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
      <header className="deep-top">
        <Link className="deep-exit" href="/dashboard/casino" aria-label={t("Leave the game")}>
          ‹
        </Link>
        <h2 className="deep-logo">
          {/* eslint-disable-next-line @next/next/no-img-element -- the game's sign, sized by the header */}
          <img src={SIGN} alt={GAME} draggable={false} />
        </h2>
        <button type="button" className="deep-icon-button" onClick={() => void toggleFullScreen()} aria-label={fullScreen === "off" ? t("Full screen") : t("Exit full screen")}>
          <FullScreenIcon exit={fullScreen !== "off"} />
        </button>
      </header>

      {opening ? (
        <OpeningScreen
          mode={mode}
          onMode={(next) => {
            slotSound.unlock();
            slotSound.click();
            setMode(next);
          }}
          onStart={() => {
            slotSound.unlock();
            slotSound.click();
            setOpening(false);
          }}
        />
      ) : (
        <>
          <div className="deep-stage">
            <button type="button" className="deep-info" onClick={() => setRules(true)} aria-label={t("Pays and rules")}>
              {/* eslint-disable-next-line @next/next/no-img-element -- the rules button art, already the size of the control */}
              <img src="/casino/deep/info.webp" alt="" />
            </button>
            {free ? (
              <div className="deep-side is-count">
                <div className="deep-free-info">
                  <span className="deep-free-label">{t("Free spins left")}</span>
                  <strong>{free.left}</strong>
                  <span className="deep-free-label">{t("Free spins win")}</span>
                  <strong className="is-money">{plain(free.won)}</strong>
                </div>
              </div>
            ) : null}

            <div className="deep-window">
              {/* eslint-disable-next-line @next/next/no-img-element -- the game's sign, standing on the frame's ledge */}
              <img className="deep-window-sign" src={SIGN} alt="" draggable={false} />
              <div className="deep-reels" ref={reelsNode}>
                {strips.map((reel, r) => (
                  <div className="deep-reel" key={r}>
                    <div
                      className="deep-strip"
                      ref={(node) => {
                        stripNodes.current[r] = node;
                      }}
                      style={{ height: `${(reel.length / ROWS) * 100}%` }}
                    >
                      {reel.map((slot, i) => {
                        // Only the last three of a strip are the reel at rest; the cells' marks follow them.
                        const row = i - (reel.length - ROWS);
                        const mark = row >= 0 ? marks.get(cellOf(r, row)) : undefined;
                        const caught = row >= 0 ? catches.get(cellOf(r, row)) : undefined;
                        // In free spins every creature shows its cash value, dim until the meter lights it; some always show their own.
                        const creature = isCreature(slot.cell) && (free || ALWAYS_TAGGED.includes(slot.cell)) ? slot.cell : null;
                        const clip = mark === "win" ? WIN_CLIPS[slot.cell] : undefined;
                        return (
                          <div key={i} data-cell={slot.cell} className={`deep-cell${mark ? ` is-${mark}` : ""}${marks.size > 0 && row >= 0 && !mark ? " is-dim" : ""}${clip ? " has-clip" : ""}`}>
                            {slot.cell === "GLOWFISH" ? (
                              // The glowfish picture has a sticker printed on it: its cash goes on a tag laid exactly over that sticker.
                              <div className={`deep-fish${clip ? " has-clip" : ""}`}>
                                {clip ? <WinClip src={clip} title={t(DEEP_NAMES[slot.cell])} /> : <DeepIcon cell={slot.cell} title={row >= 0 ? t(DEEP_NAMES[slot.cell]) : undefined} />}
                                <span className="deep-tag is-fish">{slot.value > 0 ? <span className="deep-tag-text">{plain(moneyOf(slot.value, g.stake))}</span> : null}</span>
                              </div>
                            ) : clip ? (
                              <WinClip src={clip} title={t(DEEP_NAMES[slot.cell])} />
                            ) : (
                              <DeepIcon cell={slot.cell} title={row >= 0 ? t(DEEP_NAMES[slot.cell]) : undefined} />
                            )}
                            {mark === "win" ? <LetterZap tile={slot.cell !== "GLOWFISH"} /> : null}
                            {plaque && row >= 0 && plaque.cell === cellOf(r, row) ? <span className="deep-line-win">{plaque.text}</span> : null}
                            {creature ? (
                              <span className={`deep-tag is-label${free && !litCreatures.includes(creature) ? " is-locked" : ""}${clip ? " is-clip" : ""}`}>{plain(moneyOf(game.creatureValues[creature], g.stake))}</span>
                            ) : null}
                            {caught ? <span className="deep-catch">+{caught}</span> : null}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
              {flights.length > 0 ? (
                <div className="deep-flights" aria-hidden="true">
                  {flights.map((flight) => (
                    <FlyingTag key={flight.id} flight={flight} ms={FLIGHT_MS * speed.current} />
                  ))}
                </div>
              ) : null}
              {tally ? (
                <div key={tally.id} className={`deep-tally${tally.out ? " is-out" : ""}`} aria-hidden="true" onAnimationEnd={(event) => event.animationName === "deep-tally-out" && setTally(null)}>
                  <CountUp to={tally.amount} ms={TALLY_MS * speed.current} bare />
                </div>
              ) : null}
            </div>

            {free ? (
              <div className="deep-side is-meter">
                <LampMeter clams={free.clams} stage={free.stage} perStage={game.clamsPerStage} stages={game.stages} />
              </div>
            ) : null}

            <div className="deep-rail" ref={rail}>
              <div className="deep-rail-slot">
                <button
                  type="button"
                  className="deep-round is-bet"
                  onClick={() => {
                    slotSound.unlock();
                    slotSound.click();
                    setAutoMenu(false);
                    setBetMenu((open) => !open);
                  }}
                  disabled={!canChange || allowed.length < 2}
                  aria-expanded={betMenu}
                  aria-label={t("Change the bet")}
                >
                  <BetIcon />
                </button>
              </div>

              <div className="deep-rail-slot">
                <button
                  type="button"
                  className={`deep-spin${playing ? " is-playing" : ""}${autoLeft > 0 ? " is-auto" : ""}`}
                  data-key="Space"
                  onPointerDown={startHold}
                  onPointerUp={endHold}
                  onPointerLeave={endHold}
                  onPointerCancel={endHold}
                  onContextMenu={(event) => event.preventDefault()}
                  onClick={() => {
                    if (held.current) {
                      held.current = false;
                      return;
                    }
                    setAutoMenu(false);
                    setBetMenu(false);
                    // In autoplay a press stops it; the round in play finishes as it is.
                    if (autoLeft > 0) setAutoLeft(0);
                    else spinOrSkip();
                  }}
                  disabled={!playing && !screen && autoLeft === 0 && (Boolean(g.stakeProblem) || Boolean(state.closed))}
                  aria-label={autoLeft > 0 ? t("Stop {count}", { count: autoLeft }) : playing ? t("Skip to the end") : t("Spin")}
                >
                  <SpinFace playing={playing} auto={autoLeft > 0 ? t("Stop {count}", { count: autoLeft }) : null} />
                </button>
              </div>

              <button
                type="button"
                className={`deep-round is-turbo${turbo ? " is-on" : ""}`}
                role="switch"
                aria-checked={turbo}
                aria-label={t("Turbo")}
                disabled={playing}
                onClick={() => {
                  slotSound.unlock();
                  slotSound.sample(turbo ? BOOST_SOUNDS.off : BOOST_SOUNDS.on);
                  setTurbo(!turbo);
                }}
              >
                <TurboIcon on={turbo} />
              </button>
            </div>
          </div>

          <footer className="deep-bar">
            <div className="deep-field">
              <span className="deep-label">{t("Balance")}</span>
              <b>{plain(g.balance)}</b>
            </div>
            <div className={`deep-msg${message?.tone ? ` is-${message.tone}` : ""}`} aria-live="polite">
              {text}
            </div>
            <div className="deep-field">
              <span className="deep-label">{t("Total bet")}</span>
              <b>{plain(g.stake)}</b>
            </div>
          </footer>
        </>
      )}
      {autoMenu && canAuto ? (
        <AutoplayOptions
          onStart={(count) => {
            setAutoMenu(false);
            setAutoLeft(count);
          }}
          onClose={() => setAutoMenu(false)}
        />
      ) : null}
      {betMenu && canChange ? <BetOptions bets={allowed} stake={g.stake} onConfirm={pickStake} onClose={() => setBetMenu(false)} /> : null}
      {screen ? <DeepScreen screen={screen} onPress={() => pressRef.current?.()} /> : null}
      <PageShade target={cabinet} on={marks.size > 0 && fullScreen === "off"} />
    </section>
  );

  return (
    <HousePage
      title={GAME}
      intro={t("5 reels and 10 lines in the deep sea. In free spins the anglerfish collects every glowfish's cash, and clams light its lamp meter: more spins, sea creatures worth cash, and a treasure chest.")}
      closed={state.closed}
      onRules={() => setRules(true)}
      cabinet={cabinetNode}
      history={
        <HouseHistory<DeepRecord>
          title={t("Last spins")}
          help={t("Your newest Fishin' Bonanza spins, with the free spins they gave. They're also in My money, as one Fishin' Bonanza line for each day.")}
          empty="No spins yet."
          rows={state.recent}
          describe={(round) => ({
            head: round && round.win > 0 ? t("{times}× the bet", { times: Math.round(round.win * 100) / 100 }) : t("No win"),
            detail:
              round && round.freeSpins > 0
                ? `${tn(round.freeSpins, "{count} free spin played", "{count} free spins played")}${round.jackpot ? ` · ${t("{name} prize", { name: t(JACKPOT_NAMES[round.jackpot]) })}` : ""}`
                : t("Paid spin"),
          })}
        />
      }
      rules={rules ? <DeepRules game={game} stake={g.stake} onClose={() => setRules(false)} /> : null}
    />
  );
}

/** A creature's win animation, played once in place of its picture. Its tile has its own water and a printed tag,
 * which the creature's own cash tag is laid over. */
function WinClip({ src, title }: { src: string; title: string }) {
  return <video className="deep-icon deep-clip" src={src} autoPlay muted playsInline preload="auto" aria-label={title} />;
}

/**
 * A winning symbol's effect: its tile lights up, bubbles rise through it, and an electric frame crackles round it. The
 * glowfish keeps its own golden tile.
 */
function LetterZap({ tile = true }: { tile?: boolean }) {
  return (
    <>
      {tile ? <span className="deep-zap-tile" aria-hidden="true" /> : null}
      <span className="deep-zap-bubbles" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
      </span>
      <span className="deep-zap" aria-hidden="true">
        <i className="is-top" />
        <i className="is-right" />
        <i className="is-bottom" />
        <i className="is-left" />
      </span>
    </>
  );
}

/** Fits the cabinet to the window, so the whole game shows without scrolling. The reels shrink to the room left between
 * the top and the bar. Phones (a narrow cabinet, with the rail under the reels) keep their natural height. */
function useFitScreen(cabinet: RefObject<HTMLElement | null>, full: boolean, ready: boolean, opening: boolean) {
  useLayoutEffect(() => {
    const el = cabinet.current;
    // The opening screen has no stage: the cabinet is still fitted, so it doesn't jump when the game opens.
    const stage = el?.querySelector<HTMLElement>(".deep-stage");
    if (!el) return;
    const fit = () => {
      if (el.clientWidth <= 640) {
        delete el.dataset.fit;
        el.style.height = "";
        el.style.removeProperty("--deep-stage-h");
        return;
      }
      el.dataset.fit = "";
      // Measured from the top of the page, so it fits when the page is scrolled to the top.
      const top = el.getBoundingClientRect().top + window.scrollY;
      el.style.height = full ? "" : `${Math.max(420, Math.floor(window.innerHeight - top - 14))}px`;
    };
    const observer = new ResizeObserver(() => {
      if (stage && el.dataset.fit !== undefined) el.style.setProperty("--deep-stage-h", `${stage.clientHeight}px`);
    });
    fit();
    if (stage) observer.observe(stage);
    window.addEventListener("resize", fit);
    return () => {
      window.removeEventListener("resize", fit);
      observer.disconnect();
      delete el.dataset.fit;
      el.style.height = "";
      el.style.removeProperty("--deep-stage-h");
    };
  }, [cabinet, full, ready, opening]);
}

/** A glowfish's value flying from its fish to an angler, as a tag. */
function FlyingTag({ flight, ms }: { flight: Flight; ms: number }) {
  const node = useRef<HTMLSpanElement | null>(null);
  const at = (cell: number) => ({ left: `${(reelOf(cell) + 0.5) * (100 / REELS)}%`, top: `${(rowOf(cell) + 0.72) * (100 / ROWS)}%` });
  useLayoutEffect(() => {
    const el = node.current;
    if (!el || typeof el.animate !== "function") return;
    const from = at(flight.from);
    const to = at(flight.to);
    el.animate(
      [
        { left: from.left, top: from.top, transform: "translate(-50%, -50%) scale(1)", opacity: 1 },
        { left: to.left, top: to.top, transform: "translate(-50%, -50%) scale(0.6)", opacity: 0.9 },
      ],
      { duration: ms, delay: flight.delay, easing: "cubic-bezier(0.5, 0, 0.3, 1)", fill: "both" },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const from = at(flight.from);
  return (
    <span ref={node} className="deep-flight" style={{ left: from.left, top: from.top }}>
      {flight.text}
    </span>
  );
}

function DeepRules({ game, stake, onClose }: { game: DeepState["game"]; stake: number; onClose: () => void }) {
  const { t } = useI18n();
  const money = (times: number) => formatMoney(moneyOf(times, stake));
  return (
    <RulesSheet onClose={onClose}>
      <p className="muted" style={{ margin: 0 }}>
        {t("Pays shown for a total bet of {amount}, played on 10 fixed lines. A line pays for 3, 4 or 5 of a symbol in a row from the left reel (the swordfish for 2 as well); only the best win on each line is paid, and wins on different lines add up.", { amount: formatMoney(stake) })}
      </p>
      <div className="casino-paytable">
        {[...game.high, "GLOWFISH" as const, ...game.low].map((symbol) => (
          <div key={symbol} className="casino-pay deep-pay">
            <DeepIcon cell={symbol} />
            <span>{t(DEEP_NAMES[symbol])}</span>
            <span className="casino-pay-amounts">
              {game.linePays[symbol].map((pay, index) =>
                pay > 0 ? (
                  <span key={index}>
                    <b>{index + 2}×</b> {money(pay)}
                  </span>
                ) : null,
              )}
            </span>
          </div>
        ))}
      </div>
      <div className="stack-tight">
        <div className="casino-pay deep-pay">
          <DeepIcon cell="CLAM" />
          <strong>{t("Giant clam")}</strong>
          <span className="casino-pay-amounts">
            {(["3", "4", "5"] as const).map((count) => (
              <span key={count}>
                <b>{count}×</b> {t("{count} free spins", { count: game.scatterSpins[count] })}
              </span>
            ))}
          </span>
        </div>
        <p style={{ margin: 0 }}>{t("Clams land anywhere on the reels, at most one on a reel. They pay nothing themselves; 3 or more in a paid spin start the free spins.")}</p>
      </div>
      <div className="stack-tight">
        <div className="casino-pay deep-pay">
          <DeepIcon cell="GLOWFISH" />
          <strong>{t("Glowfish")}</strong>
          <span className="casino-pay-amounts">
            <span>
              {money(game.fishValues[0])} – {money(game.fishValues[game.fishValues.length - 1])}
            </span>
          </span>
        </div>
        <p style={{ margin: 0 }}>{t("Every glowfish carries a cash value, shown on its tag. Glowfish pay on lines too; in free spins the angler collects their values.")}</p>
      </div>
      <div className="stack-tight">
        <div className="casino-pay deep-pay">
          <DeepIcon cell="ANGLER" />
          <strong>{t("Anglerfish")}</strong>
        </div>
        <p style={{ margin: 0 }}>
          {t("The anglerfish lands only in free spins, at most one on a reel. It's a wild for the sea creatures and the ship's things (not for glowfish or clams), and it collects the cash on the reels: every glowfish, and every sea creature the lamp meter has lit. Two anglers collect it twice.")}
        </p>
      </div>
      <div className="stack-tight">
        <strong>{t("The lamp meter")}</strong>
        <p style={{ margin: 0 }}>{t("In free spins every clam that lands fills the lamp meter. Every {count} clams light a stage, from the next spin on:", { count: game.clamsPerStage })}</p>
        <ol className="deep-rule-stages">
          {game.stages.map((s, i) => (
            <li key={i}>
              <DeepIcon cell={s.lights ?? "GLOWFISH"} />
              <span>
                {t("+{count} free spins", { count: s.spins })} ·{" "}
                {s.lights ? t("every {name} carries {amount}", { name: t(DEEP_NAMES[s.lights]), amount: money(game.creatureValues[s.lights]) }) : t("every clam lands as a glowfish")}
              </span>
            </li>
          ))}
        </ol>
      </div>
      <div className="stack-tight">
        <strong>{t("The treasure")}</strong>
        <p style={{ margin: 0 }}>
          {t("Lighting the fifth stage opens the treasure chest. It holds one of three prizes: {list}.", {
            list: game.jackpots.map((j) => `${t(JACKPOT_NAMES[j.name])} ${money(j.times)}`).join(", "),
          })}
        </p>
      </div>
      <div className="stack-tight">
        <strong>{t("The 10 lines")}</strong>
        <div className="casino-lines">
          {game.lineShapes.map((shape, index) => (
            <svg key={index} viewBox={`0 0 ${game.reels * 10} ${game.rows * 10}`} role="img" aria-label={t("Line {number}", { number: index + 1 })}>
              {Array.from({ length: game.reels * game.rows }, (_, cell) => {
                const reel = cell % game.reels;
                const row = Math.floor(cell / game.reels);
                return <rect key={cell} x={reel * 10 + 1} y={row * 10 + 1} width="8" height="8" rx="1.5" className={shape[reel] === row ? "is-on" : undefined} />;
              })}
            </svg>
          ))}
        </div>
      </div>
      <p style={{ margin: 0 }}>
        {t("A paid spin, with all the free spins it gives, pays at most {times} times the bet. Over many spins the game pays back about {rate}% of what's bet.", {
          times: game.maxWin.toLocaleString(),
          rate: game.payoutRate,
        })}
      </p>
    </RulesSheet>
  );
}

/** The bet button: coins between an up and a down arrow. */
function BetIcon() {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- the bet button art, already the size of the control
    <img src="/casino/deep/bet.webp" alt="" />
  );
}

/** The turbo button: crossed out while off, a glowing bolt while on. */
function TurboIcon({ on }: { on: boolean }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- the turbo button art, already the size of the control
    <img src={on ? "/casino/deep/turbo-on.webp" : "/casino/deep/turbo.webp"} alt="" />
  );
}

/** The spin button. While the reels move it shows the stop square; otherwise the hold-for-autoplay picture, with the count in the middle during autoplay. */
function SpinFace({ playing, auto }: { playing: boolean; auto: string | null }) {
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- the spin button art, already the size of the control */}
      <img src={playing ? "/casino/deep/spin-stop.webp" : "/casino/deep/spin.webp"} alt="" />
      {auto && !playing ? <span className="deep-spin-auto">{auto.toUpperCase()}</span> : null}
    </>
  );
}

/**
 * A win darkens the whole page around the game: a clear window the size of the cabinet, laid over the page, whose
 * huge shadow is the shade. It follows the cabinet as the page scrolls or resizes. (The cabinet darkens itself.)
 */
function PageShade({ target, on }: { target: RefObject<HTMLElement | null>; on: boolean }) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (!on) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (target.current) setRect(target.current.getBoundingClientRect());
      });
    };
    measure();
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [on, target]);
  if (!rect || typeof document === "undefined") return null;
  return createPortal(
    <span
      className={`deep-page-shade${on ? " is-on" : ""}`}
      aria-hidden="true"
      style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
    />,
    document.body,
  );
}

/** Holding the spin button opens this window: − and + step through the round counts, Start begins autoplay. */
function AutoplayOptions({ onStart, onClose }: { onStart: (count: number) => void; onClose: () => void }) {
  const { t } = useI18n();
  const [index, setIndex] = useState(0);
  const count = AUTO_COUNTS[index];
  const step = (by: number) => {
    const next = index + by;
    if (next < 0 || next >= AUTO_COUNTS.length) return;
    slotSound.unlock();
    slotSound.click();
    setIndex(next);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="deep-bet-backdrop" onClick={onClose}>
      <div className="deep-bet" role="dialog" aria-modal="true" aria-labelledby="deep-auto-title" onClick={(event) => event.stopPropagation()}>
        <header className="deep-bet-head">
          <h3 id="deep-auto-title">{t("Autoplay options")}</h3>
          <button type="button" className="deep-bet-close" onClick={onClose} aria-label={t("Close")}>
            X
          </button>
        </header>
        <div className="deep-bet-body">
          <span className="deep-bet-label">{t("Number of rounds")}</span>
          <div className="deep-bet-row">
            <button type="button" className="deep-bet-step" onClick={() => step(-1)} disabled={index <= 0} aria-label={t("Fewer rounds")}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 12h16" />
              </svg>
            </button>
            <output className="deep-bet-value" aria-live="polite">
              {count}
            </output>
            <button type="button" className="deep-bet-step" onClick={() => step(1)} disabled={index >= AUTO_COUNTS.length - 1} aria-label={t("More rounds")}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 12h16M12 4v16" />
              </svg>
            </button>
          </div>
          <button
            type="button"
            className="deep-bet-confirm"
            onClick={() => {
              slotSound.unlock();
              slotSound.click();
              onStart(count);
            }}
          >
            {t("Start")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The bet button's window: − and + step through the bets the table allows; nothing changes until Confirm. */
function BetOptions({ bets, stake, onConfirm, onClose }: { bets: number[]; stake: number; onConfirm: (stake: number) => void; onClose: () => void }) {
  const { t } = useI18n();
  const [index, setIndex] = useState(() => Math.max(0, bets.indexOf(stake)));
  const value = bets[index] ?? stake;
  const step = (by: number) => {
    const next = index + by;
    if (next < 0 || next >= bets.length) return;
    slotSound.unlock();
    slotSound.click();
    setIndex(next);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="deep-bet-backdrop" onClick={onClose}>
      <div className="deep-bet" role="dialog" aria-modal="true" aria-labelledby="deep-bet-title" onClick={(event) => event.stopPropagation()}>
        <header className="deep-bet-head">
          <h3 id="deep-bet-title">{t("Bet options")}</h3>
          <button type="button" className="deep-bet-close" onClick={onClose} aria-label={t("Close")}>
            X
          </button>
        </header>
        <div className="deep-bet-body">
          <span className="deep-bet-label">{t("Total bet")}</span>
          <div className="deep-bet-row">
            <button type="button" className="deep-bet-step" onClick={() => step(-1)} disabled={index <= 0} aria-label={t("Lower the stake")}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 12h16" />
              </svg>
            </button>
            <output className="deep-bet-value" aria-live="polite">
              {formatMoney(value)}
            </output>
            <button type="button" className="deep-bet-step" onClick={() => step(1)} disabled={index >= bets.length - 1} aria-label={t("Raise the stake")}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 12h16M12 4v16" />
              </svg>
            </button>
          </div>
          <button
            type="button"
            className="deep-bet-confirm"
            onClick={() => {
              slotSound.unlock();
              slotSound.click();
              onConfirm(value);
            }}
          >
            {t("Confirm")}
          </button>
        </div>
      </div>
    </div>
  );
}
