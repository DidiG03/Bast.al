"use client";

import { Barlow, Barlow_Condensed, Bungee, Fredoka, Lilita_One, Rubik } from "next/font/google";
import Link from "next/link";
import { Fragment, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { HouseHistory, RulesSheet, useHouseGame } from "./house-game";
import { useI18n } from "./i18n-provider";
import { slotSound } from "./slot-sounds";
import { RotatePhoneIcon, usePrefersReducedMotion } from "./use-full-screen";
import { useGameKeys } from "./use-game-keys";
import { VaultReels } from "./vault-reels";
import { coinAmount, VAULT_NAMES, VaultSymbol } from "./vault-symbols";
import type { VaultBoard, VaultBonus, VaultCell, VaultGambleResult, VaultLevel, VaultRecord, VaultRound, VaultSpinResult, VaultState, VaultBuy, VaultVolatility } from "../lib/api";
import { formatMoney } from "../lib/format";
import "./casino-vault.css";

const GAME = "Jungle Vault";
/** The bottom bar's lettering: a round, heavy face like the reference bar's figures and message. */
/** The chance-level panel's lettering: a heavy, square-shouldered face. */
const panelFont = Rubik({ subsets: ["latin", "latin-ext"], weight: ["800", "900"], variable: "--vault-panel-font", display: "swap" });
/** The banner over the board: a plain, slightly narrow face like the recording's. */
const tickerFont = Barlow({ subsets: ["latin", "latin-ext"], weight: ["500"], variable: "--vault-ticker-font", display: "swap" });
const priceFont = Barlow_Condensed({ subsets: ["latin", "latin-ext"], weight: ["700"], variable: "--vault-price-font", display: "swap" });
/** The gold coin's value: a heavy, slightly condensed face with a flagged 1, like the numbers drawn on the coin art. */
const coinFont = Lilita_One({ subsets: ["latin", "latin-ext"], weight: ["400"], variable: "--vault-coin-font", display: "swap" });
/** The multiplier panther's number: Bungee has the art's open-topped block 4. */
const multFont = Bungee({ subsets: ["latin"], weight: ["400"], variable: "--vault-mult-font", display: "swap" });
const barFont = Fredoka({ subsets: ["latin", "latin-ext"], axes: ["wdth"], variable: "--vault-bar-font", display: "swap" });
/** The spin button: gold arrows on green in a carved gold ring. */
const SPIN = "/casino/vault/spin.webp";
/** The stop button that takes the spin button's place while the reels shuffle: a gold hand on green. */
const STOP = "/casino/vault/stop.webp";
/** The fast-forward button that takes the spin button's place while a bonus game pays out: two gold arrows on green. */
const SKIP = "/casino/vault/skip.webp";
/** The fiery jaguar that rises out of each prize and roars its value up into TOTAL WIN, cut from the user's recording. */
const JAGUAR_BURST = "/casino/vault/jaguar-burst";
/** The speed button, one picture per speed: turtle (normal), rabbit (quick), cheetah (turbo); the bar over it fills as it speeds up. */
const SPEEDS = [
  { art: "/casino/vault/speed-slow.webp", label: "Normal speed", pace: 1 },
  { art: "/casino/vault/speed-quick.webp", label: "Quick speed", pace: 0.5 },
  { art: "/casino/vault/speed-fast.webp", label: "Turbo speed", pace: 0.25 },
] as const;
/** Autoplay (play inside turning arrows), beside the spin button. */
/** The cart panel's five cards, in order, with their art and price in bets (the mock-up's 1 : 1.5 : 2 : 3 : 6, from 100 bets). */
const SHOP_LEVELS = [
  { art: "low", name: "Low", kind: "low", prize: "low", mystery: null },
  { art: "standard", name: "Standard", kind: "standard", prize: "low", mystery: 1 },
  { art: "high", name: "High", kind: "high", prize: "high", mystery: 1 },
  { art: "extreme", name: "Extreme", kind: "extreme", prize: "high", mystery: 2 },
  { art: "double-extreme", name: "Double Extreme", kind: "double", prize: "double", mystery: 3 },
] as const;
/** Until the server says: what each buy costs, in bets, at standard volatility. */
const BUY_PRICES_FALLBACK: Record<VaultBuy, number> = { low: 33, standard: 47, high: 67, extreme: 82, double: 119 };
/** A bought Coin Vault's opening, from the user's recording: the glowing jaguar (1.8 s), then the card with Continue. */
const BUY_INTRO = "/casino/vault/buy-intro";
/** Prowl's opening, from the user's recording: the jaguar stalking out of the red glow (1.95 s), then its card. */
const PROWL_INTRO = "/casino/vault/prowl-intro";
/** The coin that flies in the win screen's fountain: our gold coin, blank. */
const WIN_COIN = "/casino/vault/win-coin.webp";
/** The JAGUAR veil that passes over a bonus game's full board before it pays: how long it lasts. */
const VEIL_MS = 1580;
const AUTOPLAY = "/casino/vault/autoplay.webp";
/** The background music: 8 bars (32 beats at about 154 BPM) cut from the user's recording to loop seamlessly, the
    seam crossfaded over 0.15 s. The file carries the loop's last 0.5 s before it and its first 0.5 s after it. */
const MUSIC = { url: "/casino/vault/music.m4a", start: 24000 / 48000, length: 598432 / 48000 };
/** The reels' shuffle, from the user's recording with the music taken out: its start, then three of its 0.2 s ticks
    (0.773 s in, 0.6 s long) round and round until the last column lands. */
/** The button click, from the user's recording with the game's music taken off it. Every button sounds it but the
    bet controls and the spin button, which keep their own. */
const CLICK = "/casino/vault/click.m4a";
const CLICK_VOLUME = 0.8;
/** The mystery coin's own sound as its reel stops on it, from the user's recording with the music taken off. */
const MYSTERY_LAND = "/casino/vault/mystery-land.m4a";
/** The jaguar's own sound as its reel stops on any panther symbol, from the user's recording with the music's hi-hats
    taken off. */
const JAGUAR_LAND = "/casino/vault/jaguar-land.m4a";
/** Each symbol's own landing sound, cut from the user's base-game recording. */
const COIN_LAND = "/casino/vault/coin-land.m4a";
const POT_LAND = "/casino/vault/pot-land.m4a";
const JP_MYSTERY_LAND = "/casino/vault/jp-mystery-land.m4a";
const CAT_JP_LAND = "/casino/vault/cat-jp-land.m4a";
/**
 * The sounds for the symbols that just landed: one per kind, so a column of three coins plays one coin.
 * The jaguar mystery jackpot has its own sound in place of the plain jaguar's.
 */
function landingSounds(cells: Array<VaultCell | null | undefined>): Array<[string, number]> {
  const syms = new Set(cells.filter((cell): cell is VaultCell => Boolean(cell)).map((cell) => cell.sym));
  const out: Array<[string, number]> = [];
  if (syms.has("MYSTERY")) out.push([MYSTERY_LAND, 0.85]);
  if (syms.has("JP_MYSTERY")) out.push([JP_MYSTERY_LAND, 0.8]);
  if (syms.has("POT")) out.push([POT_LAND, 0.75]);
  if (syms.has("COIN") || syms.has("FIRE") || syms.has("MINI") || syms.has("MINOR") || syms.has("MAJOR")) out.push([COIN_LAND, 0.7]);
  if (syms.has("CAT_JP")) out.push([CAT_JP_LAND, 0.8]);
  else if (Array.from(syms).some((sym) => sym.startsWith("CAT"))) out.push([JAGUAR_LAND, 0.85]);
  return out;
}
/** The fiery jaguar's roar as it rises out of a prize in the payout, from the user's recording. */
const JAGUAR_ROAR = "/casino/vault/jaguar-roar.m4a";
const SHUFFLE = { url: "/casino/vault/shuffle.m4a", loop: { start: 37122 / 48000, length: 28800 / 48000 }, volume: 0.9 };
/** The volatility button: one gold chilli lit for low, two for standard, all three for high. */
const VOLATILITY_ART: Record<VaultVolatility, string> = {
  low: "/casino/vault/chance-1.webp",
  standard: "/casino/vault/chance-2.webp",
  high: "/casino/vault/chance-3.webp",
};
/** Each press of the chillies steps standard → high → low → standard. */
const VOLATILITY_NEXT: Record<VaultVolatility, VaultVolatility> = { standard: "high", high: "low", low: "standard" };
const VOLATILITY_LIT: Record<VaultVolatility, number> = { low: 1, standard: 2, high: 3 };
/** What the message bar says once a volatility is picked: its name, then what it means. */
const VOLATILITY_SAYS: Record<VaultVolatility, { picked: string; means: string }> = {
  low: { picked: "Low Volatility selected", means: "Enjoy frequent wins!" },
  standard: { picked: "Standard Volatility selected", means: "Enjoy balanced prizes" },
  high: { picked: "High Volatility selected", means: "Highest wins and excitement await!" },
};
/** Jackpot plaques drawn from art: the name in gold over a coloured panel in a wooden frame. All four are cut to one
    canvas (1480 × 575, the frame 340 tall from 210 down) so they line up; the amount is written in the panel. */
const PLAQUE_ART = {
  GRAND: "/casino/vault/plaque-grand.webp",
  MAJOR: "/casino/vault/plaque-major.webp",
  MINOR: "/casino/vault/plaque-minor.webp",
  MINI: "/casino/vault/plaque-mini.webp",
} as const;
const COLUMNS = 5;
const ROWS = 3;
const CELLS = COLUMNS * ROWS;
const LIMITS = [0, 10, 25, 50, 100, 250, 500, 1000];
const empty = (): VaultBoard => Array.from({ length: CELLS }, () => null);
const cellOf = (column: number, row: number) => column * ROWS + row;
const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
const keyOf = (bet: number, level: VaultLevel, volatility: VaultVolatility) =>
  `${Math.round(bet * 100)}:${level}${volatility === "standard" ? "" : `:${volatility}`}`;
/** A win of at least this many times the bet counts up large over the board. */
const BIG_WIN = 10;
/**
 * The banner over the top of the board, timed off the user's recording: it pops open from its middle (0.12 s), stays
 * 8.62 s, snaps shut and is away 10.55 s, then comes back with the next message. In each showing the message glides
 * in from the right and settles (0.3-2.1 s in, easing out), holds still if it fits or creeps on until its end shows
 * (to 6.6 s), then speeds off to the left (to 8.5 s, easing in).
 */
const TICKER = {
  shown: 8620,
  away: 10550,
  pop: 120,
  messages: [
    "Don't wait for a bonus game - buy it in the shop",
    "Land at least 6 Coin Vault symbols to start the Coin Vault bonus game",
    "Land at least 6 Prowl symbols to start the Prowl bonus game",
  ],
} as const;

type Phase = "base" | "coin" | "cat";
type Note = { cell: number; text: string };

function limitLabel(step: number) {
  const value = LIMITS[step] ?? 0;
  return value === 0 ? "OFF" : String(value);
}

/** Jungle Vault: 15 cells that spin on their own, two bonus games, and the chance level. */
export function VaultGame() {
  const { t } = useI18n();
  const reduced = usePrefersReducedMotion();
  const g = useHouseGame<VaultState>("/casino/vault");
  const [level, setLevel] = useState<VaultLevel>(1);
  const [volatility, setVolatility] = useState<VaultVolatility>("standard");
  /** The message bar's word on a volatility just picked: first its name, then what it means. */
  const [volatilityNote, setVolatilityNote] = useState<{ volatility: VaultVolatility; step: "picked" | "means" } | null>(null);
  const [speed, setSpeed] = useState(0);
  const [heard, setHeard] = useState(true);
  /** The pays and rules sheet, opened at the pays (i) or at how to play (?). */
  const [rules, setRules] = useState<false | "pays" | "how">(false);
  const [autoOpen, setAutoOpen] = useState(false);
  const [spins, setSpins] = useState(10);
  const [winLimit, setWinLimit] = useState(0);
  const [lossLimit, setLossLimit] = useState(0);
  const [autoLeft, setAutoLeft] = useState(0);
  // Browsers pause looping clips while the page is in the background; start them again when it comes back.
  useEffect(() => {
    const wake = () => {
      if (document.hidden) return;
      document.querySelectorAll<HTMLVideoElement>(".vault-cabinet video[loop]").forEach((video) => {
        if (video.paused) void video.play().catch(() => undefined);
      });
    };
    document.addEventListener("visibilitychange", wake);
    return () => document.removeEventListener("visibilitychange", wake);
  }, []);

  /** The autoplay count for code that runs mid-round, where the state would be stale. */
  const autoRef = useRef(0);
  useEffect(() => {
    autoRef.current = autoLeft;
  }, [autoLeft]);

  /** Every bet and level's sticky symbols, as the server last said. */
  const [stickyMap, setStickyMap] = useState<Record<string, VaultBoard>>({});
  /** What the cells show. */
  const [board, setBoard] = useState<VaultBoard>(empty);
  const [phase, setPhase] = useState<Phase>("base");
  const [rolling, setRolling] = useState<Set<number>>(new Set());
  /** While a cell spins: what it showed before (riding away below the strip) and, once its column lands, what it
      lands on (riding in above). null is an empty medallion. */
  const [leaving, setLeaving] = useState<Map<number, VaultCell | null>>(new Map());
  const [arriving, setArriving] = useState<Map<number, VaultCell | null>>(new Map());
  /** Which of a cell's two symbol slots holds what it shows. A landing symbol rides in on the other slot, then that slot
      becomes the cell's own, so the symbol (and its video) is never built twice. */
  const [slotOf, setSlotOf] = useState<number[]>(() => Array.from({ length: CELLS }, () => 0));
  const flipSlots = useCallback((cells: number[]) => setSlotOf((now) => now.map((slot, index) => (cells.includes(index) ? 1 - slot : slot))), []);
  const [fresh, setFresh] = useState<Set<number>>(new Set());
  const [lit, setLit] = useState<Set<number>>(new Set());
  /** A bonus game's payout, from the user's recording: the total in the top row in place of RESPINS, each prize in turn
      burning orange and flying its value up into it, then going dark. */
  const [totalWin, setTotalWin] = useState<number | null>(null);
  const [burning, setBurning] = useState<number | null>(null);
  const [paid, setPaid] = useState<Set<number>>(new Set());
  const [flyer, setFlyer] = useState<Flyer | null>(null);
  const [paying, setPaying] = useState(false);
  const totalEl = useRef<HTMLParagraphElement | null>(null);
  const [fading, setFading] = useState<Set<number>>(new Set());
  const [respinsLeft, setRespinsLeft] = useState<number | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [banner, setBanner] = useState<{ title: string; sub?: string; tone: Phase | "grand" } | null>(null);
  /** What the round has won so far, in ALL. */
  const [winShown, setWinShown] = useState(0);
  const [bigWin, setBigWin] = useState<{ amount: number; ms: number } | null>(null);
  /** The JAGUAR veil from the user's recording, over the board once a bonus game has paid out, before the win is collected. */
  const [veil, setVeil] = useState(false);
  /** Blue flames up both sides of the board while a bought bonus game plays. */
  const [flames, setFlames] = useState(false);
  const [playing, setPlaying] = useState(false);
  const playLock = useRef(false);
  const skipRef = useRef(false);
  const boardRef = useRef(board);
  boardRef.current = board;
  const boardEl = useRef<HTMLDivElement | null>(null);
  const reelsRef = useRef<VaultReels | null>(null);
  reelsRef.current ??= new VaultReels(() => boardEl.current);
  useEffect(() => () => reelsRef.current?.stop(), []);
  // The music plays while the game is open (from the first tap, if the browser holds it back) and stops on leaving.
  useEffect(() => {
    slotSound.startMusic(MUSIC.url, MUSIC.length, MUSIC.start);
    slotSound.preload(SHUFFLE.url);
    slotSound.preload(CLICK);
    slotSound.preload(MYSTERY_LAND);
    slotSound.preload(JAGUAR_LAND);
    slotSound.preload(JAGUAR_ROAR);
    for (const url of [COIN_LAND, POT_LAND, JP_MYSTERY_LAND, CAT_JP_LAND]) slotSound.preload(url);
    // The stop hand is fetched ahead, so the first spin swaps it in without a blank.
    new Image().src = STOP;
    return () => slotSound.stopMusic();
  }, []);
  /** The shuffle while the reels run: started with them, cut (with a quick fade) as the last column lands. While it
      plays (and from the press, before the server answers) the spin button shows the stop hand. */
  const shuffleStop = useRef<(() => void) | null>(null);
  const [shuffling, setShuffling] = useState(false);
  const startShuffle = useCallback(() => {
    shuffleStop.current?.();
    shuffleStop.current = slotSound.startSample(SHUFFLE.url, SHUFFLE.volume, SHUFFLE.loop);
    setShuffling(true);
  }, []);
  const stopShuffle = useCallback(() => {
    shuffleStop.current?.();
    shuffleStop.current = null;
    setShuffling(false);
  }, []);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const autoStart = useRef<{ balance: number } | null>(null);

  // The cart's panel: open over a dimmed game, the bottom bar still in play.
  const [shopOpen, setShopOpen] = useState(false);
  /** A win waiting at the end of a round: x2 risks it on double or nothing, the fist collects it. Null once taken. */
  const [pending, setPending] = useState<{ amount: number; canDouble: boolean; steps: number } | null>(null);
  /** The gamble page, from the user's recording: open over the game while a win is being doubled. */
  const [gambleOpen, setGambleOpen] = useState(false);
  const [gamblePick, setGamblePick] = useState<GambleColour | null>(null);
  /** The colour the coin stopped on; null while it flips. */
  const [gambleFace, setGambleFace] = useState<GambleColour | null>(null);
  /** While an x2 is being decided, then how it went for a moment. */
  const [gamble, setGamble] = useState<null | "deciding" | "won" | "lost">(null);
  /** A bought Coin Vault's opening on top of everything: the jaguar clip, then the card that waits for Continue. */
  const [intro, setIntro] = useState<null | "clip" | "card">(null);
  /** An Extreme or Double Extreme buy opens with the EXTREME stamp: its own clip, then the stamp glowing on the card. */
  const [introExtreme, setIntroExtreme] = useState(false);
  /** Prowl has its own opening: the red jaguar clip and the Prowl card. */
  const [introCat, setIntroCat] = useState(false);
  /** While a multiplier panther draws its number: that cell pulses as the number runs round. */
  const [drawing, setDrawing] = useState<number | null>(null);
  const extremeBuy = useRef(false);
  const introDone = useRef<(() => void) | null>(null);
  /** Plays the opening and resolves once Continue is pressed. */
  const introTimer = useRef<number | undefined>(undefined);
  const runIntro = useCallback(
    (prowl = false) =>
      new Promise<void>((resolve) => {
        introDone.current = resolve;
        setIntroCat(prowl);
        setIntroExtreme(!prowl && extremeBuy.current);
        setIntro("clip");
        slotSound.freeSpinsWon();
        // Autoplay doesn't wait on the card: it moves on by itself, as the win screen does.
        window.clearTimeout(introTimer.current);
        if (autoRef.current > 0) introTimer.current = window.setTimeout(() => finishIntroRef.current(), 4200);
      }),
    [],
  );
  const finishIntroRef = useRef(() => {});
  const finishIntro = useCallback(() => {
    window.clearTimeout(introTimer.current);
    slotSound.unlock();
    setIntro(null);
    introDone.current?.();
    introDone.current = null;
  }, []);
  finishIntroRef.current = finishIntro;
  // Leaving mid-opening lets the round finish behind it.
  useEffect(() => () => introDone.current?.(), []);
  /** The win screen after a bonus game: the amount counting up over a fountain of coins, until Continue. */
  const [winScreen, setWinScreen] = useState<{ amount: number; auto: boolean } | null>(null);
  const winDone = useRef<(() => void) | null>(null);
  const runWinScreen = useCallback(
    (amount: number, auto: boolean) =>
      new Promise<void>((resolve) => {
        winDone.current = resolve;
        setWinScreen({ amount, auto });
      }),
    [],
  );
  const finishWinScreen = useCallback(() => {
    slotSound.unlock();
    setWinScreen(null);
    winDone.current?.();
    winDone.current = null;
  }, []);
  useEffect(() => () => winDone.current?.(), []);
  useEffect(() => {
    if (!shopOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShopOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shopOpen]);
  // Not while the bought bonus's card is up either: there Space and Enter press Continue, not the hidden stop button.
  useGameKeys(autoOpen || Boolean(rules) || shopOpen || Boolean(intro) || Boolean(winScreen) || gambleOpen);
  useEffect(() => {
    if (rules !== "how") return;
    const frame = requestAnimationFrame(() => document.getElementById("vault-rules-how")?.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [rules]);

  // The sticky symbols the server keeps, once the game has loaded.
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (loaded || !g.state) return;
    setLoaded(true);
    setStickyMap(g.state.sticky ?? {});
  }, [g.state, loaded]);
  const stickyRef = useRef(stickyMap);
  stickyRef.current = stickyMap;

  const key = keyOf(g.stake, level, volatility);
  // When the game opens, the cells show the sticky symbols waiting at its bet and chance level. When the bet, chance
  // level or volatility changes, what's on show stays until the next spin, no longer marked sticky (it won't carry
  // over), and the new setting's sticky symbols don't pop up out of nowhere: they come in on the next spin's reels,
  // landing with their columns. (A round's own result stays on show: it already ends on the sticky symbols it leaves.)
  const shownKey = useRef<string | null>(null);
  /** The setting changed since the last spin: its sticky symbols haven't been on show yet. */
  const unshownSticky = useRef(false);
  useEffect(() => {
    if (!loaded || playLock.current) return;
    if (shownKey.current === null) {
      const waiting = stickyRef.current[key] ?? empty();
      setBoard(waiting.map((cell) => (cell ? { ...cell } : null)));
    } else if (shownKey.current !== key) {
      unshownSticky.current = true;
      setBoard((shown) => shown.map((cell) => (cell ? { ...cell, left: undefined } : null)));
    }
    shownKey.current = key;
    setPhase("base");
    setLit(new Set());
    setNotes([]);
    setBanner(null);
    setRespinsLeft(null);
    setWinShown(0);
  }, [key, loaded]);

  // A volatility just picked: its name for a moment, then what it means, then the bar goes back to its usual word.
  useEffect(() => {
    if (!volatilityNote) return;
    const timer = window.setTimeout(
      () => setVolatilityNote(volatilityNote.step === "picked" ? { ...volatilityNote, step: "means" } : null),
      volatilityNote.step === "picked" ? 1600 : 2000,
    );
    return () => window.clearTimeout(timer);
  }, [volatilityNote]);

  /** A pause in the playback: shorter at the faster speeds, almost nothing once skipped. */
  const pace = useCallback((ms: number) => wait(reduced || skipRef.current ? Math.min(ms, 40) : ms * SPEEDS[speedRef.current].pace), [reduced]);
  /** Lands one column of the reels; at once when skipped or with reduced motion. */
  const landColumn = useCallback(
    (column: number, onTouch?: () => void) => reelsRef.current!.land(column, reduced || skipRef.current, onTouch),
    [reduced],
  );
  /** Sets the given cells spinning, every column at once, the cells' old contents riding away. */
  const startReels = useCallback((cells: number[], before: VaultBoard) => {
    setLeaving(new Map(cells.map((index) => [index, before[index] ?? null])));
    setArriving(new Map());
    setRolling(new Set(cells));
    reelsRef.current!.start(SPEEDS[speedRef.current].pace);
  }, []);
  const endReels = useCallback(() => {
    setRolling(new Set());
    setLeaving(new Map());
    setArriving(new Map());
  }, []);

  /**
   * Pays one prize: its cell burns orange, its value pops over it and flies up into TOTAL WIN on a fiery streak, the
   * total goes up as it arrives, and the cell goes dark. Skipped or with reduced motion, only the total moves.
   */
  /** The roar still sounding from the last prize: the next one cuts it short, so they never pile up. */
  const roarStop = useRef<(() => void) | null>(null);
  const payPrize = useCallback(
    async (index: number, amount: number, total: number, big = false) => {
      const ms = Math.round((big ? 1050 : 900) * SPEEDS[speedRef.current].pace);
      const cellEl = boardEl.current?.children[index] as HTMLElement | undefined;
      const screen = boardEl.current?.closest(".vault-screen") as HTMLElement | null | undefined;
      const target = totalEl.current;
      if (!reduced && !skipRef.current && cellEl && screen && target) {
        const s = screen.getBoundingClientRect();
        const c = cellEl.getBoundingClientRect();
        const t2 = target.getBoundingClientRect();
        const x0 = c.left + c.width / 2 - s.left;
        const y0 = c.top + c.height * 0.3 - s.top;
        const x1 = t2.left + t2.width / 2 - s.left;
        const y1 = t2.top + t2.height * 0.62 - s.top;
        setBurning(index);
        const size = Math.min(c.width, c.height);
        setFlyer({
          key: `${index}:${total}`,
          text: coinAmount(amount),
          x0,
          y0,
          dx: x1 - x0,
          dy: y1 - y0,
          ms,
          width: s.width,
          cx: c.left + c.width / 2 - s.left,
          cy: c.top + c.height / 2 - s.top,
          size,
          tilt: (index * 37) % 9 - 4,
        });
        slotSound.coinPop(big ? 3 : 1);
        roarStop.current?.();
        roarStop.current = slotSound.startSample(JAGUAR_ROAR, 0.8);
        await wait(ms);
      } else {
        slotSound.coinPop(1);
        await pace(120);
      }
      setFlyer(null);
      setBurning(null);
      setPaid((now) => new Set(now).add(index));
      setTotalWin(total);
      setWinShown(total);
      await pace(90);
    },
    [pace, reduced],
  );

  /** Plays one bonus game out on the cells. Returns its win in ALL. */
  const playBonus = useCallback(
    async (bonus: VaultBonus, bet: number, before: number, introduced = false) => {
      const coin = bonus.kind === "coin";
      const name = coin ? "COIN VAULT" : "PROWL";
      // A bought one has had its opening already; Prowl has its own, the red jaguar and its card; a won Coin Vault
      // gets its banner.
      if (!introduced && !coin && !reduced) {
        setLit(new Set(bonus.start.flatMap((cell, index) => (cell ? [index] : []))));
        await pace(700);
        setLit(new Set());
        await runIntro(true);
        setFlames(true);
      } else if (!introduced) {
        setLit(new Set(bonus.start.flatMap((cell, index) => (cell ? [index] : []))));
        setBanner({ title: name, sub: t("{count} respins", { count: 3 }), tone: bonus.kind });
        slotSound.freeSpinsWon();
        await pace(1700);
        setBanner(null);
        setLit(new Set());
      }
      setPhase(bonus.kind);
      const current: VaultBoard = bonus.start.map((cell) => (cell ? { ...cell, left: undefined } : null));
      setBoard([...current]);
      setRespinsLeft(3);
      await pace(500);
      for (const respin of bonus.respins) {
        const open = current.flatMap((cell, index) => (cell ? [] : [index]));
        startReels(open, current);
        setFresh(new Set());
        startShuffle();
        await pace(450);
        // Every open cell lands together, riding in like the base game's reels.
        const lands = new Map(open.map((index) => [index, respin.landed.find((one) => one.cell === index)?.at ?? null]));
        setArriving(lands);
        const columns = Array.from(new Set(open.map((index) => Math.floor(index / ROWS))));
        let sounded = false;
        await Promise.all(
          columns.map((column) =>
            landColumn(column, () => {
              if (sounded) return;
              sounded = true;
              stopShuffle();
              for (const [url, volume] of landingSounds(respin.landed.map((one) => one.at))) slotSound.sample(url, volume);
              if (respin.landed.length > 0) respin.landed.forEach((_, i) => slotSound.coinPop(i + 1));
              else slotSound.reelStop(2);
            }),
          ),
        );
        if (!sounded) stopShuffle();
        for (const { cell, at } of respin.landed) current[cell] = at;
        setBoard([...current]);
        flipSlots(open);
        endReels();
        setRespinsLeft(respin.left);
        await pace(respin.landed.length > 0 ? 600 : 380);
      }
      setFresh(new Set());
      setRespinsLeft(null);
      if (bonus.grand) {
        setLit(new Set(Array.from({ length: CELLS }, (_, i) => i)));
        setBanner({ title: "GRAND", sub: formatMoney(bonus.win * bet), tone: "grand" });
        slotSound.gong();
        await pace(2600);
        setBanner(null);
      }
      // Mysteries open one by one.
      for (const opened of bonus.opened) {
        current[opened.cell] = opened.to;
        setBoard([...current]);
        setFresh(new Set([opened.cell]));
        slotSound.pageFlip(2);
        await pace(450);
      }
      // Each multiplier panther draws its number, as in the recording: it pulses while ×2…×5 run round its ring,
      // slowing, then lands on its draw with a flash.
      for (const drawn of bonus.mults) {
        const [low, high] = g.state?.game.catMults ?? [2, 5];
        const run = Array.from({ length: high - low + 1 }, (_, k) => low + k);
        setDrawing(drawn.cell);
        if (!reduced && !skipRef.current) {
          let step = 70;
          for (let k = 0; k < 14; k++) {
            current[drawn.cell] = { ...(current[drawn.cell] as VaultCell), mult: run[k % run.length] };
            setBoard([...current]);
            slotSound.pocketTick(0.6);
            await pace(step);
            step = Math.round(step * 1.13);
          }
        }
        current[drawn.cell] = { ...(current[drawn.cell] as VaultCell), mult: drawn.mult };
        setBoard([...current]);
        setDrawing(null);
        setFresh(new Set([drawn.cell]));
        slotSound.expand(drawn.cell % 5);
        await pace(650);
      }
      setFresh(new Set());
      // Then, as in the recording, the JAGUAR veil passes over the full board before it pays.
      if (!reduced) {
        setVeil(true);
        await pace(VEIL_MS);
        setVeil(false);
      }
      setTotalWin(before);
      setPaying(true);
      if (bonus.grand) {
        setLit(new Set(Array.from({ length: CELLS }, (_, i) => i)));
        setBanner({ title: "GRAND", sub: formatMoney(bonus.win * bet), tone: "grand" });
        slotSound.gong();
        await pace(2600);
        setBanner(null);
        setLit(new Set());
        setTotalWin(before + bonus.win * bet);
        setWinShown(before + bonus.win * bet);
        setPaying(false);
        return bonus.win * bet;
      }
      let running = before;
      if (coin) {
        // Each pot collects the coins and multiplies them.
        const valued = current.flatMap((cell, index) => (cell && (cell.sym === "COIN" || cell.sym === "FIRE") ? [index] : []));
        for (const pot of bonus.collected) {
          setLit(new Set([...valued, pot.cell]));
          setNotes([{ cell: pot.cell, text: `${coinAmount(pot.sum * bet)} × ${pot.mult}` }]);
          slotSound.coins(700);
          await pace(1100);
          current[pot.cell] = { sym: "POT", value: pot.value, mult: pot.mult };
          setBoard([...current]);
          setNotes([]);
          setLit(new Set());
          await pace(350);
        }
        // Then every prize flies into the total, cell by cell, reading across the rows as in the recording.
        const order = Array.from({ length: CELLS }, (_, i) => i).sort((a, b) => (a % ROWS) - (b % ROWS) || Math.floor(a / ROWS) - Math.floor(b / ROWS));
        for (const index of order) {
          const cell = current[index];
          if (!cell) continue;
          const jackpot = bonus.jackpots.find((won) => won.cell === index);
          const amount = jackpot ? jackpot.win : (cell.value ?? 0);
          if (amount <= 0) continue;
          running += amount * bet;
          await payPrize(index, amount * bet, running, Boolean(jackpot));
        }
      } else {
        for (const won of bonus.lines) {
          const shape = g.state?.game.lineShapes[won.line] ?? [];
          setLit(new Set(Array.from({ length: won.count }, (_, column) => cellOf(column, shape[column] ?? 1))));
          slotSound.win(false);
          await pace(500);
          running += won.win * bet;
          await payPrize(cellOf(won.count - 1, shape[won.count - 1] ?? 1), won.win * bet, running);
          setPaid(new Set());
        }
        setLit(new Set());
        for (const won of bonus.jackpots) {
          running += won.win * bet;
          await payPrize(won.cell, won.win * bet, running, true);
        }
      }
      setPaying(false);
      await pace(500);
      return bonus.win * bet;
    },
    [pace, t, g.state?.game.lineShapes, g.state?.game.catMults, runIntro, startReels, landColumn, endReels, flipSlots, startShuffle, stopShuffle, payPrize, reduced],
  );

  /** Plays a round back from what the server returned. */
  const show = useCallback(
    async (round: VaultRound, bet: number, bought = false) => {
      setPhase("base");
      setLit(new Set());
      setNotes([]);
      setBanner(null);
      setWinShown(0);
      setTotalWin(null);
      setPaid(new Set());
      // Timed panthers that ran out go first.
      if (round.expired.length > 0) {
        setFading(new Set(round.expired));
        await pace(380);
      }
      setFading(new Set());
      // What the free cells showed last, to ride away as the reels start (the timed-out panthers are already gone).
      const before: VaultBoard = boardRef.current.map((cell, index) => (round.expired.includes(index) ? null : cell));
      // Just after a switch, the new setting's sticky symbols weren't on show: their cells spin too, and they land with
      // their columns like the rest.
      const switched = unshownSticky.current;
      unshownSticky.current = false;
      const current: VaultBoard = switched ? empty() : round.held.map((cell) => (cell ? { ...cell } : null));
      setBoard([...current]);
      const free = current.flatMap((cell, index) => (cell ? [] : [index]));
      const arrive = (index: number) => round.landed[index] ?? (switched && round.held[index] ? { ...round.held[index]! } : null);
      startReels(free, before);
      startShuffle();
      // Timed from the reference: told to land 0.41 s in, the first column reaches its row at about 0.69 s; each next
      // column 0.2 s later.
      await pace(410);
      const lands: Promise<void>[] = [];
      for (let column = 0; column < COLUMNS; column++) {
        const landing = free.filter((index) => Math.floor(index / ROWS) === column);
        setArriving((now) => new Map([...Array.from(now), ...landing.map((index) => [index, arrive(index)] as const)]));
        lands.push(
          landColumn(column, () => {
            if (column === COLUMNS - 1) stopShuffle();
            slotSound.reelStop(column);
            for (const [url, volume] of landingSounds(landing.map((index) => arrive(index)))) slotSound.sample(url, volume);
          }).then(() => {
            for (const index of landing) current[index] = arrive(index);
            setBoard([...current]);
            flipSlots(landing);
            setRolling((now) => new Set(Array.from(now).filter((index) => !landing.includes(index))));
          }),
        );
        if (column < COLUMNS - 1) await pace(200);
      }
      await Promise.all(lands);
      stopShuffle();
      endReels();
      setFresh(new Set());
      let total = 0;
      if (bought && round.coin) {
        await pace(300);
        await runIntro();
        setFlames(true);
        total = await playBonus(round.coin, bet, total, true);
      } else if (round.coin) total = await playBonus(round.coin, bet, total);
      if (round.cat) {
        if (round.coin) await pace(500);
        total = await playBonus(round.cat, bet, total);
      }
      const win = round.win * bet;
      setWinShown(win);
      if (round.coin || round.cat) {
        // The win screen over the paid-out board, waiting for Continue (autoplay moves on by itself); behind it the
        // cells go back to the base game: what stays sticky.
        const back = () => {
          setFlames(false);
          setPhase("base");
          setLit(new Set());
          setPaid(new Set());
          setTotalWin(null);
          setBoard(round.sticky.map((cell) => (cell ? { ...cell } : null)));
        };
        if (win > 0) {
          slotSound.win(true);
          const screen = runWinScreen(win, autoRef.current > 0);
          await pace(350);
          back();
          await screen;
        } else back();
      }
      void total;
      return win;
    },
    [pace, playBonus, startReels, landColumn, endReels, flipSlots, startShuffle, stopShuffle, runIntro, runWinScreen],
  );

  const cost = g.stake * level;
  const buyPrices: Record<VaultBuy, number> = g.state?.game.buyPrices?.[volatility] ?? BUY_PRICES_FALLBACK;
  const costProblem = g.state && cost > g.balance + 1e-9 ? t("Your balance is too low for this stake.") : null;

  /** A paid spin, or with `buy` a bought Coin Vault (its reels shuffle onto its symbols, then its opening plays). */
  const playRound = useCallback(async (buy?: VaultBuy) => {
    if (!g.state) return false;
    slotSound.unlock();
    skipRef.current = false;
    setBigWin(null);
    // A new round takes the waiting win as it is: it's already in the balance.
    setPending(null);
    setPlaying(true);
    setShuffling(true);
    const stake = g.stake;
    const paid = buy ? stake * buyPrices[buy] : stake * level;
    g.setBalance((balance) => balance - paid);
    setVolatilityNote(null);
    const result = buy ? await g.send<VaultSpinResult>("buy", { bet: stake, kind: buy, volatility, level }) : await g.send<VaultSpinResult>("spin", { bet: stake, level, volatility });
    if (!result) {
      g.setBalance((balance) => balance + paid);
      return false;
    }
    await show(result.round, stake, Boolean(buy));
    setStickyMap(result.round.carry);
    g.setBalance(result.balance);
    g.tally(result.cost, result.win);
    g.setState((current) =>
      current
        ? {
            ...current,
            balance: result.balance,
            recent: [
              {
                id: result.id,
                bet: result.cost,
                win: result.win,
                createdAt: new Date().toISOString(),
                round: {
                  game: "vault" as const,
                  win: result.round.win,
                  level: result.level,
                  coin: result.round.coin ? { win: result.round.coin.win, grand: result.round.coin.grand } : null,
                  cat: result.round.cat ? { win: result.round.cat.win, grand: result.round.cat.grand } : null,
                },
              },
              ...current.recent,
            ].slice(0, 20),
          }
        : current,
    );
    if (result.win > 0) {
      // Left on the bar to collect or double; autoplay collects it on its own.
      if (autoRef.current === 0) setPending({ amount: result.win, canDouble: Boolean(result.round.open), steps: 0 });
      const times = result.round.win;
      slotSound.win(times >= BIG_WIN);
      if (times >= BIG_WIN && !reduced && !result.round.coin && !result.round.cat) {
        const ms = Math.min(7000, 1500 + times * 25);
        slotSound.coins(ms);
        setBigWin({ amount: result.win, ms: skipRef.current ? 1 : ms });
        await pace(ms + 400);
      }
    }
    return result;
  }, [g, level, volatility, show, reduced, pace, buyPrices]);

  /** Collects the waiting win: it's already in the balance, so this only closes the bar. */
  const collect = useCallback(() => {
    if (!pending || gamble) return;
    slotSound.unlock();
    slotSound.coins(600);
    setPending(null);
    setGambleOpen(false);
  }, [pending, gamble]);

  /**
   * x2 on the gamble page: the Player picks red or blue, the coin flips while the server decides (50/50 either way),
   * then stops on the picked colour for a win or the other one for a loss. A win doubles and the next round waits
   * (or, at the limit, the page closes on the doubled win); a loss closes it on nothing.
   */
  const doubleIt = useCallback(
    async (colour: GambleColour) => {
      if (!pending?.canDouble || gamble || playLock.current) return;
      playLock.current = true;
      const at = pending.amount;
      const steps = pending.steps;
      slotSound.unlock();
      slotSound.startGambleBeat();
      setGamblePick(colour);
      setGambleFace(null);
      setGamble("deciding");
      try {
        const [result] = await Promise.all([g.send<VaultGambleResult>("gamble", { amount: at }), pace(1100)]);
        slotSound.stopGambleBeat();
        if (!result) {
          setGamble(null);
          setGamblePick(null);
          return;
        }
        g.setBalance(result.balance);
        g.tally(at, result.win);
        g.setState((current) =>
          current
            ? {
                ...current,
                balance: result.balance,
                recent: [{ id: result.id, bet: at, win: result.win, createdAt: new Date().toISOString(), round: { game: "vault" as const, win: 0, gamble: { staked: at, won: result.won } } }, ...current.recent].slice(0, 20),
              }
            : current,
        );
        setGambleFace(result.won ? colour : colour === "red" ? "blue" : "red");
        if (result.won) {
          slotSound.gambleWin();
          setPending({ amount: result.win, canDouble: Boolean(result.open), steps: result.open?.steps ?? steps + 1 });
          setGamble("won");
          await pace(1500);
          if (!result.open) setGambleOpen(false);
        } else {
          slotSound.gambleLose();
          setGamble("lost");
          await pace(1700);
          setGambleOpen(false);
          setPending(null);
        }
        setGamble(null);
        setGamblePick(null);
        setGambleFace(null);
      } finally {
        slotSound.stopGambleBeat();
        playLock.current = false;
      }
    },
    [pending, gamble, g, pace],
  );

  const play = useCallback(async (buy?: VaultBuy) => {
    extremeBuy.current = buy === "extreme" || buy === "double";
    if (playLock.current || playing || !g.state || g.state.closed) return false;
    if (!buy && (g.stakeProblem || costProblem)) return false;
    if (buy && g.stake * buyPrices[buy] > g.balance + 1e-9) return false;
    playLock.current = true;
    try {
      return await playRound(buy);
    } finally {
      playLock.current = false;
      stopShuffle();
      setPlaying(false);
    }
  }, [playing, g, costProblem, playRound, stopShuffle, buyPrices]);

  // Autoplay: the next spin a moment after the last, until the count runs out or a limit is reached.
  useEffect(() => {
    if (autoLeft <= 0 || playing || !g.state) return;
    if (g.stakeProblem || costProblem || g.state.closed) {
      setAutoLeft(0);
      return;
    }
    const timer = window.setTimeout(() => {
      void (async () => {
        const result = await play();
        if (!result) {
          setAutoLeft(0);
          return;
        }
        const lost = (autoStart.current?.balance ?? result.balance) - result.balance;
        const winCap = LIMITS[winLimit] ?? 0;
        const lossCap = LIMITS[lossLimit] ?? 0;
        if ((winCap > 0 && result.win >= winCap) || (lossCap > 0 && lost >= lossCap)) setAutoLeft(0);
        else setAutoLeft((left) => Math.max(0, left - 1));
      })();
    }, 450);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLeft, playing]);

  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && setAutoLeft(0);
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, []);
  useEffect(() => () => stopShuffle(), [stopShuffle]);

  const state = g.state;
  const allowed = state ? state.game.bets.filter((value) => value <= state.tableMax) : [];
  const betIndex = allowed.indexOf(g.stake);
  const canChange = !playing && autoLeft === 0 && !gamble;
  const stepBet = (by: number) => {
    const next = allowed[betIndex + by];
    if (next === undefined) return;
    slotSound.unlock();
    slotSound.click();
    g.setStake(next);
  };
  /** Four bets round the one in play, then the top bet in a gold frame (a shortcut to the most), as the bar has room for five. */
  const topBet = allowed[allowed.length - 1];
  const lower = allowed.slice(0, -1);
  const lowerIndex = Math.max(0, Math.min(lower.indexOf(g.stake) < 0 ? lower.length : lower.indexOf(g.stake), lower.length));
  const windowStart = Math.max(0, Math.min(lowerIndex - 1, lower.length - 4));
  const betWindow = topBet === undefined ? [] : [...lower.slice(windowStart, windowStart + 4), topBet];
  const jackpots = state?.game.jackpots ?? { MINI: 10, MINOR: 20, MAJOR: 50 };

  return (
    <div className="stack casino-page">
      <div className="page-title-row">
        <div>
          <h1 style={{ margin: 0 }}>{GAME}</h1>
        </div>
      </div>
      <div className="slot-rotate vault-rotate" role="status">
        <RotatePhoneIcon />
        <strong>{t("Turn your phone sideways to play")}</strong>
        <span className="muted">{t("{name} plays with the phone held sideways. Turn it and the game opens.", { name: GAME })}</span>
      </div>
      <section
      onClickCapture={(event) => {
        const button = (event.target as Element).closest("button");
        if (!button || button.disabled || button.closest(".vault-bets") || button.classList.contains("vault-spin")) return;
        if (button.getAttribute("aria-label") === t("Sound on")) return; // turning sound off: no click after it
        slotSound.unlock();
        slotSound.sample(CLICK, CLICK_VOLUME);
      }}
      className={`vault-cabinet ${barFont.variable} ${panelFont.variable} ${priceFont.variable} ${coinFont.variable} ${multFont.variable} ${tickerFont.variable}`} aria-label={GAME}>
        <div className={`vault-screen is-${phase}${shopOpen ? " is-shop" : ""}`}>
          <span className="vault-backdrop" aria-hidden="true" />
          <header className="vault-top">
            <Link className="vault-exit" href="/dashboard/casino" aria-label={t("Leave the game")}>
              ‹
            </Link>
            <div className="vault-jackpots" aria-label={t("Jackpots")}>
              {/* Biggest first, as on the reference: GRAND, MAJOR, MINOR, MINI; in a bonus game the respins left sit in
                  the middle, between MAJOR and MINOR. */}
              {(["GRAND", "MAJOR", "MINOR", "MINI"] as const).map((name) => {
                const amount = coinAmount((name === "GRAND" ? (state?.game.grand ?? 750) : jackpots[name]) * g.stake);
                return (
                  <Fragment key={name}>
                    {name === "MINOR" && totalWin !== null ? (
                      <p ref={totalEl} className="vault-totalwin" aria-label={`${t("Total win")} ${formatMoney(totalWin)}`}>
                        <span>{t("TOTAL WIN")}</span>
                        <strong key={totalWin}>{formatMoney(totalWin).replace(/\s?ALL$/, "")}</strong>
                      </p>
                    ) : null}
                    {name === "MINOR" && respinsLeft !== null && totalWin === null ? (
                      <p className={`vault-respins is-${phase}`} aria-label={`${t("Respins")} ${respinsLeft}`}>
                        {/* The card's own art has RESPINS on it; the count sits where its number was. */}
                        <strong key={respinsLeft} aria-hidden="true">
                          <span className="vault-respins-edge">{respinsLeft}</span>
                          <span className="vault-respins-fill">{respinsLeft}</span>
                        </strong>
                      </p>
                    ) : null}
                    <span className={`vault-plaque has-art is-${name.toLowerCase()}`} aria-label={`${name} ${amount}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- the plaque's own art, its name already on it */}
                      <img src={PLAQUE_ART[name]} alt="" draggable={false} />
                      <strong>{amount}</strong>
                    </span>
                  </Fragment>
                );
              })}
            </div>
            <div className="vault-tools" aria-hidden="true" />
          </header>

          <aside className="vault-chance" aria-label={t("Chance level")}>
            <p className="vault-chance-title" aria-hidden="true">
              CHANCE
              <br />
              LEVEL
            </p>
            {(state?.game.levels ?? [1, 2, 5, 10]).map((value) => (
              <button
                key={value}
                type="button"
                className={`vault-level is-x${value}${level === value ? " is-on" : ""}${value === 1 ? " is-off" : ""}`}
                aria-pressed={level === value}
                aria-label={value === 1 ? "OFF" : `×${value}`}
                disabled={!canChange}
                onClick={() => {
                  slotSound.unlock();
                  setLevel(value);
                }}
              >
                <span>{value === 1 ? "OFF" : `x${value}`}</span>
              </button>
            ))}
            <p className="vault-total" aria-label={`${t("Total bet")} ${formatMoney(cost)}`}>
              <span>TOTAL BET</span>
              {/* Long totals step down a size so they stay inside the column. */}
              <strong className={chipAmount(cost).length > 8 ? "is-long" : chipAmount(cost).length > 6 ? "is-mid" : undefined}>{chipAmount(cost)}</strong>
            </p>
          </aside>

          {/* A bought Coin Vault's opening: the jaguar clip, then the card. Continue starts the bonus game. */}
          {intro ? (
            <div className={`vault-intro is-${intro}${introExtreme ? " is-extreme" : ""}${introCat ? " is-cat" : ""}`} role="dialog" aria-label={introCat ? t("You won the Prowl bonus game") : t("You won the Coin Vault bonus game")}>
              <video key={introCat ? "cat" : introExtreme ? "extreme" : "plain"} className="vault-intro-clip" autoPlay muted playsInline preload="auto" aria-hidden="true" onEnded={() => setIntro("card")} onError={() => setIntro("card")}>
                <source src={introCat ? `${PROWL_INTRO}.mp4` : introExtreme ? `${BUY_INTRO}-extreme.mp4` : `${BUY_INTRO}.mp4?v=2`} type="video/mp4" />
                <source src={introCat ? `${PROWL_INTRO}.webm` : introExtreme ? `${BUY_INTRO}-extreme.webm` : `${BUY_INTRO}.webm?v=2`} type="video/webm" />
              </video>
              {intro === "card" ? (
                <div className={`vault-intro-card${introExtreme ? " is-extreme" : ""}${introCat ? " is-cat" : ""}`}>
                  <p className="vault-intro-won">
                    {t("CONGRATULATIONS!")}
                    <br />
                    {t("YOU WON")}
                  </p>
                  <h2 className="vault-intro-title">{introCat ? t("PROWL BONUS GAME") : t("COIN VAULT BONUS GAME")}</h2>
                  <span className="vault-intro-artwrap">
                    {/* eslint-disable-next-line @next/next/no-img-element -- the bonus game's symbols and its GRAND, from the user's recording */}
                    <img className="vault-intro-art" src={introCat ? "/casino/vault/prowl-panel.webp" : "/casino/vault/buy-panel.webp"} alt="" draggable={false} />
                    {introExtreme ? (
                      // eslint-disable-next-line @next/next/no-img-element -- the EXTREME stamp's glowing imprint, cut from the user's recording
                      <img className="vault-intro-stamp" src="/casino/vault/extreme-stamp.webp" alt="" draggable={false} />
                    ) : null}
                  </span>
                  <p className="vault-intro-hint">{t("FILL ALL 15 CELLS TO WIN THE GRAND JACKPOT")}</p>
                  <button type="button" className="vault-intro-continue" onClick={finishIntro} autoFocus>
                    {/* eslint-disable-next-line @next/next/no-img-element -- the user's Continue button */}
                    <img src="/casino/vault/continue.webp" alt={t("Continue")} draggable={false} />
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {flyer ? <VaultFlyer key={flyer.key} flyer={flyer} /> : null}
          {gambleOpen && pending ? (
            <VaultGamble
              amount={pending.amount}
              steps={pending.steps}
              canDouble={pending.canDouble}
              state={gamble}
              pick={gamblePick}
              face={gambleFace}
              reduced={reduced}
              onPick={(colour) => void doubleIt(colour)}
              onCollect={collect}
            />
          ) : null}
          {winScreen ? <VaultWinScreen key={winScreen.amount} amount={winScreen.amount} auto={winScreen.auto} pace={SPEEDS[speed].pace} reduced={reduced} onContinue={finishWinScreen} /> : null}

          <VaultTicker running={loaded && phase === "base"} reduced={reduced} />

          {flames ? (
            <div className="vault-flames" aria-hidden="true">
              {(["left", "right"] as const).map((side) => (
                <video key={`${side}${phase === "cat" ? "-red" : ""}`} className={`vault-flames-side is-${side}`} autoPlay loop muted playsInline preload="auto">
                  {/* Safari plays the HEVC copy with its transparency; Chrome and Firefox the WebM. Prowl's are red. */}
                  <source src={`/casino/vault/flames${phase === "cat" ? "-red" : ""}.mov`} type='video/quicktime; codecs="hvc1"' />
                  <source src={`/casino/vault/flames${phase === "cat" ? "-red" : ""}.webm`} type="video/webm" />
                </video>
              ))}
            </div>
          ) : null}
          <div ref={boardEl} className={`vault-board is-${phase}`} role="img" aria-label={board.map((cell) => (cell ? t(VAULT_NAMES[cell.sym]) : t("Empty"))).join(", ")}>
            {Array.from({ length: CELLS }, (_, index) => {
              const column = Math.floor(index / ROWS);
              const row = index % ROWS;
              const cell = board[index];
              const isRolling = rolling.has(index);
              const classes = [
                "vault-cell",
                isRolling ? "is-rolling" : "",
                fresh.has(index) ? "is-fresh" : "",
                lit.has(index) ? "is-lit" : "",
                lit.size > 0 && !lit.has(index) ? "is-dim" : "",
                fading.has(index) ? "is-fading" : "",
                burning === index ? "is-burning" : "",
                paid.has(index) ? "is-paid" : "",
                cell && cell.left !== undefined && phase === "base" ? "is-sticky" : "",
                drawing === index ? "is-drawing" : "",
                !cell && !isRolling ? "is-empty" : "",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <span
                  key={index}
                  className={classes}
                  style={{
                    gridColumn: column + 1,
                    gridRow: row + 1,
                    // This cell's column's place on the reel (set each frame by the reels), and its own row.
                    ["--s" as string]: `var(--s${column}, 0)`,
                    ["--u" as string]: `var(--u${column}, 0)`,
                    ["--n" as string]: `var(--n${column}, -9)`,
                    ["--top" as string]: `var(--top${column}, 0)`,
                    ["--bot" as string]: `var(--bot${column}, 1)`,
                    ["--row" as string]: row,
                  }}
                >
                  <span className="vault-cell-well" />
                  {/* While spinning: the old symbol rides away below the strip and, once the column lands, the new one rides
                      in above it, each in its own slot. */}
                  {isRolling ? (
                    <span className="vault-reel-strip">
                      <span className={`vault-roll is-${phase}`} />
                    </span>
                  ) : null}
                  {[0, 1].map((slot) => {
                    const own = slot === slotOf[index];
                    const mode = own ? (isRolling ? "is-old" : "is-still") : isRolling && arriving.has(index) ? "is-new" : null;
                    if (!mode) return null;
                    const shown = mode === "is-still" ? cell : mode === "is-old" ? (leaving.get(index) ?? null) : (arriving.get(index) ?? null);
                    return (
                      <span key={slot} className={`vault-face ${mode}`}>
                        {shown ? <VaultSymbol cell={shown} bet={g.stake} sticky={phase === "base"} /> : mode === "is-still" ? null : <span className="vault-reel-blank" />}
                      </span>
                    );
                  })}
                </span>
              );
            })}
            {notes.map((note) => (
              <span
                key={note.cell + note.text}
                className="vault-note"
                style={{ left: `${(Math.floor(note.cell / ROWS) + 0.5) * 20}%`, top: `${((note.cell % ROWS) + 0.5) * (100 / 3)}%` }}
                aria-hidden="true"
              >
                {note.text}
              </span>
            ))}
            {banner ? (
              <div className={`vault-banner is-${banner.tone}`} role="status">
                <strong>{banner.title}</strong>
                {banner.sub ? <span>{banner.sub}</span> : null}
              </div>
            ) : null}
            {bigWin ? <BigWin key={bigWin.amount + ":" + bigWin.ms} amount={bigWin.amount} ms={bigWin.ms} onDone={() => setBigWin(null)} /> : null}
            {veil ? (
              <div className="vault-veil" aria-hidden="true" style={{ ["--veil-ms" as string]: `${VEIL_MS * SPEEDS[speed].pace}ms` }}>
                {/* eslint-disable-next-line @next/next/no-img-element -- the smoky veil, cut from the user's recording */}
                <img className="vault-veil-smoke" src="/casino/vault/jaguar-veil.webp" alt="" draggable={false} />
                {/* eslint-disable-next-line @next/next/no-img-element -- the glowing word, cut from the user's recording */}
                <img className="vault-veil-word" src="/casino/vault/jaguar-word.webp" alt="" draggable={false} />
              </div>
            ) : null}
          </div>

          {shopOpen ? (
            <>
              {/* Everything but the bottom bar goes dim; a click on it closes the panel. */}
              <div className="vault-dim" aria-hidden="true" onClick={() => setShopOpen(false)} />
              <div className="vault-shop-wrap">
                <div id="vault-shop-panel" className="vault-shop-panel" role="dialog" aria-label={t("Shop")}>
                  {/* The two bonus games, blue then red, side by side along the top. The names are in the art. */}
                  <div className="vault-shop-bonuses">
                    {/* eslint-disable-next-line @next/next/no-img-element -- the user's banner art, with its title drawn in */}
                    <img src="/casino/vault/bonus-coin.webp" alt="Hold the Jackpot bonus game" />
                    {/* eslint-disable-next-line @next/next/no-img-element -- the user's banner art, with its title drawn in */}
                    <img src="/casino/vault/bonus-cat.webp" alt="Wild Rampage bonus game" />
                  </div>
                  {/* Five cards side by side under the banners, LOW to DOUBLE EXTREME, each with its label at the top. */}
                  <div className="vault-shop-cards">
                    {SHOP_LEVELS.map((level) => (
                      <div key={level.art} className="vault-shop-card">
                        {/* eslint-disable-next-line @next/next/no-img-element -- the user's card art */}
                        <img className="vault-shop-card-art" src="/casino/vault/shop-card.webp" alt="" />
                        {/* eslint-disable-next-line @next/next/no-img-element -- the user's label art, its word drawn in */}
                        <img className={`vault-shop-card-label is-${level.art}`} src={`/casino/vault/level-${level.art}.webp`} alt={level.name} />
                        {level.prize ? (
                          // eslint-disable-next-line @next/next/no-img-element -- the user's coin art, cut from its background
                          <img className={`vault-shop-card-prize is-${level.prize}`} src={`/casino/vault/${level.prize}-coins.webp`} alt="" />
                        ) : null}
                        {level.mystery ? (
                          // eslint-disable-next-line @next/next/no-img-element -- the user's mystery coin art, cut from its background
                          <img className={`vault-shop-card-mystery is-${level.mystery}`} src={`/casino/vault/mystery-${level.mystery}.webp`} alt="" />
                        ) : null}
                        {(() => {
                          const price = `${priceAmount(buyPrices[level.kind] * g.stake)} ALL`;
                          return (
                            <p className="vault-shop-card-price" style={{ ["--len" as string]: price.length }}>
                              {price}
                            </p>
                          );
                        })()}
                        {/* The user's animated BUY button: buys this Coin Vault at the bet and volatility in play. */}
                        <button
                          type="button"
                          className="vault-shop-card-buy"
                          aria-label={t("Buy {name} for {amount}", { name: level.name, amount: formatMoney(buyPrices[level.kind] * g.stake) })}
                          disabled={!canChange || g.stake * buyPrices[level.kind] > g.balance + 1e-9}
                          onClick={() => {
                            slotSound.unlock();
                            setShopOpen(false);
                            void play(level.kind);
                          }}
                        >
                          <video autoPlay loop muted playsInline preload="auto" aria-hidden="true">
                            <source src="/casino/vault/buy.mp4" type="video/mp4" />
                            <source src="/casino/vault/buy.webm" type="video/webm" />
                          </video>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
                {/* The user's green X on the frame's top-right corner: closes the panel. */}
                <button type="button" className="vault-shop-close" aria-label={t("Close")} onClick={() => setShopOpen(false)} />
              </div>
            </>
          ) : null}

          <div className="vault-bar">
            {/* Left: the balance over the info, menu, sound and help buttons. */}
            <div className="vault-bar-left">
              <p className="vault-balance">
                <MoneyBag />
                <strong aria-label={`${t("Balance")} ${formatMoney(g.balance)}`}>{chipAmount(g.balance)}</strong>
              </p>
              <div className="vault-bar-tools">
                <button type="button" className="vault-tool" aria-label={t("Pays and rules")} onClick={() => setRules("pays")}>
                  <ToolIcon
                    draw={(e) => (
                      <>
                        <circle cx="12" cy="12" r="9.4" strokeWidth={2 + e} fill="none" />
                        <rect x="10.6" y="6.1" width="2.8" height="2.5" rx="0.4" strokeWidth={e} />
                        <rect x="10.6" y="10.1" width="2.8" height="7.8" rx="0.4" strokeWidth={e} />
                      </>
                    )}
                  />
                </button>
                <button type="button" className="vault-tool" aria-label={t("Last spins")} onClick={() => document.getElementById("vault-history")?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                  <ToolIcon draw={(e) => <path d="M6 6.6h12M6 12h12M6 17.4h12" strokeWidth={3.6 + e} strokeLinecap="round" fill="none" />} />
                </button>
                <button
                  type="button"
                  className="vault-tool"
                  aria-pressed={!heard}
                  aria-label={heard ? t("Sound on") : t("Sound off")}
                  onClick={() => {
                    const next = !heard;
                    slotSound.setOn(next);
                    if (next) slotSound.sample(CLICK, CLICK_VOLUME);
                    setHeard(next);
                  }}
                >
                  <ToolIcon
                    draw={(e) => (
                      <>
                        <path d="M3.4 9.2h3.8l5-4.2v14l-5-4.2H3.4Z" strokeWidth={1.7 + e} strokeLinejoin="round" fill="none" />
                        {heard ? (
                          <path d="M15.2 9.4a3.8 3.8 0 0 1 0 5.2M17.8 7.2a7 7 0 0 1 0 9.6" strokeWidth={1.7 + e} fill="none" strokeLinecap="round" />
                        ) : (
                          <path d="m15.4 9.4 5 5.2m0-5.2-5 5.2" strokeWidth={1.9 + e} strokeLinecap="round" fill="none" />
                        )}
                      </>
                    )}
                  />
                </button>
                <button type="button" className="vault-tool" aria-label={t("How to play")} onClick={() => setRules("how")}>
                  <ToolIcon
                    draw={(e) => (
                      <text x="12" y="21" textAnchor="middle" fontSize="23" fontWeight="700" strokeWidth={e * 1.4} strokeLinejoin="round" style={{ fontFamily: "var(--vault-bar-font), Arial Rounded MT Bold, sans-serif" }}>
                        ?
                      </text>
                    )}
                  />
                </button>
              </div>
            </div>
            {/* The user's animated cart tile, between the balance and the message: opens the cart's panel. */}
            <button type="button" className={`vault-shop${shopOpen ? " is-on" : ""}`} aria-label={t("Shop")} aria-expanded={shopOpen} aria-controls="vault-shop-panel" onClick={() => setShopOpen((open) => !open)}>
              <video autoPlay loop muted playsInline preload="auto" aria-hidden="true">
                <source src="/casino/vault/shop.mp4" type="video/mp4" />
                <source src="/casino/vault/shop.webm" type="video/webm" />
              </video>
            </button>
            {/* Middle: what is happening over the bets, the one in play in green. */}
            <div className="vault-bar-mid">
              <div className="vault-message-row">
              {/* A win waiting at the end of a round: x2 on the left risks it, the fist on the right collects it. */}
              {pending && !playing ? (
                <button type="button" className="vault-win-button is-gamble" aria-label={t("Double or nothing")} disabled={!pending.canDouble || Boolean(gamble)} onClick={() => setGambleOpen(true)}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- the user's x2 button art */}
                  <img src="/casino/vault/win-gamble.webp" alt="" draggable={false} />
                </button>
              ) : null}
              <p className={`vault-message${state?.closed || costProblem ? " is-problem" : ""}${pending && !playing ? ` is-win${gamble ? ` is-${gamble}` : ""}` : ""}`} aria-live="polite">
                {pending && !playing ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element -- the trophy from the user's reference */}
                    <img className="vault-win-trophy" src="/casino/vault/win-trophy.webp" alt="" draggable={false} />
                    <strong className="vault-win-amount" key={`${pending.amount}-${gamble ?? ""}`}>
                      {chipAmount(gamble === "lost" ? 0 : pending.amount)}
                    </strong>
                  </>
                ) : state?.closed ??
                  costProblem ??
                  (winShown > 0 ? (
                    t("Win {amount}", { amount: formatMoney(winShown) })
                  ) : playing ? (
                    t("Good luck!")
                  ) : volatilityNote ? (
                    volatilityNote.step === "picked" ? (
                      <>
                        {t(VOLATILITY_SAYS[volatilityNote.volatility].picked)}
                        <Chillies lit={VOLATILITY_LIT[volatilityNote.volatility]} />
                      </>
                    ) : (
                      t(VOLATILITY_SAYS[volatilityNote.volatility].means)
                    )
                  ) : (
                    t("Press Spin to Win")
                  ))}
              </p>
              {pending && !playing ? (
                <button type="button" className="vault-win-button is-collect" aria-label={t("Collect")} disabled={Boolean(gamble)} onClick={collect}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- the user's collect button art */}
                  <img src="/casino/vault/win-collect.webp" alt="" draggable={false} />
                </button>
              ) : null}
              </div>
              <div className="vault-bets" role="group" aria-label={t("Bet")}>
                <button type="button" className="vault-bet-arrow" onClick={() => stepBet(-1)} disabled={!canChange || betIndex <= 0} aria-label={t("Lower the stake")}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="4" y="9.2" width="16" height="5.6" rx="1.4" />
                  </svg>
                </button>
                {betWindow.map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={`vault-bet-chip${value === g.stake ? " is-on" : ""}${value === topBet ? " is-top" : ""}`}
                    aria-pressed={value === g.stake}
                    aria-label={t("Bet {amount}", { amount: formatMoney(value) })}
                    disabled={!canChange}
                    onClick={() => {
                      if (value === g.stake) return;
                      slotSound.unlock();
                      slotSound.click();
                      g.setStake(value);
                    }}
                  >
                    {chipAmount(value)}
                  </button>
                ))}
                <button type="button" className="vault-bet-arrow" onClick={() => stepBet(1)} disabled={!canChange || betIndex < 0 || betIndex >= allowed.length - 1} aria-label={t("Raise the stake")}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M9.2 4.4h5.6v4.8h4.8v5.6h-4.8v4.8H9.2v-4.8H4.4V9.2h4.8Z" strokeLinejoin="round" />
                  </svg>
                </button>
              </div>
            </div>
            <div className="vault-controls">
              {/* Left of the spin button: the chillies step the volatility standard → high → low and round again. */}
              <button
                type="button"
                className="vault-chilli"
                aria-label={`${t("Volatility")}: ${t(VOLATILITY_SAYS[volatility].picked)}`}
                disabled={!canChange}
                onClick={() => {
                  slotSound.unlock();
                  const next = VOLATILITY_NEXT[volatility];
                  setVolatility(next);
                  setVolatilityNote({ volatility: next, step: "picked" });
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- the volatility button art */}
                <img src={VOLATILITY_ART[volatility]} alt="" draggable={false} />
              </button>
              {playing ? (
                <button
                  type="button"
                  className="vault-spin is-skip"
                  data-key="Space Enter"
                  aria-label={t("Stop the reels")}
                  onClick={() => {
                    skipRef.current = true;
                    slotSound.click();
                  }}
                >
                  {/* While the reels shuffle, the stop hand; after (the win and any bonus playing out), the spin button with its
                      arrows turning. Pressed, either hurries the round along. */}
                  {shuffling ? (
                    // eslint-disable-next-line @next/next/no-img-element -- the stop button's own art
                    <img className="vault-spin-stop" src={STOP} alt="" draggable={false} />
                  ) : paying ? (
                    // eslint-disable-next-line @next/next/no-img-element -- the fast-forward button's own art
                    <img className="vault-spin-stop" src={SKIP} alt="" draggable={false} />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element -- the spin button's own art
                    <img src={SPIN} alt="" draggable={false} />
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  className="vault-spin"
                  data-key="Space Enter"
                  aria-label={t("Spin")}
                  disabled={!state || autoLeft > 0 || Boolean(g.stakeProblem) || Boolean(costProblem) || Boolean(state.closed)}
                  onClick={() => void play()}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- the spin button's own art */}
                  <img src={SPIN} alt="" draggable={false} />
                </button>
              )}
              {/* Right of the spin button: the speed button over autoplay. */}
              <div className="vault-side-buttons">
                <button
                  type="button"
                  className="vault-turbo"
                  aria-label={t(SPEEDS[speed].label)}
                  onClick={() => {
                    slotSound.unlock();
                    setSpeed((now) => (now + 1) % SPEEDS.length);
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- the speed button art */}
                  <img src={SPEEDS[speed].art} alt="" draggable={false} />
                </button>
                <button
                  type="button"
                  className={`vault-auto${autoLeft > 0 ? " is-on" : ""}`}
                  aria-label={autoLeft > 0 ? t("Stop {count}", { count: autoLeft }) : t("Auto")}
                  aria-expanded={autoOpen}
                  disabled={!state || Boolean(state.closed) || (autoLeft === 0 && (playing || Boolean(g.stakeProblem) || Boolean(costProblem)))}
                  onClick={() => {
                    slotSound.unlock();
                    if (autoLeft > 0) setAutoLeft(0);
                    else setAutoOpen(true);
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- the autoplay button art */}
                  <img src={AUTOPLAY} alt="" draggable={false} />
                  {autoLeft > 0 ? <span className="vault-auto-count">{autoLeft}</span> : null}
                </button>
              </div>
            </div>
          </div>

          {autoOpen ? (
            <div className="vault-autoplay" role="dialog" aria-modal="true" aria-label="AUTO">
              <div className="vault-autoplay-shade" />
              <div className="vault-autoplay-panel">
                <p className="vault-autoplay-title">AUTO</p>
                <label className="vault-autoplay-row">
                  <span>SPINS</span>
                  <input type="range" min={10} max={100} step={10} value={spins} onChange={(event) => setSpins(Number(event.target.value))} />
                  <span className="vault-autoplay-value">{spins}</span>
                </label>
                <label className="vault-autoplay-row">
                  <span>WIN LIMIT</span>
                  <input type="range" min={0} max={LIMITS.length - 1} step={1} value={winLimit} aria-valuetext={limitLabel(winLimit)} onChange={(event) => setWinLimit(Number(event.target.value))} />
                  <span className="vault-autoplay-value">{limitLabel(winLimit)}</span>
                </label>
                <label className="vault-autoplay-row">
                  <span>LOSS LIMIT</span>
                  <input type="range" min={0} max={LIMITS.length - 1} step={1} value={lossLimit} aria-valuetext={limitLabel(lossLimit)} onChange={(event) => setLossLimit(Number(event.target.value))} />
                  <span className="vault-autoplay-value">{limitLabel(lossLimit)}</span>
                </label>
                <div className="vault-autoplay-actions">
                  <button
                    type="button"
                    className="vault-autoplay-start"
                    onClick={() => {
                      slotSound.unlock();
                      autoStart.current = { balance: g.balance };
                      setAutoOpen(false);
                      setAutoLeft(spins);
                    }}
                  >
                    START
                  </button>
                  <button type="button" className="vault-autoplay-close" onClick={() => setAutoOpen(false)}>
                    CLOSE
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </section>
      <div id="vault-history" />
      {state ? (
        <HouseHistory<VaultRecord>
          title={t("Last spins")}
          help={t("Your newest Jungle Vault spins. They're also in My money, as one Jungle Vault line for each day.")}
          empty="No spins yet."
          rows={state.recent}
          describe={(round) => ({
            head: round?.gamble ? (round.gamble.won ? t("x2: doubled") : t("x2: lost")) : round && round.win > 0 ? t("{times}× the bet", { times: round.win }) : t("No win"),
            detail: round?.gamble ? t("Double or nothing") : [
              round?.coin ? (round.coin.grand ? "Coin Vault GRAND" : "Coin Vault") : null,
              round?.cat ? (round.cat.grand ? "Prowl GRAND" : "Prowl") : null,
              round && (round.level ?? 1) > 1 ? `×${round.level}` : null,
            ]
              .filter(Boolean)
              .join(" · ") || t("Paid spin"),
          })}
        />
      ) : null}
      {rules && state ? (
        <RulesSheet onClose={() => setRules(false)}>
          <VaultRules state={state} stake={g.stake} />
        </RulesSheet>
      ) : null}
    </div>
  );
}

/** A big win: the amount counts up in large gold figures over the board. */
function BigWin({ amount, ms, onDone }: { amount: number; ms: number; onDone: () => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const format = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const start = performance.now();
    let frame = 0;
    let hold = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / ms);
      if (ref.current) ref.current.textContent = format(amount * p);
      if (p < 1) frame = requestAnimationFrame(tick);
      else hold = window.setTimeout(onDone, 900);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(hold);
    };
  }, [amount, ms, onDone]);
  return (
    <div className="vault-bigwin" role="status" aria-label={String(amount)}>
      <em>BIG WIN</em>
      <span ref={ref} />
    </div>
  );
}

type GambleColour = "red" | "blue";
/** How many doubles in a row the server allows: one dot each on the gamble page. */
const GAMBLE_ROUNDS = 5;

/**
 * The gamble page, rebuilt from the user's recording on art cut from it: the jungle temple, ROUND and its dots, a red
 * and a blue gem to guess with, the jaguar coin flipping between the two colours in the middle, and the bar with the
 * win (trophy), the fist to collect it, and what it doubles to (×2).
 */
function VaultGamble({
  amount,
  steps,
  canDouble,
  state,
  pick,
  face,
  reduced,
  onPick,
  onCollect,
}: {
  amount: number;
  steps: number;
  canDouble: boolean;
  state: null | "deciding" | "won" | "lost";
  pick: GambleColour | null;
  face: GambleColour | null;
  reduced: boolean;
  onPick: (colour: GambleColour) => void;
  onCollect: () => void;
}) {
  const { t } = useI18n();
  const busy = state !== null;
  const shown = state === "lost" ? 0 : amount;
  const gem = (colour: GambleColour) => {
    const lit = face ? face === colour : pick === colour;
    const dim = face ? face !== colour : pick !== null && pick !== colour;
    return (
      <button
        type="button"
        className={`vault-gamble-gem is-${colour}${lit ? " is-lit" : ""}${dim ? " is-dim" : ""}`}
        aria-label={colour === "red" ? t("Red") : t("Blue")}
        disabled={busy || !canDouble}
        onClick={() => onPick(colour)}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- the gem, cut from the user's recording */}
        <img src={`/casino/vault/gamble-gem-${colour}.webp`} alt="" draggable={false} />
        {/* eslint-disable-next-line @next/next/no-img-element -- its fiery glow when picked or under the pointer */}
        <img className="vault-gamble-gem-lit" src={`/casino/vault/gamble-gem-${colour}-lit.webp`} alt="" draggable={false} />
      </button>
    );
  };
  return (
    <div className={`vault-gamble${state === "lost" ? " is-lost" : ""}`} role="dialog" aria-label={t("Double or nothing")}>
      <div className="vault-gamble-stage">
        <p className="vault-gamble-round">{t("ROUND")}</p>
        <ol className="vault-gamble-dots" aria-label={t("Round {n} of {all}", { n: Math.min(steps + 1, GAMBLE_ROUNDS), all: GAMBLE_ROUNDS })}>
          {Array.from({ length: GAMBLE_ROUNDS }, (_, i) => (
            <li key={i} className={i < steps ? "is-done" : i === steps ? "is-now" : ""} />
          ))}
        </ol>
        <p className={`vault-gamble-guess${busy ? " is-faded" : ""}`}>{t("GUESS THE COLOUR")}</p>
        {gem("red")}
        {gem("blue")}
        <div className={`vault-gamble-coin${face ? ` is-${face}` : state === "deciding" ? " is-fast" : ""}${reduced ? " is-still" : ""}`} aria-hidden="true">
          <div className="vault-gamble-coin-spin">
            {/* eslint-disable-next-line @next/next/no-img-element -- the coin's red face */}
            <img className="is-front" src="/casino/vault/gamble-coin-red.webp" alt="" draggable={false} />
            {/* eslint-disable-next-line @next/next/no-img-element -- the coin's blue face */}
            <img className="is-back" src="/casino/vault/gamble-coin-blue.webp" alt="" draggable={false} />
          </div>
        </div>
        <p className="vault-gamble-value is-win" aria-label={`${t("Win")} ${formatMoney(shown)}`}>
          <span key={shown}>{chipAmount(shown)}</span>
        </p>
        <button type="button" className="vault-gamble-collect" aria-label={t("Collect")} disabled={busy} onClick={onCollect}>
          {/* eslint-disable-next-line @next/next/no-img-element -- the round fist, cut from the recording */}
          <img src="/casino/vault/gamble-collect.webp" alt="" draggable={false} />
        </button>
        <p className="vault-gamble-value is-double" aria-label={`×2 ${formatMoney(shown * 2)}`}>
          <span key={shown}>{chipAmount(shown * 2)}</span>
        </p>
      </div>
    </div>
  );
}

/** A prize's value on its way up into TOTAL WIN: where it starts and how far it goes, in pixels of the screen. */
type Flyer = {
  key: string;
  text: string;
  x0: number;
  y0: number;
  dx: number;
  dy: number;
  ms: number;
  width: number;
  /** The prize's cell, where the jaguar rises: its centre, its size, and a small tilt so each one sits a little differently. */
  cx: number;
  cy: number;
  size: number;
  tilt: number;
};

/** The jaguar rising out of the prize, the value popping over it, then flying into TOTAL WIN with a fiery streak
    growing behind it along the way. */
function VaultFlyer({ flyer }: { flyer: Flyer }) {
  const length = Math.hypot(flyer.dx, flyer.dy);
  const angle = (Math.atan2(flyer.dy, flyer.dx) * 180) / Math.PI;
  return (
    <>
    <span
      className="vault-jaguar-burst"
      aria-hidden="true"
      style={{
        left: flyer.cx,
        top: flyer.cy,
        width: flyer.size,
        height: flyer.size,
        ["--ms" as string]: `${flyer.ms}ms`,
        ["--tilt" as string]: `${flyer.tilt}deg`,
      }}
    >
      <video
        autoPlay
        muted
        playsInline
        preload="auto"
        ref={(video) => {
          // Stretched to the prize's time, so it rises, roars and fades with the value however fast the game runs.
          if (video) video.playbackRate = Math.min(4, Math.max(0.5, 875 / flyer.ms));
        }}
      >
        <source src={`${JAGUAR_BURST}.mov`} type='video/quicktime; codecs="hvc1"' />
        <source src={`${JAGUAR_BURST}.webm`} type="video/webm" />
      </video>
    </span>
    <span
      className="vault-flyer"
      aria-hidden="true"
      style={{
        left: flyer.x0,
        top: flyer.y0,
        ["--dx" as string]: `${flyer.dx}px`,
        ["--dy" as string]: `${flyer.dy}px`,
        ["--len" as string]: `${length}px`,
        ["--angle" as string]: `${angle}deg`,
        ["--ms" as string]: `${flyer.ms}ms`,
        ["--size" as string]: `${flyer.width * 0.042}px`,
      }}
    >
      <span className="vault-flyer-streak" />
      <span className="vault-flyer-value">{flyer.text}</span>
    </span>
    </>
  );
}

/** One coin in the win screen's fountain, in screen widths and seconds. */
type FlyingCoin = { x: number; y: number; vx: number; vy: number; size: number; spin: number; turn: number; tilt: number };

/**
 * The win screen after a bonus game, rebuilt from the user's recording: the blue backdrop, CONGRATULATIONS! YOU WON,
 * the amount counting up in big gold figures, and Continue. Gold coins burst up from behind the amount, arc to the top
 * and rain down past the edges, flipping as they go (about 30 in the air at once, as in the recording). Drawn on a
 * canvas: one layer however many coins, and nothing filtered (Safari).
 */
function VaultWinScreen({ amount, auto, pace, reduced, onContinue }: { amount: number; auto: boolean; pace: number; reduced: boolean; onContinue: () => void }) {
  const { t } = useI18n();
  const figures = useRef<HTMLParagraphElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const full = formatMoney(amount);

  // The count-up, written straight to the figures (no re-renders), then the coins' clink stops.
  useEffect(() => {
    const ms = reduced ? 1 : Math.min(2600, 900 + Math.sqrt(amount) * 18) * pace;
    if (!reduced) slotSound.coins(ms);
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / ms);
      const eased = 1 - Math.pow(1 - p, 3);
      const text = p < 1 ? formatMoney(Math.floor(amount * eased * 100) / 100) : full;
      // Both layers: the red-brown side behind, the gold face on top.
      figures.current?.querySelectorAll("span").forEach((layer) => {
        layer.textContent = text;
      });
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [amount, full, pace, reduced]);

  // Autoplay doesn't wait for Continue.
  useEffect(() => {
    if (!auto) return;
    const timer = window.setTimeout(onContinue, 3200 * pace);
    return () => window.clearTimeout(timer);
  }, [auto, pace, onContinue]);

  // The fountain.
  useEffect(() => {
    const el = canvas.current;
    if (!el || reduced) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const art = new Image();
    art.src = WIN_COIN;
    let width = 0;
    let height = 0;
    const fit = () => {
      const box = el.getBoundingClientRect();
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      width = box.width;
      height = box.height;
      el.width = Math.max(1, Math.round(width * ratio));
      el.height = Math.max(1, Math.round(height * ratio));
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    };
    fit();
    const resize = new ResizeObserver(fit);
    resize.observe(el);
    const coins: FlyingCoin[] = [];
    const add = () =>
      coins.push({
        x: 0.5 + (Math.random() - 0.5) * 0.06,
        y: 0.47 * (9 / 16),
        vx: (Math.random() - 0.5) * 0.7,
        vy: -(0.7 + Math.random() * 0.4),
        size: 0.028 + Math.random() * 0.04,
        spin: Math.random() * Math.PI * 2,
        turn: (6 + Math.random() * 9) * (Math.random() < 0.5 ? -1 : 1),
        tilt: (Math.random() - 0.5) * 0.8,
      });
    for (let i = 0; i < 18; i++) add();
    const GRAVITY = 1.8;
    const RATE = 24;
    let owed = 0;
    let last = performance.now();
    let frame = 0;
    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000) / pace;
      last = now;
      owed += RATE * dt;
      while (owed >= 1) {
        add();
        owed -= 1;
      }
      ctx.clearRect(0, 0, width, height);
      const bottom = height / width;
      for (let i = coins.length - 1; i >= 0; i--) {
        const c = coins[i];
        c.vy += GRAVITY * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.spin += c.turn * dt;
        if (c.y - c.size > bottom || c.x < -0.1 || c.x > 1.1) {
          coins.splice(i, 1);
          continue;
        }
        if (!art.complete || art.naturalWidth === 0) continue;
        const flip = Math.max(0.12, Math.abs(Math.cos(c.spin)));
        const size = c.size * width;
        ctx.save();
        ctx.translate(c.x * width, c.y * width);
        ctx.rotate(c.tilt);
        ctx.scale(flip, 1);
        ctx.drawImage(art, -size / 2, -size / 2, size, size);
        ctx.restore();
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
    };
  }, [pace, reduced]);

  return (
    <div className="vault-winscreen" role="dialog" aria-label={t("You won {amount}", { amount: full })}>
      <canvas ref={canvas} className="vault-winscreen-coins" aria-hidden="true" />
      <p className="vault-winscreen-won">
        {t("CONGRATULATIONS!")}
        <br />
        {t("YOU WON")}
      </p>
      <p ref={figures} className="vault-winscreen-amount" style={{ ["--len" as string]: full.length }}>
        <span className="vault-winscreen-side" aria-hidden="true">
          {reduced ? full : formatMoney(0)}
        </span>
        <span className="vault-winscreen-face">{reduced ? full : formatMoney(0)}</span>
      </p>
      <button type="button" className="vault-intro-continue vault-winscreen-continue" onClick={onContinue} autoFocus>
        {/* eslint-disable-next-line @next/next/no-img-element -- the user's Continue button */}
        <img src="/casino/vault/continue.webp" alt={t("Continue")} draggable={false} />
      </button>
    </div>
  );
}

/** The pays at the bet chosen, and the rules. */
function VaultRules({ state, stake }: { state: VaultState; stake: number }) {
  const { t } = useI18n();
  const game = state.game;
  const at = (times: number) => formatMoney(times * stake);
  const sample = (cell: VaultCell) => (
    <span className="vault-rules-symbol">
      <VaultSymbol cell={cell} bet={stake} />
    </span>
  );
  return (
    <div className="vault-rules">
      <p>{t("Jungle Vault is played on 15 cells that each spin on their own. There are no regular symbols: prizes are only won in the two bonus games, and bonus symbols pay only at the end of their bonus game. Amounts here are at your bet of {amount}.", { amount: formatMoney(stake) })}</p>
      <h3>Coin Vault</h3>
      <ul className="vault-rules-list">
        <li>
          {sample({ sym: "COIN", value: 3 })}
          <span>{t("Coins pay {low} to {high}.", { low: at(game.coinValues[0]), high: at(game.coinValues[1]) })}</span>
        </li>
        <li>
          {sample({ sym: "FIRE", value: 8 })}
          <span>{t("Fire coins land in the base game only and pay {low} to {high}. They stay on their cell, spin after spin, until a Coin Vault ends, and are paid at its end.", { low: at(game.fireValues[0]), high: at(game.fireValues[1]) })}</span>
        </li>
        <li>
          {sample({ sym: "MAJOR" })}
          <span>{t("MINI, MINOR and MAJOR jackpots land during the Coin Vault and pay {mini}, {minor} and {major}. The same jackpot can be won more than once.", { mini: at(game.jackpots.MINI), minor: at(game.jackpots.MINOR), major: at(game.jackpots.MAJOR) })}</span>
        </li>
        <li>
          {sample({ sym: "POT" })}
          <span>{t("The pot collects the value of every coin and fire coin and multiplies it by {low} to {high}.", { low: `×${game.potMults[0]}`, high: `×${game.potMults[1]}` })}</span>
        </li>
        <li>
          {sample({ sym: "MYSTERY" })}
          <span>{t("The mystery opens to a coin, a pot or a jackpot (never a fire coin); the jackpot mystery opens to a MINI, MINOR or MAJOR. They open one by one at the end of the bonus game.")}</span>
        </li>
      </ul>
      <h3>Prowl</h3>
      <ul className="vault-rules-list">
        <li>
          {sample({ sym: "CAT" })}
          <span>
            {t("At the end of Prowl its 10 lines pay for panthers of any kind in a row from the leftmost column: {pays}.", {
              pays: game.linePays.map((pay, i) => `${i + 2}× ${at(pay)}`).reverse().join(" · "),
            })}
          </span>
        </li>
        <li>
          {sample({ sym: "CAT_MULT" })}
          <span>{t("The multiplier panther draws {low} to {high} at the end of Prowl and multiplies every line it is on.", { low: `×${game.catMults[0]}`, high: `×${game.catMults[1]}` })}</span>
        </li>
        <li>
          {sample({ sym: "CAT_MYSTERY" })}
          <span>{t("The panther mystery opens to a panther or a MINI, MINOR or MAJOR panther; the panther jackpot mystery to a MINI, MINOR or MAJOR panther. Jackpot panthers pay their jackpot and count on lines too.")}</span>
        </li>
        <li>
          {sample({ sym: "CAT_JP", left: 7 })}
          <span>{t("In the base game, panther jackpot mysteries and multiplier panthers land sticky: for {low} to {high} spins (the number on them is the spins left), or ∞, until the next Prowl ends.", { low: game.stickySpins[0], high: game.stickySpins[1] })}</span>
        </li>
      </ul>
      <h3 id="vault-rules-how">{t("Bonus games")}</h3>
      <p>{t("{count} or more of a bonus game's symbols on the cells start it, sticky symbols included. All its symbols hold, and only its symbols land. 3 respins; each new symbol sets them back to 3. It ends when they run out or all 15 cells are full.", { count: game.trigger })}</p>
      <p>{t("All 15 cells full pays the GRAND, {amount}, in place of everything else in that bonus game. It's the most a spin can pay.", { amount: at(game.grand) })}</p>
      <h3>{t("Chance level")}</h3>
      <p>{t("Chance level ×2, ×5 or ×10 multiplies what a spin costs and starts both bonus games about that many times as often. Prizes stay at your bet. Sticky symbols belong to the bet and chance level they landed at.")}</p>
      <h3>{t("Volatility")}</h3>
      <p>{t("The chillies next to Spin pick the volatility. Low (one chilli) starts the bonus games more often and they pay less; high (all three) starts them less often, and more symbols land in their respins, so they pay more. Standard (two) is in between. What a spin costs and the payout rate are the same at all three. Sticky symbols belong to the volatility they landed at.")}</p>
      <p className="muted">{t("The game pays back {rate}% of what's bet on average, over a very large number of spins.", { rate: game.payoutRate })}</p>
    </div>
  );
}

/** The banner over the top of the board (see TICKER): shown only in the base game. */
function VaultTicker({ running, reduced }: { running: boolean; reduced: boolean }) {
  const { t } = useI18n();
  /** Which message, and whether the bar is open, closing or away. */
  const [showing, setShowing] = useState<{ index: number; state: "open" | "closing" } | null>(null);
  const clipEl = useRef<HTMLDivElement>(null);
  const textEl = useRef<HTMLSpanElement>(null);

  // The round: open with a message, close after its time, stay away, then open with the next one.
  useEffect(() => {
    if (!running) {
      setShowing(null);
      return;
    }
    let index = 0;
    let timer = 0;
    const open = () => {
      setShowing({ index, state: "open" });
      timer = window.setTimeout(() => {
        setShowing({ index, state: "closing" });
        timer = window.setTimeout(() => {
          setShowing(null);
          index = (index + 1) % TICKER.messages.length;
          timer = window.setTimeout(open, TICKER.away - TICKER.pop);
        }, TICKER.pop);
      }, TICKER.shown - TICKER.pop);
    };
    open();
    return () => window.clearTimeout(timer);
  }, [running]);

  // The message's glide, measured against the bar once it's on the page.
  const index = showing?.index;
  useEffect(() => {
    const clip = clipEl.current;
    const text = textEl.current;
    if (index === undefined || !clip || !text || reduced) return;
    const room = clip.clientWidth;
    const width = text.scrollWidth;
    const pad = room * 0.015;
    const fits = width <= room - 2 * pad;
    const settled = fits ? (room - width) / 2 : pad;
    const shown = fits ? settled : room - pad - width;
    const at = (ms: number) => ms / TICKER.shown;
    const animation = text.animate(
      [
        { offset: 0, transform: `translateX(${room}px)` },
        { offset: at(300), transform: `translateX(${room}px)`, easing: "cubic-bezier(0.25, 0.46, 0.45, 0.94)" },
        { offset: at(2100), transform: `translateX(${settled}px)`, easing: "linear" },
        { offset: at(6600), transform: `translateX(${shown}px)`, easing: "cubic-bezier(0.12, 0, 0.39, 0)" },
        { offset: at(8500), transform: `translateX(${-width}px)` },
        { offset: 1, transform: `translateX(${-width}px)` },
      ],
      { duration: TICKER.shown, fill: "both" },
    );
    return () => animation.cancel();
  }, [index, reduced]);

  if (!showing) return null;
  return (
    <div className={`vault-ticker${showing.state === "closing" ? " is-closing" : ""}`} aria-hidden="true">
      <div ref={clipEl} className="vault-ticker-clip">
        <span ref={textEl} className="vault-ticker-text">
          {t(TICKER.messages[showing.index])}
        </span>
      </div>
    </div>
  );
}

/** Three little gold chillies after the volatility's name in the message bar, the volatility's own lit, the rest dark. */
function Chillies({ lit }: { lit: number }) {
  return (
    <span className="vault-message-chillies" aria-hidden="true">
      {[0, 1, 2].map((index) => (
        <svg key={index} viewBox="0 0 12 24" className={index < lit ? "is-lit" : undefined}>
          <path d="M7.4 1.2c.5.9.3 2-.4 2.7 2 .5 3.3 2.2 3.1 4.4-.3 4.4-2.4 9.6-6.8 14.4-.7.7-1.8.3-1.7-.7.5-4.1.6-8.4.4-12.3-.1-2.2 1.3-4.1 3.4-4.4.5-.6.7-1.5.5-2.3Z" />
        </svg>
      ))}
    </span>
  );
}

/** A bet chip's amount, without the currency the balance already shows. */
/** A price: thousands grouped, decimals only when there are any. */
function priceAmount(value: number) {
  return value.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function chipAmount(value: number) {
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** The money bag by the balance. */
function MoneyBag() {
  return (
    <svg className="vault-bag" viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id="vault-bag-gold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffe48a" />
          <stop offset="1" stopColor="#d48a12" />
        </linearGradient>
      </defs>
      <path d="M11 4.5c1.6 1.3 3.4 1.3 5 0 1.6 1.3 3.4 1.3 5 0l-2.4 5.2h-5.2Z" fill="url(#vault-bag-gold)" stroke="#6b3a05" strokeWidth="1" strokeLinejoin="round" />
      <path d="M12.6 10.6h6.8c5.4 3.4 8.4 8 8.4 12.2 0 3.6-2.6 5.2-6.6 5.2H10.8c-4 0-6.6-1.6-6.6-5.2 0-4.2 3-8.8 8.4-12.2Z" fill="url(#vault-bag-gold)" stroke="#6b3a05" strokeWidth="1.1" />
      <text x="16" y="24.8" textAnchor="middle" fontSize="11" fontWeight="900" fill="#7a4306" fontFamily="Arial Black, Arial, sans-serif">$</text>
    </svg>
  );
}

/** A tool sign drawn twice, as on the reference bar's red tiles: first a little fatter in dark brown, for its outline,
    then in pale gold on top. `draw` gets how much fatter to make each stroke (0 for the gold). */
function ToolIcon({ draw }: { draw: (extra: number) => ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <g stroke="#3e0f04" fill="#3e0f04">{draw(1.4)}</g>
      <g stroke="#f6df86" fill="#f6df86">{draw(0)}</g>
    </svg>
  );
}
