// Sum 29 — Sunday 29 November 2026 broadsheet.
// A program that draws one 1024x1024 PNG to $MAKEFUN_OUTPUT_DIR/entry.png.
// All type is set from a light classic Times-like serif drawn from scratch in
// this file (upem 2048, y-up, baseline 0): SB is a moderate bold (stem 175),
// SR is a light regular (stem 100). No network, no fonts loaded from disk:
// the outlines below are the font.
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const W = 1024, H = 1024, SS = 4, SW = W * SS, SH = H * SS;
const OUT = process.env.MAKEFUN_OUTPUT_DIR || ".";

// ---- palette (sampled from the approved broadsheet) ----
const CREAM = [247, 241, 227];
const INK = [22, 21, 19];
const NAVY = [22, 38, 74];
const RED = [192, 57, 43];
const GOLD = [214, 178, 64];
const WHITE = [255, 255, 255];
const SEA = [221, 232, 233];
const LAND = [204, 214, 180];
const GRID = [198, 210, 211];
const REG = {
  EUROPE: [31, 78, 121],
  NAMERICA: [192, 57, 43],
  SEASIA: [214, 51, 132],
  AFRICA: [46, 139, 87],
  GLOBAL: [107, 114, 128],
  MIDEAST: [14, 124, 123],
  LATINAM: [230, 126, 34],
  SASIA: [138, 125, 0],
  EASIA: [74, 144, 217],
  OCEANIA: [123, 94, 167],
} as const;

// ---- PNG encoding (stdlib only, deterministic) ----
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function encodePNG(rgb: Buffer, w: number, h: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const stride = w * 3;
  const raw = Buffer.alloc(h * (stride + 1));
  const prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const row = rgb.subarray(y * stride, (y + 1) * stride);
    let bestF = 0, bestScore = Infinity, best: Buffer | null = null;
    for (let f = 0; f <= 4; f++) {
      const fb = Buffer.alloc(stride);
      for (let x = 0; x < stride; x++) {
        const a = x >= 3 ? row[x - 3] : 0;
        const b = prev[x];
        const c = x >= 3 ? prev[x - 3] : 0;
        let pred = 0;
        if (f === 1) pred = a;
        else if (f === 2) pred = b;
        else if (f === 3) pred = (a + b) >> 1;
        else if (f === 4) {
          const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        }
        fb[x] = (row[x] - pred) & 0xff;
      }
      let s = 0;
      for (let x = 0; x < stride; x++) { const v = fb[x]; s += v < 128 ? v : 256 - v; }
      if (s < bestScore) { bestScore = s; bestF = f; best = fb; }
    }
    raw[y * (stride + 1)] = bestF;
    (best as Buffer).copy(raw, y * (stride + 1) + 1);
    row.copy(prev);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- canvas: 4x supersampled RGB, box-downsampled to 1024 ----
class Canvas {
  buf: Buffer;
  constructor() { this.buf = Buffer.alloc(SW * SH * 3, 0); this.fill(CREAM); }
  fill(rgb: number[]) {
    for (let i = 0; i < SW * SH; i++) {
      this.buf[i * 3] = rgb[0]; this.buf[i * 3 + 1] = rgb[1]; this.buf[i * 3 + 2] = rgb[2];
    }
  }
  rect(x: number, y: number, w: number, h: number, rgb: number[]) {
    const x0 = Math.max(0, Math.round(x * SS)), x1 = Math.min(SW, Math.round((x + w) * SS));
    const y0 = Math.max(0, Math.round(y * SS)), y1 = Math.min(SH, Math.round((y + h) * SS));
    for (let yy = y0; yy < y1; yy++) {
      let o = (yy * SW + x0) * 3;
      for (let xx = x0; xx < x1; xx++, o += 3) {
        this.buf[o] = rgb[0]; this.buf[o + 1] = rgb[1]; this.buf[o + 2] = rgb[2];
      }
    }
  }
  // fill polygons (array of contours, each flat [x0,y0,x1,y1,...] in output px, y-down), non-zero winding
  poly(contours: number[][], rgb: number[]) {
    let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
    for (const pts of contours) {
      const n = pts.length / 2;
      if (n < 3) continue;
      for (let i = 0; i < n; i++) {
        const x = pts[i * 2] * SS, y = pts[i * 2 + 1] * SS;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
    if (!isFinite(minY)) return;
    const y0 = Math.max(0, Math.floor(minY)), y1 = Math.min(SH - 1, Math.ceil(maxY));
    const x0 = Math.max(0, Math.floor(minX)), x1 = Math.min(SW - 1, Math.ceil(maxX));
    for (let yy = y0; yy <= y1; yy++) {
      const yc = yy + 0.5;
      const xs: [number, number][] = []; // [x, dir] dir=+1 edge goes up, -1 down
      for (const pts of contours) {
        const n = pts.length / 2;
        if (n < 3) continue;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          const x1p = pts[i * 2] * SS, y1p = pts[i * 2 + 1] * SS;
          const x2p = pts[j * 2] * SS, y2p = pts[j * 2 + 1] * SS;
          if ((y1p <= yc && y2p > yc) || (y2p <= yc && y1p > yc)) {
            xs.push([x1p + ((yc - y1p) / (y2p - y1p)) * (x2p - x1p), y2p < y1p ? 1 : -1]);
          }
        }
      }
      xs.sort((a, b) => a[0] - b[0]);
      let winding = 0, prevX = 0;
      for (let k = 0; k < xs.length; k++) {
        const [cx, dir] = xs[k];
        if (winding !== 0) {
          const xa = Math.max(x0, Math.ceil(prevX - 0.5)), xb = Math.min(x1, Math.floor(cx - 0.5));
          for (let xx = xa; xx <= xb; xx++) {
            const o = (yy * SW + xx) * 3;
            this.buf[o] = rgb[0]; this.buf[o + 1] = rgb[1]; this.buf[o + 2] = rgb[2];
          }
        }
        winding += dir;
        prevX = cx;
      }
    }
  }
  disc(cx: number, cy: number, r: number, rgb: number[]) {
    const pts: number[] = [];
    const N = 28;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      pts.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    this.poly([pts], rgb);
  }
  line(x0: number, y0: number, x1: number, y1: number, w: number, rgb: number[]) {
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * (w / 2), ny = (dx / len) * (w / 2);
    this.poly([[x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny]], rgb);
  }
  downsample(): Buffer {
    const out = Buffer.alloc(W * H * 3);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let r = 0, g = 0, b = 0;
        for (let dy = 0; dy < SS; dy++) {
          for (let dx = 0; dx < SS; dx++) {
            const o = (((y * SS + dy) * SW) + (x * SS + dx)) * 3;
            r += this.buf[o]; g += this.buf[o + 1]; b += this.buf[o + 2];
          }
        }
        const o = (y * W + x) * 3, d = SS * SS;
        out[o] = Math.round(r / d); out[o + 1] = Math.round(g / d); out[o + 2] = Math.round(b / d);
      }
    }
    return out;
  }
}

// ---- vector font helpers (font units: upem 2048, y-up, baseline 0) ----
function P(...pts: number[]): number[] { return pts; }
function EL(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180;
    out.push(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry);
  }
  return out;
}
// VS: vertical stem with bracketed serifs. x0..x1 stem, y0..y1, serif extension s, serif depth d.
function VS(x0: number, x1: number, y0: number, y1: number, s: number, d: number): number[] {
  return [
    x0 - s, y1, x1 + s, y1, x1 + s * 0.35, y1 - d, x1, y1 - d, x1, y0 + d,
    x1 + s * 0.35, y0 + d, x1 + s, y0, x0 - s, y0, x0 - s * 0.35, y0 + d,
    x0, y0 + d, x0, y1 - d, x0 - s * 0.35, y1 - d,
  ];
}
// HS: horizontal stem with serifs on the free ends. y0..y1 bar, x0..x1.
// The serif face at each end spans y0-oB .. y1+oT (flares toward the glyph interior).
function HS(y0: number, y1: number, x0: number, x1: number, oT: number, oB: number, d: number): number[] {
  return [
    x0, y0 - oB, x0, y1 + oT, x0 + d, y1 + oT * 0.35, x0 + d, y1, x1 - d, y1,
    x1 - d, y1 + oT * 0.35, x1, y1 + oT, x1, y0 - oB, x1 - d, y0 - oB * 0.35,
    x1 - d, y0, x0 + d, y0, x0 + d, y0 - oB * 0.35,
  ];
}
// SECT: annular sector (for S bowls). Outer arc a0->a1, inner arc a1->a0.
function SECT(cx: number, cy: number, rox: number, roy: number, rix: number, riy: number, a0: number, a1: number): number[] {
  return EL(cx, cy, rox, roy, a0, a1, 16).concat(EL(cx, cy, rix, riy, a1, a0, 16));
}
type Glyph = [number, number[][]];
type Font = Record<string, Glyph>;

// ---- Times-like LIGHT BOLD (stem 175, serif flare 30; classic Times proportions) ----
const SB: Font = {
  " ": [512, []],
  "A": [1479, [P(30, 0, 665, 1350, 815, 1350, 1450, 0, 1280, 0, 1000, 560, 480, 560, 200, 0), P(480, 560, 1000, 560, 740, 1080), P(0, 0, 230, 0, 225, 50, 53, 50), P(1250, 0, 1480, 0, 1427, 50, 1255, 50)]],
  "B": [1366, [VS(88, 263, 0, 1350, 30, 55), EL(263, 1010, 985, 340, -90, 90, 14), EL(263, 1010, 810, 205, -90, 90, 14), EL(263, 340, 1030, 340, -90, 90, 14), EL(263, 340, 855, 205, -90, 90, 14)]],
  "C": [1479, [SECT(745, 675, 690, 685, 515, 515, 48, 312)]],
  "D": [1479, [VS(88, 263, 0, 1350, 30, 55), EL(263, 675, 1040, 675, -90, 90, 16), EL(263, 675, 865, 500, -90, 90, 16)]],
  "E": [1366, [VS(88, 263, 0, 1350, 30, 55), HS(1155, 1350, 263, 1245, 0, 65, 55), HS(585, 765, 263, 1000, 55, 55, 55), HS(0, 175, 263, 1245, 65, 0, 55)]],
  "F": [1251, [VS(88, 263, 0, 1350, 30, 55), HS(1155, 1350, 263, 1140, 0, 65, 55), HS(585, 765, 263, 975, 55, 55, 55)]],
  "G": [1593, [SECT(800, 675, 700, 685, 525, 515, 42, 318), P(800, 480, 1520, 480, 1520, 675, 800, 675), VS(1290, 1465, 0, 675, 30, 55)]],
  "H": [1593, [VS(88, 263, 0, 1350, 30, 55), VS(1255, 1430, 0, 1350, 30, 55), HS(585, 765, 263, 1255, 0, 0, 55)]],
  "I": [797, [VS(310, 485, 0, 1350, 30, 55)]],
  "J": [1024, [VS(655, 830, 0, 1350, 30, 55), SECT(655, 310, 420, 310, 245, 155, 180, 360)]],
  "K": [1593, [VS(88, 263, 0, 1350, 30, 55), P(263, 780, 430, 780, 1345, 1350, 1180, 1350), P(280, 780, 445, 780, 1505, 0, 1320, 0)]],
  "L": [1366, [VS(88, 263, 0, 1350, 30, 55), HS(0, 175, 263, 1290, 65, 0, 55)]],
  "M": [1933, [VS(88, 263, 0, 1350, 30, 55), VS(1595, 1770, 0, 1350, 30, 55), P(263, 1350, 445, 1350, 1010, 60, 830, 60), P(1415, 1350, 1595, 1350, 1010, 60, 830, 60)]],
  "N": [1479, [VS(88, 263, 0, 1350, 30, 55), VS(1130, 1305, 0, 1350, 30, 55), P(88, 1350, 263, 1350, 1305, 0, 1130, 0)]],
  "O": [1593, [EL(796, 675, 665, 690, 0, 360, 20), EL(796, 675, 490, 515, 0, 360, 20)]],
  "P": [1251, [VS(88, 263, 0, 1350, 30, 55), EL(263, 1005, 880, 340, -90, 90, 14), EL(263, 1005, 705, 205, -90, 90, 14)]],
  "Q": [1593, [EL(796, 675, 665, 690, 0, 360, 20), EL(796, 675, 490, 515, 0, 360, 20), P(760, 560, 1180, 560, 1700, -20, 1290, -20)]],
  "R": [1479, [VS(88, 263, 0, 1350, 30, 55), EL(263, 1005, 880, 340, -90, 90, 14), EL(263, 1005, 705, 205, -90, 90, 14), P(680, 800, 940, 800, 1440, 0, 1240, 0)]],
  "S": [1139, [SECT(500, 1015, 420, 330, 245, 170, 18, 232), SECT(620, 335, 420, 330, 245, 170, 198, 408), P(290, 905, 895, 605, 795, 405, 190, 700)]],
  "T": [1366, [HS(1155, 1350, 40, 1325, 0, 65, 55), VS(590, 765, 0, 1350, 30, 55)]],
  "U": [1479, [VS(88, 263, 0, 1350, 30, 55), VS(1130, 1305, 0, 1350, 30, 55), SECT(696, 345, 640, 345, 465, 175, 180, 360)]],
  "V": [1479, [P(28, 1350, 208, 1350, 830, -25, 650, -25), P(1271, 1350, 1451, 1350, 830, -25, 650, -25)]],
  "W": [2048, [P(28, 1350, 208, 1350, 740, 0, 560, 0), P(560, 0, 740, 0, 1210, 1350, 1030, 1350), P(1030, 1350, 1210, 1350, 1740, 0, 1560, 0), P(1560, 0, 1740, 0, 2020, 1350, 1840, 1350)]],
  "X": [1479, [P(28, 1350, 208, 1350, 1451, 0, 1271, 0), P(1271, 1350, 1451, 1350, 208, 0, 28, 0)]],
  "Y": [1479, [P(28, 1350, 208, 1350, 830, 600, 650, 600), P(1271, 1350, 1451, 1350, 830, 600, 650, 600), VS(652, 827, 0, 700, 30, 55)]],
  "Z": [1366, [HS(1155, 1350, 100, 1290, 0, 65, 55), HS(0, 175, 100, 1290, 65, 0, 55), P(100, 1155, 300, 1155, 1290, 175, 1090, 175)]],
  "0": [1024, [EL(512, 675, 425, 690, 0, 360, 18), EL(512, 675, 250, 515, 0, 360, 18)]],
  "1": [1024, [VS(425, 600, 0, 1350, 30, 55), P(200, 1130, 430, 1350, 580, 1350, 395, 1040), HS(0, 175, 200, 860, 65, 0, 55)]],
  "2": [1024, [SECT(512, 1020, 420, 320, 245, 175, 0, 180), P(740, 1050, 930, 1050, 390, 175, 200, 175), HS(0, 175, 200, 910, 65, 0, 55)]],
  "3": [1024, [SECT(512, 1010, 425, 330, 250, 175, 230, 490), SECT(512, 335, 425, 330, 250, 175, 230, 490), P(410, 600, 905, 600, 905, 740, 410, 740)]],
  "4": [1024, [P(105, 600, 275, 600, 775, 1350, 945, 1350, 485, 600), VS(660, 835, 0, 1350, 30, 55), HS(405, 600, 105, 975, 0, 0, 55)]],
  "5": [1024, [HS(1155, 1350, 105, 895, 0, 65, 55), VS(105, 280, 700, 1350, 30, 55), SECT(512, 335, 420, 330, 245, 175, 198, 472)]],
  "6": [1024, [EL(512, 385, 425, 385, 0, 360, 18), EL(512, 385, 250, 210, 0, 360, 18), P(480, 1350, 600, 1350, 380, 650, 180, 650)]],
  "7": [1024, [HS(1155, 1350, 105, 940, 0, 65, 55), P(740, 1155, 930, 1155, 830, 0, 660, 0)]],
  "8": [1024, [EL(512, 1010, 375, 330, 0, 360, 16), EL(512, 1010, 200, 170, 0, 360, 16), EL(512, 335, 425, 330, 0, 360, 16), EL(512, 335, 250, 170, 0, 360, 16)]],
  "9": [1024, [EL(512, 1005, 405, 355, 0, 360, 18), EL(512, 1005, 230, 185, 0, 360, 18), P(700, 0, 870, 0, 870, 1350, 700, 1350)]],
  ".": [512, [EL(256, 100, 100, 100, 0, 360, 10)]],
  ",": [512, [EL(256, 100, 100, 100, 0, 360, 10), P(205, 0, 355, 0, 315, -215, 185, -215)]],
  ";": [682, [EL(341, 1100, 105, 105, 0, 360, 10), EL(341, 100, 105, 105, 0, 360, 10), P(285, 0, 435, 0, 395, -215, 265, -215)]],
  ":": [682, [EL(341, 1100, 105, 105, 0, 360, 10), EL(341, 100, 105, 105, 0, 360, 10)]],
  "!": [682, [P(245, 1350, 435, 1350, 395, 500, 285, 500), EL(340, 100, 105, 105, 0, 360, 10)]],
  "?": [1024, [SECT(512, 1050, 395, 300, 205, 150, 0, 250), P(405, 700, 595, 700, 595, 450, 405, 450), EL(512, 100, 105, 105, 0, 360, 10)]],
  "'": [569, [P(205, 1350, 375, 1350, 315, 1000, 185, 1000)]],
  '"': [1137, [P(155, 1350, 325, 1350, 265, 1000, 135, 1000), P(655, 1350, 825, 1350, 765, 1000, 635, 1000)]],
  "-": [682, [P(105, 580, 575, 580, 575, 760, 105, 760)]],
  "–": [1024, [P(105, 580, 915, 580, 915, 760, 105, 760)]],
  "—": [2048, [P(105, 580, 1943, 580, 1943, 760, 105, 760)]],
  "·": [683, [EL(341, 700, 100, 100, 0, 360, 10)]],
  "/": [569, [P(105, 0, 275, 0, 495, 1350, 325, 1350)]],
  "(": [682, [SECT(600, 675, 250, 700, 150, 520, 50, 310)]],
  ")": [682, [SECT(82, 675, 250, 700, 150, 520, 230, 130)]],
  "+": [1167, [HS(580, 770, 105, 1062, 0, 0, 55), VS(495, 670, 105, 1245, 0, 0)]],
  "%": [2048, [EL(512, 1010, 325, 325, 0, 360, 14), EL(512, 1010, 150, 150, 0, 360, 14), EL(1536, 335, 325, 325, 0, 360, 14), EL(1536, 335, 150, 150, 0, 360, 14), P(305, 0, 475, 0, 1745, 1350, 1575, 1350)]],
  "$": [1024, [SECT(512, 1010, 380, 300, 195, 150, 20, 230), SECT(512, 335, 380, 300, 195, 150, 200, 410), P(285, 830, 795, 540, 715, 360, 205, 650), VS(455, 565, -195, 1545, 0, 0)]],
};

// ---- Times-like LIGHT REGULAR (stem 100, serif flare 26; classic Times proportions) ----
const SR: Font = {
  " ": [512, []],
  "A": [1479, [P(20, 0, 660, 1350, 820, 1350, 1460, 0, 1350, 0, 1075, 560, 401, 560, 130, 0), P(401, 560, 1075, 560, 740, 1150)]],
  "B": [1366, [VS(80, 180, 0, 1350, 26, 45), EL(180, 1010, 1010, 340, -90, 90, 14), EL(180, 1010, 910, 240, -90, 90, 14), EL(180, 335, 1060, 340, -90, 90, 14), EL(180, 335, 960, 240, -90, 90, 14)]],
  "C": [1366, [SECT(683, 675, 640, 685, 540, 585, 48, 312)]],
  "D": [1479, [VS(80, 180, 0, 1350, 26, 45), EL(180, 675, 1075, 675, -90, 90, 16), EL(180, 675, 975, 575, -90, 90, 16)]],
  "E": [1251, [VS(80, 180, 0, 1350, 26, 45), HS(1155, 1350, 180, 1150, 0, 55, 45), HS(585, 765, 180, 950, 45, 45, 45), HS(0, 175, 180, 1180, 55, 0, 45)]],
  "F": [1139, [VS(80, 180, 0, 1350, 26, 45), HS(1155, 1350, 180, 1050, 0, 55, 45), HS(585, 765, 180, 900, 45, 45, 45)]],
  "G": [1479, [SECT(740, 675, 645, 685, 545, 585, 42, 318), P(740, 480, 1400, 480, 1400, 675, 740, 675), VS(1290, 1390, 0, 675, 26, 45)]],
  "H": [1479, [VS(80, 180, 0, 1350, 26, 45), VS(1215, 1315, 0, 1350, 26, 45), HS(585, 765, 180, 1215, 0, 0, 45)]],
  "I": [682, [VS(250, 350, 0, 1350, 26, 45)]],
  "J": [797, [VS(500, 600, 0, 1350, 26, 45), SECT(500, 300, 370, 300, 270, 200, 180, 360)]],
  "K": [1479, [VS(80, 180, 0, 1350, 26, 45), P(180, 780, 330, 780, 1250, 1350, 1090, 1350), P(195, 780, 345, 780, 1400, 0, 1230, 0)]],
  "L": [1251, [VS(80, 180, 0, 1350, 26, 45), HS(0, 175, 180, 1200, 55, 0, 45)]],
  "M": [1821, [VS(80, 180, 0, 1350, 26, 45), VS(1545, 1645, 0, 1350, 26, 45), P(180, 1350, 300, 1350, 980, 80, 860, 80), P(1425, 1350, 1545, 1350, 980, 80, 860, 80)]],
  "N": [1479, [VS(80, 180, 0, 1350, 26, 45), VS(1215, 1315, 0, 1350, 26, 45), P(80, 1350, 180, 1350, 1315, 0, 1215, 0)]],
  "O": [1479, [EL(740, 675, 640, 690, 0, 360, 20), EL(740, 675, 540, 590, 0, 360, 20)]],
  "P": [1139, [VS(80, 180, 0, 1350, 26, 45), EL(180, 1005, 860, 340, -90, 90, 14), EL(180, 1005, 760, 240, -90, 90, 14)]],
  "Q": [1479, [EL(740, 675, 640, 690, 0, 360, 20), EL(740, 675, 540, 590, 0, 360, 20), P(720, 530, 1080, 530, 1620, 0, 1300, 0)]],
  "R": [1366, [VS(80, 180, 0, 1350, 26, 45), EL(180, 1005, 860, 340, -90, 90, 14), EL(180, 1005, 760, 240, -90, 90, 14), P(640, 800, 880, 800, 1340, 0, 1220, 0)]],
  "S": [1139, [SECT(470, 1015, 395, 330, 295, 230, 18, 232), SECT(580, 335, 395, 330, 295, 230, 198, 408), P(280, 900, 840, 600, 740, 400, 180, 700)]],
  "T": [1251, [HS(1155, 1350, 30, 1220, 0, 55, 45), VS(540, 640, 0, 1350, 26, 45)]],
  "U": [1479, [VS(80, 180, 0, 1350, 26, 45), VS(1215, 1315, 0, 1350, 26, 45), SECT(698, 340, 635, 340, 535, 240, 180, 360)]],
  "V": [1479, [P(20, 1350, 140, 1350, 800, -25, 690, -25), P(1339, 1350, 1459, 1350, 800, -25, 690, -25)]],
  "W": [1933, [P(20, 1350, 140, 1350, 690, 0, 570, 0), P(570, 0, 690, 0, 1140, 1350, 1020, 1350), P(1020, 1350, 1140, 1350, 1620, 0, 1500, 0), P(1500, 0, 1620, 0, 1913, 1350, 1793, 1350)]],
  "X": [1479, [P(20, 1350, 140, 1350, 1459, 0, 1339, 0), P(1339, 1350, 1459, 1350, 140, 0, 20, 0)]],
  "Y": [1479, [P(20, 1350, 140, 1350, 800, 600, 690, 600), P(1339, 1350, 1459, 1350, 800, 600, 690, 600), VS(640, 740, 0, 700, 26, 45)]],
  "Z": [1251, [HS(1155, 1350, 100, 1200, 0, 55, 45), HS(0, 175, 100, 1200, 55, 0, 45), P(100, 1155, 220, 1155, 1200, 175, 1080, 175)]],
  "a": [909, [EL(455, 470, 395, 470, 0, 360, 16), EL(455, 470, 295, 370, 0, 360, 16), VS(690, 790, 0, 916, 26, 45)]],
  "b": [1024, [VS(80, 180, 0, 1350, 26, 45), EL(180, 470, 680, 470, -90, 90, 16), EL(180, 470, 580, 370, -90, 90, 16)]],
  "c": [909, [SECT(455, 470, 395, 470, 295, 370, 38, 322)]],
  "d": [1024, [VS(770, 870, 0, 1350, 26, 45), EL(400, 470, 395, 470, 0, 360, 16), EL(400, 470, 295, 370, 0, 360, 16)]],
  "e": [909, [EL(455, 470, 395, 470, 0, 360, 16), EL(455, 470, 295, 370, 0, 360, 16), HS(385, 565, 60, 850, 0, 0, 45)]],
  "f": [682, [VS(250, 350, 0, 1350, 26, 45), SECT(335, 1150, 245, 200, 145, 100, 0, 90), SECT(335, 1150, 245, 200, 145, 100, 90, 180), HS(580, 765, 100, 600, 0, 0, 45)]],
  "g": [1024, [EL(512, 470, 395, 470, 0, 360, 16), EL(512, 470, 295, 370, 0, 360, 16), VS(690, 790, -450, 916, 26, 45), SECT(600, -250, 340, 200, 240, 100, 180, 360)]],
  "h": [1024, [VS(80, 180, 0, 1350, 26, 45), VS(760, 860, 0, 916, 26, 45), SECT(470, 640, 390, 290, 290, 190, 0, 180)]],
  "i": [569, [VS(200, 300, 0, 916, 26, 45), EL(250, 1150, 85, 85, 0, 360, 8)]],
  "j": [569, [VS(200, 300, -450, 916, 26, 45), EL(250, 1150, 85, 85, 0, 360, 8), SECT(250, -250, 250, 200, 150, 100, 180, 270), SECT(250, -250, 250, 200, 150, 100, 270, 360)]],
  "k": [1024, [VS(80, 180, 0, 1350, 26, 45), P(180, 560, 310, 560, 900, 916, 760, 916), P(195, 560, 325, 560, 950, 0, 820, 0)]],
  "l": [569, [VS(200, 300, 0, 1350, 26, 45)]],
  "m": [1593, [VS(80, 180, 0, 916, 26, 45), VS(660, 760, 0, 916, 26, 45), VS(1240, 1340, 0, 916, 26, 45), SECT(420, 640, 340, 290, 240, 190, 0, 180), SECT(1000, 640, 340, 290, 240, 190, 0, 180)]],
  "n": [1024, [VS(80, 180, 0, 916, 26, 45), VS(760, 860, 0, 916, 26, 45), SECT(470, 640, 390, 290, 290, 190, 0, 180)]],
  "o": [1024, [EL(512, 470, 425, 470, 0, 360, 18), EL(512, 470, 325, 370, 0, 360, 18)]],
  "p": [1024, [VS(80, 180, -450, 916, 26, 45), EL(180, 470, 680, 470, -90, 90, 16), EL(180, 470, 580, 370, -90, 90, 16)]],
  "q": [1024, [VS(770, 870, -450, 916, 26, 45), EL(400, 470, 395, 470, 0, 360, 16), EL(400, 470, 295, 370, 0, 360, 16)]],
  "r": [682, [VS(80, 180, 0, 916, 26, 45), SECT(340, 640, 260, 290, 160, 190, 0, 180)]],
  "s": [797, [SECT(400, 700, 345, 250, 245, 150, 18, 232), SECT(400, 270, 345, 250, 245, 150, 198, 408), P(230, 640, 610, 430, 530, 300, 150, 500)]],
  "t": [569, [VS(200, 300, 0, 1150, 26, 45), HS(580, 765, 50, 520, 0, 0, 45), SECT(250, 150, 245, 200, 145, 100, 180, 270), SECT(250, 150, 245, 200, 145, 100, 270, 360)]],
  "u": [1024, [VS(80, 180, 0, 916, 26, 45), VS(760, 860, 0, 916, 26, 45), SECT(470, 250, 390, 250, 290, 150, 180, 360)]],
  "v": [1024, [P(20, 916, 145, 916, 610, 0, 705, 0), P(879, 916, 1004, 916, 610, 0, 505, 0)]],
  "w": [1479, [P(20, 916, 145, 916, 500, 0, 395, 0), P(395, 0, 500, 0, 800, 916, 695, 916), P(695, 916, 800, 916, 1100, 0, 995, 0), P(995, 0, 1100, 0, 1459, 916, 1334, 916)]],
  "x": [1024, [P(20, 916, 145, 916, 1004, 0, 879, 0), P(879, 916, 1004, 916, 145, 0, 20, 0)]],
  "y": [1024, [P(20, 916, 145, 916, 550, 200, 650, 200), P(879, 916, 1004, 916, 650, 200, 550, 200), VS(450, 550, -450, 300, 26, 45), SECT(550, -250, 300, 200, 200, 100, 180, 270), SECT(550, -250, 300, 200, 200, 100, 270, 360)]],
  "z": [909, [HS(750, 916, 100, 850, 0, 55, 45), HS(0, 175, 100, 850, 55, 0, 45), P(100, 750, 220, 750, 850, 175, 730, 175)]],
  "0": [1024, [EL(512, 675, 420, 690, 0, 360, 18), EL(512, 675, 320, 590, 0, 360, 18)]],
  "1": [1024, [VS(425, 525, 0, 1350, 26, 45), P(200, 1120, 420, 1350, 570, 1350, 390, 1030), HS(0, 175, 200, 850, 55, 0, 45)]],
  "2": [1024, [SECT(512, 1020, 420, 320, 320, 220, 0, 180), P(740, 1050, 930, 1050, 390, 175, 200, 175), HS(0, 175, 200, 910, 55, 0, 45)]],
  "3": [1024, [SECT(512, 1010, 420, 330, 320, 230, 230, 490), SECT(512, 335, 420, 330, 320, 230, 230, 490), P(410, 600, 900, 600, 900, 740, 410, 740)]],
  "4": [1024, [P(105, 600, 265, 600, 775, 1350, 935, 1350, 485, 600), VS(655, 755, 0, 1350, 26, 45), HS(405, 600, 105, 965, 0, 0, 45)]],
  "5": [1024, [HS(1155, 1350, 105, 890, 0, 55, 45), VS(105, 205, 700, 1350, 26, 45), SECT(512, 335, 420, 330, 320, 230, 198, 472)]],
  "6": [1024, [EL(512, 385, 420, 385, 0, 360, 18), EL(512, 385, 320, 285, 0, 360, 18), P(475, 1350, 575, 1350, 370, 650, 190, 650)]],
  "7": [1024, [HS(1155, 1350, 105, 940, 0, 55, 45), P(740, 1155, 930, 1155, 830, 0, 660, 0)]],
  "8": [1024, [EL(512, 1010, 370, 330, 0, 360, 16), EL(512, 1010, 270, 230, 0, 360, 16), EL(512, 335, 420, 330, 0, 360, 16), EL(512, 335, 320, 230, 0, 360, 16)]],
  "9": [1024, [EL(512, 1005, 400, 355, 0, 360, 18), EL(512, 1005, 300, 255, 0, 360, 18), P(695, 0, 865, 0, 865, 1350, 695, 1350)]],
  ".": [512, [EL(256, 100, 100, 100, 0, 360, 10)]],
  ",": [512, [EL(256, 100, 100, 100, 0, 360, 10), P(205, 0, 355, 0, 315, -215, 185, -215)]],
  ";": [569, [EL(285, 1100, 90, 90, 0, 360, 10), EL(285, 100, 90, 90, 0, 360, 10), P(230, 0, 370, 0, 330, -220, 210, -220)]],
  ":": [569, [EL(285, 1100, 90, 90, 0, 360, 10), EL(285, 100, 90, 90, 0, 360, 10)]],
  "!": [682, [P(245, 1350, 435, 1350, 395, 500, 285, 500), EL(340, 100, 105, 105, 0, 360, 10)]],
  "?": [909, [SECT(455, 1050, 380, 300, 280, 200, 0, 250), P(360, 700, 550, 700, 550, 450, 360, 450), EL(455, 100, 105, 105, 0, 360, 10)]],
  "'": [369, [P(120, 1350, 260, 1350, 210, 1000, 100, 1000)]],
  '"': [836, [P(100, 1350, 240, 1350, 190, 1000, 80, 1000), P(450, 1350, 590, 1350, 540, 1000, 430, 1000)]],
  "-": [682, [P(105, 580, 575, 580, 575, 760, 105, 760)]],
  "–": [1024, [P(105, 580, 915, 580, 915, 760, 105, 760)]],
  "—": [2048, [P(105, 580, 1943, 580, 1943, 760, 105, 760)]],
  "·": [682, [EL(341, 700, 90, 90, 0, 360, 10)]],
  "/": [569, [P(105, 0, 265, 0, 480, 1350, 320, 1350)]],
  "(": [682, [SECT(600, 675, 250, 700, 150, 520, 50, 310)]],
  ")": [682, [SECT(82, 675, 250, 700, 150, 520, 230, 130)]],
  "+": [1155, [HS(580, 770, 105, 1050, 0, 0, 45), VS(480, 580, 105, 1245, 0, 0)]],
  "%": [1706, [EL(430, 1010, 300, 300, 0, 360, 14), EL(430, 1010, 200, 200, 0, 360, 14), EL(1276, 335, 300, 300, 0, 360, 14), EL(1276, 335, 200, 200, 0, 360, 14), P(255, 0, 405, 0, 1455, 1350, 1305, 1350)]],
  "$": [1024, [SECT(512, 1010, 380, 300, 280, 200, 20, 230), SECT(512, 335, 380, 300, 280, 200, 200, 410), P(285, 830, 795, 540, 715, 360, 205, 650), VS(455, 555, -195, 1545, 0, 0)]],
  "£": [1024, [VS(0, 1350, 170, 370, 26, 45), P(170, 1350, 910, 1350, 910, 1170, 370, 1170), HS(620, 760, 170, 890, 0, 0, 45)]],
};

// (main is defined below, after the draw helpers)

// ---- text engine ----
function textWidth(font: Font, size: number, s: string, ls = 0): number {
  let w = 0;
  for (const ch of s) {
    const g = font[ch];
    if (!g) { w += (512 * size) / 2048 + ls; continue; }
    w += (g[0] * size) / 2048 + ls;
  }
  return w - (s.length ? ls : 0);
}
function signedArea(pts: number[]): number {
  let a = 0;
  const n = pts.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += pts[i * 2] * pts[j * 2 + 1] - pts[j * 2] * pts[i * 2 + 1];
  }
  return a / 2;
}
function pointInPoly(x: number, y: number, pts: number[]): boolean {
  let inside = false;
  const n = pts.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pts[i * 2], yi = pts[i * 2 + 1];
    const xj = pts[j * 2], yj = pts[j * 2 + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function reverseContour(pts: number[]): number[] {
  const out: number[] = [];
  for (let i = pts.length - 2; i >= 0; i -= 2) out.push(pts[i], pts[i + 1]);
  return out;
}
// Normalize contour orientations for non-zero fill: a contour whose centroid
// lies inside another (smaller-area) contour is a hole and gets the opposite
// winding; overlapping outer contours keep the same winding and add up.
function normalizeContours(all: number[][]): number[][] {
  const info = all.map((c) => {
    let cx = 0, cy = 0;
    const n = c.length / 2;
    for (let i = 0; i < n; i++) { cx += c[i * 2]; cy += c[i * 2 + 1]; }
    cx /= n || 1; cy /= n || 1;
    return { c, cx, cy, area: signedArea(c) };
  });
  return info.map(({ c, cx, cy, area }) => {
    let hole = false;
    for (const o of info) {
      if (o.c === c || o.c.length < 6) continue;
      if (pointInPoly(cx, cy, o.c) && Math.abs(area) < Math.abs(o.area)) { hole = true; break; }
    }
    const wantNeg = !hole; // outer: negative area; hole: positive area
    if ((area < 0) !== wantNeg) return reverseContour(c);
    return c;
  });
}
function drawText(cv: Canvas, font: Font, size: number, x: number, baselineY: number, s: string, rgb: number[], ls = 0, italic = false) {
  const sc = size / 2048;
  let pen = x;
  for (const ch of s) {
    const g = font[ch];
    if (!g) { pen += 512 * sc + ls; continue; }
    const adv = g[0];
    const all: number[][] = [];
    for (const c of g[1]) {
      const pts: number[] = [];
      for (let i = 0; i < c.length; i += 2) {
        const gy = baselineY - c[i + 1] * sc;
        let gx = pen + c[i] * sc;
        if (italic) gx += (baselineY - gy) * 0.22;
        pts.push(gx, gy);
      }
      all.push(pts);
    }
    if (all.length) cv.poly(normalizeContours(all), rgb);
    pen += adv * sc + ls;
  }
}
function drawTextC(cv: Canvas, font: Font, size: number, cx: number, baselineY: number, s: string, rgb: number[], ls = 0, italic = false) {
  drawText(cv, font, size, cx - textWidth(font, size, s, ls) / 2, baselineY, s, rgb, ls, italic);
}

// ---- layout helpers ----
function wrapText(font: Font, size: number, text: string, maxW: number, ls = 0): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const t = cur ? cur + " " + w : w;
    if (textWidth(font, size, t, ls) <= maxW || !cur) cur = t;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}
function drawWrapped(cv: Canvas, font: Font, size: number, x: number, baselineY: number, text: string, maxW: number, rgb: number[], lineH: number, ls = 0, italic = false): number {
  const lines = wrapText(font, size, text, maxW, ls);
  let y = baselineY;
  for (const ln of lines) { drawText(cv, font, size, x, y, ln, rgb, ls, italic); y += lineH; }
  return y;
}

// ---- content (transcribed from the approved render; 44 stories, Sun 29 Nov 2026 UTC) ----
type Hero = { place: string; stat: string; region: keyof typeof REG; tag: string; tag2: string; h1: string; h2: string; deck: string; why: string; src: string };
const HEROES: Hero[] = [
  { place: "MADRID", stat: "38.6M VOTERS", region: "EUROPE", tag: "ELECTION", tag2: "CONFIRMED", h1: "SPAIN VOTES IN", h2: "SNAP ELECTION", deck: "Polls open 09:00 UTC. 38.6M choose 350 seats; People's Party leads.", why: "The result decides if the far right governs.", src: "Reuters" },
  { place: "LUSAIL", stat: "57 LAPS", region: "MIDEAST", tag: "SPORT", tag2: "CONFIRMED", h1: "RUSSELL ON", h2: "POLE IN QATAR", deck: "Russell on pole at 16:00 UTC; Antonelli P2, Norris P3, Verstappen P6.", why: "Verstappen can seal second tonight.", src: "Formula 1" },
  { place: "CAPE CANAVERAL", stat: "5,000 KG", region: "NAMERICA", tag: "SPACE", tag2: "OFFICIAL", h1: "CYGNUS FLIES", h2: "TO STATION", deck: "Falcon 9 lifts the Cygnus XL freighter at 15:47 UTC, 5,000 kg of cargo.", why: "The crew gets fresh supplies on Tuesday.", src: "NASA" },
];
type Med = { place: string; region: keyof typeof REG; tag: string; tag2: string; h1: string; h2: string; deck: string; src: string; strip: string };
const MEDS: Med[] = [
  { place: "VALENCIA", region: "EUROPE", tag: "SPORT", tag2: "CONFIRMED", h1: "MARQUEZ SAYS", h2: "GOODBYE", deck: "Bezzecchi on pole in 1:27.844; Marquez's final race.", src: "MotoGP", strip: "1:27.844" },
  { place: "BOLOGNA", region: "EUROPE", tag: "SPORT", tag2: "CONFIRMED", h1: "ITALY V SPAIN", h2: "", deck: "Italy chase a fourth straight title.", src: "Davis Cup", strip: "15:00 CET" },
  { place: "USA", region: "NAMERICA", tag: "SPORT", tag2: "CONFIRMED", h1: "TEN GAMES ON", h2: "SUNDAY", deck: "Six kick off 18:00 UTC. Raiders at Browns close the night.", src: "NFL", strip: "10 GAMES" },
  { place: "VANDENBERG", region: "NAMERICA", tag: "SPACE", tag2: "OFFICIAL", h1: "SECRET RIDE FOR", h2: "SPACE FORCE", deck: "Falcon 9 lifts USSF-389; booster flies a 27th time.", src: "SpaceX", strip: "27TH FLIGHT" },
  { place: "VIENNA", region: "GLOBAL", tag: "ENERGY", tag2: "CONFIRMED", h1: "OPEC+ SETS THE", h2: "2027 OIL MAP", deck: "Ministers meet at 13:00 GMT. Brent near $62.", src: "Reuters", strip: "13:00 GMT" },
  { place: "QUITO", region: "LATINAM", tag: "ELECTION", tag2: "CONFIRMED", h1: "ECUADOR VOTES", h2: "AMID FLOODS", deck: "Voting goes ahead despite floods in five provinces.", src: "Euronews", strip: "5 PROVINCES" },
  { place: "NEW YORK", region: "NAMERICA", tag: "MARKETS", tag2: "REPORTED", h1: "CYBER SUNDAY:", h2: "$6.4BN FORECAST", deck: "$6.4bn forecast, up 7.5%, after Black Friday's record.", src: "Adobe", strip: "$6.4BN" },
  { place: "SYDNEY", region: "OCEANIA", tag: "AWARDS", tag2: "CONFIRMED", h1: "BONDI HERO", h2: "TAKES HONOUR", deck: "Al-Ahmed receives the Cross of Valour in Sydney.", src: "Reuters", strip: "CROSS OF VALOUR" },
  { place: "MANILA", region: "SEASIA", tag: "POLITICS", tag2: "REPORTED", h1: "SENATE WRAPS", h2: "BUDGET FIGHT", deck: "Budget debates end in a 'bloodbath' row.", src: "Phil. Star", strip: "2027 BUDGET" },
  { place: "LONDON", region: "EUROPE", tag: "MEDIA", tag2: "REPORTED", h1: "NETFLIX TO PAY", h2: "THE BBC FEE", deck: "Viewers will be charged the BBC licence fee.", src: "Sunday Times", strip: "LICENCE FEE" },
];
type Also = { n: number; region: keyof typeof REG; head: string; deck: string; src: string };
const ALSO: Also[] = [
  { n: 14, region: "EUROPE", head: "ARSENAL HOST MAN CITY", deck: "Leaders host the champions.", src: "Premier League" },
  { n: 15, region: "NAMERICA", head: "SEAHAWKS AT 49ERS", deck: "NFC West rivals meet at 21:25 UTC.", src: "NFL" },
  { n: 16, region: "NAMERICA", head: "PATRIOTS AT CHARGERS", deck: "New England visit SoFi at 21:05 UTC.", src: "NFL" },
  { n: 17, region: "NAMERICA", head: "RAIDERS AT BROWNS", deck: "Primetime closes Sunday at 01:20 UTC.", src: "NBC" },
  { n: 18, region: "NAMERICA", head: "SAINTS AT BENGALS", deck: "Early window opens at 18:00 UTC.", src: "NFL" },
  { n: 19, region: "NAMERICA", head: "TITANS AT JAGUARS", deck: "Jacksonville heavily favoured at home.", src: "NFL" },
  { n: 20, region: "NAMERICA", head: "JETS AT DOLPHINS", deck: "Miami host New York at 18:00 UTC.", src: "NFL" },
  { n: 21, region: "SEASIA", head: "LAI MAKES TABLE TENNIS HISTORY", deck: "Malaysia's first world champion, U-15.", src: "New Sunday Times" },
  { n: 22, region: "GLOBAL", head: "ADVENT SUNDAY", deck: "First Sunday of Advent.", src: "National Catholic Reporter" },
  { n: 23, region: "MIDEAST", head: "NETANYAHU MEETS EISENKOT", deck: "Rivals talk unity Sunday morning.", src: "CNN" },
  { n: 24, region: "SEASIA", head: "MANILA RALLY DRAWS 30,000", deck: "March expected in the capital.", src: "Philippine Star" },
  { n: 25, region: "SEASIA", head: "SARA WON'T CAMPAIGN", deck: "Duterte backs no senatorial bet.", src: "Philippine Star" },
  { n: 26, region: "SEASIA", head: "P66M DRUG HAUL AT NAIA", deck: "Shabu seized at Manila airport.", src: "United News" },
  { n: 27, region: "SEASIA", head: "INFLATION SEEN AT 7.2-8.2%", deck: "Bank forecasts 7.2-8.2%.", src: "United News" },
  { n: 28, region: "SEASIA", head: "ROMUALDEZ CASE DROPPED", deck: "Executive cleared in plunder case.", src: "United News" },
  { n: 29, region: "SEASIA", head: "P1,200 WAGE DEMAND", deck: "Labour groups press ahead of Bonifacio Day.", src: "United News" },
  { n: 30, region: "SEASIA", head: "ANWAR KEEPS LOKE", deck: "PM wants his transport minister to stay.", src: "New Sunday Times" },
  { n: 31, region: "SEASIA", head: "GPS WINS 29 SEATS UNOPPOSED", deck: "Clean sweep in Sarawak.", src: "New Sunday Times" },
  { n: 32, region: "SASIA", head: "TARIQUE: KEEP SCHOOLS CLEAN", deck: "PM: keep schools clean.", src: "Daily Morning Voice" },
  { n: 33, region: "SASIA", head: "MEASLES DEATHS IN DHAKA", deck: "Outbreak claims lives.", src: "Daily Morning Voice" },
  { n: 34, region: "AFRICA", head: "RUTO AND TSHISEKEDI THAW", deck: "Chess over Kabila's future.", src: "Sunday Nation" },
  { n: 35, region: "AFRICA", head: "GACHAGUA TAKES ON JUBILEE", deck: "Rival party takes on Kenyatta.", src: "Taifa Jimapili" },
  { n: 36, region: "AFRICA", head: "SH8.4BN STATE HOUSE ROW", deck: "Renovation bill called wasteful.", src: "Sunday Standard" },
  { n: 37, region: "EUROPE", head: "HARRY MEETS KING", deck: "Prince meets his father, The Sun reports.", src: "Sun on Sunday" },
  { n: 38, region: "EUROPE", head: "TRIPLE LOCK WARNING", deck: "Scrapping it 'costs £1,600 a year'.", src: "Sunday Express" },
  { n: 39, region: "AFRICA", head: "UGANDA TRIALS EBOLA VACCINE", deck: "mRNA jab enters testing.", src: "United News" },
  { n: 40, region: "LATINAM", head: "677 TARANTULAS SEIZED", deck: "Live spiders held in Peru.", src: "United News" },
  { n: 41, region: "GLOBAL", head: "TETRA PAK FINED", deck: "Monopoly abuse draws a penalty.", src: "United News" },
  { n: 42, region: "NAMERICA", head: "NEW JERSEY FLOODS", deck: "Coastal flooding hits the shore.", src: "United News" },
  { n: 43, region: "EASIA", head: "HONG KONG ALIGNS LAWS", deck: "Laws move closer to the mainland.", src: "United News" },
  { n: 44, region: "SEASIA", head: "LURED TO RUSSIA", deck: "Filipinos lured by cleaning jobs.", src: "United News" },
];
const NUMBERS: [string, string][] = [
  ["38.6M", "VOTERS CALLED IN SPAIN"],
  ["$6.4BN", "CYBER SUNDAY FORECAST"],
  ["57", "LAPS AT LUSAIL"],
  ["5,000 KG", "CARGO ABOARD CYGNUS"],
  ["10", "NFL GAMES ON SUNDAY"],
  ["30,000", "EXPECTED AT MANILA RALLY"],
];
const CHIPS: [keyof typeof REG, string, number][] = [
  ["EUROPE", "EUROPE", 7], ["NAMERICA", "N. AMERICA", 11], ["SEASIA", "SE ASIA", 11],
  ["AFRICA", "AFRICA", 4], ["GLOBAL", "GLOBAL", 3], ["MIDEAST", "MID. EAST", 2],
  ["LATINAM", "LATIN AM.", 2], ["SASIA", "S. ASIA", 2], ["EASIA", "E. ASIA", 1], ["OCEANIA", "OCEANIA", 1],
];
// map pins (x, y) — pins 7 Vienna and 13 London placed INSIDE the frame
const PINS: [number, number, number][] = [
  [1, 236, 933], [2, 330, 921], [3, 140, 919], [4, 82, 917], [5, 275, 935],
  [6, 293, 923], [7, 258, 942], [8, 139, 949], [9, 468, 958], [10, 435, 926],
  [11, 394, 938], [12, 306, 950], [13, 215, 932],
];
// pin regions — each pin disc + legend number uses its story's region colour
const PINREG: (keyof typeof REG)[] = ["EUROPE", "MIDEAST", "NAMERICA", "NAMERICA", "EUROPE", "EUROPE", "GLOBAL", "LATINAM", "OCEANIA", "SEASIA", "SASIA", "AFRICA", "EUROPE"];

// ---- illustrations (flat, detailed, recognizable scenes) ----
function sceneSpain(cv: Canvas, x: number, y: number, w: number, h: number) {
  cv.rect(x, y, w, h, [214, 222, 235]); // sky
  cv.rect(x, y + h * 0.62, w, h * 0.38, [232, 214, 180]); // ground
  // Spanish flag banner
  cv.rect(x + w * 0.08, y + h * 0.08, w * 0.3, h * 0.16, [198, 40, 40]);
  cv.rect(x + w * 0.08, y + h * 0.14, w * 0.3, h * 0.10, [250, 200, 60]);
  cv.rect(x + w * 0.08, y + h * 0.19, w * 0.3, h * 0.06, [198, 40, 40]);
  // ballot box
  const bx = x + w * 0.55, by = y + h * 0.30, bw = w * 0.34, bh = h * 0.55;
  cv.rect(bx, by, bw, bh, [255, 255, 255]);
  cv.rect(bx, by, bw, h * 0.10, [22, 38, 74]);
  cv.rect(bx + bw * 0.30, by + h * 0.02, bw * 0.40, h * 0.05, INK); // slot
  drawText(cv, SB, 13, bx + bw * 0.12, by + bh * 0.72, "VOTA", RED);
  // ballot going in
  cv.rect(bx + bw * 0.30, by - h * 0.14, bw * 0.40, h * 0.18, WHITE);
  // voter silhouettes
  for (let i = 0; i < 3; i++) {
    const px = x + w * (0.10 + i * 0.12);
    cv.disc(px, y + h * 0.52, h * 0.09, [60, 60, 70]);
    cv.rect(px - h * 0.10, y + h * 0.60, h * 0.20, h * 0.28, [60, 60, 70]);
  }
}
function sceneF1(cv: Canvas, x: number, y: number, w: number, h: number) {
  cv.rect(x, y, w, h, [16, 24, 48]); // night
  // floodlights
  for (let i = 0; i < 3; i++) {
    const lx = x + w * (0.15 + i * 0.35);
    cv.disc(lx, y + h * 0.12, h * 0.10, [255, 244, 180]);
    cv.line(lx, y + h * 0.16, lx - w * 0.06, y + h * 0.75, 2, [255, 244, 180]);
    cv.line(lx, y + h * 0.16, lx + w * 0.06, y + h * 0.75, 2, [255, 244, 180]);
  }
  // track
  cv.rect(x, y + h * 0.72, w, h * 0.28, [40, 40, 48]);
  cv.rect(x, y + h * 0.72, w, 2, WHITE);
  // F1 car (side view)
  const cx = x + w * 0.28, cy = y + h * 0.55;
  cv.rect(cx, cy, w * 0.44, h * 0.14, [200, 30, 30]); // body
  cv.poly([[cx + w * 0.30, cy, cx + w * 0.44, cy - h * 0.10, cx + w * 0.48, cy, cx + w * 0.30, cy + h * 0.02]], [200, 30, 30]); // nose
  cv.rect(cx - w * 0.02, cy - h * 0.12, w * 0.06, h * 0.26, [120, 20, 20]); // rear wing
  cv.disc(cx + w * 0.08, cy + h * 0.16, h * 0.11, [20, 20, 20]);
  cv.disc(cx + w * 0.08, cy + h * 0.16, h * 0.05, [180, 180, 190]);
  cv.disc(cx + w * 0.38, cy + h * 0.16, h * 0.11, [20, 20, 20]);
  cv.disc(cx + w * 0.38, cy + h * 0.16, h * 0.05, [180, 180, 190]);
  // checkered flag
  const fx = x + w * 0.82, fy = y + h * 0.10;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++)
    cv.rect(fx + c * w * 0.03, fy + r * h * 0.09, w * 0.03, h * 0.09, (r + c) % 2 ? WHITE : INK);
  cv.line(fx, fy, fx, fy + h * 0.45, 2, INK);
}
function sceneRocket(cv: Canvas, x: number, y: number, w: number, h: number) {
  cv.rect(x, y, w, h, [10, 16, 40]); // space
  for (let i = 0; i < 14; i++) {
    const sx = x + w * ((i * 0.37) % 1), sy = y + h * ((i * 0.53) % 1);
    cv.disc(sx, sy, 1.2, WHITE);
  }
  // Earth curve (bottom of frame only)
  cv.disc(x + w * 0.5, y + h * 0.70, h * 0.30, [40, 90, 180]); // Earth curve outer
  cv.disc(x + w * 0.5, y + h * 0.70, h * 0.26, [30, 70, 150]); // Earth curve inner
  // rocket
  const rx = x + w * 0.42, ry = y + h * 0.12, rw = w * 0.10, rh = h * 0.55;
  cv.rect(rx, ry + rh * 0.25, rw, rh * 0.75, [235, 235, 240]);
  cv.poly([[rx, ry + rh * 0.25, rx + rw / 2, ry, rx + rw, ry + rh * 0.25]], [200, 40, 40]); // nose
  cv.rect(rx - rw * 0.25, ry + rh * 0.75, rw * 0.25, rh * 0.25, [180, 180, 190]);
  cv.rect(rx + rw, ry + rh * 0.75, rw * 0.25, rh * 0.25, [180, 180, 190]);
  // flame
  cv.poly([[rx + rw * 0.15, ry + rh, rx + rw * 0.5, ry + rh + h * 0.28, rx + rw * 0.85, ry + rh]], [250, 160, 30]);
  cv.poly([[rx + rw * 0.3, ry + rh, rx + rw * 0.5, ry + rh + h * 0.16, rx + rw * 0.7, ry + rh]], [255, 230, 120]);
  // capsule
  cv.rect(x + w * 0.68, y + h * 0.18, w * 0.16, h * 0.12, [200, 200, 210]);
  cv.disc(x + w * 0.76, y + h * 0.24, h * 0.05, [120, 180, 230]);
}
function sceneStrip(cv: Canvas, x: number, y: number, w: number, h: number, kind: number) {
  const bgs: number[][] = [[232, 226, 205], [30, 60, 90], [40, 70, 40], [16, 24, 48], [90, 70, 40], [60, 110, 70], [20, 30, 60], [200, 180, 120], [120, 40, 50], [30, 40, 80]];
  cv.rect(x, y, w, h, bgs[kind % bgs.length]);
  if (kind === 0) { // motorcycle
    cv.disc(x + w * 0.25, y + h * 0.70, h * 0.22, INK); cv.disc(x + w * 0.72, y + h * 0.70, h * 0.22, INK);
    cv.line(x + w * 0.25, y + h * 0.70, x + w * 0.55, y + h * 0.35, 3, RED);
    cv.line(x + w * 0.55, y + h * 0.35, x + w * 0.72, y + h * 0.70, 3, RED);
  } else if (kind === 1) { // tennis
    cv.disc(x + w * 0.5, y + h * 0.5, h * 0.32, [200, 230, 80]);
    cv.line(x + w * 0.15, y + h * 0.85, x + w * 0.85, y + h * 0.15, 2, WHITE);
  } else if (kind === 2) { // football
    cv.disc(x + w * 0.5, y + h * 0.5, h * 0.30, [150, 90, 40]);
    cv.line(x + w * 0.35, y + h * 0.5, x + w * 0.65, y + h * 0.5, 2, WHITE);
  } else if (kind === 3) { // rocket small
    cv.rect(x + w * 0.45, y + h * 0.15, w * 0.10, h * 0.55, WHITE);
    cv.poly([[x + w * 0.45, y + h * 0.15, x + w * 0.50, y, x + w * 0.55, y + h * 0.15]], RED);
    cv.poly([[x + w * 0.46, y + h * 0.70, x + w * 0.50, y + h * 0.95, x + w * 0.54, y + h * 0.70]], [250, 160, 30]);
  } else if (kind === 4) { // oil barrels
    for (let i = 0; i < 3; i++) cv.rect(x + w * (0.12 + i * 0.28), y + h * 0.25, w * 0.22, h * 0.60, [40, 40, 46]);
  } else if (kind === 5) { // mountains + ballot
    cv.poly([[x, y + h, x + w * 0.30, y + h * 0.20, x + w * 0.60, y + h]], [60, 110, 70]);
    cv.poly([[x + w * 0.45, y + h, x + w * 0.72, y + h * 0.30, x + w, y + h]], [40, 90, 55]);
    cv.rect(x + w * 0.68, y + h * 0.55, w * 0.22, h * 0.35, WHITE);
  } else if (kind === 6) { // shopping
    cv.rect(x + w * 0.35, y + h * 0.25, w * 0.30, h * 0.60, [200, 60, 80]);
    cv.line(x + w * 0.40, y + h * 0.25, x + w * 0.40, y + h * 0.10, 2, WHITE);
    cv.line(x + w * 0.60, y + h * 0.25, x + w * 0.60, y + h * 0.10, 2, WHITE);
  } else if (kind === 7) { // medal
    cv.disc(x + w * 0.5, y + h * 0.55, h * 0.28, GOLD);
    cv.line(x + w * 0.42, y + h * 0.30, x + w * 0.50, y + h * 0.05, 3, RED);
    cv.line(x + w * 0.58, y + h * 0.30, x + w * 0.50, y + h * 0.05, 3, RED);
  } else if (kind === 8) { // parliament
    cv.rect(x + w * 0.15, y + h * 0.45, w * 0.70, h * 0.45, [240, 235, 220]);
    cv.poly([[x + w * 0.10, y + h * 0.45, x + w * 0.50, y + h * 0.10, x + w * 0.90, y + h * 0.45]], [180, 60, 60]);
    for (let i = 0; i < 4; i++) cv.rect(x + w * (0.22 + i * 0.16), y + h * 0.55, w * 0.06, h * 0.35, [60, 60, 70]);
  } else { // TV
    cv.rect(x + w * 0.20, y + h * 0.20, w * 0.60, h * 0.55, [20, 30, 50]);
    cv.rect(x + w * 0.25, y + h * 0.28, w * 0.50, h * 0.39, [120, 180, 230]);
    cv.line(x + w * 0.50, y + h * 0.20, x + w * 0.65, y, 2, INK);
  }
}

// ---- page ----
function drawPage(cv: Canvas) {
  // borders
  cv.rect(0, 0, W, 3, INK); cv.rect(0, H - 3, W, 3, INK);
  cv.rect(0, 0, 3, H, INK); cv.rect(W - 3, 0, 3, H, INK);
  // top lines
  drawText(cv, SB, 12, 10, 22, "THE WORLD IN ONE DAY", INK);
  const tr = "44 DATED STORIES · 10 REGIONS · 17 FIELDS";
  drawText(cv, SB, 12, 1014 - textWidth(SB, 12, tr), 22, tr, INK);
  cv.rect(10, 26, 1004, 2, INK); cv.rect(10, 29, 1004, 1, INK);
  // masthead
  drawTextC(cv, SB, 72, 512, 84, "SUNDAY 29 NOVEMBER 2026", INK);
  cv.rect(10, 89, 1004, 1, INK); cv.rect(10, 92, 1004, 2, INK);
  // red subhead
  drawTextC(cv, SB, 17, 512, 113, "SPAIN VOTES · RUSSELL ON POLE · CYGNUS FLIES · OPEC+ SETS 2027 QUOTAS", RED);
  // chips row
  let chipW = 0;
  const chipTxt = CHIPS.map(([k, label, n]) => ({ k, s: label + " " + n, w: textWidth(SB, 14, label + " " + n) + 18 }));
  for (const c of chipTxt) chipW += c.w + 6;
  let cx = (W - chipW + 6) / 2;
  for (const c of chipTxt) {
    cv.rect(cx, 118, c.w, 20, REG[c.k]);
    drawText(cv, SB, 14, cx + 9, 133, c.s, WHITE);
    cx += c.w + 6;
  }
  // navy UTC strip
  cv.rect(10, 140, 1004, 24, NAVY);
  drawTextC(cv, SB, 12, 512, 157, "THE DAY IN UTC   04:38 USSF-389   09:00 SPAIN VOTES   13:00 OPEC+ MEETS   14:00 DAVIS CUP   15:47 CYGNUS   16:00 QATAR GP   16:30 ARSENAL V MAN CITY", WHITE);
  // heroes
  const heroX = [10, 284, 558];
  const heroW = [265, 265, 265];
  const scenes = [sceneSpain, sceneF1, sceneRocket];
  for (let i = 0; i < 3; i++) {
    const x = heroX[i], w = heroW[i];
    cv.rect(x, 168, w, 1, INK);
    scenes[i](cv, x, 169, w, 38);
    cv.rect(x, 207, w, 19, RED);
    drawTextC(cv, SB, 14, x + w / 2, 221, HEROES[i].stat, WHITE);
    const tag = HEROES[i].region === "MIDEAST" ? "MID. EAST" : HEROES[i].region === "NAMERICA" ? "N. AMERICA" : HEROES[i].region === "SEASIA" ? "SE ASIA" : HEROES[i].region === "LATINAM" ? "LATIN AM." : HEROES[i].region === "SASIA" ? "S. ASIA" : HEROES[i].region === "EASIA" ? "E. ASIA" : HEROES[i].region;
    drawText(cv, SB, 11, x, 240, tag + " · " + HEROES[i].tag, REG[HEROES[i].region]);
    drawText(cv, SB, 11, x + w - textWidth(SB, 11, HEROES[i].tag2), 240, HEROES[i].tag2, INK);
    drawText(cv, SB, 30, x, 272, HEROES[i].h1, INK);
    drawText(cv, SB, 30, x, 304, HEROES[i].h2, INK);
    drawWrapped(cv, SR, 16, x, 326, HEROES[i].deck, w, INK, 20);
    drawText(cv, SB, 11, x, 362, "WHY IT MATTERS", INK);
    const whyLines = wrapText(SR, 13, HEROES[i].why, w);
    let wy = 378;
    for (let li = 0; li < whyLines.length; li++) {
      drawText(cv, SR, 13, x, wy, whyLines[li], INK);
      if (li === whyLines.length - 1) {
        const sw = textWidth(SR, 13, whyLines[li]);
        drawText(cv, SR, 11, x + sw + 6, wy, "— " + HEROES[i].src, INK, 0, true);
      }
      wy += 16;
    }
    cv.rect(x, 396, w, 1, INK);
  }
  // sidebar
  const sx = 832, sw = 181;
  cv.rect(sx, 168, sw, 1, INK);
  drawText(cv, SB, 15, sx, 186, "THE DAY IN NUMBERS", INK);
  let sy = 206;
  for (const [num, label] of NUMBERS) {
    drawText(cv, SB, 18, sx, sy, num, RED); // sidebar number 18px
    sy += 11;
    sy = drawWrapped(cv, SR, 11, sx, sy, label, sw, INK, 13);
    sy += 6;
  }
  cv.rect(sx, 396, sw, 1, INK);
  // mediums (rows 118px)
  const medX = [10, 212, 414, 616, 818];
  const medW = [195, 195, 195, 195, 195];
  for (let r = 0; r < 2; r++) {
    const y0 = 400 + r * 118;
    for (let c = 0; c < 5; c++) {
      const m = MEDS[r * 5 + c];
      const x = medX[c], w = medW[c];
      cv.rect(x, y0, w, 1, INK);
      sceneStrip(cv, x, y0 + 1, w, 20, r * 5 + c);
      const placeW = textWidth(SB, 11, m.place) + 16;
      const statW = textWidth(SB, 11, m.strip) + 16;
      cv.rect(x, y0 + 1, placeW, 20, NAVY);
      drawText(cv, SB, 11, x + 8, y0 + 15, m.place, WHITE);
      cv.rect(x + w - statW, y0 + 1, statW, 20, RED);
      drawText(cv, SB, 11, x + w - statW + 8, y0 + 15, m.strip, WHITE);
      const tag = m.region === "MIDEAST" ? "MID. EAST" : m.region === "NAMERICA" ? "N. AMERICA" : m.region === "SEASIA" ? "SE ASIA" : m.region === "LATINAM" ? "LATIN AM." : m.region === "SASIA" ? "S. ASIA" : m.region === "EASIA" ? "E. ASIA" : m.region;
      drawText(cv, SB, 10, x, y0 + 34, tag + " · " + m.tag, REG[m.region]);
      drawText(cv, SB, 10, x + w - textWidth(SB, 10, m.tag2), y0 + 34, m.tag2, INK);
      drawText(cv, SB, 21, x, y0 + 56, m.h1, INK);
      const h2y = m.h2 ? y0 + 78 : y0 + 56;
      if (m.h2) drawText(cv, SB, 21, x, y0 + 78, m.h2, INK);
      const deckLines = wrapText(SR, 14, m.deck + " — " + m.src, w);
      let dy = h2y + 18;
      for (const dl of deckLines) { drawText(cv, SR, 14, x, dy, dl, INK); dy += 16; }
    }
  }
  // ALSO header
  drawText(cv, SB, 18, 10, 650, "ALSO ON SUNDAY — 31 MORE DATED STORIES", INK);
  cv.rect(10, 656, 1004, 1, INK);
  // ALSO list (2 columns, numbers colored by region, headlines bold, 13px — the
  // largest size that fits the 2-column layout; numbers are 15px for scannability)
  const colX = [10, 522];
  const colW = 492;
  for (let col = 0; col < 2; col++) {
    let y = 672;
    for (let i = 0; i < 16; i++) {
      const idx = col * 16 + i;
      if (idx >= ALSO.length) break;
      const a = ALSO[idx];
      const numS = String(a.n);
      drawText(cv, SB, 15, colX[col], y, numS, REG[a.region]);
      const nx = colX[col] + textWidth(SB, 15, numS) + 6;
      const avail = colW - (nx - colX[col]);
      const headW = textWidth(SB, 12, a.head); // ALSO headline width at 12px
      const rest = " — " + a.deck + " — " + a.src;
      if (headW + textWidth(SR, 12, rest) <= avail) {
        drawText(cv, SB, 12, nx, y, a.head, INK);
        drawText(cv, SR, 12, nx + headW, y, rest, INK);
        y += 13;
      } else {
        const restLines = wrapText(SR, 12, rest.trim(), avail - headW);
        drawText(cv, SB, 12, nx, y, a.head, INK);
        drawText(cv, SR, 12, nx + headW, y, restLines[0], INK);
        y += 13;
        for (let k = 1; k < restLines.length; k++) {
          drawText(cv, SR, 12, nx, y, restLines[k], INK);
          y += 13;
        }
      }
    }
  }
  // map
  drawText(cv, SB, 15, 10, 900, "WHERE IT HAPPENED", INK);
  cv.rect(10, 903, 499, 64, SEA);
  // land masses (simplified continents)
  cv.poly([[20, 950, 60, 912, 120, 910, 150, 930, 130, 955, 60, 960]], LAND); // N America
  cv.poly([[160, 945, 200, 920, 250, 915, 290, 930, 280, 955, 220, 960, 180, 955]], LAND); // Europe/Africa top
  cv.poly([[200, 940, 260, 935, 300, 950, 280, 965, 220, 965]], LAND); // Africa
  cv.poly([[320, 925, 380, 915, 440, 920, 470, 940, 430, 960, 360, 960, 330, 945]], LAND); // Asia
  cv.poly([[430, 950, 470, 945, 495, 955, 470, 965, 440, 962]], LAND); // SE Asia islands
  cv.poly([[140, 930, 160, 940, 150, 960, 135, 955]], LAND); // S America
  // grid
  for (let gx = 10; gx <= 509; gx += 50) cv.line(gx, 903, gx, 967, 1, GRID);
  for (let gy = 903; gy <= 967; gy += 16) cv.line(10, gy, 509, gy, 1, GRID);
  // pins
  for (const [n, px, py] of PINS) {
    cv.disc(px, py, 7, RED);
    cv.disc(px, py, 7, INK);
    cv.disc(px, py, 5.5, REG[PINREG[n - 1]]);
    drawTextC(cv, SB, 9, px, py + 3, String(n), WHITE);
  }
  // legend
  const lx = 522;
  drawText(cv, SB, 12, lx, 916, "PINS ARE NUMBERED STORIES — COLOURS ARE REGIONS", INK);
  const leg = ["1 MADRID", "2 LUSAIL", "3 CAPE CANAVERAL", "4 VANDENBERG", "5 VALENCIA", "6 BOLOGNA", "7 VIENNA", "8 QUITO", "9 SYDNEY", "10 MANILA", "11 DHAKA", "12 NAIROBI", "13 LONDON"];
  for (let i = 0; i < leg.length; i++) {
    const c = i % 4, r = Math.floor(i / 4);
    const numS = String(i + 1);
    drawText(cv, SB, 10, lx + c * 123, 928 + r * 11, numS, REG[PINREG[i]]);
    drawText(cv, SR, 10, lx + c * 123 + textWidth(SB, 10, numS) + 3, 928 + r * 11, leg[i].slice(numS.length + 1), INK);
  }
  // footer — one continuous 3-line paragraph at 12px, labels bold
  cv.rect(10, 972, 1004, 1, INK);
  const foot = "DATE CHECK — Every story on this page happened, or was first reported, on Sunday 29 November 2026 in any time zone. Stories from earlier days were left out on purpose, even when the news was still in the news. HOW SURE — OFFICIAL: the authority's own record. CONFIRMED: two or more independent outlets. REPORTED: one outlet's account, attributed. Sources: Reuters, Formula 1, NASA, SpaceX, MotoGP, Davis Cup, NFL, Adobe Analytics, Philippine Star, The Sunday Times, United News, New Sunday Times, Daily Morning Voice, Sunday Nation, The Sunday Age.";
  const footLines = wrapText(SR, 12, foot, 1004);
  for (let li = 0; li < footLines.length; li++) {
    const fy = 980 + li * 12;
    const ln = footLines[li];
    if (ln.startsWith("DATE CHECK —")) {
      drawText(cv, SB, 12, 10, fy, "DATE CHECK —", INK);
      drawText(cv, SR, 12, 10 + textWidth(SB, 12, "DATE CHECK —") + 4, fy, ln.slice("DATE CHECK —".length).trimStart(), INK);
    } else if (ln.includes("HOW SURE —")) {
      const parts = ln.split("HOW SURE —");
      drawText(cv, SR, 12, 10, fy, parts[0].trimEnd(), INK);
      const px = 10 + textWidth(SR, 12, parts[0].trimEnd()) + 4;
      drawText(cv, SB, 12, px, fy, "HOW SURE —", INK);
      drawText(cv, SR, 12, px + textWidth(SB, 12, "HOW SURE —") + 4, fy, parts[1].trimStart(), INK);
    } else {
      drawText(cv, SR, 12, 10, fy, ln, INK);
    }
  }
}

function main() {
  const cv = new Canvas();
  drawPage(cv);
  const png = encodePNG(cv.downsample(), W, H);
  writeFileSync(OUT + "/entry.png", png);
  console.log("wrote", OUT + "/entry.png", png.length, "bytes");
}
main();
