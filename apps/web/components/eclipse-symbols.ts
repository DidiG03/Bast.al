import type { EclipseCell, EclipseProfile } from "../lib/api";

/**
 * Zeus Vs Hades Gods Of War 250's symbols, drawn in the browser: no pictures to load. Each side has its own colours (the Sun warm
 * golds and reds, the Moon cool silvers and violets); the shapes are the same, so a symbol pays the same on both.
 * Each is drawn once per side and size.
 */

type Palette = {
  /** Light to dark, for the big shapes. */
  hi: string;
  mid: string;
  lo: string;
  /** A second colour, for details. */
  accent: string;
  glow: string;
  /** The card ranks: A, K, Q, J, 10. */
  ranks: [string, string, string, string, string];
};

const PALETTES: Record<EclipseProfile, Palette> = {
  SUN: { hi: "#fff4b8", mid: "#ffb21f", lo: "#c2410c", accent: "#ff4d2e", glow: "rgba(255, 170, 40, 0.75)", ranks: ["#ff3b5c", "#ff7a1a", "#ffd23f", "#ff5fa2", "#f59e0b"] },
  MOON: { hi: "#f4f7ff", mid: "#9db4ff", lo: "#3b2a8c", accent: "#7ef0ff", glow: "rgba(140, 170, 255, 0.75)", ranks: ["#b67cff", "#5d7bff", "#5ee0ff", "#c9d4ff", "#3ad1b0"] },
};

const RANKS: Partial<Record<EclipseCell, [string, number]>> = { ACE: ["A", 0], KING: ["K", 1], QUEEN: ["Q", 2], JACK: ["J", 3], TEN: ["10", 4] };

/**
 * The symbols that are pictures rather than drawn, on both sides: the card ranks as gold-rimmed letters and numbers;
 * the Planet, Comet, Hourglass and Star as an eagle, a crested helmet, a chalice and a Pegasus; the Wild as a framed
 * WILD; and the Bonus portal as a temple in the clouds. SIDE_ART adds pictures for one side only. They're loaded once
 * with loadEclipseArt before the reels are made; until then, or if one fails to load, the drawn symbol is used instead.
 */
const ART: Partial<Record<EclipseCell, string>> = {
  ACE: "/casino/eclipse/ace.webp",
  KING: "/casino/eclipse/king.webp",
  QUEEN: "/casino/eclipse/queen.webp",
  JACK: "/casino/eclipse/jack.webp",
  PLANET: "/casino/eclipse/eagle.webp",
  COMET: "/casino/eclipse/helmet.webp",
  HOURGLASS: "/casino/eclipse/chalice.webp",
  STAR: "/casino/eclipse/pegasus.webp",
  TEN: "/casino/eclipse/ten.webp",
  WILD: "/casino/eclipse/wild.webp",
  SCATTER: "/casino/eclipse/temple.webp",
};

/**
 * Pictures for one side only. On the Moon side Zeus is the top symbol, in place of the crescent moon, and the Wild is a
 * lightning bolt on a blue orb in a gold Greek-key ring; on the Sun side, a red horned sun sign on a lava orb in the
 * same ring for its eclipse wild. On both sides the plain Wild is the framed WILD; in free spins it shows as the eclipse
 * wild's picture too.
 * On the Sun side
 * the top symbol is a crowned king in flames, in place of the sun; the three-headed wolf takes the Pegasus's place and
 * a golden temple in lava the cloud temple's (the Bonus portal); the card ranks are the same letters in a ring of fire,
 * and the eagle, helmet and chalice are fiery ones of its own.
 */
const SIDE_ART: Partial<Record<EclipseProfile, Partial<Record<EclipseCell, string>>>> = {
  // The Wild is the framed WILD (ART's) in normal play; in free spins the game shows its Wilds as XWILD, the lightning.
  MOON: { ORB: "/casino/eclipse/zeus.webp", XWILD: "/casino/eclipse/moon-wild.webp" },
  SUN: {
    ACE: "/casino/eclipse/sun-ace.webp",
    KING: "/casino/eclipse/sun-king.webp",
    QUEEN: "/casino/eclipse/sun-queen.webp",
    JACK: "/casino/eclipse/sun-jack.webp",
    TEN: "/casino/eclipse/sun-ten.webp",
    PLANET: "/casino/eclipse/sun-eagle.webp",
    COMET: "/casino/eclipse/sun-helmet.webp",
    HOURGLASS: "/casino/eclipse/sun-chalice.webp",
    ORB: "/casino/eclipse/sun-fire-king.webp",
    STAR: "/casino/eclipse/sun-wolves.webp",
    SCATTER: "/casino/eclipse/sun-temple.webp",
    // The Wild is the framed WILD (ART's) in normal play; in free spins the game shows its Wilds as XWILD, this sign.
    XWILD: "/casino/eclipse/sun-wild.webp",
  },
};

/**
 * The Pegasus, the temple, Zeus (the Moon side's orb), the eagle and the helmet: drawn bigger than the rest, the
 * Pegasus, temple, Zeus and the framed WILD biggest.
 */
const BIG = new Set<EclipseCell>(["STAR", "SCATTER", "ORB", "PLANET", "COMET"]);

/** The Pegasus, the temple (the Bonus portal), Zeus and the framed WILD: on the wide reels they land bigger than their cell. */
export const HUGE: readonly EclipseCell[] = ["STAR", "SCATTER", "ORB", "WILD"];

/**
 * How much bigger than their cell the HUGE symbols are drawn on the wide (Moon) reels once they land, spilling a
 * little into the rows round them: with the picture as wide as the cell allows, it then reaches nearly to the reel's
 * edges.
 */
export const HUGE_GROW = 1.22;

/**
 * The room a picture may fill, [wide, high], in units of the cell's height (100). `across` is how wide the cell is in
 * those units: 100 when it's square, more on the Moon side's wide cells, where pictures can spread out. The eagle and
 * the helmet get the full height; the rest keep a margin, so those two stand out bigger.
 */
function fitFor(profile: EclipseProfile, symbol: EclipseCell, across: number): [number, number] {
  // On wide cells the HUGE pictures are drawn to be grown by HUGE_GROW: nearly the whole reel wide once they are.
  if (HUGE.includes(symbol) && across > 100) return [(across - 2) / HUGE_GROW, 100];
  // The Sun side's letters carry their ring of fire round them: given more room, so the letter itself is about as big
  // as on the Moon side, the flames reaching towards the cell's edges.
  if (profile === "SUN" && RANKS[symbol]) return [across - 2, 98];
  // The wilds, the eclipse (expanding) wild as well (lightning on the Moon side, the horned sun on the Sun side), are
  // tall badges, drawn as big as the other big symbols.
  if (BIG.has(symbol) || symbol === "WILD" || symbol === "XWILD") return [across - 4, across > 100 ? 94 : 96];
  return across > 100 ? [100, 84] : [90, 78];
}

/** The drawn symbols (no picture), a little larger than they were drawn at first. */
const DRAWN_SCALE = 1.1;

/** The loaded pictures, by "SIDE:SYMBOL" for a side's own and "*:SYMBOL" for both sides'. */
const pictures = new Map<string, HTMLImageElement>();
let loadingArt: Promise<void> | null = null;

const pictureFor = (profile: EclipseProfile, symbol: EclipseCell) => pictures.get(`${profile}:${symbol}`) ?? pictures.get(`*:${symbol}`);

/** Loads the symbol pictures; resolves once each has loaded or failed. Pictures already drawn are drawn again. */
export function loadEclipseArt(): Promise<void> {
  const wanted: Array<[string, string]> = [
    ...Object.entries(ART).map(([symbol, src]) => [`*:${symbol}`, src] as [string, string]),
    ...Object.entries(SIDE_ART).flatMap(([side, art]) => Object.entries(art ?? {}).map(([symbol, src]) => [`${side}:${symbol}`, src] as [string, string])),
  ];
  loadingArt ??= Promise.all(
    wanted.map(
      ([key, src]) =>
        new Promise<void>((resolve) => {
          const picture = new Image();
          picture.decoding = "async";
          picture.onload = () => {
            pictures.set(key, picture);
            resolve();
          };
          picture.onerror = () => resolve();
          picture.src = src;
        }),
    ),
  ).then(() => {
    drawn.clear();
    addresses.clear();
  });
  return loadingArt;
}

const drawn = new Map<string, HTMLCanvasElement>();

/** The drawing function for one side, as the reels want it: a square picture `size` pixels across, on a clear ground. */
export function eclipseDrawer(profile: EclipseProfile) {
  return (symbol: string, size: number, height?: number) => drawEclipseSymbol(profile, symbol as EclipseCell, size, height);
}

/**
 * One symbol, `size` pixels wide by `height` tall (square unless given). It's drawn in a square of the cell's height,
 * 100 units across, centred; a picture may spread wider across a wide cell.
 */
export function drawEclipseSymbol(profile: EclipseProfile, symbol: EclipseCell, size: number, height = size): HTMLCanvasElement {
  const key = `${profile}:${symbol}:${size}x${height}`;
  const cached = drawn.get(key);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const p = PALETTES[profile];
  ctx.translate((size - height) / 2, 0);
  ctx.scale(height / 100, height / 100);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const rank = RANKS[symbol];
  const picture = pictureFor(profile, symbol);
  if (picture) {
    drawPicture(ctx, picture, fitFor(profile, symbol, (100 * size) / height));
    drawn.set(key, canvas);
    return canvas;
  }
  ctx.translate(50, 50);
  ctx.scale(DRAWN_SCALE, DRAWN_SCALE);
  ctx.translate(-50, -50);
  if (rank) drawRank(ctx, rank[0], p.ranks[rank[1]]);
  else if (symbol === "ORB") (profile === "SUN" ? drawSun : drawCrescent)(ctx, p);
  else if (symbol === "PLANET") drawPlanet(ctx, p);
  else if (symbol === "COMET") drawComet(ctx, p);
  else if (symbol === "STAR") drawStar(ctx, p);
  else if (symbol === "HOURGLASS") drawHourglass(ctx, p);
  else if (symbol === "WILD") drawWild(ctx, p);
  else if (symbol === "XWILD") drawEclipse(ctx, p);
  else if (symbol === "SCATTER") drawPortal(ctx, p);
  drawn.set(key, canvas);
  return canvas;
}

const addresses = new Map<string, string>();

/** The same picture as an image address, for the paytable and the list of wins. */
export function eclipseSymbolImage(profile: EclipseProfile, symbol: EclipseCell, size = 96): string {
  const key = `${profile}:${symbol}:${size}`;
  let address = addresses.get(key);
  if (!address) {
    address = drawEclipseSymbol(profile, symbol, size).toDataURL("image/png");
    addresses.set(key, address);
  }
  return address;
}

function radial(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, stops: Array<[number, string]>) {
  const gradient = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.05, x, y, r);
  for (const [at, color] of stops) gradient.addColorStop(at, color);
  return gradient;
}

function linear(ctx: CanvasRenderingContext2D, y0: number, y1: number, stops: Array<[number, string]>) {
  const gradient = ctx.createLinearGradient(0, y0, 0, y1);
  for (const [at, color] of stops) gradient.addColorStop(at, color);
  return gradient;
}

function glow(ctx: CanvasRenderingContext2D, color: string, blur = 8) {
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
}

function noGlow(ctx: CanvasRenderingContext2D) {
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
}

/**
 * A symbol picture, as large as fits in the room given (in the cell's 100 units), centred a little high: a soft
 * dark shadow below it, so it stands off the reel.
 */
function drawPicture(ctx: CanvasRenderingContext2D, picture: HTMLImageElement, [room, roomHigh]: [number, number]) {
  const scale = Math.min(room / picture.naturalWidth, roomHigh / picture.naturalHeight);
  const width = picture.naturalWidth * scale;
  const height = picture.naturalHeight * scale;
  // Shadow sizes are in canvas pixels, not in the 100-wide drawing units: scale them by the canvas's size.
  const unit = ctx.getTransform().a;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.shadowColor = "rgba(0, 0, 0, 0.9)";
  ctx.shadowBlur = 6 * unit;
  ctx.shadowOffsetX = 1.5 * unit;
  ctx.shadowOffsetY = 5 * unit;
  // A little high, to leave room for the shadow below; a picture as tall as the cell, centred.
  ctx.drawImage(picture, 50 - width / 2, (height > 90 ? 50 : 47) - height / 2, width, height);
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  noGlow(ctx);
}

/** A card rank in thick bevelled letters. */
function drawRank(ctx: CanvasRenderingContext2D, text: string, color: string) {
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `900 ${text.length > 1 ? 56 : 70}px "Lilita One", "Arial Black", system-ui, sans-serif`;
  glow(ctx, "rgba(0,0,0,0.55)", 6);
  ctx.lineWidth = 9;
  ctx.strokeStyle = "#1a0f2e";
  ctx.strokeText(text, 50, 54);
  noGlow(ctx);
  ctx.fillStyle = linear(ctx, 20, 85, [
    [0, "#ffffff"],
    [0.35, color],
    [1, shade(color, -0.45)],
  ]);
  ctx.fillText(text, 50, 54);
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(255,255,255,0.65)";
  ctx.strokeText(text, 50, 54);
}

/** The Sun side's top symbol: a blazing disc with rays. */
function drawSun(ctx: CanvasRenderingContext2D, p: Palette) {
  ctx.save();
  ctx.translate(50, 50);
  glow(ctx, p.glow, 12);
  ctx.fillStyle = p.mid;
  for (let i = 0; i < 12; i++) {
    ctx.rotate(Math.PI / 6);
    ctx.beginPath();
    ctx.moveTo(-7, -26);
    ctx.lineTo(0, i % 2 ? -44 : -38);
    ctx.lineTo(7, -26);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(50, 50, 27, 0, Math.PI * 2);
  ctx.fillStyle = radial(ctx, 50, 50, 27, [
    [0, p.hi],
    [0.55, p.mid],
    [1, p.lo],
  ]);
  ctx.fill();
  noGlow(ctx);
  // A calm face: two closed eyes and a smile.
  ctx.strokeStyle = shade(p.lo, -0.2);
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(41, 47, 4.5, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.moveTo(63.5, 47.6);
  ctx.arc(59, 47, 4.5, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.moveTo(42, 58);
  ctx.quadraticCurveTo(50, 65, 58, 58);
  ctx.stroke();
}

/** The Moon side's top symbol: a crescent with two small stars. */
function drawCrescent(ctx: CanvasRenderingContext2D, p: Palette) {
  glow(ctx, p.glow, 14);
  ctx.beginPath();
  ctx.arc(48, 52, 34, 0.3 * Math.PI, 1.7 * Math.PI, false);
  ctx.arc(62, 44, 28, 1.55 * Math.PI, 0.45 * Math.PI, true);
  ctx.closePath();
  ctx.fillStyle = radial(ctx, 40, 50, 36, [
    [0, p.hi],
    [0.6, p.mid],
    [1, p.lo],
  ]);
  ctx.fill();
  noGlow(ctx);
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(255,255,255,0.7)";
  ctx.stroke();
  sparkle(ctx, 74, 66, 7, p.accent);
  sparkle(ctx, 80, 24, 5, p.hi);
}

function sparkle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  ctx.save();
  glow(ctx, color, 6);
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    const reach = i % 2 ? r * 0.3 : r;
    ctx.lineTo(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** A ringed planet. */
function drawPlanet(ctx: CanvasRenderingContext2D, p: Palette) {
  const ring = (front: boolean) => {
    ctx.save();
    ctx.translate(50, 52);
    ctx.rotate(-0.38);
    ctx.beginPath();
    ctx.ellipse(0, 0, 44, 12, 0, front ? 0 : Math.PI, front ? Math.PI : Math.PI * 2);
    ctx.lineWidth = 6;
    ctx.strokeStyle = p.accent;
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.strokeStyle = p.hi;
    ctx.stroke();
    ctx.restore();
  };
  ring(false);
  glow(ctx, p.glow, 10);
  ctx.beginPath();
  ctx.arc(50, 52, 26, 0, Math.PI * 2);
  ctx.fillStyle = radial(ctx, 50, 52, 26, [
    [0, p.hi],
    [0.5, p.mid],
    [1, p.lo],
  ]);
  ctx.fill();
  noGlow(ctx);
  // Bands across the planet.
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = "rgba(255,255,255,0.3)";
  ctx.lineWidth = 3;
  for (const y of [42, 52, 62]) {
    ctx.beginPath();
    ctx.moveTo(20, y - 6);
    ctx.quadraticCurveTo(50, y + 4, 80, y - 10);
    ctx.stroke();
  }
  ctx.restore();
  ring(true);
}

/** A comet with its long tail. */
function drawComet(ctx: CanvasRenderingContext2D, p: Palette) {
  ctx.save();
  ctx.translate(50, 50);
  ctx.rotate(-Math.PI / 4);
  const tail = ctx.createLinearGradient(-46, 0, 20, 0);
  tail.addColorStop(0, "rgba(255,255,255,0)");
  tail.addColorStop(0.7, p.mid);
  tail.addColorStop(1, p.hi);
  ctx.fillStyle = tail;
  ctx.beginPath();
  ctx.moveTo(-48, 0);
  ctx.quadraticCurveTo(-10, -22, 18, -16);
  ctx.lineTo(18, 16);
  ctx.quadraticCurveTo(-10, 22, -48, 0);
  ctx.fill();
  ctx.fillStyle = p.accent;
  ctx.globalAlpha = 0.6;
  ctx.beginPath();
  ctx.moveTo(-36, 0);
  ctx.quadraticCurveTo(-6, -9, 16, -7);
  ctx.lineTo(16, 7);
  ctx.quadraticCurveTo(-6, 9, -36, 0);
  ctx.fill();
  ctx.globalAlpha = 1;
  glow(ctx, p.glow, 14);
  ctx.beginPath();
  ctx.arc(22, 0, 16, 0, Math.PI * 2);
  ctx.fillStyle = radial(ctx, 22, 0, 16, [
    [0, "#ffffff"],
    [0.5, p.hi],
    [1, p.mid],
  ]);
  ctx.fill();
  ctx.restore();
  noGlow(ctx);
}

/** An eight-pointed star. */
function drawStar(ctx: CanvasRenderingContext2D, p: Palette) {
  glow(ctx, p.glow, 12);
  ctx.beginPath();
  for (let i = 0; i < 16; i++) {
    const angle = (i * Math.PI) / 8 - Math.PI / 2;
    const reach = i % 2 ? 17 : i % 4 === 0 ? 42 : 30;
    ctx.lineTo(50 + Math.cos(angle) * reach, 50 + Math.sin(angle) * reach);
  }
  ctx.closePath();
  ctx.fillStyle = radial(ctx, 50, 50, 40, [
    [0, p.hi],
    [0.5, p.mid],
    [1, p.lo],
  ]);
  ctx.fill();
  noGlow(ctx);
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(255,255,255,0.75)";
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(50, 50, 8, 0, Math.PI * 2);
  ctx.fillStyle = p.accent;
  ctx.fill();
}

/** An hourglass in a brass frame. */
function drawHourglass(ctx: CanvasRenderingContext2D, p: Palette) {
  glow(ctx, "rgba(0,0,0,0.5)", 6);
  ctx.fillStyle = linear(ctx, 12, 88, [
    [0, p.hi],
    [1, p.lo],
  ]);
  ctx.fillRect(24, 12, 52, 9);
  ctx.fillRect(24, 79, 52, 9);
  ctx.fillRect(27, 20, 5, 60);
  ctx.fillRect(68, 20, 5, 60);
  noGlow(ctx);
  ctx.beginPath();
  ctx.moveTo(35, 22);
  ctx.lineTo(65, 22);
  ctx.quadraticCurveTo(64, 42, 52, 50);
  ctx.quadraticCurveTo(64, 58, 65, 78);
  ctx.lineTo(35, 78);
  ctx.quadraticCurveTo(36, 58, 48, 50);
  ctx.quadraticCurveTo(36, 42, 35, 22);
  ctx.fillStyle = "rgba(255,255,255,0.22)";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(255,255,255,0.8)";
  ctx.stroke();
  // The sand: a little left on top, a heap at the bottom, a thread falling.
  ctx.fillStyle = p.accent;
  ctx.beginPath();
  ctx.moveTo(42, 36);
  ctx.lineTo(58, 36);
  ctx.quadraticCurveTo(56, 44, 50, 48);
  ctx.quadraticCurveTo(44, 44, 42, 36);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(37, 77);
  ctx.quadraticCurveTo(50, 58, 63, 77);
  ctx.fill();
  ctx.fillRect(49.2, 48, 1.6, 22);
}

/** A rounded tile with a frame, for the wilds. */
function tile(ctx: CanvasRenderingContext2D, p: Palette, fill: string | CanvasGradient) {
  glow(ctx, p.glow, 10);
  ctx.beginPath();
  ctx.roundRect(8, 14, 84, 72, 14);
  ctx.fillStyle = fill;
  ctx.fill();
  noGlow(ctx);
  ctx.lineWidth = 4;
  ctx.strokeStyle = linear(ctx, 14, 86, [
    [0, p.hi],
    [0.5, p.mid],
    [1, p.lo],
  ]);
  ctx.stroke();
}

/** The wild: WILD in big letters on a tile. */
function drawWild(ctx: CanvasRenderingContext2D, p: Palette) {
  tile(ctx, p, linear(ctx, 14, 86, [
    [0, shade(p.lo, -0.35)],
    [1, shade(p.lo, -0.6)],
  ]));
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `900 30px "Lilita One", "Arial Black", system-ui, sans-serif`;
  ctx.lineWidth = 6;
  ctx.strokeStyle = "#140a24";
  ctx.strokeText("WILD", 50, 52);
  ctx.fillStyle = linear(ctx, 38, 66, [
    [0, "#ffffff"],
    [0.45, p.hi],
    [1, p.mid],
  ]);
  ctx.fillText("WILD", 50, 52);
}

/** The eclipse (the expanding wild): a dark disc ringed with a bright corona. */
function drawEclipse(ctx: CanvasRenderingContext2D, p: Palette) {
  ctx.beginPath();
  ctx.arc(50, 50, 40, 0, Math.PI * 2);
  ctx.fillStyle = radial(ctx, 50, 50, 44, [
    [0, "rgba(255,255,255,0)"],
    [0.6, "rgba(255,255,255,0)"],
    [0.72, p.hi],
    [0.82, p.mid],
    [1, "rgba(0,0,0,0)"],
  ]);
  glow(ctx, p.glow, 18);
  ctx.fill();
  noGlow(ctx);
  ctx.beginPath();
  ctx.arc(50, 50, 27, 0, Math.PI * 2);
  ctx.fillStyle = radial(ctx, 50, 50, 27, [
    [0, "#2a2340"],
    [1, "#07050f"],
  ]);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = p.hi;
  ctx.stroke();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `900 17px "Lilita One", "Arial Black", system-ui, sans-serif`;
  ctx.fillStyle = p.hi;
  ctx.fillText("WILD", 50, 51);
}

/** The scatter: a ringed portal with a star at its heart. */
function drawPortal(ctx: CanvasRenderingContext2D, p: Palette) {
  glow(ctx, p.glow, 16);
  for (const [r, w, color] of [
    [40, 5, p.mid],
    [31, 3, p.accent],
    [23, 2, p.hi],
  ] as const) {
    ctx.beginPath();
    ctx.arc(50, 50, r, 0, Math.PI * 2);
    ctx.lineWidth = w;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  noGlow(ctx);
  // Marks round the outer ring, like an astrolabe's.
  ctx.strokeStyle = p.hi;
  ctx.lineWidth = 2;
  for (let i = 0; i < 24; i++) {
    const angle = (i * Math.PI) / 12;
    const inner = i % 2 ? 36 : 34;
    ctx.beginPath();
    ctx.moveTo(50 + Math.cos(angle) * inner, 50 + Math.sin(angle) * inner);
    ctx.lineTo(50 + Math.cos(angle) * 38, 50 + Math.sin(angle) * 38);
    ctx.stroke();
  }
  sparkle(ctx, 50, 50, 15, "#ffffff");
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `900 13px "Lilita One", "Arial Black", system-ui, sans-serif`;
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#140a24";
  ctx.strokeText("BONUS", 50, 90);
  ctx.fillStyle = p.hi;
  ctx.fillText("BONUS", 50, 90);
}

/** A colour made lighter (amount > 0) or darker (< 0). */
function shade(hex: string, amount: number) {
  const value = parseInt(hex.slice(1), 16);
  const channel = (shift: number) => {
    const c = (value >> shift) & 0xff;
    const next = amount < 0 ? c * (1 + amount) : c + (255 - c) * amount;
    return Math.max(0, Math.min(255, Math.round(next)));
  };
  return `rgb(${channel(16)}, ${channel(8)}, ${channel(0)})`;
}
