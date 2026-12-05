"use client";

import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import type { EclipseProfile } from "../lib/api";

/**
 * The flash when the side changes, drawn over the reel frame, as in the user's recording (18.54.41), frame by frame.
 * The new side is already in place when it starts.
 *  - Moon: sparks flicker on the sides of the frame; the medallion flares white and a cyan light floods the frame
 *    (brightest at 83-117 ms) with rays fanning down from it; at 50 ms lightning shoots from the medallion along the
 *    top, nearly straight, and runs down the sides (the left first), round the whole frame by 150 ms; thick and
 *    branching on the frame's border until 300 ms (the frame glowing cyan), then only arcs over the top, gone by 420 ms.
 *  - Sun: a fireball on the medallion and a glowing line round the inside of the frame; an orange light floods it
 *    (brightest at 60-110 ms) with warm rays; flames spread from the medallion along the top and down the sides until
 *    the whole frame burns (170-230 ms); the fire turns to lava lines, which break up into red embers, gone by 420 ms,
 *    while the fireball becomes a ring of fire on the medallion.
 * The lightning and the fire crackle: every screen frame (lightning) or two (fire) they're drawn afresh, each drawing
 * a layer of its own that is only shown for its moment, so nothing is redrawn while it plays. Lines are drawn in the frame picture's
 * own units (1437 by 941), so they fit either frame at any size. Its parent gives it a new key for each switch and
 * takes it away on `onDone`.
 */
const W = 1437;
const H = 941;
/** The line the fire follows: the inside edge of the frame's border, where it meets the reels. */
const EDGE = { left: 40, right: 1384, top: 86, bottom: 876 };
/** The medallion at the top of the frame, where the rays, the flare and the fireball are. */
const MEDALLION = { x: W / 2, y: 40 };
const { left: L, right: R, top: T, bottom: B } = EDGE;
const M = MEDALLION.x;
/** How long one drawing of the lightning or fire shows. */
const TICK = 33;

type Rand = () => number;
type Point = [number, number];

/** A small seeded random, so a switch's drawings stay the same while it plays. */
function seeded(seed: number): Rand {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A jagged line from one point to another: short steps, each pushed sideways by a random walk that stays within
 * `amp`, with the odd sharp spike, plus a few short forks off it, mostly in towards the reels.
 */
function bolt(rand: Rand, [x1, y1]: Point, [x2, y2]: Point, { step = 16, amp = 22, forks = 0 } = {}) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy);
  if (length < 1) return "";
  const steps = Math.max(2, Math.ceil(length / step));
  const nx = -dy / length;
  const ny = dx / length;
  const points: Point[] = [];
  let off = (rand() - 0.5) * amp;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    off = Math.max(-amp, Math.min(amp, off + (rand() - 0.5) * amp * 1.2));
    const spike = rand() < 0.12 ? (rand() - 0.5) * amp * 2.2 : 0;
    points.push([x1 + dx * t + nx * (off + spike), y1 + dy * t + ny * (off + spike)]);
  }
  let d = `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}`;
  for (let f = 0; f < forks; f++) {
    const [sx, sy] = points[1 + Math.floor(rand() * (points.length - 2))];
    // The half-loops run clockwise on the right and anticlockwise on the left; either way "in" is towards the middle.
    const towardsMiddle = Math.sign((W / 2 - sx) * nx + (H / 2 - sy) * ny) || 1;
    const side = rand() < 0.7 ? towardsMiddle : -towardsMiddle;
    const angle = Math.atan2(ny * side, nx * side) + (rand() - 0.5) * 1.3;
    let [x, y] = [sx, sy];
    d += `M${x.toFixed(1)} ${y.toFixed(1)}`;
    const segments = 3 + Math.floor(rand() * 4);
    for (let s = 0; s < segments; s++) {
      const a = angle + (rand() - 0.5) * 1.2;
      const l = 12 + rand() * 20;
      x += Math.cos(a) * l;
      y += Math.sin(a) * l;
      d += `L${x.toFixed(1)} ${y.toFixed(1)}`;
    }
  }
  return d;
}

/**
 * The two ways round the frame from the medallion: out along the top to the corner, down the side, and along the
 * bottom to the middle. The lightning and the fire grow along these, both sides at once.
 */
const HALF_LOOPS: Point[][] = [
  [[M + 62, 62], [R, T], [R, B], [M, B]],
  [[M - 62, 62], [L, T], [L, B], [M, B]],
];

/** The stretch of a path from `from` to `to`, as fractions of its length, as straight pieces. */
function stretch(path: Point[], from: number, to: number): [Point, Point][] {
  const lengths = path.slice(1).map((point, i) => Math.hypot(point[0] - path[i][0], point[1] - path[i][1]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const pieces: [Point, Point][] = [];
  let at = 0;
  lengths.forEach((length, i) => {
    const start = Math.max(from * total, at);
    const end = Math.min(to * total, at + length);
    if (end > start) {
      const [ax, ay] = path[i];
      const [bx, by] = path[i + 1];
      const p = (s: number): Point => [ax + ((bx - ax) * (s - at)) / length, ay + ((by - ay) * (s - at)) / length];
      pieces.push([p(start), p(end)]);
    }
    at += length;
  });
  return pieces;
}

/**
 * One drawing of lightning or fire round the frame: `reach` of the way round from the medallion on both sides,
 * `strands` lines on top of each other, and `gaps` of it missing (it breaks up as it dies down).
 */
function round(rand: Rand, { reach = 1, strands = 1, gaps = 0, step = 16, amp = 22, forks = 0 }) {
  let d = "";
  for (const path of HALF_LOOPS) {
    for (let strand = 0; strand < strands; strand++) {
      let at = 0;
      while (at < reach) {
        const piece = gaps > 0 ? 0.03 + rand() * 0.07 : reach;
        const end = Math.min(reach, at + piece);
        // `forks` is per 400 units of line; later strands wander a little wider.
        if (rand() >= gaps) for (const [a, b] of stretch(path, at, end)) d += bolt(rand, a, b, { step, amp: amp * (1 + strand * 0.25), forks: Math.round((forks * Math.hypot(b[0] - a[0], b[1] - a[1])) / 400) });
        at = end;
      }
    }
  }
  return d;
}

/** Short bits of glowing line along the edges, mostly the sides and the bottom: the embers of the Sun's fire. */
function embers(rand: Rand, count: number) {
  let d = "";
  for (let i = 0; i < count; i++) {
    const side = rand();
    const along = rand();
    const [x, y]: Point =
      side < 0.3 ? [L + (rand() - 0.5) * 36, T + along * (B - T)] : side < 0.6 ? [R + (rand() - 0.5) * 36, T + along * (B - T)] : side < 0.9 ? [L + along * (R - L), B + (rand() - 0.5) * 30] : [L + along * (R - L), T + (rand() - 0.5) * 30];
    d += bolt(rand, [x, y], [x + (rand() - 0.5) * 60, y + (rand() - 0.5) * 60], { step: 8, amp: 7 });
  }
  return d;
}

/** Where the Moon's lightning runs: along the frame's border itself, a little out from the reels, as in the recording. */
const MOON_EDGE = { left: 30, right: 1407, top: 76, bottom: 878 };
/** The Moon's lightning is drawn afresh every screen frame (60 a second), as in the recording. */
const MOON_TICK = 17;

/**
 * A lightning line from `a` to `b`: the midpoint pushed sideways by a random amount, then each half's midpoint by half
 * as much, and so on down to short steps, so it has big bends with sharp little kinks along them, like real lightning.
 */
function crackle(rand: Rand, a: Point, b: Point, push: number, points: Point[]) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (length < 20) {
    points.push(b);
    return;
  }
  const nx = -(b[1] - a[1]) / length;
  const ny = (b[0] - a[0]) / length;
  const off = (rand() * 2 - 1) * push;
  const mid: Point = [(a[0] + b[0]) / 2 + nx * off, (a[1] + b[1]) / 2 + ny * off];
  crackle(rand, a, mid, push * 0.55, points);
  crackle(rand, mid, b, push * 0.55, points);
}

const line = (points: Point[]) => `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}`;

/** One of the three stretches of the way round from the medallion: along the top, down the side, along the bottom. */
type Stretch = "T" | "S" | "B";
/** A piece of lightning: on which stretch, from and to where along it (0-1), and how wild it is (1 is normal). */
type Span = [Stretch, number, number, number?];

/**
 * One drawing's lightning on one half of the frame (right or left): each span's line wanders off the border in a
 * few big bends (`hump` pushes them out from the frame, as when it arcs over the top at the end), then crackles along
 * them; `forks` short branches per 400 units shoot off it.
 */
function moonHalf(rand: Rand, right: boolean, spans: Span[], { hump = 0, forks = 0, gaps = 0 }) {
  const { left, right: r, top, bottom } = MOON_EDGE;
  const x = right ? r : left;
  const corners: Record<Stretch, [Point, Point, Point]> = {
    // From, to, and the way out from the frame.
    T: [[M + (right ? 60 : -60), 66], [x, top], [0, -1]],
    S: [[x, top], [x, bottom], [right ? 1 : -1, 0]],
    B: [[x, bottom], [M, bottom], [0, 1]],
  };
  let d = "";
  let forked = "";
  for (const [stretch, from, to, wild = 1] of spans) {
    if (gaps > 0 && rand() < gaps) continue;
    const [[ax, ay], [bx, by], [ox, oy]] = corners[stretch];
    const at = (f: number): Point => [ax + (bx - ax) * f, ay + (by - ay) * f];
    const length = Math.hypot(bx - ax, by - ay) * (to - from);
    // Big bends every 90-130 units, wandering up to about 40 either side (more if it's wild), held to the border at
    // the corners so the stretches join up.
    const bends = Math.max(1, Math.round(length / (90 + rand() * 40)));
    const way: Point[] = [];
    let off = 0;
    for (let i = 0; i <= bends; i++) {
      const f = from + ((to - from) * i) / bends;
      const pinned = (i === 0 && from === 0) || (i === bends && to === 1);
      off = Math.max(-44, Math.min(44, off + (rand() * 2 - 1) * 32)) * wild;
      const out = pinned ? 0 : off + (hump > 0 && rand() < 0.5 ? hump * (25 + rand() * 45) * (stretch === "B" ? -1 : 1) : 0);
      const [px, py] = at(f);
      way.push([px + ox * out, py + oy * out]);
    }
    const points: Point[] = [way[0]];
    for (let i = 1; i < way.length; i++) {
      const seg = Math.hypot(way[i][0] - way[i - 1][0], way[i][1] - way[i - 1][1]);
      crackle(rand, way[i - 1], way[i], seg * 0.2 * wild, points);
    }
    d += line(points);
    // Branches: short crackling lines off a point on it, at an angle, either side.
    const count = Math.round((forks * length) / 400 + rand() * 0.6 * forks);
    for (let f = 0; f < count && points.length > 3; f++) {
      const i = 1 + Math.floor(rand() * (points.length - 2));
      const [sx, sy] = points[i];
      const dir = Math.atan2(by - ay, bx - ax) + (rand() < 0.5 ? 1 : -1) * (0.5 + rand() * 0.7) + (rand() < 0.5 ? Math.PI : 0);
      const reach = 30 + rand() * 50;
      const end: Point = [sx + Math.cos(dir) * reach, sy + Math.sin(dir) * reach];
      const branch: Point[] = [[sx, sy]];
      crackle(rand, [sx, sy], end, reach * 0.3, branch);
      forked += line(branch);
    }
  }
  return { d, forked };
}

/**
 * The Moon's lightning, one drawing per screen frame, as in the recording: sparks on the sides; at 50 ms lines shoot
 * from the medallion along the top, nearly straight; the left side fills down faster than the right; the whole frame
 * by 150 ms, thick and branching until 300 ms; then only arcs over the top, fading out by 420 ms.
 */
function moonDrawings(rand: Rand): Drawing[] {
  const FULL: Span[] = [["T", 0, 1], ["S", 0, 1], ["B", 0, 1]];
  // [from, right half, left half, strands, alpha, {hump, forks}]
  type Tick = [number, Span[], Span[], number, number, { hump?: number; forks?: number }?];
  const top = (wild: number, from = 0, to = 1): Span => ["T", from, to, wild];
  const ticks: Tick[] = [
    [0, [["S", 0.08, 0.2]], [["S", 0.14, 0.26]], 1, 0.75],
    [17, [["S", 0.1, 0.21]], [], 1, 0.6],
    [33, [["S", 0.27, 0.4]], [["S", 0.3, 0.43]], 1, 0.85],
    [50, [top(0.35), ["S", 0.15, 0.32]], [top(0.35), ["S", 0, 0.36]], 1, 1],
    [67, [top(0.4), ["S", 0, 0.38]], [top(0.4), ["S", 0, 0.5]], 1, 1],
    [83, [top(0.45), ["S", 0, 0.45], ["S", 0.55, 0.66]], [top(0.45), ["S", 0, 0.64]], 1, 1, { forks: 0.5 }],
    [100, [top(0.5), ["S", 0, 0.52], ["S", 0.6, 0.75]], [top(0.5), ["S", 0, 0.8]], 1, 1, { forks: 0.5 }],
    [117, [top(0.6), ["S", 0, 0.72], ["S", 0.8, 0.9]], [top(0.6), ["S", 0, 1], ["B", 0, 0.12]], 1, 1, { forks: 0.7 }],
    [133, [top(0.7), ["S", 0, 1], ["B", 0, 0.3]], [top(0.7), ["S", 0, 1], ["B", 0, 0.45]], 1, 1, { forks: 0.8 }],
    [150, FULL, FULL, 1, 1, { forks: 1 }],
    [167, FULL, FULL, 2, 1, { forks: 1 }],
    [183, FULL, FULL, 2, 1, { hump: 0.5, forks: 1 }],
    [200, FULL, FULL, 2, 1, { forks: 1 }],
    [217, FULL, FULL, 2, 1, { hump: 0.5, forks: 1 }],
    [233, FULL, FULL, 2, 1, { forks: 1 }],
    [250, FULL, FULL, 2, 1, { hump: 0.4, forks: 1 }],
    [267, FULL, FULL, 2, 1, { forks: 1.2 }],
    [283, FULL, FULL, 2, 1, { hump: 0.5, forks: 1.8 }],
    [300, FULL, FULL, 3, 1, { forks: 1.8 }],
    [317, [top(1, 0.15), ["S", 0, 0.08], ["B", 0, 0.25]], [top(1, 0.3), ["S", 0, 0.1]], 2, 1, { hump: 1, forks: 0.5 }],
    [333, [top(1, 0.3), ["B", 0, 0.15]], [top(1, 0.35), ["S", 0, 0.08]], 2, 1, { hump: 1, forks: 0.3 }],
    [350, [top(1, 0.5)], [top(1, 0.5), ["S", 0, 0.05]], 1, 0.9, { hump: 1 }],
    [367, [top(1, 0.55, 0.95)], [top(1, 0.6)], 1, 0.75, { hump: 1 }],
    [383, [top(1, 0.6, 0.9)], [top(1, 0.65, 0.95)], 1, 0.55, { hump: 0.8 }],
    [400, [top(1, 0.7, 0.9)], [top(1, 0.7, 0.85)], 1, 0.35, { hump: 0.6 }],
  ];
  return ticks.map(([from, right, left, strands, alpha, { hump = 0, forks = 0 } = {}]) => {
    let d = "";
    let forked = "";
    for (let strand = 0; strand < strands; strand++) {
      // Extra strands cross the first, with stretches missing (fewer when it's at its thickest).
      for (const [isRight, spans] of [[true, right], [false, left]] as const) {
        const half = moonHalf(rand, isRight, spans, { hump, forks: strand === 0 ? forks : forks / 2, gaps: strand === 0 ? 0 : strands > 2 ? 0.3 : 0.55 });
        d += half.d;
        forked += half.forked;
      }
    }
    return { from, look: "bolt", alpha, d, forks: forked, length: MOON_TICK };
  });
}

/** How a drawing is drawn: lightning; the Sun's flames, lava and embers. */
type Look = "bolt" | "flame" | "lava" | "ember";
type Drawing = { from: number; look: Look; d: string; alpha: number; forks?: string; length?: number };

/** The drawings for one switch, each shown for one tick from `from`, as in the recording. */
function drawings(side: EclipseProfile, rand: Rand): Drawing[] {
  if (side === "MOON") return moonDrawings(rand);
  const fire: Drawing[] = (
    [
      [33, 0.18],
      [67, 0.3],
      [100, 0.4],
      [133, 0.6],
      [167, 0.85],
      [200, 1],
    ] as const
  ).map(([from, reach]) => ({ from, look: "flame", alpha: 1, d: round(rand, { reach, strands: 2, step: 15, amp: 20 }) }));
  const lava: Drawing[] = (
    [
      [217, 0, 2, 1],
      [250, 0.2, 2, 0.95],
      [283, 0.5, 1, 0.85],
    ] as const
  ).map(([from, gaps, strands, alpha]) => ({ from, look: "lava", alpha, d: round(rand, { gaps, strands, step: 12, amp: 14 }) }));
  const ash: Drawing[] = (
    [
      [317, 60, 1],
      [350, 42, 0.8],
      [383, 22, 0.55],
    ] as const
  ).map(([from, count, alpha]) => ({ from, look: "ember", alpha, d: embers(rand, count) }));
  return [...fire, ...lava, ...ash];
}

export function EclipseSwitchFx({ side, seed, onDone }: { side: EclipseProfile; seed: number; onDone: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const done = useRef(onDone);
  done.current = onDone;

  // Gone once every part has played (with a limit, in case a browser never says). Asked of each part in turn: older
  // Safari can't list a whole subtree's animations at once.
  useEffect(() => {
    let live = true;
    const finish = () => live && done.current();
    const parts = box.current ? [box.current, ...Array.from(box.current.querySelectorAll("*"))] : [];
    const animations = parts.flatMap((part) => part.getAnimations?.() ?? []);
    const limit = setTimeout(finish, 1200);
    if (animations.length > 0) void Promise.allSettled(animations.map((animation) => animation.finished)).then(finish);
    return () => {
      live = false;
      clearTimeout(limit);
    };
  }, []);

  const edge = side === "MOON" ? MOON_EDGE : EDGE;
  const edgeBox = { x: edge.left, y: edge.top, width: edge.right - edge.left, height: edge.bottom - edge.top };
  const frames = useMemo(() => drawings(side, seeded(seed * 7919 + (side === "SUN" ? 3 : 1))), [side, seed]);

  // Each layer is drawn once; as it plays only opacity (or the flare's size) changes, which browsers do on the
  // graphics card. No SVG filters or blending, which Safari redraws on every frame.
  return (
    <div ref={box} className={`ecl-switch-fx is-${side.toLowerCase()}`} aria-hidden="true">
      <div className="ecl-switch-light">
        <span className="ecl-switch-wash" />
        <span className="ecl-switch-rays" />
      </div>
      {/* The glowing line round the inside of the frame (the Sun's), or the frame lit cyan by the lightning (the Moon's). */}
      <svg className="ecl-switch-edge" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <g fill="none">
          <rect {...edgeBox} className="is-halo" />
          <rect {...edgeBox} className="is-glow" />
          <rect {...edgeBox} className="is-core" />
        </g>
      </svg>
      {frames.map((frame) => (
        <svg
          key={frame.from}
          className={`ecl-switch-tick is-${frame.look}`}
          style={{ animationDelay: `${frame.from}ms`, animationDuration: `${(frame.length ?? TICK) + 1}ms` } as CSSProperties}
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
        >
          <g fill="none" strokeLinecap="round" strokeLinejoin="round" opacity={frame.alpha}>
            <path d={frame.d} className="is-halo" />
            <path d={frame.d} className="is-glow" />
            <path d={frame.d} className="is-line" />
            <path d={frame.d} className="is-core" />
            {frame.forks ? (
              <g className="is-forks">
                <path d={frame.forks} className="is-halo" />
                <path d={frame.forks} className="is-glow" />
                <path d={frame.forks} className="is-line" />
                <path d={frame.forks} className="is-core" />
              </g>
            ) : null}
          </g>
        </svg>
      ))}
      {/* On the medallion: the Moon's white star with a streak of light along the top of the frame; the Sun's fireball,
          which then burns on as a ring of fire. */}
      <div className="ecl-switch-flare">
        {side === "MOON" ? <span className="ecl-switch-streak" /> : null}
        <span className="ecl-switch-star" />
      </div>
      {side === "SUN" ? <span className="ecl-switch-ring" /> : null}
    </div>
  );
}
