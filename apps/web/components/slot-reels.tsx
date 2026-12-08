"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import type { Application, Container, Graphics } from "pixi.js";
import type { ReelSet, WinPresenter } from "pixi-reels";
import type { SlotSymbol } from "../lib/api";
import { slotSound } from "./slot-sounds";
import { drawSymbol } from "./slot-symbols";

/**
 * A slot's reels, drawn by pixi-reels (github.com/schmooky/pixi-reels) on
 * PixiJS, for any game: it brings its symbols and how to draw them. They
 * only animate: the server decides every spin, and the page hands the result
 * to `land`. PixiJS loads with this component, so no other page carries it.
 */
export type SlotReelsHandle = {
  /** Starts the reels spinning. Resolves once they've landed on what `land` gives them; null if the reels aren't drawn yet. */
  start(): Promise<void> | null;
  /**
   * Where to stop: grid[reel][row]. With two scatters (stars) already showing, the reels after them slow down to build
   * suspense. With a `spinSound`, the reels instead stop as the sound ends; `now` lands them straight away (a failed spin).
   */
  land(grid: string[][], now?: boolean): void;
  /** Lands the spinning reels at once (a second press of Start); if the result isn't back yet, as soon as it is. */
  skip(): void;
  /** Book of Ra's free spins: `symbol` grows to fill each of these reels. Resolves once it has; `clear` or the next spin takes it away. */
  expand(reels: number[], symbol: string): Promise<void>;
  /**
   * Shows the wins one after another for a single pass, then freezes on the
   * first (overview or sole win) so the phone isn't redrawing forever: each
   * win's cells pulse, and a line is drawn in its colour from the left edge
   * to the right one, so it joins the line's numbers at the sides. Nothing
   * else is dimmed. `onShow` gets the index of the win now showing, and
   * `onRound` is called once, when every win has been shown once (straight
   * away if the reels aren't drawn).
   */
  present(wins: ReelWin[], onShow?: (index: number) => void, onRound?: () => void): void;
  clear(): void;
};

/**
 * One win to show. `cells`, `path` and `marks` are [reel, row]. `path` is the
 * whole line, drawn across all reels: the winning cells get a box in its
 * colour, and the line joins the boxes and runs on to the numbers at the
 * edges. `marks` get an outline (wins with no line, like stars anywhere).
 */
export type ReelWin = {
  cells: Array<[number, number]>;
  color: string;
  path?: Array<[number, number]>;
  /** Where the line meets each edge: up or down from the row's middle, in cells, so it lands on its number. */
  ends?: [number, number];
  paths?: Array<{ path: Array<[number, number]>; color: string; ends?: [number, number] }>;
  marks?: Array<[number, number]>;
  /** What the win pays, on a tag at the top of the first box. */
  label?: string;
};

type Point = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };

/** The pieces of the line from a to b that run outside every box, as [from, to] fractions along it. */
function outsideBoxes(a: Point, b: Point, boxes: Box[]): Array<[number, number]> {
  const covered: Array<[number, number]> = [];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const box of boxes) {
    // Liang–Barsky: where the line enters and leaves the box.
    let from = 0;
    let to = 1;
    const edges: Array<[number, number]> = [
      [-dx, a.x - box.x],
      [dx, box.x + box.width - a.x],
      [-dy, a.y - box.y],
      [dy, box.y + box.height - a.y],
    ];
    let misses = false;
    for (const [p, q] of edges) {
      if (p === 0) {
        if (q < 0) misses = true;
        continue;
      }
      const t = q / p;
      if (p < 0) from = Math.max(from, t);
      else to = Math.min(to, t);
    }
    if (!misses && from < to) covered.push([from, to]);
  }
  covered.sort((x, y) => x[0] - y[0]);
  const pieces: Array<[number, number]> = [];
  let at = 0;
  for (const [from, to] of covered) {
    if (from > at) pieces.push([at, from]);
    at = Math.max(at, to);
  }
  if (at < 1) pieces.push([at, 1]);
  return pieces;
}

/** How the reels move at each pace (pixi-reels speed profiles, on top of its NORMAL). */
type Pace = "quick" | "classic" | "steady" | "streak";
type PaceConfig = {
  speed: Record<string, unknown>;
  tease: { stagger: number; duration: number };
  drive?: { accelFrames: number; decelFrames: number; jerkFrames?: number };
  /** How long the spinning symbols' smear is, as a share of a cell's height. Default 0.1. */
  blur?: number;
  /** The symbols coming in to land arrive sharp, the ones they push off still smeared. */
  sharpLanding?: boolean;
  /** The landing's overshoot as two legs, ms each: out past the stop easing off, then back, easing in and out. */
  landing?: { out: number; back: number };
  /** Before it drops, each reel lifts by `lift` of a cell over `up` ms, easing off, and falls back over `down` ms. */
  windUp?: { lift: number; up: number; down: number };
};
const PACES: Record<Pace, PaceConfig> = {
  // The reels stop one after another in about a second once the result is in.
  quick: { speed: { stopDelay: 110, bounceDistance: 40, bounceDuration: 320, minimumSpinTime: 350 }, tease: { stagger: 250, duration: 700 } },
  // A slower, heavier spin: the reels run a while, then stop one by one about a third of a second apart, with a fuller bounce.
  classic: {
    speed: { spinDelay: 140, spinSpeed: 26, stopDelay: 320, accelerationDuration: 380, bounceDistance: 56, bounceDuration: 520, minimumSpinTime: 1400 },
    tease: { stagger: 450, duration: 1300 },
  },
  // Great Blue TM: the reels roll down at an even, readable speed. Each one, as it stops, eases down to a crawl over its
  // last symbols and settles gently, and the next waits a good half second before doing the same: no reel rushes in
  // on the heels of the one before.
  steady: {
    speed: {
      spinDelay: 60,
      spinSpeed: 28,
      stopDelay: 520,
      accelerationDuration: 220,
      bounceDistance: 22,
      bounceDuration: 560,
      bounceEase: "sine.out",
      minimumSpinTime: 1200,
      // While a reel is stopping it slows towards this (px a frame); the drive below makes that a gradual slowdown.
      stop: { spinSpeed: 7 },
    },
    tease: { stagger: 500, duration: 1300 },
    // Speed changes are eased, not stepped: up to full speed in about a third of a second, down to the stop's crawl in about half.
    drive: { accelFrames: 20, decelFrames: 32, jerkFrames: 160 },
  },
  // Zeus Vs Hades Gods Of War 250: fast reels in long streaks. Each reel, a beat after the one before, lifts a third of a cell, falls
  // back and shoots down, smeared within a moment. It runs at half a cell a frame; as it stops, the symbols it lands on
  // come in sharp at half that, the reel runs straight past its stop by a fifth of a cell, and settles back. The reels
  // stop about a third of a second apart. Measured off the owner's recordings, frame by frame.
  streak: {
    speed: {
      spinDelay: 145,
      spinSpeed: 64,
      stopDelay: 310,
      accelerationDuration: 80,
      bounceDistance: 24,
      bounceDuration: 165,
      minimumSpinTime: 850,
      stop: { spinSpeed: 34 },
    },
    tease: { stagger: 450, duration: 1300 },
    drive: { accelFrames: 5, decelFrames: 14 },
    blur: 0.28,
    sharpLanding: true,
    landing: { out: 72, back: 93 },
    windUp: { lift: 0.36, up: 240, down: 140 },
  },
};

/**
 * How wins are drawn. "glow" (the default): inset boxes and lines with a soft glow, out to the numbers at the
 * edges, a coloured tag, the winning symbols pulsing, one pass. "framed" (Great Blue TM): every line at once, then
 * each line in turn, over and over until the next spin: its winning cells framed edge to edge in the line's
 * colour, the line run on from the last frame, and what it pays on a black pill across the first frame's foot.
 */
type WinLook = "glow" | "framed";
/** How long each step of a "framed" showing stays up, ms. */
const FRAMED_STEP_MS = 1400;

type Props = {
  grid: string[][];
  symbols: readonly string[];
  /** The symbol that teases: two of it on the reels and the rest slow down. */
  scatter: string;
  /** How often each symbol shows while the reels spin (looks only). */
  weights: Partial<Record<string, number>>;
  /**
   * Draws a symbol's picture, `size` pixels square, or `size` wide by `height` tall when the cells are wider than
   * they are tall (see cellWidth). The fruit slot's by default.
   */
  draw?: (symbol: string, size: number, height?: number) => HTMLCanvasElement;
  /**
   * Sets winning symbols on fire while the wins show (Sizzling Hot): `draw` gives a symbol burning, in frame
   * `frame` of `frames`, `lit` (on red) while a line won across every reel is the win shown. Without it, winning
   * symbols pulse.
   */
  burn?: { frames: number; draw(symbol: string, size: number, frame: number, lit: boolean): HTMLCanvasElement; warm(symbol: string, size: number, frame: number): void };
  /** Land straight away instead of spinning (reduced motion). */
  instant: boolean;
  /** How fast the reels go: "quick" (Sizzling Hot, the default), "classic" (Book of Ra: slower, the reels stopping one by one) or "steady" (Great Blue TM). */
  pace?: Pace;
  /** Symbols smeared up and down while the reels spin (the default), or kept sharp (`false`). */
  smear?: boolean;
  /** How wins are drawn: see WinLook. */
  look?: WinLook;
  /**
   * A recorded spin sound, `ms` long: it plays from the press, and the last reel lands as it ends (never later
   * unless the server is slower than that). In place of the made-up whoosh and ticking, and with no teasing.
   */
  spinSound?: { url: string; ms: number };
  /** False: no made-up whoosh and ticking while the reels spin (the landing thunks still play). */
  spinNoise?: boolean;
  /** False: a win's symbols all pulse at once, instead of in a sweep from the left reel. Read once, as the reels are made. */
  sweep?: boolean;
  /**
   * A win's symbols zoom up to this size (1.25 is a quarter bigger), hold a moment and settle back, once, in place of
   * the quick double pulse. Read once, as the reels are made.
   */
  winZoom?: number;
  /**
   * Symbols whose win (with `winZoom`) also flares, as in the user's recording of a Moon K: a red glow swells behind
   * the picture and it burns bright gold as it zooms, then both fade as it settles. Read once, as the reels are made.
   */
  winFlare?: readonly string[];
  /** Symbols whose win (with `winZoom`) also sets flames flickering up round the cell's sides and foot. Read once, as the reels are made. */
  winFlames?: readonly string[];
  /**
   * True: a win's animation plays over and over until the next spin clears it, instead of once (the first pass still
   * ends the round for the game). Read once, as the reels are made.
   */
  loopWins?: boolean;
  /** Turbo: the reels spin fast and land as soon as the result is in; the recorded sound is cut short to match. */
  turbo?: boolean;
  /** The bar between reels, in cell pixels (a cell is 128): 10 unless set. Read once, as the reels are made. */
  gap?: number;
  /**
   * How wide a cell is, in cell pixels (a cell is 128 tall): 128, square, unless set. Wider cells give wide symbols
   * room to be drawn bigger. Read once, as the reels are made.
   */
  cellWidth?: number;
  /**
   * Symbols drawn bigger than their cell once landed, by this factor (1.12: 12% bigger), spilling a little into the
   * cells round them; the reel's edges still crop them. Their pictures are drawn at that size, so they stay sharp.
   * While the reels spin they show at the cell's size. Read once, as the reels are made.
   */
  oversize?: Partial<Record<string, number>>;
  /**
   * Room drawn above and below the reels, in cell pixels, for oversized symbols to show past the reels' top and
   * bottom edges once landed (they're lifted above the reels' clip then). The canvas hangs over its box by this much,
   * so the box's own overflow must show it. 0 unless set. Read once, as the reels are made.
   */
  bleed?: number;
  onReady(): void;
  /** The reels can't be drawn here (no WebGL, say); the page shows a plain grid instead. */
  onFailed(): void;
};

const CELL = 128;
/** The bar between reels. Rows on a reel touch, so each reel reads as one strip. */
const GAP = 10;
/** Symbol pictures are drawn at this many pixels per cell pixel. */
const SHARPNESS = 2;

const drawFruit = (symbol: string, size: number) => drawSymbol(symbol as SlotSymbol, size);

/** The reel spin sound Book of Ra and Sizzling Hot play, and how long it is. */
export const REEL_SPIN_SOUND = { url: "/casino/sounds/reel-spin.m4a", ms: 3190 };

/**
 * How long the reels take to come to rest once they have the result, ms, at each pace: the result is held back
 * until this long before the spin sound ends. Measured to start with, then what the last spin took on this device.
 */
const landingTime: Record<Pace, number> = { quick: 870, classic: 1960, steady: 3000, streak: 1800 };

/** How long the reels keep drawing after the last thing on them stops, so a tween easing out finishes. */
const SETTLE_MS = 300;

/**
 * Draws the reels only while something on them moves: a spin, wins being
 * shown, a symbol growing. Still reels stay as last drawn. Left to itself,
 * PixiJS draws every frame, 60 a second, for as long as the page is open;
 * on a phone that's the battery, and it slows the rest of the page.
 */
type Motion = { spinning: boolean; showing: boolean; expanding: number; wake(): void; settle(): void };

function motionFor(app: Application): Motion {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const motion: Motion = {
    spinning: false,
    showing: false,
    expanding: 0,
    wake() {
      if (timer) clearTimeout(timer);
      timer = null;
      if (!app.ticker.started) app.ticker.start();
    },
    settle() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (motion.spinning || motion.showing || motion.expanding > 0 || !app.renderer) return;
        app.render();
        app.ticker.stop();
      }, SETTLE_MS);
    },
  };
  return motion;
}

export const SlotReels = forwardRef<SlotReelsHandle, Props>(function SlotReels({ grid, symbols, scatter, weights, draw: drawPicture = drawFruit, burn, instant, pace = "quick", smear = true, look = "glow", spinSound, spinNoise = true, sweep = true, winZoom, winFlare, winFlames, loopWins = false, turbo = false, gap = GAP, cellWidth = CELL, oversize, bleed = 0, onReady, onFailed }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<{
    app: Application;
    reelSet: ReelSet;
    presenter: WinPresenter;
    /** Takes the lines, boxes and tags off. */
    wipe(): void;
    /** Symbols filling whole reels (Book of Ra), above the reels and under the lines. */
    expanded: Container;
    expand(reels: number[], symbol: string): Promise<void>;
    /** Sets the cells of these wins burning, until putOut. */
    lightFire(wins: ReelWin[]): void;
    putOut(): void;
    anticipate(grid: string[][]): number[];
    /** What's moving on the reels; they're drawn only while something is. */
    motion: Motion;
    /** Draws one win (or every line at once) and the frame with it, for a "framed" showing. */
    drawFramed(win: ReelWin): void;
  } | null>(null);
  /** The next step of a "framed" showing. */
  const framedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopFramed = () => {
    if (framedTimer.current) clearTimeout(framedTimer.current);
    framedTimer.current = null;
  };
  /** The wins being shown, and who to tell which one is up. */
  const showing = useRef<{ wins: ReelWin[]; onShow?: (index: number) => void; onRound?: () => void; shown: number }>({ wins: [], shown: 0 });
  const instantRef = useRef(instant);
  /** What's on the reels: the last result they landed on. */
  const landed = useRef(grid);
  instantRef.current = instant;
  const spinNoiseRef = useRef(spinNoise);
  spinNoiseRef.current = spinNoise;
  const paceRef = useRef(PACES[pace]);
  paceRef.current = PACES[pace];
  /** The Player asked to land this spin at once: no slowing down to tease. */
  const skipped = useRef(false);
  const paceName = useRef(pace);
  paceName.current = pace;
  const spinSoundRef = useRef(spinSound);
  spinSoundRef.current = spinSound;
  const turboRef = useRef(turbo);
  turboRef.current = turbo;
  const lookRef = useRef(look);
  lookRef.current = look;
  /** This spin's recorded sound playing: its stop, when it started, and when the reels were given the result. */
  const sounding = useRef<{ stop: () => void; startedAt: number; resultAt: number } | null>(null);
  /** The result, held back so the reels land as the sound ends; applied early by a skip. */
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; apply: () => void } | null>(null);
  /** A turbo spin's sound, left to play out after its reels landed; the next spin (or leaving) stops it. */
  const lingering = useRef<(() => void) | null>(null);
  /**
   * Lets go of any held result and stops the sound: the spin is over, or the reels are going. With `keepPlaying`
   * (a turbo spin landing well before its sound ends) the sound plays on to its end instead, unless something stops it.
   */
  const endSound = (keepPlaying = false) => {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = null;
    if (!keepPlaying) {
      lingering.current?.();
      lingering.current = null;
    }
    if (keepPlaying && sounding.current) lingering.current = sounding.current.stop;
    else sounding.current?.stop();
    sounding.current = null;
  };

  useEffect(() => {
    let disposed = false;
    let teardown = () => undefined as void;
    (async () => {
      const [{ Application, CanvasSource, Container, Graphics, Sprite, Text, Texture }, { ReelSetBuilder, ReelSymbol, SpriteSymbol, SpeedPresets, SpinTextureCache, StartPhase, StaticSpinSymbol, StopPhase, WinPresenter, anticipationForScatters, prewarmSpinTextures, replaceStep, step }] = await Promise.all([
        import("pixi.js"),
        import("pixi-reels"),
      ]);
      if (disposed || !host.current) return;
      const reels = grid.length;
      const rows = grid[0]?.length ?? 3;
      const app = new Application();
      // Phones overheat if every frame is at full retina while fire and wins run; keep them sharper on desktop only.
      const phone = typeof window !== "undefined" && (window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 760);
      await app.init({
        width: reels * cellWidth + (reels - 1) * gap,
        height: rows * CELL + bleed * 2,
        backgroundAlpha: 0,
        antialias: !phone,
        resolution: Math.min(window.devicePixelRatio || 1, phone ? 1.25 : 2),
        autoDensity: true,
      });
      if (disposed) {
        app.destroy(true);
        return;
      }
      // Drawn at twice the cell size for sharp screens, and declared at the cell's own size, so a
      // symbol always fits its cell, even one the reels haven't resized.
      const textures = Object.fromEntries(
        symbols.map((symbol) => [symbol, new Texture({ source: new CanvasSource({ resource: cellWidth === CELL ? drawPicture(symbol, CELL * SHARPNESS) : drawPicture(symbol, cellWidth * SHARPNESS, CELL * SHARPNESS), resolution: SHARPNESS }) })]),
      );
      // While a reel spins its symbols are smeared up and down, like real reels going round, and sharp again as it
      // stops. The smeared pictures are made once, here, so the first spin doesn't stall making them.
      const spinTextures = new SpinTextureCache({ renderer: app.renderer, blur: { strength: CELL * (PACES[pace].blur ?? 0.1) } });
      /** The zoom a win plays with `winZoom`: up, a hold, and back, on the picture itself (centred on its cell). */
      const zoomWin = (gsap: { timeline(options: object): { to(target: object, vars: object, at?: string | number): unknown } }, target: { scale: { x: number; y: number } }, by: number) =>
        new Promise<void>((resolve) => {
          const timeline = gsap.timeline({ onComplete: () => resolve() });
          timeline.to(target.scale, { x: by, y: by, duration: 0.28, ease: "back.out(2)" });
          timeline.to(target.scale, { x: 1, y: 1, duration: 0.3, ease: "power2.inOut" }, "+=0.55");
        });
      /** A soft red disc, fading out from its middle: the glow behind a flaring symbol. Made once. */
      const flareSet = new Set(winFlare ?? []);
      const glowTexture = (() => {
        if (flareSet.size === 0) return null;
        const size = 256;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const context = canvas.getContext("2d");
        if (!context) return null;
        const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
        gradient.addColorStop(0, "rgba(255, 70, 40, 0.95)");
        gradient.addColorStop(0.45, "rgba(230, 40, 30, 0.55)");
        gradient.addColorStop(1, "rgba(180, 20, 30, 0)");
        context.fillStyle = gradient;
        context.fillRect(0, 0, size, size);
        return new Texture({ source: new CanvasSource({ resource: canvas }) });
      })();
      /**
       * Flames: tongues of fire, gold at the root through orange to a red tip, in three shapes (leaning left, upright,
       * leaning right), drawn once. Each root is at its bottom middle. Laid over the cell as they are, not added on:
       * added onto the blue and purple reels they turn pink.
       */
      const flameSet = new Set(winFlames ?? []);
      const flameTextures = (() => {
        if (flameSet.size === 0) return [];
        return [-0.4, 0.05, 0.4].flatMap((bend) => {
          const width = 64;
          const height = 128;
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext("2d");
          if (!context) return [];
          const tongue = (scale: number, stops: Array<[number, string]>) => {
            const w = width * scale;
            const h = height * scale;
            const x = width / 2;
            const y = height - 2;
            const tip = x + bend * w * 0.5;
            context.beginPath();
            context.moveTo(tip, y - h);
            context.bezierCurveTo(x + w * 0.08 + bend * w * 0.25, y - h * 0.62, x + w * 0.5, y - h * 0.42, x + w * 0.42, y - h * 0.15);
            context.bezierCurveTo(x + w * 0.36, y - h * 0.02, x + w * 0.16, y, x, y);
            context.bezierCurveTo(x - w * 0.16, y, x - w * 0.36, y - h * 0.02, x - w * 0.42, y - h * 0.15);
            context.bezierCurveTo(x - w * 0.5, y - h * 0.42, x - w * 0.08 + bend * w * 0.25, y - h * 0.62, tip, y - h);
            context.closePath();
            const gradient = context.createLinearGradient(0, y, 0, y - h);
            for (const [at, color] of stops) gradient.addColorStop(at, color);
            context.fillStyle = gradient;
            context.fill();
          };
          tongue(1, [[0, "rgba(230, 50, 5, 0.75)"], [0.5, "rgba(200, 30, 5, 0.5)"], [1, "rgba(140, 10, 0, 0)"]]);
          tongue(0.7, [[0, "rgba(255, 120, 10, 0.8)"], [0.55, "rgba(240, 80, 10, 0.55)"], [1, "rgba(220, 50, 5, 0)"]]);
          tongue(0.4, [[0, "rgba(255, 215, 90, 0.9)"], [0.6, "rgba(255, 160, 40, 0.6)"], [1, "rgba(255, 120, 20, 0)"]]);
          return [new Texture({ source: new CanvasSource({ resource: canvas }) })];
        });
      })();
      /** Where the flames stand round a cell, from its middle, in cells: seven along the foot, four up each side. */
      const FLAMES = [
        ...[-0.42, -0.28, -0.14, 0, 0.14, 0.28, 0.42].map((x, index) => ({ x, y: 0.52, w: 0.26, h: 0.4 + ((index * 37) % 5) * 0.05 })),
        ...[-1, 1].flatMap((side) => [0.4, 0.18, -0.04, -0.26].map((y, index) => ({ x: side * 0.48, y, w: 0.2, h: 0.34 - index * 0.03 }))),
      ];
      /** The flames round one symbol's cell: made the first time it wins, lit for each win, put out at once when stopped. */
      class FlameRing {
        private fire: InstanceType<typeof Container> | null = null;
        private burning: Array<{ kill(): unknown }> = [];
        /** Lights them round a cell of this size, centred on `centre` in `view`, just over its child `under`. */
        light(view: InstanceType<typeof Container>, under: InstanceType<typeof Container>, centre: { x: number; y: number }, cell: { width: number; height: number }, gsap: unknown) {
          this.out();
          if (flameTextures.length === 0) return;
          if (!this.fire) {
            this.fire = new Container();
            for (let index = 0; index < FLAMES.length; index += 1) {
              const flame = new Sprite(flameTextures[(index * 2) % flameTextures.length]);
              flame.anchor.set(0.5, 1);
              this.fire.addChild(flame);
            }
          }
          const fire = this.fire;
          // Just over the picture (under a flaring letter's bright copy), so a framed picture, zoomed, doesn't hide them.
          if (fire.parent !== view) view.addChildAt(fire, view.getChildIndex(under) + 1);
          fire.position.set(centre.x, centre.y);
          const tween = gsap as { to(target: object, vars: object): { kill(): unknown } };
          fire.children.forEach((child, index) => {
            const flame = child as InstanceType<typeof Sprite>;
            const spot = FLAMES[index]!;
            flame.position.set(spot.x * cell.width, spot.y * cell.height);
            flame.width = spot.w * cell.width;
            flame.height = spot.h * cell.height;
            const base = { x: flame.scale.x, y: flame.scale.y };
            flame.alpha = 0;
            flame.rotation = spot.x * 0.6;
            const beat = 0.09 + Math.random() * 0.08;
            this.burning.push(
              tween.to(flame, { alpha: 0.95, duration: 0.18, delay: Math.random() * 0.12, ease: "power1.out" }),
              tween.to(flame, { alpha: 0, duration: 0.3, delay: 0.85 + Math.random() * 0.1, ease: "power1.in" }),
              // Licking up and down, an odd number of times so it ends at its own height.
              tween.to(flame.scale, { y: base.y * (1.2 + Math.random() * 0.3), x: base.x * (0.82 + Math.random() * 0.12), duration: beat, yoyo: true, repeat: 2 * Math.round(1.15 / (2 * beat)) - 1, ease: "sine.inOut" }),
            );
          });
        }
        out() {
          for (const tween of this.burning) tween.kill();
          this.burning = [];
          if (this.fire) for (const flame of this.fire.children) flame.alpha = 0;
        }
      }
      type Scalable = { scale: { x: number; y: number; set(x: number, y: number): void } };
      // A picture whose win is the zoom: SpriteSymbol's own picture, anchored at its middle and put at the cell's
      // middle (SpriteSymbol anchors it at its top-left corner), so it grows from its centre. A flaring one also has
      // the glow behind it and a bright copy of itself over it, added onto it (so it lightens).
      class ZoomSprite extends SpriteSymbol {
        private glow: InstanceType<typeof Sprite> | null = null;
        private shine: InstanceType<typeof Sprite> | null = null;
        private flaring: { kill(): unknown } | null = null;
        private readonly fire = new FlameRing();
        constructor(options: { textures: Record<string, InstanceType<typeof Texture>> }) {
          super({ ...options, anchor: { x: 0.5, y: 0.5 } });
        }
        resize(width: number, height: number) {
          super.resize(width, height);
          (this as unknown as { _sprite: InstanceType<typeof Sprite> })._sprite.position.set(width / 2, height / 2);
        }
        private picture() {
          const self = this as unknown as { _sprite?: InstanceType<typeof Sprite>; _perspective?: { isActive: boolean; mesh: Scalable } };
          return self._perspective?.isActive ? self._perspective.mesh : self._sprite;
        }
        private flare(picture: InstanceType<typeof Sprite>, gsap: { to(target: object, vars: object): unknown; timeline(options: object): { to(target: object, vars: object, at?: string | number): unknown } }) {
          if (!glowTexture) return;
          if (!this.glow) {
            this.glow = new Sprite(glowTexture);
            this.glow.anchor.set(0.5);
            this.view.addChildAt(this.glow, 0);
            this.shine = new Sprite();
            this.shine.anchor.set(0.5);
            this.shine.blendMode = "add";
            this.view.addChild(this.shine);
          }
          const glow = this.glow;
          const shine = this.shine!;
          shine.texture = picture.texture;
          for (const layer of [glow, shine]) layer.position.copyFrom(picture.position);
          glow.width = picture.width * 0.9;
          glow.height = picture.height * 0.9;
          const glowSize = { x: glow.scale.x, y: glow.scale.y };
          shine.width = picture.width;
          shine.height = picture.height;
          const by = winZoom ?? 1;
          glow.alpha = 0;
          shine.alpha = 0;
          shine.scale.copyFrom(picture.scale);
          const timeline = gsap.timeline({});
          this.flaring = timeline as unknown as { kill(): unknown };
          // The glow swells first, the picture zooms and burns bright, holds, and everything settles back.
          timeline.to(glow, { alpha: 1, duration: 0.2, ease: "power1.out" }, 0);
          timeline.to(glow.scale, { x: glowSize.x * by, y: glowSize.y * by, duration: 0.3, ease: "power2.out" }, 0.1);
          timeline.to(shine.scale, { x: shine.scale.x * by, y: shine.scale.y * by, duration: 0.28, ease: "back.out(2)" }, 0);
          timeline.to(shine, { alpha: 0.75, duration: 0.25, ease: "power2.out" }, 0.12);
          timeline.to(shine, { alpha: 0, duration: 0.35, ease: "power2.in" }, 0.75);
          timeline.to(shine.scale, { x: shine.scale.x, y: shine.scale.y, duration: 0.3, ease: "power2.inOut" }, 0.83);
          timeline.to(glow.scale, { x: glowSize.x, y: glowSize.y, duration: 0.3, ease: "power2.inOut" }, 0.83);
          timeline.to(glow, { alpha: 0, duration: 0.3, ease: "power1.in" }, 0.9);
        }
        private unflare() {
          this.fire.out();
          this.flaring?.kill();
          this.flaring = null;
          for (const layer of [this.glow, this.shine]) {
            if (!layer) continue;
            this.gsap.killTweensOf(layer);
            this.gsap.killTweensOf(layer.scale);
            layer.alpha = 0;
          }
        }
        playWin() {
          const picture = this.picture();
          if (!picture || !winZoom) return super.playWin();
          this.gsap.killTweensOf(picture.scale);
          this.unflare();
          const self = this as unknown as { _perspective?: { isActive: boolean } };
          if (!self._perspective?.isActive) {
            if (flareSet.has(this.symbolId)) this.flare(picture as InstanceType<typeof Sprite>, this.gsap as never);
            if (flameSet.has(this.symbolId)) {
              const shown = picture as InstanceType<typeof Sprite>;
              this.fire.light(this.view, shown, shown.position, { width: shown.width / shown.scale.x, height: shown.height / shown.scale.y }, this.gsap);
            }
          }
          return zoomWin(this.gsap as never, picture, winZoom);
        }
        stopAnimation() {
          const picture = this.picture();
          if (picture) {
            this.gsap.killTweensOf(picture.scale);
            picture.scale.set(1, 1);
          }
          this.unflare();
          super.stopAnimation();
        }
      }
      const sprite = () => (winZoom ? new ZoomSprite({ textures }) : new SpriteSymbol({ textures }));
      // An oversized symbol: its picture, drawn bigger, centred on the cell in a holder the reels never rescale (they
      // reset a symbol's own view on every reuse), so it overhangs the cell by the same amount on each side.
      class OversizedSymbol extends ReelSymbol {
        private readonly holder = new Container();
        private readonly picture = new Sprite();
        private readonly art: Record<string, InstanceType<typeof Texture>>;
        private readonly grow: number;
        /** The cell's size, kept so the picture can be fitted again once it has its texture. */
        private cell = { width: 0, height: 0 };
        constructor(options: { textures: Record<string, InstanceType<typeof Texture>>; grow: number }) {
          super();
          this.art = options.textures;
          this.grow = options.grow;
          this.picture.anchor.set(0.5);
          this.holder.addChild(this.picture);
          this.view.addChild(this.holder);
        }
        protected onActivate(symbolId: string) {
          const texture = this.art[symbolId];
          if (texture) this.picture.texture = texture;
          // Sized before it had this texture (or with the empty one), its scale is wrong: fit it again.
          if (this.cell.width > 0) this.fit();
        }
        protected onDeactivate() {
          this.stopAnimation();
        }
        resize(width: number, height: number) {
          this.cell = { width, height };
          this.fit();
        }
        private fit() {
          this.holder.position.set(this.cell.width / 2, this.cell.height / 2);
          this.picture.width = this.cell.width * this.grow;
          this.picture.height = this.cell.height * this.grow;
        }
        private readonly fire = new FlameRing();
        playWin() {
          if (flameSet.has(this.symbolId)) this.fire.light(this.view, this.holder, this.holder.position, this.cell, this.gsap);
          if (winZoom) return zoomWin(this.gsap as never, this.holder, 1 + (winZoom - 1) * 0.7);
          return new Promise<void>((resolve) => {
            this.gsap.to(this.holder.scale, { x: 1.08, y: 1.08, duration: 0.15, yoyo: true, repeat: 1, ease: "power2.inOut", onComplete: () => resolve() });
          });
        }
        stopAnimation() {
          this.fire.out();
          this.gsap.killTweensOf(this.holder.scale);
          this.holder.scale.set(1, 1);
        }
      }
      // Oversized pictures, drawn at their bigger size so they're sharp once grown. The resolution stays a whole
      // number: at a fractional one PixiJS resizes the canvas to match, and resizing a canvas wipes what's on it.
      const bigTextures = Object.fromEntries(
        Object.entries(oversize ?? {}).flatMap(([symbol, grow]) =>
          grow && symbols.includes(symbol)
            ? [[symbol, new Texture({ source: new CanvasSource({ resource: drawPicture(symbol, Math.round(cellWidth * SHARPNESS * grow), Math.round(CELL * SHARPNESS * grow)), resolution: SHARPNESS }) })]]
            : [],
        ),
      );
      const innerFor = (symbol: string) => {
        const grow = oversize?.[symbol];
        return grow && bigTextures[symbol] ? () => new OversizedSymbol({ textures: bigTextures, grow }) : sprite;
      };
      if (smear) prewarmSpinTextures({ cache: spinTextures, ids: [...symbols], createSymbol: sprite, width: cellWidth, height: CELL });
      const builder = new ReelSetBuilder()
        .reels(reels)
        .visibleCells(rows)
        .symbolSize(cellWidth, CELL)
        .symbolGap(gap, 0)
        .symbols((registry) => {
          for (const symbol of symbols) {
            if (smear) registry.register(symbol, StaticSpinSymbol, { createInner: innerFor(symbol), cache: spinTextures, blurRampMs: 120 });
            else if (oversize?.[symbol] && bigTextures[symbol]) registry.register(symbol, OversizedSymbol, { textures: bigTextures, grow: oversize[symbol]! });
            else registry.register(symbol, winZoom ? ZoomSprite : SpriteSymbol, { textures });
          }
        })
        .weights(Object.fromEntries(symbols.map((symbol) => [symbol, weights[symbol] ?? 1])))
        .speed("normal", { ...SpeedPresets.NORMAL, ...PACES[pace].speed })
        // Turbo: pixi-reels' own fast profile, the reels still stopping left to right, just quickly.
        .speed("turbo", { ...SpeedPresets.TURBO, stopDelay: 90 })
        .initialFrame(grid.map((column) => ({ visible: column })))
        .ticker(app.ticker);
      // Oversized symbols, once landed, are lifted above the reels' clip (and every other symbol), so they overhang
      // the cells round them whole and, with bleed, the reels' top and bottom edges too.
      const lifted = Object.keys(oversize ?? {}).filter((symbol) => symbols.includes(symbol));
      if (lifted.length > 0) builder.symbolData(Object.fromEntries(lifted.map((symbol) => [symbol, { zIndex: 10, unmask: true }])));
      // A landing shaped as two legs: out past the stop, easing off, then back to it, easing in and out.
      // A wind-up: before it drops, the reel lifts and falls back (in place of pixi-reels' own small step back). Should
      // the start be cut short, the reel is put back where it rests.
      const windUp = PACES[pace].windUp;
      if (windUp) {
        builder.phases((factory) =>
          factory.register("start", StartPhase, {
            steps: (steps) =>
              replaceStep(
                steps,
                "pull",
                step("pull", ({ gsap, container, main, signal }) => {
                  const base = container[main];
                  const lift = gsap
                    .timeline({ onComplete: () => void (container[main] = base) })
                    .to(container, { [main]: base - windUp.lift * CELL, duration: windUp.up / 1000, ease: "sine.out" })
                    .to(container, { [main]: base, duration: windUp.down / 1000, ease: "power2.in" });
                  signal.addEventListener("abort", () => {
                    lift.kill();
                    container[main] = base;
                  });
                  return lift;
                }),
              ),
          }),
        );
      }
      const landing = PACES[pace].landing;
      if (landing) {
        builder.phases((factory) =>
          factory.register("stop", StopPhase, {
            steps: (steps) =>
              replaceStep(
                steps,
                "bounce",
                step("bounce", (ctx) =>
                  ctx.phase.bounce({
                    animation: ({ gsap, container, main, base, distance }) =>
                      gsap
                        .timeline()
                        .to(container, { [main]: base + distance, duration: landing.out / 1000, ease: "power2.out" })
                        .to(container, { [main]: base, duration: landing.back / 1000, ease: "sine.inOut" }),
                  }),
                ),
              ),
          }),
        );
      }
      const drive = PACES[pace].drive;
      const reelSet = (drive ? builder.motionModel("drive", drive) : builder).build();
      // The symbols a stopping reel lands on come in sharp: each one the reel puts in place while stopping drops its smear.
      if (smear && PACES[pace].sharpLanding) {
        for (const reel of reelSet.reels) {
          reel.events.on("symbol:created", (_symbol: string, index: number) => {
            const symbol = reel.symbols[index];
            if (reel.isStopping && symbol instanceof StaticSpinSymbol) symbol.onReelAnticipationStart();
          });
        }
      }
      app.stage.addChild(reelSet);
      // Everything on the stage sits below the strip left for bleed, so cell bounds still line up with what's drawn.
      app.stage.position.y = bleed;

      // A symbol filling a reel: its picture, big and stretched tall, on a glowing gold-framed panel the height of the reel.
      const expanded = new Container();
      app.stage.addChild(expanded);
      const motion = motionFor(app);
      const tall = new Map<string, InstanceType<typeof Texture>>();
      const tallTexture = (symbol: string) => {
        let texture = tall.get(symbol);
        if (!texture) {
          const scale = SHARPNESS;
          const canvas = document.createElement("canvas");
          canvas.width = CELL * scale;
          canvas.height = rows * CELL * scale;
          const ctx = canvas.getContext("2d")!;
          const frame = ctx.createLinearGradient(0, 0, canvas.width, 0);
          frame.addColorStop(0, "#8a5a10");
          frame.addColorStop(0.5, "#fff3b0");
          frame.addColorStop(1, "#8a5a10");
          ctx.fillStyle = frame;
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          const inset = 5 * scale;
          const glow = ctx.createRadialGradient(canvas.width / 2, canvas.height / 2, 0, canvas.width / 2, canvas.height / 2, canvas.height * 0.55);
          glow.addColorStop(0, "#ffe9a0");
          glow.addColorStop(0.35, "#e8901e");
          glow.addColorStop(0.75, "#6a2a06");
          glow.addColorStop(1, "#1c0a02");
          ctx.fillStyle = glow;
          ctx.fillRect(inset, inset, canvas.width - inset * 2, canvas.height - inset * 2);
          const art = drawPicture(symbol, CELL * scale * 1.6);
          const width = canvas.width * 1.18;
          const height = canvas.height * 0.66;
          ctx.drawImage(art, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
          texture = new Texture({ source: new CanvasSource({ resource: canvas, resolution: scale }) });
          tall.set(symbol, texture);
        }
        return texture;
      };
      const expand = (reelsToFill: number[], symbol: string) =>
        new Promise<void>((resolve) => {
          const sprites = reelsToFill.map((reel) => {
            const top = reelSet.getCellBounds(reel, 0);
            const sprite = new Sprite(tallTexture(symbol));
            sprite.anchor.set(0.5);
            sprite.position.set(top.x + top.width / 2, (rows * CELL) / 2);
            sprite.width = top.width;
            sprite.height = rows * CELL;
            sprite.alpha = 0;
            expanded.addChild(sprite);
            return { sprite, full: sprite.scale.y };
          });
          if (instantRef.current) {
            for (const { sprite } of sprites) sprite.alpha = 1;
            app.render();
            resolve();
            return;
          }
          motion.expanding += 1;
          motion.wake();
          // Each reel in turn, growing up and down from its middle.
          const started = performance.now();
          const tick = () => {
            const now = performance.now();
            let done = true;
            sprites.forEach(({ sprite, full }, index) => {
              const progress = Math.min(1, Math.max(0, (now - started - index * 350) / 450));
              if (progress < 1) done = false;
              sprite.alpha = Math.min(1, progress * 2);
              sprite.scale.y = full * (0.34 + 0.66 * (1 - (1 - progress) ** 3));
            });
            if (done) {
              app.ticker.remove(tick);
              motion.expanding -= 1;
              motion.settle();
              resolve();
            }
          };
          app.ticker.add(tick);
        });

      // Lines and outlines go on top of the symbols. The reels sit at the stage's origin, so their cell bounds work here as they are.
      // Burning winning symbols, over the reels and under the lines. Each flickers through its frames, about 14 a second.
      const fire = new Container();
      app.stage.addChild(fire);
      const fireTextures = new Map<string, InstanceType<typeof Texture>>();
      const fireTexture = (symbol: string, frame: number, lit: boolean) => {
        const key = `${symbol}:${frame}:${lit}`;
        let texture = fireTextures.get(key);
        if (!texture && burn) {
          texture = new Texture({ source: new CanvasSource({ resource: burn.draw(symbol, CELL * SHARPNESS, frame, lit), resolution: SHARPNESS }) });
          fireTextures.set(key, texture);
        }
        return texture!;
      };
      const burningCells: Array<{ sprite: InstanceType<typeof Sprite>; symbol: string; key: string }> = [];
      let litCells = new Set<string>();
      let fireFrame = 0;
      let fireAt = 0;
      const paintFire = () => {
        // Only swap onto textures already baked (warm-up or lightFire). Building burn canvases here freezes phones.
        for (const cell of burningCells) {
          const ready = fireTextures.get(`${cell.symbol}:${fireFrame}:${litCells.has(cell.key)}`);
          if (ready) cell.sprite.texture = ready;
        }
      };
      const flicker = () => {
        const now = performance.now();
        if (!burn || now - fireAt < 70) return;
        fireAt = now;
        fireFrame = (fireFrame + 1) % burn.frames;
        paintFire();
      };
      // The fire takes a while to work out, so each frame's is done ahead, one at a time after the reels are up,
      // rather than all at once in the middle of a win.
      let warming: ReturnType<typeof setTimeout> | null = null;
      const toWarm = burn ? symbols.flatMap((symbol) => Array.from({ length: burn.frames }, (_, frame) => [symbol, frame] as const)) : [];
      const warmNext = () => {
        warming = null;
        const next = toWarm.shift();
        if (!next || disposed) return;
        // Only the noise layers here — full burn canvases are baked for winning symbols when a win lands.
        burn?.warm(next[0], CELL * SHARPNESS, next[1]);
        warming = setTimeout(warmNext, phone ? 120 : 60);
      };
      if (burn) warming = setTimeout(warmNext, phone ? 2500 : 1500);
      let baking: ReturnType<typeof setTimeout> | null = null;
      const putOut = () => {
        app.ticker.remove(flicker);
        if (baking) clearTimeout(baking);
        baking = null;
        for (const child of fire.removeChildren()) child.destroy();
        burningCells.length = 0;
        litCells = new Set();
      };
      const lightFire = (wins: ReelWin[]) => {
        putOut();
        if (!burn) return;
        const seen = new Set<string>();
        for (const win of wins) {
          for (const [reel, row] of win.cells) {
            const key = `${reel}:${row}`;
            const symbol = landed.current[reel]?.[row];
            if (seen.has(key) || !symbol) continue;
            seen.add(key);
            const box = reelSet.getCellBounds(reel, row);
            const sprite = new Sprite(fireTexture(symbol, 0, false));
            sprite.position.set(box.x, box.y);
            sprite.width = box.width;
            sprite.height = box.height;
            fire.addChild(sprite);
            burningCells.push({ sprite, symbol, key });
          }
        }
        fireFrame = 0;
        if (burningCells.length > 0) slotSound.ignite();
        // Bake the rest of the winning symbols' frames a bit at a time — never all symbols up front, never on the ticker.
        const toBake = Array.from(new Set(burningCells.map((cell) => cell.symbol))).flatMap((symbol) =>
          Array.from({ length: burn.frames - 1 }, (_, i) => [symbol, i + 1] as const),
        );
        const bakeNext = () => {
          baking = null;
          const next = toBake.shift();
          if (!next || disposed || burningCells.length === 0) return;
          fireTexture(next[0], next[1], false);
          fireTexture(next[0], next[1], true);
          if (toBake.length > 0) baking = setTimeout(bakeNext, phone ? 48 : 24);
        };
        if (toBake.length > 0 && !instantRef.current) baking = setTimeout(bakeNext, 24);
        if (!instantRef.current) app.ticker.add(flicker);
      };

      const overlay = new Graphics();
      app.stage.addChild(overlay);
      // The win's tag, over the lines.
      const tags = new Container();
      app.stage.addChild(tags);
      const wipe = () => {
        overlay.clear();
        for (const child of tags.removeChildren()) child.destroy();
      };
      const centre = ([reel, row]: [number, number]) => {
        const box = reelSet.getCellBounds(reel, row);
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      };
      const draw = (win: ReelWin) => {
        wipe();
        // One line's win: a box round each winning cell. (All the wins at once are just their lines.)
        const boxes: Box[] = win.path && !win.paths
          ? win.cells.map(([reel, row]) => {
              const cell = reelSet.getCellBounds(reel, row);
              return { x: cell.x + 3, y: cell.y + 3, width: cell.width - 6, height: cell.height - 6 };
            })
          : [];
        for (const { path, color, ends } of win.paths ?? (win.path ? [{ path: win.path, color: win.color, ends: win.ends }] : [])) {
          const middle = path.map(centre);
          // Out to both edges, at the height of the line's numbers.
          const [left, right] = ends ?? [0, 0];
          const points = [{ x: 0, y: middle[0].y + left * CELL }, ...middle, { x: app.screen.width, y: middle[middle.length - 1].y + right * CELL }];
          // A soft stroke under a thin bright one reads as a glow. Only between the boxes, not across them.
          for (const [width, alpha] of [[7, 0.3], [3, 1]] as const) {
            points.slice(1).forEach((b, index) => {
              const a = points[index];
              for (const [from, to] of outsideBoxes(a, b, boxes)) {
                overlay.moveTo(a.x + (b.x - a.x) * from, a.y + (b.y - a.y) * from);
                overlay.lineTo(a.x + (b.x - a.x) * to, a.y + (b.y - a.y) * to);
              }
            });
            overlay.stroke({ color, width, alpha, cap: "round", join: "round" });
          }
        }
        for (const box of boxes) {
          overlay.rect(box.x, box.y, box.width, box.height).stroke({ color: win.color, width: 9, alpha: 0.3 });
          overlay.rect(box.x, box.y, box.width, box.height).stroke({ color: win.color, width: 4 });
        }
        if (win.label && boxes.length > 0) {
          const text = new Text({ text: win.label, style: { fontFamily: "Arial, Helvetica, sans-serif", fontSize: 19, fontWeight: "800", fill: win.color } });
          const tag = new Graphics();
          const [padX, padY] = [8, 4];
          const first = boxes[0];
          const at = { x: first.x + 6, y: Math.max(0, first.y - (text.height + padY * 2) / 2) };
          tag.rect(at.x, at.y, text.width + padX * 2, text.height + padY * 2).fill({ color: 0x07082a, alpha: 0.92 }).stroke({ color: win.color, width: 3 });
          text.position.set(at.x + padX, at.y + padY);
          tags.addChild(tag, text);
        }
        for (const [reel, row] of win.marks ?? []) {
          const box = reelSet.getCellBounds(reel, row);
          overlay.roundRect(box.x + 4, box.y + 4, box.width - 8, box.height - 8, 16).stroke({ color: win.color, width: 3 });
        }
      };
      // Great Blue TM's look: frames edge to edge, plain lines between their middles, the pay on a black pill.
      const drawFramed = (win: ReelWin) => {
        wipe();
        const single = Boolean(win.path && !win.paths);
        const boxes: Box[] = single ? win.cells.map(([reel, row]) => reelSet.getCellBounds(reel, row)) : [];
        for (const { path, color } of win.paths ?? (win.path ? [{ path: win.path, color: win.color }] : [])) {
          const points = path.map(centre);
          points.slice(1).forEach((b, index) => {
            const a = points[index];
            for (const [from, to] of outsideBoxes(a, b, boxes)) {
              overlay.moveTo(a.x + (b.x - a.x) * from, a.y + (b.y - a.y) * from);
              overlay.lineTo(a.x + (b.x - a.x) * to, a.y + (b.y - a.y) * to);
            }
          });
          overlay.stroke({ color, width: 5, cap: "round", join: "round" });
        }
        for (const box of boxes) overlay.rect(box.x + 2.5, box.y + 2.5, box.width - 5, box.height - 5).stroke({ color: win.color, width: 5 });
        if (win.label && boxes.length > 0) {
          const text = new Text({ text: win.label, style: { fontFamily: "Arial, Helvetica, sans-serif", fontSize: 22, fontWeight: "700", fill: 0xffffff } });
          const first = boxes[0];
          const height = text.height + 6;
          const width = Math.max(first.width * 0.78, text.width + 24);
          const at = { x: first.x + (first.width - width) / 2, y: first.y + first.height - height / 2 };
          const pill = new Graphics().roundRect(at.x, at.y, width, height, height / 2).fill({ color: 0x000000, alpha: 0.9 }).stroke({ color: win.color, width: 2 });
          text.position.set(at.x + (width - text.width) / 2, at.y + (height - text.height) / 2);
          tags.addChild(pill, text);
        }
        for (const [reel, row] of win.marks ?? []) {
          const box = reelSet.getCellBounds(reel, row);
          overlay.rect(box.x + 2.5, box.y + 2.5, box.width - 5, box.height - 5).stroke({ color: win.color, width: 5 });
        }
        app.render();
      };
      const presenter = new WinPresenter(reelSet, {
        dimLosers: false,
        // One pass only unless `loopWins`: looping forever keeps the Pixi ticker (and Sizzling Hot's fire) running until
        // the next spin, which overheated phones with the fire.
        cycles: loopWins && !instantRef.current ? -1 : 1,
        sortByValue: false,
        // A sweep from the left reel, so the eye follows the line.
        stagger: instantRef.current || !sweep ? 0 : 70,
        cycleGap: instantRef.current ? 1400 : 650,
        // Two pulses per cell. A pulse that's cut short never settles, so each one also times out, or the cycle would stall.
        // Burning symbols don't pulse: each win just shows as long.
        symbolAnim: instantRef.current
          ? async () => undefined
          : burn
          ? () => new Promise<void>((resolve) => setTimeout(resolve, phone ? 650 : 900))
          : winZoom
          ? // One zoom, held: up, a hold, back (a little over a second). It times out too, in case it's cut short.
            async (symbol) => {
              if (!disposed) await Promise.race([symbol.playWin(), new Promise((resolve) => setTimeout(resolve, 1300))]);
            }
          : async (symbol) => {
              // Not once the reels are gone (the page was left mid-win): the symbol has nothing left to animate.
              for (let pulse = 0; pulse < 2 && !disposed; pulse += 1) await Promise.race([symbol.playWin(), new Promise((resolve) => setTimeout(resolve, 400))]);
            },
      });
      reelSet.events.on("win:group", (win) => {
        const index = win.id ?? 0;
        const shown = showing.current.wins[index];
        if (shown) {
          draw(shown);
          // A line won across every reel burns on red.
          litCells = new Set(shown.path && shown.cells.length === reels ? shown.cells.map(([reel, row]) => `${reel}:${row}`) : []);
          paintFire();
        }
        showing.current.onShow?.(index);
        // Every win has been shown once: the round is done (cycles: 1 ends after this pass; looping, the rest replay).
        showing.current.shown += 1;
        if (showing.current.shown === showing.current.wins.length) {
          const done = showing.current.onRound;
          showing.current.onRound = undefined;
          done?.();
        }
      });
      // After the single pass: keep the overview (or sole win) drawn with a still fire frame, and stop the ticker.
      reelSet.events.on("win:end", () => {
        app.ticker.remove(flicker);
        const wins = showing.current.wins;
        if (wins.length > 0) {
          const keep = wins[0];
          draw(keep);
          litCells = new Set(keep.path && keep.cells.length === reels ? keep.cells.map(([reel, row]) => `${reel}:${row}`) : []);
          paintFire();
          showing.current.onShow?.(0);
        } else {
          wipe();
        }
        motion.showing = false;
        motion.settle();
      });
      // A thunk as each reel lands, a chime for a star, and the ticking stops when they're all down.
      reelSet.events.on("spin:reelLanded", (reel, landed) => {
        slotSound.reelStop(reel);
        if (landed.includes(scatter)) slotSound.star(reel);
      });
      reelSet.events.on("spin:allLanded", () => {
        slotSound.stopTicking();
        // How long the reels took to land once they had the result: next time the result goes that long before the sound ends.
        const spun = sounding.current;
        if (spun && spun.resultAt > 0 && !skipped.current && !turboRef.current) {
          const took = performance.now() - spun.resultAt;
          if (took > 200 && took < 5000) landingTime[paceName.current] = took;
        }
        // In turbo the reels are down in under a second: the spin sound plays on to its end rather than being cut off.
        endSound(turboRef.current && !skipped.current);
        motion.spinning = false;
        motion.settle();
      });
      // Drawn at a fixed size and scaled to the page's width. PixiJS sets a fixed pixel size on the canvas; this replaces it.
      app.canvas.classList.add("slot-canvas");
      app.canvas.style.width = "100%";
      app.canvas.style.height = "auto";
      if (bleed > 0) {
        // The strips above and below hang outside the box, so the reels themselves fill it as before. A margin's
        // percentage is of the box's width, the canvas's own width here.
        const hang = `calc(-100% * ${bleed} / ${reels * cellWidth + (reels - 1) * gap})`;
        app.canvas.style.marginTop = hang;
        app.canvas.style.marginBottom = hang;
      }
      host.current.appendChild(app.canvas);
      engine.current = {
        app,
        reelSet,
        presenter,
        wipe,
        expanded,
        expand,
        lightFire,
        putOut,
        anticipate: (next) => anticipationForScatters(next.map((column) => ({ visible: column })), { symbol: scatter, trigger: 2 }),
        motion,
        drawFramed,
      };
      // The first frame is drawn, then the reels wait still for the first spin.
      motion.settle();
      // Away from the page: stop drawing. Back: one frame, then still again unless a spin is mid-flight.
      const onVisible = () => {
        if (document.visibilityState !== "visible") {
          app.ticker.stop();
          return;
        }
        motion.wake();
        if (!motion.spinning && !motion.showing && motion.expanding === 0) motion.settle();
      };
      document.addEventListener("visibilitychange", onVisible);
      teardown = () => {
        document.removeEventListener("visibilitychange", onVisible);
        stopFramed();
        motion.spinning = true;
        presenter.destroy();
        reelSet.destroy();
        spinTextures.destroy();
        putOut();
        if (warming) clearTimeout(warming);
        if (baking) clearTimeout(baking);
        fireTextures.forEach((texture) => texture.destroy(true));
        app.destroy(true, { children: true, texture: true });
      };
      // Fetched now, so the first spin's sound starts on the press.
      if (spinSoundRef.current) slotSound.preload(spinSoundRef.current.url);
      onReady();
    })().catch(() => {
      if (!disposed) onFailed();
    });
    return () => {
      disposed = true;
      engine.current = null;
      // Leaving mid-spin: the reels' ticking (or spin sound) stops with them.
      slotSound.stopTicking();
      endSound();
      teardown();
    };
    // Built once; later results arrive through land().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      start() {
        const current = engine.current;
        if (!current) return null;
        stopFramed();
        current.presenter.abort();
        current.wipe();
        current.expanded.removeChildren();
        current.putOut();
        skipped.current = false;
        current.motion.showing = false;
        current.motion.spinning = true;
        current.motion.wake();
        endSound();
        current.reelSet.setSpeed(turboRef.current ? "turbo" : "normal");
        const recorded = spinSoundRef.current;
        if (recorded && !instantRef.current && !document.hidden) {
          // The recorded sound from the press; the reels may stop as soon as they have the result, which land() holds
          // back. In turbo nothing is held back: the turbo profile's short minimum spin, and the sound stops as they land.
          current.reelSet.setMinimumSpinTime(turboRef.current ? null : 0);
          sounding.current = { stop: slotSound.startSample(recorded.url), startedAt: performance.now(), resultAt: 0 };
        } else {
          current.reelSet.setMinimumSpinTime(null);
          if (spinNoiseRef.current) {
            slotSound.spinStart();
            if (!instantRef.current) slotSound.startTicking();
          }
        }
        return current.reelSet.spin().then(() => undefined);
      },
      land(next, now = false) {
        if (!engine.current) return;
        landed.current = next;
        if (pending.current) clearTimeout(pending.current.timer);
        pending.current = null;
        const apply = () => {
          pending.current = null;
          const current = engine.current;
          if (!current) return;
          if (sounding.current) sounding.current.resultAt = performance.now();
          current.reelSet.setResult(next.map((column) => ({ visible: column })));
          if (instantRef.current) {
            current.reelSet.skipSpin();
            return;
          }
          // No teasing with a recorded sound: the reels stop as it ends.
          if (skipped.current || sounding.current) return;
          const tease = current.anticipate(next);
          if (tease.length > 0) current.reelSet.setAnticipation(tease, { ...paceRef.current.tease, slowdown: { from: 0.45, to: 0.25 } });
        };
        const sound = sounding.current;
        const recorded = spinSoundRef.current;
        if (sound && recorded && !now && !skipped.current && !turboRef.current) {
          // Held until the reels, landing from then, come to rest as the sound ends.
          const hold = sound.startedAt + recorded.ms - landingTime[paceName.current] - performance.now();
          if (hold > 0) {
            pending.current = { timer: setTimeout(apply, hold), apply };
            return;
          }
        }
        apply();
      },
      skip() {
        const current = engine.current;
        if (!current || skipped.current) return;
        skipped.current = true;
        // A held result goes now, and the sound stops with the reels slamming down.
        const held = pending.current;
        if (held) {
          clearTimeout(held.timer);
          held.apply();
        }
        sounding.current?.stop();
        // Queued by pixi-reels until setResult() when the server hasn't answered yet; nothing when the reels have stopped.
        current.reelSet.requestSkip();
      },
      expand(reelsToFill, symbol) {
        return engine.current?.expand(reelsToFill, symbol) ?? Promise.resolve();
      },
      present(wins, onShow, onRound) {
        const current = engine.current;
        if (!current || wins.length === 0) {
          onRound?.();
          return;
        }
        showing.current = { wins, onShow, onRound, shown: 0 };
        if (lookRef.current === "framed") {
          // Still drawings, one after another for as long as nobody spins: a frame each, no ticker running.
          stopFramed();
          const step = (index: number) => {
            const now = engine.current;
            if (!now || showing.current.wins !== wins) return;
            now.drawFramed(wins[index]);
            showing.current.onShow?.(index);
            if (index === wins.length - 1 && showing.current.shown === 0) {
              showing.current.shown = 1;
              const done = showing.current.onRound;
              showing.current.onRound = undefined;
              // Once the last has had its moment.
              framedTimer.current = setTimeout(() => {
                done?.();
                if (wins.length > 1) step(0);
              }, instantRef.current ? 0 : FRAMED_STEP_MS);
              return;
            }
            if (wins.length > 1) framedTimer.current = setTimeout(() => step((index + 1) % wins.length), FRAMED_STEP_MS);
          };
          step(0);
          return;
        }
        // One pass of wins, then win:end freezes the frame and stops the ticker.
        current.motion.showing = true;
        current.motion.wake();
        current.lightFire(wins);
        current.presenter.show(wins.map((win, id) => ({ id, cells: win.cells.map(([reelIndex, cellIndex]) => ({ reelIndex, cellIndex })) }))).catch(() => undefined);
      },
      clear() {
        stopFramed();
        showing.current = { wins: [], shown: 0 };
        const current = engine.current;
        if (!current) return;
        current.presenter.abort();
        current.wipe();
        current.expanded.removeChildren();
        current.putOut();
        current.motion.showing = false;
        // What was just taken off is drawn away before the reels go still.
        current.motion.wake();
        current.motion.settle();
      },
    }),
    [],
  );

  return <div ref={host} className="slot-reels" aria-hidden="true" />;
});
