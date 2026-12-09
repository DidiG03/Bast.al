"use client";

import { Roboto, Roboto_Condensed } from "next/font/google";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import { HouseHistory, RulesSheet, useHouseGame } from "./house-game";
import { useI18n } from "./i18n-provider";
import { slotSound } from "./slot-sounds";
import { RotatePhoneIcon, usePrefersReducedMotion } from "./use-full-screen";
import { useGameKeys } from "./use-game-keys";
import type { ClovCell, ClovLine, ClovPaying, ClovRecord, ClovRound, ClovScatter, ClovSpinResult, ClovState } from "../lib/api";
import { formatMoney } from "../lib/format";
import "./casino-clov.css";

const GAME = "5 Clover Fire";
/** The readouts' narrow lettering. */
/** The heavy, wide figures of the big-win count. */
const bigWinFont = Roboto({ subsets: ["latin"], weight: ["900"], variable: "--clov-bigwin-font", display: "swap" });
const readoutFont = Roboto_Condensed({ subsets: ["latin", "latin-ext"], weight: ["400", "700"], variable: "--clov-readout-font", display: "swap" });
const VIDEO = "/casino/clov/background.mp4";
const POSTER = "/casino/clov/poster.jpg";
const FRAME = "/casino/clov/frame.png";
const LOGO = "/casino/clov/logo.png";
const SPIN = "/casino/clov/spin.png";
/** The spin button's own art without its arrows, for the skip button. */
const SPIN_BLANK = "/casino/clov/spin-blank.png";
const AUTO = "/casino/clov/auto.png";
const MUTE = "/casino/clov/mute.png";
const SOUND = "/casino/clov/sound.png";
const BOLT = "/casino/clov/bolt.png";
const MUTED = "/casino/clov/muted.png";
const MENU = "/casino/clov/menu.png";
const BET_HISTORY_KEY = "clov-bet-history";
const LIMITS = [0, 10, 25, 50, 100, 250, 500, 1000];

/** Each symbol's picture and name. */
const SYMBOLS: Record<ClovCell, { src: string; name: string }> = {
  SEVEN: { src: "/casino/clov/symbols/seven.webp", name: "Seven" },
  BELL: { src: "/casino/clov/symbols/bell.webp", name: "Bell" },
  GRAPES: { src: "/casino/clov/symbols/grapes.webp", name: "Grapes" },
  BANANA: { src: "/casino/clov/symbols/banana.webp", name: "Banana" },
  STRAWBERRY: { src: "/casino/clov/symbols/strawberry.webp", name: "Strawberry" },
  PLUM: { src: "/casino/clov/symbols/plum.webp", name: "Plum" },
  ORANGE: { src: "/casino/clov/symbols/orange.webp", name: "Orange" },
  CHERRY: { src: "/casino/clov/symbols/cherry.webp", name: "Cherry" },
  CLOVER: { src: "/casino/clov/symbols/clover.webp", name: "Clover" },
  STAR: { src: "/casino/clov/symbols/star.webp", name: "Star" },
  BLUE_STAR: { src: "/casino/clov/symbols/star-blue.webp", name: "Blue star" },
};
const ALL: ClovCell[] = Object.keys(SYMBOLS) as ClovCell[];
/** Clips that play in place of a symbol while it is part of a win. */
const WIN_CLIPS: Partial<Record<ClovCell, string>> = {
  BANANA: "/casino/clov/wins/banana.mp4",
  CHERRY: "/casino/clov/wins/cherry.mp4",
  PLUM: "/casino/clov/wins/plum.mp4",
  CLOVER: "/casino/clov/wins/clover.mp4",
  STAR: "/casino/clov/wins/star.mp4",
  GRAPES: "/casino/clov/wins/grapes.mp4",
  SEVEN: "/casino/clov/wins/seven.mp4",
  BELL: "/casino/clov/wins/bell.mp4",
  STRAWBERRY: "/casino/clov/wins/strawberry.mp4",
  ORANGE: "/casino/clov/wins/orange.mp4",
  BLUE_STAR: "/casino/clov/wins/star-blue.mp4",
};
/**
 * The burst that turns a middle-reel symbol into a clover when the clover grows: a sheet of 19 frames,
 * one under the other, each a cell wide plus a little spill onto the reels either side. Length in ms.
 */
/** Each win clip once loaded, as an address in memory; until then the file itself plays. */
const CLIP_URLS = new Map<string, string>();
const clipLoads = new Map<string, Promise<void>>();
function clipInMemory(file: string) {
  let pending = clipLoads.get(file);
  if (!pending) {
    pending = fetch(file)
      .then((response) => (response.ok ? response.blob() : Promise.reject(new Error(String(response.status)))))
      .then((blob) => {
        CLIP_URLS.set(file, URL.createObjectURL(blob));
      })
      .catch(() => {
        // Not loaded: the file plays from its address instead, and the next visit tries again.
        clipLoads.delete(file);
      });
    clipLoads.set(file, pending);
  }
  return pending;
}
const CLOVER_BURST = "/casino/clov/wins/clover-burst.webp";
const BURST_MS = 650;
/** A win of at least this many times the bet is a big win: the amount counts up large over the reels, with coins. */
const BIG_WIN = 10;
const COIN = "/casino/clov/wins/coin.webp";
/**
 * The background music: 16 bars cut from the game's own track so the end runs straight into the start, with half a
 * second of the loop's end before it and of its start after it. Loop points in seconds (48 kHz samples).
 */
/**
 * The reels' sound, from the game's own recording with its music taken out: the start, then three beats of the
 * whirr (0.4 s in, 0.933 s long) round and round until the last reel lands. Played at the music's level, as recorded.
 */
const SPIN_SOUND = { url: "/casino/clov/spin.m4a", loop: { start: 19200 / 48000, length: 44800 / 48000 }, volume: 0.55 };
const MUSIC = { url: "/casino/clov/music.m4a", start: 24000 / 48000, length: 1602942 / 48000 };
/** How long a big win takes to count up, in ms: longer the bigger it is. */
const bigWinMs = (times: number) => Math.min(9000, 1500 + times * 700);
/** How far the burst reaches past its cell on each side, as a share of the cell's width. */
const BURST_SPILL = 97 / 442;

/** The reels sit in the frame's five clear windows (measured on frame.png, 1024 × 590). */
const FRAME_W = 1024;
const FRAME_H = 590;
const WINDOW = { left: 17, step: 200, width: 194, top: 15, height: 563 };
const REELS = 5;
const ROWS = 3;
/**
 * How a spin runs. All reels start together and run down at one speed (rows per ms), with blurred symbols.
 * Each stops in turn, left to right: `first` and `gap` are when, in ms. To stop, a reel slows over its
 * last `slow` rows, goes `over` a row past its place and settles back in `settle` ms.
 */
const TIMING = {
  normal: { first: 850, gap: 320, speed: 0.022, slow: 1.5, over: 0.12, settle: 130 },
  quick: { first: 450, gap: 70, speed: 0.022, slow: 1.5, over: 0.12, settle: 130 },
};
/** The slow-down curve. Its start is 3 times as steep as a straight line, which the run's speed matches. */
const SLOW_EASE = "cubic-bezier(0.25, 0.75, 0.5, 1)";
const SLOW_STEEP = 3;
/** The blurred picture shown while a symbol runs past. */
const blurOf = (src: string) => src.replace("/symbols/", "/symbols/blur/");
/** How long each winning line shows on its own, in ms. */
const LINE_MS = 1100;

/** A grid of cells for the reels to rest on before the first spin. */
const RESTING: ClovCell[][] = [
  ["CHERRY", "SEVEN", "PLUM"],
  ["BELL", "CLOVER", "ORANGE"],
  ["GRAPES", "STAR", "BANANA"],
  ["STRAWBERRY", "SEVEN", "CHERRY"],
  ["PLUM", "BELL", "BLUE_STAR"],
];

function limitLabel(step: number) {
  const value = LIMITS[step] ?? 0;
  return value === 0 ? "OFF" : String(value);
}

const randomCell = (reel: number): ClovCell => {
  let cell = ALL[Math.floor(Math.random() * ALL.length)];
  // Clovers only run past on reels 2–4, blue stars on 1, 3 and 5, as they land.
  if (cell === "CLOVER" && (reel === 0 || reel === 4)) cell = "CHERRY";
  if (cell === "BLUE_STAR" && (reel === 1 || reel === 3)) cell = "PLUM";
  return cell;
};

const cellOf = (reel: number, row: number) => reel * ROWS + row;
const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/** 5 Clover Fire: the clover clip is the whole background of the cabinet; the reels turn in the gold frame's windows. */
export function ClovGame() {
  const { t } = useI18n();
  const reduced = usePrefersReducedMotion();
  const g = useHouseGame<ClovState>("/casino/clov");
  const [quick, setQuick] = useState(false);
  const [heard, setHeard] = useState(true);
  const [autoOpen, setAutoOpen] = useState(false);
  const [betOpen, setBetOpen] = useState<number | null>(null);
  const [betHistory, setBetHistory] = useState<number[]>([]);
  const [rules, setRules] = useState(false);
  const [spins, setSpins] = useState(10);
  const [winLimit, setWinLimit] = useState(0);
  const [lossLimit, setLossLimit] = useState(0);

  /** What each reel shows: its strip (top to bottom), the three at rest being the last three while still. */
  const [strips, setStrips] = useState<ClovCell[][]>(() => RESTING.map((reel) => [...reel]));
  const [playing, setPlaying] = useState(false);
  const [autoLeft, setAutoLeft] = useState(0);
  /** The wins on show: cells that won, the line drawn now, and the amounts. */
  /** The win on show: its cells, every winning cell of the round, and the line or star win it is (none: all at once). */
  const [shown, setShown] = useState<{ cells: Set<number>; all: Set<number>; line: ClovLine | null; scatter: ClovScatter | null } | null>(null);
  /** The reels a clover has grown to fill this round. */
  const [grown, setGrown] = useState<number[]>([]);
  /** Middle-reel cells the clover took over this round, and whether their burst is still playing. */
  const [burst, setBurst] = useState<{ cells: Set<number>; playing: boolean } | null>(null);
  const stripNodes = useRef<Array<HTMLDivElement | null>>([]);
  /** The reels are running: the spin button becomes the skip button. */
  const [running, setRunning] = useState(false);
  /** The player asked to skip this spin: the reels stop at once, in turn. */
  const skipRef = useRef(false);
  // The music plays while the game is open (from the first tap, if the browser holds it back) and stops on leaving.
  useEffect(() => {
    slotSound.startMusic(MUSIC.url, MUSIC.length, MUSIC.start);
    slotSound.preload(SPIN_SOUND.url);
    return () => slotSound.stopMusic();
  }, []);

  /** The big win on show: its amount, and whether it is still counting. */
  const [bigWin, setBigWin] = useState<{ amount: number; ms: number; counting: boolean } | null>(null);
  /** Ends the count at once (the skip button, or a new spin). */
  const bigWinDone = useRef<(() => void) | null>(null);
  /** Each running reel's animation and when its slow-down starts, in ms, for the skip. */
  const reelRuns = useRef<Array<{ animation: Animation; slowAt: number }>>([]);
  /**
   * Skips to the end of the spin: each reel still running jumps to just before its slow-down and then
   * slows, overshoots and settles as usual, a beat after the reel to its left.
   */
  const skipReels = useCallback(() => {
    reelRuns.current.forEach(({ animation, slowAt }, order) => {
      if (animation.playState !== "running") return;
      // A little further back for each reel to the right, so they still stop left to right.
      const to = slowAt - 30 - order * 30;
      if ((animation.currentTime as number | null ?? 0) < to) animation.currentTime = to;
    });
  }, []);
  const showToken = useRef(0);
  /** A spin is under way (set the moment it starts, unlike `playing`, which waits for a render). */
  const playLock = useRef(false);
  const autoStart = useRef<{ balance: number } | null>(null);
  const quickRef = useRef(quick);
  quickRef.current = quick;

  useGameKeys(autoOpen || rules || betOpen !== null);

  // The reels rest on the last round's grid, if there is one.
  const restedOn = useRef(false);
  useEffect(() => {
    if (restedOn.current || !g.state) return;
    restedOn.current = true;
    const last = g.state.recent[0]?.round?.grid;
    if (last && last.length === REELS) setStrips(last.map((reel) => [...reel]));
  }, [g.state]);

  /** Stops showing wins (a new spin, or the page going). */
  const clearWins = useCallback(() => {
    showToken.current += 1;
    setShown(null);
    setBigWin(null);
  }, []);

  /**
   * Plays the wins: every winning cell at once, then each line and star win in turn, over and over until the
   * next spin. The win on show is bright with its line and amount; the round's other winners stay lit but dim.
   */
  const showWins = useCallback((round: ClovRound) => {
    const token = ++showToken.current;
    const cellsOf = (one: { line: ClovLine | null; scatter: ClovScatter | null }) => {
      const cells = new Set<number>();
      if (one.line) for (let reel = 0; reel < one.line.count; reel++) cells.add(cellOf(reel, g.state?.game.lineShapes[one.line.line][reel] ?? 1));
      if (one.scatter) one.scatter.cells.forEach((cell) => cells.add(cell));
      return cells;
    };
    const each: Array<{ line: ClovLine | null; scatter: ClovScatter | null }> = [
      ...round.lines.map((line) => ({ line, scatter: null })),
      ...round.scatters.map((scatter) => ({ line: null, scatter })),
    ];
    const all = new Set<number>();
    each.forEach((one) => cellsOf(one).forEach((cell) => all.add(cell)));
    if (each.length === 1) {
      setShown({ cells: all, all, ...each[0] });
      return;
    }
    setShown({ cells: all, all, line: null, scatter: null });
    void (async () => {
      await wait(LINE_MS);
      while (showToken.current === token) {
        for (const one of each) {
          if (showToken.current !== token) return;
          setShown({ cells: cellsOf(one), all, ...one });
          await wait(LINE_MS);
        }
      }
    })();
  }, [g.state?.game.lineShapes]);

  /** Spins the reels to the round's landed grid: each reel runs down through random symbols and stops in turn. */
  const spinTo = useCallback(
    async (landed: ClovCell[][]) => {
      const timing = quickRef.current ? TIMING.quick : TIMING.normal;
      const plans = landed.map((_, reel) => {
        const stop = timing.first + reel * timing.gap;
        const slowMs = (SLOW_STEEP * (timing.slow + timing.over)) / timing.speed;
        const runMs = Math.max(60, stop - slowMs - timing.settle);
        // Enough symbols to run at the set speed until the slow-down starts.
        const count = Math.max(2, Math.round(timing.speed * runMs + timing.slow - ROWS));
        return { stop, slowMs, runMs, count };
      });
      const next = landed.map((target, reel) => {
        const now = strips[reel].slice(-ROWS);
        const run = Array.from({ length: plans[reel].count }, () => randomCell(reel));
        // Top to bottom: where it stops, what runs past, where it was. The strip moves down from the old three to the new.
        return [...target, ...run, ...now];
      });
      setStrips(next);
      setRunning(true);
      // Let the new strips render at their start (showing the old three), then run them.
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const stopSpinSound = slotSound.startSample(SPIN_SOUND.url, SPIN_SOUND.volume, SPIN_SOUND.loop);
      reelRuns.current = [];
      const runs = next.map((strip, reel) => {
        const node = stripNodes.current[reel];
        const plan = plans[reel];
        if (reduced || !node || typeof node.animate !== "function") return wait(reduced ? 1 : plan.stop);
        // Rows from the rest place, as a share of the strip: negative is further up.
        const at = (rows: number) => `translateY(${(rows / strip.length) * 100}%)`;
        const animation = node.animate(
          [
            { transform: at(-(strip.length - ROWS)), easing: "linear" },
            { transform: at(-timing.slow), offset: plan.runMs / plan.stop, easing: SLOW_EASE },
            { transform: at(timing.over), offset: (plan.runMs + plan.slowMs) / plan.stop, easing: "ease-in-out" },
            { transform: at(0) },
          ],
          { duration: plan.stop, fill: "forwards" },
        );
        reelRuns.current[reel] = { animation, slowAt: plan.runMs };
        return animation.finished.then(() => {
          slotSound.reelStop(reel);
          if (landed[reel].some((cell) => cell === "STAR" || cell === "BLUE_STAR")) slotSound.star(reel);
        });
      });
      // Skipped before the reels had started: stop them straight away.
      if (skipRef.current) skipReels();
      try {
        await Promise.all(runs);
      } finally {
        // Whatever happens, the whirr stops and the spin button comes back.
        reelRuns.current = [];
        setRunning(false);
        stopSpinSound();
      }
      // At rest: each reel is just its three, with no transform left over. The three go in first, in this same
      // frame, and only then do the finished animations come off: the other way round, for one frame the long strips
      // sat back where they started and the last spin's symbols flashed up.
      flushSync(() => setStrips(landed.map((reel) => [...reel])));
      stripNodes.current.forEach((node) => node?.getAnimations().forEach((animation) => animation.cancel()));
    },
    [strips, reduced, skipReels],
  );

  /** One spin, start to finish; play() runs it, once at a time. */
  const playRound = useCallback(async () => {
    if (!g.state) return false;
    slotSound.unlock();
    clearWins();
    setGrown([]);
    setBurst(null);
    skipRef.current = false;
    // The skip button shows at once; pressed before the result is in, the reels stop as soon as they start.
    setRunning(true);
    setPlaying(true);
    const stake = g.stake;
    g.setBalance((balance) => balance - stake);
    const result = await g.send<ClovSpinResult>("spin", { bet: stake });
    if (!result) {
      g.setBalance((balance) => balance + stake);
      setRunning(false);
      setPlaying(false);
      return false;
    }
    const round = result.round;
    await spinTo(round.landed);
    if (round.grown.length > 0) {
      // Each clover grows to fill its reel, bursting over the symbols it takes.
      slotSound.freeSpinsWon();
      const taken = new Set<number>();
      round.grown.forEach((reel) => round.landed[reel].forEach((cell, row) => cell !== "CLOVER" && taken.add(cellOf(reel, row))));
      setGrown(round.grown);
      if (!reduced && taken.size > 0) setBurst({ cells: taken, playing: true });
      setStrips((current) => current.map((reel, r) => (round.grown.includes(r) ? round.grid[r] : reel)));
      if (!reduced && taken.size > 0) {
        await wait(BURST_MS);
        setBurst({ cells: taken, playing: false });
      }
      await wait(quickRef.current ? 250 : 450);
    }
    g.setBalance(result.balance);
    g.tally(result.cost, result.win);
    g.setState((current) =>
      current
        ? {
            ...current,
            balance: result.balance,
            recent: [{ id: result.id, bet: result.cost, win: result.win, createdAt: new Date().toISOString(), round: { game: "clov" as const, win: round.win } }, ...current.recent].slice(0, 20),
          }
        : current,
    );
    if (result.win > 0) {
      slotSound.win(round.win >= 10);
      showWins(round);
      if (round.win >= BIG_WIN && !reduced) {
        // A big win: count it up over the reels while coins fly, the skip button ending it early.
        const ms = bigWinMs(round.win);
        slotSound.coins(Math.min(ms, 9000));
        setRunning(true);
        setBigWin({ amount: result.win, ms, counting: true });
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(() => resolve(), ms);
          bigWinDone.current = () => {
            window.clearTimeout(timer);
            resolve();
          };
        });
        bigWinDone.current = null;
        setBigWin((current) => (current ? { ...current, counting: false } : current));
        setRunning(false);
      } else {
        slotSound.coins(Math.min(2400, 500 + round.win * 120));
      }
    }
    setPlaying(false);
    return result;
  }, [g, clearWins, spinTo, showWins, reduced]);

  const play = useCallback(async () => {
    // The lock is set at once, not on the next render: two taps in the same instant start one spin, not two.
    if (playLock.current || playing || !g.state || g.stakeProblem || g.state.closed) return false;
    playLock.current = true;
    try {
      return await playRound();
    } finally {
      playLock.current = false;
      bigWinDone.current = null;
      setRunning(false);
      setPlaying(false);
    }
  }, [playing, g, playRound]);

  // Autoplay: the next spin a moment after the last, until the count runs out or a limit is reached.
  useEffect(() => {
    if (autoLeft <= 0 || playing || !g.state) return;
    if (g.stakeProblem || g.state.closed) {
      setAutoLeft(0);
      return;
    }
    const timer = window.setTimeout(
      () => {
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
      },
      shown ? (quickRef.current ? 700 : 1400) : 250,
    );
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLeft, playing]);

  // Autoplay stops when the page is hidden: nobody is watching.
  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && setAutoLeft(0);
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, []);

  useEffect(() => () => clearWins(), [clearWins]);

  // Load the blurred pictures up front, so the first spin doesn't show gaps.
  useEffect(() => {
    ALL.forEach((cell) => {
      const image = new Image();
      image.src = blurOf(SYMBOLS[cell].src);
      image.decode().catch(() => {});
    });
    // The win clips are loaded once and kept in memory: a <video> asks the server again each time it appears
    // otherwise, so a phone would fetch the same clip over and over and wins would start on a blank tile.
    Object.values(WIN_CLIPS).forEach((clip) => void clipInMemory(clip));
    void fetch(COIN).catch(() => {});
    const sheet = new Image();
    sheet.src = CLOVER_BURST;
    sheet.decode().catch(() => {});
  }, []);

  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(BET_HISTORY_KEY) ?? "[]");
      if (Array.isArray(saved)) setBetHistory(saved.filter((value): value is number => typeof value === "number").slice(0, 2));
    } catch {}
  }, []);

  useEffect(() => {
    if (betOpen === null) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setBetOpen(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [betOpen]);

  const state = g.state;
  const allowed = state ? state.game.bets.filter((value) => value <= state.tableMax) : [];
  const betIndex = allowed.indexOf(g.stake);
  const canChange = !playing && autoLeft === 0;
  const draftIndex = betOpen === null ? -1 : allowed.indexOf(betOpen);
  const stepDraft = (by: number) => {
    const next = allowed[draftIndex + by];
    if (next === undefined) return;
    slotSound.unlock();
    slotSound.click();
    setBetOpen(next);
  };
  const openBet = () => {
    slotSound.unlock();
    slotSound.click();
    setBetOpen(betIndex >= 0 ? g.stake : (allowed[0] ?? g.stake));
  };
  const confirmBet = () => {
    if (betOpen === null) return;
    slotSound.click();
    if (betOpen !== g.stake) {
      clearWins();
      g.setStake(betOpen);
    }
    const history = [betOpen, ...betHistory.filter((value) => value !== betOpen)].slice(0, 2);
    setBetHistory(history);
    try {
      localStorage.setItem(BET_HISTORY_KEY, JSON.stringify(history));
    } catch {}
    setBetOpen(null);
  };
  const rowY = (row: number) => WINDOW.top + (WINDOW.height / ROWS) * (row + 0.5);
  /** A line's path through its cells, run out to both edges of the reels. */
  const linePoints = (line: number) => {
    const shape = state?.game.lineShapes[line] ?? [];
    if (shape.length === 0) return "";
    const right = WINDOW.left + (REELS - 1) * WINDOW.step + WINDOW.width;
    const points = shape.map((row, reel) => `${WINDOW.left + reel * WINDOW.step + WINDOW.width / 2},${rowY(row)}`);
    return [`${WINDOW.left},${rowY(shape[0])}`, ...points, `${right},${rowY(shape[shape.length - 1])}`].join(" ");
  };
  /** Where the win on show writes its amount: the last cell of its line, or its last star. */
  const amountAt = (() => {
    if (!shown) return null;
    const amount = shown.line ? shown.line.win * g.stake : shown.scatter ? shown.scatter.win * g.stake : null;
    if (amount === null) return null;
    let reel: number;
    let row: number;
    if (shown.line) {
      reel = shown.line.count - 1;
      row = state?.game.lineShapes[shown.line.line][reel] ?? 1;
    } else {
      const last = Math.max(...(shown.scatter?.cells ?? [0]));
      reel = Math.floor(last / ROWS);
      row = last % ROWS;
    }
    return {
      text: amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      left: `${((WINDOW.left + reel * WINDOW.step + WINDOW.width / 2) / FRAME_W) * 100}%`,
      top: `${(rowY(row) / FRAME_H) * 100}%`,
    };
  })();
  // Wins show on the reels themselves, and a stake that can't be played just leaves spin off: the bar only says when
  // the table is closed.
  const message = state?.closed ?? "";

  return (
    <div className="stack casino-page">
      <div className="page-title-row">
        <div>
          <h1 style={{ margin: 0 }}>{GAME}</h1>
        </div>
      </div>
      {/* A phone held upright sees only this: the game plays sideways. */}
      <div className="slot-rotate clov-rotate" role="status">
        <RotatePhoneIcon />
        <strong>{t("Turn your phone sideways to play")}</strong>
        <span className="muted">{t("{name} plays with the phone held sideways. Turn it and the game opens.", { name: GAME })}</span>
      </div>
      <section className={`clov-cabinet ${readoutFont.variable} ${bigWinFont.variable}`} aria-label={GAME}>
        <div className={`clov-screen${autoOpen ? " is-auto" : ""}${betOpen !== null ? " is-auto is-staking" : ""}`}>
          {reduced ? null : (
            <video
              className="clov-bg"
              src={VIDEO}
              poster={POSTER}
              autoPlay
              loop
              muted
              playsInline
              preload="auto"
              disablePictureInPicture
              aria-hidden="true"
            />
          )}
          <div className={`clov-reels${shown ? " is-showing" : ""}`}>
            <span className="clov-reels-fill" />
            {shown?.line ? (
              <svg className="clov-line" viewBox={`0 0 ${FRAME_W} ${FRAME_H}`} preserveAspectRatio="none" aria-hidden="true">
                {/* Under the symbols, so winning tiles cover it. A gold rod: dark edge, gold body, a lighter core and a bright highlight down the middle. */}
                <polyline className="clov-line-edge" points={linePoints(shown.line.line)} />
                <polyline className="clov-line-body" points={linePoints(shown.line.line)} />
                <polyline className="clov-line-core" points={linePoints(shown.line.line)} />
                <polyline className="clov-line-shine" points={linePoints(shown.line.line)} />
              </svg>
            ) : null}
            <div className="clov-reel-set" role="img" aria-label={strips.map((reel) => reel.slice(-ROWS).map((cell) => t(SYMBOLS[cell].name)).join(", ")).join("; ")}>
              {strips.map((strip, reel) => (
                <div
                  key={reel}
                  className="clov-reel"
                  style={{
                    left: `${((WINDOW.left + reel * WINDOW.step) / FRAME_W) * 100}%`,
                    top: `${(WINDOW.top / FRAME_H) * 100}%`,
                    width: `${(WINDOW.width / FRAME_W) * 100}%`,
                    height: `${(WINDOW.height / FRAME_H) * 100}%`,
                  }}
                >
                  <div
                    className="clov-strip"
                    ref={(node) => {
                      stripNodes.current[reel] = node;
                    }}
                    style={{ height: `${(strip.length / ROWS) * 100}%`, transform: strip.length > ROWS ? `translateY(${-((strip.length - ROWS) / strip.length) * 100}%)` : undefined }}
                  >
                    {strip.map((cell, index) => {
                      const row = index - (strip.length - ROWS);
                      const atRest = strip.length === ROWS;
                      // The symbols running past are blurred; the old three and the new three are sharp.
                      const blurred = !atRest && index >= ROWS && index < strip.length - ROWS;
                      const cellId = cellOf(reel, index);
                      const won = atRest && shown?.cells.has(cellId);
                      // A winner from another line while one line is on show: still lit, but dim.
                      const other = atRest && !won && shown?.all.has(cellId);
                      const dim = atRest && shown && !shown.cells.has(cellId) && !other;
                      const bursting = atRest && burst?.playing && burst.cells.has(cellId);
                      const burstDone = atRest && burst && !burst.playing && burst.cells.has(cellId);
                      const clipFile = !bursting && (won || other) && !reduced ? WIN_CLIPS[cell] : undefined;
                      const clip = clipFile ? (CLIP_URLS.get(clipFile) ?? clipFile) : undefined;
                      return (
                        <span key={index} className={`clov-cell${won ? " is-win" : ""}${clip ? " has-clip" : ""}${bursting ? " is-bursting" : ""}${dim ? " is-dim" : ""}${other ? " is-other" : ""}${cell === "CLOVER" && grown.includes(reel) && !bursting && !burstDone ? " is-grow" : ""}${cell === "STAR" || cell === "BLUE_STAR" ? " is-star" : ""}`} data-row={row}>
                          {clip ? (
                            <video className="clov-cell-clip" src={clip} poster={SYMBOLS[cell].src} autoPlay muted loop playsInline aria-hidden="true" />
                          ) : (
                            // eslint-disable-next-line @next/next/no-img-element -- a symbol's own picture, sized to its cell
                            <img src={blurred ? blurOf(SYMBOLS[cell].src) : SYMBOLS[cell].src} alt="" draggable={false} />
                          )}
                        </span>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element -- the reel frame, already the size it is drawn at */}
            <img className="clov-frame" src={FRAME} alt="" />
            {burst?.playing
              ? Array.from(burst.cells).map((id) => {
                  const reel = Math.floor(id / ROWS);
                  const row = id % ROWS;
                  const cellH = WINDOW.height / ROWS;
                  const left = WINDOW.left + reel * WINDOW.step - WINDOW.width * BURST_SPILL;
                  return (
                    <span
                      key={id}
                      className="clov-burst"
                      aria-hidden="true"
                      style={{
                        left: `${(left / FRAME_W) * 100}%`,
                        top: `${((WINDOW.top + row * cellH) / FRAME_H) * 100}%`,
                        width: `${((WINDOW.width * (1 + 2 * BURST_SPILL)) / FRAME_W) * 100}%`,
                        height: `${(cellH / FRAME_H) * 100}%`,
                        backgroundImage: `url(${CLOVER_BURST})`,
                      }}
                    />
                  );
                })
              : null}
            {bigWin ? <BigWin key={bigWin.amount + ":" + bigWin.ms} amount={bigWin.amount} ms={bigWin.ms} counting={bigWin.counting} /> : null}
            {amountAt && !bigWin ? (
              <span className="clov-amount" style={{ left: amountAt.left, top: amountAt.top }} aria-hidden="true">
                <span className="clov-amount-back">{amountAt.text}</span>
                <span className="clov-amount-front">{amountAt.text}</span>
              </span>
            ) : null}
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- the game logo, drawn at the size it sits above the reels */}
          <img className="clov-logo" src={LOGO} alt="5 Clover Fire" />
          <header className="clov-top">
            <Link className="clov-exit" href="/dashboard/casino" aria-label={t("Leave the game")}>
              ‹
            </Link>
            {/* No title inside the game; this keeps the tools on the right. */}
            <span aria-hidden="true" />
            <div className="clov-tools">
              <button
                type="button"
                className="clov-tool"
                aria-pressed={quick}
                aria-label={quick ? t("Quick play on") : t("Quick play")}
                onClick={() => setQuick((on) => !on)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- the quick-play icon, cut from the game's own art */}
                <img src={quick ? BOLT : MUTE} alt="" />
              </button>
              <button
                type="button"
                className="clov-tool"
                aria-pressed={!heard}
                aria-label={heard ? t("Sound on") : t("Sound off")}
                onClick={() => {
                  const next = !heard;
                  slotSound.setOn(next);
                  if (next) slotSound.click();
                  setHeard(next);
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- the sound icon, cut from the game's own art */}
                <img src={heard ? SOUND : MUTED} alt="" />
              </button>
              <button type="button" className="clov-tool" aria-label={t("Pays and rules")} onClick={() => setRules(true)}>
                {/* eslint-disable-next-line @next/next/no-img-element -- the menu icon, cut from the game's own art */}
                <img src={MENU} alt="" />
              </button>
            </div>
          </header>
          <div className="clov-bar">
            <div className="clov-readout">
              <span>{t("Balance")}</span>
              <strong>{formatMoney(g.balance)}</strong>
            </div>
            <button
              type="button"
              className="clov-readout is-bet"
              onClick={openBet}
              disabled={!canChange || !state || allowed.length === 0}
              aria-haspopup="dialog"
              aria-expanded={betOpen !== null}
            >
              <span>{t("Bet")}</span>
              <strong>{formatMoney(g.stake)}</strong>
            </button>
            <p className="clov-message" aria-live="polite">
              {message}
            </p>
          </div>
          <div className="clov-controls">
            <button
              type="button"
              className={`clov-auto${autoLeft > 0 ? " is-on" : ""}`}
              aria-label={autoLeft > 0 ? t("Stop {count}", { count: autoLeft }) : t("Auto")}
              aria-expanded={autoOpen}
              aria-controls="clov-autoplay"
              disabled={!state || Boolean(state.closed) || (autoLeft === 0 && (playing || Boolean(g.stakeProblem)))}
              onClick={() => {
                slotSound.unlock();
                slotSound.click();
                if (autoLeft > 0) setAutoLeft(0);
                else setAutoOpen(true);
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- the autoplay button art */}
              <img src={AUTO} alt="" />
              {autoLeft > 0 ? <span className="clov-auto-count">{autoLeft}</span> : null}
            </button>
            {running ? (
              <button
                type="button"
                className="clov-spin clov-skip"
                data-key="Space Enter"
                aria-label={t("Stop the reels")}
                onClick={() => {
                  if (skipRef.current && !bigWinDone.current) return;
                  skipRef.current = true;
                  slotSound.click();
                  if (bigWinDone.current) {
                    bigWinDone.current();
                    return;
                  }
                  skipReels();
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- the spin button art, without its arrows */}
                <img src={SPIN_BLANK} alt="" />
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M6.2 5.6v12.8c0 .9 1 1.4 1.7.9l8.6-6.4c.6-.4.6-1.3 0-1.8L7.9 4.7c-.7-.5-1.7 0-1.7.9Z" fill="currentColor" />
                  <rect x="17.2" y="4.6" width="2.6" height="14.8" rx="1.3" fill="currentColor" />
                </svg>
              </button>
            ) : (
              <button
                type="button"
                className={`clov-spin${playing ? " is-playing" : ""}`}
                data-key="Space Enter"
                aria-label={t("Spin")}
                disabled={!state || playing || autoLeft > 0 || Boolean(g.stakeProblem) || Boolean(state.closed)}
                onClick={() => void play()}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- the spin button art */}
                <img src={SPIN} alt="" />
              </button>
            )}
          </div>
          {betOpen !== null ? (
            <div className="clov-stake" role="dialog" aria-modal="true" aria-label={t("Stake")}>
              <div className="clov-autoplay-shade" />
              <div className="clov-stake-panel">
                <section className="clov-stake-card clov-stake-history">
                  <p className="clov-stake-heading">
                    <svg viewBox="0 0 40 28" aria-hidden="true">
                      <path d="M2 8v18h30" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                      <rect x="8" y="2" width="30" height="20" rx="3" fill="none" stroke="currentColor" strokeWidth="3" />
                      <circle cx="23" cy="12" r="4.5" fill="currentColor" />
                    </svg>
                    {t("Bet history")}
                  </p>
                  <p className="clov-stake-note">{t("Your last 2 confirmed bets show here.")}</p>
                  {betHistory.length > 0 ? (
                    <div className="clov-stake-pair">
                      {betHistory.map((value) => (
                        <button
                          key={value}
                          type="button"
                          className={value === betOpen ? "clov-stake-pill is-on" : "clov-stake-pill"}
                          disabled={!allowed.includes(value)}
                          onClick={() => {
                            slotSound.click();
                            setBetOpen(value);
                          }}
                        >
                          {formatMoney(value)}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </section>
                <section
                  className="clov-stake-card clov-stake-step"
                  style={{ "--clov-fill": `${allowed.length > 0 ? ((Math.max(draftIndex, 0) + 1) / allowed.length) * 100 : 0}%` } as CSSProperties}
                >
                  <button type="button" className="clov-stake-round" onClick={() => stepDraft(-1)} disabled={draftIndex <= 0} aria-label={t("Lower the stake")}>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M5 12h14" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
                    </svg>
                  </button>
                  <div className="clov-stake-amount">
                    <span>{t("Stake")}</span>
                    <strong>{formatMoney(betOpen)}</strong>
                  </div>
                  <button
                    type="button"
                    className="clov-stake-round"
                    onClick={() => stepDraft(1)}
                    disabled={draftIndex < 0 || draftIndex >= allowed.length - 1}
                    aria-label={t("Raise the stake")}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M5 12h14M12 5v14" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
                    </svg>
                  </button>
                </section>
                <div className="clov-stake-pair clov-stake-actions">
                  <button type="button" className="clov-stake-pill is-confirm" onClick={confirmBet}>
                    {t("Confirm")}
                  </button>
                  <button type="button" className="clov-stake-pill" onClick={() => setBetOpen(null)}>
                    {t("Cancel")}
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {autoOpen ? (
            <div className="clov-autoplay" id="clov-autoplay" role="dialog" aria-modal="true" aria-label="AUTO">
              <div className="clov-autoplay-shade" />
              <div className="clov-autoplay-panel">
                <p className="clov-autoplay-title">AUTO</p>
                <label className="clov-autoplay-row">
                  <span>SPINS</span>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={10}
                    value={spins}
                    aria-valuetext={String(spins)}
                    onChange={(event) => setSpins(Number(event.target.value))}
                  />
                  <span className="clov-autoplay-value">{spins}</span>
                </label>
                <label className="clov-autoplay-row">
                  <span>WIN LIMIT</span>
                  <input
                    type="range"
                    min={0}
                    max={LIMITS.length - 1}
                    step={1}
                    value={winLimit}
                    aria-valuetext={limitLabel(winLimit)}
                    onChange={(event) => setWinLimit(Number(event.target.value))}
                  />
                  <span className="clov-autoplay-value">{limitLabel(winLimit)}</span>
                </label>
                <label className="clov-autoplay-row">
                  <span>LOSS LIMIT</span>
                  <input
                    type="range"
                    min={0}
                    max={LIMITS.length - 1}
                    step={1}
                    value={lossLimit}
                    aria-valuetext={limitLabel(lossLimit)}
                    onChange={(event) => setLossLimit(Number(event.target.value))}
                  />
                  <span className="clov-autoplay-value">{limitLabel(lossLimit)}</span>
                </label>
                <div className="clov-autoplay-actions">
                  <button
                    type="button"
                    className="clov-autoplay-start"
                    onClick={() => {
                      slotSound.unlock();
                      slotSound.click();
                      autoStart.current = { balance: g.balance };
                      setAutoOpen(false);
                      setAutoLeft(spins);
                    }}
                  >
                    START
                  </button>
                  <button type="button" className="clov-autoplay-close" onClick={() => setAutoOpen(false)}>
                    CLOSE
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </section>
      {state ? (
        <HouseHistory<ClovRecord>
          title={t("Last spins")}
          help={t("Your newest 5 Clover Fire spins. They're also in My money, as one 5 Clover Fire line for each day.")}
          empty="No spins yet."
          rows={state.recent}
          describe={(round) => ({
            head: round && round.win > 0 ? t("{times}× the bet", { times: Math.round(round.win * 100) / 100 }) : t("No win"),
            detail: t("Paid spin"),
          })}
        />
      ) : null}
      {rules && state ? (
        <RulesSheet onClose={() => setRules(false)}>
          <ClovRules state={state} stake={g.stake} />
        </RulesSheet>
      ) : null}
    </div>
  );
}

/**
 * A big win: the amount counts up from nothing in large gold figures across the bottom of the reels while
 * coins spring up and tumble down. When the count is cut short it jumps to the full amount and the coins stop.
 */
function BigWin({ amount, ms, counting }: { amount: number; ms: number; counting: boolean }) {
  const backRef = useRef<HTMLSpanElement>(null);
  const frontRef = useRef<HTMLSpanElement>(null);
  const coinsRef = useRef<HTMLSpanElement>(null);
  const format = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  useEffect(() => {
    const write = (value: number) => {
      const text = format(value);
      if (backRef.current) backRef.current.textContent = text;
      if (frontRef.current) frontRef.current.textContent = text;
    };
    if (!counting) {
      write(amount);
      return;
    }
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      write(amount * t);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [amount, ms, counting]);

  // Coins, as in the game's recording: a narrow fountain around the middle reel. Each coin springs up from
  // the bottom of the reels to about the middle row, tumbling, then falls down through the amount and out of
  // sight; then it goes again from a new spot, for as long as the count runs.
  useEffect(() => {
    const host = coinsRef.current;
    if (!host || !counting) return;
    const { width, height } = host.getBoundingClientRect();
    const live = new Set<Animation>();
    let stopped = false;
    const between = (low: number, high: number) => low + Math.random() * (high - low);
    const launch = (coin: HTMLElement, delay: number) => {
      if (stopped) return;
      const face = coin.firstElementChild as HTMLElement;
      const x0 = width * between(0.42, 0.58);
      const x1 = x0 + width * between(-0.17, 0.17);
      const y0 = height * between(0.9, 1);
      const top = height * between(0.46, 0.64);
      const y1 = height * 1.32;
      // A parabola through the start, its top and the end; `peak` is when it reaches the top.
      const peak = 1 / (1 + Math.sqrt((y1 - top) / (y0 - top)));
      const bend = (y0 - top) / (peak * peak);
      const spin = between(-40, 40);
      const frames = Array.from({ length: 13 }, (_, i) => {
        const p = i / 12;
        const x = x0 + (x1 - x0) * p;
        const y = top + bend * (p - peak) ** 2;
        return {
          transform: `translate(${x}px, ${y}px) rotate(${spin * p}deg) scale(${0.85 + 0.25 * Math.sin(Math.PI * p)})`,
          opacity: p < 0.06 ? p / 0.06 : p > 0.88 ? (1 - p) / 0.12 : 1,
        };
      });
      const flight = coin.animate(frames, { duration: between(1250, 1700), delay, easing: "linear", fill: "both" });
      // The tumble: around a tilted axis, so the coin shows its face, its edge and its back.
      const axis = `${between(0.3, 1).toFixed(2)}, ${between(-0.6, 0.6).toFixed(2)}, 0`;
      const turn = face.animate([{ transform: `rotate3d(${axis}, 0deg)` }, { transform: `rotate3d(${axis}, 360deg)` }], {
        duration: between(450, 800),
        iterations: Infinity,
      });
      live.add(flight).add(turn);
      flight.onfinish = () => {
        live.delete(flight);
        turn.cancel();
        live.delete(turn);
        launch(coin, between(0, 250));
      };
    };
    Array.from(host.children).forEach((node, index) => launch(node as HTMLElement, index * 75));
    return () => {
      stopped = true;
      live.forEach((animation) => animation.cancel());
    };
  }, [counting]);

  return (
    <div className="clov-bigwin" role="status" aria-label={format(amount)}>
      <span className="clov-bigwin-coins" ref={coinsRef} aria-hidden="true">
        {counting
          ? Array.from({ length: 11 }, (_, index) => (
              <span key={index} className="clov-bigwin-coin">
                {/* eslint-disable-next-line @next/next/no-img-element -- a coin, drawn at a few dozen pixels */}
                <img src={COIN} alt="" />
              </span>
            ))
          : null}
      </span>
      <span className="clov-bigwin-amount">
        <span className="clov-bigwin-back" ref={backRef} aria-hidden="true" />
        {/* Written straight from the count, not through React, so it can change every frame. */}
        <span className="clov-bigwin-front" ref={frontRef} aria-hidden="true" />
      </span>
    </div>
  );
}

/** The paytable at the bet chosen, and the rules. */
function ClovRules({ state, stake }: { state: ClovState; stake: number }) {
  const { t } = useI18n();
  const game = state.game;
  const pays = (symbol: ClovPaying) =>
    game.linePays[symbol]
      .map((times, i) => (times > 0 ? `${i + 2}× ${formatMoney(times * stake)}` : null))
      .filter(Boolean)
      .reverse()
      .join(" · ");
  return (
    <div className="clov-rules">
      <p>{t("5 reels, 3 rows and 5 fixed lines: 1 the middle row, 2 the top, 3 the bottom, 4 the V and 5 the upside-down V. A line pays for 3, 4 or 5 of a symbol in a row from the leftmost reel (the seven for 2 as well). Pays here are at your bet of {amount}.", { amount: formatMoney(stake) })}</p>
      <ul className="clov-paytable">
        {game.paying.map((symbol) => (
          <li key={symbol}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a symbol's picture in the paytable */}
            <img src={SYMBOLS[symbol].src} alt={t(SYMBOLS[symbol].name)} />
            <span>{pays(symbol)}</span>
          </li>
        ))}
      </ul>
      <ul className="clov-paytable is-special">
        <li>
          {/* eslint-disable-next-line @next/next/no-img-element -- the wild's picture */}
          <img src={SYMBOLS.CLOVER.src} alt={t("Clover")} />
          <span>{t("The clover is an expanding wild: it lands on reels 2, 3 and 4, grows to fill its whole reel, and stands in for every symbol but the stars.")}</span>
        </li>
        <li>
          {/* eslint-disable-next-line @next/next/no-img-element -- the gold star's picture */}
          <img src={SYMBOLS.STAR.src} alt={t("Star")} />
          <span>
            {t("Gold stars pay anywhere: {list}.", {
              list: (["5", "4", "3"] as const).map((count) => `${count}× ${formatMoney(game.starPays[count] * stake)}`).join(" · "),
            })}
          </span>
        </li>
        <li>
          {/* eslint-disable-next-line @next/next/no-img-element -- the blue star's picture */}
          <img src={SYMBOLS.BLUE_STAR.src} alt={t("Blue star")} />
          <span>{t("Blue stars land on reels 1, 3 and 5 and pay anywhere on them: all three pay {amount}.", { amount: formatMoney(game.blueStarPay * stake) })}</span>
        </li>
      </ul>
      <p className="muted">{t("Line and star wins add up. The game pays back {rate}% of what's bet on average, over a very large number of spins.", { rate: game.payoutRate })}</p>
    </div>
  );
}
