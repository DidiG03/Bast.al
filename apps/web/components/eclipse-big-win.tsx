"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Lettering, Loop, Pulse, bolt, upper } from "./eclipse-free-spins-card";
import { formatMoney } from "../lib/format";

/**
 * A good win's celebration over the reels, after the user's recording: the game's temple stands on a bank of cloud
 * above a bar holding the win, a word over it all ("NICE!" and up, by how big the win is) in bevelled green, lightning
 * cracking round the temple in a cyan glow, and gold coins flying out. It springs up from the bar, the amount builds
 * up to the win, it holds a moment and shrinks away.
 *
 * - The temple is the Bonus portal's own picture (temple.webp; sun-temple.webp on the Sun side).
 * - The bar: purple between two silver tubes, silver scroll brackets with a blue gem at each end, a lightning medallion
 *   on its top edge. On the Sun side it's deep red, the gems rubies, the glow orange.
 * - Drawn as one SVG (viewBox 1000 by 860) so it scales as one picture; what moves inside it moves by the SVG's own
 *   animation, which Safari runs dependably. The pop in and out and the coins are CSS transforms and opacity on plain
 *   elements. No filters or blend modes. With reduced motion (`still`) it shows the win at once and nothing moves.
 */

const VW = 1000;
const VH = 860;
const MID = VW / 2;
const BAR = { left: 160, right: 840, top: 584, bottom: 706 };
const BAR_MID = (BAR.top + BAR.bottom) / 2;

/** How big a win, in times the bet, earns which word. */
export const GOOD_WIN = 15;
const TIERS: Array<{ times: number; word: string; ms: number }> = [
  { times: 150, word: "Epic!", ms: 4200 },
  { times: 80, word: "Mega!", ms: 3600 },
  { times: 40, word: "Great!", ms: 3000 },
  { times: GOOD_WIN, word: "Nice!", ms: 2400 },
];
export const bigWinTier = (times: number) => TIERS.find((tier) => times >= tier.times) ?? TIERS[TIERS.length - 1];

/** Lightning round the temple: its line, how often it strikes and when it first does. */
const BOLTS = [
  { d: bolt(250, 140, 360, 0.3, 7), every: 1.3, at: 0 },
  { d: bolt(760, 120, 380, -0.3, 19), every: 1.6, at: 0.4 },
  { d: bolt(180, 300, 300, 0.35, 29), every: 1.9, at: 0.8 },
  { d: bolt(830, 300, 300, -0.35, 43), every: 1.5, at: 0.2 },
  { d: bolt(380, 110, 220, -0.5, 59), every: 2.2, at: 1.1 },
  { d: bolt(640, 110, 220, 0.5, 67), every: 2.0, at: 0.6 },
  { d: bolt(300, 40, 280, 0.15, 83), every: 1.7, at: 1.4 },
  { d: bolt(700, 30, 300, -0.15, 97), every: 1.4, at: 0.9 },
  { d: bolt(120, 180, 380, 0.2, 113), every: 2.4, at: 1.7 },
  { d: bolt(880, 170, 400, -0.2, 127), every: 2.1, at: 0.1 },
] as const;

/** Where everything turns round: the middle of the temple, behind it. */
const HUB = { x: VW / 2, y: 360 };

/** The light rays fanning out from behind the temple: their angles, every other one wider. */
const RAYS = Array.from({ length: 18 }, (_, index) => ({ angle: index * 20, wide: index % 2 === 0 ? 7 : 4 }));
const rayPath = (angle: number, wide: number) => {
  const reach = 640;
  const at = (turn: number) => {
    const radians = ((angle + turn) * Math.PI) / 180;
    return `${(HUB.x + Math.cos(radians) * reach).toFixed(0)},${(HUB.y + Math.sin(radians) * reach).toFixed(0)}`;
  };
  return `M${HUB.x},${HUB.y} L${at(-wide / 2)} L${at(wide / 2)} Z`;
};

/** Twinkles: little four-pointed stars that flash on the gems, the medallion and round the temple. x, y, size, when. */
const TWINKLES = [
  [214, 632, 30, 0.2], [786, 632, 30, 1.1], [500, 560, 26, 0.7], [300, 300, 22, 0.4], [710, 260, 24, 1.4], [250, 470, 18, 1.8],
  [760, 450, 20, 0.9], [420, 210, 16, 1.6], [600, 220, 18, 0.1], [180, 560, 16, 1.3], [830, 540, 18, 0.5],
] as const;
const twinkle = "M0,-1 C0.12,-0.12 0.12,-0.12 1,0 C0.12,0.12 0.12,0.12 0,1 C-0.12,0.12 -0.12,0.12 -1,0 C-0.12,-0.12 -0.12,-0.12 0,-1 Z";

/** The order things arrive in, in seconds: the cloud and bar spring up, the temple rises out of the cloud, the
 *  light comes on behind it, the word bounces in, and the amount starts building. */
const ARRIVE = { temple: 0.22, light: 0.35, word: 0.5, count: 0.45 };

/** The cloud bank round the bar: puffs along its top and bottom and round its ends, the same every time. */
const PUFFS = (() => {
  let state = 17;
  const random = () => (state = (state * 9301 + 49297) % 233280) / 233280;
  const puffs: Array<{ x: number; y: number; r: number; front: boolean }> = [];
  for (let x = BAR.left - 30; x <= BAR.right + 30; x += 46 + random() * 18) {
    puffs.push({ x, y: BAR.top - 6 - random() * 22, r: 40 + random() * 26, front: false });
    puffs.push({ x: x + 20, y: BAR.bottom + 6 + random() * 16, r: 36 + random() * 22, front: random() > 0.55 });
  }
  for (const side of [-1, 1]) {
    const x = side < 0 ? BAR.left - 70 : BAR.right + 70;
    for (let k = 0; k < 4; k++) puffs.push({ x: x + side * random() * 24, y: BAR.top + k * 38, r: 44 + random() * 20, front: false });
  }
  return puffs;
})();

/** Coins flung out from behind the bar: where each lands (as a share of the box), how it turns, when it goes. */
/** Coins flung out from behind the bar right across the game, out past its edges: where each goes (as a share of the
 *  picture, which is smaller than the game, so well past 50%), how it turns, when it goes. Spread evenly side to side. */
const COINS = Array.from({ length: 30 }, (_, index) => {
  let state = 101 + index * 37;
  const random = () => (state = (state * 9301 + 49297) % 233280) / 233280;
  const side = index % 2 === 0 ? -1 : 1;
  const reach = ((index >> 1) + random()) / 15;
  return {
    dx: side * (14 + reach * 150),
    up: 25 + random() * 55,
    dy: 90 + random() * 60,
    spin: side * (240 + random() * 600),
    size: 7 + random() * 4,
    delay: (index * 0.11) % 2,
    dur: 1.7 + random() * 0.8,
    flip: 0.35 + random() * 0.4,
    star: index % 3 === 2,
  };
});

type Palette = { bar: [string, string, string]; rim: string; gem: [string, string]; glow: string; glowCore: string; bolt: string; cloud: [string, string] };
const PALETTES: Record<"MOON" | "SUN", Palette> = {
  MOON: { bar: ["#8a3cf0", "#5a14b8", "#3c0a86"], rim: "#1d0b52", gem: ["#bff3ff", "#1f7fe0"], glow: "#29d6ff", glowCore: "#c9fbff", bolt: "#d6fbff", cloud: ["#ffffff", "#b9cfee"] },
  SUN: { bar: ["#e0442a", "#a8150c", "#6e0904"], rim: "#3a0602", gem: ["#ffd0c8", "#d0121c"], glow: "#ff7a1a", glowCore: "#ffe3a0", bolt: "#fff1c0", cloud: ["#fff2e6", "#e6b9a4"] },
};

/** Counts up to `amount` over `ms`, easing off as it arrives. */
function useBuildUp(amount: number, ms: number, still: boolean, after = 0) {
  const [shown, setShown] = useState(still ? amount : 0);
  useEffect(() => {
    if (still) {
      setShown(amount);
      return;
    }
    const began = performance.now() + after;
    let frame = requestAnimationFrame(function tick(now) {
      const progress = Math.max(0, Math.min(1, (now - began) / ms));
      setShown(progress < 1 ? Math.floor(amount * (1 - (1 - progress) ** 2) * 100) / 100 : amount);
      if (progress < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [amount, ms, still, after]);
  return shown;
}

export function EclipseBigWin({
  amount,
  times,
  side,
  word,
  still = false,
  quick = false,
  onDone,
}: {
  amount: number;
  times: number;
  side: "MOON" | "SUN";
  /** The tier's word, translated. */
  word: string;
  still?: boolean;
  /** During autoplay with Skip screens on: a shorter showing. */
  quick?: boolean;
  onDone: () => void;
}): ReactNode {
  const tier = bigWinTier(times);
  const countMs = quick ? 900 : tier.ms;
  const shown = useBuildUp(amount, countMs, still, ARRIVE.count * 1000);
  // When the amount arrives it gives a little jump.
  const landed = useRef<SVGAnimateTransformElement>(null);
  const arrived = !still && shown === amount;
  useEffect(() => {
    if (arrived) landed.current?.beginElement();
  }, [arrived]);
  const [leaving, setLeaving] = useState(false);
  const done = useRef(onDone);
  done.current = onDone;
  const palette = PALETTES[side];

  // Counts up, holds, then shrinks away and is done.
  useEffect(() => {
    const hold = still ? 1400 : ARRIVE.count * 1000 + countMs + (quick ? 500 : 1300);
    const out = setTimeout(() => setLeaving(true), hold);
    const end = setTimeout(() => done.current(), hold + (still ? 0 : 380));
    return () => {
      clearTimeout(out);
      clearTimeout(end);
    };
  }, [countMs, quick, still]);

  const skip = () => {
    if (leaving) return;
    setLeaving(true);
    setTimeout(() => done.current(), still ? 0 : 380);
  };

  const p = (name: string) => `ecl-bw-${side}-${name}`;
  return (
    <button type="button" className={`ecl-big-win${leaving ? " is-leaving" : ""}${still ? " is-still" : ""}`} onClick={skip} aria-label={`${word} ${formatMoney(amount)}`}>
      <span className="ecl-big-win-art">
        {/* The light rays, in a layer of their own that turns as a whole (a CSS transform, done by the graphics
            card), so turning them doesn't redraw the picture. */}
        <svg className="ecl-big-win-rays" viewBox={`0 0 ${VW} ${VH}`} aria-hidden="true">
          <defs>
            <radialGradient id={p("ray")} gradientUnits="userSpaceOnUse" cx={HUB.x} cy={HUB.y} r={640}>
              <stop offset="0" stopColor={palette.glowCore} stopOpacity="0.85" />
              <stop offset="0.3" stopColor={palette.glow} stopOpacity="0.45" />
              <stop offset="1" stopColor={palette.glow} stopOpacity="0" />
            </radialGradient>
          </defs>
          {RAYS.map(({ angle, wide }) => (
            <path key={angle} d={rayPath(angle, wide)} fill={`url(#${p("ray")})`} />
          ))}
        </svg>
        <svg viewBox={`0 0 ${VW} ${VH}`} aria-hidden="true">
          <defs>
            <radialGradient id={p("glow")}>
              <stop offset="0" stopColor={palette.glowCore} stopOpacity="0.95" />
              <stop offset="0.35" stopColor={palette.glow} stopOpacity="0.7" />
              <stop offset="0.75" stopColor={palette.glow} stopOpacity="0.18" />
              <stop offset="1" stopColor={palette.glow} stopOpacity="0" />
            </radialGradient>
            <linearGradient id={p("bar")} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={palette.bar[0]} />
              <stop offset="0.18" stopColor={palette.bar[1]} />
              <stop offset="1" stopColor={palette.bar[2]} />
            </linearGradient>
            <linearGradient id={p("tube")} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#ffffff" />
              <stop offset="0.4" stopColor="#c9e6ff" />
              <stop offset="1" stopColor="#6d8fd0" />
            </linearGradient>
            <linearGradient id={p("silver")} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#f4f8ff" />
              <stop offset="0.5" stopColor="#b7c7e8" />
              <stop offset="1" stopColor="#6f86c0" />
            </linearGradient>
            <linearGradient id={p("gem")} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor={palette.gem[0]} />
              <stop offset="0.55" stopColor={palette.gem[1]} />
              <stop offset="1" stopColor="#0a1a50" />
            </linearGradient>
            <radialGradient id={p("puff")} cx="0.45" cy="0.4">
              <stop offset="0" stopColor={palette.cloud[0]} />
              <stop offset="0.6" stopColor={palette.cloud[0]} stopOpacity="0.95" />
              <stop offset="0.85" stopColor={palette.cloud[1]} stopOpacity="0.85" />
              <stop offset="1" stopColor={palette.cloud[1]} stopOpacity="0" />
            </radialGradient>
            {/* The word: pale green at the top, a bright band, deep green below. */}
            <linearGradient id={p("word")} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#eaffc8" />
              <stop offset="0.3" stopColor="#9cf56a" />
              <stop offset="0.55" stopColor="#4fd63a" />
              <stop offset="1" stopColor="#1e8f22" />
            </linearGradient>
            <linearGradient id={p("shine")} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#ffffff" stopOpacity="0" />
              <stop offset="0.5" stopColor="#ffffff" stopOpacity="0.38" />
              <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
            <radialGradient id={p("twinkle")}>
              <stop offset="0" stopColor="#ffffff" />
              <stop offset="0.5" stopColor={palette.glowCore} />
              <stop offset="1" stopColor={palette.glow} />
            </radialGradient>
            <clipPath id={p("bar-clip")}>
              <rect x={BAR.left} y={BAR.top + 10} width={BAR.right - BAR.left} height={BAR.bottom - BAR.top - 20} />
            </clipPath>
            <linearGradient id={p("gold")} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#fffa6a" />
              <stop offset="0.34" stopColor="#fff384" />
              <stop offset="0.5" stopColor="#eeb512" />
              <stop offset="0.68" stopColor="#c87202" />
              <stop offset="0.9" stopColor="#ebb208" />
              <stop offset="1" stopColor="#b85a00" />
            </linearGradient>
          </defs>

          {/* Behind the temple: the light comes on, rays fanning out and slowly turning, a breathing glow, and
              lightning striking through it all. */}
          <g opacity={still ? 1 : 0}>
            {still ? null : <animate attributeName="opacity" from="0" to="1" begin={`${ARRIVE.light}s`} dur="0.4s" fill="freeze" />}
            <ellipse cx={MID} cy={HUB.y + 30} rx={440} ry={340} fill={`url(#${p("glow")})`}>
              {still ? null : <Loop name="opacity" values="0.75;1;0.8;1;0.75" dur={1.8} />}
            </ellipse>
            <ellipse cx={MID} cy={HUB.y + 40} rx={340} ry={250} fill={`url(#${p("glow")})`} />
            {still
              ? null
              : BOLTS.map(({ d, every, at }) => (
                  <g key={d} opacity={0} fill="none" strokeLinecap="round" strokeLinejoin="round">
                    <Loop name="opacity" values="0;1;0.25;1;0.6;0;0" times="0;0.03;0.07;0.11;0.17;0.24;1" dur={every} begin={ARRIVE.light + at} />
                    <path d={d} stroke={palette.glow} strokeOpacity={0.35} strokeWidth={26} />
                    <path d={d} stroke={palette.glow} strokeOpacity={0.6} strokeWidth={12} />
                    <path d={d} stroke={palette.bolt} strokeWidth={6} />
                    <path d={d} stroke="#ffffff" strokeWidth={2.5} />
                  </g>
                ))}
          </g>

          {/* The temple, its own cloud hidden in the bank round the bar: it rises out of the cloud, overshoots a touch and
              settles, then floats gently. */}
          <g opacity={still ? 1 : 0}>
            {still ? null : (
              <>
                <set attributeName="opacity" to="1" begin={`${ARRIVE.temple}s`} fill="freeze" />
                <animateTransform attributeName="transform" type="translate" values="0 170;0 -14;0 0" keyTimes="0;0.7;1" calcMode="spline" keySplines="0.2 0.8 0.4 1;0.45 0 0.55 1" begin={`${ARRIVE.temple}s`} dur="0.55s" fill="freeze" />
              </>
            )}
          <image
            href={side === "SUN" ? "/casino/eclipse/sun-temple.webp" : "/casino/eclipse/temple.webp"}
            x={MID - 280}
            y={side === "SUN" ? 194 : 158}
            width={560}
            height={side === "SUN" ? 424 : 456}
          />
          </g>

          {/* The cloud bank, behind the bar: a shaded underside, the puffs, and a bright top on each. */}
          {PUFFS.filter((puff) => !puff.front).map((puff, index) => (
            <circle key={`s${index}`} cx={puff.x + 6} cy={puff.y + 10} r={puff.r} fill={palette.cloud[1]} opacity={0.55} />
          ))}
          {PUFFS.filter((puff) => !puff.front).map((puff, index) => (
            <circle key={index} cx={puff.x} cy={puff.y} r={puff.r} fill={`url(#${p("puff")})`} />
          ))}
          {PUFFS.filter((puff) => !puff.front && puff.y < BAR.top).map((puff, index) => (
            <circle key={`h${index}`} cx={puff.x - puff.r * 0.22} cy={puff.y - puff.r * 0.28} r={puff.r * 0.45} fill="#ffffff" opacity={0.75} />
          ))}

          {/* The bar: a dark rim, the colour, a shine along its top, silver tubes top and bottom. */}
          <rect x={BAR.left - 6} y={BAR.top - 6} width={BAR.right - BAR.left + 12} height={BAR.bottom - BAR.top + 12} rx={22} fill={palette.rim} />
          <rect x={BAR.left} y={BAR.top + 10} width={BAR.right - BAR.left} height={BAR.bottom - BAR.top - 20} fill={`url(#${p("bar")})`} />
          <rect x={BAR.left + 14} y={BAR.top + 20} width={BAR.right - BAR.left - 28} height={10} rx={5} fill="#ffffff" opacity={0.18} />
          <rect x={BAR.left + 10} y={BAR.top + 24} width={BAR.right - BAR.left - 20} height={BAR.bottom - BAR.top - 48} rx={8} fill="none" stroke={palette.gem[0]} strokeOpacity={0.35} strokeWidth={2} />
          {/* A shine sweeping along the bar every so often. */}
          {still ? null : (
            <g clipPath={`url(#${p("bar-clip")})`}>
              <polygon points={`0,${BAR.top} 90,${BAR.top} 50,${BAR.bottom} -40,${BAR.bottom}`} fill={`url(#${p("shine")})`}>
                <animateTransform attributeName="transform" type="translate" values={`${BAR.left - 120} 0;${BAR.right + 60} 0;${BAR.right + 60} 0`} keyTimes="0;0.4;1" dur="2.6s" begin="0.6s" repeatCount="indefinite" />
              </polygon>
            </g>
          )}
          {[BAR.top, BAR.bottom - 16].map((y) => (
            <g key={y}>
              <rect x={BAR.left} y={y} width={BAR.right - BAR.left} height={16} rx={8} fill={`url(#${p("tube")})`} stroke="#1d2e78" strokeWidth={3} />
              <rect x={BAR.left + 16} y={y + 3} width={BAR.right - BAR.left - 32} height={3} rx={1.5} fill="#ffffff" opacity={0.9} />
            </g>
          ))}

          {/* The ends: a silver bracket curling round the bar, and a gem set point-out in silver. */}
          {[
            { x: BAR.left, flip: 1 },
            { x: BAR.right, flip: -1 },
          ].map(({ x, flip }) => (
            <g key={x} transform={`translate(${x} ${BAR_MID}) scale(${flip} 1)`}>
              <path d="M22,-70 C-8,-50 -8,50 22,70 L-6,46 L-6,-46 Z" fill={`url(#${p("silver")})`} stroke="#1d2e78" strokeWidth={4} strokeLinejoin="round" />
              <path d="M-4,-64 C-30,-74 -44,-50 -30,-38 C-20,-30 -10,-40 -16,-48" fill="none" stroke={`url(#${p("silver")})`} strokeWidth={9} strokeLinecap="round" />
              <path d="M-4,64 C-30,74 -44,50 -30,38 C-20,30 -10,40 -16,48" fill="none" stroke={`url(#${p("silver")})`} strokeWidth={9} strokeLinecap="round" />
              <path d="M-12,0 L-46,-42 L-92,0 L-46,42 Z" fill={`url(#${p("silver")})`} stroke="#1d2e78" strokeWidth={4} strokeLinejoin="round" />
              <path d="M-22,0 L-46,-29 L-80,0 L-46,29 Z" fill={`url(#${p("gem")})`} />
              <path d="M-46,-29 L-46,29 M-22,0 L-80,0" stroke="#ffffff" strokeOpacity={0.35} strokeWidth={2} />
              <path d="M-40,-20 L-31,-9 L-46,-9 Z" fill="#ffffff" opacity={0.7} />
            </g>
          ))}

          {/* The medallion on the bar's top edge: silver scrolls either side of a silver ring round a lightning bolt. */}
          <g transform={`translate(${MID} ${BAR.top + 4})`}>
            <path d="M-34,6 C-60,-20 -96,-6 -90,14 C-86,28 -66,24 -70,12" fill="none" stroke={`url(#${p("silver")})`} strokeWidth={8} strokeLinecap="round" />
            <path d="M34,6 C60,-20 96,-6 90,14 C86,28 66,24 70,12" fill="none" stroke={`url(#${p("silver")})`} strokeWidth={8} strokeLinecap="round" />
            <circle r={36} fill="#1d2e78" />
            <circle r={31} fill={`url(#${p("silver")})`} />
            <circle r={23} fill={side === "SUN" ? "#7a1206" : "#3a1a9a"} />
            <polygon points="5,-19 -11,3 -1,3 -7,21 12,-3 2,-3" fill={side === "SUN" ? "#ffc04a" : "#5fe3ff"} stroke="#0b1a5a" strokeWidth={2} strokeLinejoin="round" />
          </g>

          {/* Cloud over the bar's foot. */}
          {PUFFS.filter((puff) => puff.front).map((puff, index) => (
            <circle key={index} cx={puff.x} cy={puff.y + 14} r={puff.r * 0.8} fill={`url(#${p("puff")})`} />
          ))}

          {/* The win, building up, in polished gold; it jumps a little when it gets there. */}
          <g transform={`translate(${MID} ${BAR_MID})`}>
            <g>
              {still ? null : <animateTransform ref={landed} attributeName="transform" type="scale" values="1;1.16;0.97;1" keyTimes="0;0.35;0.7;1" dur="0.45s" begin="indefinite" />}
              <g transform={`translate(${-MID} ${-BAR_MID})`}>
                <Lettering text={upper(formatMoney(shown))} x={MID} y={BAR_MID + 38} cap={76} aspect={1} max={560} width={6} depth={5} fill={`url(#${p("gold")})`} outline="#3a1400" shadow="#12021c" rim="#fff6b0" />
              </g>
            </g>
          </g>

          {/* The word, over everything: it bounces in from nothing, then breathes. */}
          <g opacity={still ? 1 : 0} transform={`translate(${MID} 120)`}>
            {still ? null : <set attributeName="opacity" to="1" begin={`${ARRIVE.word}s`} fill="freeze" />}
            <g>
              {still ? null : (
                <animateTransform attributeName="transform" type="scale" values="0.1;1.28;0.88;1.06;1" keyTimes="0;0.4;0.62;0.82;1" begin={`${ARRIVE.word}s`} dur="0.65s" fill="freeze" />
              )}
              <g transform={`translate(${-MID} -120)`}>
                <Pulse x={MID} y={120} by={1.04} dur={1.2} still={still}>
                  <Lettering text={upper(word)} x={MID} y={176} cap={140} aspect={0.86} max={640} width={12} depth={10} fill={`url(#${p("word")})`} outline="#0b3a12" shadow="#041a08" rim="#f2ffd8" />
                </Pulse>
              </g>
            </g>
          </g>

          {/* Twinkles flashing on the gems, the medallion and round the temple. */}
          {still
            ? null
            : TWINKLES.map(([x, y, size, at]) => (
                <g key={`${x},${y}`} transform={`translate(${x} ${y})`}>
                  <g transform="scale(0)">
                    <animateTransform attributeName="transform" type="scale" values={`0;${size};0;0`} keyTimes="0;0.12;0.25;1" dur="2s" begin={`${0.6 + at}s`} repeatCount="indefinite" />
                    <path d={twinkle} fill={`url(#${p("twinkle")})`} />
                    <circle r={0.18} fill="#ffffff" />
                  </g>
                </g>
              ))}
        </svg>
        {still
          ? null
          : COINS.map((coin, index) => (
              <span
                key={index}
                className={`ecl-big-win-coin${coin.star ? " is-star" : ""}`}
                style={
                  {
                    "--dx": `${coin.dx}cqw`,
                    "--up": `${coin.up}cqh`,
                    "--dy": `${coin.dy}cqh`,
                    "--spin": `${coin.spin}deg`,
                    "--size": `${coin.size}cqw`,
                    animationDelay: `${coin.delay}s`,
                    animationDuration: `${coin.dur}s`,
                    "--flip": `${coin.flip}s`,
                  } as CSSProperties
                }
              />
            ))}
      </span>
    </button>
  );
}
