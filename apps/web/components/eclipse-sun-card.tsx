import type { ReactNode } from "react";
import { CX, H, Lettering, Pulse, W, titleLetters, upper } from "./eclipse-free-spins-card";
import { SunFire, SunLava } from "./eclipse-sun-fire";

/**
 * The Sun side's free spins card, drawn: "Congratulations! You have won 10 free spins", after the user's design. The
 * same size and lettering as the Moon's card (eclipse-free-spins-card.tsx), dressed in fire instead of storm:
 *
 * - A frame of one silver rod: it rises at the top left into a curved horn with a clasp wrapped round it, runs down
 *   each side and bends in at the foot, where a square ruby sits in a silver setting at each corner, and meets in the
 *   middle at a pointed setting with a ruby diamond and a spike either side. A thinner rod arches over the top.
 * - A panel of soft dark stones with red lava veins forking through them, and fire streaming up the frame's sides,
 *   both painted on canvases under the drawing (eclipse-sun-fire.tsx).
 * - The count on a deep red bar in a rounded silver rim, closed at each end by a silver diamond with a ruby in it.
 * - The title along an arch in gold, yellow with a white shine across, a dark outline and a deep orange edge beneath;
 *   the other lines in the Moon's gold.
 *
 * The drawing is plain shapes, gradients and clip paths only, no filters or blend modes; moving by the SVG's own
 * animation (<animate>) for Safari. With reduced motion (`still`) nothing moves.
 */

/** The title's arch: lower and wider than the Moon's, its letters a touch smaller. */
const TITLE_ARCH = { a: { x: CX - 868, y: 350 }, c: { x: CX, y: -30 }, b: { x: CX + 868, y: 350 } };
const TITLE_CAP = 1.44;

/** The rod's centre line down the left side, from the horn's foot to the middle of the foot (mirrored for the right). */
const SIDE = "M28,346 C70,440 112,540 134,640 C152,720 160,800 196,862 C224,900 280,906 360,904 C520,900 700,896 868,904";
const mirror = (d: string) => d.replace(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g, (_, x: string, y: string) => `${(W - Number(x)).toFixed(1)},${y}`);
/** Where each side's fire burns, in the card's units: the left one (the right is its mirror). */
const FIRE_BOX = { x: -320, y: 40, w: 620, h: 960 };
/** The thinner rod arching over the top, under the title. */
const TOP = `M28,346 Q${CX},40 ${W - 28},346`;
/** The panel inside the frame: under the top arch, down the sides, along the foot. */
const PANEL = `M28,346 Q${CX},40 ${W - 28},346 C${W - 70},440 ${W - 112},540 ${W - 134},640 C${W - 152},720 ${W - 160},800 ${W - 196},862 C${W - 224},900 ${W - 280},906 ${W - 360},904 C${W - 520},900 ${W - 700},896 868,904 C700,896 520,900 360,904 C280,906 224,900 196,862 C160,800 152,720 134,640 C112,540 70,440 28,346 Z`;

/** A rod drawn round a path: a dark outline, the lavender silver body, shade below and light along its top. */
function Rod({ d, width }: { d: string; width: number }) {
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} stroke="#1d1430" strokeWidth={width + 9} />
      <path d={d} stroke="#8f89bb" strokeWidth={width} />
      <path d={d} stroke="#5f5890" strokeWidth={width * 0.42} transform="translate(2 5)" />
      <path d={d} stroke="#cfcbec" strokeWidth={width * 0.55} transform="translate(-1 -4)" />
      <path d={d} stroke="#f4f2ff" strokeWidth={width * 0.22} transform="translate(-2 -7)" />
      <path d={d} stroke="#ffffff" strokeWidth={width * 0.07} strokeOpacity={0.9} transform="translate(-2 -8)" />
    </g>
  );
}

/** A square ruby in a silver setting, turned by `turn`: a bevelled frame, light on its top and left, and the stone cut
 *  with a flat table in the middle, a glint on it. */
function Ruby({ x, y, size, turn = 0 }: { x: number; y: number; size: number; turn?: number }) {
  const h = size / 2;
  const g = h * 0.62;
  const t = g * 0.5;
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn})`} strokeLinejoin="round">
      <rect x={-h - 5} y={-h - 5} width={size + 10} height={size + 10} rx={10} fill="#1d1430" />
      <polygon points={`${-h},${-h} ${h},${-h} ${g},${-g} ${-g},${-g}`} fill="#f3f1ff" />
      <polygon points={`${-h},${-h} ${-g},${-g} ${-g},${g} ${-h},${h}`} fill="#d6d2f0" />
      <polygon points={`${h},${-h} ${h},${h} ${g},${g} ${g},${-g}`} fill="#8d87b8" />
      <polygon points={`${-h},${h} ${-g},${g} ${g},${g} ${h},${h}`} fill="#6a6496" />
      <rect x={-g - 2} y={-g - 2} width={g * 2 + 4} height={g * 2 + 4} fill="#3a0614" />
      <polygon points={`${-g},${-g} ${g},${-g} ${t},${-t} ${-t},${-t}`} fill="#ff6a86" />
      <polygon points={`${-g},${-g} ${-t},${-t} ${-t},${t} ${-g},${g}`} fill="#e8203e" />
      <polygon points={`${g},${-g} ${g},${g} ${t},${t} ${t},${-t}`} fill="#a80c24" />
      <polygon points={`${-g},${g} ${-t},${t} ${t},${t} ${g},${g}`} fill="#8a061c" />
      <rect x={-t} y={-t} width={t * 2} height={t * 2} fill="url(#ecl-sun-ruby)" />
      <polygon points={`${-t},${-t} ${t * 0.2},${-t} ${-t},${t * 0.2}`} fill="#ffffff" opacity={0.55} />
    </g>
  );
}

/** A ruby cut as a diamond, `w` across and `h` high, in silver: four facets about a point, lit from the top left. */
function RubyDiamond({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  const a = w / 2;
  const b = h / 2;
  const tip = { x: -a * 0.12, y: -b * 0.12 };
  return (
    <g transform={`translate(${x} ${y})`}>
      <polygon points={`0,${-b} ${-a},0 ${tip.x},${tip.y}`} fill="#ff6a86" />
      <polygon points={`0,${-b} ${a},0 ${tip.x},${tip.y}`} fill="#e3263f" />
      <polygon points={`${a},0 0,${b} ${tip.x},${tip.y}`} fill="#9a0a20" />
      <polygon points={`0,${b} ${-a},0 ${tip.x},${tip.y}`} fill="#c8142e" />
      <polygon points={`0,${-b} ${-a},0 0,${b} ${a},0`} fill="none" stroke="#4a0410" strokeWidth={3} strokeLinejoin="round" />
      <circle cx={-a * 0.3} cy={-b * 0.32} r={Math.min(a, b) * 0.12} fill="#ffffff" opacity={0.8} />
    </g>
  );
}

/** A silver thorn curving off the frame, from its foot at the origin to a point `length` away, bent by `bend`. */
function Thorn({ x, y, turn, length, width, bend = 0.3 }: { x: number; y: number; turn: number; length: number; width: number; bend?: number }) {
  const w = width / 2;
  const d = `M${-w},0 Q${-w * 0.6},${-length * 0.55} ${length * bend},${-length} Q${w * 0.4},${-length * 0.45} ${w},0 Z`;
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn})`} strokeLinejoin="round">
      <path d={d} fill="#d7d3f0" stroke="#1d1430" strokeWidth={4} />
      <path d={`M${-w * 0.35},-2 Q${-w * 0.3},${-length * 0.5} ${length * bend},${-length}`} fill="none" stroke="#ffffff" strokeWidth={3} strokeLinecap="round" opacity={0.8} />
    </g>
  );
}

/** `value` goes on the bar: the free spins won as they start, what they paid when they're over. */
export function EclipseSunCard({ value, title, won, spins, press, still = false }: { value: string; title: string; won: string; spins: string; press: string; still?: boolean }): ReactNode {
  const gold = { fill: "url(#ecl-card-gold)", outline: "#1c0300", shadow: "#8a2306", rim: "#c93000" };
  const letters = titleLetters(upper(title), TITLE_ARCH, TITLE_CAP, 0.98, 1840);
  const bar = { left: CX - 594, right: CX + 594, top: 402, bottom: 628 };
  const mid = (bar.top + bar.bottom) / 2;
  const sides = [false, true];
  return (
    <span className="ecl-free-card ecl-sun-card" role="img" aria-label={`${title} ${won} ${value} ${spins}`}>
      {/* Painted under the drawing: the lava panel, and the fire up each side. */}
      <SunLava width={W} height={H} panel={PANEL} still={still} />
      <SunFire box={FIRE_BOX} card={{ w: W, h: H }} flip={false} seed={13} still={still} />
      <SunFire box={FIRE_BOX} card={{ w: W, h: H }} flip seed={37} still={still} />
    <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <defs>
        {/* The gold lines' gradients, the same as the Moon card's. */}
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
        {/* The title's gold: deeper at the top, a white shine above the middle, bright yellow below. */}
        <linearGradient id="ecl-sun-title" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e8bf2c" />
          <stop offset="0.1" stopColor="#f6cf3a" />
          <stop offset="0.2" stopColor="#fff04c" />
          <stop offset="0.3" stopColor="#ffec5a" />
          <stop offset="0.37" stopColor="#fff6b0" />
          <stop offset="0.42" stopColor="#fffce6" />
          <stop offset="0.47" stopColor="#fdf28f" />
          <stop offset="0.53" stopColor="#fde31a" />
          <stop offset="0.72" stopColor="#f7da20" />
          <stop offset="0.88" stopColor="#ffed42" />
          <stop offset="1" stopColor="#fff14a" />
        </linearGradient>
        <linearGradient id="ecl-sun-title-edge" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f0641a" />
          <stop offset="0.6" stopColor="#d8460c" />
          <stop offset="1" stopColor="#9a2806" />
        </linearGradient>
        <linearGradient id="ecl-sun-bar" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4a0000" />
          <stop offset="0.07" stopColor="#5a0000" />
          <stop offset="0.12" stopColor="#d00c0c" />
          <stop offset="0.2" stopColor="#b80202" />
          <stop offset="0.4" stopColor="#9e0000" />
          <stop offset="0.75" stopColor="#8a0000" />
          <stop offset="0.9" stopColor="#9c0202" />
          <stop offset="1" stopColor="#560000" />
        </linearGradient>
        <linearGradient id="ecl-sun-rim" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f6f4ff" />
          <stop offset="0.3" stopColor="#cdc9ea" />
          <stop offset="0.55" stopColor="#8c86b6" />
          <stop offset="0.8" stopColor="#c6c2e2" />
          <stop offset="1" stopColor="#6d6799" />
        </linearGradient>
        <linearGradient id="ecl-sun-silver" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f7f5ff" />
          <stop offset="0.45" stopColor="#c4c0e2" />
          <stop offset="1" stopColor="#6e689c" />
        </linearGradient>
        <radialGradient id="ecl-sun-ruby" cx="0.35" cy="0.3" r="0.8">
          <stop offset="0" stopColor="#ffb0c0" />
          <stop offset="0.35" stopColor="#ff3b5a" />
          <stop offset="1" stopColor="#c8102c" />
        </radialGradient>
      </defs>

      {/* The frame: the thin arch over the top, then the rod down each side and along the foot. */}
      <Rod d={TOP} width={16} />
      <Rod d={SIDE} width={40} />
      <Rod d={mirror(SIDE)} width={40} />

      {/* The horns at the top corners, each with a clasp wrapped round the rod below it. */}
      {sides.map((flip) => (
        <g key={`horn${flip}`} transform={flip ? `translate(${W} 0) scale(-1 1)` : undefined} strokeLinejoin="round">
          <path d="M-112,286 C-60,296 8,316 54,362 L36,376 C20,394 8,406 0,414 C-12,372 -52,318 -112,292 Z" fill="#cfcbec" stroke="#1d1430" strokeWidth={6} />
          <path d="M-104,288 C-56,298 4,318 46,358" fill="none" stroke="#ffffff" strokeWidth={5} strokeLinecap="round" opacity={0.85} />
          <path d="M-60,312 C-30,330 -10,352 2,388" fill="none" stroke="#6a6496" strokeWidth={8} strokeLinecap="round" opacity={0.7} />
          <g transform="translate(66 452) rotate(-28)">
            <rect x={-58} y={-26} width={116} height={52} rx={8} fill="#1d1430" />
            <rect x={-53} y={-21} width={106} height={42} rx={6} fill="url(#ecl-sun-silver)" />
            <rect x={-36} y={-10} width={72} height={20} rx={3} fill="#3a2c58" />
            <rect x={-53} y={-21} width={106} height={8} rx={4} fill="#ffffff" opacity={0.55} />
          </g>
          <g transform="translate(30 406) rotate(-28)">
            <rect x={-30} y={-22} width={60} height={44} rx={6} fill="#1d1430" />
            <rect x={-26} y={-18} width={52} height={36} rx={5} fill="url(#ecl-sun-silver)" />
            <rect x={-14} y={-8} width={28} height={16} rx={2} fill="#3a2c58" />
          </g>
        </g>
      ))}

      {/* Rubies at the foot's corners, and the pointed setting in the middle with a spike either side and thorns along
          the rod. */}
      <Ruby x={226} y={830} size={104} turn={-16} />
      <Ruby x={W - 226} y={830} size={104} turn={16} />
      <Thorn x={548} y={898} turn={-62} length={52} width={22} bend={-0.2} />
      <Thorn x={W - 548} y={898} turn={62} length={52} width={22} bend={0.2} />
      <Thorn x={812} y={902} turn={-18} length={66} width={28} bend={-0.3} />
      <Thorn x={W - 812} y={902} turn={18} length={66} width={28} bend={0.3} />
      <g strokeLinejoin="round">
        <path d={`M${CX},852 L${CX + 70},930 L${CX},1030 L${CX - 70},930 Z`} fill="url(#ecl-sun-silver)" stroke="#1d1430" strokeWidth={7} />
        <path d={`M${CX},852 L${CX - 70},930 L${CX},1030 Z`} fill="#e2def6" />
        <path d={`M${CX},852 L${CX + 70},930 L${CX},1030 Z`} fill="#8c86b6" />
        <path d={`M${CX},874 L${CX + 46},932 L${CX},1002 L${CX - 46},932 Z`} fill="#2a1d44" />
        <path d={`M${CX},852 L${CX - 70},930`} stroke="#ffffff" strokeWidth={4} strokeLinecap="round" opacity={0.8} />
      </g>
      <RubyDiamond x={CX} y={934} w={70} h={110} />

      {/* The count's bar: deep red in a rounded silver rim, closed by a silver diamond holding a ruby at each end, with a
          thorn above and below. */}
      <rect x={bar.left - 6} y={bar.top - 6} width={bar.right - bar.left + 12} height={bar.bottom - bar.top + 12} rx={66} fill="#1d1430" />
      <rect x={bar.left} y={bar.top} width={bar.right - bar.left} height={bar.bottom - bar.top} rx={60} fill="url(#ecl-sun-rim)" />
      <rect x={bar.left + 15} y={bar.top + 15} width={bar.right - bar.left - 30} height={bar.bottom - bar.top - 30} rx={46} fill="#3a2a5a" />
      <rect x={bar.left + 18} y={bar.top + 18} width={bar.right - bar.left - 36} height={bar.bottom - bar.top - 36} rx={43} fill="url(#ecl-sun-bar)" />
      <rect x={bar.left + 40} y={bar.top + 44} width={bar.right - bar.left - 80} height={5} rx={2.5} fill="#ff5a4a" opacity={0.3} />
      <rect x={bar.left + 10} y={bar.top + 5} width={bar.right - bar.left - 20} height={4} rx={2} fill="#ffffff" opacity={0.8} />
      {sides.map((flip) => (
        <g key={`end${flip}`} transform={flip ? `translate(${W} 0) scale(-1 1)` : undefined} strokeLinejoin="round">
          <Thorn x={bar.left + 30} y={mid - 58} turn={-70} length={50} width={20} bend={0.35} />
          <Thorn x={bar.left + 30} y={mid + 58} turn={-110} length={50} width={20} bend={-0.35} />
          <path d={`M${bar.left - 76},${mid} L${bar.left + 6},${mid - 56} L${bar.left + 64},${mid} L${bar.left + 6},${mid + 56} Z`} fill="url(#ecl-sun-silver)" stroke="#1d1430" strokeWidth={6} />
          <path d={`M${bar.left - 76},${mid} L${bar.left + 6},${mid - 56} L${bar.left + 64},${mid}`} fill="none" stroke="#ffffff" strokeWidth={3} opacity={0.6} />
          <path d={`M${bar.left - 50},${mid} L${bar.left + 6},${mid - 36} L${bar.left + 40},${mid} L${bar.left + 6},${mid + 36} Z`} fill="#2a1d44" />
          <RubyDiamond x={bar.left - 3} y={mid} w={82} h={62} />
        </g>
      ))}

      {/* The title, letter by letter along its arch, breathing: the deep orange edge and its shadow first, then the gold
          faces with a dark outline and a light rim. */}
      <Pulse x={CX} y={150} by={1.045} dur={1} still={still}>
        <g fillRule="evenodd" strokeLinejoin="round">
          {letters.map(({ d, x, y, turn }, index) => (
            <g key={`edge${index}`} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${turn.toFixed(2)})`}>
              <path d={d} transform="translate(-7 28)" fill="#1a0300" stroke="#1a0300" strokeWidth={16} />
              <path d={d} transform="translate(-5 16)" fill="url(#ecl-sun-title-edge)" stroke="#6a1404" strokeWidth={13} />
            </g>
          ))}
          {letters.map(({ d, x, y, turn }, index) => (
            <g key={`face${index}`} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${turn.toFixed(2)})`}>
              <path d={d} fill="url(#ecl-sun-title)" stroke="#3a0a02" strokeWidth={9} paintOrder="stroke" />
              <path d={d} fill="none" stroke="#fff3a0" strokeOpacity={0.75} strokeWidth={2.5} />
            </g>
          ))}
        </g>
      </Pulse>

      <Lettering text={upper(won)} y={356} cap={74} aspect={1.12} max={838} width={10} depth={7} {...gold} />
      <Lettering text={upper(value)} y={576} cap={111} aspect={1} max={960} width={5} depth={5} fill="url(#ecl-card-count)" outline="#3a1400" shadow="#2a0000" rim="#fff6b0" />
      <Lettering text={upper(spins)} y={767} cap={91} aspect={1.1} max={651} width={10} depth={7} {...gold} />
      <Pulse x={CX} y={824} by={1.09} dur={1} still={still}>
        <Lettering text={upper(press)} y={837} cap={26} aspect={1.13} max={572} width={6} depth={3} fill="#ffffff" outline="#1a0204" shadow="#0a0002" rim="#ffffff" />
      </Pulse>
    </svg>
    </span>
  );
}
