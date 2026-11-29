// Sum 29 broadsheet — Sunday 29 November 2026.
// A 1024x1024 newspaper front page drawn from scratch with pure TypeScript
// (stdlib only: node:zlib for PNG encoding, node:fs for output).
// Everything is vector: a hand-built stroke font, flat vector illustrations,
// and a simplified world map. Deterministic output — no dates, no randomness.
//
// Usage: node main.ts [outDir]   (default outDir is /output)
// Writes entry.png into outDir.

import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";

const SS = 2; // supersampling factor: draw at 2048, downsample to 1024
const W = 1024;
const H = 1024;
const DW = W * SS;
const DH = H * SS;

type RGB = [number, number, number];

function hex(h: string): RGB {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---- palette ----
const PAPER = hex("#f7f3e8");
const PAPER2 = hex("#efe8d3");
const INK = hex("#141414");
const NAVY = hex("#12294d");
const NAVY2 = hex("#1d3a66");
const RED = hex("#b91c1c");
const RED2 = hex("#8f1515");
const GREY = hex("#6b6b6b");
const LINE = hex("#2b2b2b");
const FAINT = hex("#c9c2ae");
const WHITE: RGB = [255, 255, 255];
const SKY = hex("#bcd6e8");
const LAND = hex("#b9c4a4");
const SEA = hex("#dde8ea");
const GOLD = hex("#e8b400");
const GREEN = hex("#1b5e20");
const BLUE = hex("#0d47a1");

// ---- CRC32 + PNG ----
const CRC_TABLE: number[] = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t.push(c >>> 0);
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

function pngEncode(rgb: Uint8Array, w: number, h: number): Buffer {
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0; // filter: none
    raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (1 + w * 3) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- canvas (drawn at 2x, coordinates in 1024-space) ----
class Canvas {
  buf: Uint8Array;
  clipX0 = 0;
  clipY0 = 0;
  clipX1 = DW;
  clipY1 = DH;
  constructor() {
    this.buf = new Uint8Array(DW * DH * 3);
  }
  setClip(x: number, y: number, w: number, h: number): void {
    this.clipX0 = Math.max(0, Math.round(x * SS));
    this.clipY0 = Math.max(0, Math.round(y * SS));
    this.clipX1 = Math.min(DW, Math.round((x + w) * SS));
    this.clipY1 = Math.min(DH, Math.round((y + h) * SS));
  }
  clearClip(): void {
    this.clipX0 = 0;
    this.clipY0 = 0;
    this.clipX1 = DW;
    this.clipY1 = DH;
  }
  set(x: number, y: number, c: RGB): void {
    if (x < this.clipX0 || y < this.clipY0 || x >= this.clipX1 || y >= this.clipY1) return;
    if (x < 0 || y < 0 || x >= DW || y >= DH) return;
    const i = (y * DW + x) * 3;
    this.buf[i] = c[0];
    this.buf[i + 1] = c[1];
    this.buf[i + 2] = c[2];
  }
  fill(c: RGB): void {
    for (let i = 0; i < DW * DH; i++) {
      this.buf[i * 3] = c[0];
      this.buf[i * 3 + 1] = c[1];
      this.buf[i * 3 + 2] = c[2];
    }
  }
  rect(x: number, y: number, w: number, h: number, c: RGB): void {
    const x0 = Math.max(0, Math.round(x * SS));
    const y0 = Math.max(0, Math.round(y * SS));
    const x1 = Math.min(DW, Math.round((x + w) * SS));
    const y1 = Math.min(DH, Math.round((y + h) * SS));
    for (let yy = y0; yy < y1; yy++) {
      for (let xx = x0; xx < x1; xx++) {
        const i = (yy * DW + xx) * 3;
        this.buf[i] = c[0];
        this.buf[i + 1] = c[1];
        this.buf[i + 2] = c[2];
      }
    }
  }
  // filled square stamp centred on a device pixel
  stamp(dx: number, dy: number, side: number, c: RGB): void {
    const r = Math.floor(side / 2);
    for (let yy = dy - r; yy <= dy + r; yy++) {
      for (let xx = dx - r; xx <= dx + r; xx++) this.set(xx, yy, c);
    }
  }
  line(x1: number, y1: number, x2: number, y2: number, thick: number, c: RGB): void {
    const ax = Math.round(x1 * SS);
    const ay = Math.round(y1 * SS);
    const bx = Math.round(x2 * SS);
    const by = Math.round(y2 * SS);
    const t = Math.max(1, Math.round(thick * SS));
    const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay), 1);
    for (let i = 0; i <= steps; i++) {
      const px = Math.round(ax + ((bx - ax) * i) / steps);
      const py = Math.round(ay + ((by - ay) * i) / steps);
      this.stamp(px, py, t, c);
    }
  }
  disc(cx: number, cy: number, r: number, c: RGB): void {
    const x0 = Math.round((cx - r) * SS);
    const x1 = Math.round((cx + r) * SS);
    const y0 = Math.round((cy - r) * SS);
    const y1 = Math.round((cy + r) * SS);
    const rr = r * SS;
    const ccx = cx * SS;
    const ccy = cy * SS;
    for (let yy = y0; yy <= y1; yy++) {
      for (let xx = x0; xx <= x1; xx++) {
        const dx = xx - ccx;
        const dy = yy - ccy;
        if (dx * dx + dy * dy <= rr * rr) this.set(xx, yy, c);
      }
    }
  }
  ring(cx: number, cy: number, r: number, thick: number, c: RGB): void {
    const steps = Math.max(24, Math.round(r * 6));
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const b = ((i + 1) / steps) * Math.PI * 2;
      this.line(cx + Math.cos(a) * r, cy + Math.sin(a) * r, cx + Math.cos(b) * r, cy + Math.sin(b) * r, thick, c);
    }
  }
  // scanline fill of a polygon (points in 1024-space)
  poly(pts: [number, number][], c: RGB): void {
    const p = pts.map(([x, y]) => [Math.round(x * SS), Math.round(y * SS)] as [number, number]);
    let minY = DH;
    let maxY = 0;
    for (const [, y] of p) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    minY = Math.max(0, minY);
    maxY = Math.min(DH - 1, maxY);
    for (let y = minY; y <= maxY; y++) {
      const xs: number[] = [];
      for (let i = 0; i < p.length; i++) {
        const [x1, y1] = p[i];
        const [x2, y2] = p[(i + 1) % p.length];
        if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
          xs.push(Math.round(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)));
        }
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const a = Math.max(0, xs[k]);
        const b = Math.min(DW - 1, xs[k + 1]);
        for (let x = a; x <= b; x++) this.set(x, y, c);
      }
    }
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB): void {
    const pts: [number, number][] = [];
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
    }
    this.poly(pts, c);
  }
  // downsample 2x -> 1x, returns 1024x1024 RGB
  downsample(): Uint8Array {
    const out = new Uint8Array(W * H * 3);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let dy = 0; dy < SS; dy++) {
          for (let dx = 0; dx < SS; dx++) {
            const i = ((y * SS + dy) * DW + (x * SS + dx)) * 3;
            r += this.buf[i];
            g += this.buf[i + 1];
            b += this.buf[i + 2];
          }
        }
        const o = (y * W + x) * 3;
        const n = SS * SS;
        out[o] = Math.round(r / n);
        out[o + 1] = Math.round(g / n);
        out[o + 2] = Math.round(b / n);
      }
    }
    return out;
  }
}

const cv = new Canvas();

// ---- stroke font ----
// Each glyph is a set of segments on a 5-wide x 8-tall grid (x 0..4, y 0..7).
// Cap height is 6 units (y 0..6), baseline y=6, descender row y=7.
// Format: "x1,y1,x2,y2;x1,y1,x2,y2;..."
const GLYPHS: Record<string, string> = {
  A: "0,6 2,0;2,0 4,6;1,4 3,4",
  B: "0,0 0,6;0,0 3,0;3,0 4,1;4,1 4,2;4,2 3,3;3,3 0,3;3,3 4,4;4,4 4,5;4,5 3,6;3,6 0,6",
  C: "4,1 3,0;3,0 1,0;1,0 0,1;0,1 0,5;0,5 1,6;1,6 3,6;3,6 4,5",
  D: "0,0 0,6;0,0 3,0;3,0 4,1;4,1 4,5;4,5 3,6;3,6 0,6",
  E: "0,0 0,6;0,0 4,0;0,3 3,3;0,6 4,6",
  F: "0,0 0,6;0,0 4,0;0,3 3,3",
  G: "4,1 3,0;3,0 1,0;1,0 0,1;0,1 0,5;0,5 1,6;1,6 3,6;3,6 4,5;4,5 4,3;4,3 2,3",
  H: "0,0 0,6;4,0 4,6;0,3 4,3",
  I: "0,0 4,0;2,0 2,6;0,6 4,6",
  J: "4,0 4,5;4,5 3,6;3,6 1,6;1,6 0,5",
  K: "0,0 0,6;4,0 0,3;0,3 4,6",
  L: "0,0 0,6;0,6 4,6",
  M: "0,6 0,0;0,0 2,3;2,3 4,0;4,0 4,6",
  N: "0,6 0,0;0,0 4,6;4,6 4,0",
  O: "1,0 3,0;3,0 4,1;4,1 4,5;4,5 3,6;3,6 1,6;1,6 0,5;0,5 0,1;0,1 1,0",
  P: "0,0 0,6;0,0 3,0;3,0 4,1;4,1 4,2;4,2 3,3;3,3 0,3",
  Q: "1,0 3,0;3,0 4,1;4,1 4,5;4,5 3,6;3,6 1,6;1,6 0,5;0,5 0,1;0,1 1,0;3,4 4,6",
  R: "0,0 0,6;0,0 3,0;3,0 4,1;4,1 4,2;4,2 3,3;3,3 0,3;2,3 4,6",
  S: "4,1 3,0;3,0 1,0;1,0 0,1;0,1 0,2;0,2 1,3;1,3 3,3;3,3 4,4;4,4 4,5;4,5 3,6;3,6 1,6;1,6 0,5",
  T: "0,0 4,0;2,0 2,6",
  U: "0,0 0,5;0,5 1,6;1,6 3,6;3,6 4,5;4,5 4,0",
  V: "0,0 2,6;2,6 4,0",
  W: "0,0 1,6;1,6 2,3;2,3 3,6;3,6 4,0",
  X: "0,0 4,6;4,0 0,6",
  Y: "0,0 2,3;2,3 4,0;2,3 2,6",
  Z: "0,0 4,0;4,0 0,6;0,6 4,6",
  "0": "1,0 3,0;3,0 4,1;4,1 4,5;4,5 3,6;3,6 1,6;1,6 0,5;0,5 0,1;0,1 1,0;1,2 3,4",
  "1": "1,1 2,0;2,0 2,6;0,6 4,6",
  "2": "0,1 1,0;1,0 3,0;3,0 4,1;4,1 4,3;4,3 0,6;0,6 4,6",
  "3": "0,1 1,0;1,0 3,0;3,0 4,1;4,1 4,3;4,3 3,4;3,4 4,5;4,5 3,6;3,6 1,6;1,6 0,5",
  "4": "0,0 0,4;0,4 4,4;3,0 3,6",
  "5": "4,0 0,0;0,0 0,3;0,3 3,3;3,3 4,4;4,4 4,5;4,5 3,6;3,6 1,6;1,6 0,5",
  "6": "4,1 3,0;3,0 1,0;1,0 0,1;0,1 0,5;0,5 1,6;1,6 3,6;3,6 4,5;4,5 4,3;4,3 0,3",
  "7": "0,0 4,0;4,0 2,6",
  "8": "1,0 3,0;3,0 4,1;4,1 4,2;4,2 3,3;3,3 1,3;1,3 0,2;0,2 0,1;0,1 1,0;0,4 1,3;3,3 4,4;4,4 4,5;4,5 3,6;3,6 1,6;1,6 0,5;0,5 0,4",
  "9": "0,3 4,3;4,3 4,1;4,1 3,0;3,0 1,0;1,0 0,1;0,1 0,3;4,3 4,5;4,5 3,6;3,6 1,6;1,6 0,5",
  ".": "2,6 2,6",
  ",": "2,6 2,6;2,6 1,7",
  ":": "2,2 2,2;2,5 2,5",
  ";": "2,2 2,2;2,5 2,5;2,5 1,7",
  "!": "2,0 2,4;2,6 2,6",
  "?": "1,1 2,0;2,0 3,0;3,0 4,1;4,1 4,2;4,2 3,3;3,3 2,3;2,6 2,6",
  "'": "2,0 1,2",
  '"': "1,0 1,2;3,0 3,2",
  "-": "0,3 4,3",
  "(": "3,0 2,1;2,1 2,5;2,5 3,6",
  ")": "1,0 2,1;2,1 2,5;2,5 1,6",
  "/": "4,6 0,0",
  "%": "4,0 0,6;1,1 1,1;3,5 3,5",
  $: "2,0 2,6;4,1 3,0;3,0 1,0;1,0 0,1;0,1 0,2;0,2 1,3;1,3 3,3;3,3 4,4;4,4 4,5;4,5 3,6;3,6 1,6;1,6 0,5",
  "&": "3,0 1,1;1,1 0,3;0,3 1,5;1,5 3,5;3,5 4,4;4,4 3,2;3,2 1,4;1,4 0,6;0,6 2,6",
  "+": "2,1 2,5;0,3 4,3",
  "#": "1,0 1,6;3,0 3,6;0,2 4,2;0,4 4,4",
  "·": "2,3 2,3",
  "°": "1,0 3,0;3,0 4,1;4,1 3,2;3,2 1,2;1,2 0,1;0,1 1,0",
  "=": "0,2 4,2;0,4 4,4",
  _: "0,6 4,6",
  "£": "3,0 1,0;1,0 0,1;0,1 0,5;0,5 1,6;1,6 3,6;0,3 3,3;0,4 2,4",
  "’": "2,0 1,2",
  "–": "0,3 4,3",
  "—": "0,3 4,3",
  "×": "0,1 4,5;4,1 0,5",
  "é": "0,6 2,0;2,0 4,6;1,4 3,4;2,0 3,0",
  "í": "0,0 4,0;2,0 2,6;0,6 4,6;2,0 3,0",
};

const NARROW = new Set(["I", "J", "1", ".", ",", ":", ";", "!", "'", '"', "(", ")", "/", "·", "°", "’"]);
const WIDE = new Set(["M", "W", "—"]);

function glyphAdvance(ch: string): number {
  if (ch === " ") return 2.4;
  if (NARROW.has(ch)) return 2.6;
  if (WIDE.has(ch)) return 5.6;
  return 4.6;
}

function isLower(ch: string): boolean {
  return ch >= "a" && ch <= "z";
}

function drawGlyph(ch: string, x: number, yTop: number, size: number, c: RGB, bold: boolean): void {
  const up = isLower(ch) ? ch.toUpperCase() : ch;
  const g = GLYPHS[up];
  if (!g) return;
  const small = isLower(ch) ? 0.74 : 1;
  const u = (size / 6) * small; // px per grid unit
  const yBase = yTop + (isLower(ch) ? size * 0.26 : 0);
  const thick = bold ? Math.max(0.9, size * 0.14 * small) : Math.max(0.7, size * 0.09 * small);
  for (const seg of g.split(";")) {
    const [p1, p2] = seg.split(" ");
    const [a, b] = p1.split(",").map((v) => parseFloat(v));
    const [d, e] = p2.split(",").map((v) => parseFloat(v));
    cv.line(x + a * u, yBase + b * u, x + d * u, yBase + e * u, thick, c);
  }
}

function textWidth(s: string, size: number, bold = false): number {
  const u = size / 6;
  let w = 0;
  for (const ch of s) {
    const base = glyphAdvance(isLower(ch) ? ch.toUpperCase() : ch);
    const adv = base + (bold ? 0.5 : 0);
    w += adv * u * (isLower(ch) ? 0.74 : 1);
  }
  return w;
}

// Draw text; x,y = top-left of cap height. Returns width drawn.
function text(s: string, x: number, y: number, size: number, c: RGB, bold = false, align: "left" | "center" | "right" = "left"): number {
  const w = textWidth(s, size, bold);
  let cx = x;
  if (align === "center") cx = x - w / 2;
  if (align === "right") cx = x - w;
  let px = cx;
  const u = size / 6;
  for (const ch of s) {
    if (ch !== " ") drawGlyph(ch, px, y, size, c, bold);
    const base = glyphAdvance(isLower(ch) ? ch.toUpperCase() : ch);
    const adv = base + (bold ? 0.5 : 0);
    px += adv * u * (isLower(ch) ? 0.74 : 1);
  }
  return w;
}

// Word-wrap into lines that fit maxW. Returns lines.
function wrap(s: string, size: number, maxW: number, bold = false): string[] {
  const words = s.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const wd of words) {
    const trial = cur ? cur + " " + wd : wd;
    if (textWidth(trial, size, bold) <= maxW || !cur) {
      cur = trial;
    } else {
      lines.push(cur);
      cur = wd;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

// Draw wrapped text in a box; returns the y just below the last line.
function para(s: string, x: number, y: number, size: number, maxW: number, c: RGB, bold = false, leading?: number): number {
  const lines = wrap(s, size, maxW, bold);
  const lh = leading ?? size * 1.3;
  for (let i = 0; i < lines.length; i++) text(lines[i], x, y + i * lh, size, c, bold);
  return y + lines.length * lh;
}

// Shrink a single-line string until it fits maxW (never below minSize).
function fitLine(s: string, x: number, y: number, size: number, maxW: number, c: RGB, bold = false, minSize = 7): number {
  let sz = size;
  while (sz > minSize && textWidth(s, sz) > maxW) sz -= 0.5;
  text(s, x, y, sz, c, bold);
  return sz;
}

// ---- world map (rough low-poly continents, lon/lat) ----
type LonLat = [number, number];
const CONTINENTS: LonLat[][] = [
  // North America
  [[-168, 66], [-150, 70], [-135, 69], [-125, 71], [-110, 68], [-95, 69], [-85, 66], [-80, 73], [-70, 62], [-60, 60], [-55, 47], [-60, 45], [-70, 42], [-75, 35], [-80, 26], [-84, 30], [-90, 21], [-87, 15], [-92, 14], [-97, 16], [-105, 20], [-110, 23], [-115, 29], [-122, 37], [-125, 42], [-125, 49], [-130, 55], [-140, 60], [-152, 58], [-162, 58], [-168, 66]],
  // Greenland
  [[-58, 64], [-52, 60], [-43, 60], [-40, 64], [-42, 70], [-50, 74], [-58, 76], [-65, 76], [-62, 72], [-58, 64]],
  // South America
  [[-79, 9], [-77, 4], [-72, 2], [-64, 0], [-52, 4], [-50, 0], [-44, -3], [-35, -8], [-37, -13], [-40, -20], [-48, -26], [-52, -33], [-58, -38], [-65, -41], [-68, -50], [-70, -54], [-73, -50], [-73, -37], [-72, -20], [-77, -12], [-81, -6], [-80, 2], [-79, 9]],
  // Europe
  [[-10, 36], [-9, 38], [-9, 43], [-2, 44], [-1, 46], [-4, 48], [0, 50], [2, 51], [5, 53], [8, 55], [8, 57], [10, 59], [12, 56], [18, 56], [21, 55], [21, 58], [24, 59], [28, 60], [30, 62], [30, 66], [32, 70], [40, 68], [44, 67], [45, 64], [42, 60], [39, 57], [35, 55], [32, 52], [30, 50], [28, 46], [29, 44], [23, 40], [22, 40], [19, 42], [15, 44], [12, 44], [8, 44], [7, 44], [3, 43], [3, 42], [-1, 38], [-6, 36], [-9, 37], [-10, 36]],
  // Africa
  [[-17, 15], [-16, 20], [-15, 27], [-10, 31], [-5, 35], [0, 36], [10, 37], [11, 34], [20, 32], [25, 32], [30, 31], [32, 31], [34, 28], [36, 22], [38, 18], [40, 15], [43, 11], [48, 11], [51, 11], [51, 5], [48, 0], [44, -5], [40, -10], [39, -16], [35, -20], [33, -26], [31, -29], [28, -33], [25, -34], [20, -35], [17, -32], [15, -27], [13, -22], [12, -18], [12, -12], [9, -1], [9, 4], [6, 4], [0, 6], [-8, 5], [-13, 8], [-17, 12], [-17, 15]],
  // Asia
  [[30, 70], [35, 69], [40, 68], [45, 68], [50, 69], [55, 69], [60, 69], [68, 72], [75, 73], [85, 74], [95, 76], [105, 77], [115, 73], [125, 72], [135, 71], [145, 72], [155, 70], [162, 66], [170, 67], [178, 65], [178, 62], [170, 60], [162, 58], [158, 53], [150, 59], [145, 60], [142, 55], [142, 50], [140, 45], [138, 40], [135, 35], [130, 34], [127, 35], [126, 38], [122, 39], [121, 36], [120, 32], [122, 30], [120, 28], [118, 25], [113, 22], [110, 20], [108, 18], [106, 10], [104, 9], [101, 8], [100, 6], [98, 10], [97, 15], [94, 17], [92, 21], [89, 22], [87, 22], [85, 20], [82, 17], [80, 13], [78, 8], [76, 10], [74, 15], [72, 20], [70, 22], [67, 25], [64, 25], [61, 25], [58, 25], [56, 27], [54, 27], [52, 28], [50, 29], [49, 30], [48, 30], [44, 31], [43, 34], [40, 36], [36, 36], [34, 36], [33, 38], [30, 38], [28, 39], [27, 40], [26, 40], [28, 42], [28, 45], [30, 46], [30, 50], [31, 55], [30, 60], [30, 65], [30, 70]],
  // Australia
  [[113, -22], [114, -28], [114, -32], [115, -35], [118, -35], [122, -34], [126, -32], [129, -32], [132, -32], [135, -35], [138, -35], [140, -38], [144, -38], [147, -39], [150, -37], [153, -32], [153, -27], [152, -24], [150, -22], [146, -19], [143, -15], [142, -11], [140, -12], [137, -12], [136, -15], [135, -15], [132, -12], [130, -13], [128, -14], [125, -14], [122, -17], [119, -19], [116, -20], [113, -22]],
  // Indonesia / SE Asia islands
  [[95, 5], [98, 4], [100, 0], [102, -2], [105, -5], [108, -6], [110, -7], [113, -8], [116, -9], [119, -10], [122, -9], [125, -9], [128, -8], [131, -4], [133, -3], [136, -2], [138, -3], [140, -4], [141, -6], [138, -8], [135, -8], [132, -6], [130, -4], [127, -1], [124, 1], [121, 1], [118, 0], [115, 1], [112, -1], [109, 0], [106, -1], [103, 0], [100, 2], [97, 4], [95, 5]],
  // United Kingdom
  [[-5, 50], [-4, 53], [-5, 56], [-4, 58], [-2, 58], [-1, 57], [0, 54], [1, 52], [1, 51], [-1, 51], [-3, 50], [-5, 50]],
  // Japan
  [[130, 31], [131, 33], [133, 34], [135, 34], [137, 35], [139, 35], [140, 37], [141, 39], [141, 41], [142, 43], [144, 44], [143, 42], [141, 40], [140, 38], [138, 37], [136, 35], [134, 34], [132, 33], [130, 31]],
  // New Zealand
  [[167, -45], [168, -44], [170, -43], [172, -41], [174, -40], [176, -38], [178, -38], [177, -39], [175, -40], [173, -42], [171, -43], [169, -45], [167, -45]],
  // Madagascar
  [[44, -16], [46, -15], [49, -16], [50, -17], [49, -20], [47, -23], [45, -25], [44, -22], [44, -18], [44, -16]],
  // Sri Lanka
  [[80, 9], [81, 8], [81, 6], [80, 6], [80, 9]],
  // Taiwan
  [[120, 22], [121, 23], [122, 25], [121, 25], [120, 23], [120, 22]],
];

function drawMap(x: number, y: number, w: number, h: number): void {
  cv.rect(x, y, w, h, SEA);
  // faint graticule
  for (let i = 1; i < 6; i++) {
    const gx = x + (w * i) / 6;
    cv.line(gx, y, gx, y + h, 0.4, hex("#c3d2d6"));
  }
  for (let i = 1; i < 4; i++) {
    const gy = y + (h * i) / 4;
    cv.line(x, gy, x + w, gy, 0.4, hex("#c3d2d6"));
  }
  const lon2x = (lon: number) => x + ((lon + 180) / 360) * w;
  const lat2y = (lat: number) => y + ((75 - lat) / 130) * h;
  for (const poly of CONTINENTS) {
    cv.poly(poly.map(([lo, la]) => [lon2x(lo), lat2y(la)] as [number, number]), LAND);
  }
  cv.rect(x, y, w, 1, LINE);
  cv.rect(x, y + h - 1, w, 1, LINE);
  cv.rect(x, y, 1, h, LINE);
  cv.rect(x + w - 1, y, 1, h, LINE);
}

function mapPin(x: number, y: number, w: number, h: number, lon: number, lat: number, n: number, c: RGB): void {
  const px = x + ((lon + 180) / 360) * w;
  const py = y + ((75 - lat) / 130) * h;
  cv.disc(px, py, 7.5, c);
  cv.ring(px, py, 7.5, 1, WHITE);
  const s = n < 10 ? " " + n : "" + n;
  const tw = textWidth(s, 9);
  text(s, px - tw / 2, py - 4.6, 9, WHITE, true);
}

// ---- illustration helpers ----
function person(x: number, y: number, s: number, shirt: RGB, skin: RGB): void {
  cv.disc(x, y - 6 * s, 2.6 * s, skin);
  cv.poly([[x - 3.4 * s, y], [x - 2.4 * s, y - 4.4 * s], [x + 2.4 * s, y - 4.4 * s], [x + 3.4 * s, y]], shirt);
  cv.line(x - 1.2 * s, y, x - 1.2 * s, y + 5 * s, 1.6 * s, INK);
  cv.line(x + 1.2 * s, y, x + 1.2 * s, y + 5 * s, 1.6 * s, INK);
}

function f1car(x: number, y: number, s: number, body: RGB, accent: RGB): void {
  // side profile, facing right; x,y = centre of the car
  cv.poly([[x - 26 * s, y + 2 * s], [x - 24 * s, y - 3 * s], [x - 10 * s, y - 5 * s], [x + 2 * s, y - 6 * s], [x + 14 * s, y - 4 * s], [x + 24 * s, y - 1 * s], [x + 26 * s, y + 2 * s], [x + 20 * s, y + 3 * s], [x - 20 * s, y + 3 * s]], body);
  cv.rect(x - 30 * s, y - 8 * s, 3 * s, 11 * s, accent); // rear wing
  cv.rect(x - 30 * s, y - 8 * s, 8 * s, 2.5 * s, accent);
  cv.rect(x + 24 * s, y + 1 * s, 6 * s, 2 * s, accent); // front wing
  cv.ellipse(x + 2 * s, y - 6.5 * s, 4 * s, 2.4 * s, INK); // cockpit / halo
  cv.disc(x - 16 * s, y + 4 * s, 5.5 * s, INK);
  cv.disc(x - 16 * s, y + 4 * s, 2.4 * s, hex("#888888"));
  cv.disc(x + 15 * s, y + 4 * s, 5.5 * s, INK);
  cv.disc(x + 15 * s, y + 4 * s, 2.4 * s, hex("#888888"));
  cv.rect(x - 8 * s, y - 5 * s, 10 * s, 1.6 * s, WHITE); // number plate stripe
}

function rocket(x: number, y: number, s: number, body: RGB): void {
  // x,y = centre of body
  cv.poly([[x - 4 * s, y - 14 * s], [x, y - 19 * s], [x + 4 * s, y - 14 * s], [x + 4 * s, y + 12 * s], [x - 4 * s, y + 12 * s]], body);
  cv.rect(x - 4 * s, y - 9 * s, 8 * s, 2.4 * s, INK); // interstage band
  cv.poly([[x - 3 * s, y + 12 * s], [x, y + 22 * s], [x + 3 * s, y + 12 * s]], hex("#ff8c1a")); // flame
  cv.poly([[x - 1.4 * s, y + 12 * s], [x, y + 18 * s], [x + 1.4 * s, y + 12 * s]], hex("#ffd23e"));
  cv.disc(x - 6 * s, y + 16 * s, 3 * s, hex("#cccccc"));
  cv.disc(x + 6 * s, y + 18 * s, 3.6 * s, hex("#bbbbbb"));
  cv.disc(x, y + 21 * s, 3 * s, hex("#cccccc"));
}

function stars(x: number, y: number, w: number, h: number, n: number, seed: number): void {
  let s = seed;
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const px = x + ((s % 1000) / 1000) * w;
    s = (s * 1103515245 + 12345) % 2147483648;
    const py = y + ((s % 1000) / 1000) * h;
    const r = 0.7 + ((s % 100) / 100) * 0.9;
    cv.disc(px, py, r, WHITE);
  }
}

// ---- hero scenes (box x,y,w,h) ----
function sceneSpain(x: number, y: number, w: number, h: number): void {
  cv.rect(x, y, w, h * 0.55, hex("#cfe3ef"));
  cv.rect(x, y + h * 0.55, w, h * 0.45, hex("#e8d9b8"));
  cv.disc(x + w * 0.86, y + h * 0.16, 7, hex("#f2c94c"));
  // Spanish flag, top-left, on a pole
  cv.line(x + 10, y + 6, x + 10, y + 34, 1.4, INK);
  cv.rect(x + 10, y + 6, 34, 5, RED);
  cv.rect(x + 10, y + 11, 34, 9, hex("#f7c948"));
  cv.rect(x + 10, y + 20, 34, 5, RED);
  // Madrid rooftops
  cv.rect(x, y + h - 26, w, 26, hex("#a9805a"));
  cv.poly([[x + 8, y + h - 26], [x + 22, y + h - 38], [x + 36, y + h - 26]], hex("#8a5f3d"));
  cv.poly([[x + 60, y + h - 26], [x + 78, y + h - 40], [x + 96, y + h - 26]], hex("#8a5f3d"));
  cv.poly([[x + 150, y + h - 26], [x + 168, y + h - 36], [x + 186, y + h - 26]], hex("#8a5f3d"));
  cv.rect(x + 200, y + h - 44, 14, 44, hex("#7d5a3c"));
  cv.rect(x + 196, y + h - 48, 22, 5, hex("#7d5a3c"));
  // ballot box, centre
  const bx = x + w / 2;
  const by = y + h - 58;
  cv.rect(bx - 26, by, 52, 34, hex("#f4efe2"));
  cv.rect(bx - 26, by, 52, 4, hex("#d8cfae"));
  cv.rect(bx - 8, by - 2, 16, 4, INK); // slot
  cv.disc(bx + 16, by + 20, 5, RED); // seal
  // ballot paper sliding in
  cv.poly([[bx - 4, by - 26], [bx + 8, by - 24], [bx + 4, by - 2], [bx - 8, by - 4]], WHITE);
  cv.line(bx - 4, by - 26, bx + 8, by - 24, 0.8, INK);
  cv.line(bx + 8, by - 24, bx + 4, by - 2, 0.8, INK);
  cv.line(bx + 4, by - 2, bx - 8, by - 4, 0.8, INK);
  cv.line(bx - 8, by - 4, bx - 4, by - 26, 0.8, INK);
  cv.line(bx - 4, by - 20, bx + 5, by - 19, 0.8, INK);
  cv.line(bx - 4, by - 15, bx + 5, by - 14, 0.8, INK);
  // voters
  person(x + 22, y + h - 8, 1.5, hex("#2e5fa3"), hex("#e8b98a"));
  person(x + 46, y + h - 8, 1.5, hex("#3a7d44"), hex("#c98d5f"));
  person(x + w - 24, y + h - 8, 1.5, hex("#b3402e"), hex("#e8b98a"));
  person(x + w - 48, y + h - 8, 1.5, hex("#7a4a8a"), hex("#d9a06a"));
}

function sceneQatar(x: number, y: number, w: number, h: number): void {
  cv.rect(x, y, w, h, hex("#0c1a33"));
  stars(x, y, w, h * 0.5, 26, 7);
  // floodlight pylons
  for (const fx of [0.08, 0.36, 0.64, 0.92]) {
    const px = x + w * fx;
    cv.line(px, y + 8, px, y + h * 0.42, 1.6, hex("#9aa7b8"));
    cv.rect(px - 7, y + 4, 14, 5, hex("#d7dee8"));
    cv.poly([[px - 7, y + 9], [px + 7, y + 9], [px + 16, y + h * 0.52], [px - 16, y + h * 0.52]], hex("#22375c"));
  }
  // grandstand
  cv.rect(x, y + h * 0.42, w, h * 0.2, hex("#5b6b7d"));
  cv.rect(x, y + h * 0.42, w, 3, hex("#8fa0b3"));
  for (let i = 0; i < 60; i++) {
    const cx = x + 6 + ((i * 37) % Math.floor(w - 12));
    const cy = y + h * 0.47 + ((i * 13) % Math.floor(h * 0.12));
    const cols = [hex("#e74c3c"), hex("#f1c40f"), hex("#ecf0f1"), hex("#3498db"), hex("#e67e22")];
    cv.disc(cx, cy, 1.4, cols[i % 5]);
  }
  // desert dunes behind the track
  cv.poly([[x, y + h * 0.66], [x + w * 0.3, y + h * 0.6], [x + w * 0.55, y + h * 0.67], [x + w * 0.8, y + h * 0.61], [x + w, y + h * 0.66], [x + w, y + h], [x, y + h]], hex("#c9a06a"));
  // track
  cv.rect(x, y + h * 0.68, w, h * 0.32, hex("#232323"));
  cv.line(x, y + h * 0.68, x + w, y + h * 0.68, 1, WHITE);
  for (let i = 0; i < 8; i++) cv.rect(x + 8 + i * 30, y + h * 0.83, 14, 2, WHITE);
  f1car(x + w * 0.62, y + h * 0.8, 1.05, hex("#d21f26"), hex("#ffd23e"));
  f1car(x + w * 0.3, y + h * 0.76, 0.95, hex("#1f6fd2"), hex("#ffffff"));
  // checkered flag, top-right
  cv.line(x + w - 14, y + 6, x + w - 14, y + 30, 1.4, WHITE);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      if ((r + c) % 2 === 0) cv.rect(x + w - 14 + c * 4, y + 6 + r * 4, 4, 4, INK);
      else cv.rect(x + w - 14 + c * 4, y + 6 + r * 4, 4, 4, WHITE);
    }
  }
}

function sceneCygnus(x: number, y: number, w: number, h: number): void {
  cv.rect(x, y, w, h, hex("#060d1f"));
  stars(x, y, w, h * 0.7, 34, 21);
  // Earth curve at the bottom
  cv.ellipse(x + w * 0.5, y + h + 66, w * 0.85, 78, hex("#1f6fd2"));
  cv.ellipse(x + w * 0.28, y + h + 62, 26, 9, hex("#3a7d44"));
  cv.ellipse(x + w * 0.62, y + h + 70, 30, 10, hex("#3a7d44"));
  cv.ellipse(x + w * 0.45, y + h + 56, 18, 5, WHITE);
  cv.ellipse(x + w * 0.75, y + h + 60, 14, 4, WHITE);
  // launch pad, left
  cv.rect(x + 14, y + h - 34, 26, 34, hex("#5b6b7d"));
  cv.line(x + 20, y + h - 52, x + 20, y + h - 34, 1.6, hex("#8fa0b3"));
  cv.line(x + 34, y + h - 52, x + 34, y + h - 34, 1.6, hex("#8fa0b3"));
  cv.rect(x + 16, y + h - 54, 22, 3, hex("#8fa0b3"));
  // Falcon 9 + Cygnus, centre-right
  rocket(x + w * 0.62, y + h * 0.42, 1.5, WHITE);
  cv.disc(x + w * 0.62, y + h * 0.42 - 12, 3.4, hex("#c00000")); // Cygnus badge
  // cargo freighter silhouette top-left
  cv.poly([[x + 18, y + 14], [x + 52, y + 14], [x + 58, y + 20], [x + 52, y + 26], [x + 18, y + 26]], hex("#c8ccd2"));
  cv.rect(x + 24, y + 17, 8, 3, hex("#1f6fd2"));
  cv.rect(x + 36, y + 17, 8, 3, hex("#1f6fd2"));
}

// ---- medium icons (box x,y,w,h) ----
function iconMotoGP(x: number, y: number, w: number, h: number): void {
  cv.rect(x, y, w, h, hex("#22375c"));
  cv.rect(x, y + h - 10, w, 10, hex("#3a3a3a"));
  cv.line(x, y + h - 10, x + w, y + h - 10, 1, WHITE);
  for (let i = 0; i < 5; i++) cv.line(x + 8 + i * 16, y + 8, x + 16 + i * 16, y + 8, 1, hex("#ffd23e"));
  // bike, leaning
  cv.disc(x + w * 0.32, y + h - 14, 6, INK);
  cv.disc(x + w * 0.62, y + h - 14, 6, INK);
  cv.poly([[x + w * 0.32, y + h - 14], [x + w * 0.45, y + h - 26], [x + w * 0.58, y + h - 20], [x + w * 0.62, y + h - 14]], hex("#d21f26"));
  cv.disc(x + w * 0.48, y + h - 30, 3, hex("#e8b98a"));
  cv.poly([[x + w * 0.44, y + h - 27], [x + w * 0.52, y + h - 27], [x + w * 0.5, y + h - 18], [x + w * 0.44, y + h - 18]], hex("#1f6fd2"));
}

function iconDavis(x: number, y: number, w: number, h: number): void {
  cv.rect(x, y, w, h, hex("#2e7d32"));
  cv.rect(x + w * 0.14, y + 5, w * 0.72, h - 10, hex("#3f8f43"));
  cv.rect(x + w * 0.14, y + 5, w * 0.72, 1.4, WHITE);
  cv.rect(x + w * 0.14, y + h - 6, w * 0.72, 1.4, WHITE);
  cv.line(x + w * 0.5, y + 5, x + w * 0.5, y + h - 5, 1, WHITE);
  cv.rect(x + w * 0.44, y + h * 0.32, w * 0.12, h * 0.36, hex("#d7dee8"));
  cv.disc(x + w * 0.74, y + h * 0.3, 5, hex("#d4e157"));
  cv.disc(x + w * 0.24, y + h * 0.72, 4, hex("#d4e157"));
}

function iconNFL(x: number, y: number, w: number, h: number): void {
  cv.rect(x, y, w, h, hex("#2e7d32"));
  for (let i = 1; i < 6; i++) cv.line(x + (w * i) / 6, y, x + (w * i) / 6, y + h, 0.8, WHITE);
  cv.ellipse(x + w * 0.5, y + h * 0.52, 26, 13, hex("#7a4a21"));
  cv.line(x + w * 0.5 - 12, y + h * 0.52, x + w * 0.5 + 12, y + h * 0.52, 1, WHITE);
  for (let i = -2; i <= 2; i++) cv.line(x + w * 0.5 + i * 5, y + h * 0.52 - 4, x + w * 0.5 + i * 5, y + h * 0.52 + 4, 0.8, WHITE);
}

function iconRocket(x: number, y: number, w: number, h: number): void {
  cv.rect(x, y, w, h, hex("#0c1a33"));
  stars(x, y, w, h, 14, 33);
  rocket(x + w * 0.5, y + h * 0.44, 0.85, WHITE);
}

function iconOPEC(x: number, y: number, w: number, h: number): void {
  cv.rect(x, y, w, h, hex("#e8d9b8"));
  // pumpjack silhouette
  cv.poly([[x + w * 0.2, y + h - 4], [x + w * 0.2, y + 8], [x + w * 0.24, y + 8], [x + w * 0.24, y + h - 4]], hex("#3a3a3a"));
  cv.poly([[x + w * 0.14, y + 10], [x + w * 0.42, y + 6], [x + w * 0.42, y + 10], [x + w * 0.14, y + 14]], hex("#3a3a3a"));
  cv.line(x + w * 0.42, y + 8, x + w * 0.42, y + h - 8, 1.2, hex("#3a3a3a"));
  // barrel
  cv.rect(x + w * 0.62, y + h - 22, 26, 22, hex("#1a1a1a"));
  cv.rect(x + w * 0.62, y + h - 22, 26, 3, hex("#444444"));
  cv.rect(x + w * 0.62, y + h - 12, 26, 2, hex("#444444"));
  text("OIL", x + w * 0.62 + 5, y + h - 18, 8, GOLD, true);
}

function iconEcuador(x: number, y: number, w: number, h: number): void {
  cv.rect(x, y, w, h, hex("#bcd6e8"));
  cv.poly([[x, y + h], [x + w * 0.25, y + 6], [x + w * 0.5, y + h]], hex("#7d8a96"));
  cv.poly([[x + w * 0.18, y + 12], [x + w * 0.25, y + 6], [x + w * 0.32, y + 12]], WHITE);
  cv.poly([[x + w * 0.35, y + h], [x + w * 0.62, y + 2], [x + w * 0.9, y + h]], hex("#5b6b7d"));
  cv.poly([[x + w * 0.56, y + 8], [x + w * 0.62, y + 2], [x + w * 0.68, y + 8]], WHITE);
  cv.rect(x + w * 0.72, y + h - 16, 18, 12, hex("#f4efe2"));
  cv.rect(x + w * 0.72, y + h - 16, 18, 2, hex("#d8cfae"));
  for (let i = 0; i < 6; i++) cv.line(x + 10 + i * 12, y + 6, x + 6 + i * 12, y + 14, 1, hex("#1f6fd2"));
}

function iconCyber(x: number, y: number, w: number, h: number): void {
  cv.rect(x, y, w, h, hex("#f7f3e8"));
  // shopping bag
  cv.poly([[x + w * 0.3, y + 10], [x + w * 0.68, y + 10], [x + w * 0.64, y + h - 4], [x + w * 0.34, y + h - 4]], hex("#b91c1c"));
  cv.line(x + w * 0.4, y + 10, x + w * 0.4, y + 4, 1.4, INK);
  cv.line(x + w * 0.58, y + 10, x + w * 0.58, y + 4, 1.4, INK);
  cv.line(x + w * 0.4, y + 4, x + w * 0.58, y + 4, 1.4, INK);
  // price tag
  cv.poly([[x + w * 0.66, y + 8], [x + w * 0.86, y + 14], [x + w * 0.66, y + 22], [x + w * 0.6, y + 14]], GOLD);
  text("%", x + w * 0.66, y + 11, 8, INK, true);
  // phone
  cv.rect(x + w * 0.08, y + 8, 16, 24, hex("#1a1a1a"));
  cv.rect(x + w * 0.08 + 2, y + 10, 12, 18, hex("#bcd6e8"));
}

function iconBondi(x: number, y: number, w: number, h: number): void {
  cv.rect(x, y, w, h * 0.5, hex("#1f6fd2"));
  cv.rect(x, y + h * 0.5, w, h * 0.5, hex("#e8d9b8"));
  for (let i = 0; i < 4; i++) cv.ellipse(x + w * (0.15 + i * 0.24), y + h * 0.42, 16, 3, WHITE);
  // medal
  cv.poly([[x + w * 0.42, y + 4], [x + w * 0.5, y + 4], [x + w * 0.54, y + 16], [x + w * 0.46, y + 16]], hex("#b91c1c"));
  cv.poly([[x + w * 0.5, y + 4], [x + w * 0.58, y + 4], [x + w * 0.54, y + 16], [x + w * 0.46, y + 16]], WHITE);
  cv.disc(x + w * 0.5, y + h * 0.62, 9, GOLD);
  cv.ring(x + w * 0.5, y + h * 0.62, 9, 1.2, hex("#8a6d00"));
  text("V", x + w * 0.5 - 3.4, y + h * 0.62 - 5, 10, hex("#8a6d00"), true);
}

function iconParliament(x: number, y: number, w: number, h: number): void {
  cv.rect(x, y, w, h, hex("#e8d9b8"));
  cv.rect(x + w * 0.14, y + h - 8, w * 0.72, 8, hex("#8a5f3d"));
  for (let i = 0; i < 4; i++) cv.rect(x + w * (0.2 + i * 0.16), y + 12, 5, h - 20, hex("#f4efe2"));
  cv.poly([[x + w * 0.1, y + 12], [x + w * 0.5, y + 2], [x + w * 0.9, y + 12]], hex("#7d5a3c"));
  cv.disc(x + w * 0.5, y + 8, 2.4, GOLD);
  // small flag
  cv.line(x + w * 0.86, y + 4, x + w * 0.86, y + 16, 1, INK);
  cv.rect(x + w * 0.86, y + 4, 10, 4, hex("#1f6fd2"));
  cv.rect(x + w * 0.86, y + 8, 10, 4, hex("#b91c1c"));
}

function iconTV(x: number, y: number, w: number, h: number): void {
  cv.rect(x, y, w, h, hex("#1a1a1a"));
  cv.rect(x + w * 0.16, y + 5, w * 0.68, h - 12, hex("#b91c1c"));
  cv.poly([[x + w * 0.42, y + 10], [x + w * 0.42, y + h - 10], [x + w * 0.62, y + h * 0.5]], WHITE);
  cv.rect(x + w * 0.44, y + h - 5, 12, 3, hex("#444444"));
  text("TV", x + w * 0.2, y + 7, 8, WHITE, true);
}

// ---- content ----
const REGION_COLOR: Record<string, RGB> = {
  EUROPE: hex("#1f4e79"),
  "N. AMERICA": hex("#c00000"),
  "SE ASIA": hex("#d6336c"),
  AFRICA: hex("#2e7d32"),
  GLOBAL: hex("#616161"),
  "MID. EAST": hex("#008080"),
  "LATIN AM.": hex("#e67e22"),
  "S. ASIA": hex("#8a6d00"),
  "E. ASIA": hex("#2980b9"),
  OCEANIA: hex("#7e57c2"),
};

type Status = "OFFICIAL" | "CONFIRMED" | "REPORTED";
const STATUS_COLOR: Record<Status, RGB> = { OFFICIAL: GREEN, CONFIRMED: BLUE, REPORTED: GREY };

type Story = {
  n: number;
  pin: string;
  region: string;
  field: string;
  status: Status;
  stat: string;
  head: string;
  deck: string;
  why: string;
  src: string;
};

const HEROES: Story[] = [
  {
    n: 1, pin: "MADRID", region: "EUROPE", field: "ELECTION", status: "CONFIRMED", stat: "38.6M VOTERS",
    head: "SPAIN VOTES IN A SNAP ELECTION",
    deck: "Polls open 08:00 UTC. 38.6m choose 350 seats; the People's Party leads.",
    why: "The result decides if the far right governs.",
    src: "Reuters",
  },
  {
    n: 2, pin: "LUSAIL", region: "MIDDLE EAST", field: "SPORT", status: "CONFIRMED", stat: "57 LAPS",
    head: "RUSSELL ON POLE IN QATAR",
    deck: "Russell on pole for the 57-lap race at 16:00 UTC. Antonelli P2, Norris P3, Verstappen P6.",
    why: "Verstappen can seal second tonight.",
    src: "Formula 1",
  },
  {
    n: 3, pin: "CAPE CANAVERAL", region: "NORTH AMERICA", field: "SPACE", status: "OFFICIAL", stat: "5,000 KG",
    head: "CYGNUS FLIES TO THE STATION",
    deck: "A Falcon 9 lifts the Cygnus XL freighter at 15:47 UTC with 5,000 kg of cargo.",
    why: "The crew gets fresh supplies on Tuesday.",
    src: "NASA",
  },
];

const MEDIUMS: Story[] = [
  { n: 4, pin: "VALENCIA", region: "EUROPE", field: "SPORT", status: "CONFIRMED", stat: "1:27.844", head: "MARQUEZ SAYS GOODBYE AT VALENCIA", deck: "Bezzecchi takes pole in 1:27.844. Marquez rides his final race.", why: "", src: "MotoGP" },
  { n: 5, pin: "BOLOGNA", region: "EUROPE", field: "SPORT", status: "CONFIRMED", stat: "15:00 CET", head: "ITALY V SPAIN", deck: "Italy chase a fourth straight title.", why: "", src: "Davis Cup" },
  { n: 6, pin: "USA", region: "N. AMERICA", field: "SPORT", status: "CONFIRMED", stat: "10 GAMES", head: "TEN GAMES ON SUNDAY", deck: "Six kick off at 18:00 UTC. Raiders at Browns close the night.", why: "", src: "NFL" },
  { n: 7, pin: "VANDENBERG", region: "N. AMERICA", field: "SPACE", status: "OFFICIAL", stat: "27TH FLIGHT", head: "A SECRET RIDE FOR THE SPACE FORCE", deck: "A Falcon 9 lifts the classified USSF-380 payload. Its booster flies a 27th time.", why: "", src: "SpaceX" },
  { n: 8, pin: "VIENNA", region: "GLOBAL", field: "ENERGY", status: "CONFIRMED", stat: "13:00 GMT", head: "OPEC+ SETS THE 2027 OIL MAP", deck: "Ministers meet at 13:00 GMT. Brent near $92.", why: "", src: "Reuters" },
  { n: 9, pin: "QUITO", region: "LATIN AM.", field: "ELECTION", status: "CONFIRMED", stat: "5 PROVINCES", head: "ECUADOR VOTES AMID THE FLOODS", deck: "Local elections go ahead after floods forced stations to move in five provinces.", why: "", src: "Euronews" },
  { n: 10, pin: "NEW YORK", region: "N. AMERICA", field: "MARKETS", status: "REPORTED", stat: "$6.4BN", head: "CYBER SUNDAY: $6.4BN FORECAST", deck: "US online spending is forecast at $6.4bn, up 7.5%, after Black Friday's record.", why: "", src: "Adobe Analytics" },
  { n: 11, pin: "SYDNEY", region: "OCEANIA", field: "AWARDS", status: "CONFIRMED", stat: "CROSS OF VALOUR", head: "BONDI HERO TAKES TOP HONOUR", deck: "Al-Ahmed receives the Cross of Valour in Sydney.", why: "", src: "Reuters" },
  { n: 12, pin: "MANILA", region: "SE ASIA", field: "POLITICS", status: "REPORTED", stat: "2027 BUDGET", head: "SENATE WRAPS UP BUDGET FIGHT", deck: "Budget debates end in a 'bloodbath' row.", why: "", src: "Phil. Star" },
  { n: 13, pin: "LONDON", region: "EUROPE", field: "MEDIA", status: "REPORTED", stat: "LICENCE FEE", head: "NETFLIX TO PAY THE BBC FEE", deck: "Viewers will be charged the BBC licence fee.", why: "", src: "Sunday Times" },
];

const MEDIUM_ICONS = [iconMotoGP, iconDavis, iconNFL, iconRocket, iconOPEC, iconEcuador, iconCyber, iconBondi, iconParliament, iconTV];
const HERO_SCENES = [sceneSpain, sceneQatar, sceneCygnus];

// ALSO list: [headline, deck, source]
const ALSO: [string, string, string][] = [
  ["ARSENAL HOST MAN CITY", "Leaders host the champions.", "Premier League"],
  ["SEAHAWKS AT 49ERS", "NFC West rivals meet at 21:25 UTC.", "NFL"],
  ["PATRIOTS AT CHARGERS", "New England visit SoFi at 21:05 UTC.", "NFL"],
  ["RAIDERS AT BROWNS", "Primetime closes Sunday at 01:20 UTC.", "NBC"],
  ["SAINTS AT BENGALS", "Early window opens at 18:00 UTC.", "NFL"],
  ["TITANS AT JAGUARS", "Jacksonville heavily favoured at home.", "NFL"],
  ["JETS AT DOLPHINS", "Miami host New York at 18:00 UTC.", "NFL"],
  ["LAI MAKES TABLE TENNIS HISTORY", "Malaysia's first world champion, U-15 doubles.", "New Sunday Times"],
  ["ADVENT SUNDAY", "The first Sunday of Advent opens the season.", "National Catholic Reporter"],
  ["NETANYAHU MEETS EISENKOT", "Rivals sit down Sunday morning to talk unity.", "CNN"],
  ["MANILA RALLY DRAWS 30,000", "Anti-corruption march expected in the capital.", "Philippine Star"],
  ["SARA WON'T CAMPAIGN", "Duterte backs no senatorial bet.", "Philippine Star"],
  ["P661M DRUG HAUL AT NAIA", "Shabu seized at Manila airport.", "United News"],
  ["INFLATION SEEN AT 7.2-8.2%", "Philippine central bank forecasts the range.", "United News"],
  ["ROMUALDEZ CASE DROPPED", "Court clears an executive in the plunder case.", "United News"],
  ["P1,200 WAGE DEMAND", "Labour groups press ahead of Bonifacio Day.", "United News"],
  ["ANWAR KEEPS LOKE", "PM wants his transport minister to stay.", "New Sunday Times"],
  ["GPS WINS 29 SEATS UNOPPOSED", "Sarawak election returns a clean sweep.", "New Sunday Times"],
  ["TARIQUE: KEEP SCHOOLS CLEAN", "Bangladesh PM urges teachers to shun factionalism.", "Daily Morning Voice"],
  ["MEASLES DEATHS IN DHAKA", "Outbreak claims lives in the capital.", "Daily Morning Voice"],
  ["RUTO AND TSHISEKEDI THAW", "Presidents play chess over Kabila's future.", "Sunday Nation"],
  ["GACHAGUA TAKES ON JUBILEE", "Rival party challenges Kenyatta's base.", "Taifa Jumapili"],
  ["SH8.4BN STATE HOUSE ROW", "Renovation bill called wasteful.", "Sunday Standard"],
  ["HARRY MEETS KING", "Prince meets his father, the Sun reports.", "Sun on Sunday"],
  ["TRIPLE LOCK WARNING", "Scrapping it 'costs £1,600 a year'.", "Sunday Express"],
  ["UGANDA TRIALS EBOLA VACCINE", "mRNA jab enters testing.", "United News"],
  ["677 TARANTULAS SEIZED", "Live spiders and scorpions held in Peru.", "United News"],
  ["TETRA PAK FINED", "Monopoly abuse draws a penalty.", "United News"],
  ["NEW JERSEY FLOODS", "Coastal flooding hits the shore.", "United News"],
  ["HONG KONG ALIGNS LAWS", "Legal system moves closer to the mainland.", "United News"],
  ["LURED TO RUSSIA", "Filipinos promised cleaning jobs, sent to train.", "United News"],
];

const NUMBERS: [string, string][] = [
  ["38.6M", "VOTERS CALLED IN SPAIN"],
  ["$6.4BN", "CYBER SUNDAY FORECAST"],
  ["57", "LAPS AT LUSAIL"],
  ["5,000 KG", "CARGO ABOARD CYGNUS"],
  ["10", "NFL GAMES ON SUNDAY"],
  ["30,000", "EXPECTED AT MANILA RALLY"],
];

const UTC_ITEMS: [string, string][] = [
  ["04:39", "USSF-380"],
  ["08:00", "SPAIN VOTES"],
  ["13:00", "OPEC+ MEETS"],
  ["14:00", "DAVIS CUP"],
  ["15:47", "CYGNUS"],
  ["16:00", "QATAR GP"],
  ["16:30", "ARSENAL V MAN CITY"],
];

const CHIPS: [string, number][] = [
  ["EUROPE", 7], ["N. AMERICA", 11], ["SE ASIA", 11], ["AFRICA", 4], ["GLOBAL", 3],
  ["MID. EAST", 2], ["LATIN AM.", 2], ["S. ASIA", 2], ["E. ASIA", 1], ["OCEANIA", 1],
];

// map pins: [lon, lat, number, region, dx, dy] (dx/dy nudge the crowded Europe cluster)
const PINS: [number, number, number, string, number, number][] = [
  [-3.7, 40.4, 1, "EUROPE", -14, 10],
  [51.5, 25.4, 2, "MID. EAST", 0, 0],
  [-80.6, 28.4, 3, "N. AMERICA", 0, 0],
  [-120.6, 34.7, 4, "N. AMERICA", 0, 0],
  [-0.4, 39.5, 5, "EUROPE", 6, 14],
  [11.3, 44.5, 6, "EUROPE", 8, -12],
  [16.4, 48.2, 7, "GLOBAL", 16, 2],
  [-78.5, -0.2, 8, "LATIN AM.", 0, 0],
  [151.2, -33.9, 9, "OCEANIA", 0, 0],
  [121.0, 14.6, 10, "SE ASIA", 0, 0],
  [90.4, 23.8, 11, "S. ASIA", 0, 0],
  [36.8, -1.3, 12, "AFRICA", 0, 0],
  [-0.1, 51.5, 13, "EUROPE", -10, -12],
];

// ---- layout helpers ----
function panelBorder(x: number, y: number, w: number, h: number): void {
  cv.rect(x, y, w, 1, LINE);
  cv.rect(x, y + h - 1, w, 1, LINE);
  cv.rect(x, y, 1, h, LINE);
  cv.rect(x + w - 1, y, 1, h, LINE);
}

function tagBox(x: number, y: number, label: string, size: number, bg: RGB, fg: RGB): number {
  const w = textWidth(label, size, true) + 8;
  cv.rect(x, y, w, size + 5, bg);
  text(label, x + 4, y + 2.5, size, fg, true);
  return w;
}

function whyBlock(x: number, y: number, maxW: number, whyText: string, size: number): number {
  const prefix = "WHY IT MATTERS  ";
  const pw = textWidth(prefix, size, true);
  text(prefix, x, y, size, INK, true);
  const first = wrap(whyText, size, maxW - pw);
  let cy = y;
  if (first.length > 0) {
    text(first[0], x + pw, cy, size, INK, false);
    cy += size * 1.26;
    for (let i = 1; i < first.length; i++) {
      text(first[i], x, cy, size, INK, false);
      cy += size * 1.26;
    }
  }
  return cy;
}

function heroPanel(px: number, py: number, pw: number, ph: number, st: Story, sceneFn: (x: number, y: number, w: number, h: number) => void): void {
  panelBorder(px, py, pw, ph);
  const ix = px + 1;
  const iy = py + 1;
  const iw = pw - 2;
  const ih = 92;
  cv.setClip(ix, iy, iw, ih);
  sceneFn(ix, iy, iw, ih);
  cv.clearClip();
  // number badge
  cv.disc(ix + 15, iy + 15, 11, NAVY);
  cv.ring(ix + 15, iy + 15, 11, 1, WHITE);
  const ns = "" + st.n;
  text(ns, ix + 15 - textWidth(ns, 13, true) / 2, iy + 15 - 6.5, 13, WHITE, true);
  // location tag, top-right of illustration
  const tw = textWidth(st.pin, 9, true) + 10;
  cv.rect(ix + iw - tw - 4, iy + 4, tw, 14, NAVY);
  text(st.pin, ix + iw - tw - 4 + 5, iy + 6.5, 9, WHITE, true);
  // stat bar
  cv.rect(ix, iy + ih, iw, 15, RED);
  text(st.stat, ix + 6, iy + ih + 2.5, 10, WHITE, true);
  // region + field, status tag
  let cy = iy + ih + 15 + 4;
  text(st.region + " · " + st.field, ix + 4, cy, 9, INK, true);
  const sw = textWidth(st.status, 8, true) + 8;
  cv.rect(ix + iw - sw - 4, cy - 1, sw, 12, STATUS_COLOR[st.status]);
  text(st.status, ix + iw - sw - 4 + 4, cy + 1, 8, WHITE, true);
  cy += 13;
  // headline, up to 3 lines
  const hl = wrap(st.head, 15, iw - 8, true);
  const hlN = Math.min(hl.length, 3);
  for (let i = 0; i < hlN; i++) text(hl[i], ix + 4, cy + i * 18.5, 15, INK, true);
  cy += hlN * 18.5 + 2;
  // deck
  cy = para(st.deck, ix + 4, cy, 9.5, iw - 8, INK, false, 12);
  cy += 2;
  // why it matters
  cy = whyBlock(ix + 4, cy, iw - 8, st.why, 9.5);
  // source, pinned to the panel bottom
  text("Source: " + st.src, ix + 4, py + ph - 12, 9, GREY);
}

function mediumPanel(px: number, py: number, pw: number, ph: number, st: Story, iconFn: (x: number, y: number, w: number, h: number) => void): void {
  panelBorder(px, py, pw, ph);
  const ix = px + 1;
  const iy = py + 1;
  const iw = pw - 2;
  const ih = 28;
  cv.setClip(ix, iy, iw, ih);
  iconFn(ix, iy, iw, ih);
  cv.clearClip();
  // location tag, top-left of illustration
  const tw = textWidth(st.pin, 8, true) + 8;
  cv.rect(ix + 3, iy + 3, tw, 12, NAVY);
  text(st.pin, ix + 3 + 4, iy + 5, 8, WHITE, true);
  // stat tag, top-right of illustration
  const sw2 = textWidth(st.stat, 8, true) + 8;
  cv.rect(ix + iw - sw2 - 3, iy + 3, sw2, 12, RED);
  text(st.stat, ix + iw - sw2 - 3 + 4, iy + 5, 8, WHITE, true);
  // region + field, status tag
  let cy = iy + ih + 3;
  text(st.region + " · " + st.field, ix + 4, cy, 8, INK, true);
  const sw = textWidth(st.status, 7, true) + 7;
  cv.rect(ix + iw - sw - 4, cy - 1, sw, 11, STATUS_COLOR[st.status]);
  text(st.status, ix + iw - sw - 4 + 3.5, cy + 0.5, 7, WHITE, true);
  cy += 12;
  // headline, up to 2 lines
  const hl = wrap(st.head, 11, iw - 8, true);
  const hlN = Math.min(hl.length, 2);
  for (let i = 0; i < hlN; i++) text(hl[i], ix + 4, cy + i * 13, 11, INK, true);
  cy += hlN * 13 + 1;
  // deck with source folded in, up to 3 lines
  const dl = wrap(st.deck + " — " + st.src, 8.5, iw - 8, false);
  const dlN = Math.min(dl.length, 3);
  for (let i = 0; i < dlN; i++) text(dl[i], ix + 4, cy + i * 11, 8.5, INK, false);
}

// ---- main build ----
function main(): void {
  cv.fill(PAPER);
  // page border
  cv.rect(4, 4, 1016, 2, LINE);
  cv.rect(4, 1018, 1016, 2, LINE);
  cv.rect(4, 4, 2, 1016, LINE);
  cv.rect(1018, 4, 2, 1016, LINE);

  // top meta line
  text("THE WORLD IN ONE DAY", 12, 13, 13, INK, true);
  const meta = "44 DATED STORIES · 10 REGIONS · 17 FIELDS";
  text(meta, 1012 - textWidth(meta, 10, true), 15, 10, INK, true);
  cv.line(12, 30, 1012, 30, 1, LINE);

  // date headline
  text("SUNDAY 29 NOVEMBER 2026", 512, 36, 46, INK, true, "center");
  cv.line(12, 86, 1012, 86, 1, LINE);

  // red subhead
  text("SPAIN VOTES · RUSSELL ON POLE · CYGNUS FLIES · OPEC+ SETS 2027 QUOTAS", 512, 92, 13, RED, true, "center");

  // region chips, centred
  let chipTotal = 0;
  const chipWs: number[] = [];
  for (const [name, count] of CHIPS) {
    const w = textWidth(name + " " + count, 10, true) + 14;
    chipWs.push(w);
    chipTotal += w;
  }
  chipTotal += 6 * (CHIPS.length - 1);
  let cx = (1024 - chipTotal) / 2;
  for (let i = 0; i < CHIPS.length; i++) {
    const [name, count] = CHIPS[i];
    cv.rect(cx, 110, chipWs[i], 20, REGION_COLOR[name]);
    text(name + " " + count, cx + 7, 115, 10, WHITE, true);
    cx += chipWs[i] + 6;
  }

  // navy UTC strip
  cv.rect(12, 136, 1000, 32, NAVY);
  const utcLabel = "THE DAY IN UTC";
  text(utcLabel, 24, 145, 11, GOLD, true);
  const labelW = textWidth(utcLabel, 11, true);
  const avail = 1000 - 24 - labelW - 24;
  const stripAt = (size: number): { ws: number[]; sum: number; gap: number } => {
    const ws: number[] = [];
    let sum = 0;
    for (const [t, label] of UTC_ITEMS) {
      const w = textWidth(t, size, true) + 4 + textWidth(label, size);
      ws.push(w);
      sum += w;
    }
    return { ws, sum, gap: (avail - sum) / (UTC_ITEMS.length - 1) };
  };
  let utcSize = 9;
  let strip = stripAt(utcSize);
  if (strip.gap < 10) {
    utcSize = 8.5;
    strip = stripAt(utcSize);
  }
  const itemWs = strip.ws;
  const gap = strip.gap;
  let ux = 24 + labelW + 24;
  for (let i = 0; i < UTC_ITEMS.length; i++) {
    const [t, label] = UTC_ITEMS[i];
    const tw = textWidth(t, utcSize, true);
    text(t, ux, 145, utcSize, GOLD, true);
    text(label, ux + tw + 4, 145, utcSize, WHITE, false);
    ux += itemWs[i] + gap;
  }

  // heroes + numbers sidebar
  const heroXs = [12, 254, 496];
  for (let i = 0; i < 3; i++) heroPanel(heroXs[i], 174, 236, 256, HEROES[i], HERO_SCENES[i]);
  cv.rect(740, 174, 272, 256, NAVY);
  text("THE DAY IN NUMBERS", 756, 186, 13, WHITE, true);
  for (let i = 0; i < NUMBERS.length; i++) {
    const fy = 214 + i * 36;
    text(NUMBERS[i][0], 756, fy, 19, GOLD, true);
    text(NUMBERS[i][1], 756, fy + 21, 9, WHITE, false);
  }

  // mediums, 2 rows x 5
  const medXs = [12, 213, 414, 615, 816];
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 5; c++) {
      const idx = r * 5 + c;
      mediumPanel(medXs[c], 436 + r * 112, 195, 106, MEDIUMS[idx], MEDIUM_ICONS[idx]);
    }
  }

  // ALSO list
  text("ALSO ON SUNDAY — 31 MORE DATED STORIES", 12, 660, 13, INK, true);
  cv.line(12, 676, 1012, 676, 1, LINE);
  const colW = 490;
  const colX = [12, 514];
  for (let i = 0; i < ALSO.length; i++) {
    const col = i < 16 ? 0 : 1;
    const row = i < 16 ? i : i - 16;
    const y = 678 + row * 10;
    const [head, deck, src] = ALSO[i];
    const num = "" + (14 + i) + ". ";
    const boldPart = num + head + " — ";
    let d = deck;
    let regPart = d + " · " + src;
    while (textWidth(boldPart, 8, true) + textWidth(regPart, 8) > colW && d.length > 8) {
      const words = d.split(" ");
      words.pop();
      d = words.join(" ") + "…";
      regPart = d + " · " + src;
    }
    const bx = colX[col];
    text(boldPart, bx, y, 8, INK, true);
    text(regPart, bx + textWidth(boldPart, 8, true), y, 8, INK, false);
  }

  // map band
  text("WHERE IT HAPPENED", 12, 842, 13, INK, true);
  const mapX = 12;
  const mapY = 856;
  const mapW = 340;
  const mapH = 98;
  drawMap(mapX, mapY, mapW, mapH);
  for (const [lon, lat, n, region, dx, dy] of PINS) {
    const tx = mapX + ((lon + 180) / 360) * mapW;
    const ty = mapY + ((75 - lat) / 130) * mapH;
    const px = tx + dx;
    const py = ty + dy;
    if (dx !== 0 || dy !== 0) {
      cv.line(tx, ty, px, py, 0.8, INK);
      cv.disc(tx, ty, 1.6, INK);
    }
    cv.disc(px, py, 5.5, REGION_COLOR[region]);
    cv.ring(px, py, 5.5, 0.8, WHITE);
    const s = n < 10 ? " " + n : "" + n;
    text(s, px - textWidth(s, 7.5) / 2, py - 3.8, 7.5, WHITE, true);
  }
  // legend box
  const lx = 364;
  const ly = 856;
  const lw = 648;
  const lh = 100;
  panelBorder(lx, ly, lw, lh);
  text("PINS ARE NUMBERED STORIES — COLOURS ARE REGIONS", lx + 10, ly + 8, 9.5, INK, true);
  para("1 MADRID · 2 LUSAIL · 3 CAPE CANAVERAL · 4 VANDENBERG · 5 VALENCIA · 6 BOLOGNA · 7 VIENNA · 8 QUITO · 9 SYDNEY · 10 MANILA · 11 DHAKA · 12 NAIROBI · 13 LONDON", lx + 10, ly + 26, 9, lw - 20, INK, false, 12);
  let kx = lx + 10;
  let ky = ly + 60;
  const regions = ["EUROPE", "N. AMERICA", "SE ASIA", "AFRICA", "GLOBAL", "MID. EAST", "LATIN AM.", "S. ASIA", "E. ASIA", "OCEANIA"];
  for (let i = 0; i < regions.length; i++) {
    if (i === 5) {
      kx = lx + 10;
      ky += 16;
    }
    cv.rect(kx, ky, 9, 9, REGION_COLOR[regions[i]]);
    text(regions[i], kx + 13, ky - 0.5, 8.5, INK, false);
    kx += 13 + textWidth(regions[i], 8.5) + 14;
  }

  // footers
  cv.line(12, 962, 1012, 962, 1, LINE);
  const dc = "DATE CHECK — Every story on this page happened, or was first reported, on Sunday 29 November 2026 in any time zone. Stories from earlier days were left out on purpose, even when the news was still in the news.";
  const dcLines = wrap(dc, 8.5, 1000);
  let fy2 = 968;
  for (let i = 0; i < dcLines.length; i++) text(dcLines[i], 12, fy2 + i * 11, 8.5, INK, false);
  fy2 += dcLines.length * 11 + 3;
  const hs = "HOW SURE — OFFICIAL: the authority's own record. CONFIRMED: two or more independent outlets. REPORTED: one outlet's account, attributed. Sources: Reuters, Formula 1, NASA, SpaceX, MotoGP, Davis Cup, NFL, Adobe Analytics, Philippine Star, The Sunday Times, United News, New Sunday Times, Daily Morning Voice, Sunday Nation, The Sunday Age.";
  const hsLines = wrap(hs, 8.5, 1000);
  for (let i = 0; i < hsLines.length; i++) text(hsLines[i], 12, fy2 + i * 11, 8.5, INK, false);

  const out = cv.downsample();
  const png = pngEncode(out, W, H);
  const dir = process.argv[2] || "/output";
  mkdirSync(dir, { recursive: true });
  writeFileSync(dir + "/entry.png", png);
}

main();
