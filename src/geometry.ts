/**
 * Pure TypeScript acrylic standee & keychain print-prep geometry engine (100% client-side, zero uploads).
 *
 * Computes exact physical-millimeter manufacturing files for Vograce, pixivFACTORY, Acryl, Redprinting,
 * and Sticker Mule from any transparent RGBA character image (or Look-First generated cast):
 *   1. Exact 2D Euclidean Distance Transform (Felzenszwalb & Huttenlocher, O(W*H))
 *   2. Smooth offset acrylic CutContour via marching squares + Chaikin smoothing + Douglas-Peucker
 *   3. Choked white-ink underbase mask (K100 solid black on transparent canvas, eroded inward by chokeMm)
 *   4. Standee bottom friction peg + matching slotted acrylic base plate (with kerf tolerance)
 *      OR keychain top eyelet boss + 3.5 mm clasp hole
 *   5. 300 DPI front/back PNGs, layered physical-mm SVG (Artwork / WhiteInk / CutContour / BasePlate),
 *      1:1 scale A4 paper-proof PDF with 50 mm calibration ruler, and full ZIP bundle.
 */

import { strToU8, zipSync } from "fflate";

export type StandeeMode = "standee" | "keychain";
export type BaseShape = "circle" | "oval" | "pill";
export type AcrylicPresetId = "vograce-100" | "pixiv-100" | "keychain-60" | "large-150" | "mini-70";

export interface StandeeConfig {
  mode: StandeeMode;
  /** Total artwork height in mm (excluding base peg / keychain loop). */
  heightMm: number;
  /** Clear acrylic border offset outside artwork in mm (typically 2.5 to 3.5 mm). */
  marginMm: number;
  /** Acrylic sheet thickness in mm (typically 3.0 mm standard or 2.8 mm). */
  thicknessMm: number;
  /** Laser kerf / friction fit allowance subtracted from base slot (typically 0.10 mm). */
  kerfMm: number;
  /** White-ink inward choke in mm so white underbase never peeks past lineart (typically 0.15 mm). */
  chokeMm: number;
  /** Standee bottom peg width in mm (auto-clamped to figure width). */
  pegWidthMm: number;
  /** Standee base plate geometry. */
  baseShape: BaseShape;
  /** Standee base plate width in mm. */
  baseWidthMm: number;
  /** Keychain clasp hole diameter in mm (typically 3.5 mm). */
  holeDiameterMm: number;
  /** Double-sided print (includes mirrored back PNG in ZIP). */
  doubleSided: boolean;
  /** Optional corner-flood-fill background removal for opaque-background drawings. */
  removeBackground: boolean;
  /** RGB distance tolerance for flood-fill background removal (10 to 80). */
  bgTolerance: number;
}

export const DEFAULT_STANDEE_CONFIG: StandeeConfig = {
  mode: "standee",
  heightMm: 100,
  marginMm: 3.0,
  thicknessMm: 3.0,
  kerfMm: 0.1,
  chokeMm: 0.15,
  pegWidthMm: 22,
  baseShape: "oval",
  baseWidthMm: 56,
  holeDiameterMm: 3.5,
  doubleSided: true,
  removeBackground: false,
  bgTolerance: 32,
};

export interface AcrylicPreset {
  id: AcrylicPresetId;
  patch: Partial<StandeeConfig>;
}

export const ACRYLIC_PRESETS: readonly AcrylicPreset[] = [
  { id: "vograce-100", patch: { mode: "standee", heightMm: 100, marginMm: 3.0, thicknessMm: 3.0, kerfMm: 0.1, chokeMm: 0.15, pegWidthMm: 22, baseShape: "oval", baseWidthMm: 58 } },
  { id: "pixiv-100", patch: { mode: "standee", heightMm: 100, marginMm: 3.0, thicknessMm: 3.0, kerfMm: 0.1, chokeMm: 0.15, pegWidthMm: 20, baseShape: "circle", baseWidthMm: 54 } },
  { id: "mini-70", patch: { mode: "standee", heightMm: 70, marginMm: 2.5, thicknessMm: 3.0, kerfMm: 0.1, chokeMm: 0.15, pegWidthMm: 16, baseShape: "circle", baseWidthMm: 42 } },
  { id: "large-150", patch: { mode: "standee", heightMm: 150, marginMm: 3.5, thicknessMm: 3.0, kerfMm: 0.1, chokeMm: 0.15, pegWidthMm: 30, baseShape: "oval", baseWidthMm: 76 } },
  { id: "keychain-60", patch: { mode: "keychain", heightMm: 60, marginMm: 2.5, thicknessMm: 3.0, kerfMm: 0.1, chokeMm: 0.15, holeDiameterMm: 3.5 } },
];

export interface Point2D {
  x: number;
  y: number;
}

export interface StandeeComputed {
  /** Tightly cropped RGBA artwork canvas (original resolution, background removed if enabled). */
  artCanvas: HTMLCanvasElement;
  /** Choked K100 white-ink mask canvas (same pixel dimensions as artCanvas). */
  whiteMaskCanvas: HTMLCanvasElement;
  /** Physical acrylic cutout bounding box in mm (origin at 0,0). */
  totalWidthMm: number;
  totalHeightMm: number;
  /** Where the cropped artwork sits inside the physical acrylic bounding box, in mm. */
  artXMm: number;
  artYMm: number;
  artWidthMm: number;
  artHeightMm: number;
  /** Outer acrylic CutContour polyline in mm (closed polygon). */
  contourMm: Point2D[];
  /** Standee bottom peg geometry in mm (present in standee mode). */
  peg?: {
    xMm: number;
    yMm: number;
    widthMm: number;
    heightMm: number;
  };
  /** Matching slotted acrylic base plate in mm (present in standee mode). */
  base?: {
    shape: BaseShape;
    widthMm: number;
    depthMm: number;
    slotWidthMm: number;
    slotDepthMm: number;
  };
  /** Keychain top clasp hole in mm (present in keychain mode). */
  hole?: {
    cxMm: number;
    cyMm: number;
    radiusMm: number;
    outerRadiusMm: number;
  };
  /** Measured stats for UI badges and printer checklist. */
  stats: {
    dpi: number;
    frontPxW: number;
    frontPxH: number;
    contourPoints: number;
    chokeMm: number;
    marginMm: number;
  };
}

const DPI = 300;
const PX_PER_MM = DPI / 25.4; // 11.811023622...
const PT_PER_MM = 72 / 25.4; // 2.834645669...
const INF = 1e20;

/** Decode any uploaded image File or Blob into an HTMLCanvasElement. */
export async function fileToCanvas(blob: Blob, maxSide = 2400): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not read image file"));
      el.src = url;
    });
    const w = img.naturalWidth || 1;
    const h = img.naturalHeight || 1;
    const scale = Math.min(1, maxSide / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement("canvas");
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D unavailable");
    ctx.drawImage(img, 0, 0, cw, ch);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Detect whether an image appears mostly opaque (e.g. a JPG or white-background PNG) so UI can suggest background removal. */
export function imageLooksOpaque(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  const { width, height } = canvas;
  const sampleCorners = [
    ctx.getImageData(0, 0, 1, 1).data[3],
    ctx.getImageData(width - 1, 0, 1, 1).data[3],
    ctx.getImageData(0, height - 1, 1, 1).data[3],
    ctx.getImageData(width - 1, height - 1, 1, 1).data[3],
  ];
  return sampleCorners.every((a) => a > 240);
}

/** Corner flood-fill background remover with 1-pixel anti-alias edge softening. */
function stripCornerBackground(imageData: ImageData, tolerance: number): ImageData {
  const { width: w, height: h, data } = imageData;
  const out = new Uint8ClampedArray(data);
  // Sample average RGB of the four corners
  const corners = [0, (w - 1) * 4, ((h - 1) * w) * 4, ((h - 1) * w + (w - 1)) * 4];
  let r0 = 0, g0 = 0, b0 = 0;
  for (const idx of corners) {
    r0 += out[idx];
    g0 += out[idx + 1];
    b0 += out[idx + 2];
  }
  r0 /= 4;
  g0 /= 4;
  b0 /= 4;

  const tolSq = tolerance * tolerance * 3;
  const softSq = (tolerance + 16) * (tolerance + 16) * 3;
  const visited = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let sp = 0;

  const pushIfBg = (x: number, y: number) => {
    const pos = y * w + x;
    if (visited[pos]) return;
    const i = pos * 4;
    if (out[i + 3] < 20) {
      visited[pos] = 1;
      stack[sp++] = pos;
      return;
    }
    const dr = out[i] - r0;
    const dg = out[i + 1] - g0;
    const db = out[i + 2] - b0;
    if (dr * dr + dg * dg + db * db <= tolSq) {
      visited[pos] = 1;
      stack[sp++] = pos;
    }
  };

  for (let x = 0; x < w; x++) {
    pushIfBg(x, 0);
    pushIfBg(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    pushIfBg(0, y);
    pushIfBg(w - 1, y);
  }

  while (sp > 0) {
    const pos = stack[--sp];
    out[pos * 4 + 3] = 0;
    const x = pos % w;
    const y = (pos - x) / w;
    if (x > 0) pushIfBg(x - 1, y);
    if (x + 1 < w) pushIfBg(x + 1, y);
    if (y > 0) pushIfBg(x, y - 1);
    if (y + 1 < h) pushIfBg(x, y + 1);
  }

  // Feather 1-pixel fringe bordering removed background
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const pos = y * w + x;
      if (visited[pos]) continue;
      if (visited[pos - 1] || visited[pos + 1] || visited[pos - w] || visited[pos + w]) {
        const i = pos * 4;
        const dr = out[i] - r0;
        const dg = out[i + 1] - g0;
        const db = out[i + 2] - b0;
        const dSq = dr * dr + dg * dg + db * db;
        if (dSq < softSq) {
          const factor = Math.max(0, Math.min(1, (dSq - tolSq) / Math.max(1, softSq - tolSq)));
          out[i + 3] = Math.round(out[i + 3] * factor);
        }
      }
    }
  }

  return new ImageData(out, w, h);
}

/** 1D exact squared distance transform (Felzenszwalb & Huttenlocher, 2012). */
function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const diff = q - v[k];
    d[q] = diff * diff + f[v[k]];
  }
}

/** Exact 2D Euclidean Distance Transform returning Euclidean pixel distances to the nearest 1-pixel in `mask`. */
function exactEdt2d(mask: Uint8Array, w: number, h: number): Float32Array {
  const maxDim = Math.max(w, h);
  const f = new Float64Array(maxDim);
  const d = new Float64Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float64Array(maxDim + 1);
  const grid = new Float64Array(w * h);

  // Column pass
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      f[y] = mask[y * w + x] ? 0 : INF;
    }
    edt1d(f, h, d, v, z);
    for (let y = 0; y < h; y++) {
      grid[y * w + x] = d[y];
    }
  }

  // Row pass
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      f[x] = grid[rowOff + x];
    }
    edt1d(f, w, d, v, z);
    for (let x = 0; x < w; x++) {
      out[rowOff + x] = Math.sqrt(d[x]);
    }
  }
  return out;
}

/** Keep only the largest 4-connected component in a binary mask so tiny stray dust specs never create detached laser cuts. */
function keepLargestComponent(mask: Uint8Array, w: number, h: number): Uint8Array {
  const labels = new Int32Array(w * h);
  const stack = new Int32Array(w * h);
  let bestLabel = 0;
  let bestCount = 0;
  let nextLabel = 1;

  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || labels[i]) continue;
    const label = nextLabel++;
    let sp = 0;
    let count = 0;
    stack[sp++] = i;
    labels[i] = label;
    while (sp > 0) {
      const p = stack[--sp];
      count++;
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0 && mask[p - 1] && !labels[p - 1]) { labels[p - 1] = label; stack[sp++] = p - 1; }
      if (x + 1 < w && mask[p + 1] && !labels[p + 1]) { labels[p + 1] = label; stack[sp++] = p + 1; }
      if (y > 0 && mask[p - w] && !labels[p - w]) { labels[p - w] = label; stack[sp++] = p - w; }
      if (y + 1 < h && mask[p + w] && !labels[p + w]) { labels[p + w] = label; stack[sp++] = p + w; }
    }
    if (count > bestCount) {
      bestCount = count;
      bestLabel = label;
    }
  }

  const out = new Uint8Array(w * h);
  if (bestLabel > 0) {
    for (let i = 0; i < w * h; i++) {
      if (labels[i] === bestLabel) out[i] = 1;
    }
  }
  return out;
}

/** Fill interior holes in a binary mask (so CutContour is always one clean exterior acrylic silhouette). */
function fillInteriorHoles(mask: Uint8Array, w: number, h: number): Uint8Array {
  const outside = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let sp = 0;
  const seed = (x: number, y: number) => {
    const p = y * w + x;
    if (!mask[p] && !outside[p]) {
      outside[p] = 1;
      stack[sp++] = p;
    }
  };
  for (let x = 0; x < w; x++) { seed(x, 0); seed(x, h - 1); }
  for (let y = 0; y < h; y++) { seed(0, y); seed(w - 1, y); }
  while (sp > 0) {
    const p = stack[--sp];
    const x = p % w;
    const y = (p - x) / w;
    if (x > 0 && !mask[p - 1] && !outside[p - 1]) { outside[p - 1] = 1; stack[sp++] = p - 1; }
    if (x + 1 < w && !mask[p + 1] && !outside[p + 1]) { outside[p + 1] = 1; stack[sp++] = p + 1; }
    if (y > 0 && !mask[p - w] && !outside[p - w]) { outside[p - w] = 1; stack[sp++] = p - w; }
    if (y + 1 < h && !mask[p + w] && !outside[p + w]) { outside[p + w] = 1; stack[sp++] = p + w; }
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    out[i] = outside[i] ? 0 : 1;
  }
  return out;
}

/** Trace the outer boundary of a solid binary mask using marching squares and return the longest closed loop. */
function traceOuterContour(mask: Uint8Array, w: number, h: number): Point2D[] {
  // Edges represented on half-integer doubled coordinates (2*x, 2*y) to chain segments with exact integer keys.
  const nextMap = new Map<number, number[]>();
  const keyOf = (x2: number, y2: number) => y2 * (w * 2 + 4) + x2;
  const decode = (k: number): Point2D => {
    const stride = w * 2 + 4;
    const y2 = Math.floor(k / stride);
    const x2 = k - y2 * stride;
    return { x: x2 * 0.5, y: y2 * 0.5 };
  };
  const addEdge = (ax2: number, ay2: number, bx2: number, by2: number) => {
    const a = keyOf(ax2, ay2);
    const b = keyOf(bx2, by2);
    const list = nextMap.get(a);
    if (list) list.push(b);
    else nextMap.set(a, [b]);
  };

  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const tl = mask[y * w + x];
      const tr = mask[y * w + x + 1];
      const br = mask[(y + 1) * w + x + 1];
      const bl = mask[(y + 1) * w + x];
      const code = (tl << 3) | (tr << 2) | (br << 1) | bl;
      if (code === 0 || code === 15) continue;

      // Edge midpoints in doubled grid coords
      const topX = x * 2 + 1, topY = y * 2;
      const rightX = (x + 1) * 2, rightY = y * 2 + 1;
      const botX = x * 2 + 1, botY = (y + 1) * 2;
      const leftX = x * 2, leftY = y * 2 + 1;

      // Consistent CCW orientation around solid=1 region
      switch (code) {
        case 1: addEdge(leftX, leftY, botX, botY); break;
        case 2: addEdge(botX, botY, rightX, rightY); break;
        case 3: addEdge(leftX, leftY, rightX, rightY); break;
        case 4: addEdge(rightX, rightY, topX, topY); break;
        case 5:
          addEdge(leftX, leftY, topX, topY);
          addEdge(rightX, rightY, botX, botY);
          break;
        case 6: addEdge(botX, botY, topX, topY); break;
        case 7: addEdge(leftX, leftY, topX, topY); break;
        case 8: addEdge(topX, topY, leftX, leftY); break;
        case 9: addEdge(topX, topY, botX, botY); break;
        case 10:
          addEdge(topX, topY, rightX, rightY);
          addEdge(botX, botY, leftX, leftY);
          break;
        case 11: addEdge(topX, topY, rightX, rightY); break;
        case 12: addEdge(rightX, rightY, leftX, leftY); break;
        case 13: addEdge(rightX, rightY, botX, botY); break;
        case 14: addEdge(botX, botY, leftX, leftY); break;
      }
    }
  }

  let bestLoop: Point2D[] = [];
  const visitedEdges = new Set<string>();

  for (const [start, outs] of nextMap.entries()) {
    for (const firstNext of outs) {
      const firstKey = `${start}>${firstNext}`;
      if (visitedEdges.has(firstKey)) continue;
      const loop: Point2D[] = [];
      let curr = start;
      let next = firstNext;
      let guard = 0;
      while (guard++ < w * h * 2) {
        const ek = `${curr}>${next}`;
        if (visitedEdges.has(ek)) break;
        visitedEdges.add(ek);
        loop.push(decode(curr));
        curr = next;
        if (curr === start) break;
        const candidates = nextMap.get(curr);
        if (!candidates || candidates.length === 0) break;
        const pick = candidates.find((c) => !visitedEdges.has(`${curr}>${c}`));
        if (pick === undefined) break;
        next = pick;
      }
      if (loop.length > bestLoop.length) {
        bestLoop = loop;
      }
    }
  }

  return bestLoop;
}

/** Chaikin corner-cutting smoothing on a closed polyline (preserves crisp flat peg walls). */
function smoothClosedLoop(pts: Point2D[], passes = 2): Point2D[] {
  let curr = pts;
  for (let p = 0; p < passes; p++) {
    const n = curr.length;
    if (n < 4) return curr;
    const next: Point2D[] = [];
    for (let i = 0; i < n; i++) {
      const a = curr[i];
      const b = curr[(i + 1) % n];
      next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
      next.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    curr = next;
  }
  return curr;
}

/** Perpendicular distance from point p to segment ab. */
function pointToSegmentDist(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Douglas-Peucker simplification on a closed polyline (in physical mm). */
function simplifyClosedLoop(pts: Point2D[], epsilon: number): Point2D[] {
  if (pts.length <= 6) return pts;
  const dp = (arr: Point2D[], start: number, end: number, out: Point2D[]) => {
    let maxDist = 0;
    let index = start;
    for (let i = start + 1; i < end; i++) {
      const dist = pointToSegmentDist(arr[i], arr[start], arr[end]);
      if (dist > maxDist) {
        maxDist = dist;
        index = i;
      }
    }
    if (maxDist > epsilon && index !== start && index !== end) {
      dp(arr, start, index, out);
      out.pop();
      dp(arr, index, end, out);
    } else {
      out.push(arr[start], arr[end]);
    }
  };
  const mid = Math.floor(pts.length / 2);
  const a: Point2D[] = [];
  const b: Point2D[] = [];
  dp(pts, 0, mid, a);
  dp(pts, mid, pts.length - 1, b);
  a.pop();
  const merged = [...a, ...b];
  return merged.length >= 4 ? merged : pts;
}

/** Compute the complete physical-mm acrylic standee / keychain geometry & choked white-ink mask. */
export function computeStandeeGeometry(sourceCanvas: HTMLCanvasElement, config: StandeeConfig): StandeeComputed {
  const srcCtx = sourceCanvas.getContext("2d");
  if (!srcCtx) throw new Error("Canvas 2D unavailable");
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;
  let rgba = srcCtx.getImageData(0, 0, sw, sh);

  if (config.removeBackground) {
    rgba = stripCornerBackground(rgba, config.bgTolerance);
  }

  // 1. Tight alpha bounding box
  let minX = sw, minY = sh, maxX = -1, maxY = -1;
  const d = rgba.data;
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      if (d[(y * sw + x) * 4 + 3] >= 20) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    throw new Error("Image appears fully transparent");
  }

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  const artCanvas = document.createElement("canvas");
  artCanvas.width = cropW;
  artCanvas.height = cropH;
  const artCtx = artCanvas.getContext("2d")!;
  const tmpFull = document.createElement("canvas");
  tmpFull.width = sw;
  tmpFull.height = sh;
  tmpFull.getContext("2d")!.putImageData(rgba, 0, 0);
  artCtx.drawImage(tmpFull, minX, minY, cropW, cropH, 0, 0, cropW, cropH);

  // 2. Physical artwork dimensions in mm
  const artHeightMm = Math.max(25, Math.min(240, config.heightMm));
  const artWidthMm = (artHeightMm * cropW) / cropH;
  const marginMm = Math.max(1.2, Math.min(6.0, config.marginMm));
  const thicknessMm = Math.max(2.0, Math.min(5.0, config.thicknessMm));
  const kerfMm = Math.max(0.0, Math.min(0.3, config.kerfMm));
  const chokeMm = Math.max(0.0, Math.min(0.5, config.chokeMm));

  // 3. Working EDT grid (high resolution ~3.5 px/mm, capped cleanly for <30ms compute)
  const gridPxPerMm = Math.max(2.2, Math.min(4.5, 420 / Math.max(artWidthMm, artHeightMm)));
  const extraTopMm = config.mode === "keychain" ? marginMm + 10.0 : marginMm + 2.0;
  const extraBotMm = config.mode === "standee" ? marginMm + thicknessMm + 3.0 : marginMm + 2.0;
  const extraSideMm = marginMm + 3.0;

  const padLeftPx = Math.ceil(extraSideMm * gridPxPerMm);
  const padRightPx = Math.ceil(extraSideMm * gridPxPerMm);
  const padTopPx = Math.ceil(extraTopMm * gridPxPerMm);
  const padBotPx = Math.ceil(extraBotMm * gridPxPerMm);

  const artGridW = Math.max(16, Math.round(artWidthMm * gridPxPerMm));
  const artGridH = Math.max(16, Math.round(artHeightMm * gridPxPerMm));
  const gw = artGridW + padLeftPx + padRightPx;
  const gh = artGridH + padTopPx + padBotPx;

  const gridCanvas = document.createElement("canvas");
  gridCanvas.width = gw;
  gridCanvas.height = gh;
  const gctx = gridCanvas.getContext("2d")!;
  gctx.drawImage(artCanvas, padLeftPx, padTopPx, artGridW, artGridH);
  const gdata = gctx.getImageData(0, 0, gw, gh).data;

  const solidMask = new Uint8Array(gw * gh);
  const invMask = new Uint8Array(gw * gh);
  let sumX = 0;
  let solidCount = 0;
  let topRow = gh;
  let botRow = 0;

  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const idx = y * gw + x;
      const isSolid = gdata[idx * 4 + 3] >= 96 ? 1 : 0;
      solidMask[idx] = isSolid;
      invMask[idx] = isSolid ? 0 : 1;
      if (isSolid) {
        sumX += x;
        solidCount++;
        if (y < topRow) topRow = y;
        if (y > botRow) botRow = y;
      }
    }
  }
  const centroidX = solidCount > 0 ? sumX / solidCount : gw * 0.5;

  // 4. Outer EDT for smooth acrylic border dilation
  const outerDistPx = exactEdt2d(solidMask, gw, gh);
  const marginPx = marginMm * gridPxPerMm;
  const rawAcrylic = new Uint8Array(gw * gh);
  for (let i = 0; i < gw * gh; i++) {
    rawAcrylic[i] = outerDistPx[i] <= marginPx ? 1 : 0;
  }

  let acrylicMask = fillInteriorHoles(keepLargestComponent(rawAcrylic, gw, gh), gw, gh);

  // 5. Attach Standee Bottom Peg OR Keychain Top Eyelet Boss directly into the acrylic mask
  let peg: StandeeComputed["peg"];
  let base: StandeeComputed["base"];
  let hole: StandeeComputed["hole"];

  if (config.mode === "standee") {
    // Find bottom-most contact span of the dilated acrylic slab
    let acrylicBotY = 0;
    let botSumX = 0;
    let botCnt = 0;
    for (let y = gh - 1; y >= 0; y--) {
      for (let x = 0; x < gw; x++) {
        if (acrylicMask[y * gw + x]) {
          if (acrylicBotY === 0) acrylicBotY = y;
          if (acrylicBotY - y <= Math.ceil(2.5 * gridPxPerMm)) {
            botSumX += x;
            botCnt++;
          }
        }
      }
      if (acrylicBotY > 0 && acrylicBotY - y > Math.ceil(2.5 * gridPxPerMm)) break;
    }
    const pegCenterXPx = botCnt > 0 ? (botSumX / botCnt) * 0.7 + centroidX * 0.3 : centroidX;
    const clampedPegW = Math.max(12, Math.min(config.pegWidthMm, Math.max(14, artWidthMm * 0.72)));
    const pegHalfWPx = (clampedPegW * 0.5) * gridPxPerMm;
    const pegHPx = thicknessMm * gridPxPerMm;
    // Peg starts slightly inside acrylic bottom (1.2mm overlap) so laser cutline bridges cleanly
    const pegTopY = Math.max(0, Math.round(acrylicBotY - 1.4 * gridPxPerMm));
    const pegBotY = Math.min(gh - 2, Math.round(acrylicBotY + pegHPx));
    const pegLeftX = Math.max(2, Math.round(pegCenterXPx - pegHalfWPx));
    const pegRightX = Math.min(gw - 3, Math.round(pegCenterXPx + pegHalfWPx));

    for (let y = pegTopY; y <= pegBotY; y++) {
      for (let x = pegLeftX; x <= pegRightX; x++) {
        acrylicMask[y * gw + x] = 1;
      }
    }
    acrylicMask = fillInteriorHoles(acrylicMask, gw, gh);

    const baseWidthMm = Math.max(clampedPegW + 14, Math.min(130, config.baseWidthMm));
    const baseDepthMm = config.baseShape === "circle" ? baseWidthMm : config.baseShape === "oval" ? Math.round(baseWidthMm * 0.64) : Math.max(26, Math.round(baseWidthMm * 0.48));
    peg = {
      xMm: pegLeftX / gridPxPerMm,
      yMm: acrylicBotY / gridPxPerMm,
      widthMm: (pegRightX - pegLeftX) / gridPxPerMm,
      heightMm: (pegBotY - acrylicBotY) / gridPxPerMm,
    };
    base = {
      shape: config.baseShape,
      widthMm: baseWidthMm,
      depthMm: baseDepthMm,
      slotWidthMm: Number(Math.max(8, peg.widthMm - kerfMm).toFixed(2)),
      slotDepthMm: Number(Math.max(1.8, thicknessMm - kerfMm).toFixed(2)),
    };
  } else {
    // Keychain mode: find top-most crest of the acrylic slab and add rounded eyelet boss
    let topSumX = 0;
    let topCnt = 0;
    let acrylicTopY = gh;
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        if (acrylicMask[y * gw + x]) {
          if (acrylicTopY === gh) acrylicTopY = y;
          if (y - acrylicTopY <= Math.ceil(2.5 * gridPxPerMm)) {
            topSumX += x;
            topCnt++;
          }
        }
      }
      if (acrylicTopY < gh && y - acrylicTopY > Math.ceil(2.5 * gridPxPerMm)) break;
    }
    const cxPx = topCnt > 0 ? topSumX / topCnt : centroidX;
    const holeR = Math.max(1.2, Math.min(2.8, config.holeDiameterMm * 0.5));
    const outerR = holeR + 2.8;
    const cyPx = Math.max(Math.ceil((outerR + 1.0) * gridPxPerMm), acrylicTopY - 1.5 * gridPxPerMm);
    const outerRPx = outerR * gridPxPerMm;
    const bridgeHalfW = outerRPx * 0.85;

    for (let y = Math.max(1, Math.floor(cyPx - outerRPx)); y <= Math.min(gh - 2, Math.ceil(acrylicTopY + 3 * gridPxPerMm)); y++) {
      for (let x = Math.max(1, Math.floor(cxPx - outerRPx)); x <= Math.min(gw - 2, Math.ceil(cxPx + outerRPx)); x++) {
        const dist = Math.hypot(x - cxPx, y - cyPx);
        const inBridge = y >= cyPx && y <= acrylicTopY + 2.5 * gridPxPerMm && Math.abs(x - cxPx) <= bridgeHalfW;
        if (dist <= outerRPx || inBridge) {
          acrylicMask[y * gw + x] = 1;
        }
      }
    }
    acrylicMask = fillInteriorHoles(acrylicMask, gw, gh);
    hole = {
      cxMm: cxPx / gridPxPerMm,
      cyMm: cyPx / gridPxPerMm,
      radiusMm: holeR,
      outerRadiusMm: outerR,
    };
  }

  // 6. Trace smooth CutContour and shift coordinates so bounding box starts at (0, 0) mm
  const rawLoopPx = traceOuterContour(acrylicMask, gw, gh);
  const smoothLoopPx = smoothClosedLoop(rawLoopPx, config.mode === "standee" ? 1 : 2);
  const rawLoopMm = smoothLoopPx.map((p) => ({ x: p.x / gridPxPerMm, y: p.y / gridPxPerMm }));
  const simplifiedMm = simplifyClosedLoop(rawLoopMm, 0.16);

  let cMinX = Infinity, cMinY = Infinity, cMaxX = -Infinity, cMaxY = -Infinity;
  for (const p of simplifiedMm) {
    if (p.x < cMinX) cMinX = p.x;
    if (p.y < cMinY) cMinY = p.y;
    if (p.x > cMaxX) cMaxX = p.x;
    if (p.y > cMaxY) cMaxY = p.y;
  }
  const contourMm = simplifiedMm.map((p) => ({
    x: Number((p.x - cMinX).toFixed(2)),
    y: Number((p.y - cMinY).toFixed(2)),
  }));
  const totalWidthMm = Number((cMaxX - cMinX).toFixed(2));
  const totalHeightMm = Number((cMaxY - cMinY).toFixed(2));
  const artXMm = Number((padLeftPx / gridPxPerMm - cMinX).toFixed(2));
  const artYMm = Number((padTopPx / gridPxPerMm - cMinY).toFixed(2));

  if (peg) {
    peg.xMm = Number((peg.xMm - cMinX).toFixed(2));
    peg.yMm = Number((peg.yMm - cMinY).toFixed(2));
  }
  if (hole) {
    hole.cxMm = Number((hole.cxMm - cMinX).toFixed(2));
    hole.cyMm = Number((hole.cyMm - cMinY).toFixed(2));
  }

  // 7. Choked white-ink mask canvas (full artwork resolution, eroded inward by chokeMm)
  const whiteMaskCanvas = buildChokedWhiteMask(artCanvas, artWidthMm, chokeMm);

  const frontPxW = Math.round(totalWidthMm * PX_PER_MM);
  const frontPxH = Math.round(totalHeightMm * PX_PER_MM);

  return {
    artCanvas,
    whiteMaskCanvas,
    totalWidthMm,
    totalHeightMm,
    artXMm,
    artYMm,
    artWidthMm: Number(artWidthMm.toFixed(2)),
    artHeightMm: Number(artHeightMm.toFixed(2)),
    contourMm,
    peg,
    base,
    hole,
    stats: {
      dpi: DPI,
      frontPxW,
      frontPxH,
      contourPoints: contourMm.length,
      chokeMm,
      marginMm,
    },
  };
}

/** Build the choked K100 solid-black white-ink underbase mask on a transparent canvas. */
function buildChokedWhiteMask(artCanvas: HTMLCanvasElement, artWidthMm: number, chokeMm: number): HTMLCanvasElement {
  const w = artCanvas.width;
  const h = artCanvas.height;
  const ctx = artCanvas.getContext("2d")!;
  const src = ctx.getImageData(0, 0, w, h).data;

  // Compute inner EDT at capped grid size if image is very large, then upscale cleanly
  const scale = Math.min(1, 640 / Math.max(w, h));
  const ew = Math.max(8, Math.round(w * scale));
  const eh = Math.max(8, Math.round(h * scale));
  const small = document.createElement("canvas");
  small.width = ew;
  small.height = eh;
  small.getContext("2d")!.drawImage(artCanvas, 0, 0, ew, eh);
  const sdata = small.getContext("2d")!.getImageData(0, 0, ew, eh).data;

  const bgMask = new Uint8Array(ew * eh);
  for (let i = 0; i < ew * eh; i++) {
    bgMask[i] = sdata[i * 4 + 3] < 128 ? 1 : 0;
  }
  const innerDist = exactEdt2d(bgMask, ew, eh);
  const chokePx = (chokeMm / Math.max(1, artWidthMm)) * ew;

  const maskSmall = document.createElement("canvas");
  maskSmall.width = ew;
  maskSmall.height = eh;
  const mctx = maskSmall.getContext("2d")!;
  const mImg = mctx.createImageData(ew, eh);
  for (let i = 0; i < ew * eh; i++) {
    if (innerDist[i] > chokePx) {
      mImg.data[i * 4] = 0;
      mImg.data[i * 4 + 1] = 0;
      mImg.data[i * 4 + 2] = 0;
      mImg.data[i * 4 + 3] = 255;
    }
  }
  mctx.putImageData(mImg, 0, 0);

  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const octx = out.getContext("2d")!;
  octx.drawImage(maskSmall, 0, 0, w, h);
  // Crisp threshold back against original alpha so semi-transparent fringe is strictly clean
  const outImg = octx.getImageData(0, 0, w, h);
  const od = outImg.data;
  for (let i = 0; i < w * h; i++) {
    const keep = od[i * 4 + 3] >= 128 && src[i * 4 + 3] >= 128;
    od[i * 4] = 0;
    od[i * 4 + 1] = 0;
    od[i * 4 + 2] = 0;
    od[i * 4 + 3] = keep ? 255 : 0;
  }
  octx.putImageData(outImg, 0, 0);
  return out;
}

/** Build an SVG path string from closed mm points. */
export function contourToSvgPath(pts: Point2D[], offsetX = 0, offsetY = 0): string {
  if (pts.length === 0) return "";
  const parts = pts.map((p, i) => `${i === 0 ? "M" : "L"}${(p.x + offsetX).toFixed(2)} ${(p.y + offsetY).toFixed(2)}`);
  return `${parts.join(" ")} Z`;
}

/** Render a 300 DPI PNG canvas aligned to the exact physical acrylic bounding box. */
function renderPrintCanvas(computed: StandeeComputed, kind: "front" | "back" | "white"): HTMLCanvasElement {
  const pw = computed.stats.frontPxW;
  const ph = computed.stats.frontPxH;
  const canvas = document.createElement("canvas");
  canvas.width = pw;
  canvas.height = ph;
  const ctx = canvas.getContext("2d")!;
  const dx = Math.round(computed.artXMm * PX_PER_MM);
  const dy = Math.round(computed.artYMm * PX_PER_MM);
  const dw = Math.round(computed.artWidthMm * PX_PER_MM);
  const dh = Math.round(computed.artHeightMm * PX_PER_MM);

  if (kind === "back") {
    ctx.save();
    ctx.translate(pw, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(computed.artCanvas, dx, dy, dw, dh);
    ctx.restore();
  } else if (kind === "white") {
    ctx.drawImage(computed.whiteMaskCanvas, dx, dy, dw, dh);
  } else {
    ctx.drawImage(computed.artCanvas, dx, dy, dw, dh);
  }
  return canvas;
}

async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not encode PNG");
  return new Uint8Array(await blob.arrayBuffer());
}

/** Build a layered physical-mm SVG (Artwork, WhiteInk, CutContour in #FF00FF, BasePlate). */
export function buildLayeredCutlineSvg(computed: StandeeComputed, frontDataUrl?: string, whiteDataUrl?: string): string {
  const pad = 6;
  const gap = 10;
  const baseW = computed.base ? computed.base.widthMm : 0;
  const baseD = computed.base ? computed.base.depthMm : 0;

  const svgW = Number((pad * 2 + computed.totalWidthMm + (computed.base ? gap + baseW : 0)).toFixed(2));
  const svgH = Number((pad * 2 + Math.max(computed.totalHeightMm, baseD)).toFixed(2));

  const cutPath = contourToSvgPath(computed.contourMm, pad, pad);
  const holeMarkup = computed.hole
    ? `\n    <circle cx="${(pad + computed.hole.cxMm).toFixed(2)}" cy="${(pad + computed.hole.cyMm).toFixed(2)}" r="${computed.hole.radiusMm.toFixed(2)}" fill="none" stroke="#FF00FF" stroke-width="0.15" />`
    : "";

  let baseMarkup = "";
  if (computed.base) {
    const bx = pad + computed.totalWidthMm + gap;
    const by = pad + (Math.max(computed.totalHeightMm, baseD) - baseD) * 0.5;
    const bcx = bx + baseW * 0.5;
    const bcy = by + baseD * 0.5;
    const sw = computed.base.slotWidthMm;
    const sd = computed.base.slotDepthMm;
    const outerShape =
      computed.base.shape === "circle"
        ? `<circle cx="${bcx.toFixed(2)}" cy="${bcy.toFixed(2)}" r="${(baseW * 0.5).toFixed(2)}" fill="none" stroke="#FF00FF" stroke-width="0.15" />`
        : computed.base.shape === "oval"
          ? `<ellipse cx="${bcx.toFixed(2)}" cy="${bcy.toFixed(2)}" rx="${(baseW * 0.5).toFixed(2)}" ry="${(baseD * 0.5).toFixed(2)}" fill="none" stroke="#FF00FF" stroke-width="0.15" />`
          : `<rect x="${bx.toFixed(2)}" y="${by.toFixed(2)}" width="${baseW.toFixed(2)}" height="${baseD.toFixed(2)}" rx="${(baseD * 0.5).toFixed(2)}" fill="none" stroke="#FF00FF" stroke-width="0.15" />`;
    const slotRect = `<rect x="${(bcx - sw * 0.5).toFixed(2)}" y="${(bcy - sd * 0.5).toFixed(2)}" width="${sw.toFixed(2)}" height="${sd.toFixed(2)}" rx="0.25" fill="none" stroke="#FF00FF" stroke-width="0.15" />`;
    baseMarkup = `
  <g id="BasePlate">
    ${outerShape}
    ${slotRect}
  </g>`;
  }

  const artLayer = frontDataUrl
    ? `
  <g id="Artwork">
    <image href="${frontDataUrl}" x="${(pad + computed.artXMm).toFixed(2)}" y="${(pad + computed.artYMm).toFixed(2)}" width="${computed.artWidthMm.toFixed(2)}" height="${computed.artHeightMm.toFixed(2)}" preserveAspectRatio="none" />
  </g>`
    : "";

  const whiteLayer = whiteDataUrl
    ? `
  <g id="WhiteInk" opacity="0.35">
    <image href="${whiteDataUrl}" x="${(pad + computed.artXMm).toFixed(2)}" y="${(pad + computed.artYMm).toFixed(2)}" width="${computed.artWidthMm.toFixed(2)}" height="${computed.artHeightMm.toFixed(2)}" preserveAspectRatio="none" />
  </g>`
    : "";

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}mm" height="${svgH}mm" viewBox="0 0 ${svgW} ${svgH}">
  <!-- Almighty Acrylic Standee & Keychain Cut-File (true 1:1 millimeter coordinates) -->
  <!-- Standee: ${computed.totalWidthMm} x ${computed.totalHeightMm} mm | Border margin: ${computed.stats.marginMm} mm | Choke: ${computed.stats.chokeMm} mm -->${whiteLayer}${artLayer}
  <g id="CutContour">
    <path d="${cutPath}" fill="none" stroke="#FF00FF" stroke-width="0.15" stroke-linejoin="round" />${holeMarkup}
  </g>${baseMarkup}
</svg>
`;
}

/** Generate a true 1:1 millimeter A4 printable paper-proof PDF (no external library). */
export function buildPaperProofPdf(computed: StandeeComputed, title: string): Uint8Array {
  const pageWMm = 210;
  const pageHMm = 297;
  const pageWPt = pageWMm * PT_PER_MM;
  const pageHPt = pageHMm * PT_PER_MM;
  const px = (mmX: number) => (mmX * PT_PER_MM).toFixed(2);
  const py = (mmY: number) => ((pageHMm - mmY) * PT_PER_MM).toFixed(2);

  const ops: string[] = [];
  const safeTitle = title.replace(/[^\x20-\x7E]/g, "").slice(0, 60) || "Acrylic Standee 1:1 Proof";

  // Header & 50 mm scale calibration bar
  ops.push("0.1 0.1 0.1 rg");
  ops.push(`BT /F1 11 Tf ${px(15)} ${py(16)} Td (${safeTitle} - 1:1 Scale Paper Proof) Tj ET`);
  const specLine = `Acrylic cut: ${computed.totalWidthMm} x ${computed.totalHeightMm} mm | Margin: ${computed.stats.marginMm} mm | Choke: ${computed.stats.chokeMm} mm${computed.base ? ` | Base slot: ${computed.base.slotWidthMm} x ${computed.base.slotDepthMm} mm` : ""}`;
  ops.push(`BT /F1 8 Tf ${px(15)} ${py(22)} Td (${specLine}) Tj ET`);
  ops.push(`BT /F1 8 Tf ${px(15)} ${py(28)} Td (Print at 100% / Actual Size. Measure the bar below: it must equal exactly 50 mm.) Tj ET`);

  // 50 mm calibration ruler
  ops.push("0.1 0.1 0.1 RG 0.7 w");
  ops.push(`${px(15)} ${py(35)} m ${px(65)} ${py(35)} l S`);
  for (let m = 0; m <= 50; m += 10) {
    const tickH = m === 0 || m === 50 ? 3.5 : 2.0;
    ops.push(`${px(15 + m)} ${py(35 - tickH)} m ${px(15 + m)} ${py(35 + tickH)} l S`);
  }
  ops.push(`BT /F1 7 Tf ${px(68)} ${py(36)} Td (50 mm) Tj ET`);

  // Center standee contour on upper-left / middle of A4
  const startX = Math.max(15, (pageWMm - computed.totalWidthMm) * 0.5);
  const startY = 46;

  // Artwork bounding box (light dashed reference)
  ops.push("0.7 0.7 0.75 RG 0.4 w [3 2] 0 d");
  ops.push(`${px(startX + computed.artXMm)} ${py(startY + computed.artYMm + computed.artHeightMm)} ${(computed.artWidthMm * PT_PER_MM).toFixed(2)} ${(computed.artHeightMm * PT_PER_MM).toFixed(2)} re S`);
  ops.push("[] 0 d");

  // Magenta CutContour path (1:1 scale)
  ops.push("1 0 1 RG 0.6 w 1 j 1 J");
  if (computed.contourMm.length > 2) {
    const first = computed.contourMm[0];
    ops.push(`${px(startX + first.x)} ${py(startY + first.y)} m`);
    for (let i = 1; i < computed.contourMm.length; i++) {
      ops.push(`${px(startX + computed.contourMm[i].x)} ${py(startY + computed.contourMm[i].y)} l`);
    }
    ops.push("h S");
  }

  // Keychain clasp hole (approximated with 24-gon)
  if (computed.hole) {
    const { cxMm, cyMm, radiusMm } = computed.hole;
    const segs = 24;
    for (let i = 0; i < segs; i++) {
      const a = (i * Math.PI * 2) / segs;
      const hx = startX + cxMm + Math.cos(a) * radiusMm;
      const hy = startY + cyMm + Math.sin(a) * radiusMm;
      ops.push(`${px(hx)} ${py(hy)} ${i === 0 ? "m" : "l"}`);
    }
    ops.push("h S");
  }

  // Slotted base plate below standee
  if (computed.base) {
    const baseY = Math.min(pageHMm - computed.base.depthMm - 16, startY + computed.totalHeightMm + 14);
    const bcx = pageWMm * 0.5;
    const bcy = baseY + computed.base.depthMm * 0.5;
    const rx = computed.base.widthMm * 0.5;
    const ry = computed.base.depthMm * 0.5;
    const segs = 48;
    for (let i = 0; i < segs; i++) {
      const a = (i * Math.PI * 2) / segs;
      let bx: number;
      let by: number;
      if (computed.base.shape === "pill") {
        // Stadium / pill outline
        const flat = Math.max(0, rx - ry);
        const cx = Math.cos(a) >= 0 ? bcx + flat : bcx - flat;
        bx = cx + Math.cos(a) * ry;
        by = bcy + Math.sin(a) * ry;
      } else {
        bx = bcx + Math.cos(a) * rx;
        by = bcy + Math.sin(a) * ry;
      }
      ops.push(`${px(bx)} ${py(by)} ${i === 0 ? "m" : "l"}`);
    }
    ops.push("h S");
    // Exact center slot
    const sw = computed.base.slotWidthMm;
    const sd = computed.base.slotDepthMm;
    ops.push(`${px(bcx - sw * 0.5)} ${py(bcy + sd * 0.5)} ${(sw * PT_PER_MM).toFixed(2)} ${(sd * PT_PER_MM).toFixed(2)} re S`);
  }

  const stream = ops.join("\n");
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWPt.toFixed(2)} ${pageHPt.toFixed(2)}] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`,
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    `5 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`,
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return strToU8(pdf);
}

export type StandeeDownloadKind = "zip" | "svg" | "white" | "pdf";

/** Package all print-ready acrylic files into a ZIP or individual file download. */
export async function exportStandeeOutput(
  computed: StandeeComputed,
  config: StandeeConfig,
  kind: StandeeDownloadKind,
  rawName: string,
): Promise<{ bytes: Uint8Array; filename: string; mime: string }> {
  const stem = rawName.replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 48) || (config.mode === "keychain" ? "acrylic-keychain" : "acrylic-standee");

  if (kind === "pdf") {
    return {
      bytes: buildPaperProofPdf(computed, stem),
      filename: `${stem}-1to1-A4-proof.pdf`,
      mime: "application/pdf",
    };
  }

  if (kind === "white") {
    const whiteCanvas = renderPrintCanvas(computed, "white");
    return {
      bytes: await canvasToPngBytes(whiteCanvas),
      filename: `${stem}-white-ink-mask-300dpi.png`,
      mime: "image/png",
    };
  }

  const frontCanvas = renderPrintCanvas(computed, "front");
  const whiteCanvas = renderPrintCanvas(computed, "white");

  if (kind === "svg") {
    const svg = buildLayeredCutlineSvg(computed, frontCanvas.toDataURL("image/png"), whiteCanvas.toDataURL("image/png"));
    return {
      bytes: strToU8(svg),
      filename: `${stem}-cutline-and-base.svg`,
      mime: "image/svg+xml",
    };
  }

  // Full Print-Ready ZIP bundle
  const files: Record<string, Uint8Array> = {};
  files["01-artwork-front-300dpi.png"] = await canvasToPngBytes(frontCanvas);
  if (config.doubleSided) {
    const backCanvas = renderPrintCanvas(computed, "back");
    files["02-artwork-back-mirrored-300dpi.png"] = await canvasToPngBytes(backCanvas);
  }
  files["03-white-ink-mask-300dpi.png"] = await canvasToPngBytes(whiteCanvas);
  files["04-cutline-and-base.svg"] = strToU8(buildLayeredCutlineSvg(computed, frontCanvas.toDataURL("image/png"), whiteCanvas.toDataURL("image/png")));
  files["05-paper-proof-1to1-a4.pdf"] = buildPaperProofPdf(computed, stem);
  files["06-README-printer-specs.txt"] = strToU8(
    [
      `Almighty Acrylic ${config.mode === "keychain" ? "Keychain" : "Standee"} Print-Ready Bundle`,
      `=============================================================`,
      `Mode: ${config.mode === "keychain" ? "Acrylic Keychain Charm" : "Acrylic Standee + Slotted Base"}`,
      `Physical cut size: ${computed.totalWidthMm} mm x ${computed.totalHeightMm} mm`,
      `Artwork height: ${computed.artHeightMm} mm (clear acrylic margin: ${computed.stats.marginMm} mm)`,
      `Acrylic thickness: ${config.thicknessMm.toFixed(1)} mm`,
      `White-ink inward choke: ${computed.stats.chokeMm.toFixed(2)} mm (prevents white halo peeking)`,
      computed.base
        ? `Base plate (${computed.base.shape}): ${computed.base.widthMm} mm x ${computed.base.depthMm} mm | Slot: ${computed.base.slotWidthMm} mm x ${computed.base.slotDepthMm} mm (kerf -${config.kerfMm.toFixed(2)} mm)`
        : `Keychain clasp hole: ${config.holeDiameterMm.toFixed(1)} mm diameter`,
      `Print resolution: ${computed.stats.dpi} DPI (${computed.stats.frontPxW} x ${computed.stats.frontPxH} px)`,
      ``,
      `Files included:`,
      `  01-artwork-front-300dpi.png        - Full-resolution front print layer (transparent PNG)`,
      ...(config.doubleSided ? [`  02-artwork-back-mirrored-300dpi.png - Mirrored back layer for double-sided acrylic printing`] : []),
      `  03-white-ink-mask-300dpi.png       - Choked K100 white-ink underbase mask (upload to White Ink / 白版 / 화이트 layer)`,
      `  04-cutline-and-base.svg            - True 1:1 mm layered SVG (Artwork, WhiteInk, CutContour #FF00FF, BasePlate)`,
      `  05-paper-proof-1to1-a4.pdf         - 1:1 scale A4 printable proof with 50 mm ruler to test-fit before ordering`,
      ``,
      `Printer upload tips:`,
      `  - Vograce / Sticker Mule: Upload 04-cutline-and-base.svg (or 01 + 03 PNGs) and confirm size ${computed.totalHeightMm} mm.`,
      `  - pixivFACTORY / Acryl (アクリルグッズの達人): Use 01-artwork-front-300dpi.png + 03-white-ink-mask-300dpi.png + 04-cutline-and-base.svg.`,
      `  - Redprinting (레드프린팅): Import 04-cutline-and-base.svg in Illustrator/Inkscape; CutContour is 0.15 mm magenta (#FF00FF).`,
      ``,
      `Made with Almighty (https://almighty.you/acrylic-standee-maker)`,
    ].join("\n"),
  );

  return {
    bytes: zipSync(files, { level: 0 }),
    filename: `${stem}-acrylic-${config.mode}-print-pack.zip`,
    mime: "application/zip",
  };
}
