import type { ReefSymbol } from "../lib/api";

/**
 * Great Blue TM's symbols: the game's own pictures, loaded once by
 * loadReefPictures and drawn square at the size asked for, each made once
 * per size.
 */

/** The pictures drawn for the game, cut from their blue ground. */
const PICTURES: Record<ReefSymbol, string> = {
  MANTA: "/casino/reef/symbols/orca.webp",
  TURTLE: "/casino/reef/symbols/turtle.webp",
  // The pearl shell keeps its own red tile and gold frame.
  SHELL: "/casino/reef/symbols/shell.webp",
  OCTOPUS: "/casino/reef/symbols/shark.webp",
  CRAB: "/casino/reef/symbols/starfish.webp",
  ACE: "/casino/reef/symbols/ace.webp",
  QUEEN: "/casino/reef/symbols/queen.webp",
  TEN: "/casino/reef/symbols/ten.webp",
  NINE: "/casino/reef/symbols/nine.webp",
};

/**
 * How big each picture is drawn, as a share of its cell. The pictures carry a transparent margin (about 4% a side), so
 * at 1.04 their drawing fills about 96% of the cell and only empty margin runs past its edge. The pearl shell is a
 * full tile with a gold frame, kept just inside the cell.
 */
const DEFAULT_SCALE = 1.04;
const SCALE: Partial<Record<ReefSymbol, number>> = { SHELL: 0.98 };

const pictures = new Map<string, HTMLImageElement>();
let loading: Promise<void> | null = null;

/** Loads the pictures once. Call it before the first drawing; a picture that fails to load leaves its cell empty. */
export function loadReefPictures(): Promise<void> {
  loading ??= Promise.all(
    Object.entries(PICTURES).map(async ([symbol, src]) => {
      const image = new Image();
      image.src = src;
      try {
        await image.decode();
        pictures.set(symbol, image);
      } catch {
        // Its cell stays empty rather than holding up the game.
      }
    }),
  ).then(() => {
    // Anything drawn before the pictures came is drawn again.
    drawn.clear();
    addresses.clear();
  });
  return loading;
}

const drawn = new Map<string, HTMLCanvasElement>();

/** A square picture of a symbol, `size` pixels across, on a transparent ground (the reels' water shows through). */
export function drawReefSymbol(symbol: string, size: number): HTMLCanvasElement {
  const key = `${symbol}:${size}`;
  const cached = drawn.get(key);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  // On the CPU: the picture is read back into the reels' textures and as image addresses.
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const picture = pictures.get(symbol);
  if (picture) {
    const box = size * (SCALE[symbol as ReefSymbol] ?? DEFAULT_SCALE);
    ctx.imageSmoothingQuality = "high";
    ctx.shadowColor = "rgba(0, 12, 40, 0.45)";
    ctx.shadowBlur = size * 0.03;
    ctx.shadowOffsetY = size * 0.012;
    ctx.drawImage(picture, (size - box) / 2, (size - box) / 2, box, box);
  }
  drawn.set(key, canvas);
  return canvas;
}

const addresses = new Map<string, string>();

/** The same picture as an image address, for the paytable and the list of wins. Made once per size. */
export function reefSymbolImage(symbol: string, size = 96): string {
  const key = `${symbol}:${size}`;
  let address = addresses.get(key);
  if (!address) {
    address = drawReefSymbol(symbol, size).toDataURL("image/png");
    addresses.set(key, address);
  }
  return address;
}

/** Makes the small pictures ahead of time, one per idle moment, so none is drawn just as a spin lands. */
export function prepareReefImages(size = 96) {
  const queue = Array.from(pictures.keys());
  const idle = (work: () => void) =>
    typeof window.requestIdleCallback === "function" ? window.requestIdleCallback(work, { timeout: 2000 }) : window.setTimeout(work, 50);
  const next = () => {
    const symbol = queue.shift();
    if (!symbol) return;
    reefSymbolImage(symbol, size);
    idle(next);
  };
  idle(next);
}
