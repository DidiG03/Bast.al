"use client";

import { useEffect, useState, type ReactNode } from "react";

/**
 * The storm before the Moon side's free spins card: a dark veil rolls over the game, banks of storm cloud surge in
 * (a bright cyan one from the bottom left, a great teal one from the right) with lightning, a white flash, then the
 * clouds clear (pale billows sinking away) to show the card.
 *
 * The clouds are pictures painted here, once, on canvases: cumulus shapes (soft puffs heaped together) broken up by
 * fractal noise so their edges and insides billow, and lit from above, so each billow's top catches the light and its
 * underside falls into shadow. After that the storm only moves and fades pictures (transforms and opacity), which
 * Safari plays smoothly. No SVG filters or blend modes.
 */

type RGB = readonly [number, number, number];
/** A cloud's colours: in shadow, its body, and where the light catches it. */
type Tone = { shadow: RGB; body: RGB; light: RGB };
/** A puff of a cloud's shape, in fractions of the picture's width (x, r) and height (y). */
type Puff = { x: number; y: number; r: number };
type CloudSpec = { width: number; height: number; seed: number; puffs: Puff[]; tone: Tone; alpha: number; grain: number };

/** Seeded random numbers, the same every time for a seed. */
function seeded(seed: number) {
  let state = seed % 2147483647 || 1;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

/** Smooth value noise on a lattice, about 0 to 1. */
function valueNoise(seed: number) {
  const random = seeded(seed);
  const values = new Float32Array(256).map(() => random());
  const perm = new Uint8Array(512);
  const order = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = order[i & 255];
  const at = (x: number, y: number) => values[perm[(perm[x & 255] + y) & 511]];
  return (x: number, y: number) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    const top = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * u;
    const bottom = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * u;
    return top + (bottom - top) * v;
  };
}

/** Fractal noise: `octaves` layers of value noise, each twice as fine and half as strong; about 0 to 1. */
function fractal(noise: (x: number, y: number) => number, x: number, y: number, octaves: number) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let total = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise(x * freq, y * freq) * amp;
    total += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / total;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix = (a: RGB, b: RGB, t: number) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Paints one cloud picture and returns it as an image address. */
function paintCloud({ width, height, seed, puffs, tone, alpha, grain }: CloudSpec): string {
  // Its rough shape: the puffs drawn as soft white discs, added together; the canvas's opacity is the density.
  const shape = document.createElement("canvas");
  shape.width = width;
  shape.height = height;
  const sctx = shape.getContext("2d")!;
  sctx.globalCompositeOperation = "lighter";
  for (const puff of puffs) {
    const x = puff.x * width;
    const y = puff.y * height;
    const r = puff.r * width;
    const gradient = sctx.createRadialGradient(x, y, 0, x, y, r);
    gradient.addColorStop(0, "rgba(255,255,255,0.7)");
    gradient.addColorStop(0.6, "rgba(255,255,255,0.45)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    sctx.fillStyle = gradient;
    sctx.beginPath();
    sctx.arc(x, y, r, 0, Math.PI * 2);
    sctx.fill();
  }
  const base = sctx.getImageData(0, 0, width, height).data;
  const baseAt = (x: number, y: number) => {
    const cx = Math.min(width - 1, Math.max(0, Math.round(x)));
    const cy = Math.min(height - 1, Math.max(0, Math.round(y)));
    return Math.min(1, base[(cy * width + cx) * 4 + 3] / 255);
  };

  // The density: the shape read through a warp (so its outline billows like cauliflower rather than running round
  // the discs), broken up by fractal noise, and faded out toward the picture's edges so it never ends in a line.
  const warpX = valueNoise(seed + 7);
  const warpY = valueNoise(seed + 13);
  const coarse = valueNoise(seed);
  const fine = valueNoise(seed + 101);
  const scale = grain / width;
  const pull = width * 0.07;
  const density = new Float32Array(width * height);
  const texture = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const v = y / height;
    const fadeY = smooth(0, 0.14, v) * smooth(0, 0.1, 1 - v);
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const fade = fadeY * smooth(0, 0.12, u) * smooth(0, 0.12, 1 - u);
      const i = y * width + x;
      const wx = x + (fractal(warpX, x * scale * 1.6, y * scale * 1.6, 4) - 0.5) * pull * 2;
      const wy = y + (fractal(warpY, x * scale * 1.6, y * scale * 1.6, 4) - 0.5) * pull * 2;
      const n = fractal(coarse, x * scale * 2.2, y * scale * 2.2, 5);
      density[i] = Math.min(1, Math.max(0, (baseAt(wx, wy) - 0.2 + (n - 0.5) * 0.35) * 2.4)) * fade;
      texture[i] = fractal(fine, x * scale * 5, y * scale * 5, 4);
    }
  }

  // Lit from above and a little to the right, broadly: the density is compared with its average further toward the
  // light, at three distances, so whole billows are lit on top and shadowed beneath, with fine billowing on them.
  const out = document.createElement("canvas");
  out.width = width;
  out.height = height;
  const octx = out.getContext("2d")!;
  const image = octx.createImageData(width, height);
  const pixels = image.data;
  const step = Math.max(3, Math.round(width / 70));
  const sample = (x: number, y: number) => density[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const d = density[i];
      if (d <= 0.002) continue;
      let toward = 0;
      for (const k of [1, 2.5, 5]) toward += sample(x + Math.round(step * k * 0.3), y - Math.round(step * k));
      toward /= 3;
      let lit = 0.44 + (d - toward) * 2.2 + (texture[i] - 0.5) * 0.3 - (y / height - 0.45) * 0.55;
      lit = Math.min(1, Math.max(0, lit));
      const color = lit < 0.5 ? mix(tone.shadow, tone.body, smooth(0, 0.5, lit)) : mix(tone.body, tone.light, smooth(0.5, 1, lit));
      const o = i * 4;
      pixels[o] = color[0];
      pixels[o + 1] = color[1];
      pixels[o + 2] = color[2];
      pixels[o + 3] = 255 * alpha * smooth(0.03, 0.5, d);
    }
  }
  octx.putImageData(image, 0, 0);
  return out.toDataURL("image/png");
}

/** A heap of cumulus across a picture: big billows low down, smaller ones piled on them, thinning toward `edge`. */
function heap(seed: number, { rows, across, low, high, size, lean = 0 }: { rows: number; across: number; low: number; high: number; size: number; lean?: number }): Puff[] {
  const random = seeded(seed);
  const puffs: Puff[] = [];
  for (let row = 0; row < rows; row++) {
    const t = rows === 1 ? 0 : row / (rows - 1);
    const y = low + (high - low) * t;
    const r = size * (1 - t * 0.35);
    const count = Math.round(across * (1 - t * 0.3));
    for (let k = 0; k < count; k++) {
      const x = (k + 0.5) / count + (random() - 0.5) * (0.9 / count) + lean * t;
      puffs.push({ x, y: y + (random() - 0.5) * r * 0.6, r: r * (0.85 + random() * 0.5) });
    }
  }
  return puffs;
}

/** The storm's pictures. */
type StormArt = { veil: string; cyan: string; teal: string; clearing: string; clearingCyan: string };

const TONES = {
  veil: { shadow: [30, 52, 68], body: [56, 88, 104], light: [96, 140, 156] },
  cyan: { shadow: [30, 104, 142], body: [52, 182, 224], light: [160, 244, 255] },
  teal: { shadow: [50, 88, 104], body: [74, 152, 178], light: [140, 226, 244] },
  clearing: { shadow: [118, 122, 162], body: [178, 182, 220], light: [240, 242, 255] },
} satisfies Record<string, Tone>;

let art: StormArt | null = null;
let painting: Promise<StormArt> | null = null;
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Paints the storm's pictures, a picture per task so the page stays responsive; once, then kept. */
export function prepareStorm(): Promise<StormArt> {
  if (art) return Promise.resolve(art);
  if (painting) return painting;
  painting = (async () => {
    await nextTask();
    const veil = paintCloud({ width: 560, height: 360, seed: 3, tone: TONES.veil, alpha: 0.78, grain: 4, puffs: heap(3, { rows: 5, across: 7, low: 0.9, high: 0.1, size: 0.2 }) });
    await nextTask();
    const cyan = paintCloud({ width: 640, height: 440, seed: 11, tone: TONES.cyan, alpha: 1, grain: 5, puffs: heap(11, { rows: 5, across: 8, low: 0.86, high: 0.32, size: 0.12, lean: -0.08 }) });
    await nextTask();
    const teal = paintCloud({ width: 720, height: 480, seed: 29, tone: TONES.teal, alpha: 1, grain: 5, puffs: heap(29, { rows: 6, across: 9, low: 0.88, high: 0.14, size: 0.11, lean: 0.05 }) });
    await nextTask();
    const clearing = paintCloud({ width: 720, height: 320, seed: 47, tone: TONES.clearing, alpha: 0.95, grain: 5, puffs: heap(47, { rows: 4, across: 9, low: 0.85, high: 0.4, size: 0.1 }) });
    await nextTask();
    const clearingCyan = paintCloud({ width: 560, height: 320, seed: 59, tone: TONES.cyan, alpha: 0.95, grain: 5, puffs: heap(59, { rows: 4, across: 6, low: 0.85, high: 0.38, size: 0.13 }) });
    art = { veil, cyan, teal, clearing, clearingCyan };
    return art;
  })();
  return painting;
}

/** A jagged lightning bolt from (x, y) down `length`, in a 1000 by 1000 box, with a fork; the same every time for a `seed`. */
function bolt(x: number, y: number, length: number, lean: number, seed: number): string {
  const random = seeded(seed);
  const points: Array<[number, number]> = [[x, y]];
  for (let i = 0; i < 8; i++) {
    const [px, py] = points[points.length - 1];
    points.push([px + (lean * length) / 8 + (random() - 0.5) * 70, py + length / 8]);
  }
  let d = `M${points.map(([px, py]) => `${px.toFixed(0)},${py.toFixed(0)}`).join(" L")}`;
  let [fx, fy] = points[3];
  d += ` M${fx.toFixed(0)},${fy.toFixed(0)}`;
  for (let j = 0; j < 3; j++) {
    fx += (lean >= 0 ? 1 : -1) * (40 + random() * 50);
    fy += 40 + random() * 30;
    d += ` L${fx.toFixed(0)},${fy.toFixed(0)}`;
  }
  return d;
}
const BOLTS = [bolt(300, -20, 520, 0.3, 7), bolt(760, -20, 420, -0.35, 13), bolt(140, 80, 480, 0.15, 21)];

/** How long the whole storm takes, in seconds; the card should go up under the flash, about half way. */
export const STORM_SECONDS = 1.9;
/** When the flash covers everything, in milliseconds from the start: the moment to put the card up under it. */
export const STORM_COVERED_MS = 900;

/** The storm over the whole game; `onDone` once it has cleared. Nothing shows until its pictures are painted. */
export function EclipseStormSweep({ onDone }: { onDone: () => void }): ReactNode {
  const [ready, setReady] = useState<StormArt | null>(art);
  useEffect(() => {
    let live = true;
    if (!ready) void prepareStorm().then((painted) => live && setReady(painted));
    return () => {
      live = false;
    };
  }, [ready]);
  if (!ready) return null;
  return (
    <div className="ecl-storm" aria-hidden="true" onAnimationEnd={(event) => event.target === event.currentTarget && onDone()}>
      <span className="ecl-storm-glow" />
      <img className="ecl-storm-veil" src={ready.veil} alt="" />
      <img className="ecl-storm-teal" src={ready.teal} alt="" />
      <img className="ecl-storm-cyan" src={ready.cyan} alt="" />
      <svg className="ecl-storm-bolts" viewBox="0 0 1000 1000" preserveAspectRatio="none">
        {BOLTS.map((d, index) => (
          <g key={d} className={`ecl-storm-bolt is-${index}`} fill="none" strokeLinecap="round" strokeLinejoin="round">
            <path d={d} stroke="#8ff0ff" strokeOpacity={0.35} strokeWidth={16} />
            <path d={d} stroke="#d8fbff" strokeWidth={5} />
            <path d={d} stroke="#ffffff" strokeWidth={2} />
          </g>
        ))}
      </svg>
      <span className="ecl-storm-flash" />
      <img className="ecl-storm-clear is-cyan" src={ready.clearingCyan} alt="" />
      <img className="ecl-storm-clear" src={ready.clearing} alt="" />
    </div>
  );
}
