"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * The Sun card's lava panel and its fire, painted on canvases (eclipse-sun-card.tsx lays them under its SVG), after
 * the user's recording of the card:
 *
 * - The lava: big soft stones, dark plum to maroon, lighter on their tops, red light lying on them round the veins.
 *   The veins are few and bold: from a junction, three thick red cracks fork out and taper away to nothing, glowing,
 *   brightest where they meet. Painted once; a second canvas holds only the veins' glow and breathes.
 * - The fire: tongues of flame streaming up and outward off the outside of the frame's sides, yellow-white where they
 *   start, orange, then red as they thin and go, with sparks flying. A particle fire: each tongue a streak of light
 *   stretched along its flight, added together so where they crowd it burns white.
 *
 * Canvas compositing ("lighter") only; no CSS or SVG filters or blend modes, so Safari keeps it smooth. With reduced
 * motion the fire is drawn once, standing, and the glow doesn't breathe.
 */

type Point = { x: number; y: number };

/** A seeded random, the same every time for a seed. */
function seeded(seed: number) {
  let state = seed;
  return () => (state = (state * 9301 + 49297) % 233280) / 233280;
}

/** Cells round points scattered on a loose grid (each cell the ground nearest its point), as polygons, and the edges
 *  between them, each once. */
function voronoi(width: number, height: number, step: number, seed: number) {
  const random = seeded(seed);
  const points: Point[] = [];
  const rows = Math.ceil(height / (step * 0.8)) + 2;
  const cols = Math.ceil(width / step) + 2;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      points.push({ x: -step + c * step + (r % 2 ? step / 2 : 0) + (random() - 0.5) * step * 0.6, y: -step * 0.4 + r * step * 0.8 + (random() - 0.5) * step * 0.5 });
    }
  }
  const cells: Point[][] = [];
  const edges: Array<{ a: Point; b: Point }> = [];
  points.forEach((p, i) => {
    let poly: Point[] = [
      { x: -step * 3, y: -step * 3 },
      { x: width + step * 3, y: -step * 3 },
      { x: width + step * 3, y: height + step * 3 },
      { x: -step * 3, y: height + step * 3 },
    ];
    const near: number[] = [];
    points.forEach((q, j) => {
      if (j !== i && Math.hypot(q.x - p.x, q.y - p.y) < step * 2.6) near.push(j);
    });
    for (const j of near) {
      const q = points[j];
      const nx = q.x - p.x;
      const ny = q.y - p.y;
      const mid = (nx * (p.x + q.x)) / 2 + (ny * (p.y + q.y)) / 2;
      const side = (v: Point) => nx * v.x + ny * v.y - mid;
      const out: Point[] = [];
      for (let k = 0; k < poly.length; k++) {
        const u = poly[k];
        const v = poly[(k + 1) % poly.length];
        const su = side(u);
        const sv = side(v);
        if (su <= 0) out.push(u);
        if (su <= 0 !== sv <= 0) {
          const t = su / (su - sv);
          out.push({ x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t });
        }
      }
      poly = out;
    }
    cells.push(poly);
    for (let k = 0; k < poly.length; k++) {
      const u = poly[k];
      const v = poly[(k + 1) % poly.length];
      const mx = (u.x + v.x) / 2;
      const my = (u.y + v.y) / 2;
      const j = near.find((n) => Math.abs(Math.hypot(mx - p.x, my - p.y) - Math.hypot(mx - points[n].x, my - points[n].y)) < 0.5);
      if (j !== undefined && j > i) edges.push({ a: u, b: v });
    }
  });
  return { cells, edges };
}

/** One vein: from a junction along a gently bent line, `width` thick where it starts and tapering to a point. */
function vein(from: Point, to: Point, width: number, bend: number): Point[] {
  const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const nx = -(to.y - from.y) / len;
  const ny = (to.x - from.x) / len;
  const c = { x: (from.x + to.x) / 2 + nx * bend, y: (from.y + to.y) / 2 + ny * bend };
  const left: Point[] = [];
  const right: Point[] = [];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = (1 - t) ** 2 * from.x + 2 * (1 - t) * t * c.x + t ** 2 * to.x;
    const y = (1 - t) ** 2 * from.y + 2 * (1 - t) * t * c.y + t ** 2 * to.y;
    const dx = 2 * (1 - t) * (c.x - from.x) + 2 * t * (to.x - c.x);
    const dy = 2 * (1 - t) * (c.y - from.y) + 2 * t * (to.y - c.y);
    const d = Math.hypot(dx, dy) || 1;
    // Thick at the junction, holding a while, then drawing to a fine point.
    const w = (width / 2) * (1 - t ** 1.4) * (1 - t * 0.35) + 0.4;
    left.push({ x: x - (dy / d) * w, y: y + (dx / d) * w });
    right.push({ x: x + (dy / d) * w, y: y - (dx / d) * w });
  }
  return [...left, ...right.reverse()];
}

/** The veins of a panel `width` by `height`: at some of the stones' corners, cracks forking out along their edges. */
function veins(edges: Array<{ a: Point; b: Point }>, seed: number) {
  const random = seeded(seed);
  const corners = new Map<string, { at: Point; out: Point[] }>();
  const key = (p: Point) => `${Math.round(p.x / 4)},${Math.round(p.y / 4)}`;
  for (const { a, b } of edges) {
    for (const [p, q] of [
      [a, b],
      [b, a],
    ]) {
      const k = key(p);
      const corner = corners.get(k) ?? { at: p, out: [] };
      corner.out.push(q);
      corners.set(k, corner);
    }
  }
  const list: Array<{ at: Point; shapes: Point[][]; size: number }> = [];
  for (const corner of Array.from(corners.values())) {
    if (corner.out.length < 3 || random() > 0.6) continue;
    const size = 13 + random() * 9;
    const shapes = corner.out
      .filter(() => random() < 0.9)
      .map((to) => {
        const reach = 0.55 + random() * 0.5;
        const end = { x: corner.at.x + (to.x - corner.at.x) * reach, y: corner.at.y + (to.y - corner.at.y) * reach };
        return vein(corner.at, end, size * (0.7 + random() * 0.5), (random() - 0.5) * 26);
      });
    list.push({ at: corner.at, shapes, size });
  }
  return list;
}

const fillShape = (ctx: CanvasRenderingContext2D, shape: Point[]) => {
  ctx.beginPath();
  shape.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.fill();
};

/** Paints the lava panel into `stone` (the stones and veins) and `glow` (the veins' glow alone), both covering the
 *  card's `width` by `height` (its viewBox units) at `scale` pixels a unit, clipped to `panel` (an SVG path). */
function paintLava(stone: HTMLCanvasElement, glow: HTMLCanvasElement, width: number, height: number, scale: number, panel: string) {
  const top = 120;
  const { cells, edges } = voronoi(width, height - top, 235, 17);
  // Down below the title's arch. (The edges' ends are the cells' own corners, so they move with them.)
  for (const cell of cells) for (const p of cell) p.y += top;
  const lines = veins(edges, 41);
  const clip = new Path2D(panel);

  for (const canvas of [stone, glow]) {
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
  }
  const ctx = stone.getContext("2d");
  const halo = glow.getContext("2d");
  if (!ctx || !halo) return;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.save();
  ctx.clip(clip);

  // Under the stones: dark plum, warmer at the top.
  const base = ctx.createLinearGradient(0, top, 0, height);
  base.addColorStop(0, "#1e060f");
  base.addColorStop(0.5, "#120512");
  base.addColorStop(1, "#0b040e");
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);

  // The stones: each a rounded slab, lit on its upper left, dark at its rim; plum low down, maroon higher up.
  const random = seeded(5);
  ctx.lineJoin = "round";
  for (const cell of cells) {
    const c = cell.reduce((s, p) => ({ x: s.x + p.x / cell.length, y: s.y + p.y / cell.length }), { x: 0, y: 0 });
    const r = Math.max(...cell.map((p) => Math.hypot(p.x - c.x, p.y - c.y)));
    const inset = cell.map((p) => {
      const d = Math.hypot(p.x - c.x, p.y - c.y) || 1;
      const by = Math.min(18, d * 0.3);
      return { x: p.x + ((c.x - p.x) / d) * by, y: p.y + ((c.y - p.y) / d) * by };
    });
    const high = Math.min(1, Math.max(0, (c.y - top) / (height - top)));
    const warm = 1 - high;
    const lift = 0.8 + random() * 0.4;
    const light = `rgb(${Math.round((58 + 34 * warm) * lift)},${Math.round((22 + 4 * warm) * lift)},${Math.round((52 - 16 * warm) * lift)})`;
    const middle = `rgb(${Math.round(36 + 26 * warm)},${Math.round(12 + 3 * warm)},${Math.round(36 - 8 * warm)})`;
    const g = ctx.createRadialGradient(c.x - r * 0.25, c.y - r * 0.3, r * 0.05, c.x, c.y, r * 1.05);
    g.addColorStop(0, light);
    g.addColorStop(0.55, middle);
    g.addColorStop(1, "#0b0410");
    ctx.fillStyle = g;
    ctx.strokeStyle = g;
    ctx.lineWidth = 18;
    fillShape(ctx, inset);
    ctx.stroke();
  }

  // Red light lying on the stones round each vein.
  for (const { at, size } of lines) {
    const reach = 70 + size * 4;
    const g = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, reach);
    g.addColorStop(0, "rgba(190,24,30,0.42)");
    g.addColorStop(0.45, "rgba(140,16,32,0.18)");
    g.addColorStop(1, "rgba(110,10,30,0)");
    ctx.fillStyle = g;
    ctx.fillRect(at.x - reach, at.y - reach, reach * 2, reach * 2);
  }

  // The veins: a red glow, the crack itself, a hot core, brightest at the junction.
  ctx.shadowColor = "rgba(255,40,24,0.95)";
  ctx.shadowBlur = 16 * scale;
  ctx.fillStyle = "#e3261a";
  for (const { shapes } of lines) for (const shape of shapes) fillShape(ctx, shape);
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#ff5040";
  for (const { at, shapes, size } of lines) {
    for (const shape of shapes) {
      // Each point drawn 30% toward its partner across the vein: the same vein, narrower.
      fillShape(ctx, shape.map((p, i) => {
        const o = shape[shape.length - 1 - i];
        return { x: p.x + (o.x - p.x) * 0.3, y: p.y + (o.y - p.y) * 0.3 };
      }));
    }
    const hot = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, size * 1.4);
    hot.addColorStop(0, "rgba(255,150,120,0.9)");
    hot.addColorStop(1, "rgba(255,70,50,0)");
    ctx.fillStyle = hot;
    ctx.fillRect(at.x - size * 2, at.y - size * 2, size * 4, size * 4);
    ctx.fillStyle = "#ff5040";
  }

  // Shade under the frame all round, deepest at the top.
  const shade = ctx.createLinearGradient(0, top, 0, height);
  shade.addColorStop(0, "rgba(8,0,4,0.7)");
  shade.addColorStop(0.22, "rgba(8,0,4,0)");
  shade.addColorStop(0.85, "rgba(8,0,4,0)");
  shade.addColorStop(1, "rgba(8,0,4,0.5)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "rgba(8,0,4,0.45)";
  ctx.lineWidth = 80;
  ctx.stroke(clip);
  ctx.restore();

  // The glow alone, for breathing: a wide soft red round each vein.
  halo.setTransform(scale, 0, 0, scale, 0, 0);
  halo.clip(clip);
  halo.shadowColor = "rgba(255,50,30,1)";
  halo.shadowBlur = 30 * scale;
  halo.fillStyle = "rgba(255,60,40,0.8)";
  for (const { shapes } of lines) for (const shape of shapes) fillShape(halo, shape);
}

/** The lava panel: two canvases over the card's box, painted once when they're in place. */
export function SunLava({ width, height, panel, still }: { width: number; height: number; panel: string; still: boolean }): ReactNode {
  const stone = useRef<HTMLCanvasElement>(null);
  const glow = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!stone.current || !glow.current) return;
    const shown = stone.current.offsetWidth || width;
    const scale = Math.min(1.5, Math.max(0.5, (shown * (window.devicePixelRatio || 1)) / width));
    paintLava(stone.current, glow.current, width, height, scale, panel);
  }, [width, height, panel]);
  return (
    <>
      <canvas ref={stone} className="ecl-sun-lava" aria-hidden="true" />
      <canvas ref={glow} className={`ecl-sun-lava is-glow${still ? " is-still" : ""}`} aria-hidden="true" />
    </>
  );
}

/** A soft spot of light in one colour, to stamp flames with. */
function sprite(r: number, g: number, b: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, `rgba(${r},${g},${b},1)`);
    grad.addColorStop(0.3, `rgba(${r},${g},${b},0.65)`);
    grad.addColorStop(0.65, `rgba(${r},${g},${b},0.18)`);
    grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  return canvas;
}

type Particle = { x: number; y: number; vx: number; vy: number; age: number; life: number; size: number; spark: boolean; wisp: boolean; seed: number };

/** Where flames rise from, in the fire box's own units: down the outside of the frame's left side. */
const ROD: Point[] = [
  { x: 60, y: 420 },
  { x: 93, y: 500 },
  { x: 115, y: 570 },
  { x: 134, y: 640 },
  { x: 150, y: 710 },
  { x: 160, y: 780 },
  { x: 178, y: 840 },
];

/**
 * The fire up one side of the card: a canvas over the box `box` (in the card's units: x, y, width, height), its
 * flames rising off the frame's left side (the right one is the same canvas mirrored by CSS, `flip`).
 */
export function SunFire({ box, card, flip, seed, still }: { box: { x: number; y: number; w: number; h: number }; card: { w: number; h: number }; flip: boolean; seed: number; still: boolean }): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const random = seeded(seed);
    const sprites = [sprite(255, 244, 190), sprite(255, 176, 52), sprite(255, 96, 18), sprite(200, 34, 8)];
    const particles: Particle[] = [];
    let scale = 1;
    const fit = () => {
      const shown = canvas.offsetWidth || box.w;
      scale = Math.min(1.5, Math.max(0.3, (shown * Math.min(2, window.devicePixelRatio || 1)) / box.w));
      canvas.width = Math.round(box.w * scale);
      canvas.height = Math.round(box.h * scale);
    };
    fit();

    const spawn = () => {
      const k = random() * (ROD.length - 1);
      const i = Math.floor(k);
      const f = k - i;
      const at = { x: ROD[i].x + (ROD[i + 1].x - ROD[i].x) * f, y: ROD[i].y + (ROD[i + 1].y - ROD[i].y) * f };
      const spark = random() < 0.07;
      const wisp = !spark && random() < 0.35;
      particles.push({
        x: at.x - box.x - 4 - random() * random() * 110,
        y: at.y - box.y + (random() - 0.5) * 30,
        vx: -(50 + random() * 170),
        vy: -(140 + random() * 220),
        age: 0,
        life: spark ? 0.9 + random() * 0.8 : 0.6 + random() * 0.7,
        size: spark ? 3 + random() * 3 : wisp ? 34 + random() * 44 : 56 + random() * 80,
        spark,
        wisp,
        seed: random() * 100,
      });
    };

    let time = 0;
    const step = (dt: number) => {
      time += dt;
      const born = 340 * dt;
      for (let n = Math.floor(born + random()); n > 0; n--) spawn();
      for (const p of particles) {
        p.age += dt;
        // Rising faster as it goes, swirling side to side, leaning out.
        p.vy -= 260 * dt;
        p.vx += Math.sin(time * 6 + p.seed + p.y * 0.015) * 520 * dt - 40 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
      for (let i = particles.length - 1; i >= 0; i--) if (particles[i].age >= particles[i].life) particles.splice(i, 1);
    };

    const draw = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      // A warm glow behind the flames, along the side.
      const glow = ctx.createRadialGradient(130 - box.x, 640 - box.y, 20, 130 - box.x, 640 - box.y, 340);
      glow.addColorStop(0, "rgba(255,120,30,0.5)");
      glow.addColorStop(0.5, "rgba(220,60,10,0.22)");
      glow.addColorStop(1, "rgba(160,20,0,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, box.w, box.h);
      ctx.globalCompositeOperation = "lighter";
      for (const p of particles) {
        const t = p.age / p.life;
        const fade = t < 0.12 ? t / 0.12 : (1 - t) ** 1.3;
        const look = p.spark ? sprites[0] : sprites[Math.min(3, Math.floor(0.6 + t * 3.2))];
        const grow = p.spark ? 1 : 0.8 + t * 1.1;
        // Tongues stretched along their flight; wisps thin and long, for the fire's streaks.
        const long = p.size * grow * (p.spark ? 3 : p.wisp ? 3.6 : 2.2);
        const wide = p.size * grow * (p.spark ? 1 : p.wisp ? 0.22 : 0.55);
        ctx.globalAlpha = Math.min(1, fade * (p.spark ? 1 : p.wisp ? 0.7 : 0.34));
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(Math.atan2(p.vy, p.vx) + Math.PI / 2);
        ctx.drawImage(look, -wide / 2, -long / 2, wide, long);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    };

    // Start mid-blaze rather than from nothing.
    for (let i = 0; i < 60; i++) step(1 / 50);
    if (still) {
      draw();
      return;
    }
    let frame = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      step(dt);
      draw();
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    window.addEventListener("resize", fit);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", fit);
    };
  }, [box.x, box.y, box.w, box.h, seed, still]);
  const left = flip ? card.w - box.x - box.w : box.x;
  const place = { left: `${(left / card.w) * 100}%`, top: `${(box.y / card.h) * 100}%`, width: `${(box.w / card.w) * 100}%`, height: `${(box.h / card.h) * 100}%` };
  return <canvas ref={ref} className={`ecl-sun-fire${flip ? " is-right" : ""}`} style={place} aria-hidden="true" />;
}
