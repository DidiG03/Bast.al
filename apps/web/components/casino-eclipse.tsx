"use client";

import { useAuth } from "@clerk/nextjs";
import Link from "next/link";
// The rounded lettering of the game's cards and readouts (the Buy feature and Special bets cards, Credit and Bet).
import "@fontsource/lilita-one/400.css";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { LastSpins } from "./casino-last-spins";
import { CountedWin, countUpTime, overview } from "./casino-slot";
import { HUGE, HUGE_GROW, eclipseDrawer, eclipseSymbolImage, loadEclipseArt } from "./eclipse-symbols";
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
  MOON: { video: "/casino/eclipse/moon-background.mp4", poster: "/casino/eclipse/moon-background.webp" },
  SUN: { video: "/casino/eclipse/sun-background.mp4", poster: "/casino/eclipse/sun-background.webp" },
};
/**
 * The "Choose volatility" banner at the top of the left rail, which is the Sun / Moon switch: a looping video with a
 * clear ground, HEVC with alpha for Safari, VP9 with alpha (WebM) for the rest. Each shows the other's as a black
 * box, so it's picked by browser, not by what the browser says it can play.
 */
const VOLATILITY_BANNER = { safari: "/casino/eclipse/choose-volatility.mov", other: "/casino/eclipse/choose-volatility.webm", poster: "/casino/eclipse/choose-volatility.webp" };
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

const SIDE_NAMES: Record<EclipseProfile, string> = { SUN: msg("Sun"), MOON: msg("Moon") };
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
        reel: {
          cells: shape.slice(0, won.count).map((row, reel) => [reel, row] as [number, number]),
          color: LINE_COLORS[won.line % LINE_COLORS.length],
          path: shape.map((row, reel) => [reel, row] as [number, number]),
          label: plainStake(amount),
        },
      };
    });
  if (spin.freeSpinsWon > 0) {
    const cells = spin.landed.flatMap((column, reel) => column.flatMap((cell, row) => (cell === "SCATTER" ? [[reel, row] as [number, number]] : [])));
    combos.push({ key: "portals", line: null, symbol: "SCATTER", count: cells.length, amount: 0, multiplier: 1, reel: { cells, color: "#ffffff", marks: cells } });
  }
  return combos;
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

/** A banner over the reels: free spins won, or what they paid. */
type Banner = { title: string; lines: string[]; amount?: number };

/** Where a round's free spins stand. */
type FreeRun = { at: number; of: number; win: number };

/** Twin Eclipse, for a Player: the cabinet, the two sides, the super spins, buying free spins, autoplay and the rules. */
export function EclipseGame() {
  useCasinoSession("eclipse", "Twin Eclipse");
  const { getToken } = useAuth();
  const i18n = useI18n();
  const { t, tn, ts } = i18n;
  const toast = useToast();
  const idempotency = useIdempotencyKey();
  const instant = usePrefersReducedMotion();
  // A touch screen has no Space bar to mention. Read after the page loads, so the server's page and the first draw agree.
  const [touch, setTouch] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(pointer: coarse)");
    const update = () => setTouch(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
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
  const [fills, setFills] = useState<Array<EclipseFill & { key: string }>>([]);
  const [lastWin, setLastWin] = useState<{ amount: number; big: boolean } | null>(null);
  const [missed, setMissed] = useState(false);
  const [combos, setCombos] = useState<Combo[]>([]);
  const [showing, setShowing] = useState<number | null>(null);
  const [spinning, setSpinning] = useState(false);
  const [free, setFree] = useState<FreeRun | null>(null);
  const [banner, setBanner] = useState<Banner | null>(null);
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
  /** The intro screen, shown as the game opens unless it's been switched off. */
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
    load().catch((err: Error) => toast.error(err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
      if (won.length === 0) resolve();
      else if (won.length === 1) reels.current?.present([won[0].reel], () => setShowing(0), resolve);
      else reels.current?.present([overview(won), ...won.map((combo) => combo.reel)], (index) => setShowing(index === 0 ? null : index - 1), resolve);
    });
  }

  /** The eclipses that landed this spin fill their reels, one after another, and show their multipliers. */
  async function expand(spin: EclipseSpinPlay, round: string) {
    const fresh = spin.eclipses.filter((eclipse) => eclipse.fresh);
    const held = spin.eclipses.filter((eclipse) => !eclipse.fresh);
    setFills((current) => [...current.filter((fill) => held.some((eclipse) => eclipse.reel === fill.reel))]);
    for (const eclipse of fresh) {
      slotSound.ignite();
      setFills((current) => [...current.filter((fill) => fill.reel !== eclipse.reel), { ...eclipse, key: `${round}:${eclipse.reel}` }]);
      await wait(750);
    }
    if (fresh.length > 0) await wait(350);
  }

  /** Plays one spin of a round on the reels: lands it, fills the eclipses, shows the wins. Returns what it won, in money. */
  async function playSpin(spin: EclipseSpinPlay, stake: number, landing: Promise<void> | null, round: string, hold = 0) {
    // The reels drop a result handed to them before they've got going: a free spin, started here, spins a moment first.
    if (hold > 0) await new Promise((resolve) => setTimeout(resolve, instant ? 60 : Math.max(180, hold * pace.current)));
    reels.current?.land(spin.landed);
    await landing;
    setGrid(spin.landed);
    await expand(spin, round);
    const won = moneyOf(spin.win, stake);
    if (won > 0) {
      slotSound.win(spin.win >= BIG_WIN);
      slotSound.coins(countUpTime(won));
    }
    await Promise.race([present(spin, stake), wait(1800)]);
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
    setFills([]);
    reels.current?.clear();
    const stake = bet;
    const side = profile;
    const bought = mode === "BUY" || mode === "SUPER1" || mode === "SUPER2";
    const landing = bought ? null : (reels.current?.start() ?? null);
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
      if (!bought) {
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
        await showBanner(
          {
            title: t("{count} free spins", { count }),
            lines: [
              bought ? t("{mode} bought.", { mode: t(MODE_NAMES[mode]) }) : t("Three bonus portals!"),
              t("Every eclipse that lands fills its reel and stays until the end, with its multiplier."),
            ],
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
          const won = await playSpin(spins[index], stake, spinLanding, `${result.id}:${index}`, 450);
          freeWin = Math.round((freeWin + won) * 100) / 100;
          setFree({ at: index + 1, of: count, win: freeWin });
          await wait(won > 0 ? 400 : 250);
        }
        await showBanner(
          {
            title: round.capped ? t("Maximum win reached!") : t("Free spins over"),
            lines: [tn(count, "{count} free spin played", "{count} free spins played")],
            amount: freeWin,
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
    slotSound.click();
    if (plainGrid) changeSide(next);
    else setNextSide(next);
  };
  const changeSide = (next: EclipseProfile) => {
    setProfile(next);
    setNextSide(null);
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
  const message = free
    ? t("Free spin {at} of {of}", { at: free.at, of: free.of })
    : spinning && !lastWin
      ? t("Good luck!")
      : lastWin
        ? <CountedWin amount={lastWin.amount} instant={instant} format={(amount) => t("Win {amount}", { amount })} />
        : missed && !tooBig(special)
          ? t("No win this spin")
          : tooBig(special)
            ? featureTooBig(special)
              ? t("Too much for one round: pick a smaller bet")
              : paidCost > balance
                ? t("Balance too low for this bet")
                : t("Over your limit for one bet")
            : touch
              ? t("Tap Spin")
              : t("Tap Spin or press Space");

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
          <p className="muted report-subtitle">{t("5 reels of 5 rows, 15 lines, expanding eclipse wilds with multipliers up to 250×. Pick the Sun or the Moon.")}</p>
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
            className={`slot-cabinet is-eclipse is-${profile.toLowerCase()}${free ? " is-free" : ""}${fullScreen !== "off" ? " is-full" : ""}`}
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
            {/* No title bar: the free spins count and the full screen button float over the top of the sky; on a phone held
                sideways, where the game fills the screen, a way back to the Casino too. */}
            <div className="ecl-top">
              <Link className="slot-exit ecl-exit" href="/dashboard/casino" aria-label={t("Leave the game")}>
                ‹
              </Link>
              {free ? (
                <span className="ecl-free-count" role="status">
                  {t("Free spin {at} of {of}", { at: free.at, of: free.of })} · {formatMoney(free.win)}
                </span>
              ) : null}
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
                        aria-label={`${t(SIDE_NAMES[side])}: ${side === "SUN" ? t("Free spins more often") : t("Bigger free spins")}`}
                        title={`${t(SIDE_NAMES[side])}: ${side === "SUN" ? t("Free spins more often") : t("Bigger free spins")}`}
                      />
                    ))}
                  </div>
                </div>
                <div className="ecl-rail-buttons">
                  <button type="button" className={`ecl-rail-btn is-buy${menu === "buy" ? " is-open" : ""}`} disabled={!idle || state.closed !== null} onClick={() => setMenu((open) => (open === "buy" ? null : "buy"))} aria-expanded={menu === "buy"}>
                    {/* The button is a picture on both sides: "Buy feature, 3 options" in a gold frame (red and gold on the Sun side). */}
                    <span className="sr-only">{t("Buy feature: 3 options")}</span>
                  </button>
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
                  <div className={`casino-window ecl-window${lastWin?.big ? " is-big-win" : ""}`}>
                    {lastWin?.big && !free && !banner ? (
                      <div className="casino-big-win" role="status">
                        <span>{t("Big win!")}</span>
                        <strong>
                          <CountedWin amount={lastWin.amount} instant={instant} />
                        </strong>
                      </div>
                    ) : null}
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
                    <EclipseFills fills={fills} lit={litReels} still={instant} rows={state.game.rows} />
                    {!reelsReady && !plainGrid ? <LoadingSpinner label="Setting up the reels" /> : null}
                    {intro && !banner && !spinning ? (
                      <button type="button" className="ecl-banner ecl-intro" onClick={() => setIntro(false)}>
                        <strong>{state.game.name}</strong>
                        <span className="ecl-intro-sides">
                          <span className="is-sun">
                            <b>{t("Sun")}</b>
                            {t("Free spins more often")}
                          </span>
                          <span className="is-moon">
                            <b>{t("Moon")}</b>
                            {t("Bigger free spins")}
                          </span>
                        </span>
                        <span>{t("Eclipse wilds fill their reel with a multiplier of up to 250×. Three bonus portals give 10 free spins, where every eclipse stays to the end.")}</span>
                        <span>{t("Win up to {times}× the bet.", { times: state.game.maxWin.toLocaleString() })}</span>
                        <small>{t("Tap to continue")}</small>
                      </button>
                    ) : null}
                    {banner ? (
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
                  <button type="button" className="ecl-readout-row" onClick={() => change({ coins: !settings.coins })} aria-label={t("Switch between coins and cash")}>
                    <span>{settings.coins ? t("Credit (coins)") : t("Credit")}</span>
                    <b>{settings.coins ? coinsOf(balance).toLocaleString() : plainMoney(balance)}</b>
                  </button>
                  <div className="ecl-readout-bet">
                    <button
                      type="button"
                      className="ecl-readout-row"
                      aria-expanded={menu === "bet"}
                      aria-label={`${t("Change the bet")}: ${formatStake(paidCost)}`}
                      onClick={() => setMenu((open) => (open === "bet" ? null : "bet"))}
                      disabled={!idle}
                    >
                      <span>{settings.coins ? t("Bet (coins)") : special === "NORMAL" ? t("Bet") : t(MODE_NAMES[special])}</span>
                      <b>{settings.coins ? coinsOf(paidCost).toLocaleString() : plainStake(paidCost)}</b>
                    </button>
                      {menu === "bet" && idle ? (
                        <div className="book-auto-menu book-bet-menu ecl-pop" role="dialog" aria-label={t("Total bet")}>
                          <strong>{t("Total bet")}</strong>
                          <span className="muted">
                            {t("Bet multiplier {coins}×: a normal spin is {coins} coins of a tenth of the bet each.", { coins: coinsPerBet })}
                          </span>
                          <div className="book-auto-counts">
                            {allowedBets.map((value) => (
                              <button
                                key={value}
                                type="button"
                                className={`slot-btn${value === bet ? " is-on" : ""}`}
                                aria-pressed={value === bet}
                                disabled={value > balance}
                                onClick={() => {
                                  chooseBet(value);
                                  setMenu(null);
                                }}
                              >
                                {formatStake(value)}
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : null}
                  </div>
                  <div className={`ecl-readout-row is-win${lastWin ? " is-on" : ""}`} aria-hidden={!lastWin}>
                    <span>{t("Win")}</span>
                    <b>{lastWin ? (settings.coins ? coinsOf(lastWin.amount).toLocaleString() : plainMoney(lastWin.amount)) : "0.00"}</b>
                  </div>
                </div>
              </div>

              <div className={`ecl-bar-msg${lastWin ? " is-win" : ""}`}>
                <span className="cab-panel-text" aria-live="polite">
                  {message}
                </span>
                <div className={`casino-combos${combos.length === 0 ? " is-empty" : ""}`} role="group" aria-label={t("Your wins on this spin")}>
                  {combos.map((combo, index) => (
                    <span key={combo.key} className={`casino-combo${showing === index ? " is-showing" : ""}`} style={{ "--combo-color": combo.reel.color } as CSSProperties}>
                      <span className="casino-combo-name">{combo.line === null ? t("Free spins") : t("Line {number}", { number: combo.line })}</span>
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
                    <svg viewBox="7 7 50 50" aria-hidden="true">
                      <path d="M16 26.2A17 17 0 0 1 46.7 23.5M48 37.8A17 17 0 0 1 17.3 40.5" />
                      <polygon points="54.1 19.2 39.4 27.7 49 32" />
                      <polygon points="9.9 44.8 24.6 36.2 15 32" />
                    </svg>
                    {auto ? <b className="ecl-spin-count">{auto.left}</b> : null}
                  </button>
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
            {confirmBuy ? (
              <div className="ecl-confirm" role="dialog" aria-modal="true" aria-labelledby="ecl-confirm-title">
                <div className="ecl-confirm-card">
                  <strong id="ecl-confirm-title">{t("Buy {mode}?", { mode: t(MODE_NAMES[confirmBuy]) })}</strong>
                  <span>{buyBlurb(confirmBuy, profile, state.game, t)}</span>
                  <b>{formatMoney(costOf(state.game, profile, confirmBuy, bet))}</b>
                  <div className="ecl-confirm-buttons">
                    <button type="button" className="slot-btn" onClick={() => setConfirmBuy(null)}>
                      {t("Cancel")}
                    </button>
                    <button type="button" className="slot-btn is-on" disabled={tooBig(confirmBuy)} onClick={() => void play(confirmBuy)}>
                      {t("Yes, buy")}
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
            {sheet === "settings" ? (
              <div className="ecl-confirm" role="dialog" aria-modal="true" aria-label={t("Settings")} onMouseDown={(event) => event.target === event.currentTarget && setSheet(null)}>
                <div className="ecl-confirm-card ecl-sheet">
                  <strong>{t("Settings")}</strong>
                  <Toggle label={t("Intro screen")} note={t("Shows the game's introduction as it opens.")} on={settings.intro} onChange={(on) => change({ intro: on })} />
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

      <LastSpins help="Your newest Twin Eclipse rounds. They're also in My money, as one Twin Eclipse line for each day.">
        <History recent={recent} i18n={i18n} />
      </LastSpins>

      {rulesOpen && fullScreen === "off" ? <Rules game={state.game} bet={bet} profile={profile} onClose={() => setRulesOpen(false)} i18n={i18n} /> : null}
    </div>
  );
}

const TIME: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };

/** What a purchase gives, in a line. */
function buyBlurb(mode: EclipseMode, profile: EclipseProfile, game: EclipseState["game"], t: I18n["t"]) {
  if (mode === "BUY") return t("{count} free spins, as if three portals had landed.", { count: game.freeSpins });
  if (mode === "SUPER1") return t("{count} free spins; the first lands an eclipse with a random multiplier.", { count: game.freeSpins });
  return t("{count} free spins; the first lands an eclipse with {times}×.", { count: game.freeSpins, times: game.super2Multiplier[profile] });
}

/** The eclipses filling their reels, over the reels: a column each, its multiplier on a badge. */
function EclipseFills({ fills, lit, still, rows }: { fills: Array<EclipseFill & { key: string }>; lit: Set<number>; still: boolean; rows: number }) {
  return (
    <div className="ecl-fills" aria-hidden={fills.length === 0}>
      {fills.map((fill) => (
        <div
          key={fill.key}
          className={`ecl-fill${fill.fresh && !still ? " is-growing" : ""}${lit.has(fill.reel) ? " is-lit" : ""}`}
          style={{ "--reel": fill.reel, "--from": `${(((fill.row ?? Math.floor(rows / 2)) + 0.5) / rows) * 100}%` } as CSSProperties}
          role="img"
          aria-label={`×${fill.multiplier}`}
        >
          <span className="ecl-fill-corona" />
          <span className="ecl-fill-disc">WILD</span>
          <b className="ecl-fill-badge">×{fill.multiplier}</b>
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
  const paying: Array<EclipsePaying | "WILD"> = [...game.paying, "WILD"];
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
          <p style={{ margin: 0 }}>{t("Pick the Sun or the Moon. The pays and the normal spins are the same, and the look changes; on the Sun side free spins come more often but pay less on average, on the Moon side they come less often and pay more.")}</p>,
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
