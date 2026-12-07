/**
 * Crystal Quarry's stones, drawn in SVG: five cut gems (the high symbols), four carved mining tools (the low ones),
 * the wild (a white diamond) and the golden geode. Each is drawn in a 100 × 100 box and kept whole whatever shape
 * its cell is (a reel 2 high has tall cells, one 7 high short ones). The gems' facets are worked out here once, lit
 * from the top left.
 */
import type { QuarryCell } from "../lib/api";

type Point = [number, number];

/** A colour between `a` and `b` (both #rrggbb), `t` of the way. */
function mix(a: string, b: string, t: number): string {
  const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  const part = (i: number) => Math.round(channel(a, i) + (channel(b, i) - channel(a, i)) * t).toString(16).padStart(2, "0");
  return `#${part(0)}${part(1)}${part(2)}`;
}

const pts = (points: Point[]) => points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");

/** `sides` corners round (cx, cy), radii rx and ry, the first at `start` degrees (0 is up). */
function ring(sides: number, rx: number, ry: number, start = 0, cx = 50, cy = 50): Point[] {
  return Array.from({ length: sides }, (_, i) => {
    const angle = ((start + (i * 360) / sides) * Math.PI) / 180;
    return [cx + rx * Math.sin(angle), cy - ry * Math.cos(angle)];
  });
}

/** A rectangle w × h with its corners cut off by c, round (50, 50). */
function cut(w: number, h: number, c: number): Point[] {
  const l = 50 - w / 2;
  const r = 50 + w / 2;
  const t = 50 - h / 2;
  const b = 50 + h / 2;
  return [
    [l + c, t],
    [r - c, t],
    [r, t + c],
    [r, b - c],
    [r - c, b],
    [l + c, b],
    [l, b - c],
    [l, t + c],
  ];
}

type Gem = { facets: Array<{ points: string; fill: string }>; table: string; outline: string };

/**
 * A cut gem seen from above: the facets between the outline (`outer`) and the table (`inner`, as many corners),
 * each shaded by which way it faces (light from the top left), and the table on top.
 */
function gem(outer: Point[], inner: Point[], dark: string, light: string): Gem {
  const facets = outer.map((corner, i) => {
    const next = (i + 1) % outer.length;
    const quad: Point[] = [corner, outer[next], inner[next], inner[i]];
    // Which way the facet faces: from the middle of the gem to the middle of its outer edge.
    const mx = (corner[0] + outer[next][0]) / 2 - 50;
    const my = (corner[1] + outer[next][1]) / 2 - 50;
    const facing = Math.atan2(my, mx);
    const lit = 0.5 + 0.5 * Math.cos(facing - Math.atan2(-1, -1));
    return { points: pts(quad), fill: mix(dark, light, 0.15 + lit * 0.8) };
  });
  return { facets, table: pts(inner), outline: pts(outer) };
}

/** Each gem's shape and colours: dark edge, lit edge, then the table's gradient (top-left to bottom-right). */
const GEMS = {
  RUBY: { shape: gem(ring(8, 42, 42, 22.5), ring(8, 21, 21, 22.5), "#5c0012", "#ff6b81"), table: ["#ff8a9c", "#d0102f"] },
  SAPPHIRE: { shape: gem(ring(10, 33, 43), ring(10, 16, 22), "#061a5c", "#6aa8ff"), table: ["#8fc0ff", "#1846c8"] },
  EMERALD: { shape: gem(cut(66, 84, 14), cut(36, 52, 8), "#03401f", "#5fe39a"), table: ["#7ff0b2", "#0b8a46"] },
  TOPAZ: { shape: gem(ring(3, 46, 46, 0, 50, 56), ring(3, 22, 22, 0, 50, 56), "#6b3000", "#ffc35c"), table: ["#ffd98a", "#e07a00"] },
} as const;

/** A little four-pointed glint. */
function Glint({ x, y, size }: { x: number; y: number; size: number }) {
  const s = size;
  return <path d={`M${x} ${y - s}Q${x + s * 0.15} ${y - s * 0.15} ${x + s} ${y}Q${x + s * 0.15} ${y + s * 0.15} ${x} ${y + s}Q${x - s * 0.15} ${y + s * 0.15} ${x - s} ${y}Q${x - s * 0.15} ${y - s * 0.15} ${x} ${y - s}Z`} fill="#fff" opacity="0.9" />;
}

function CutGem({ name }: { name: keyof typeof GEMS }) {
  const { shape, table } = GEMS[name];
  const id = `quarry-table-${name.toLowerCase()}`;
  return (
    <>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={table[0]} />
          <stop offset="1" stopColor={table[1]} />
        </linearGradient>
      </defs>
      <polygon points={shape.outline} fill="#000" opacity="0.35" transform="translate(2.5 3.5)" />
      {shape.facets.map((facet, i) => (
        <polygon key={i} points={facet.points} fill={facet.fill} stroke="#ffffff" strokeOpacity="0.25" strokeWidth="0.8" strokeLinejoin="round" />
      ))}
      <polygon points={shape.table} fill={`url(#${id})`} stroke="#ffffff" strokeOpacity="0.45" strokeWidth="1" strokeLinejoin="round" />
      <polygon points={shape.outline} fill="none" stroke="#1a0f0a" strokeOpacity="0.55" strokeWidth="2" strokeLinejoin="round" />
      <Glint x={name === "TOPAZ" ? 44 : 40} y={name === "TOPAZ" ? 50 : 38} size={7} />
    </>
  );
}

/** The amethyst: a cluster of three pointed crystals, each with a lit face and a shaded one. */
function Amethyst() {
  const crystal = (x: number, base: number, top: number, w: number, tilt: number, key: number) => {
    const tip = top - w * 0.9;
    return (
      <g key={key} transform={`rotate(${tilt} ${x} ${base})`}>
        <polygon points={pts([[x - w, base], [x - w, top], [x, tip], [x, base]])} fill="#b980ff" />
        <polygon points={pts([[x, base], [x, tip], [x + w, top], [x + w, base]])} fill="#5b1f9e" />
        <polygon points={pts([[x - w, top], [x, tip], [x + w, top], [x, top + w * 0.35]])} fill="#e2c6ff" opacity="0.85" />
        <polygon points={pts([[x - w, base], [x - w, top], [x, tip], [x + w, top], [x + w, base]])} fill="none" stroke="#24073f" strokeWidth="2" strokeLinejoin="round" />
      </g>
    );
  };
  return (
    <>
      <ellipse cx="50" cy="86" rx="34" ry="7" fill="#000" opacity="0.3" />
      {crystal(30, 86, 46, 11, -20, 0)}
      {crystal(70, 86, 44, 11, 20, 1)}
      {crystal(50, 88, 30, 14, 0, 2)}
      <path d="M22 86Q50 78 78 86L74 92Q50 86 26 92Z" fill="#6d5a4a" stroke="#2a1d12" strokeWidth="1.5" />
      <Glint x={44} y={36} size={6} />
    </>
  );
}

/** A carved tool's outline is drawn twice: once dark and offset (the carving's shadow), then in colour on top. */
function Carved({ children, shadow = "#2b2117" }: { children: React.ReactNode; shadow?: string }) {
  return (
    <>
      <g transform="translate(2.5 3)" fill={shadow} stroke={shadow} opacity="0.55">
        {children}
      </g>
      {children}
    </>
  );
}

function Pick() {
  return (
    <Carved>
      <g strokeLinejoin="round" strokeLinecap="round">
        <path d="M27 84 L71 28" stroke="#3a2412" strokeWidth="13" fill="none" />
        <path d="M27 84 L71 28" stroke="#a86a34" strokeWidth="8" fill="none" />
        <path d="M14 38Q46 10 88 26L86 33Q58 22 30 44Z" fill="#b9c4cf" stroke="#2c333b" strokeWidth="2.5" />
        <path d="M24 34Q50 17 82 27" stroke="#eef3f7" strokeWidth="2" fill="none" opacity="0.8" />
        <rect x="62" y="22" width="14" height="16" rx="3" transform="rotate(38 69 30)" fill="#6f7a86" stroke="#2c333b" strokeWidth="2.5" />
      </g>
    </Carved>
  );
}

function Lantern() {
  return (
    <Carved>
      <g strokeLinejoin="round">
        <path d="M40 18Q50 4 60 18" fill="none" stroke="#3b3631" strokeWidth="4" />
        <path d="M34 20H66L62 28H38Z" fill="#6a5f55" stroke="#231f1b" strokeWidth="2.5" />
        <rect x="36" y="28" width="28" height="44" rx="5" fill="#ffd45e" stroke="#231f1b" strokeWidth="2.5" />
        <ellipse cx="50" cy="52" rx="8" ry="13" fill="#fff6c9" />
        <path d="M50 44Q46 52 50 60Q54 52 50 44Z" fill="#ff9d2e" />
        <path d="M45 28V72M55 28V72" stroke="#3b3631" strokeWidth="2.5" />
        <path d="M32 72H68L64 82H36Z" fill="#6a5f55" stroke="#231f1b" strokeWidth="2.5" />
      </g>
    </Carved>
  );
}

function Cart() {
  return (
    <Carved>
      <g strokeLinejoin="round">
        <circle cx="38" cy="40" r="7" fill="#f6c443" stroke="#7a5200" strokeWidth="2" />
        <circle cx="53" cy="36" r="8" fill="#ffd866" stroke="#7a5200" strokeWidth="2" />
        <circle cx="66" cy="41" r="6" fill="#f0b52d" stroke="#7a5200" strokeWidth="2" />
        <path d="M16 44H84L76 74H24Z" fill="#9a5430" stroke="#2b160a" strokeWidth="3" />
        <path d="M21 54H79M23 64H77" stroke="#5e2f15" strokeWidth="2.5" />
        <path d="M16 44H84" stroke="#c98552" strokeWidth="3" />
        <circle cx="34" cy="78" r="8" fill="#43403c" stroke="#121110" strokeWidth="2.5" />
        <circle cx="66" cy="78" r="8" fill="#43403c" stroke="#121110" strokeWidth="2.5" />
        <circle cx="34" cy="78" r="2.5" fill="#b0aaa2" />
        <circle cx="66" cy="78" r="2.5" fill="#b0aaa2" />
      </g>
    </Carved>
  );
}

function Helmet() {
  return (
    <Carved>
      <g strokeLinejoin="round">
        <path d="M18 66Q18 26 50 24Q82 26 82 66Z" fill="#f2b705" stroke="#3d2c00" strokeWidth="3" />
        <path d="M50 24V66" stroke="#c48f00" strokeWidth="5" />
        <path d="M10 66H90Q90 76 80 76H20Q10 76 10 66Z" fill="#d99f00" stroke="#3d2c00" strokeWidth="3" />
        <rect x="40" y="36" width="20" height="14" rx="4" fill="#5d5a55" stroke="#1f1d1a" strokeWidth="2.5" />
        <circle cx="50" cy="43" r="5" fill="#fff6c2" />
        <path d="M30 34Q38 28 46 28" stroke="#fff2b0" strokeWidth="3" fill="none" strokeLinecap="round" opacity="0.8" />
      </g>
    </Carved>
  );
}

/** The wild: a brilliant-cut white diamond, side on, over a gold banner saying WILD. */
function Wild() {
  const crown: Point[] = [
    [22, 36],
    [34, 22],
    [66, 22],
    [78, 36],
  ];
  return (
    <>
      <defs>
        <linearGradient id="quarry-wild-banner" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff1a8" />
          <stop offset="0.5" stopColor="#f5b800" />
          <stop offset="1" stopColor="#b06d00" />
        </linearGradient>
      </defs>
      <polygon points={pts([...crown, [50, 74]])} fill="#000" opacity="0.3" transform="translate(2 3)" />
      {/* The crown's facets, then the pavilion's, light to dark. */}
      <polygon points={pts([[22, 36], [34, 22], [42, 36]])} fill="#eaf6ff" />
      <polygon points={pts([[34, 22], [50, 22], [42, 36]])} fill="#ffffff" />
      <polygon points={pts([[50, 22], [66, 22], [58, 36]])} fill="#d3ecff" />
      <polygon points={pts([[42, 36], [50, 22], [58, 36]])} fill="#f4fbff" />
      <polygon points={pts([[66, 22], [78, 36], [58, 36]])} fill="#a9d2f2" />
      <polygon points={pts([[22, 36], [42, 36], [50, 74]])} fill="#cfe8fb" />
      <polygon points={pts([[42, 36], [58, 36], [50, 74]])} fill="#9fcaf0" />
      <polygon points={pts([[58, 36], [78, 36], [50, 74]])} fill="#6aa5d8" />
      <polygon points={pts([...crown, [50, 74]])} fill="none" stroke="#14324f" strokeWidth="2" strokeLinejoin="round" />
      <path d="M22 36H78" stroke="#14324f" strokeWidth="1.5" />
      <Glint x={38} y={28} size={7} />
      <Glint x={66} y={46} size={4} />
      <rect x="14" y="70" width="72" height="22" rx="6" fill="url(#quarry-wild-banner)" stroke="#5a3700" strokeWidth="2" />
      <text x="50" y="86.5" textAnchor="middle" className="quarry-wild-text">
        WILD
      </text>
    </>
  );
}

/** The golden geode: a rough brown stone split open, gold crystals pointing in to a bright middle. */
function Geode() {
  const rim: Point[] = ring(14, 44, 42).map(([x, y], i) => [50 + (x - 50) * (i % 2 ? 0.94 : 1.02), 50 + (y - 50) * (i % 2 ? 0.95 : 1.01)]);
  const spikes = ring(16, 30, 28).map(([x, y], i) => {
    const angle = (i * 360) / 16;
    const [lx, ly] = ring(1, 30, 28, angle - 9)[0];
    const [rx, ry] = ring(1, 30, 28, angle + 9)[0];
    return { points: pts([[lx, ly], [x, y], [rx, ry], [50, 50]]), fill: i % 2 ? "#e89a12" : "#ffd24d" };
  });
  return (
    <>
      <defs>
        <radialGradient id="quarry-geode-core" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#fffbe0" />
          <stop offset="0.6" stopColor="#ffd34d" />
          <stop offset="1" stopColor="#ffb000" stopOpacity="0" />
        </radialGradient>
      </defs>
      <polygon points={pts(rim)} fill="#000" opacity="0.35" transform="translate(2.5 3.5)" />
      <polygon points={pts(rim)} fill="#6e4e36" stroke="#2a1a0e" strokeWidth="2.5" strokeLinejoin="round" />
      <ellipse cx="50" cy="50" rx="36" ry="34" fill="#efe6d6" stroke="#8a6a4c" strokeWidth="2" />
      <ellipse cx="50" cy="50" rx="31" ry="29" fill="#b66d00" />
      {spikes.map((spike, i) => (
        <polygon key={i} points={spike.points} fill={spike.fill} stroke="#8a4f00" strokeWidth="0.8" strokeLinejoin="round" />
      ))}
      <circle cx="50" cy="50" r="15" fill="url(#quarry-geode-core)" />
      <Glint x={44} y={42} size={6} />
      <Glint x={60} y={58} size={4} />
    </>
  );
}

/** Which symbols are gems (the high ones, on dark stone) and which are tools (the low ones, on sandstone). */
export const QUARRY_HIGH = new Set<QuarryCell>(["RUBY", "SAPPHIRE", "EMERALD", "AMETHYST", "TOPAZ"]);

/** The stone a symbol sits on: its kind decides the slab's look. */
export function stoneKind(cell: QuarryCell): "high" | "low" | "wild" | "geode" {
  if (cell === "WILD") return "wild";
  if (cell === "GEODE") return "geode";
  return QUARRY_HIGH.has(cell) ? "high" : "low";
}

/** One symbol's drawing, kept whole in its cell. */
export function QuarryIcon({ cell, className }: { cell: QuarryCell; className?: string }) {
  return (
    <svg className={`quarry-icon${className ? ` ${className}` : ""}`} viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {cell === "RUBY" || cell === "SAPPHIRE" || cell === "EMERALD" || cell === "TOPAZ" ? (
        <CutGem name={cell} />
      ) : cell === "AMETHYST" ? (
        <Amethyst />
      ) : cell === "PICK" ? (
        <Pick />
      ) : cell === "LANTERN" ? (
        <Lantern />
      ) : cell === "CART" ? (
        <Cart />
      ) : cell === "HELMET" ? (
        <Helmet />
      ) : cell === "WILD" ? (
        <Wild />
      ) : (
        <Geode />
      )}
    </svg>
  );
}

/** Each symbol's name, for the rules and for screen readers. */
export const QUARRY_NAMES: Record<QuarryCell, string> = {
  RUBY: "Ruby",
  SAPPHIRE: "Sapphire",
  EMERALD: "Emerald",
  AMETHYST: "Amethyst",
  TOPAZ: "Topaz",
  PICK: "Pickaxe",
  LANTERN: "Lantern",
  CART: "Mine cart",
  HELMET: "Helmet",
  WILD: "Wild",
  GEODE: "Golden geode",
};
