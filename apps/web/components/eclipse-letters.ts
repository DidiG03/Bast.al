/**
 * The free spins card's lettering, drawn as shapes after the user's design: heavy, angular capitals in a Greek
 * manner. O and 0 are pointed hexagons around a diamond, U is cut like a V, the round letters are octagonal, the
 * ends cut square or wedged. The figures are the count's: each as wide as the next (1 sits in the middle of its
 * place), 0 a diamond round a diamond and 1 a slim bar with its ends cut aslant. Each glyph is a polygon outline (holes drawn inside it, so fill it even-odd) on a grid
 * 100 high, the baseline at y 100, with its advance width. Anything not drawn here falls back to its plain letter
 * without accents, then to a space.
 */

type Glyph = { w: number; d: string };

const GLYPHS: Record<string, Glyph> = {
  A: { w: 84, d: "M34,0 L50,0 L84,100 L60,100 L55,82 L29,82 L24,100 L0,100 Z M42,26 L50,62 L34,62 Z" },
  B: { w: 74, d: "M0,0 L56,0 L70,14 L70,38 L60,48 L72,60 L72,86 L58,100 L0,100 Z M22,18 L46,18 L50,22 L50,36 L46,40 L22,40 Z M22,58 L48,58 L52,62 L52,78 L48,82 L22,82 Z" },
  C: { w: 72, d: "M18,0 L60,0 L72,12 L72,32 L50,32 L46,20 L30,20 L22,30 L22,70 L30,80 L46,80 L50,68 L72,68 L72,88 L60,100 L18,100 L0,82 L0,18 Z" },
  D: { w: 76, d: "M0,0 L56,0 L76,20 L76,80 L56,100 L0,100 Z M22,20 L46,20 L54,30 L54,70 L46,80 L22,80 Z" },
  E: { w: 62, d: "M0,0 L62,0 L62,22 L56,20 L22,20 L22,40 L48,40 L48,58 L22,58 L22,80 L56,80 L62,78 L62,100 L0,100 Z" },
  F: { w: 60, d: "M0,0 L60,0 L60,22 L54,20 L22,20 L22,42 L48,42 L48,60 L22,60 L22,92 L26,100 L-4,100 L0,92 Z" },
  G: { w: 76, d: "M18,0 L62,0 L74,12 L74,30 L52,30 L48,20 L30,20 L22,30 L22,70 L30,80 L50,80 L54,74 L54,64 L40,64 L40,46 L76,46 L76,88 L64,100 L18,100 L0,82 L0,18 Z" },
  H: { w: 78, d: "M0,0 L22,0 L22,40 L56,40 L56,0 L78,0 L78,100 L56,100 L56,60 L22,60 L22,100 L0,100 Z" },
  I: { w: 30, d: "M0,0 L30,0 L26,8 L26,92 L30,100 L0,100 L4,92 L4,8 Z" },
  J: { w: 56, d: "M30,0 L60,0 L56,8 L56,84 L42,100 L10,100 L0,88 L0,66 L22,66 L22,78 L34,78 L34,8 Z" },
  K: { w: 78, d: "M0,0 L22,0 L22,40 L52,0 L76,0 L40,48 L78,100 L52,100 L22,58 L22,100 L0,100 Z" },
  L: { w: 60, d: "M-4,0 L26,0 L22,8 L22,80 L56,80 L60,76 L60,100 L0,100 L0,8 Z" },
  M: { w: 98, d: "M0,0 L26,0 L49,46 L72,0 L98,0 L98,100 L76,100 L76,44 L56,78 L42,78 L22,44 L22,100 L0,100 Z" },
  N: { w: 80, d: "M0,0 L24,0 L58,62 L58,0 L80,0 L80,100 L58,100 L22,36 L22,100 L0,100 Z" },
  O: { w: 80, d: "M40,0 L80,26 L80,74 L40,100 L0,74 L0,26 Z M40,26 L57,50 L40,74 L23,50 Z" },
  P: { w: 72, d: "M0,0 L56,0 L72,16 L72,48 L56,64 L22,64 L22,92 L26,100 L-4,100 L0,92 Z M22,18 L46,18 L50,22 L50,42 L46,46 L22,46 Z" },
  Q: { w: 82, d: "M40,0 L80,26 L80,74 L40,100 L0,74 L0,26 Z M40,26 L57,50 L40,74 L23,50 Z M52,92 L66,83 L84,106 L62,106 Z" },
  R: { w: 78, d: "M0,0 L56,0 L72,16 L72,44 L60,56 L78,100 L54,100 L40,62 L22,62 L22,100 L0,100 Z M22,18 L46,18 L50,22 L50,40 L46,44 L22,44 Z" },
  S: { w: 70, d: "M14,0 L64,0 L70,6 L70,28 L48,28 L48,20 L26,20 L24,22 L24,36 L58,40 L70,52 L70,88 L58,100 L6,100 L0,94 L0,70 L22,70 L22,80 L46,80 L48,78 L48,62 L12,58 L0,46 L0,14 Z" },
  T: { w: 72, d: "M0,0 L72,0 L72,22 L47,22 L47,92 L51,100 L21,100 L25,92 L25,22 L0,22 Z" },
  U: { w: 78, d: "M0,0 L24,0 L33,72 L45,72 L54,0 L78,0 L62,100 L16,100 Z" },
  V: { w: 80, d: "M0,0 L24,0 L40,70 L56,0 L80,0 L52,100 L28,100 Z" },
  W: { w: 112, d: "M0,0 L23,0 L32,64 L44,20 L68,20 L80,64 L89,0 L112,0 L96,100 L72,100 L56,46 L40,100 L16,100 Z" },
  X: { w: 80, d: "M0,0 L25,0 L40,32 L55,0 L80,0 L53,50 L80,100 L55,100 L40,68 L25,100 L0,100 L27,50 Z" },
  Y: { w: 78, d: "M0,0 L24,0 L39,34 L54,0 L78,0 L50,54 L50,92 L54,100 L24,100 L28,92 L28,54 Z" },
  Z: { w: 70, d: "M0,0 L70,0 L70,20 L28,80 L70,80 L70,100 L0,100 L0,80 L42,20 L0,20 Z" },
  Ë: { w: 62, d: "M0,0 L62,0 L62,22 L56,20 L22,20 L22,40 L48,40 L48,58 L22,58 L22,80 L56,80 L62,78 L62,100 L0,100 Z M8,-28 L26,-28 L26,-10 L8,-10 Z M36,-28 L54,-28 L54,-10 L36,-10 Z" },
  Ç: { w: 72, d: "M18,0 L60,0 L72,12 L72,32 L50,32 L46,20 L30,20 L22,30 L22,70 L30,80 L46,80 L50,68 L72,68 L72,88 L60,100 L18,100 L0,82 L0,18 Z M30,100 L46,100 L46,112 L36,124 L24,124 L32,112 Z" },
  "0": { w: 80, d: "M40,0 L80,50 L40,100 L0,50 Z M40,30 L57,50 L40,70 L23,50 Z" },
  "1": { w: 80, d: "M38,7 L56,0 L56,91 L38,98 Z" },
  "2": { w: 66, d: "M8,0 L58,0 L66,8 L66,48 L26,80 L66,80 L66,100 L0,100 L0,76 L44,42 L44,20 L22,20 L22,30 L0,30 L0,8 Z" },
  "3": { w: 66, d: "M0,0 L58,0 L66,8 L66,40 L58,50 L66,60 L66,92 L58,100 L0,100 L0,80 L44,80 L44,60 L18,60 L18,40 L44,40 L44,20 L0,20 Z" },
  "4": { w: 70, d: "M36,0 L60,0 L60,62 L70,62 L70,80 L60,80 L60,100 L38,100 L38,80 L0,80 L0,62 Z M38,26 L38,62 L18,62 Z" },
  "5": { w: 66, d: "M0,0 L64,0 L64,20 L22,20 L22,36 L58,36 L66,44 L66,92 L58,100 L0,100 L0,80 L44,80 L44,56 L0,56 Z" },
  "6": { w: 68, d: "M10,0 L62,0 L62,20 L22,20 L22,38 L58,38 L68,48 L68,90 L58,100 L10,100 L0,90 L0,10 Z M22,56 L46,56 L46,80 L22,80 Z" },
  "7": { w: 64, d: "M0,0 L64,0 L64,20 L34,100 L10,100 L40,20 L0,20 Z" },
  "8": { w: 68, d: "M10,0 L58,0 L66,8 L66,40 L58,50 L68,60 L68,90 L58,100 L10,100 L0,90 L0,60 L10,50 L2,40 L2,8 Z M22,18 L46,18 L46,40 L22,40 Z M22,60 L46,60 L46,82 L22,82 Z" },
  "9": { w: 68, d: "M58,100 L6,100 L6,80 L46,80 L46,62 L10,62 L0,52 L0,10 L10,0 L58,0 L68,10 L68,90 Z M22,20 L46,20 L46,44 L22,44 Z" },
  "!": { w: 28, d: "M2,0 L26,0 L22,70 L6,70 Z M4,80 L24,80 L24,100 L4,100 Z" },
  "?": { w: 64, d: "M6,0 L56,0 L64,8 L64,44 L42,58 L42,70 L20,70 L20,48 L42,36 L42,20 L22,20 L22,30 L0,30 L0,8 Z M20,80 L42,80 L42,100 L20,100 Z" },
  ".": { w: 26, d: "M2,80 L24,80 L24,100 L2,100 Z" },
  ",": { w: 26, d: "M2,80 L24,80 L24,100 L12,114 L4,114 L10,100 L2,100 Z" },
  "-": { w: 44, d: "M0,42 L44,42 L44,60 L0,60 Z" },
  ":": { w: 26, d: "M2,26 L24,26 L24,46 L2,46 Z M2,80 L24,80 L24,100 L2,100 Z" },
};

const SPACE = 34;
export const LETTER_GAP = 6;

function glyphOf(letter: string): Glyph | null {
  const upper = letter.toLocaleUpperCase();
  if (GLYPHS[upper]) return GLYPHS[upper];
  const plain = upper.normalize("NFD").replace(/[̀-ͯ]/g, "");
  return GLYPHS[plain] ?? null;
}

/** How wide a line is on the glyphs' grid (100 high). */
export function letteringWidth(text: string): number {
  let width = 0;
  const letters = Array.from(text);
  letters.forEach((letter, index) => {
    width += glyphOf(letter)?.w ?? SPACE;
    if (index < letters.length - 1) width += LETTER_GAP;
  });
  return width;
}

/** One letter's outline, scaled by `sx` across and `sy` down, centred on x 0 with its baseline at y 0. */
export function letterPath(letter: string, sx: number, sy: number): { d: string; width: number } {
  const glyph = glyphOf(letter);
  if (!glyph) return { d: "", width: SPACE * sx };
  return { d: place(glyph.d, -glyph.w / 2, -100, sx, sy), width: glyph.w * sx };
}

/** A line's outline: its letters set side by side at the given scales, centred on x 0 with its baseline at y 0. */
export function linePath(text: string, sx: number, sy: number): { d: string; width: number } {
  const total = letteringWidth(text);
  let at = -total / 2;
  const parts: string[] = [];
  for (const letter of Array.from(text)) {
    const glyph = glyphOf(letter);
    if (glyph) parts.push(place(glyph.d, at, -100, sx, sy));
    at += (glyph?.w ?? SPACE) + LETTER_GAP;
  }
  return { d: parts.join(" "), width: total * sx };
}

/** Moves a glyph's points by (dx, dy) on its grid, then scales them. */
function place(d: string, dx: number, dy: number, sx: number, sy: number): string {
  return d.replace(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g, (_, x: string, y: string) => `${((+x + dx) * sx).toFixed(1)},${((+y + dy) * sy).toFixed(1)}`);
}
