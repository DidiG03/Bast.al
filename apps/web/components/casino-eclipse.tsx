"use client";

import { useAuth } from "@clerk/nextjs";
import Link from "next/link";
// The rounded lettering of the game's cards and readouts (the Buy feature and Special bets cards, Credit and Bet).
import "@fontsource/lilita-one/400.css";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { LastSpins } from "./casino-last-spins";
import { CountedWin, overview } from "./casino-slot";
import { EclipseBigWin, GOOD_WIN, bigWinTier } from "./eclipse-big-win";
import { HUGE, HUGE_GROW, eclipseDrawer, eclipseSymbolImage, loadEclipseArt } from "./eclipse-symbols";
import { EclipseCloudBank, EclipseFreeSpinsCard } from "./eclipse-free-spins-card";
import { letteringWidth, linePath } from "./eclipse-letters";
import { EclipseSunCard } from "./eclipse-sun-card";
import { EclipseStormSweep, STORM_COVERED_MS, prepareStorm } from "./eclipse-storm";
import { EclipseSwitchFx } from "./eclipse-switch-fx";
import { useI18n, type I18n } from "./i18n-provider";
import { LoadingSpinner, PageLoading } from "./loading-spinner";
import { useChipBalance } from "./balance-chip";
import { EscapeCloses, useDismiss } from "./use-dismiss";
import { useRealtime } from "./realtime-provider";
import { SlotReels, type ReelWin, type SlotReelsHandle } from "./slot-reels";
import { slotSound } from "./slot-sounds";
import { useToast } from "./toaster";
import { FullScreenIcon, RotatePhoneIcon, useFullScreen, usePrefersReducedMotion } from "./use-full-screen";
import { useGameKeys } from "./use-game-keys";
import {
  apiFetch,
  type EclipseCell,
  type EclipseFill,
  type EclipseMode,
  type EclipsePaying,
  type EclipseProfile,
  type EclipseRecord,
  type EclipseSpinPlay,
  type EclipseSpinResult,
  type EclipseState,
  type HouseRecent,
} from "../lib/api";
import { formatMoney, formatStake } from "../lib/format";
import { msg } from "../lib/i18n/core";
import { useIdempotencyKey } from "../lib/use-idempotency-key";
import { useCasinoSession } from "./use-casino-session";

const AUTO_COUNTS = [10, 25, 50, 100];
const AUTO_STOPS = [0, 10, 50, 100];
/** A round that pays this many times its bet gets the big-win treatment. */
const BIG_WIN = 20;
/** The side last played, kept on this device. */
const PROFILE_KEY = "bastal-eclipse-side";
/** Each side's backdrop, looping: the Moon's temple in the clouds, the Sun's hall of lava and chains. The poster is the first frame. */
const SKIES: Record<EclipseProfile, { video: string; poster: string }> = {
  MOON: { video: "/casino/eclipse/moon-background.mp4?v=2", poster: "/casino/eclipse/moon-background.webp?v=2" },
  SUN: { video: "/casino/eclipse/sun-background.mp4?v=2", poster: "/casino/eclipse/sun-background.webp?v=2" },
};
/**
 * The "Choose volatility" banner at the top of the left rail, which is the Sun / Moon switch: a looping video with a
 * clear ground, HEVC with alpha for Safari, VP9 with alpha (WebM) for the rest. Each shows the other's as a black
 * box, so it's picked by browser, not by what the browser says it can play.
 */
const VOLATILITY_BANNER = { safari: "/casino/eclipse/choose-volatility.mov", other: "/casino/eclipse/choose-volatility.webm", poster: "/casino/eclipse/choose-volatility.webp" };
/**
 * The game's background music: one 8.42-second phrase of the track, cut where the music repeats itself (on the beat,
 * with a 40 ms crossfade at the seam) and looped at exactly its length, 404,198 samples at 48 kHz.
 */
const MUSIC = { url: "/casino/eclipse/music.m4a", loop: 404198 / 48000 };
/** The sound each side's switch plays with its flash: "Mighty power" into the Moon, "Inferno" into the Sun. */
const SWITCH_SOUNDS: Record<EclipseProfile, string> = { MOON: "/casino/eclipse/switch-moon.m4a", SUN: "/casino/eclipse/switch-sun.m4a" };
/** The Moon side's "Congratulations! You have won 10 free spins" card, shown as its free spins start. */
/** The side chooser shown as the game opens: the full "Choose volatility" screen, Olympus (the Moon) on the left and Hades (the Sun) on the right, looping. */
const SIDE_CHOOSER = { video: "/casino/eclipse/choose-side.mp4?v=2", poster: "/casino/eclipse/choose-side.webp" };
const isSafari = () => typeof navigator !== "undefined" && /^((?!chrome|chromium|android|crios|fxios|edg).)*safari/i.test(navigator.userAgent);
/**
 * On both sides the reels sit in the frame's five panels, one every 219 (1095 in all), the same on both so nothing
 * shifts when the side changes: wide cells, 207 by 128, nearly the panel's width, so the pictures can be drawn big,
 * 12 apart (1083 across), with half a gap more at each edge. The CSS (--ecl-step, --ecl-span, --ecl-cell) matches it.
 */
const REEL_CELL_WIDTH = 207;
const REEL_GAP = 12;
/** The Pegasus, the temple and the top symbol land bigger than their cells, nearly as wide as the reel. */
const REEL_OVERSIZE = Object.fromEntries(HUGE.map((symbol) => [symbol, HUGE_GROW]));
/** Room above and below the reels for those to hang over the frame's top and bottom edges (they overhang 14). */
const REEL_BLEED = Math.ceil(((HUGE_GROW - 1) / 2) * 128) + 2;
/** The Player's settings, kept on this device: spin speed, the intro screen, and coins or cash in the panel. */
const SETTINGS_KEY = "bastal-eclipse-settings";

/** Spin speeds, cycled by the speed button: normal, quick spin and turbo spin. */
const SPEEDS = ["normal", "quick", "turbo"] as const;
type Speed = (typeof SPEEDS)[number];
const SPEED_NAMES: Record<Speed, string> = { normal: msg("Normal speed"), quick: msg("Quick spin"), turbo: msg("Turbo spin") };
/** The same, short, on the button. */
const SPEED_SHORT: Record<Speed, string> = { normal: msg("Normal"), quick: msg("Quick"), turbo: msg("Turbo") };
/** How long the pauses between steps last at each speed, as a share of normal. */
const SPEED_PAUSE: Record<Speed, number> = { normal: 1, quick: 0.65, turbo: 0.35 };

type Settings = { speed: Speed; intro: boolean; coins: boolean; skipScreens: boolean };
const DEFAULT_SETTINGS: Settings = { speed: "normal", intro: true, coins: false, skipScreens: false };
function savedSettings(): Settings {
  try {
    const kept = JSON.parse(window.localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<Settings>;
    return { ...DEFAULT_SETTINGS, ...kept, speed: SPEEDS.includes(kept.speed as Speed) ? (kept.speed as Speed) : "normal" };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

const SYMBOLS: EclipseCell[] = ["ORB", "PLANET", "COMET", "STAR", "HOURGLASS", "ACE", "KING", "QUEEN", "JACK", "TEN", "WILD", "XWILD", "SCATTER"];
/** How often each symbol flashes past while the reels spin; looks only, the server decides where they stop. */
const SPIN_WEIGHTS: Partial<Record<EclipseCell, number>> = { ORB: 3, PLANET: 4, COMET: 4, STAR: 5, HOURGLASS: 5, ACE: 8, KING: 8, QUEEN: 9, JACK: 9, TEN: 9, WILD: 2, XWILD: 1, SCATTER: 2 };

const SYMBOL_NAMES: Record<EclipseCell, Record<EclipseProfile, string>> = {
  ORB: { SUN: msg("Fire king"), MOON: msg("Zeus") },
  PLANET: { SUN: msg("Eagle"), MOON: msg("Eagle") },
  COMET: { SUN: msg("Crested helmet"), MOON: msg("Crested helmet") },
  STAR: { SUN: msg("Three-headed wolf"), MOON: msg("Pegasus") },
  HOURGLASS: { SUN: msg("Chalice"), MOON: msg("Chalice") },
  ACE: { SUN: msg("Ace"), MOON: msg("Ace") },
  KING: { SUN: msg("King"), MOON: msg("King") },
  QUEEN: { SUN: msg("Queen"), MOON: msg("Queen") },
  JACK: { SUN: msg("Jack"), MOON: msg("Jack") },
  TEN: { SUN: msg("Ten"), MOON: msg("Ten") },
  WILD: { SUN: msg("Wild"), MOON: msg("Wild") },
  XWILD: { SUN: msg("Eclipse wild"), MOON: msg("Eclipse wild") },
  SCATTER: { SUN: msg("Bonus portal"), MOON: msg("Bonus portal") },
};

const SIDE_NAMES: Record<EclipseProfile, string> = { SUN: msg("Sun (Hades)"), MOON: msg("Moon (Olympus)") };
const MODE_NAMES: Record<EclipseMode, string> = {
  NORMAL: msg("Normal spin"),
  SPINS1: msg("Super spin 1"),
  SPINS2: msg("Super spin 2"),
  BUY: msg("Free spins"),
  SUPER1: msg("Super free spins 1"),
  SUPER2: msg("Super free spins 2"),
};

/** 15 line colours spread round the wheel, so lines next to each other differ. */
const LINE_COLORS = Array.from({ length: 15 }, (_, line) => `hsl(${Math.round((line * 137.5) % 360)} 85% 62%)`);

/** One win from a spin: a line, or the portals that gave free spins. */
type Combo = { key: string; line: number | null; symbol: EclipseCell; count: number; amount: number; multiplier: number; reel: ReelWin };

/** A win in money: times the bet, rounded down to the cent like the server. */
const moneyOf = (times: number, bet: number) => Math.floor(times * bet * 100 + 1e-6) / 100;

function combosFor(spin: EclipseSpinPlay, game: EclipseState["game"], bet: number): Combo[] {
  const combos: Combo[] = [...spin.lines]
    .sort((a, b) => b.win - a.win)
    .map((won) => {
      const shape = game.lineShapes[won.line];
      const amount = moneyOf(won.win, bet);
      return {
        key: `line-${won.line}`,
        line: won.line + 1,
        symbol: won.symbol,
        count: won.count,
        amount,
        multiplier: won.multiplier,
        // No line is drawn, and no box or tag: the game shows its wins by their symbols alone.
        reel: {
          cells: shape.slice(0, won.count).map((row, reel) => [reel, row] as [number, number]),
          color: LINE_COLORS[won.line % LINE_COLORS.length],
        },
      };
    });
  if (spin.freeSpinsWon > 0) {
    const cells = spin.landed.flatMap((column, reel) => column.flatMap((cell, row) => (cell === "SCATTER" ? [[reel, row] as [number, number]] : [])));
    combos.push({ key: "portals", line: null, symbol: "SCATTER", count: cells.length, amount: 0, multiplier: 1, reel: { cells, color: "#ffffff" } });
  }
  return combos;
}

/**
 * The spin shown before free spins that were bought: the reels land a bonus portal on each of reels 1, 3 and 5, as if
 * they'd been won, and nothing that pays (reels 1 and 2 share no symbol, so no line can start). It's only for show: the
 * free spins were bought, and the round is the server's.
 */
function portalSpin(paying: EclipsePaying[], reels: number, rows: number, count: number): EclipseSpinPlay {
  const pick = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)];
  const mixed = [...paying].sort(() => Math.random() - 0.5);
  const first = mixed.slice(0, Math.ceil(mixed.length / 2));
  const second = mixed.slice(first.length);
  const landed: EclipseCell[][] = Array.from({ length: reels }, (_, reel) => Array.from({ length: rows }, () => pick(reel === 0 ? first : reel === 1 ? second : paying)));
  for (const reel of [0, 2, 4]) if (reel < reels) landed[reel][Math.floor(Math.random() * rows)] = "SCATTER";
  return { free: false, landed, eclipses: [], idle: [], scatters: 3, lines: [], win: 0, freeSpinsWon: count };
}

/** What a way of playing costs, for a bet. */
const costOf = (game: EclipseState["game"], profile: EclipseProfile, mode: EclipseMode, bet: number) => Math.round(bet * game.cost[profile][mode] * 100) / 100;

function savedProfile(): EclipseProfile {
  try {
    return window.localStorage.getItem(PROFILE_KEY) === "MOON" ? "MOON" : "SUN";
  } catch {
    return "SUN";
  }
}

/** A banner over the reels; one with a `card` is the free spins card over the whole game instead, the Moon's or the
 *  Sun's as `cardSide` says: as they start, "You have won" the count "Free spins"; when they're over, "You have won"
 *  what they paid "In 10 free spins". */
type Banner = { title: string; lines: string[]; amount?: number; card?: { won: string; value: string; spins: string }; cardSide?: "MOON" | "SUN" };

/** Where a round's free spins stand. */
type FreeRun = { at: number; of: number; win: number };

/** Zeus Vs Hades Gods Of War 250, for a Player: the cabinet, the two sides, the super spins, buying free spins, autoplay and the rules. */
export function EclipseGame() {
  useCasinoSession("eclipse", "Zeus Vs Hades Gods Of War 250");
  const { getToken } = useAuth();
  const i18n = useI18n();
  const { t, tn, ts } = i18n;
  const toast = useToast();
  const idempotency = useIdempotencyKey();
  const instant = usePrefersReducedMotion();
  const reels = useRef<SlotReelsHandle>(null);

  const [state, setState] = useState<EclipseState | null>(null);
  const [balance, setBalance] = useState(0);
  const [bet, setBet] = useState(50);
  const [profile, setProfile] = useState<EclipseProfile>("SUN");
  /** The flash over the frame when the side changes: which side it shows, and a new number each time so it starts over. */
  const [switchFx, setSwitchFx] = useState<{ side: EclipseProfile; seed: number } | null>(null);
  /** The side being changed to, while its reels are built out of sight; it's swapped in, in one frame, once they're ready. */
  const [nextSide, setNextSide] = useState<EclipseProfile | null>(null);
  /** The paid spin chosen: a normal one, or a super spin. */
  const [special, setSpecial] = useState<"NORMAL" | "SPINS1" | "SPINS2">("NORMAL");
  const [recent, setRecent] = useState<Array<HouseRecent<EclipseRecord>>>([]);
  const [grid, setGrid] = useState<EclipseCell[][] | null>(null);
  /** The eclipses filling reels now: kept through free spins, cleared on the next paid spin. */
  const [fills, setFills] = useState<ShownFill[]>([]);
  const [lastWin, setLastWin] = useState<{ amount: number; big: boolean } | null>(null);
  const [missed, setMissed] = useState(false);
  const [combos, setCombos] = useState<Combo[]>([]);
  const [showing, setShowing] = useState<number | null>(null);
  const [spinning, setSpinning] = useState(false);
  const [free, setFree] = useState<FreeRun | null>(null);
  const [banner, setBanner] = useState<Banner | null>(null);
  /** The storm clouds sweeping over the game before the free spins card: a new number each time, so it starts over. */
  const [storm, setStorm] = useState<number | null>(null);
  const bannerDone = useRef<(() => void) | null>(null);
  const [reelsReady, setReelsReady] = useState(false);
  const [plainGrid, setPlainGrid] = useState(false);
  /** The symbol pictures (A, K, Q, J), loaded before the reels are made so they're drawn into them. */
  const [artReady, setArtReady] = useState(false);
  useEffect(() => {
    let live = true;
    void loadEclipseArt().then(() => live && setArtReady(true));
    return () => {
      live = false;
    };
  }, []);
  const [rulesOpen, setRulesOpen] = useState(false);
  useDismiss(() => setRulesOpen(false));
  const [auto, setAuto] = useState<{ left: number; stopAt: number } | null>(null);
  const [menu, setMenu] = useState<"bet" | "auto" | "buy" | "special" | null>(null);
  const [autoStopAt, setAutoStopAt] = useState(0);
  const [confirmBuy, setConfirmBuy] = useState<EclipseMode | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const change = (next: Partial<Settings>) =>
    setSettings((current) => {
      const merged = { ...current, ...next };
      try {
        window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
      } catch {
        // Private browsing: it just isn't remembered.
      }
      return merged;
    });
  /** The side chooser, shown as the game opens unless the intro screen has been switched off. */
  const [intro, setIntro] = useState(false);
  /** The settings menu and the game history, over the cabinet. */
  const [sheet, setSheet] = useState<"settings" | "history" | null>(null);
  const turbo = settings.speed === "turbo";
  const [soundOn, setSoundOn] = useState(true);
  const { ref: cabinet, mode: fullScreen, toggle: toggleFullScreen } = useFullScreen<HTMLElement>();

  const load = useCallback(async () => {
    const token = await getToken();
    if (!token) throw new Error(t("You're not signed in"));
    const next = await apiFetch<EclipseState>("/casino/eclipse", token);
    setState(next);
    setBalance(next.balance);
    setRecent(next.recent);
    setGrid(
      (current) =>
        current ??
        Array.from({ length: next.game.reels }, (_, reel) => Array.from({ length: next.game.rows }, (_, row) => next.game.paying[(reel * 3 + row * 4) % next.game.paying.length])),
    );
    const allowed = next.game.bets.filter((value) => value <= next.tableMax);
    setBet((current) => (allowed.includes(current) ? current : (allowed[0] ?? next.game.bets[0])));
  }, [getToken, t]);

  useEffect(() => {
    setProfile(savedProfile());
    const kept = savedSettings();
    setSettings(kept);
    setIntro(kept.intro);
    setSoundOn(slotSound.on);
    // The game's music: it starts as the game opens (or on the first tap, if the browser holds it back) and stops when they leave.
    slotSound.startMusic(MUSIC.url, MUSIC.loop);
    for (const url of Object.values(SWITCH_SOUNDS)) slotSound.preload(url);
    load().catch((err: Error) => toast.error(err.message));
    return () => slotSound.stopMusic();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The side's 100× wild's videos are fetched ahead while it's up, so the wild plays at once when it lands.
  useEffect(() => {
    if (instant) return;
    const videos = profile === "MOON" ? [WILD_100.MOON, MOON_WILD] : [WILD_100.SUN, SUN_WILD_250, SUN_WILD];
    for (const src of videos.flatMap((video) => [video.intro, video.loop])) void fetch(src).catch(() => undefined);
  }, [profile, instant]);

  // The storm before the Moon side's free spins card is painted ahead, while the game is idle, so it's ready at once.
  useEffect(() => {
    if (profile !== "MOON" || instant) return;
    const timer = setTimeout(() => void prepareStorm(), 1500);
    return () => clearTimeout(timer);
  }, [profile, instant]);

  useChipBalance(state ? balance : null);
  useRealtime((event) => {
    if (event.type === "balance.changed" && !spinning) setBalance(event.balance);
  });

  // Autoplay stops when the page is hidden: nobody is watching.
  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && setAuto(null);
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, []);

  const fast = useRef(false);
  fast.current = turbo;
  const pace = useRef(1);
  pace.current = SPEED_PAUSE[settings.speed];
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, instant ? 0 : ms * pace.current));
  /** Whether the free spins' opening and closing screens close by themselves: during autoplay with Skip screens on. */
  const skipping = useRef(false);

  const bigWinWords: Record<string, string> = { "Nice!": t("Nice!"), "Great!": t("Great!"), "Mega!": t("Mega!"), "Epic!": t("Epic!") };
  /** A good win's celebration over the game, and what ends it. */
  const [celebration, setCelebration] = useState<{ amount: number; times: number; key: number } | null>(null);
  const celebrated = useRef<(() => void) | null>(null);
  function celebrate(amount: number, times: number) {
    setCelebration({ amount, times, key: Date.now() });
    return new Promise<void>((resolve) => {
      const finish = () => {
        window.clearTimeout(fallback);
        if (celebrated.current !== finish) return;
        celebrated.current = null;
        setCelebration(null);
        resolve();
      };
      // Whatever happens to the celebration (the tab asleep, the picture gone), the game never waits on it for long.
      const fallback = window.setTimeout(finish, 9000);
      celebrated.current = finish;
    });
  }

  /** Shows a banner over the reels until it's tapped; during autoplay with Skip screens on, it goes by itself after a moment. */
  function showBanner(next: Banner) {
    setBanner(next);
    return new Promise<void>((resolve) => {
      const finish = () => {
        bannerDone.current = null;
        setBanner(null);
        resolve();
      };
      bannerDone.current = finish;
      if (skipping.current) setTimeout(() => bannerDone.current === finish && finish(), instant ? 300 : 1500);
    });
  }

  /** Shows a landed spin's wins on the reels; resolves once each has been shown once. */
  function present(spin: EclipseSpinPlay, stake: number) {
    if (!state) return Promise.resolve();
    const won = combosFor(spin, state.game, stake);
    setCombos(won);
    setShowing(null);
    return new Promise<void>((resolve) => {
      // Every winning symbol pulses at once, all the wins together: not one win after another.
      if (won.length === 0) resolve();
      else reels.current?.present([won.length === 1 ? won[0].reel : overview(won)], () => setShowing(won.length === 1 ? 0 : null), resolve);
    });
  }

  /** The filled reels go down with the reels as the next spin starts, then are gone. */
  function dropFills() {
    if (instant || fills.length === 0) {
      setFills([]);
      return;
    }
    const drop = DROPS[settings.speed];
    setFills((current) => current.map((fill) => ({ ...fill, leaving: true })));
    const last = Math.max(...fills.map((fill) => fill.reel));
    window.setTimeout(() => setFills((current) => current.filter((fill) => !fill.leaving)), last * drop.stagger + drop.fall + (drop.windUp ? 380 : 0) + 50);
  }

  /** The eclipses that landed this spin fill their reels, one after another, and show their multipliers. */
  async function expand(spin: EclipseSpinPlay, round: string) {
    const fresh = spin.eclipses.filter((eclipse) => eclipse.fresh);
    const held = spin.eclipses.filter((eclipse) => !eclipse.fresh);
    setFills((current) => [...current.filter((fill) => held.some((eclipse) => eclipse.reel === fill.reel))]);
    for (const eclipse of fresh) {
      slotSound.ignite();
      setFills((current) => [...current.filter((fill) => fill.reel !== eclipse.reel), { ...eclipse, key: `${round}:${eclipse.reel}` }]);
      // A 100× wild (and on the Moon side every eclipse) plays its intro before its god stands in the reel: let it finish.
      const video = wildVideoFor(profile, eclipse.multiplier);
      await wait(video && !instant && !skipping.current ? video.introMs : 750);
    }
    if (fresh.length > 0) await wait(350);
  }

  /** Plays one spin of a round on the reels: lands it, fills the eclipses, shows the wins. Returns what it won, in money. */
  async function playSpin(spin: EclipseSpinPlay, stake: number, landing: Promise<void> | null, round: string, hold = 0, bonus = false) {
    // The reels drop a result handed to them before they've got going: a free spin, started here, spins a moment first.
    if (hold > 0) await new Promise((resolve) => setTimeout(resolve, instant ? 60 : Math.max(180, hold * pace.current)));
    // In free spins the Wilds show as the side's eclipse wild picture (the sun sign, the lightning), not the framed WILD
    // of normal play. Only the picture: the wins are the server's.
    const shown = bonus ? spin.landed.map((column) => column.map((cell) => (cell === "WILD" ? "XWILD" : cell))) : spin.landed;
    reels.current?.land(shown);
    await landing;
    setGrid(shown);
    await expand(spin, round);
    // No win jingle or counting coins: the game's music plays on.
    const won = moneyOf(spin.win, stake);
    await Promise.race([present(spin, stake), wait(1800)]);
    // A good win (15× the bet or more) gets its celebration: the temple, the word and the amount building up.
    if (spin.win >= GOOD_WIN) await celebrate(won, spin.win);
    return won;
  }

  /** Plays a round: `mode` a normal or super spin, or free spins bought. */
  async function play(mode: EclipseMode) {
    // Not while the side is changing: its reels are being swapped.
    if (!state || spinning || !grid || switchFx || nextSide) return;
    slotSound.unlock();
    skipping.current = auto !== null && settings.skipScreens;
    setIntro(false);
    setSheet(null);
    setSpinning(true);
    setMenu(null);
    setConfirmBuy(null);
    setLastWin(null);
    setMissed(false);
    setCombos([]);
    setShowing(null);
    dropFills();
    reels.current?.clear();
    const stake = bet;
    const side = profile;
    const bought = mode === "BUY" || mode === "SUPER1" || mode === "SUPER2";
    // Bought free spins spin the reels too: they land the three bonus portals first.
    const landing = reels.current?.start() ?? null;
    let result: EclipseSpinResult | null = null;
    try {
      const token = await getToken();
      if (!token) throw new Error(t("You're not signed in"));
      const path = "/casino/eclipse/spin";
      const body = JSON.stringify({ bet: stake, profile: side, mode });
      result = await apiFetch<EclipseSpinResult>(path, token, { method: "POST", body, idempotencyKey: idempotency.keyFor(path, body) });
      idempotency.done();
    } catch (err) {
      if (landing) {
        reels.current?.land(grid, true);
        await landing.catch(() => undefined);
      }
      setAuto(null);
      setSpinning(false);
      toast.error(err instanceof Error ? ts(err.message) : t("The spin didn't go through. Try again."));
      load().catch(() => undefined);
      return;
    }

    const round = result.round;
    const times = round.win / Math.max(1, state.game.cost[side][mode]);
    let shown = Math.round((result.balance - result.win) * 100) / 100;
    setBalance(shown);
    setAuto((current) => (current ? { ...current, left: current.left - 1 } : current));
    try {
      let spins = round.spins;
      if (bought) {
        await playSpin(portalSpin(state.game.paying, state.game.reels, state.game.rows, spins.length), stake, landing, result.id);
        slotSound.freeSpinsWon();
        await wait(900);
      } else {
        const [first, ...rest] = spins;
        spins = rest;
        const won = await playSpin(first, stake, landing, result.id);
        shown += won;
        setBalance(Math.round(shown * 100) / 100);
        if (won > 0) setLastWin({ amount: won, big: first.win >= BIG_WIN });
        if (first.freeSpinsWon > 0) {
          slotSound.freeSpinsWon();
          await wait(900);
        }
      }
      if (spins.length > 0) {
        const count = spins.length;
        setLastWin(null);
        // The "Congratulations! You have won 10 free spins" card says it all, the Moon's or the Sun's. On the Moon side
        // a storm rolls over the game first; the card goes up under its flash, and the storm clears to show it.
        if (side === "MOON" && !instant && !skipping.current) {
          await prepareStorm();
          setStorm(Date.now());
          await new Promise((resolve) => setTimeout(resolve, STORM_COVERED_MS));
        }
        await showBanner(
          {
            title: t("{count} free spins", { count }),
            lines: [
              bought ? t("{mode} bought.", { mode: t(MODE_NAMES[mode]) }) : t("Three bonus portals!"),
              t("Every eclipse that lands fills its reel and stays until the end, with its multiplier."),
            ],
            card: { won: t("You have won"), value: String(count), spins: t("Free spins") },
            cardSide: side,
          },
        );
        setFills([]);
        reels.current?.clear();
        let freeWin = 0;
        for (let index = 0; index < spins.length; index++) {
          setFree({ at: index + 1, of: count, win: freeWin });
          setCombos([]);
          setShowing(null);
          reels.current?.clear();
          const spinLanding = reels.current?.start() ?? null;
          const won = await playSpin(spins[index], stake, spinLanding, `${result.id}:${index}`, 450, true);
          freeWin = Math.round((freeWin + won) * 100) / 100;
          setFree({ at: index + 1, of: count, win: freeWin });
          await wait(won > 0 ? 400 : 250);
        }
        await showBanner(
          {
            title: round.capped ? t("Maximum win reached!") : t("Free spins over"),
            lines: [tn(count, "{count} free spin played", "{count} free spins played")],
            amount: freeWin,
            card: {
              won: round.capped ? t("Maximum win reached!") : t("You have won"),
              value: formatMoney(freeWin),
              spins: tn(count, "In {count} free spin", "In {count} free spins"),
            },
            cardSide: side,
          },
        );
        // The filled reels stay in view, as the last free spin left them, until the next spin.
        setFree(null);
        reels.current?.clear();
        setCombos([]);
      }
      const roundWin = result.win;
      if (roundWin > 0) setLastWin({ amount: roundWin, big: times >= BIG_WIN });
      setMissed(roundWin === 0);
      if (auto && auto.stopAt > 0 && times >= auto.stopAt) setAuto(null);
    } finally {
      setFree(null);
      setBalance(result.balance);
      setRecent((list) =>
        [
          {
            id: result!.id,
            bet: result!.cost,
            win: result!.win,
            createdAt: new Date().toISOString(),
            round: { game: "eclipse" as const, win: round.win, freeSpins: round.freeSpins, capped: round.capped, mode, profile: side, bet: stake },
          },
          ...list,
        ].slice(0, 20),
      );
      setSpinning(false);
    }
  }

  const paidCost = state ? costOf(state.game, profile, special, bet) : 0;
  /** The coins view: a normal spin is `coinsPerBet` coins, so a coin is that share of the bet. */
  const coinsPerBet = state?.game.coinsPerBet ?? 10;
  const coinValue = bet / coinsPerBet;
  const coinsOf = (amount: number) => Math.floor(amount / coinValue + 1e-6);
  const featureTooBig = (mode: EclipseMode, value = bet) => !!state && mode !== "NORMAL" && value * state.game.cost[profile][mode] > state.game.maxFeatureCost;
  const tooBig = (mode: EclipseMode, value = bet) => !state || value > state.tableMax || costOf(state.game, profile, mode, value) > balance || featureTooBig(mode, value);

  // Autoplay: the next paid spin a moment after the last round ends, until its count runs out.
  useEffect(() => {
    if (!auto || spinning || !state || !grid) return;
    if (auto.left <= 0 || state.closed || tooBig(special) || !(reelsReady || plainGrid)) {
      setAuto(null);
      return;
    }
    const timer = setTimeout(() => void play(special), (lastWin ? 1200 : 450) * SPEED_PAUSE[settings.speed]);
    return () => clearTimeout(timer);
    // play() is a new function every render; the values it reads are listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, spinning, state, grid, bet, special, profile, balance, reelsReady, plainGrid, lastWin, settings.speed]);

  const spinOrStop = () => {
    setMenu(null);
    if (bannerDone.current) bannerDone.current();
    else if (auto) setAuto(null);
    else if (spinning) reels.current?.skip();
    else void play(special);
  };

  useGameKeys(rulesOpen || confirmBuy !== null);
  // One drawer per side, kept, so the reels built for a side keep theirs once that side is swapped in.
  const drawers = useMemo(() => ({ MOON: eclipseDrawer("MOON"), SUN: eclipseDrawer("SUN") }), []);

  if (!state || !grid || !artReady) return <PageLoading label="Loading the Casino" />;
  const allowedBets = state.game.bets.filter((value) => value <= state.tableMax);
  const betIndex = allowedBets.indexOf(bet);
  const idle = !spinning && auto === null;
  const canSpin = !state.closed && !spinning && (reelsReady || plainGrid) && !tooBig(special);
  const chooseBet = (value: number) => {
    slotSound.unlock();
    slotSound.click();
    setBet(value);
  };
  const stepBet = (step: number) => {
    const next = allowedBets[betIndex + step];
    if (next !== undefined) chooseBet(next);
  };
  /**
   * The side changes as in the user's recording: the new side is all there in the first frame, with the flash over it
   * from its start. Its reels are built first, out of sight behind the ones showing (the plain pictures need no
   * building), so the swap is a single frame and nothing holds the flash up.
   */
  const chooseProfile = (next: EclipseProfile) => {
    if (next === profile || !idle || switchFx || nextSide) return;
    slotSound.unlock();
    for (const url of Object.values(SWITCH_SOUNDS)) slotSound.preload(url);
    if (plainGrid) changeSide(next);
    else setNextSide(next);
  };
  const closeChooser = () => setIntro(false);
  const changeSide = (next: EclipseProfile) => {
    setProfile(next);
    setNextSide(null);
    // The side's sound starts with its flash.
    slotSound.sample(SWITCH_SOUNDS[next]);
    if (!instant) setSwitchFx((last) => ({ side: next, seed: (last?.seed ?? Math.floor(Math.random() * 1000)) + 1 }));
    setFills([]);
    setCombos([]);
    try {
      window.localStorage.setItem(PROFILE_KEY, next);
    } catch {
      // Private browsing: it just isn't remembered.
    }
  };
  const litReels = new Set(combos.flatMap((combo, index) => (combo.line !== null && (showing === null || showing === index) ? Array.from({ length: combo.count }, (_, reel) => reel) : [])));
  const winCells = new Set(combos.flatMap((combo, index) => (showing === null || showing === index ? combo.reel.cells.map((cell) => cell.join(":")) : [])));
  // A win shows just under the reel frame (what free spins have paid so far, while they run; their count is on the
  // card on the left rail), and the bar's message is left blank meanwhile.
  const shownWin = free ? (free.win > 0 ? free.win : null) : lastWin ? lastWin.amount : null;
  const message = shownWin !== null
    ? ""
    : free || (spinning && !lastWin)
      ? ""
      : missed && !tooBig(special)
          ? t("No win this spin")
          : tooBig(special)
            ? featureTooBig(special)
              ? t("Too much for one round: pick a smaller bet")
              : paidCost > balance
                ? t("Balance too low for this bet")
                : t("Over your limit for one bet")
            : "";

  /** The Special bets button, on the right rail on both sides: a picture, "Special bets, 2 options", its switch lit while one is on. */
  const specialButton = (
    <button type="button" className={`ecl-rail-btn is-special${special !== "NORMAL" ? ` is-active is-${special.toLowerCase()}` : ""}${menu === "special" ? " is-open" : ""}`} disabled={!idle} onClick={() => setMenu((open) => (open === "special" ? null : "special"))} aria-expanded={menu === "special"}>
      <span className="sr-only">
        {t("Special bets: 2 options")}. {special === "NORMAL" ? t("off") : t(MODE_NAMES[special])}
      </span>
    </button>
  );

  return (
    <div className="stack casino-page">
      <div className="page-title-row">
        <div>
          <div className="game-title-line">
            <h1 style={{ margin: 0 }}>{state.game.name}</h1>
            <button type="button" className="game-rules-button" onClick={() => setRulesOpen(true)} aria-label={t("Pays and rules")}>
              ?
            </button>
          </div>
          <p className="muted report-subtitle">{t("5 reels of 5 rows, 15 lines, expanding eclipse wilds with multipliers up to 250×. Pick a side: the Moon (Olympus) or the Sun (Hades).")}</p>
          <p className="game-keys-hint">{t("Press Space to spin, and again to stop the reels.")}</p>
        </div>
      </div>

      {state.closed && !spinning ? (
        <div className="card">
          <p style={{ margin: 0 }}>{ts(state.closed)}</p>
        </div>
      ) : (
        <>
          <div className="slot-rotate" role="status">
            <RotatePhoneIcon />
            <strong>{t("Turn your phone sideways to play")}</strong>
            <span className="muted">{t("{name} plays with the phone held sideways. Turn it and the game opens.", { name: state.game.name })}</span>
          </div>

          <section
            ref={cabinet}
            className={`slot-cabinet is-eclipse is-${profile.toLowerCase()}${free ? " is-free" : ""}${fullScreen !== "off" ? " is-full" : ""}${banner?.card !== undefined ? " is-carded" : ""}`}
            aria-label={state.game.name}
          >
            <video
              key={profile}
              className="ecl-sky-video"
              src={SKIES[profile].video}
              poster={SKIES[profile].poster}
              autoPlay={!instant}
              loop
              muted
              playsInline
              preload="auto"
              disablePictureInPicture
              aria-hidden="true"
            />
            {/* No title bar: the full screen button floats over the top of the sky; on a phone held
                sideways, where the game fills the screen, a way back to the Casino too. */}
            <div className="ecl-top">
              <Link className="slot-exit ecl-exit" href="/dashboard/casino" aria-label={t("Leave the game")}>
                ‹
              </Link>
              <button
                type="button"
                className="slot-fullscreen"
                onClick={() => void toggleFullScreen()}
                aria-label={fullScreen === "off" ? t("Full screen") : t("Exit full screen")}
                title={fullScreen === "off" ? t("Full screen") : t("Exit full screen")}
              >
                <FullScreenIcon exit={fullScreen !== "off"} />
              </button>
            </div>

            <div className="ecl-body">
              {/* The left rail: which side is played, and buying free spins. */}
              <aside className="ecl-rail">
                {/* The "Choose volatility" banner is the Sun / Moon switch: Olympus (High, blue, on the left) is the Moon
                    side, Hades (Very high, red, on the right) the Sun side, each a button over its emblem. */}
                <div className="ecl-vol-banner">
                  <div className="ecl-vol-frame" role="radiogroup" aria-label={t("Side")}>
                    <video
                      src={isSafari() ? VOLATILITY_BANNER.safari : VOLATILITY_BANNER.other}
                      poster={VOLATILITY_BANNER.poster}
                      autoPlay={!instant}
                      loop
                      muted
                      playsInline
                      preload="auto"
                      disablePictureInPicture
                      aria-hidden="true"
                    />
                    {state.game.profiles.map((side) => (
                      <button
                        key={side}
                        type="button"
                        role="radio"
                        aria-checked={profile === side}
                        className={`ecl-vol-pick is-${side.toLowerCase()}${profile === side ? " is-on" : ""}`}
                        disabled={!idle}
                        onClick={() => chooseProfile(side)}
                        aria-label={`${t(SIDE_NAMES[side])}: ${side === "MOON" ? t("Free spins more often") : t("Bigger free spins")}`}
                        title={`${t(SIDE_NAMES[side])}: ${side === "MOON" ? t("Free spins more often") : t("Bigger free spins")}`}
                      />
                    ))}
                  </div>
                </div>
                <div className="ecl-rail-buttons">
                  {/* While free spins run, the Buy feature picture gives way to the count of those left: "Free spins
                      left" over the number, gold in its frame (spins-left.webp; red on the Sun side), "Last free spin"
                      on the last. */}
                  {free ? (
                    <div className="ecl-spins-left" role="status" aria-label={t("Free spin {at} of {of}", { at: free.at, of: free.of })}>
                      {free.of - free.at > 0 ? (
                        <>
                          <SpinsLeftWords text={t("Free spins left")} />
                          <b aria-hidden="true">{free.of - free.at}</b>
                        </>
                      ) : (
                        <SpinsLeftWords text={t("Last free spin")} last />
                      )}
                    </div>
                  ) : (
                  <button type="button" className={`ecl-rail-btn is-buy${menu === "buy" ? " is-open" : ""}`} disabled={!idle || state.closed !== null} onClick={() => setMenu((open) => (open === "buy" ? null : "buy"))} aria-expanded={menu === "buy"}>
                    {/* The button is a picture on both sides: "Buy feature, 3 options" in a gold frame (red and gold on the Sun side). */}
                    <span className="sr-only">{t("Buy feature: 3 options")}</span>
                  </button>
                  )}
                </div>
              </aside>

              <div className="slot-stage ecl-stage">
                {/* On the Moon side a blue aura shines out from behind both sides of the frame. */}
                <div className="ecl-window-wrap">
                  {profile === "MOON" ? (
                    <>
                      <span className="ecl-aura is-left" aria-hidden="true" />
                      <span className="ecl-aura is-right" aria-hidden="true" />
                    </>
                  ) : null}
                  {/* A tap anywhere on the reels while they spin stops them, the same as the stop button. */}
                  <div className="casino-window ecl-window" onClick={() => spinning && !banner && reels.current?.skip()}>
                    {/* A sky panel behind each reel; the reels draw over them on a clear ground. */}
                    <div className="ecl-reel-panels" aria-hidden="true">
                      {grid.map((_, reel) => (
                        <span key={reel} />
                      ))}
                    </div>
                    {plainGrid ? (
                      <PlainGrid grid={grid} profile={profile} lit={combos.length > 0 ? winCells : null} />
                    ) : (
                      // The reels showing, and while the side changes the new side's, built hidden behind them. Each
                      // is keyed by its side, so the new side's reels are kept as they are when they're swapped in.
                      [profile, ...(nextSide ? [nextSide] : [])].map((side) => {
                        const pace = settings.speed === "normal" ? "streak" : "quick";
                        const hidden = side !== profile;
                        return (
                          <div key={`${side}:${pace}`} className={`ecl-reels-slot${hidden ? " is-next" : ""}`}>
                            <SlotReels
                              ref={hidden ? undefined : reels}
                              grid={grid}
                              symbols={SYMBOLS}
                              scatter="SCATTER"
                              weights={SPIN_WEIGHTS}
                              draw={drawers[side]}
                              instant={instant}
                              spinNoise={false}
                              sweep={false}
                              winZoom={1.25}
                              winFlare={side === "MOON" ? MOON_FLARE : undefined}
                              loopWins
                              pace={pace}
                              turbo={turbo}
                              gap={REEL_GAP}
                              cellWidth={REEL_CELL_WIDTH}
                              oversize={REEL_OVERSIZE}
                              bleed={REEL_BLEED}
                              onReady={hidden ? () => changeSide(side) : () => setReelsReady(true)}
                              onFailed={() => {
                                setPlainGrid(true);
                                if (hidden) changeSide(side);
                              }}
                            />
                          </div>
                        );
                      })
                    )}
                    <EclipseFills fills={fills} lit={litReels} still={instant} rows={state.game.rows} profile={profile} drop={DROPS[settings.speed]} />
                    {!reelsReady && !plainGrid ? <LoadingSpinner label="Setting up the reels" /> : null}
                    {banner && banner.card === undefined ? (
                      <button type="button" className="ecl-banner" onClick={() => bannerDone.current?.()}>
                        <strong>{banner.title}</strong>
                        {banner.amount !== undefined ? (
                          <b>
                            <CountedWin amount={banner.amount} instant={instant} />
                          </b>
                        ) : null}
                        {banner.lines.map((line) => (
                          <span key={line}>{line}</span>
                        ))}
                        <small>{t("Tap to continue")}</small>
                      </button>
                    ) : null}
                  </div>
                  {celebration ? (
                    <EclipseBigWin
                      key={celebration.key}
                      amount={celebration.amount}
                      times={celebration.times}
                      side={profile}
                      word={bigWinWords[bigWinTier(celebration.times).word] ?? t("Nice!")}
                      still={instant}
                      quick={skipping.current || settings.speed !== "normal"}
                      onDone={() => celebrated.current?.()}
                    />
                  ) : null}
                  {shownWin !== null ? (
                    <div className="ecl-under-win" role="status">
                      <BarWin amount={shownWin} bet={bet} label={t("Win")} instant={instant} />
                    </div>
                  ) : null}
                  {switchFx ? <EclipseSwitchFx key={switchFx.seed} side={switchFx.side} seed={switchFx.seed} onDone={() => setSwitchFx((now) => (now?.seed === switchFx.seed ? null : now))} /> : null}
                </div>
              </div>

              <aside className="ecl-rail is-right">
                <div className="ecl-rail-buttons">{specialButton}</div>
              </aside>
            </div>

            {/* The control bar: the tools, Credit, Bet and Win on the left; the message in the middle; on the right the
                round Spin button between − and + (the bet), with speed and Autoplay on a pill under it. */}
            <footer className="ecl-bar">
              <div className="ecl-bar-info">
                <div className="ecl-bar-tools">
                  <button type="button" className="ecl-icon-btn is-menu" onClick={() => setSheet("settings")} aria-label={t("Settings")} title={t("Settings")}>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M4 7h16M4 12h16M4 17h16" />
                    </svg>
                  </button>
                  <button type="button" className="ecl-icon-btn is-info" onClick={() => setRulesOpen(true)} aria-label={t("Pays and rules")} title={t("Pays and rules")}>
                    <span aria-hidden="true">i</span>
                  </button>
                  <button
                    type="button"
                    className="ecl-icon-btn is-sound"
                    aria-pressed={soundOn}
                    aria-label={soundOn ? t("Sound on. Tap to turn it off.") : t("Sound off. Tap to turn it on.")}
                    title={soundOn ? t("Sound on. Tap to turn it off.") : t("Sound off. Tap to turn it on.")}
                    onClick={() => {
                      slotSound.setOn(!soundOn);
                      setSoundOn(!soundOn);
                      if (!soundOn) slotSound.click();
                    }}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path className="is-solid" d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
                      {soundOn ? <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /> : <path d="M16 9.5l5 5M21 9.5l-5 5" />}
                    </svg>
                  </button>
                </div>
                <div className="ecl-readout">
                  <div className="ecl-readout-row">
                    <span>{settings.coins ? t("Credit (coins)") : t("Credit")}</span>
                    <b>{settings.coins ? coinsOf(balance).toLocaleString() : plainMoney(balance)}</b>
                  </div>
                  <div className="ecl-readout-row">
                    <span>{settings.coins ? t("Bet (coins)") : special === "NORMAL" ? t("Bet") : t(MODE_NAMES[special])}</span>
                    <b>{settings.coins ? coinsOf(paidCost).toLocaleString() : plainStake(paidCost)}</b>
                  </div>
                  <div className={`ecl-readout-row is-win${lastWin ? " is-on" : ""}`} aria-hidden={!lastWin}>
                    <span>{t("Win")}</span>
                    <b>{lastWin ? (settings.coins ? coinsOf(lastWin.amount).toLocaleString() : plainMoney(lastWin.amount)) : "0.00"}</b>
                  </div>
                </div>
              </div>

              <div className="ecl-bar-msg">
                <span className="cab-panel-text" aria-live="polite">
                  {message}
                </span>
                <div className={`casino-combos${combos.length === 0 ? " is-empty" : ""}`} role="group" aria-label={t("Your wins on this spin")}>
                  {combos.map((combo, index) => (
                    <span key={combo.key} className={`casino-combo${showing === index ? " is-showing" : ""}`} style={{ "--combo-color": combo.reel.color } as CSSProperties}>
                      {combo.line === null ? <span className="casino-combo-name">{t("Free spins")}</span> : null}
                      <span className="casino-combo-symbols">
                        <SymbolPicture profile={profile} symbol={combo.symbol} alt={t(SYMBOL_NAMES[combo.symbol][profile])} />×{combo.count}
                      </span>
                      {combo.multiplier > 1 ? <em>×{combo.multiplier}</em> : null}
                      <strong>{combo.amount > 0 ? `+${formatMoney(combo.amount)}` : null}</strong>
                    </span>
                  ))}
                </div>
              </div>

              <div className="ecl-bar-play">
                <button type="button" className="ecl-round" onClick={() => stepBet(-1)} disabled={!idle || betIndex <= 0} aria-label={t("Lower the bet")} title={t("Lower the bet")}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M6 12h12" />
                  </svg>
                </button>
                <div className="ecl-spin-wrap">
                  <button
                    type="button"
                    className={`ecl-spin${spinning ? " is-spinning" : ""}${auto ? " is-auto" : ""}`}
                    data-key="Space Enter"
                    onClick={spinOrStop}
                    disabled={!banner && !auto && !spinning && !canSpin}
                    aria-label={banner ? t("Continue") : auto ? t("Stop autoplay") : spinning ? t("Stop") : t("Spin")}
                    title={banner ? t("Continue") : auto ? t("Stop autoplay") : spinning ? t("Stop") : t("Spin")}
                  >
                    {/* Two thick arrows chasing round: one over the top ending pointing down on the right, the same turned
                        round under the bottom. */}
                    {spinning && !auto && !banner ? (
                      // While the reels spin it's a stop button: a red rounded square.
                      <span className="ecl-spin-stop" aria-hidden="true" />
                    ) : (
                    <svg viewBox="0 0 64 64" aria-hidden="true">
                      {[0, 180].map((turn) => (
                        <g key={turn} transform={`rotate(${turn} 32 32)`}>
                          <path d="M13.6 27.1A19 19 0 0 1 44.7 17.9" />
                          <polygon points="51.4 10.5 38 25.3 52.9 25.3" />
                        </g>
                      ))}
                    </svg>
                    )}
                    {auto ? <b className="ecl-spin-count">{auto.left}</b> : null}
                  </button>
                  {/* The white crown on the button's top left: a long prong up and left, a horn up, a thin one left. */}
                  <svg className="ecl-spin-crown" viewBox="0 0 60 60" aria-hidden="true">
                    <path d="M0 46.7C8.3 43.3 21.7 41.7 30 42.5C23.3 34.2 13.3 20.8 5 9.2C18.3 17.5 31.7 25.8 41.7 29.2C40 19.2 38.3 9.2 39.2 0C48.3 12.5 55 25.8 59.2 39.2L60 60L35 60C25 52.5 11.7 48.3 0 46.7Z" />
                  </svg>
                  <div className={`ecl-pill${auto ? " is-on" : ""}`}>
                    <button
                      type="button"
                      className="ecl-pill-speed"
                      aria-label={`${t("Spin speed")}: ${t(SPEED_NAMES[settings.speed])}`}
                      title={`${t("Spin speed")}: ${t(SPEED_NAMES[settings.speed])}`}
                      disabled={spinning}
                      onClick={() => {
                        slotSound.unlock();
                        slotSound.click();
                        const next = SPEEDS[(SPEEDS.indexOf(settings.speed) + 1) % SPEEDS.length];
                        // Normal speed spins the reels differently: they're set up again for it, and back.
                        if ((next === "normal") !== (settings.speed === "normal")) setReelsReady(false);
                        change({ speed: next });
                      }}
                    >
                      <span className="ecl-speed" aria-hidden="true">
                        {SPEEDS.map((speed, index) => (
                          <i key={speed} className={index <= SPEEDS.indexOf(settings.speed) ? "is-on" : undefined} />
                        ))}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="ecl-pill-auto"
                      onClick={() => {
                        if (auto) setAuto(null);
                        else setMenu((open) => (open === "auto" ? null : "auto"));
                      }}
                      disabled={!auto && (spinning || !canSpin)}
                      aria-expanded={menu === "auto"}
                    >
                      {auto ? t("Stop ({count})", { count: auto.left }) : t("Autoplay")}
                    </button>
                    {menu === "auto" && !auto ? (
                      <div className="book-auto-menu ecl-pop" role="dialog" aria-label={t("Autoplay")}>
                        <strong>{t("Autoplay")}</strong>
                        <span className="muted">{t("Spins in a row at {amount}. It stops when your balance or a limit runs out, or when you leave the page.", { amount: formatMoney(paidCost) })}</span>
                        <label>
                          {t("Stop on a win of")}
                          <select value={autoStopAt} onChange={(event) => setAutoStopAt(Number(event.target.value))}>
                            {AUTO_STOPS.map((times) => (
                              <option key={times} value={times}>
                                {times === 0 ? t("Don't stop on a win") : t("{times}× the bet or more", { times })}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="ecl-check">
                          <input type="checkbox" checked={settings.skipScreens} onChange={(event) => change({ skipScreens: event.target.checked })} />
                          {t("Skip screens: the free spins' opening and closing screens go by themselves after a moment")}
                        </label>
                        <div className="book-auto-counts">
                          {AUTO_COUNTS.map((count) => (
                            <button
                              key={count}
                              type="button"
                              className="slot-btn"
                              onClick={() => {
                                setMenu(null);
                                setAuto({ left: count, stopAt: autoStopAt });
                              }}
                            >
                              {count}
                            </button>
                          ))}
                        </div>
                        <button type="button" className="slot-btn" onClick={() => setMenu(null)}>
                          {t("Cancel")}
                        </button>
                      </div>
                    ) : null}
                  </div>
                </div>
                <button
                  type="button"
                  className="ecl-round"
                  onClick={() => stepBet(1)}
                  disabled={!idle || betIndex < 0 || betIndex >= allowedBets.length - 1}
                  aria-label={t("Raise the bet")}
                  title={t("Raise the bet")}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M6 12h12M12 6v12" />
                  </svg>
                </button>
              </div>
            </footer>

            {/* The side chooser, as the game opens (unless the intro screen is switched off): the "Choose volatility" screen
                over the game, played as it was made, with a button over each half: Olympus on the left for the Moon side,
                Hades on the right for the Sun side. It has no close: the Player picks a side (the one already played just closes it). */}
            {/* A card banner: the free spins card in the middle of the game, clouds filling the bottom, the game's buttons
                showing over them (but not pressable: pressing anywhere continues). */}
            {banner?.card !== undefined ? (
              <button type="button" className={`ecl-card-banner${banner.cardSide === "SUN" ? " is-sun" : ""}`} onClick={() => bannerDone.current?.()} aria-label={`${banner.title}. ${t("Tap to continue")}`}>
                <span className="ecl-card-banner-stage">
                  {banner.cardSide === "SUN" ? (
                    <EclipseSunCard {...banner.card} title={`${t("Congratulations")}!`} press={t("Press anywhere to continue")} still={instant} />
                  ) : (
                    <EclipseFreeSpinsCard {...banner.card} title={`${t("Congratulations")}!`} press={t("Press anywhere to continue")} still={instant} />
                  )}
                </span>
                {banner.cardSide === "SUN" ? null : <EclipseCloudBank still={instant} />}
              </button>
            ) : null}
            {storm !== null ? <EclipseStormSweep key={storm} onDone={() => setStorm(null)} /> : null}
            {intro && idle ? (
              <div className="ecl-side-chooser">
                <div className="ecl-side-chooser-screen" role="dialog" aria-modal="true" aria-label={t("Side")}>
                  <video src={SIDE_CHOOSER.video} poster={SIDE_CHOOSER.poster} autoPlay={!instant} loop muted playsInline preload="auto" disablePictureInPicture aria-hidden="true" />
                  <div role="radiogroup" aria-label={t("Side")}>
                    {(["MOON", "SUN"] as const)
                      .filter((side) => state.game.profiles.includes(side))
                      .map((side) => (
                        <button
                          key={side}
                          type="button"
                          role="radio"
                          aria-checked={profile === side}
                          className={`ecl-side-pick is-${side.toLowerCase()}`}
                          onClick={() => {
                            closeChooser();
                            chooseProfile(side);
                          }}
                          aria-label={`${t(SIDE_NAMES[side])}: ${side === "MOON" ? t("Free spins more often") : t("Bigger free spins")}`}
                          title={`${t(SIDE_NAMES[side])}: ${side === "MOON" ? t("Free spins more often") : t("Bigger free spins")}`}
                        />
                      ))}
                  </div>
                </div>
              </div>
            ) : null}
            {/* Buying opens the Buy feature card: the three buys (their prices at the bet now), and the base bet with − and
                + under them. On the Moon side it's a gold-framed blue card, on the Sun side a gold-framed red one. */}
            {menu === "buy" && idle ? (
              <div className="ecl-buy-card-backdrop" onClick={() => setMenu(null)}>
                <EscapeCloses onClose={() => setMenu(null)} />
                {/* The card is the picture itself (buy-card.webp, buy-card-sun.webp on the Sun side): its frame, title, tiles and their names, the cross, BASE
                    BET and the − / + / bet slab are all drawn in it. Only what changes is written over it: each tile's
                    price and Super free spins 2's multiplier line, and the bet. The buttons lie over their pictures. */}
                <div className={`ecl-buy-card${profile === "SUN" ? " is-sun" : ""}`} role="dialog" aria-modal="true" aria-label={t("Buy feature")} onClick={(event) => event.stopPropagation()}>
                  {(["BUY", "SUPER1", "SUPER2"] as const).map((mode) => {
                    const price = formatStake(costOf(state.game, profile, mode, bet));
                    const blurb =
                      mode === "BUY"
                        ? t("Standard free spins")
                        : mode === "SUPER1"
                          ? t("One guaranteed expanding wild")
                          : t("One guaranteed expanding wild with {times}× multiplier", { times: state.game.super2Multiplier[profile] });
                    return (
                      <button
                        key={mode}
                        type="button"
                        className={`ecl-buy-tile is-${mode.toLowerCase()}`}
                        disabled={tooBig(mode)}
                        onClick={() => setConfirmBuy(mode)}
                        aria-label={`${t(MODE_NAMES[mode])}: ${price}. ${blurb}`}
                      >
                        <strong aria-hidden="true">{price}</strong>
                        {mode === "SUPER2" ? (
                          <small aria-hidden="true">
                            <span>{t("One guaranteed expanding")}</span>
                            <span>{t("wild with {times}× multiplier", { times: state.game.super2Multiplier[profile] })}</span>
                          </small>
                        ) : null}
                      </button>
                    );
                  })}
                  <output className="ecl-buy-card-amount" aria-label={`${t("Base bet")}: ${formatStake(bet)}`}>
                    <span aria-hidden="true">{formatStake(bet)}</span>
                  </output>
                  <button type="button" className="ecl-buy-card-hit is-minus" onClick={() => stepBet(-1)} disabled={betIndex <= 0} aria-label={t("Lower the bet")} />
                  <button type="button" className="ecl-buy-card-hit is-plus" onClick={() => stepBet(1)} disabled={betIndex < 0 || betIndex >= allowedBets.length - 1} aria-label={t("Raise the bet")} />
                  <button type="button" className="ecl-buy-card-hit is-close" onClick={() => setMenu(null)} aria-label={t("Close")} title={t("Close")} />
                </div>
              </div>
            ) : null}
            {/* Special bets opens its card, built the same way as the Buy feature card: the picture
                (special-card.webp) with the prices, the bet and Super spin 2's multiplier line written over it. A tile
                turns its super spin on (or off, if it's already on) and closes the card. */}
            {menu === "special" && idle ? (
              <div className="ecl-buy-card-backdrop" onClick={() => setMenu(null)}>
                <EscapeCloses onClose={() => setMenu(null)} />
                <div className="ecl-buy-card is-special" role="dialog" aria-modal="true" aria-label={t("Select a special bet")} onClick={(event) => event.stopPropagation()}>
                  {(["SPINS1", "SPINS2"] as const).map((mode) => {
                    const price = formatStake(costOf(state.game, profile, mode, bet));
                    const on = special === mode;
                    const blurb =
                      mode === "SPINS1" ? t("Guaranteed expanding wild") : t("Guaranteed expanding wild with {times}× multiplier", { times: state.game.spins2Multiplier });
                    return (
                      <button
                        key={mode}
                        type="button"
                        className={`ecl-buy-tile is-${mode.toLowerCase()}${on ? " is-on" : ""}`}
                        aria-pressed={on}
                        disabled={featureTooBig(mode)}
                        onClick={() => {
                          slotSound.click();
                          setSpecial(on ? "NORMAL" : mode);
                          setMenu(null);
                        }}
                        aria-label={`${t(MODE_NAMES[mode])}: ${price}. ${blurb}`}
                      >
                        <strong aria-hidden="true">{price}</strong>
                        {mode === "SPINS2" ? (
                          <small aria-hidden="true">
                            <span>{t("Guaranteed expanding wild with")}</span>
                            <span>{t("{times}× multiplier", { times: state.game.spins2Multiplier })}</span>
                          </small>
                        ) : null}
                      </button>
                    );
                  })}
                  <output className="ecl-buy-card-amount" aria-label={`${t("Base bet")}: ${formatStake(bet)}`}>
                    <span aria-hidden="true">{formatStake(bet)}</span>
                  </output>
                  <button type="button" className="ecl-buy-card-hit is-minus" onClick={() => stepBet(-1)} disabled={betIndex <= 0} aria-label={t("Lower the bet")} />
                  <button type="button" className="ecl-buy-card-hit is-plus" onClick={() => stepBet(1)} disabled={betIndex < 0 || betIndex >= allowedBets.length - 1} aria-label={t("Raise the bet")} />
                  <button type="button" className="ecl-buy-card-hit is-close" onClick={() => setMenu(null)} aria-label={t("Close")} title={t("Close")} />
                </div>
              </div>
            ) : null}
            {/* Confirm buy is the user's card: the picture (confirm-card.webp; confirm-card-sun.webp, red, on the Sun side)
                with its frame, title, back arrow, cross and Cancel / Yes drawn in it, and the buy, its price and what it
                gives written in its panel. The arrow and Cancel go back to the Buy feature card; the cross closes both. */}
            {confirmBuy ? (
              <div className="ecl-confirm">
                <EscapeCloses onClose={() => setConfirmBuy(null)} />
                <div className={`ecl-confirm-pic is-${confirmBuy.toLowerCase()}${profile === "SUN" ? " is-sun" : ""}`} role="dialog" aria-modal="true" aria-labelledby="ecl-confirm-title" aria-describedby="ecl-confirm-what">
                  <strong id="ecl-confirm-title" className="ecl-confirm-name" style={fitConfirm(t(MODE_NAMES[confirmBuy]), 20)}>
                    {t(MODE_NAMES[confirmBuy])}
                  </strong>
                  <b className="ecl-confirm-price">{formatStake(costOf(state.game, profile, confirmBuy, bet))}</b>
                  {(() => {
                    const lines =
                      confirmBuy === "SUPER2"
                        ? [t("One guaranteed expanding"), t("wild with {times}× multiplier", { times: state.game.super2Multiplier[profile] })]
                        : [confirmBuy === "BUY" ? t("Standard free spins") : t("One guaranteed expanding wild")];
                    return (
                      <small id="ecl-confirm-what" className="ecl-confirm-what" style={fitConfirm(lines.reduce((a, b) => (b.length > a.length ? b : a)), 31)}>
                        {lines.map((line) => (
                          <span key={line}>{line}</span>
                        ))}
                      </small>
                    );
                  })()}
                  <button type="button" className="ecl-confirm-hit is-back" onClick={() => setConfirmBuy(null)} aria-label={t("Back")} title={t("Back")} />
                  <button
                    type="button"
                    className="ecl-confirm-hit is-close"
                    onClick={() => {
                      setConfirmBuy(null);
                      setMenu(null);
                    }}
                    aria-label={t("Close")}
                    title={t("Close")}
                  />
                  <button type="button" className="ecl-confirm-hit is-cancel" onClick={() => setConfirmBuy(null)} aria-label={t("Cancel")} />
                  <button type="button" className="ecl-confirm-hit is-yes" disabled={tooBig(confirmBuy)} onClick={() => void play(confirmBuy)} aria-label={t("Yes, buy")} />
                </div>
              </div>
            ) : null}
            {sheet === "settings" ? (
              <div className="ecl-confirm" role="dialog" aria-modal="true" aria-label={t("Settings")} onMouseDown={(event) => event.target === event.currentTarget && setSheet(null)}>
                <div className="ecl-confirm-card ecl-sheet">
                  <strong>{t("Settings")}</strong>
                  <Toggle label={t("Intro screen")} note={t("Shows the side chooser as the game opens.")} on={settings.intro} onChange={(on) => change({ intro: on })} />
                  <Toggle
                    label={t("Sound effects")}
                    note={t("The game's sounds: reels, wins and features.")}
                    on={soundOn}
                    onChange={(on) => {
                      slotSound.setOn(on);
                      setSoundOn(on);
                      if (on) slotSound.click();
                    }}
                  />
                  <Toggle label={t("Skip screens in autoplay")} note={t("The free spins' opening and closing screens go by themselves during autoplay.")} on={settings.skipScreens} onChange={(on) => change({ skipScreens: on })} />
                  <button type="button" className="ecl-menu-item" onClick={() => setSheet(null)}>
                    <span>
                      <b>{t("Spin speed")}</b>
                      <small>{t("Normal speed, quick spin or turbo spin: change it with the speed button.")}</small>
                    </span>
                    <em>{t(SPEED_NAMES[settings.speed])}</em>
                  </button>
                  <div className="ecl-confirm-buttons">
                    <button type="button" className="slot-btn" onClick={() => setSheet("history")}>
                      {t("Game history")}
                    </button>
                    <button type="button" className="slot-btn is-on" onClick={() => setSheet(null)}>
                      {t("Close")}
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
            {sheet === "history" ? (
              <div className="ecl-confirm" role="dialog" aria-modal="true" aria-label={t("Game history")} onMouseDown={(event) => event.target === event.currentTarget && setSheet(null)}>
                <div className="ecl-confirm-card ecl-sheet is-history">
                  <strong>{t("Game history")}</strong>
                  <History recent={recent} i18n={i18n} />
                  <button type="button" className="slot-btn is-on" onClick={() => setSheet(null)}>
                    {t("Close")}
                  </button>
                </div>
              </div>
            ) : null}
            {rulesOpen && fullScreen !== "off" ? <Rules game={state.game} bet={bet} profile={profile} onClose={() => setRulesOpen(false)} i18n={i18n} /> : null}
          </section>
        </>
      )}

      <LastSpins help="Your newest Zeus Vs Hades Gods Of War 250 rounds. They're also in My money, as one Zeus Vs Hades Gods Of War 250 line for each day.">
        <History recent={recent} i18n={i18n} />
      </LastSpins>

      {rulesOpen && fullScreen === "off" ? <Rules game={state.game} bet={bet} profile={profile} onClose={() => setRulesOpen(false)} i18n={i18n} /> : null}
    </div>
  );
}

const TIME: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };

/**
 * A win in the middle of the bar, as the user's picture has it: "WIN" in gold, the amount in white, both large. The
 * amount builds up to the win rather than showing it at once: from what it showed before (nothing, for a new win;
 * the total so far, as free spins add to it), easing off as it arrives, for longer the bigger the win is against the
 * bet (from about a second to three). Screen readers get the amount it's going to.
 */
function BarWin({ amount, bet, label, instant }: { amount: number; bet: number; label: string; instant: boolean }) {
  const [shown, setShown] = useState(instant ? amount : 0);
  const from = useRef(shown);
  from.current = shown;
  useEffect(() => {
    const start = from.current;
    if (instant || amount <= start) {
      setShown(amount);
      return;
    }
    const duration = Math.min(3000, 900 + 450 * Math.log2(1 + (amount - start) / Math.max(bet, 0.01)));
    const began = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const progress = Math.min(1, (now - began) / duration);
      const eased = 1 - (1 - progress) ** 2;
      setShown(progress < 1 ? Math.floor((start + (amount - start) * eased) * 100) / 100 : amount);
      if (progress < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [amount, bet, instant]);
  return (
    <span className="ecl-bar-win">
      <span aria-hidden="true">
        <em>{label}</em> <b>{formatMoney(shown)}</b>
      </span>
      <span className="sr-only">
        {label} {formatMoney(amount)}
      </span>
    </span>
  );
}

/** The words on the free spins left card, as the picture they're from sets them: "Free" over "spins left" (the first
 *  word, then the rest), or on the last spin a word a line. A long line is set smaller (--fit) to stay in the panel. */
function SpinsLeftWords({ text, last = false }: { text: string; last?: boolean }) {
  const words = text.split(" ");
  const lines = last ? words : [words[0], words.slice(1).join(" ")].filter(Boolean);
  const longest = Math.max(...lines.map((line) => line.length));
  return (
    <strong className={last ? "is-last" : undefined} style={{ "--fit": Math.min(1, 10 / longest) } as CSSProperties} aria-hidden="true">
      {lines.map((line, index) => (
        <span key={index}>{line}</span>
      ))}
    </strong>
  );
}

/** Confirm buy's lines keep inside its panel: past `fits` letters, a line is set smaller in step (--fit, a share of its size). */
const fitConfirm = (text: string, fits: number) => ({ "--fit": Math.min(1, fits / Math.max(1, text.length)) }) as CSSProperties;

/**
 * The 100× eclipse wild: instead of the disc and badge, the whole reel plays the user's animation for the side. A
 * burst of light (`intro`, once, as it lands), then the fire king (Sun) or Zeus (Moon) standing under "WILD 100x",
 * looping (`loop`); `poster` is his still, for reduced motion.
 */
const WILD_100_TIMES = 100;
/** The Moon side's letters, which flare as they win (the user's recording of a K): a red glow, then bright gold. */
const MOON_FLARE = ["ACE", "KING", "QUEEN", "JACK", "TEN"] as const;
/** A reel an eclipse fills, as shown: `leaving` once the next spin has started and it's going down with its reel. */
type ShownFill = EclipseFill & { key: string; leaving?: boolean };

/**
 * How a filled reel goes down when the next spin starts, at each speed: as its reel does (slot-reels' paces). Reels
 * start `stagger` ms apart (pixi-reels' spinDelay); at normal speed ("streak") each first winds up, and then the reel's
 * strip, which runs half a cell a frame, carries the fill out of the bottom in about `fall` ms.
 */
const DROPS: Record<Speed, { stagger: number; fall: number; windUp: boolean }> = {
  normal: { stagger: 145, fall: 240, windUp: true },
  quick: { stagger: 100, fall: 420, windUp: false },
  turbo: { stagger: 30, fall: 330, windUp: false },
};

const WILD_100: Record<EclipseProfile, { intro: string; loop: string; poster: string; introMs: number }> = {
  SUN: {
    intro: "/casino/eclipse/sun-wild-100-intro.mp4",
    loop: "/casino/eclipse/sun-wild-100-loop.mp4",
    poster: "/casino/eclipse/sun-wild-100.webp",
    introMs: 2900,
  },
  MOON: {
    intro: "/casino/eclipse/moon-wild-100-intro.mp4",
    loop: "/casino/eclipse/moon-wild-100-loop.mp4",
    poster: "/casino/eclipse/moon-wild-100.webp",
    introMs: 4000,
  },
};

/**
 * The Moon side's eclipse wild below 100×, after the user's recording: Hades and Zeus face off on Olympus' steps, Zeus
 * falls to his knees and in a burst of lightning Hades stands in the reel (`intro`), then he waits there, fire in his
 * crown (`loop`). The recording's own numbers are cut off; "WILD" and the real multiplier are lettered above him.
 */
const MOON_WILD = {
  intro: "/casino/eclipse/moon-wild-x-intro.mp4",
  loop: "/casino/eclipse/moon-wild-x-loop.mp4",
  poster: "/casino/eclipse/moon-wild-x.webp",
  introMs: 3200,
};

/**
 * The Sun side's 250× wild (the one Super free spins 2 is sure to land there), after the user's recording: a wall of
 * fire that burns away to Zeus, lightning in his hand, under "WILD 250X" (in the picture itself).
 */
const SUN_WILD_250 = {
  intro: "/casino/eclipse/sun-wild-250-intro.mp4?v=2",
  loop: "/casino/eclipse/sun-wild-250-loop.mp4",
  poster: "/casino/eclipse/sun-wild-250.webp",
  introMs: 2700,
};
const WILD_250_TIMES = 250;

/**
 * The Sun side's eclipse wild at every other multiplier, after the user's recording: a wall of fire, Zeus calls down
 * lightning on the army below Olympus, then the fire again and he stands in the reel (`intro`), lightning in his hand
 * (`loop`). The recording's own numbers are cut off; "WILD" and the real multiplier are lettered above him.
 */
const SUN_WILD = {
  intro: "/casino/eclipse/sun-wild-x-intro.mp4?v=4",
  loop: "/casino/eclipse/sun-wild-x-loop.mp4?v=4",
  poster: "/casino/eclipse/sun-wild-x.webp?v=3",
  introMs: 5050,
  /** The fire has burnt away by here, and "WILD" and the multiplier come in over the battle. */
  titleMs: 800,
};

/** Which animation a filled reel plays: the side's 100× wild, the Sun's 250×, or the side's own for the rest. */
const wildVideoFor = (profile: EclipseProfile, multiplier: number) =>
  multiplier === WILD_100_TIMES ? WILD_100[profile] : profile === "SUN" ? (multiplier === WILD_250_TIMES ? SUN_WILD_250 : SUN_WILD) : MOON_WILD;
/** Whether the reel's animation has its multiplier lettered in the picture already. */
const lettered = (profile: EclipseProfile, multiplier: number) => multiplier === WILD_100_TIMES || (profile === "SUN" && multiplier === WILD_250_TIMES);

/** "WILD" over the multiplier ("25X"), in the gold capitals of the free spins card, for the Moon side's duel reel. */
function WildTitle({ multiplier }: { multiplier: number }) {
  const id = `ecl-wild-gold-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const lines = ["WILD", `${multiplier}X`].map((text) => {
    const scale = Math.min(1, 370 / letteringWidth(text));
    return linePath(text, scale, 1).d;
  });
  return (
    <svg className="ecl-fill-title" viewBox="-200 -6 400 236" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff7a8" />
          <stop offset="0.35" stopColor="#ffd83a" />
          <stop offset="0.55" stopColor="#ffb41a" />
          <stop offset="0.8" stopColor="#f27a0e" />
          <stop offset="1" stopColor="#ffcf3c" />
        </linearGradient>
      </defs>
      {lines.map((d, index) => (
        <g key={index} transform={`translate(0 ${104 + index * 116})`} fillRule="evenodd" strokeLinejoin="round">
          <path d={d} transform="translate(0 7)" fill="#2a0800" stroke="#2a0800" strokeWidth={14} />
          <path d={d} fill={`url(#${id})`} stroke="#5a1800" strokeWidth={9} paintOrder="stroke" />
          <path d={d} fill="none" stroke="#fffbd0" strokeOpacity={0.6} strokeWidth={2} />
        </g>
      ))}
    </svg>
  );
}

/** A filled reel's animation: the intro playing over the loop (already started underneath), then gone; with `title`,
 *  the lettering above, popping in as the intro ends. */
function WildVideo({ art, fresh, still, title }: { art: { intro: string; loop: string; poster: string; titleMs?: number }; fresh: boolean; still: boolean; title?: number }) {
  const [burst, setBurst] = useState(fresh && !still);
  // The lettering pops in as the intro ends, or `titleMs` into it where the art says (as its fire clears).
  const [titled, setTitled] = useState(!burst);
  const titleTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(titleTimer.current), []);
  const heading = title !== undefined && (titled || !burst) ? <WildTitle multiplier={title} /> : null;
  const startTitle = (video: HTMLVideoElement) => {
    if (art.titleMs === undefined || titleTimer.current !== undefined) return;
    titleTimer.current = window.setTimeout(() => setTitled(true), Math.max(0, art.titleMs - video.currentTime * 1000));
  };
  if (still) {
    return (
      <>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="ecl-fill-video" src={art.poster} alt="" />
        {heading}
      </>
    );
  }
  return (
    <>
      <video className="ecl-fill-video" src={art.loop} poster={art.poster} autoPlay loop muted playsInline preload="auto" disablePictureInPicture />
      {burst ? <video className="ecl-fill-video" src={art.intro} autoPlay muted playsInline preload="auto" disablePictureInPicture onPlaying={(event) => startTitle(event.currentTarget)} onEnded={() => setBurst(false)} onError={() => setBurst(false)} /> : null}
      {heading}
    </>
  );
}

/** The eclipses filling their reels, over the reels: a column each, playing its animation (wildVideoFor). */
function EclipseFills({ fills, lit, still, rows, profile, drop }: { fills: ShownFill[]; lit: Set<number>; still: boolean; rows: number; profile: EclipseProfile; drop: (typeof DROPS)[Speed] }) {
  /** Going down: after the reels to its left, as the reel under it starts. */
  const leaving = (fill: ShownFill) =>
    fill.leaving ? { className: ` is-leaving${drop.windUp ? " is-winding" : ""}`, style: { "--drop-delay": `${fill.reel * drop.stagger}ms`, "--drop-fall": `${drop.fall}ms`, "--rows": rows } as Record<string, string | number> }
      : { className: "", style: {} as Record<string, string | number> };
  return (
    <div className={`ecl-fills${fills.some((fill) => fill.leaving) ? " is-dropping" : ""}`} aria-hidden={fills.length === 0}>
      {fills.map((fill) => (
        <div
          key={fill.key}
          className={`ecl-fill is-video${lettered(profile, fill.multiplier) ? "" : ` is-titled is-${profile.toLowerCase()}`}${lit.has(fill.reel) ? " is-lit" : ""}${leaving(fill).className}`}
          style={{ "--reel": fill.reel, ...leaving(fill).style } as CSSProperties}
          role="img"
          aria-label={`×${fill.multiplier}`}
        >
          <WildVideo art={wildVideoFor(profile, fill.multiplier)} fresh={fill.fresh} still={still} title={lettered(profile, fill.multiplier) ? undefined : fill.multiplier} />
        </div>
      ))}
    </div>
  );
}

/** An amount in the control panel's boxes: the number only, the currency being the site's (ALL). */
const plainMoney = (value: number) => formatMoney(value).split(" ")[0];
const plainStake = (value: number) => formatStake(Math.round(value * 100) / 100).split(" ")[0];

function SymbolPicture({ profile, symbol, alt }: { profile: EclipseProfile; symbol: EclipseCell; alt: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={eclipseSymbolImage(profile, symbol)} alt={alt} />;
}

/** When the reels can't be drawn (no WebGL): the same result as plain pictures. */
function PlainGrid({ grid, profile, lit }: { grid: EclipseCell[][]; profile: EclipseProfile; lit: Set<string> | null }) {
  const { t } = useI18n();
  const rows = grid[0]?.length ?? 0;
  return (
    <div className="casino-plain" style={{ gridTemplateColumns: `repeat(${grid.length}, 1fr)` }}>
      {Array.from({ length: rows }, (_, row) =>
        grid.map((column, reel) => (
          <span key={`${reel}:${row}`} className={lit?.has(`${reel}:${row}`) ? "is-lit" : undefined}>
            <SymbolPicture profile={profile} symbol={column[row]} alt={t(SYMBOL_NAMES[column[row]][profile])} />
          </span>
        )),
      )}
    </div>
  );
}

function Rules({ game, bet, profile, onClose, i18n }: { game: EclipseState["game"]; bet: number; profile: EclipseProfile; onClose: () => void; i18n: I18n }) {
  const { t } = i18n;
  const money = (times: number) => formatMoney(moneyOf(times, bet));
  // In the paytable's order: Zeus (the fire king), Pegasus (the wolves), the eagle, the helmet, the chalice, the cards.
  const order: string[] = ["ORB", "STAR", "PLANET", "COMET", "HOURGLASS"];
  const rank = (symbol: string) => (order.includes(symbol) ? order.indexOf(symbol) : order.length);
  const paying: Array<EclipsePaying | "WILD"> = [...[...game.paying].sort((a, b) => rank(a) - rank(b)), "WILD"];
  const section = (title: string, body: ReactNode) => (
    <div className="stack-tight">
      <strong>{title}</strong>
      {body}
    </div>
  );
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal card casino-rules" role="dialog" aria-modal="true" aria-labelledby="ecl-rules-title">
        <div className="modal-header">
          <h2 id="ecl-rules-title">{t("Pays and rules")}</h2>
          <button type="button" className="modal-close secondary" onClick={onClose} aria-label={t("Close")}>
            ×
          </button>
        </div>
        <p className="muted" style={{ margin: 0 }}>
          {t("Pays shown for a bet of {amount}. A line pays for 3, 4 or 5 of a symbol in a row from the left reel; only the best win on each line is paid, and wins on different lines add up.", { amount: formatMoney(bet) })}
        </p>
        <div className="casino-paytable">
          {paying.map((symbol) => (
            <div key={symbol} className="casino-pay">
              <SymbolPicture profile={profile} symbol={symbol} alt="" />
              <span>{t(SYMBOL_NAMES[symbol][profile])}</span>
              <span className="casino-pay-amounts">
                {game.pays[symbol].map((pay, index) => (
                  <span key={index}>
                    <b>{index + 3}×</b> {money(pay)}
                  </span>
                ))}
              </span>
            </div>
          ))}
        </div>
        {section(
          t("Two sides"),
          <p style={{ margin: 0 }}>{t("Pick a side: the Moon (Olympus, blue, high volatility) or the Sun (Hades, red, very high volatility). The pays and the normal spins are the same; only the look and the free spins differ. On the Moon side free spins come about twice as often but pay less on average; on the Sun side they come about half as often and pay about two and a half times as much.")}</p>,
        )}
        {section(
          t("Wilds and eclipses"),
          <>
            <p style={{ margin: 0 }}>{t("The wild stands in for every symbol but the bonus portal, on every reel. The eclipse is a wild too, and pays like the wild.")}</p>
            <p style={{ margin: 0 }}>
              {t("When an eclipse lands and filling its reel would give a win, it fills the reel and gets a multiplier: {values}. It multiplies every line win it's part of; when several are part of one line, their multipliers add up.", {
                values: game.multipliers.map((value) => `${value}×`).join(", "),
              })}
            </p>
          </>,
        )}
        {section(
          t("Free spins"),
          <p style={{ margin: 0 }}>
            {t("Bonus portals land on reels 1, 3 and 5 of a normal spin only. Three give {count} free spins on their own reels. In free spins every eclipse that lands fills its reel, gets a multiplier and stays there until the free spins end. Free spins can't be won again.", { count: game.freeSpins })}
          </p>,
        )}
        {section(
          t("Super spins"),
          <p style={{ margin: 0 }}>
            {t("Super spin 1 costs {one}× the bet: every spin lands an eclipse with a random multiplier. Super spin 2 costs {two}× the bet: every spin lands an eclipse with {times}×. Each fills its reel when that gives a win. No bonus portals while they're on.", {
              one: game.cost[profile].SPINS1,
              two: game.cost[profile].SPINS2,
              times: game.spins2Multiplier,
            })}
          </p>,
        )}
        {section(
          t("Buying free spins"),
          <div className="ecl-rules-buys">
            {game.profiles.map((side) => (
              <p key={side} style={{ margin: 0 }}>
                <b>{t(SIDE_NAMES[side])}:</b>{" "}
                {t("free spins {buy}× the bet; super free spins 1 {one}× (the first spin lands an eclipse with a random multiplier); super free spins 2 {two}× (the first spin lands an eclipse with {times}×).", {
                  buy: game.cost[side].BUY,
                  one: game.cost[side].SUPER1,
                  two: game.cost[side].SUPER2,
                  times: game.super2Multiplier[side],
                })}
              </p>
            ))}
            <p className="muted" style={{ margin: 0 }}>
              {t("A super spin or a purchase can cost at most {amount}.", { amount: formatMoney(game.maxFeatureCost) })}
            </p>
          </div>,
        )}
        <div className="stack-tight">
          <strong>{t("The {count} lines", { count: game.lines })}</strong>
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
          {t("A round, with all its free spins, pays at most {times} times the bet: the free spins stop as soon as that's reached. Over many rounds the game pays back about {rate}% of what's bet on both sides, with super spin 1 and with every purchase, and about {spins2}% with super spin 2.", {
            times: game.maxWin.toLocaleString(),
            rate: game.payoutRate,
            spins2: game.spins2PayoutRate ?? game.payoutRate,
          })}
        </p>
      </section>
    </div>
  );
}

/** The last rounds: what each cost, how it was played, and what it paid. */
function History({ recent, i18n }: { recent: Array<HouseRecent<EclipseRecord>>; i18n: I18n }) {
  const { t, tn, date } = i18n;
  if (recent.length === 0)
    return (
      <p className="muted" style={{ margin: 0 }}>
        {t("No spins yet.")}
      </p>
    );
  return (
    <div className="report-list">
      {recent.map((row) => (
        <div className="report-list-row" key={row.id}>
          <div>
            <strong>
              {row.round && row.round.mode !== "NORMAL"
                ? t("{mode} at {amount}", { mode: t(MODE_NAMES[row.round.mode]), amount: formatMoney(row.bet) })
                : t("Spin at {amount}", { amount: formatMoney(row.bet) })}
            </strong>
            <span className="muted">
              {date(row.createdAt, TIME)}
              {row.round ? ` · ${t(SIDE_NAMES[row.round.profile])}` : ""}
              {row.round && row.round.freeSpins > 0 ? ` · ${tn(row.round.freeSpins, "{count} free spin", "{count} free spins")}` : ""}
            </span>
          </div>
          <strong className={row.win > 0 ? "money-amount is-in" : "muted"}>{row.win > 0 ? `+${formatMoney(row.win)}` : t("No win")}</strong>
        </div>
      ))}
    </div>
  );
}

/** A switch row in the settings menu. */
function Toggle({ label, note, on, onChange }: { label: string; note: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} className={`ecl-toggle${on ? " is-on" : ""}`} onClick={() => onChange(!on)}>
      <span>
        <b>{label}</b>
        <small>{note}</small>
      </span>
      <i aria-hidden="true" />
    </button>
  );
}
