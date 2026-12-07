import type { ReactNode } from "react";
import { LETTER_GAP, letterPath, letteringWidth, linePath } from "./eclipse-letters";

/**
 * The Moon side's free spins card, drawn: "Congratulations! You have won 10 free spins", after the user's design.
 *
 * - Behind it, the temple's top: a cornice of Greek key tiles, gems at its ends and a medallion with a lightning bolt.
 * - A stone frame with an arched top: silver mouldings round a blue band of Greek key tiles, pyramid-cut blue gems in
 *   silver settings and silver scrolls at the corners, square plinths at the foot.
 * - A teal panel of big cracked stones, shadowed under the frame.
 * - The count on a navy bar between two glowing blue tubes, closed by silver brackets with a diamond at each end.
 * - The title letter by letter along the arch: bevelled ice blue with a shine across, a navy outline and a deep edge
 *   beneath. The other lines in gold, yellow above and orange below, with a light rim.
 * - Cyan sky glowing at the sides, pulsing, with lightning striking through it now and then and sparkles twinkling
 *   up; clouds drifting over the foot. The card itself stands still. They move by the SVG's own animation (<animate>),
 *   which Safari runs dependably; CSS animations on shapes inside an SVG it may leave standing. Opacity, sizes and
 *   shifts only. With reduced motion (`still`) nothing moves and no lightning strikes.
 *
 * One SVG at the design's own shape, 1736 by 1058, so it scales as one picture. Plain shapes, gradients and clip
 * paths only, no filters or blend modes (Safari draws it smoothly).
 */

export const W = 1736;
export const H = 1058;
export const CX = W / 2;

export type Point = { x: number; y: number };
type Place = Point & { turn: number };

export const quad = (a: Point, c: Point, b: Point, t: number): Point => ({
  x: (1 - t) ** 2 * a.x + 2 * (1 - t) * t * c.x + t ** 2 * b.x,
  y: (1 - t) ** 2 * a.y + 2 * (1 - t) * t * c.y + t ** 2 * b.y,
});
export const degrees = (from: Point, to: Point) => (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;

/** Points every `step` along a path given as segments (straight, or curved through a control point), skipping `skip` at each corner. */
function along(segments: Array<{ a: Point; b: Point; c?: Point }>, step: number, skip: number): Place[] {
  const places: Place[] = [];
  for (const { a, b, c } of segments) {
    const samples: Point[] = [];
    for (let i = 0; i <= 200; i++) samples.push(c ? quad(a, c, b, i / 200) : { x: a.x + ((b.x - a.x) * i) / 200, y: a.y + ((b.y - a.y) * i) / 200 });
    const lengths = [0];
    for (let i = 1; i < samples.length; i++) lengths.push(lengths[i - 1] + Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y));
    const total = lengths[lengths.length - 1];
    const count = Math.max(1, Math.floor((total - 2 * skip) / step));
    const start = (total - (count - 1) * step) / 2;
    for (let k = 0; k < count; k++) {
      const s = start + k * step;
      let i = 1;
      while (i < lengths.length - 1 && lengths[i] < s) i++;
      const f = (s - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1);
      const p = samples[i - 1];
      const q = samples[i];
      places.push({ x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, turn: degrees(p, q) });
    }
  }
  return places;
}

/** The frame's outlines, outermost first: where each side starts at the top, the arch's control height, and the bottom corners. */
type Outline = { x: number; y: number; c: number; bx: number; by: number };
const FRAME: Outline[] = [
  { x: 44, y: 296, c: 88, bx: 186, by: 1004 }, // dark edge
  { x: 52, y: 302, c: 96, bx: 193, by: 998 }, // outer silver moulding
  { x: 72, y: 322, c: 124, bx: 210, by: 984 }, // the blue band
  { x: 118, y: 364, c: 188, bx: 252, by: 950 }, // inner silver moulding
  { x: 132, y: 376, c: 208, bx: 264, by: 940 }, // dark line
  { x: 140, y: 383, c: 220, bx: 271, by: 934 }, // the stone
];
const framePath = (f: Outline) => `M${f.x},${f.y} Q${CX},${f.c} ${W - f.x},${f.y} L${W - f.bx},${f.by} L${f.bx},${f.by} Z`;
const middle = (a: Outline, b: Outline): Outline => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, c: (a.c + b.c) / 2, bx: (a.bx + b.bx) / 2, by: (a.by + b.by) / 2 });
const segmentsOf = (f: Outline) => [
  { a: { x: f.x, y: f.y }, c: { x: CX, y: f.c }, b: { x: W - f.x, y: f.y } },
  { a: { x: W - f.x, y: f.y }, b: { x: W - f.bx, y: f.by } },
  { a: { x: W - f.bx, y: f.by }, b: { x: f.bx, y: f.by } },
  { a: { x: f.bx, y: f.by }, b: { x: f.x, y: f.y } },
];
/** The key tiles down the middle of the frame's band. */
const BAND_TILES = along(segmentsOf(middle(FRAME[2], FRAME[3])), 58, 52);

/** The temple's cornice behind the title. */
const CORNICE = { left: 196, right: W - 196, top: 26, bottom: 84 };
const CORNICE_TILES = along([{ a: { x: CORNICE.left, y: 55 }, b: { x: CORNICE.right, y: 55 } }], 58, 60).filter((tile) => Math.abs(tile.x - CX) > 120);

/** A Greek key tile: a light square with a dark spiral in it. */
function KeyTile({ x, y, turn, size = 36 }: Place & { size?: number }) {
  return <use href="#ecl-card-tile" x={-size / 2} y={-size / 2} width={size} height={size} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${(((turn % 90) + 135) % 90 - 45).toFixed(1)})`} />;
}

/** A square gem cut to a point (four facets meeting in the middle) in a silver setting; `turn` 45 makes it a diamond. */
function Gem({ x, y, size, turn = 0 }: { x: number; y: number; size: number; turn?: number }) {
  const h = size / 2;
  const g = h * 0.72;
  const tip = { x: -h * 0.08, y: -h * 0.08 };
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn})`}>
      <rect x={-h - 9} y={-h - 9} width={size + 18} height={size + 18} rx={8} fill="#132a66" />
      <rect x={-h - 4} y={-h - 4} width={size + 8} height={size + 8} rx={6} fill="url(#ecl-card-silver)" />
      <rect x={-h + 2} y={-h + 2} width={size - 4} height={size - 4} rx={3} fill="#5b76b4" />
      <rect x={-g - 3} y={-g - 3} width={g * 2 + 6} height={g * 2 + 6} fill="#0c2a6a" />
      <polygon points={`${-g},${-g} ${g},${-g} ${tip.x},${tip.y}`} fill="#a6ecff" />
      <polygon points={`${g},${-g} ${g},${g} ${tip.x},${tip.y}`} fill="#2a8fe8" />
      <polygon points={`${g},${g} ${-g},${g} ${tip.x},${tip.y}`} fill="#0f4fb4" />
      <polygon points={`${-g},${g} ${-g},${-g} ${tip.x},${tip.y}`} fill="#4fc0ff" />
      <polygon points={`${-g},${-g} ${-g * 0.3},${-g} ${tip.x},${tip.y} ${-g},${-g * 0.3}`} fill="#ffffff" opacity={0.35} />
      <circle cx={-g * 0.45} cy={-g * 0.55} r={h * 0.09} fill="#ffffff" opacity={0.8} />
    </g>
  );
}

/** A silver scroll: a ribbon curling into a spiral at each end with a leaf off its back, outlined in dark blue. */
function Scroll({ x, y, scale = 1, flipX = false, flipY = false, turn = 0 }: { x: number; y: number; scale?: number; flipX?: boolean; flipY?: boolean; turn?: number }) {
  const ribbon = "M-6,58 C-30,40 -30,6 -4,-4 C22,-14 44,-36 34,-58 C26,-76 2,-76 -2,-60 C-5,-48 8,-42 15,-50";
  const tail = "M-6,58 C10,72 30,66 30,52 C30,42 20,38 14,44";
  const leaf = "M-14,20 C-40,14 -56,-6 -54,-30 C-40,-14 -26,-8 -12,-6 Z";
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn}) scale(${flipX ? -scale : scale} ${flipY ? -scale : scale})`} strokeLinecap="round" strokeLinejoin="round">
      <path d={leaf} fill="url(#ecl-card-silver)" stroke="#16306a" strokeWidth={5} />
      <path d="M-18,8 C-32,0 -42,-12 -46,-24" fill="none" stroke="#7088c0" strokeWidth={3} />
      {[ribbon, tail].map((d) => (
        <g key={d} fill="none">
          <path d={d} stroke="#16306a" strokeWidth={34} />
          <path d={d} stroke="#7d94cc" strokeWidth={26} />
          <path d={d} stroke="#b9cbf0" strokeWidth={17} transform="translate(-2 -2)" />
          <path d={d} stroke="#eef4ff" strokeWidth={7} transform="translate(-5 -5)" />
          <path d={d} stroke="#ffffff" strokeWidth={2.5} transform="translate(-7 -7)" opacity={0.8} />
        </g>
      ))}
      <circle cx={15} cy={-50} r={11} fill="#dbe6fb" stroke="#16306a" strokeWidth={5} />
      <circle cx={14} cy={44} r={10} fill="#dbe6fb" stroke="#16306a" strokeWidth={5} />
    </g>
  );
}

/** The title's capitals: 138 high and as wide as they're drawn, their baseline on a steep arch, 172 in the middle and
 *  falling to the frame's corners. */
const TITLE_CAP = 1.38;
const TITLE_ARCH = { a: { x: CX - 868, y: 317 }, c: { x: CX, y: 27 }, b: { x: CX + 868, y: 317 } };

/** The title's letters, each set upright on the arch and turned with it, the line centred and narrowed to fit. */
export function titleLetters(title: string, arch: { a: Point; c: Point; b: Point } = TITLE_ARCH, cap = TITLE_CAP, aspect = 1.01, max = 1700) {
  const letters = Array.from(title);
  const sx = Math.min(cap * aspect, max / letteringWidth(title));
  const shapes = letters.map((letter) => letterPath(letter, sx, cap));
  const gap = LETTER_GAP * sx;
  const samples: Point[] = [];
  for (let i = 0; i <= 400; i++) samples.push(quad(arch.a, arch.c, arch.b, i / 400));
  const lengths = [0];
  for (let i = 1; i < samples.length; i++) lengths.push(lengths[i - 1] + Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y));
  const total = shapes.reduce((sum, shape) => sum + shape.width, 0) + gap * (shapes.length - 1);
  let at = (lengths[lengths.length - 1] - total) / 2;
  return shapes.map((shape) => {
    const s = at + shape.width / 2;
    at += shape.width + gap;
    let i = 1;
    while (i < lengths.length - 1 && lengths[i] < s) i++;
    const p = samples[i - 1];
    const q = samples[i];
    const f = (s - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1);
    return { d: shape.d, x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, turn: degrees(p, q) };
  });
}

/** A line of lettering, centred on the card at baseline `y`, capitals `cap` high and `aspect` times as wide as drawn,
 *  narrowed to fit `max`: a dropped shadow, a dark outline, the gradient fill and a rim. */
export function Lettering({ text, x = CX, y, cap, aspect, max, fill, outline, shadow, rim, depth, width }: { text: string; x?: number; y: number; cap: number; aspect: number; max: number; fill: string; outline: string; shadow: string; rim: string; depth: number; width: number }) {
  const sx = Math.min((cap / 100) * aspect, max / letteringWidth(text));
  const { d } = linePath(text, sx, cap / 100);
  return (
    <g transform={`translate(${x} ${y})`} fillRule="evenodd" strokeLinejoin="round">
      <path d={d} transform={`translate(0 ${depth})`} fill={shadow} stroke={shadow} strokeWidth={width + 4} />
      <path d={d} fill={fill} stroke={outline} strokeWidth={width} paintOrder="stroke" />
      <path d={d} fill="none" stroke={rim} strokeWidth={2.5} strokeOpacity={0.7} />
    </g>
  );
}

export const upper = (text: string) => text.toLocaleUpperCase();

/** A group that breathes bigger and smaller about (x, y), once a `dur`. */
export function Pulse({ x, y, by, dur, still, children }: { x: number; y: number; by: number; dur: number; still: boolean; children: ReactNode }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g>
        {still ? null : (
          <animateTransform attributeName="transform" type="scale" values={`1;${by};1`} dur={`${dur}s`} repeatCount="indefinite" calcMode="spline" keyTimes="0;0.5;1" keySplines="0.45 0 0.55 1;0.45 0 0.55 1" />
        )}
        <g transform={`translate(${-x} ${-y})`}>{children}</g>
      </g>
    </g>
  );
}

/** Glints in the sky at the sides and beyond them: x, y, size. */
const SPARKLES = [
  [34, 470, 5], [70, 540, 3], [22, 610, 4], [96, 660, 6], [48, 720, 3], [130, 760, 4], [30, 820, 5], [88, 880, 3], [150, 900, 4],
  [60, 950, 3], [1702, 480, 4], [1660, 560, 6], [1712, 640, 3], [1630, 700, 4], [1690, 770, 5], [1610, 840, 3], [1700, 900, 4],
  [1650, 960, 3], [12, 400, 3], [1724, 420, 3], [-60, 380, 5], [-140, 520, 4], [-200, 700, 6], [-90, 840, 3], [-230, 430, 3],
  [-30, 280, 4], [W + 60, 380, 5], [W + 140, 520, 4], [W + 200, 700, 6], [W + 90, 840, 3], [W + 230, 430, 3], [W + 30, 280, 4],
] as const;

/** A jagged bolt from (x, y) down `length`, leaning by `lean`, with two forks; the same every time for a `seed`. */
export function bolt(x: number, y: number, length: number, lean: number, seed: number): string {
  let state = seed;
  const random = () => (state = (state * 9301 + 49297) % 233280) / 233280;
  const steps = 9;
  const points: Point[] = [{ x, y }];
  for (let i = 0; i < steps; i++) {
    const last = points[points.length - 1];
    points.push({ x: last.x + (lean * length) / steps + (random() - 0.5) * 64, y: last.y + length / steps });
  }
  let d = `M${points.map((point) => `${point.x.toFixed(0)},${point.y.toFixed(0)}`).join(" L")}`;
  for (const from of [3, 6]) {
    let { x: bx, y: by } = points[from];
    d += ` M${bx.toFixed(0)},${by.toFixed(0)}`;
    const away = lean >= 0 ? -1 : 1;
    for (let j = 0; j < 3; j++) {
      bx += away * (18 + random() * 30);
      by += (length / steps) * (0.6 + random() * 0.4);
      d += ` L${bx.toFixed(0)},${by.toFixed(0)}`;
    }
  }
  return d;
}

/** Lightning in the glow at the sides (reaching out past the card): its line, how often it strikes and when it first does. */
const BOLTS = [
  { d: bolt(-150, 250, 600, 0.25, 11), every: 1.6, at: 0.1 },
  { d: bolt(30, 360, 540, -0.18, 23), every: 2.3, at: 0.9 },
  { d: bolt(-270, 480, 500, 0.3, 37), every: 1.9, at: 1.4 },
  { d: bolt(120, 520, 440, -0.3, 41), every: 2.7, at: 0.5 },
  { d: bolt(-70, 680, 380, 0.12, 53), every: 1.4, at: 1.1 },
  { d: bolt(W + 150, 250, 600, -0.25, 61), every: 1.8, at: 0.6 },
  { d: bolt(W - 30, 360, 540, 0.18, 73), every: 2.5, at: 1.6 },
  { d: bolt(W + 270, 480, 500, -0.3, 89), every: 2.1, at: 0.2 },
  { d: bolt(W - 120, 560, 420, 0.3, 97), every: 2.9, at: 1.9 },
  { d: bolt(W + 70, 700, 360, -0.12, 101), every: 1.5, at: 1.2 },
] as const;

/** One puff of cloud: a circle, and whether it's a big billow (which gets a shadow under it) or a small bump on one. */
type Puff = { cx: number; cy: number; r: number; big: boolean };

/** A row of cumulus `tile` wide along baseline `base`: big billows about `size` across, each with smaller bumps
 *  heaped on its top for detail. The same every time for a `seed`. */
function cloudRow(seed: number, tile: number, base: number, size: number): Puff[] {
  let state = seed;
  const random = () => (state = (state * 9301 + 49297) % 233280) / 233280;
  const puffs: Puff[] = [];
  let x = 0;
  while (x < tile) {
    const r = size * (0.55 + random() * 0.55);
    const cy = base - r * (0.3 + random() * 0.35);
    puffs.push({ cx: x, cy, r, big: true });
    const bumps = 1 + Math.floor(random() * 2);
    for (let i = 0; i < bumps; i++) {
      const turn = Math.PI * (1.1 + random() * 0.8);
      const reach = r * (0.45 + random() * 0.35);
      puffs.push({ cx: x + Math.cos(turn) * reach, cy: cy + Math.sin(turn) * reach, r: r * (0.45 + random() * 0.25), big: false });
    }
    x += r * (1.05 + random() * 0.55);
  }
  return puffs;
}

/** A layer of the cloud deck: its row, where it sits, how fast it drifts (seconds to pass one tile), how see-through it
 *  is, and whether it's lit (in front) or dim (behind). */
type CloudLayer = { seed: number; tile: number; base: number; size: number; dur: number; opacity: number; lit: boolean };

/** The soft blobs a cloud deck is drawn with, under ids starting `id`: its body (lit in front, dimmer behind), the
 *  shade under each billow and the light on its tops. Each fades out smoothly to its edge, so blobs melt together. */
function CloudDefs({ id }: { id: string }) {
  const blob = (name: string, color: string, edge: string, core: number) => (
    <radialGradient id={`${id}-${name}`}>
      <stop offset="0" stopColor={color} stopOpacity={core} />
      <stop offset="0.45" stopColor={color} stopOpacity={core * 0.8} />
      <stop offset="0.75" stopColor={edge} stopOpacity={core * 0.35} />
      <stop offset="1" stopColor={edge} stopOpacity="0" />
    </radialGradient>
  );
  return (
    <>
      {blob("lit", "#a9c4e6", "#8eaed6", 0.95)}
      {blob("dim", "#8ba8d2", "#7896c6", 0.9)}
      {blob("shade", "#5d7bb0", "#6584b8", 0.55)}
      {blob("light", "#eef5fd", "#c9dcf2", 0.55)}
    </>
  );
}

/** Layers of cloud drifting left, each at its own pace (the near ones faster), from x `from` to `to`. Each layer is one
 *  row drawn once and repeated a tile apart, sliding by exactly a tile each pass so the loop never jumps. */
function CloudDeck({ id, layers, from, to, still }: { id: string; layers: CloudLayer[]; from: number; to: number; still: boolean }) {
  return (
    <>
      {layers.map((layer, index) => {
        const row = `${id}-row${index}`;
        const puffs = cloudRow(layer.seed, layer.tile, layer.base, layer.size);
        const copies: number[] = [];
        for (let k = Math.floor(from / layer.tile) - 1; k * layer.tile < to + layer.tile; k++) copies.push(k * layer.tile);
        return (
          <g key={row} opacity={layer.opacity}>
            <defs>
              {/* Shade under the billows, their bodies, then light catching the tops of the big ones and their bumps. */}
              <g id={row}>
                {puffs.filter((puff) => puff.big).map((puff, i) => (
                  <ellipse key={`s${i}`} cx={puff.cx.toFixed(1)} cy={(puff.cy + puff.r * 0.5).toFixed(1)} rx={(puff.r * 1.25).toFixed(1)} ry={(puff.r * 0.7).toFixed(1)} fill={`url(#${id}-shade)`} />
                ))}
                {puffs.map((puff, i) => (
                  <circle key={`b${i}`} cx={puff.cx.toFixed(1)} cy={puff.cy.toFixed(1)} r={(puff.r * 1.15).toFixed(1)} fill={`url(#${id}-${layer.lit ? "lit" : "dim"})`} />
                ))}
                {layer.lit
                  ? puffs.filter((puff) => puff.big).map((puff, i) => (
                      <ellipse key={`l${i}`} cx={(puff.cx - puff.r * 0.1).toFixed(1)} cy={(puff.cy - puff.r * 0.3).toFixed(1)} rx={(puff.r * 1.05).toFixed(1)} ry={(puff.r * 0.6).toFixed(1)} fill={`url(#${id}-light)`} />
                    ))
                  : null}
              </g>
            </defs>
            <g>
              {still ? null : <animateTransform attributeName="transform" type="translate" values={`0 0;${-layer.tile} 0`} dur={`${layer.dur}s`} begin={`${-index * 7}s`} repeatCount="indefinite" />}
              {copies.map((x) => (
                <use key={x} href={`#${row}`} x={x} />
              ))}
            </g>
          </g>
        );
      })}
    </>
  );
}

/** The card's clouds over the frame's foot: a dim layer behind, two lit ones in front. */
const CARD_CLOUDS: CloudLayer[] = [
  { seed: 7, tile: 1400, base: 1020, size: 95, dur: 90, opacity: 0.7, lit: false },
  { seed: 19, tile: 1200, base: 1060, size: 105, dur: 60, opacity: 0.78, lit: true },
  { seed: 31, tile: 1000, base: 1115, size: 100, dur: 40, opacity: 0.85, lit: true },
];

/** An endless SVG animation of one attribute; `begin` may be negative, to start part way through. */
export function Loop({ name, values, dur, begin = 0, times, eased = false }: { name: string; values: string; dur: number; begin?: number; times?: string; eased?: boolean }) {
  const steps = values.split(";").length - 1;
  const ease = eased ? { calcMode: "spline", keySplines: Array(steps).fill("0.45 0 0.55 1").join(";"), keyTimes: times ?? Array.from({ length: steps + 1 }, (_, i) => (i / steps).toFixed(3)).join(";") } : times ? { keyTimes: times } : {};
  return <animate attributeName={name} values={values} dur={`${dur}s`} begin={`${begin}s`} repeatCount="indefinite" {...ease} />;
}

/** The same for a shift (translate), for clouds and sparkles. */
export function Drift({ values, dur, begin = 0, times, eased = false }: { values: string; dur: number; begin?: number; times?: string; eased?: boolean }) {
  const steps = values.split(";").length - 1;
  const ease = eased ? { calcMode: "spline", keySplines: Array(steps).fill("0.45 0 0.55 1").join(";"), keyTimes: times ?? Array.from({ length: steps + 1 }, (_, i) => (i / steps).toFixed(3)).join(";") } : times ? { keyTimes: times } : {};
  return <animateTransform attributeName="transform" type="translate" values={values} dur={`${dur}s`} begin={`${begin}s`} repeatCount="indefinite" {...ease} />;
}

/** `value` goes on the bar: the free spins won as they start, what they paid when they're over. */
export function EclipseFreeSpinsCard({ value, title, won, spins, press, still = false }: { value: string; title: string; won: string; spins: string; press: string; still?: boolean }): ReactNode {
  const gold = { fill: "url(#ecl-card-gold)", outline: "#1c0300", shadow: "#8a2306", rim: "#c93000" };
  const letters = titleLetters(upper(title));
  const bar = { left: CX - 472, right: CX + 472, top: 500, bottom: 722 };
  return (
    <svg className="ecl-free-card" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title} ${won} ${value} ${spins}`}>
      <defs>
        <linearGradient id="ecl-card-silver" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#eef4ff" />
          <stop offset="0.45" stopColor="#afc3ea" />
          <stop offset="1" stopColor="#6a84c2" />
        </linearGradient>
        <linearGradient id="ecl-card-moulding" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#dbe6ff" />
          <stop offset="0.5" stopColor="#9fb5e3" />
          <stop offset="1" stopColor="#5d78b8" />
        </linearGradient>
        <linearGradient id="ecl-card-band" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4677cc" />
          <stop offset="1" stopColor="#21438c" />
        </linearGradient>
        <linearGradient id="ecl-card-tile-face" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#e6efff" />
          <stop offset="1" stopColor="#97b0e2" />
        </linearGradient>
        <symbol id="ecl-card-tile" viewBox="0 0 40 40" overflow="visible">
          <rect x="0" y="0" width="40" height="40" rx="3" fill="#1d3c80" />
          <rect x="2" y="2" width="36" height="36" rx="2" fill="url(#ecl-card-tile-face)" />
          <path d="M8,33 V8 H32 V30 H14 V14 H26 V24 H20" fill="none" stroke="#3460b4" strokeWidth="3.6" strokeLinejoin="miter" />
        </symbol>
        <radialGradient id="ecl-card-stone" cx="0.5" cy="0.55" r="0.7">
          <stop offset="0" stopColor="#066483" />
          <stop offset="0.6" stopColor="#00517a" />
          <stop offset="1" stopColor="#003a62" />
        </radialGradient>
        <pattern id="ecl-card-stones" width="300" height="124" patternUnits="userSpaceOnUse" x="40" y="22" patternTransform="scale(1.25)">
          <path d="M0,2 H300 M0,64 H300 M118,2 V64 M262,2 V64 M60,64 V124 M196,64 V124" stroke="#002c4c" strokeWidth="6" strokeOpacity="0.45" fill="none" />
          <path d="M0,7 H300 M0,69 H300 M123,7 V60 M267,7 V60 M65,69 V120 M201,69 V120" stroke="#3aa6c8" strokeWidth="2" strokeOpacity="0.14" fill="none" />
          <path d="M150,18 l22,12 l-4,14 l16,10 M30,84 l18,-8 l12,12 l20,-4 M226,92 l-14,10 l6,14 M40,24 l10,16" stroke="#002c4c" strokeWidth="3.5" strokeOpacity="0.35" fill="none" strokeLinejoin="round" />
          <path d="M250,30 l-12,14 l8,10 M100,100 l14,6 M280,96 l-16,-6 l-6,14" stroke="#002c4c" strokeWidth="2.5" strokeOpacity="0.28" fill="none" strokeLinejoin="round" />
          <rect x="132" y="10" width="120" height="48" rx="6" fill="#3a8fab" opacity="0.08" />
          <rect x="72" y="72" width="116" height="46" rx="6" fill="#061e33" opacity="0.08" />
        </pattern>
        <clipPath id="ecl-card-stone-clip">
          <path d={framePath(FRAME[5])} />
        </clipPath>
        <linearGradient id="ecl-card-stone-shade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#031529" stopOpacity="0.8" />
          <stop offset="0.16" stopColor="#031529" stopOpacity="0" />
          <stop offset="0.86" stopColor="#031529" stopOpacity="0" />
          <stop offset="1" stopColor="#031529" stopOpacity="0.5" />
        </linearGradient>
        {/* Gold: pale yellow at the top, a band of orange above the middle, bright yellow below, burnt at the foot. */}
        <linearGradient id="ecl-card-gold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fffbb4" />
          <stop offset="0.14" stopColor="#ffff80" />
          <stop offset="0.25" stopColor="#fff05a" />
          <stop offset="0.31" stopColor="#f77303" />
          <stop offset="0.44" stopColor="#f98a06" />
          <stop offset="0.55" stopColor="#ffbc27" />
          <stop offset="0.66" stopColor="#ffee30" />
          <stop offset="0.92" stopColor="#fff82b" />
          <stop offset="1" stopColor="#e06a10" />
        </linearGradient>
        {/* The count's gold: polished, pale yellow over its top third, burnished orange through the middle, gold below. */}
        <linearGradient id="ecl-card-count" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fffa6a" />
          <stop offset="0.06" stopColor="#fff488" />
          <stop offset="0.34" stopColor="#fff384" />
          <stop offset="0.44" stopColor="#f9d84a" />
          <stop offset="0.52" stopColor="#eeb512" />
          <stop offset="0.6" stopColor="#d78506" />
          <stop offset="0.68" stopColor="#c87202" />
          <stop offset="0.8" stopColor="#dc9008" />
          <stop offset="0.96" stopColor="#ebb208" />
          <stop offset="1" stopColor="#b85a00" />
        </linearGradient>
        {/* Ice: white-cyan above, a bright shine across the middle, deep blue under it, lighter at the foot. */}
        <linearGradient id="ecl-card-ice" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#00d3f0" />
          <stop offset="0.12" stopColor="#03ebfa" />
          <stop offset="0.27" stopColor="#03fdff" />
          <stop offset="0.34" stopColor="#40fffe" />
          <stop offset="0.39" stopColor="#ccffff" />
          <stop offset="0.45" stopColor="#9bffff" />
          <stop offset="0.5" stopColor="#0ef5fc" />
          <stop offset="0.68" stopColor="#0ef5fc" />
          <stop offset="0.76" stopColor="#07d9f4" />
          <stop offset="0.86" stopColor="#02aceb" />
          <stop offset="0.95" stopColor="#0097e6" />
          <stop offset="1" stopColor="#4eedfb" />
        </linearGradient>
        <linearGradient id="ecl-card-ice-edge" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0a2887" />
          <stop offset="1" stopColor="#0130a9" />
        </linearGradient>
        <linearGradient id="ecl-card-bar" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#04114c" />
          <stop offset="0.08" stopColor="#04114c" />
          <stop offset="0.13" stopColor="#0940d8" />
          <stop offset="0.19" stopColor="#05298d" />
          <stop offset="0.28" stopColor="#041d74" />
          <stop offset="0.6" stopColor="#031762" />
          <stop offset="1" stopColor="#05155b" />
        </linearGradient>
        <linearGradient id="ecl-card-tube" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#c4ecff" />
          <stop offset="0.3" stopColor="#62bdff" />
          <stop offset="0.7" stopColor="#2f86ec" />
          <stop offset="1" stopColor="#1c4cbc" />
        </linearGradient>
        <radialGradient id="ecl-card-glow">
          <stop offset="0" stopColor="#bdfcff" stopOpacity="1" />
          <stop offset="0.28" stopColor="#62eeff" stopOpacity="0.85" />
          <stop offset="0.6" stopColor="#22b8ea" stopOpacity="0.4" />
          <stop offset="1" stopColor="#1590d0" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="ecl-card-glow-core">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.95" />
          <stop offset="0.45" stopColor="#c6fdff" stopOpacity="0.6" />
          <stop offset="1" stopColor="#7ff0ff" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="ecl-card-sparkle">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.4" stopColor="#e6fdff" stopOpacity="0.8" />
          <stop offset="1" stopColor="#bff6ff" stopOpacity="0" />
        </radialGradient>
        <CloudDefs id="ecl-card-cloud" />
        <linearGradient id="ecl-card-fog" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8fb2d8" stopOpacity="0" />
          <stop offset="0.4" stopColor="#8fb2d8" stopOpacity="0.35" />
          <stop offset="1" stopColor="#86a8d0" stopOpacity="0.7" />
        </linearGradient>
        <radialGradient id="ecl-card-medallion" cx="0.4" cy="0.35">
          <stop offset="0" stopColor="#2f6fc4" />
          <stop offset="1" stopColor="#0d2462" />
        </radialGradient>
      </defs>

      {/* The sky glowing cyan at the sides, pulsing; lightning strikes through it now and then; sparkles twinkle up. */}
      {[-1, 1].map((side) => {
        const edge = side < 0 ? 0 : W;
        return (
          <g key={side}>
            {still ? null : <Loop name="opacity" values="0.8;1;0.85;1;0.75;0.95;0.8" dur={side < 0 ? 1.7 : 2.1} />}
            <ellipse cx={edge + side * 60} cy={620} rx={380} ry={560} fill="url(#ecl-card-glow)">
              {still ? null : <Loop name="rx" values="350;410;350" dur={3.2} begin={side < 0 ? 0 : -1.1} eased />}
            </ellipse>
            <ellipse cx={edge - side * 30} cy={660} rx={130} ry={400} fill="url(#ecl-card-glow-core)" />
          </g>
        );
      })}
      {still
        ? null
        : BOLTS.map(({ d, every, at }) => (
            // A strike: two quick flashes, then dark until the next.
            <g key={d} opacity={0} fill="none" strokeLinecap="round" strokeLinejoin="round">
              <Loop name="opacity" values="0;1;0.2;1;0.6;0;0" times="0;0.02;0.05;0.08;0.13;0.18;1" dur={every} begin={at} />
              <path d={d} stroke="#7ff0ff" strokeOpacity={0.4} strokeWidth={30} />
              <path d={d} stroke="#b4f8ff" strokeWidth={10} />
              <path d={d} stroke="#ffffff" strokeWidth={4} />
            </g>
          ))}
      {SPARKLES.map(([x, y, r], index) => {
        const dur = 2.4 + (index % 5) * 0.45;
        const begin = -((index * 0.83) % dur);
        return (
          <g key={`${x}:${y}`}>
            {still ? null : (
              <>
                <Drift values="0 24;0 -70" dur={dur} begin={begin} />
                <Loop name="opacity" values="0;1;0" times="0;0.4;1" dur={dur} begin={begin} />
              </>
            )}
            <circle cx={x} cy={y} r={r * 1.6} fill="url(#ecl-card-sparkle)" />
          </g>
        );
      })}

      {/* The temple's top behind the title: a cornice of key tiles between silver mouldings, gems at its ends, scrolls
          and a lightning medallion in its middle. In shade, as it stands back. */}
      <g opacity={0.82}>
        <rect x={CORNICE.left - 6} y={CORNICE.top - 6} width={CORNICE.right - CORNICE.left + 12} height={CORNICE.bottom - CORNICE.top + 12} rx={6} fill="#0d1f52" />
        <rect x={CORNICE.left} y={CORNICE.top} width={CORNICE.right - CORNICE.left} height={10} fill="url(#ecl-card-moulding)" />
        <rect x={CORNICE.left} y={CORNICE.top + 10} width={CORNICE.right - CORNICE.left} height={CORNICE.bottom - CORNICE.top - 20} fill="url(#ecl-card-band)" />
        <rect x={CORNICE.left} y={CORNICE.bottom - 10} width={CORNICE.right - CORNICE.left} height={10} fill="url(#ecl-card-moulding)" />
        {CORNICE_TILES.map((tile, index) => (
          <KeyTile key={index} {...tile} size={30} />
        ))}
        <Scroll x={CX - 112} y={40} scale={0.62} turn={90} flipY />
        <Scroll x={CX + 112} y={40} scale={0.62} turn={-90} />
        <circle cx={CX} cy={34} r={50} fill="#13306e" />
        <circle cx={CX} cy={34} r={44} fill="url(#ecl-card-silver)" />
        <circle cx={CX} cy={34} r={34} fill="url(#ecl-card-medallion)" />
        <polygon points={`${CX + 6},${6} ${CX - 14},${38} ${CX - 1},${38} ${CX - 8},${62} ${CX + 15},${28} ${CX + 2},${28}`} fill="#56e0ff" stroke="#0b2a6a" strokeWidth={3} strokeLinejoin="round" />
        <Gem x={CORNICE.left - 8} y={50} size={56} />
        <Gem x={CORNICE.right + 8} y={50} size={56} />
      </g>

      {/* The frame: dark edge, silver moulding, the blue band with its key tiles, the inner moulding, a dark line, the stone. */}
      <path d={framePath(FRAME[0])} fill="#0f2560" stroke="#0a1c4c" strokeWidth={8} strokeLinejoin="round" />
      <path d={framePath(FRAME[1])} fill="url(#ecl-card-moulding)" />
      <path d={framePath(FRAME[1])} fill="none" stroke="#ffffff" strokeOpacity={0.5} strokeWidth={3} transform="translate(0 3)" />
      <path d={framePath(FRAME[2])} fill="url(#ecl-card-band)" stroke="#1b3a80" strokeWidth={4} />
      {BAND_TILES.map((tile, index) => (
        <KeyTile key={index} {...tile} />
      ))}
      <path d={framePath(FRAME[3])} fill="url(#ecl-card-moulding)" stroke="#1b3a80" strokeWidth={4} />
      <path d={framePath(FRAME[4])} fill="#0a2150" />
      <path d={framePath(FRAME[5])} fill="url(#ecl-card-stone)" />
      <path d={framePath(FRAME[5])} fill="url(#ecl-card-stones)" />
      <g clipPath="url(#ecl-card-stone-clip)">
        <path d={framePath(FRAME[5])} fill="url(#ecl-card-stone-shade)" />
        {/* Shadow cast inward by the frame all round. */}
        <path d={framePath(FRAME[5])} fill="none" stroke="#031529" strokeOpacity={0.45} strokeWidth={60} />
        <path d={framePath(FRAME[5])} fill="none" stroke="#031529" strokeOpacity={0.35} strokeWidth={24} />
      </g>

      {/* The glow spilling over the frame's sides, flickering with the storm. */}
      {[-1, 1].map((side) => (
        <ellipse key={side} cx={side < 0 ? 40 : W - 40} cy={650} rx={110} ry={360} fill="url(#ecl-card-glow-core)" opacity={0.4}>
          {still ? null : <Loop name="opacity" values="0.3;0.5;0.32;0.48;0.3" dur={side < 0 ? 1.7 : 2.1} />}
        </ellipse>
      ))}

      {/* The corners: gems turned with the arch and scrolls below them at the top; scrolls and gems on plinths at the foot. */}
      <Scroll x={92} y={432} scale={1.1} />
      <Scroll x={W - 92} y={432} scale={1.1} flipX />
      <Scroll x={210} y={858} scale={1.05} flipY />
      <Scroll x={W - 210} y={858} scale={1.05} flipX flipY />
      <Gem x={92} y={326} size={84} turn={-14} />
      <Gem x={W - 92} y={326} size={84} turn={14} />
      <rect x={168} y={938} width={88} height={86} rx={6} fill="#132a66" />
      <rect x={174} y={944} width={76} height={74} rx={4} fill="url(#ecl-card-silver)" />
      <rect x={W - 256} y={938} width={88} height={86} rx={6} fill="#132a66" />
      <rect x={W - 250} y={944} width={76} height={74} rx={4} fill="url(#ecl-card-silver)" />
      <Gem x={212} y={981} size={58} />
      <Gem x={W - 212} y={981} size={58} />

      {/* The count's bar: navy between two glowing blue tubes, closed by silver brackets, with a diamond at each end. */}
      <rect x={bar.left - 4} y={bar.top - 4} width={bar.right - bar.left + 8} height={bar.bottom - bar.top + 8} rx={16} fill="#0a1a5a" />
      <rect x={bar.left} y={bar.top + 14} width={bar.right - bar.left} height={bar.bottom - bar.top - 28} fill="url(#ecl-card-bar)" />
            <rect x={bar.left + 10} y={bar.bottom - 24} width={bar.right - bar.left - 20} height={4} fill="#3b5fe0" opacity={0.6} />
      {[bar.top, bar.bottom - 22].map((y) => (
        <g key={y}>
          <rect x={bar.left} y={y} width={bar.right - bar.left} height={22} rx={11} fill="url(#ecl-card-tube)" stroke="#0d2a7a" strokeWidth={3} />
          <rect x={bar.left + 18} y={y + 4} width={bar.right - bar.left - 36} height={3} rx={1.5} fill="#ffffff" opacity={0.85} />
          <rect x={bar.left + 6} y={y - 5} width={bar.right - bar.left - 12} height={32} rx={16} fill="none" stroke="#5ec4ff" strokeOpacity={0.25} strokeWidth={6} />
        </g>
      ))}
      {[
        { x: bar.left, flip: false },
        { x: bar.right, flip: true },
      ].map(({ x, flip }) => (
        <g key={x} transform={`translate(${x} 0) scale(${flip ? -1 : 1} 1)`}>
          <path d={`M14,${bar.top - 8} C-6,${bar.top + 40} -6,${bar.bottom - 40} 14,${bar.bottom + 8} L-20,${bar.bottom - 30} L-20,${bar.top + 30} Z`} fill="url(#ecl-card-silver)" stroke="#16306a" strokeWidth={5} strokeLinejoin="round" />
          <path d={`M-30,${(bar.top + bar.bottom) / 2 - 60} L-74,${(bar.top + bar.bottom) / 2} L-30,${(bar.top + bar.bottom) / 2 + 60} L-14,${(bar.top + bar.bottom) / 2} Z`} fill="url(#ecl-card-silver)" stroke="#16306a" strokeWidth={5} strokeLinejoin="round" />
          <Scroll x={6} y={bar.top + 22} scale={0.72} turn={-90} flipY />
          <Scroll x={6} y={bar.bottom - 22} scale={0.72} turn={90} />
          <Gem x={-80} y={(bar.top + bar.bottom) / 2} size={76} turn={45} />
        </g>
      ))}

      {/* The title, letter by letter, breathing bigger and smaller: its deep edge first (so no letter's edge falls over
          its neighbour), then the letters in ice blue with a navy outline, then a light rim. */}
      <Pulse x={CX} y={160} by={1.045} dur={1} still={still}>
        <g fillRule="evenodd" strokeLinejoin="round">
          {letters.map(({ d, x, y, turn }, index) => (
            <g key={`edge${index}`} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${turn.toFixed(2)})`}>
              <path d={d} transform="translate(3 20)" fill="#000723" stroke="#000723" strokeWidth={18} />
              <path d={d} transform="translate(1 10)" fill="url(#ecl-card-ice-edge)" stroke="#0a2887" strokeWidth={16} />
            </g>
          ))}
          {letters.map(({ d, x, y, turn }, index) => (
            <g key={`face${index}`} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${turn.toFixed(2)})`}>
              <path d={d} fill="url(#ecl-card-ice)" stroke="#081968" strokeWidth={12} paintOrder="stroke" />
              <path d={d} fill="none" stroke="#c8fdff" strokeOpacity={0.6} strokeWidth={2.5} />
            </g>
          ))}
        </g>
      </Pulse>

      {/* The gold lines, and the white one under them, breathing like the title. */}
      <Lettering text={upper(won)} y={447} cap={86} aspect={1.04} max={900} width={10} depth={7} {...gold} />
      <Lettering text={upper(value)} y={669} cap={112} aspect={1} max={780} width={5} depth={5} fill="url(#ecl-card-count)" outline="#3a1400" shadow="#01051c" rim="#fff6b0" />
      <Lettering text={upper(spins)} y={865} cap={92} aspect={1.055} max={1000} width={10} depth={7} {...gold} />
      <Pulse x={CX} y={917} by={1.09} dur={1} still={still}>
        <Lettering text={upper(press)} y={930} cap={27} aspect={1.13} max={700} width={6} depth={3} fill="#ffffff" outline="#06123a" shadow="#020820" rim="#ffffff" />
      </Pulse>

      {/* Clouds over the foot: a thin fog, and layers of billowing cloud drifting past. */}
      <rect x={-300} y={940} width={W + 600} height={H - 940 + 80} fill="url(#ecl-card-fog)" />
      <CloudDeck id="ecl-card-cloud" layers={CARD_CLOUDS} from={-300} to={W + 300} still={still} />
    </svg>
  );
}

/** The bank of clouds along the whole bottom of the game while the card shows, over the card's foot and under the
 *  game's buttons: thick storm-blue cloud, darker below, billowing up into puffs lit white and cyan on top, rolling
 *  slowly in layers. It fills its box, cropping its sides rather than stretching. */
const BANK_W = 2400;
const BANK_H = 420;
/** The bank's layers: dim cloud behind, lit billows in front, the nearest drifting fastest. */
const BANK_CLOUDS: CloudLayer[] = [
  { seed: 11, tile: 1600, base: 330, size: 120, dur: 100, opacity: 0.7, lit: false },
  { seed: 23, tile: 1400, base: 390, size: 130, dur: 70, opacity: 0.78, lit: true },
  { seed: 43, tile: 1200, base: 460, size: 120, dur: 46, opacity: 0.85, lit: true },
];

export function EclipseCloudBank({ still = false }: { still?: boolean }): ReactNode {
  return (
    <svg className="ecl-cloud-bank" viewBox={`0 0 ${BANK_W} ${BANK_H}`} preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id="ecl-bank-mist" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8fb2d8" stopOpacity="0" />
          <stop offset="0.4" stopColor="#8fb2d8" stopOpacity="0.35" />
          <stop offset="1" stopColor="#7d9dca" stopOpacity="0.75" />
        </linearGradient>
        <CloudDefs id="ecl-bank-cloud" />
      </defs>
      <rect x={-200} y={140} width={BANK_W + 400} height={BANK_H - 140} fill="url(#ecl-bank-mist)" />
      <CloudDeck id="ecl-bank-cloud" layers={BANK_CLOUDS} from={-200} to={BANK_W + 200} still={still} />
    </svg>
  );
}
