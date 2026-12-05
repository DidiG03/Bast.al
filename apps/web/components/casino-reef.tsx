"use client";

import { useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { useHallLayout } from "./book-temple";
import { LastSpins } from "./casino-last-spins";
import { CountedWin, countUpTime, overview } from "./casino-slot";
import { useI18n, type I18n } from "./i18n-provider";
import { LoadingSpinner, PageLoading } from "./loading-spinner";
import { useChipBalance } from "./balance-chip";
import { useDismiss } from "./use-dismiss";
import { useRealtime } from "./realtime-provider";
import { drawReefSymbol, loadReefPictures, prepareReefImages, reefSymbolImage } from "./reef-symbols";
import { SlotReels, type ReelWin, type SlotReelsHandle } from "./slot-reels";
import { slotSound } from "./slot-sounds";
import { useToast } from "./toaster";
import { FullScreenIcon, RotatePhoneIcon, useFullScreen, usePrefersReducedMotion } from "./use-full-screen";
import { useGameKeys } from "./use-game-keys";
import { apiFetch, type ReefRecord, type HouseRecent, type ReefSpinPlay, type ReefSpinResult, type ReefState, type ReefSymbol } from "../lib/api";
import { formatMoney, formatStake } from "../lib/format";
import { msg } from "../lib/i18n/core";
import { useIdempotencyKey } from "../lib/use-idempotency-key";
import { useCasinoSession } from "./use-casino-session";

const AUTO_COUNTS = [10, 25, 50, 100];
const AUTO_STOPS = [0, 10, 50, 100];
/** Great Blue TM's own spin sound, and how long it is: it plays from the press, and the reels come to rest as it ends. */
const REEF_SPIN_SOUND = { url: "/casino/reef/spin.m4a", ms: 3230 };
/** Played once as a spin lands on a winning combination. */
const REEF_WIN_SOUND = "/casino/reef/win.m4a";
/** Played each time the reels move on to showing another combination, when a spin won on more than one line. */
const REEF_SWITCH_SOUND = "/casino/reef/switch.m4a";
/** How long the round button is held before it opens autoplay instead of spinning. */
const HOLD_MS = 550;

/** How often each symbol flashes past while the reels spin; looks only, the server decides where they stop. */
const SPIN_WEIGHTS: Partial<Record<ReefSymbol, number>> = {
  NINE: 6,
  TEN: 6,
  QUEEN: 7,
  ACE: 6,
  CRAB: 2,
  OCTOPUS: 2,
  TURTLE: 2,
  SHELL: 2,
  MANTA: 2,
};

const SYMBOL_NAMES: Record<ReefSymbol, string> = {
  MANTA: msg("Orca"),
  TURTLE: msg("Sea turtle"),
  SHELL: msg("Pearl shell"),
  OCTOPUS: msg("Shark"),
  CRAB: msg("Starfish"),
  ACE: msg("Ace"),
  QUEEN: msg("Queen"),
  TEN: msg("Ten"),
  NINE: msg("Nine"),
};

const TIME: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };
/** How many orcas in a line it takes for their cells to play the orca's win video instead of the picture. */
const ORCA_SHOW_FROM = 3;
/** The orca's win video: a 2-second loop, square. */
const ORCA_VIDEO = { webm: "/casino/reef/orca-win.webm", mp4: "/casino/reef/orca-win.mp4" };
/** A round that pays this many times its bet gets the big-win treatment. */
const BIG_WIN = 20;

/** Each line's colour: 25 hues spread round the wheel, so lines next to each other differ. */
const LINE_COLORS = Array.from({ length: 25 }, (_, line) => `hsl(${Math.round((line * 137.5) % 360)} 85% 62%)`);

/**
 * The numbered boxes beside the reels: the odd lines on the left, the even on the right, each side ordered
 * top to bottom by the row the line meets it on, so a line runs straight into its box.
 */
function markersFor(shapes: number[][]) {
  const side = (keep: (line: number) => boolean, edge: (shape: number[]) => number) =>
    shapes
      .map((shape, line) => ({ line, row: edge(shape) }))
      .filter(({ line }) => keep(line))
      .sort((a, b) => a.row - b.row || a.line - b.line)
      .map(({ line }) => line);
  const left = side((line) => line % 2 === 0, (shape) => shape[0]);
  const right = side((line) => line % 2 === 1, (shape) => shape[shape.length - 1]);
  const rows = 3;
  // Up or down from the middle of the line's end row, in cells, to its box; 0 on the side without one.
  const end = (order: number[], line: number, row: number) => {
    const at = order.indexOf(line);
    return at < 0 ? 0 : ((at + 0.5) / order.length) * rows - (row + 0.5);
  };
  const ends = shapes.map((shape, line) => [end(left, line, shape[0]), end(right, line, shape[shape.length - 1])] as [number, number]);
  return { left, right, ends };
}

/** One win from a spin: a line. */
type Combo = { key: string; line: number; symbol: ReefSymbol; count: number; amount: number; reel: ReelWin };

/** A win in money: the round's multiple of the bet, rounded down to the cent like the server. */
const moneyOf = (times: number, bet: number) => Math.floor(times * bet * 100 + 1e-6) / 100;

function combosFor(spin: ReefSpinPlay, game: ReefState["game"], bet: number): Combo[] {
  const { ends } = markersFor(game.lineShapes);
  return [...spin.lines]
    .sort((a, b) => b.win - a.win)
    .map((won) => {
      const shape = game.lineShapes[won.line];
      return {
        key: `line-${won.line}`,
        line: won.line + 1,
        symbol: won.symbol,
        count: won.count,
        amount: moneyOf(won.win, bet),
        reel: {
          cells: shape.slice(0, won.count).map((row, reel) => [reel, row] as [number, number]),
          color: LINE_COLORS[won.line % LINE_COLORS.length],
          path: shape.map((row, reel) => [reel, row] as [number, number]),
          ends: ends[won.line],
          label: plainStake(moneyOf(won.win, bet)),
        },
      };
    });
}

/** Great Blue TM, for a Player: the cabinet, autoplay, the last spins and the rules. */
export function ReefGame() {
  useCasinoSession("reef", "Great Blue TM");
  const { getToken } = useAuth();
  const i18n = useI18n();
  const { t, tn, ts, date } = i18n;
  const toast = useToast();
  const idempotency = useIdempotencyKey();
  const instant = usePrefersReducedMotion();
  const reels = useRef<SlotReelsHandle>(null);
  const hallLayout = useHallLayout();

  const [state, setState] = useState<ReefState | null>(null);
  const [balance, setBalance] = useState(0);
  const [bet, setBet] = useState(50);
  const [recent, setRecent] = useState<Array<HouseRecent<ReefRecord>>>([]);
  const [grid, setGrid] = useState<ReefSymbol[][] | null>(null);
  const [lastWin, setLastWin] = useState<{ amount: number; big: boolean } | null>(null);
  const [missed, setMissed] = useState(false);
  const [combos, setCombos] = useState<Combo[]>([]);
  const [showing, setShowing] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const [spinning, setSpinning] = useState(false);
  const [reelsReady, setReelsReady] = useState(false);
  /** The symbol pictures, loaded before the reels draw anything. */
  const [picturesReady, setPicturesReady] = useState(false);
  const [plainGrid, setPlainGrid] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  useDismiss(() => setRulesOpen(false));
  const [auto, setAuto] = useState<{ left: number; stopAt: number } | null>(null);
  const [betMenu, setBetMenu] = useState(false);
  const [autoMenu, setAutoMenu] = useState(false);
  const [autoStopAt, setAutoStopAt] = useState(0);
  /** The settings panel that slides out of the tab on the cabinet's left edge. */
  const [panel, setPanel] = useState(false);
  /** How many lines are played, from line 1; a spin costs the line bet (`bet` / 25) for each. */
  const [lines, setLines] = useState(25);
  const [turbo, setTurbo] = useState(false);
  const { ref: cabinet, mode: fullScreen, toggle: toggleFullScreen } = useFullScreen<HTMLElement>();

  const load = useCallback(async () => {
    const token = await getToken();
    if (!token) throw new Error(t("You're not signed in"));
    const next = await apiFetch<ReefState>("/casino/reef", token);
    setState(next);
    setBalance(next.balance);
    setRecent(next.recent);
    setGrid(
      (current) =>
        current ??
        Array.from({ length: next.game.reels }, (_, reel) =>
          Array.from({ length: next.game.rows }, (_, row) => next.game.symbols[(reel * 3 + row * 4) % next.game.symbols.length]),
        ),
    );
    const allowed = next.game.bets.filter((value) => value <= next.tableMax);
    setBet((current) => (allowed.includes(current) ? current : (allowed[0] ?? next.game.bets[0])));
  }, [getToken, t]);

  useEffect(() => {
    load().catch((err: Error) => toast.error(err.message));
    let gone = false;
    // The orca's win video is fetched now (it's small), so a good orca line shows it at once.
    const orcaVideo = document.createElement("video");
    void fetch(orcaVideo.canPlayType("video/webm") ? ORCA_VIDEO.webm : ORCA_VIDEO.mp4).catch(() => undefined);
    void loadReefPictures().then(() => {
      if (gone) return;
      setPicturesReady(true);
      prepareReefImages();
    });
    return () => {
      gone = true;
    };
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

  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, instant ? 0 : ms));

  /** Shows a landed spin's wins on the reels; resolves once each has been shown once. */
  function present(spin: ReefSpinPlay, stake: number) {
    if (!state) return Promise.resolve();
    const won = combosFor(spin, state.game, stake);
    setCombos(won);
    setShowing(null);
    setPinned(null);
    return new Promise<void>((resolve) => {
      if (won.length === 0) resolve();
      else if (won.length === 1) reels.current?.present([won[0].reel], () => setShowing(0), resolve);
      else {
        // All the wins together first (with the win sound), then each line in turn: a tick every time it moves on.
        let first = true;
        reels.current?.present(
          [overview(won), ...won.map((combo) => combo.reel)],
          (index) => {
            if (!first) slotSound.sample(REEF_SWITCH_SOUND);
            first = false;
            setShowing(index === 0 ? null : index - 1);
          },
          resolve,
        );
      }
    });
  }

  async function spin() {
    if (!state || spinning || !grid) return;
    slotSound.unlock();
    // Fetched now, so the first win's sound plays on cue.
    slotSound.preload(REEF_WIN_SOUND);
    slotSound.preload(REEF_SWITCH_SOUND);
    setSpinning(true);
    setBetMenu(false);
    setLastWin(null);
    setMissed(false);
    setCombos([]);
    setShowing(null);
    setPinned(null);
    reels.current?.clear();
    const stake = bet;
    const playing = lines;
    const landing = reels.current?.start() ?? null;
    let result: ReefSpinResult | null = null;
    try {
      const token = await getToken();
      if (!token) throw new Error(t("You're not signed in"));
      const path = "/casino/reef/spin";
      const body = JSON.stringify({ bet: stake, lines: playing });
      result = await apiFetch<ReefSpinResult>(path, token, { method: "POST", body, idempotencyKey: idempotency.keyFor(path, body) });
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
    // The round's win in times what the spin cost (its wins are in times the bet on all the lines).
    const times = (round.win * state.game.lines) / playing;
    // The balance counts up with the round: the stake has gone, each spin's win comes in as it lands.
    let shown = Math.round((result.balance - result.win) * 100) / 100;
    setBalance(shown);
    setAuto((current) => (current ? { ...current, left: current.left - 1 } : current));
    try {
      const [first] = round.spins;
      reels.current?.land(first.grid);
      await landing;
      setGrid(first.grid);
      const won = moneyOf(first.win, stake);
      shown += won;
      setBalance(Math.round(shown * 100) / 100);
      if (won > 0) {
        slotSound.sample(REEF_WIN_SOUND);
        slotSound.coins(countUpTime(won));
        setLastWin({ amount: won, big: times >= BIG_WIN });
      }
      await Promise.race([present(first, stake), wait(turbo ? 500 : 1500)]);
      setMissed(result.win === 0);
      if (auto && auto.stopAt > 0 && times >= auto.stopAt) setAuto(null);
    } finally {
      setBalance(result.balance);
      setRecent((list) =>
        [
          {
            id: result!.id,
            bet: result!.cost,
            win: result!.win,
            createdAt: new Date().toISOString(),
            round: { game: "reef" as const, win: round.win, capped: round.capped, lines: playing },
          },
          ...list,
        ].slice(0, 20),
      );
      setSpinning(false);
    }
  }

  // Autoplay: the next paid spin a moment after the last round ends, until its count runs out.
  useEffect(() => {
    if (!auto || spinning || !state || !grid) return;
    const affordable = bet <= state.tableMax && costOf(bet, lines, state.game.lines) <= balance;
    if (auto.left <= 0 || state.closed || !affordable || !(reelsReady || plainGrid)) {
      setAuto(null);
      return;
    }
    const timer = setTimeout(() => void spin(), lastWin ? (turbo ? 600 : 1200) : turbo ? 150 : 450);
    return () => clearTimeout(timer);
    // spin() is a new function every render; the values it reads are listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, spinning, state, grid, bet, lines, balance, reelsReady, plainGrid, lastWin, turbo]);

  const swipeFrom = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  const endHold = () => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
  };
  const spinOrStop = () => {
    setBetMenu(false);
    setAutoMenu(false);
    if (auto) setAuto(null);
    else if (spinning) reels.current?.skip();
    else void spin();
  };

  useGameKeys(rulesOpen);

  if (!state || !grid) return <PageLoading label="Loading the Casino" />;
  const markers = markersFor(state.game.lineShapes);
  /** What a spin at `value` (the bet on all the lines) costs on the lines being played. */
  const cost = (value: number) => costOf(value, lines, state.game.lines);
  const tooBig = (value: number) => value > state.tableMax || cost(value) > balance;
  // A line of three or more orcas plays the orca's win video on each of its cells, in place of the picture, until the next spin.
  const orcaCells = Array.from(
    new Set(combos.filter((combo) => combo.symbol === "MANTA" && combo.count >= ORCA_SHOW_FROM).flatMap((combo) => combo.reel.cells.map((cell) => cell.join(":")))),
  ).map((key) => key.split(":").map(Number) as [number, number]);
  const winCells = new Set(combos.flatMap((combo, index) => (showing === null || showing === index ? combo.reel.cells.map((cell) => cell.join(":")) : [])));
  const canSpin = !state.closed && !spinning && (reelsReady || plainGrid) && !tooBig(bet);
  const allowedBets = state.game.bets.filter((value) => value <= state.tableMax);
  const chooseBet = (value: number) => {
    slotSound.unlock();
    slotSound.click();
    setBet(value);
    setBetMenu(false);
  };
  const maxBet = () => {
    slotSound.unlock();
    slotSound.click();
    const affordable = allowedBets.filter((value) => cost(value) <= balance);
    setBet(affordable[affordable.length - 1] ?? allowedBets[0] ?? bet);
  };
  const betIndex = allowedBets.indexOf(bet);
  const canChangeBet = !spinning && auto === null;
  const stepBet = (step: number) => {
    const next = allowedBets[betIndex + step];
    if (next !== undefined) chooseBet(next);
  };
  const stepLines = (step: number) => {
    const next = lines + step;
    if (next < 1 || next > state.game.lines) return;
    slotSound.unlock();
    slotSound.click();
    setLines(next);
  };
  const litLines = new Set(combos.flatMap((combo, index) => (showing === null || showing === index ? [combo.line - 1] : [])));
  const message =
    spinning && !lastWin
      ? t("Good luck!")
      : lastWin
        ? <CountedWin amount={lastWin.amount} instant={instant} format={(amount) => t("Win {amount}", { amount })} />
        : missed && !tooBig(bet)
          ? t("No win this spin")
          : tooBig(bet)
            ? cost(bet) > balance
              ? t("Balance too low for this bet")
              : t("Over your limit for one bet")
            : t("Tap or swipe the reels to spin");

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
          <p className="muted report-subtitle">{t("5 reels, up to 25 lines: orcas, turtles, pearl shells, sharks and starfish. Played with your balance.")}</p>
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
            className={`slot-cabinet is-book is-reef${fullScreen !== "off" ? " is-full" : ""}`}
            aria-label={state.game.name}
          >
            <header className="slot-marquee book-marquee reef-marquee">
              <Link className="slot-exit" href="/dashboard/casino" aria-label={t("Leave the game")}>
                ‹
              </Link>
              <h2 className="reef-logo">
                <img src="/casino/reef/logo.webp" alt={state.game.name} />
              </h2>
              <button
                type="button"
                className="slot-fullscreen"
                onClick={() => void toggleFullScreen()}
                aria-label={fullScreen === "off" ? t("Full screen") : t("Exit full screen")}
                title={fullScreen === "off" ? t("Full screen") : t("Exit full screen")}
              >
                <FullScreenIcon exit={fullScreen !== "off"} />
              </button>
            </header>

            <div className="book-hall reef-hall" ref={hallLayout.hall}>
              <div className="slot-stage">
                <ReefMarkers lines={markers.left} side="left" lit={litLines} played={lines} />
                <div ref={hallLayout.reels} className={`casino-window${lastWin?.big ? " is-big-win" : ""}`}>
                  {lastWin?.big ? (
                    <div className="casino-big-win" role="status">
                      <span>{t("Big win!")}</span>
                      <strong>
                        <CountedWin amount={lastWin.amount} instant={instant} />
                      </strong>
                    </div>
                  ) : null}
                  {/* A separate framed panel behind each reel; the reels draw over them with a clear background. */}
                  <div className="reef-reel-panels" aria-hidden="true">
                    {grid.map((_, reel) => (
                      <span key={reel} />
                    ))}
                  </div>
                  {orcaCells.length > 0 ? <OrcaShow cells={orcaCells} rows={grid[0]?.length ?? 3} reels={grid.length} still={instant} /> : null}
                  {plainGrid ? (
                    <PlainGrid grid={grid} lit={combos.length > 0 ? winCells : null} />
                  ) : !picturesReady ? null : (
                    <SlotReels
                      ref={reels}
                      grid={grid}
                      symbols={state.game.symbols}
                      scatter=""
                      weights={SPIN_WEIGHTS}
                      draw={drawReefSymbol}
                      instant={instant}
                      pace="steady"
                      smear={false}
                      look="framed"
                      spinSound={REEF_SPIN_SOUND}
                      turbo={turbo}
                      onReady={() => setReelsReady(true)}
                      onFailed={() => setPlainGrid(true)}
                    />
                  )}
                  {!reelsReady && !plainGrid ? <LoadingSpinner label="Setting up the reels" /> : null}
                  {/* While the settings are open, the lines being played are drawn over the reels, so changing them shows which. */}
                  {panel && !spinning ? <LinePreview shapes={state.game.lineShapes.slice(0, lines)} /> : null}
                  <button
                    type="button"
                    className="reef-spin-surface"
                    data-key="Space"
                    aria-label={auto || spinning ? t("Stop") : t("Spin")}
                    disabled={!auto && !spinning && !canSpin}
                    onPointerDown={(event) => {
                      swipeFrom.current = { x: event.clientX, y: event.clientY };
                    }}
                    onPointerUp={(event) => {
                      const from = swipeFrom.current;
                      swipeFrom.current = null;
                      // A swipe spins as well as a tap; the click that may follow it is skipped.
                      if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > 24) {
                        swiped.current = true;
                        spinOrStop();
                      }
                    }}
                    onClick={() => {
                      if (swiped.current) {
                        swiped.current = false;
                        return;
                      }
                      spinOrStop();
                    }}
                  />

                </div>
                <div className="reef-right">
                  <ReefMarkers lines={markers.right} side="right" lit={litLines} played={lines} />
                  {/* Tap to spin (or stop); hold to open autoplay. While a spin it started is shuffling it fades away so the reels show
                      whole, but stays in place: a second tap there skips to the result. Autoplay keeps it showing its count. */}
                  <button
                    type="button"
                    className={`reef-round${auto ? " is-auto" : ""}${spinning ? " is-spinning" : ""}${spinning && !auto ? " is-hidden" : ""}`}
                    aria-label={auto ? t("Stop autoplay") : spinning ? t("Stop") : t("Spin. Hold for autoplay.")}
                    aria-expanded={autoMenu}
                    disabled={!auto && !spinning && !canSpin}
                    onPointerDown={() => {
                      held.current = false;
                      endHold();
                      if (auto || spinning) return;
                      holdTimer.current = setTimeout(() => {
                        held.current = true;
                        holdTimer.current = null;
                        slotSound.unlock();
                        setBetMenu(false);
                        setAutoMenu(true);
                      }, HOLD_MS);
                    }}
                    onPointerUp={endHold}
                    onPointerLeave={endHold}
                    onPointerCancel={endHold}
                    onContextMenu={(event) => event.preventDefault()}
                    onClick={() => {
                      if (held.current) {
                        held.current = false;
                        return;
                      }
                      spinOrStop();
                    }}
                  >
                    <svg viewBox="0 0 200 200" aria-hidden="true">
                      <defs>
                        <path id="reef-round-arc" d="M 32.3 124.6 A 72 72 0 1 1 167.7 124.6" />
                        {/* Glossy white to silver, lit from the top left. */}
                        <linearGradient id="reef-round-gloss" x1="55" y1="65" x2="145" y2="170" gradientUnits="userSpaceOnUse">
                          <stop offset="0" stopColor="#ffffff" />
                          <stop offset="0.45" stopColor="#eef2f6" />
                          <stop offset="0.75" stopColor="#c9d1da" />
                          <stop offset="1" stopColor="#a9b3be" />
                        </linearGradient>
                        {/* A bright streak running along the middle of each arrow, so it reads as a polished, rounded tube. */}
                        <radialGradient id="reef-round-shine" cx="100" cy="118" r="62" gradientUnits="userSpaceOnUse">
                          <stop offset="0.57" stopColor="#ffffff" stopOpacity="0" />
                          <stop offset="0.72" stopColor="#ffffff" stopOpacity="0.95" />
                          <stop offset="0.8" stopColor="#fffbe8" stopOpacity="0.55" />
                          <stop offset="0.9" stopColor="#ffffff" stopOpacity="0" />
                        </radialGradient>
                      </defs>
                      <text className="reef-round-label">
                        <textPath href="#reef-round-arc" startOffset="50%" textAnchor="middle">
                          {auto ? t("{count} left", { count: auto.left }) : t("Hold for autoplay")}
                        </textPath>
                      </text>
                      {/* Two fat arrows chasing round (100, 118), each one filled shape: a 128° band of the ring, then its head curving on 32°. */}
                      {/* Lifted 8 up so the arrows sit in the middle of the glass, under the label. */}
                      <g transform="translate(0 -8)">
                        <g className="reef-round-arrows">
                          <path d="M 46.33 108.54 A 54.5 54.5 0 0 1 140.5 81.53 L 149.05 73.84 L 144.32 110.19 L 117.84 101.94 L 126.38 94.25 A 35.5 35.5 0 0 0 65.04 111.84 Z" />
                          <path d="M 153.67 127.46 A 54.5 54.5 0 0 1 59.5 154.47 L 50.95 162.16 L 55.68 125.81 L 82.16 134.06 L 73.62 141.75 A 35.5 35.5 0 0 0 134.96 124.16 Z" />
                          <path className="reef-round-shine" d="M 46.33 108.54 A 54.5 54.5 0 0 1 140.5 81.53 L 149.05 73.84 L 144.32 110.19 L 117.84 101.94 L 126.38 94.25 A 35.5 35.5 0 0 0 65.04 111.84 Z" />
                          <path className="reef-round-shine" d="M 153.67 127.46 A 54.5 54.5 0 0 1 59.5 154.47 L 50.95 162.16 L 55.68 125.81 L 82.16 134.06 L 73.62 141.75 A 35.5 35.5 0 0 0 134.96 124.16 Z" />
                        </g>
                      </g>
                    </svg>
                  </button>
                  {autoMenu && !auto ? (
                    <div className="book-auto-menu reef-auto-menu" role="dialog" aria-label={t("Autoplay")}>
                      <strong>{t("Autoplay")}</strong>
                      <span className="muted">
                        {t("Spins in a row at {amount}. It stops when your balance or a limit runs out, or when you leave the page.", { amount: formatMoney(cost(bet)) })}
                      </span>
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
                      <div className="book-auto-counts">
                        {AUTO_COUNTS.map((count) => (
                          <button
                            key={count}
                            type="button"
                            className="slot-btn"
                            onClick={() => {
                              setAutoMenu(false);
                              setAuto({ left: count, stopAt: autoStopAt });
                            }}
                          >
                            {count}
                          </button>
                        ))}
                      </div>
                      <button type="button" className="slot-btn" onClick={() => setAutoMenu(false)}>
                        {t("Cancel")}
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>

              {/* The bottom bar is read-only: the reels spin on a tap or a swipe, Space too; tapping a bet opens the bets. */}
              <footer className="reef-bar">
                <div className="reef-bar-field">
                  <span className="reef-bar-label">{t("Balance")}</span>
                  <b>{plainMoney(balance)}</b>
                </div>
                <div className="reef-bar-field">
                  <span className="reef-bar-label">{t("Lines")}</span>
                  <b>{lines}</b>
                </div>
                <div className={`reef-bar-msg${lastWin ? " is-win" : ""}`} aria-live="polite">
                  {message}
                </div>
                <button type="button" className="reef-bar-field" onClick={() => { setAutoMenu(false); setBetMenu((open) => !open); }} disabled={!canChangeBet} aria-expanded={betMenu} aria-label={`${t("Change the bet")}: ${formatStake(cost(bet))}`}>
                  <span className="reef-bar-label">{t("Line bet")}</span>
                  <b>{plainStake(bet / state.game.lines)}</b>
                </button>
                <button type="button" className="reef-bar-field" onClick={() => { setAutoMenu(false); setBetMenu((open) => !open); }} disabled={!canChangeBet} aria-expanded={betMenu} aria-label={`${t("Change the bet")}: ${formatStake(cost(bet))}`}>
                  <span className="reef-bar-label">{t("Total bet")}</span>
                  <b>{plainStake(cost(bet))}</b>
                </button>
                {betMenu && canChangeBet ? (
                  <div className="book-auto-menu book-bet-menu reef-bet-menu" role="dialog" aria-label={t("Total bet")}>
                    <strong>{t("Total bet")}</strong>
                    <div className="book-auto-counts">
                      {allowedBets.map((value) => (
                        <button key={value} type="button" className={`slot-btn${value === bet ? " is-on" : ""}`} aria-pressed={value === bet} disabled={cost(value) > balance} onClick={() => chooseBet(value)}>
                          {formatStake(cost(value))}
                        </button>
                      ))}
                    </div>
                    <button type="button" className="slot-btn" onClick={maxBet}>
                      {t("Max bet")}
                    </button>
                  </div>
                ) : null}
              </footer>
            </div>

            {/* The grey tab on the left edge slides out a panel: turbo, the lines and the line bet. */}
            <button
              type="button"
              className="reef-tab"
              onClick={() => {
                slotSound.unlock();
                slotSound.click();
                setBetMenu(false);
                setAutoMenu(false);
                setPanel(true);
              }}
              aria-label={t("Open the game settings")}
              aria-expanded={panel}
              aria-controls="reef-panel"
            >
              <Chevron />
            </button>
            {/* Always there: a drawer that slides out of the left edge and back in (hidden, and out of the tab order, when shut). */}
            <div id="reef-panel" className={`reef-panel${panel ? " is-open" : ""}`} role="group" aria-label={t("Game settings")}>
                <div className="reef-panel-item">
                  <span className="reef-panel-value" aria-hidden="true" />
                  <button
                    type="button"
                    role="switch"
                    aria-checked={turbo}
                    aria-label={t("Turbo")}
                    className={`reef-switch${turbo ? " is-on" : ""}`}
                    onClick={() => {
                      slotSound.unlock();
                      slotSound.click();
                      setTurbo((on) => !on);
                    }}
                  >
                    <span />
                  </button>
                  <span className="reef-panel-label">{t("Turbo")}</span>
                </div>
                {/* Lines are played from line 1 up: fewer lines cost less, and only those can win. */}
                <div className="reef-panel-item">
                  <b className="reef-panel-value">{lines}</b>
                  <div className="reef-steps">
                    <button type="button" className="reef-step" onClick={() => stepLines(-1)} disabled={!canChangeBet || lines <= 1} aria-label={t("Fewer lines")}>
                      <StepSign minus />
                    </button>
                    <button type="button" className="reef-step" onClick={() => stepLines(1)} disabled={!canChangeBet || lines >= state.game.lines} aria-label={t("More lines")}>
                      <StepSign />
                    </button>
                  </div>
                  <span className="reef-panel-label">{t("Lines")}</span>
                </div>
                <div className="reef-panel-item">
                  <b className="reef-panel-value">{plainStake(bet / state.game.lines)}</b>
                  <div className="reef-steps">
                    <button type="button" className="reef-step" onClick={() => stepBet(-1)} disabled={!canChangeBet || betIndex <= 0} aria-label={t("Lower the line bet")}>
                      <StepSign minus />
                    </button>
                    <button
                      type="button"
                      className="reef-step"
                      onClick={() => stepBet(1)}
                      disabled={!canChangeBet || betIndex < 0 || betIndex >= allowedBets.length - 1 || cost(allowedBets[betIndex + 1]) > balance}
                      aria-label={t("Raise the line bet")}
                    >
                      <StepSign />
                    </button>
                  </div>
                  <span className="reef-panel-label">{t("Line bet")}</span>
                </div>
                <button type="button" className="reef-panel-close" onClick={() => setPanel(false)} aria-label={t("Close the game settings")}>
                  <Chevron back />
                </button>
              </div>
            {rulesOpen && fullScreen !== "off" ? <Rules game={state.game} bet={bet} lines={lines} onClose={() => setRulesOpen(false)} i18n={i18n} /> : null}
          </section>
        </>
      )}

      <LastSpins help="Your newest Great Blue TM spins. They're also in My money, as one Great Blue TM line for each day.">
        {recent.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            {t("No spins yet.")}
          </p>
        ) : (
          <div className="report-list">
            {recent.map((row) => (
              <div className="report-list-row" key={row.id}>
                <div>
                  <strong>{t("Spin at {amount}", { amount: formatMoney(row.bet) })}</strong>
                  <span className="muted">
                    {date(row.createdAt, TIME)}
                    {row.round ? ` · ${tn(row.round.lines, "{count} line played", "{count} lines played")}` : ""}
                  </span>
                </div>
                <strong className={row.win > 0 ? "money-amount is-in" : "muted"}>{row.win > 0 ? `+${formatMoney(row.win)}` : t("No win")}</strong>
              </div>
            ))}
          </div>
        )}
      </LastSpins>

      {rulesOpen && fullScreen === "off" ? <Rules game={state.game} bet={bet} lines={lines} onClose={() => setRulesOpen(false)} i18n={i18n} /> : null}
    </div>
  );
}

/** The settings tab's chevron: ">" to open, "<" (`back`) to close. */
function Chevron({ back = false }: { back?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={back ? "M 15 4 L 7 12 L 15 20" : "M 9 4 L 17 12 L 9 20"} />
    </svg>
  );
}

/** A plus, or a minus, on the round step buttons. */
function StepSign({ minus = false }: { minus?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={minus ? "M 5 12 H 19" : "M 5 12 H 19 M 12 5 V 19"} />
    </svg>
  );
}

/** The numbered boxes beside the reels; lit while their line shows, dimmed while it isn't played (`played` lines are). */
function ReefMarkers({ lines, side, lit, played }: { lines: number[]; side: "left" | "right"; lit: Set<number>; played: number }) {
  return (
    <div className={`book-markers reef-markers is-${side}`} aria-hidden="true">
      {lines.map((line) => (
        <span key={line} className={`book-marker reef-marker${lit.has(line) ? " is-lit" : ""}${line >= played ? " is-off" : ""}`} style={{ "--marker": LINE_COLORS[line] } as CSSProperties}>
          {line + 1}
        </span>
      ))}
    </div>
  );
}

/** What a spin costs on `lines` of the `all` lines, for `bet` (the bet on all of them): a line bet for each, to the cent. */
const costOf = (bet: number, lines: number, all: number) => Math.round(((bet * lines) / all) * 100) / 100;

/**
 * The lines being played, drawn over the reels from the first reel's middle to the last's, each in its own colour.
 * In the reels' own picture: five 128-wide cells with 10 between, three rows of 128 (680 by 384).
 */
function LinePreview({ shapes }: { shapes: number[][] }) {
  const at = (reel: number, row: number) => `${reel * 138 + 64},${row * 128 + 64}`;
  return (
    <svg className="reef-line-preview" viewBox="0 0 680 384" preserveAspectRatio="none" aria-hidden="true">
      {/* The first line on top. */}
      {shapes
        .map((shape, line) => (
          <polyline key={line} points={shape.map((row, reel) => at(reel, row)).join(" ")} style={{ stroke: LINE_COLORS[line] }} />
        ))
        .reverse()}
    </svg>
  );
}

/** An amount in the control panel's boxes: the number only, the currency being the site's (ALL). */
const plainMoney = (value: number) => formatMoney(value).split(" ")[0];
const plainStake = (value: number) => formatStake(Math.round(value * 100) / 100).split(" ")[0];

function SymbolPicture({ symbol, alt }: { symbol: ReefSymbol; alt: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={reefSymbolImage(symbol)} alt={alt} />;
}

/** When the reels can't be drawn (no WebGL): the same result as plain pictures. */
/**
 * The orca's win video, played on each cell of a good orca line in place of the orca's picture, round and round
 * until the next spin. Two seconds that loop seamlessly; without motion, it stays on its first frame.
 */
function OrcaShow({ cells, rows, reels, still }: { cells: Array<[number, number]>; rows: number; reels: number; still: boolean }) {
  return (
    <div className="reef-orca-show" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${reels}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
      {cells.map(([reel, row]) => (
        <video
          key={`${reel}:${row}`}
          className="reef-orca-video"
          style={{ gridColumn: reel + 1, gridRow: row + 1 }}
          autoPlay={!still}
          loop
          muted
          playsInline
          preload="auto"
          disablePictureInPicture
        >
          <source src={ORCA_VIDEO.webm} type="video/webm" />
          <source src={ORCA_VIDEO.mp4} type="video/mp4" />
        </video>
      ))}
    </div>
  );
}

function PlainGrid({ grid, lit }: { grid: ReefSymbol[][]; lit: Set<string> | null }) {
  const { t } = useI18n();
  const rows = grid[0]?.length ?? 0;
  return (
    <div className="casino-plain" style={{ gridTemplateColumns: `repeat(${grid.length}, 1fr)` }}>
      {Array.from({ length: rows }, (_, row) =>
        grid.map((column, reel) => (
          <span key={`${reel}:${row}`} className={lit?.has(`${reel}:${row}`) ? "is-lit" : undefined}>
            <SymbolPicture symbol={column[row]} alt={t(SYMBOL_NAMES[column[row]])} />
          </span>
        )),
      )}
    </div>
  );
}

function Rules({ game, bet, lines, onClose, i18n }: { game: ReefState["game"]; bet: number; lines: number; onClose: () => void; i18n: I18n }) {
  const { t } = i18n;
  const lineBet = bet / game.lines;
  const money = (lineBets: number) => formatMoney(Math.floor(lineBets * lineBet * 100 + 1e-6) / 100);
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal card casino-rules" role="dialog" aria-modal="true" aria-labelledby="reef-rules-title">
        <div className="modal-header">
          <h2 id="reef-rules-title">{t("Pays and rules")}</h2>
          <button type="button" className="modal-close secondary" onClick={onClose} aria-label={t("Close")}>
            ×
          </button>
        </div>
        <p className="muted" style={{ margin: 0 }}>
          {t("Pays shown for a line bet of {line}. You play {lines} of the 25 lines, from line 1, so a spin costs {amount}; only the lines you play can win. A line pays when the same symbol lands on it from the left reel.", {
            amount: formatMoney(costOf(bet, lines, game.lines)),
            line: formatMoney(lineBet),
            lines,
          })}
        </p>
        <div className="casino-paytable">
          {game.symbols.map((symbol) => (
            <div key={symbol} className="casino-pay">
              <SymbolPicture symbol={symbol} alt="" />
              <span>{t(SYMBOL_NAMES[symbol])}</span>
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
          <strong>{t("The 25 lines")}</strong>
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
          {t("A spin pays at most {times} times the bet. Over many spins the game pays back about {rate}% of what's bet.", {
            times: game.maxWin.toLocaleString(),
            rate: game.payoutRate,
          })}
        </p>
      </section>
    </div>
  );
}
