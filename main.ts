// Sunday 29 November 2026 — a one-day broadsheet drawn in code.
// Node 22, standard library only. Writes /output/entry.png, 1024x1024.
// Every line here was written for this entry. No network, no packages,
// no current time, no randomness: the same bytes come out every run.
import * as fs from "node:fs";
import * as zlib from "node:zlib";

// ------------------------------------------------------------------ CRC32
const CRC_TABLE: number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table.push(c >>> 0);
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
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

function writePng(w: number, h: number, rgba: Buffer): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0; // filter: none
    rgba.copy(raw, y * (1 + w * 4) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------------ colour
type RGB = [number, number, number];
const PAPER: RGB = [247, 241, 222];
const INK: RGB = [26, 26, 26];
const NAVY: RGB = [22, 50, 79];
const NAVY2: RGB = [30, 64, 100];
const RED: RGB = [179, 39, 30];
const CREAM: RGB = [247, 241, 222];
const PALE: RGB = [214, 226, 238];
const GREY: RGB = [90, 90, 84];
const WHITE: RGB = [255, 255, 255];
const GOLD: RGB = [176, 141, 58];
const SKY: RGB = [168, 205, 226];
const SKY2: RGB = [120, 170, 205];
const NIGHT: RGB = [16, 28, 52];
const GREEN: RGB = [74, 124, 74];

function shade(c: RGB, f: number): RGB {
  return [
    Math.max(0, Math.min(255, Math.round(c[0] * f))),
    Math.max(0, Math.min(255, Math.round(c[1] * f))),
    Math.max(0, Math.min(255, Math.round(c[2] * f))),
  ];
}
function mix(a: RGB, b: RGB, t: number): RGB {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

// ------------------------------------------------------------------ canvas
class Canvas {
  w: number;
  h: number;
  buf: Buffer;
  constructor(w: number, h: number, bg: RGB) {
    this.w = w;
    this.h = h;
    this.buf = Buffer.alloc(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      this.buf[i * 4] = bg[0];
      this.buf[i * 4 + 1] = bg[1];
      this.buf[i * 4 + 2] = bg[2];
      this.buf[i * 4 + 3] = 255;
    }
  }
  px(x: number, y: number, c: RGB): void {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    if (xi < 0 || yi < 0 || xi >= this.w || yi >= this.h) return;
    const o = (yi * this.w + xi) * 4;
    this.buf[o] = c[0];
    this.buf[o + 1] = c[1];
    this.buf[o + 2] = c[2];
    this.buf[o + 3] = 255;
  }
  rect(x: number, y: number, w: number, h: number, c: RGB): void {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.w, Math.floor(x + w));
    const y1 = Math.min(this.h, Math.floor(y + h));
    for (let yy = y0; yy < y1; yy++) {
      for (let xx = x0; xx < x1; xx++) {
        const o = (yy * this.w + xx) * 4;
        this.buf[o] = c[0];
        this.buf[o + 1] = c[1];
        this.buf[o + 2] = c[2];
        this.buf[o + 3] = 255;
      }
    }
  }
  // vertical gradient between two colours
  vgrad(x: number, y: number, w: number, h: number, top: RGB, bot: RGB): void {
    for (let yy = 0; yy < h; yy++) {
      const t = h <= 1 ? 0 : yy / (h - 1);
      this.rect(x, y + yy, w, 1, mix(top, bot, t));
    }
  }
  hline(x: number, y: number, w: number, c: RGB, t = 1): void {
    this.rect(x, y, w, t, c);
  }
  vline(x: number, y: number, h: number, c: RGB, t = 1): void {
    this.rect(x, y, t, h, c);
  }
  frame(x: number, y: number, w: number, h: number, c: RGB, t = 1): void {
    this.hline(x, y, w, c, t);
    this.hline(x, y + h - t, w, c, t);
    this.vline(x, y, h, c, t);
    this.vline(x + w - t, y, h, c, t);
  }
  line(x0: number, y0: number, x1: number, y1: number, c: RGB, t = 1): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const steps = Math.max(Math.abs(dx), Math.abs(dy), 1);
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(x0 + (dx * i) / steps);
      const y = Math.round(y0 + (dy * i) / steps);
      if (t <= 1) this.px(x, y, c);
      else this.rect(x - Math.floor(t / 2), y - Math.floor(t / 2), t, t, c);
    }
  }
  circle(cx: number, cy: number, r: number, c: RGB): void {
    const r2 = r * r;
    for (let y = -r; y <= r; y++) {
      const span = Math.floor(Math.sqrt(Math.max(0, r2 - y * y)));
      for (let x = -span; x <= span; x++) this.px(cx + x, cy + y, c);
    }
  }
  ring(cx: number, cy: number, r: number, c: RGB, t = 2): void {
    for (let a = 0; a < 360; a += 1) {
      const rad = (a * Math.PI) / 180;
      for (let k = 0; k < t; k++) {
        this.px(cx + Math.round((r - k) * Math.cos(rad)), cy + Math.round((r - k) * Math.sin(rad)), c);
      }
    }
  }
  // scanline filled polygon
  poly(pts: [number, number][], c: RGB): void {
    if (pts.length < 3) return;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      minY = Math.min(minY, p[1]);
      maxY = Math.max(maxY, p[1]);
    }
    for (let y = Math.floor(minY); y <= Math.ceil(maxY); y++) {
      const xs: number[] = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) {
          const t = (y - a[1]) / (b[1] - a[1]);
          xs.push(a[0] + t * (b[0] - a[0]));
        }
      }
      xs.sort((p, q) => p - q);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        this.rect(Math.ceil(xs[i]), y, Math.max(1, Math.floor(xs[i + 1]) - Math.ceil(xs[i])), 1, c);
      }
    }
  }
  // filled rounded rectangle
  rrect(x: number, y: number, w: number, h: number, r: number, c: RGB): void {
    this.rect(x + r, y, w - 2 * r, h, c);
    this.rect(x, y + r, w, h - 2 * r, c);
    const corners: [number, number][] = [
      [x + r, y + r],
      [x + w - r - 1, y + r],
      [x + r, y + h - r - 1],
      [x + w - r - 1, y + h - r - 1],
    ];
    for (const cc of corners) this.circle(cc[0], cc[1], r, c);
  }
  rframe(x: number, y: number, w: number, h: number, r: number, c: RGB, t = 1): void {
    // outline of a rounded rect: draw filled, then inner paper
    this.rrect(x, y, w, h, r, c);
  }
}

// ------------------------------------------------------------------ fonts
// One hand-designed 5x7 bitmap face. Two render styles share the glyphs:
// SANS draws them plain; SERIF adds small foot strokes at the baseline so
// headlines read as serif type. Rows are strings of '#' (ink) and ' '.
type Glyph = string[];
const G: Record<string, Glyph> = {};
function g(...rows: string[]): Glyph {
  return rows;
}

G["A"] = g("01110", "10001", "10001", "11111", "10001", "10001", "10001");
G["B"] = g("11110", "10001", "10001", "11110", "10001", "10001", "11110");
G["C"] = g("01110", "10001", "10000", "10000", "10000", "10001", "01110");
G["D"] = g("11110", "10001", "10001", "10001", "10001", "10001", "11110");
G["E"] = g("11111", "10000", "10000", "11110", "10000", "10000", "11111");
G["F"] = g("11111", "10000", "10000", "11110", "10000", "10000", "10000");
G["G"] = g("01110", "10001", "10000", "10111", "10001", "10001", "01111");
G["H"] = g("10001", "10001", "10001", "11111", "10001", "10001", "10001");
G["I"] = g("01110", "00100", "00100", "00100", "00100", "00100", "01110");
G["J"] = g("00111", "00010", "00010", "00010", "00010", "10010", "01100");
G["K"] = g("10001", "10010", "10100", "11000", "10100", "10010", "10001");
G["L"] = g("10000", "10000", "10000", "10000", "10000", "10000", "11111");
G["M"] = g("10001", "11011", "10101", "10101", "10001", "10001", "10001");
G["N"] = g("10001", "11001", "10101", "10011", "10001", "10001", "10001");
G["O"] = g("01110", "10001", "10001", "10001", "10001", "10001", "01110");
G["P"] = g("11110", "10001", "10001", "11110", "10000", "10000", "10000");
G["Q"] = g("01110", "10001", "10001", "10001", "10101", "10010", "01101");
G["R"] = g("11110", "10001", "10001", "11110", "10100", "10010", "10001");
G["S"] = g("01111", "10000", "10000", "01110", "00001", "00001", "11110");
G["T"] = g("11111", "00100", "00100", "00100", "00100", "00100", "00100");
G["U"] = g("10001", "10001", "10001", "10001", "10001", "10001", "01110");
G["V"] = g("10001", "10001", "10001", "10001", "10001", "01010", "00100");
G["W"] = g("10001", "10001", "10001", "10101", "10101", "11011", "10001");
G["X"] = g("10001", "10001", "01010", "00100", "01010", "10001", "10001");
G["Y"] = g("10001", "10001", "01010", "00100", "00100", "00100", "00100");
G["Z"] = g("11111", "00001", "00010", "00100", "01000", "10000", "11111");
G["0"] = g("01110", "10001", "10011", "10101", "11001", "10001", "01110");
G["1"] = g("00100", "01100", "00100", "00100", "00100", "00100", "01110");
G["2"] = g("01110", "10001", "00001", "00110", "01000", "10000", "11111");
G["3"] = g("11110", "00001", "00001", "01110", "00001", "00001", "11110");
G["4"] = g("00010", "00110", "01010", "10010", "11111", "00010", "00010");
G["5"] = g("11111", "10000", "11110", "00001", "00001", "10001", "01110");
G["6"] = g("01110", "10000", "10000", "11110", "10001", "10001", "01110");
G["7"] = g("11111", "00001", "00010", "00100", "01000", "01000", "01000");
G["8"] = g("01110", "10001", "10001", "01110", "10001", "10001", "01110");
G["9"] = g("01110", "10001", "10001", "01111", "00001", "00001", "01110");
G[" "] = g("     ", "     ", "     ", "     ", "     ", "     ", "     ");
G["."] = g("     ", "     ", "     ", "     ", "     ", "01100", "01100");
G[","] = g("     ", "     ", "     ", "     ", "01100", "00100", "01000");
G[":"] = g("     ", "01100", "01100", "     ", "01100", "01100", "     ");
G[";"] = g("     ", "01100", "01100", "     ", "01100", "00100", "01000");
G["!"] = g("00100", "00100", "00100", "00100", "00100", "     ", "00100");
G["?"] = g("01110", "10001", "00001", "00110", "00100", "     ", "00100");
G["'"] = g("00100", "00100", "01000", "     ", "     ", "     ", "     ");
G['"'] = g("01010", "01010", "01010", "     ", "     ", "     ", "     ");
G["-"] = g("     ", "     ", "     ", "11111", "     ", "     ", "     ");
G["("] = g("00010", "00100", "01000", "01000", "01000", "00100", "00010");
G[")"] = g("01000", "00100", "00010", "00010", "00010", "00100", "01000");
G["/"] = g("00001", "00010", "00010", "00100", "01000", "01000", "10000");
G["%"] = g("11001", "11010", "00010", "00100", "01000", "01011", "10011");
G["+"] = g("     ", "00100", "00100", "11111", "00100", "00100", "     ");
G["="] = g("     ", "     ", "11111", "     ", "11111", "     ", "     ");
G["&"] = g("01100", "10010", "10100", "01000", "10101", "10010", "01101");
G["$"] = g("00100", "01111", "10100", "01110", "00101", "11110", "00100");
G["*"] = g("     ", "10101", "01110", "10101", "     ", "     ", "     ");
G["·"] = g("     ", "     ", "     ", "01100", "01100", "     ", "     ");
G["#"] = g("01010", "01010", "11111", "01010", "11111", "01010", "01010");
G["@"] = g("01110", "10001", "10111", "10101", "10110", "10000", "01110");
G["_"] = g("     ", "     ", "     ", "     ", "     ", "     ", "11111");
G["<"] = g("00010", "00100", "01000", "10000", "01000", "00100", "00010");
G[">"] = g("01000", "00100", "00010", "00001", "00010", "00100", "01000");
G["["] = g("01110", "01000", "01000", "01000", "01000", "01000", "01110");
G["]"] = g("01110", "00010", "00010", "00010", "00010", "00010", "01110");
G["~"] = g("     ", "     ", "01101", "10110", "     ", "     ", "     ");
G["^"] = g("00100", "01010", "10001", "     ", "     ", "     ", "     ");
G["\\"] = g("10000", "01000", "01000", "00100", "00010", "00010", "00001");
G["|"] = g("00100", "00100", "00100", "00100", "00100", "00100", "00100");

G["a"] = g("     ", "     ", "01110", "00001", "01111", "10001", "01111");
G["b"] = g("10000", "10000", "11110", "10001", "10001", "10001", "11110");
G["c"] = g("     ", "     ", "01110", "10000", "10000", "10001", "01110");
G["d"] = g("00001", "00001", "01111", "10001", "10001", "10001", "01111");
G["e"] = g("     ", "     ", "01110", "10001", "11111", "10000", "01110");
G["f"] = g("00110", "01001", "01000", "11110", "01000", "01000", "01000");
G["g"] = g("     ", "01111", "10001", "10001", "01111", "00001", "01110");
G["h"] = g("10000", "10000", "11110", "10001", "10001", "10001", "10001");
G["i"] = g("     ", "00100", "     ", "01100", "00100", "00100", "01110");
G["j"] = g("00010", "     ", "00110", "00010", "00010", "10010", "01100");
G["k"] = g("10000", "10000", "10010", "10100", "11000", "10100", "10010");
G["l"] = g("01100", "00100", "00100", "00100", "00100", "00100", "01110");
G["m"] = g("     ", "     ", "11010", "10101", "10101", "10101", "10101");
G["n"] = g("     ", "     ", "11110", "10001", "10001", "10001", "10001");
G["o"] = g("     ", "     ", "01110", "10001", "10001", "10001", "01110");
G["p"] = g("     ", "     ", "11110", "10001", "11110", "10000", "10000");
G["q"] = g("     ", "     ", "01111", "10001", "01111", "00001", "00001");
G["r"] = g("     ", "     ", "10110", "11001", "10000", "10000", "10000");
G["s"] = g("     ", "     ", "01111", "10000", "01110", "00001", "11110");
G["t"] = g("00100", "00100", "11110", "00100", "00100", "00100", "00011");
G["u"] = g("     ", "     ", "10001", "10001", "10001", "10011", "01101");
G["v"] = g("     ", "     ", "10001", "10001", "10001", "01010", "00100");
G["w"] = g("     ", "     ", "10001", "10101", "10101", "10101", "01010");
G["x"] = g("     ", "     ", "10001", "01010", "00100", "01010", "10001");
G["y"] = g("     ", "     ", "10001", "10001", "01111", "00001", "01110");
G["z"] = g("     ", "     ", "11111", "00010", "00100", "01000", "11111");

// ------------------------------------------------------------------ text
type Style = "sans" | "serif" | "serifI";
const CHAR_W = 6; // glyph 5 + 1 spacing, in font units
const CHAR_H = 7;

function glyphOf(ch: string): Glyph {
  return G[ch] ?? G["?"];
}

function textWidth(s: string, scale: number): number {
  let w = 0;
  for (const ch of s) w += CHAR_W * scale;
  if (s.length > 0) w -= scale; // no trailing gap
  return w;
}

// Draw one glyph. Serif adds a foot stroke under the baseline and a small
// head stroke on top, so headlines read as serif type.
function drawGlyph(cv: Canvas, ch: string, x: number, y: number, scale: number, c: RGB, style: Style): void {
  const gl = glyphOf(ch);
  for (let r = 0; r < 7; r++) {
    for (let col = 0; col < 5; col++) {
      if (gl[r][col] === "1") cv.rect(x + col * scale, y + r * scale, scale, scale, c);
    }
  }
  if (style === "serif" || style === "serifI") {
    // foot stroke: a short bar under columns that touch the baseline
    let left = 5;
    let right = -1;
    for (let col = 0; col < 5; col++) {
      if (gl[6][col] === "1" || gl[5][col] === "1") {
        left = Math.min(left, col);
        right = Math.max(right, col);
      }
    }
    if (right >= left) {
      const fy = y + 7 * scale;
      const fx = x + Math.max(0, left - 0) * scale;
      cv.rect(fx, fy, (right - left + 1) * scale, Math.max(1, Math.floor(scale / 2)), c);
    }
  }
  if (style === "serifI") {
    // italic lean: handled by the caller shifting x per row; nothing here
  }
}

function drawText(cv: Canvas, s: string, x: number, y: number, scale: number, c: RGB, style: Style = "sans"): number {
  let cx = x;
  for (const ch of s) {
    drawGlyph(cv, ch, cx, y, scale, c, style);
    cx += CHAR_W * scale;
  }
  return cx;
}

function drawTextCentered(cv: Canvas, s: string, cx: number, y: number, scale: number, c: RGB, style: Style = "sans"): void {
  drawText(cv, s, cx - Math.floor(textWidth(s, scale) / 2), y, scale, c, style);
}

// Wrap text to lines that fit maxW pixels. Returns lines of plain text.
function wrap(s: string, maxW: number, scale: number): string[] {
  const words = s.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const trial = cur === "" ? w : cur + " " + w;
    if (textWidth(trial, scale) <= maxW || cur === "") {
      cur = trial;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur !== "") lines.push(cur);
  return lines;
}

// Small helpers for the broadsheet furniture.
function tag(cv: Canvas, x: number, y: number, label: string, ink: RGB, fill: RGB | null): number {
  const w = textWidth(label, 1) + 10;
  if (fill) {
    cv.rrect(x, y, w, 12, 3, fill);
    cv.frame(x, y, w, 12, ink, 1);
  } else {
    cv.frame(x, y, w, 12, ink, 1);
  }
  drawText(cv, label, x + 5, y + 2, 1, ink, "sans");
  return w;
}

function chip(cv: Canvas, x: number, y: number, label: string, fill: RGB): number {
  const w = textWidth(label, 2) + 18;
  cv.rrect(x, y, w, 22, 6, fill);
  drawText(cv, label, x + 9, y + 4, 2, WHITE, "sans");
  return w;
}

function badge(cv: Canvas, cx: number, cy: number, n: string, fill: RGB): void {
  cv.circle(cx, cy, 11, fill);
  cv.ring(cx, cy, 11, WHITE, 1);
  const w = textWidth(n, 2);
  drawText(cv, n, cx - Math.floor(w / 2), cy - 7, 2, WHITE, "sans");
}

// ------------------------------------------------------------------ scenes
// Every scene is layered vector work: sky, distant shapes, middle ground,
// near ground, figures and vehicles, with shading. No pictograms, no emoji.

// A small standing figure, drawn from layered rectangles.
function figure(cv: Canvas, x: number, y: number, s: number, shirt: RGB, pants: RGB, skin: RGB): void {
  cv.circle(x + 3 * s, y + 1 * s, 2 * s, skin); // head
  cv.rect(x + 1 * s, y + 3 * s, 4 * s, 5 * s, shirt); // torso
  cv.rect(x + 1 * s, y + 8 * s, 2 * s, 5 * s, pants); // legs
  cv.rect(x + 4 * s, y + 8 * s, 2 * s, 5 * s, pants);
}

// Hero 1: a polling station on election morning in Madrid.
function sceneSpain(cv: Canvas, x: number, y: number, w: number, h: number): void {
  cv.vgrad(x, y, w, h, [214, 228, 238], [238, 222, 190]);
  // sun
  cv.circle(x + w - 42, y + 26, 14, [240, 196, 90]);
  cv.circle(x + w - 42, y + 26, 10, [244, 210, 120]);
  // distant rooftops
  cv.poly([[x, y + h * 0.52], [x + w * 0.18, y + h * 0.44], [x + w * 0.36, y + h * 0.52], [x + w * 0.36, y + h], [x, y + h]], shade([176, 120, 96], 0.9));
  cv.poly([[x + w * 0.62, y + h * 0.5], [x + w * 0.8, y + h * 0.42], [x + w, y + h * 0.5], [x + w, y + h], [x + w * 0.62, y + h]], shade([176, 120, 96], 0.75));
  // polling station: pale stone front with columns
  const bx = x + w * 0.3;
  const bw = w * 0.4;
  const by = y + h * 0.34;
  const bh = h * 0.66;
  cv.rect(bx, by, bw, bh, [232, 220, 196]);
  cv.rect(bx, by, bw, 10, [196, 52, 44]); // red band
  cv.rect(bx, by + 10, bw, 4, [240, 196, 60]); // gold band
  for (let i = 0; i < 4; i++) {
    const cx0 = bx + 8 + i * ((bw - 16) / 3);
    cv.rect(cx0, by + 18, 7, bh - 18, [210, 196, 168]);
    cv.rect(cx0 - 2, by + 14, 11, 5, [210, 196, 168]);
  }
  // doorway
  cv.rect(bx + bw / 2 - 14, by + bh - 34, 28, 34, [70, 60, 52]);
  // ballot box on a table at the door
  cv.rect(bx + bw / 2 - 26, by + bh - 12, 12, 10, [196, 52, 44]);
  cv.rect(bx + bw / 2 - 26, by + bh - 14, 12, 3, [150, 40, 34]);
  // queue of voters
  const cols: RGB[] = [[31, 58, 95], [120, 40, 40], [40, 90, 60], [90, 60, 110], [176, 120, 30]];
  for (let i = 0; i < 5; i++) {
    figure(cv, x + 8 + i * 16, y + h - 26, 1, cols[i], [40, 40, 44], [214, 178, 150]);
  }
  for (let i = 0; i < 3; i++) {
    figure(cv, x + w - 60 + i * 16, y + h - 26, 1, cols[(i + 2) % 5], [52, 48, 44], [198, 164, 138]);
  }
  // ground shadow
  cv.rect(x, y + h - 8, w, 8, shade([120, 100, 80], 0.85));
}

// Hero 2: the Qatar Grand Prix under floodlights at Lusail.
function sceneF1(cv: Canvas, x: number, y: number, w: number, h: number): void {
  cv.vgrad(x, y, w, h, [10, 18, 38], [44, 62, 96]);
  // stars
  const stars: [number, number][] = [[12, 10], [40, 22], [70, 8], [110, 16], [150, 10], [190, 24], [230, 12], [270, 20], [95, 30], [180, 34]];
  for (const s of stars) cv.circle(x + (s[0] % w), y + s[1], 1, WHITE);
  // floodlight masts
  for (const fx of [0.12, 0.5, 0.88]) {
    const mx = x + w * fx;
    cv.rect(mx - 2, y + 8, 4, h * 0.42, [200, 205, 210]);
    cv.rect(mx - 16, y + 4, 32, 8, [240, 244, 248]);
    for (let i = -1; i <= 1; i++) cv.circle(mx + i * 10, y + 8, 2, [255, 246, 200]);
  }
  // grandstand
  cv.poly([[x + w * 0.05, y + h * 0.55], [x + w * 0.95, y + h * 0.55], [x + w * 0.9, y + h * 0.78], [x + w * 0.1, y + h * 0.78]], [96, 104, 122]);
  for (let r = 0; r < 3; r++) {
    for (let i = 0; i < 16; i++) {
      const dot: RGB = (i + r) % 3 === 0 ? [240, 200, 90] : (i + r) % 3 === 1 ? [220, 220, 220] : [150, 60, 60];
      cv.rect(x + w * 0.08 + i * ((w * 0.84) / 16), y + h * (0.58 + r * 0.06), 5, 5, dot);
    }
  }
  // track: dark asphalt band with a curve
  cv.poly([[x, y + h * 0.8], [x + w, y + h * 0.8], [x + w, y + h], [x, y + h]], [38, 40, 46]);
  cv.line(x, y + h * 0.84, x + w, y + h * 0.84, [240, 240, 240], 1);
  cv.line(x, y + h * 0.94, x + w, y + h * 0.94, [240, 200, 60], 2);
  // the race car, low and wide, with wing and halo
  const cy = y + h * 0.86;
  const cx = x + w * 0.42;
  cv.poly([[cx - 52, cy + 6], [cx - 40, cy - 2], [cx + 30, cy - 2], [cx + 52, cy + 4], [cx + 52, cy + 8], [cx - 52, cy + 8]], [178, 30, 30]);
  cv.rect(cx - 52, cy - 8, 10, 8, [120, 20, 20]); // rear wing
  cv.rect(cx - 52, cy - 10, 14, 3, [200, 40, 40]);
  cv.poly([[cx - 8, cy - 2], [cx + 6, cy - 2], [cx + 2, cy - 9], [cx - 4, cy - 9]], [40, 40, 46]); // cockpit
  cv.circle(cx + 34, cy + 9, 6, [20, 20, 22]);
  cv.circle(cx + 34, cy + 9, 3, [150, 150, 155]);
  cv.circle(cx - 34, cy + 9, 6, [20, 20, 22]);
  cv.circle(cx - 34, cy + 9, 3, [150, 150, 155]);
  // second car behind
  const cx2 = x + w * 0.82;
  cv.poly([[cx2 - 30, cy + 6], [cx2 - 22, cy], [cx2 + 18, cy], [cx2 + 30, cy + 4], [cx2 + 30, cy + 8], [cx2 - 30, cy + 8]], [30, 90, 150]);
  cv.circle(cx2 + 20, cy + 9, 4, [20, 20, 22]);
  cv.circle(cx2 - 20, cy + 9, 4, [20, 20, 22]);
  // speed lines
  for (let i = 0; i < 4; i++) cv.line(x + 8 + i * 6, cy - 4 - i * 3, x + 30 + i * 6, cy - 4 - i * 3, [200, 210, 225], 1);
}

// Hero 3: a Falcon 9 climbing past the curve of the Earth.
function sceneSpace(cv: Canvas, x: number, y: number, w: number, h: number): void {
  cv.vgrad(x, y, w, h, [8, 14, 30], [24, 44, 78]);
  // stars
  const stars: [number, number, number][] = [[14, 12, 1], [52, 26, 1], [90, 10, 2], [130, 30, 1], [170, 14, 1], [210, 26, 2], [250, 10, 1], [290, 22, 1], [40, 48, 1], [150, 52, 1], [240, 48, 1], [110, 60, 1]];
  for (const s of stars) cv.circle(x + (s[0] % w), y + s[1], s[2], WHITE);
  // Earth curve at the bottom
  cv.poly([[x, y + h], [x, y + h * 0.86], [x + w * 0.2, y + h * 0.8], [x + w * 0.5, y + h * 0.78], [x + w * 0.8, y + h * 0.82], [x + w, y + h * 0.88], [x + w, y + h]], [52, 110, 160]);
  cv.poly([[x + w * 0.1, y + h * 0.86], [x + w * 0.3, y + h * 0.82], [x + w * 0.34, y + h * 0.9], [x + w * 0.16, y + h * 0.94], [x + w * 0.08, y + h * 0.92]], [74, 138, 74]);
  cv.poly([[x + w * 0.62, y + h * 0.82], [x + w * 0.78, y + h * 0.82], [x + w * 0.82, y + h * 0.9], [x + w * 0.68, y + h * 0.94]], [74, 138, 74]);
  cv.poly([[x, y + h * 0.86], [x + w, y + h * 0.88], [x + w, y + h * 0.92], [x, y + h * 0.9]], [200, 220, 235]);
  // rocket, centre-left, climbing
  const rx = x + w * 0.46;
  const ry = y + h * 0.18;
  // flame
  cv.poly([[rx - 7, ry + 62], [rx + 7, ry + 62], [rx + 3, ry + 96], [rx, ry + 104], [rx - 3, ry + 96]], [240, 160, 40]);
  cv.poly([[rx - 4, ry + 62], [rx + 4, ry + 62], [rx + 2, ry + 84], [rx, ry + 90], [rx - 2, ry + 84]], [250, 220, 110]);
  // body
  cv.rect(rx - 8, ry, 16, 62, [232, 234, 238]);
  cv.poly([[rx - 8, ry], [rx + 8, ry], [rx + 4, ry - 14], [rx - 4, ry - 14]], [200, 30, 30]);
  cv.rect(rx - 8, ry + 30, 16, 4, [30, 30, 34]);
  cv.rect(rx - 8, ry + 48, 16, 3, [180, 184, 190]);
  // fins
  cv.poly([[rx - 8, ry + 50], [rx - 16, ry + 66], [rx - 8, ry + 62]], [180, 184, 190]);
  cv.poly([[rx + 8, ry + 50], [rx + 16, ry + 66], [rx + 8, ry + 62]], [180, 184, 190]);
  // exhaust smoke curls
  cv.circle(rx - 22, ry + 92, 7, [190, 196, 204]);
  cv.circle(rx + 24, ry + 96, 8, [180, 188, 198]);
  cv.circle(rx - 30, ry + 100, 5, [200, 206, 212]);
  // small station silhouette top right
  const sx = x + w * 0.78;
  const sy = y + h * 0.2;
  cv.rect(sx - 34, sy, 68, 4, [150, 160, 175]);
  cv.rect(sx - 8, sy - 4, 16, 12, [190, 196, 204]);
  cv.rect(sx - 44, sy + 1, 10, 3, [90, 120, 200]);
  cv.rect(sx + 34, sy + 1, 10, 3, [90, 120, 200]);
}

// Small scene strip for a medium panel: sky band, ground band, one motif.
function mediumStrip(cv: Canvas, x: number, y: number, w: number, h: number, kind: string): void {
  if (kind === "tennis") {
    cv.vgrad(x, y, w, h, [150, 190, 220], [210, 225, 235]);
    cv.rect(x, y + h - 8, w, 8, [60, 120, 70]);
    cv.line(x, y + h - 8, x + w, y + h - 8, WHITE, 1);
    cv.circle(x + w * 0.7, y + 8, 4, [220, 220, 60]);
    cv.rect(x + w * 0.2, y + h - 16, 3, 8, [40, 40, 44]);
  } else if (kind === "chess") {
    cv.vgrad(x, y, w, h, [200, 190, 160], [230, 220, 195]);
    for (let i = 0; i < 8; i++) cv.rect(x + (i * w) / 8, y + h - 8, w / 8, 8, i % 2 ? [60, 50, 40] : [235, 225, 200]);
    cv.rect(x + w * 0.3, y + 6, 10, 4, INK);
    cv.rect(x + w * 0.3 + 2, y + 2, 6, 4, INK);
    cv.circle(x + w * 0.3 + 5, y + 1, 2, INK);
    cv.rect(x + w * 0.62, y + 8, 8, 3, [210, 210, 200]);
    cv.circle(x + w * 0.62 + 4, y + 6, 3, [210, 210, 200]);
  } else if (kind === "moto") {
    cv.vgrad(x, y, w, h, [170, 200, 225], [225, 225, 225]);
    cv.rect(x, y + h - 8, w, 8, [50, 50, 54]);
    cv.line(x, y + h - 8, x + w, y + h - 8, [240, 200, 60], 1);
    cv.circle(x + w * 0.3, y + h - 10, 4, INK);
    cv.circle(x + w * 0.3, y + h - 10, 2, [160, 160, 160]);
    cv.circle(x + w * 0.62, y + h - 10, 4, INK);
    cv.circle(x + w * 0.62, y + h - 10, 2, [160, 160, 160]);
    cv.line(x + w * 0.3, y + h - 10, x + w * 0.48, y + h - 16, [178, 30, 30], 2);
    cv.line(x + w * 0.48, y + h - 16, x + w * 0.62, y + h - 10, [178, 30, 30], 2);
  } else if (kind === "nfl") {
    cv.vgrad(x, y, w, h, [140, 175, 200], [210, 225, 230]);
    cv.rect(x, y + h - 10, w, 10, [50, 110, 60]);
    for (let i = 1; i < 5; i++) cv.line(x + (i * w) / 5, y + h - 10, x + (i * w) / 5, y + h, WHITE, 1);
    cv.poly([[x + w * 0.42, y + 6], [x + w * 0.58, y + 6], [x + w * 0.6, y + 12], [x + w * 0.4, y + 12]], [150, 80, 40]);
    cv.line(x + w * 0.44, y + 9, x + w * 0.56, y + 9, WHITE, 1);
  } else if (kind === "football") {
    cv.vgrad(x, y, w, h, [160, 195, 220], [215, 228, 235]);
    cv.rect(x, y + h - 9, w, 9, [70, 140, 75]);
    cv.circle(x + w * 0.5, y + h - 12, 5, WHITE);
    cv.poly([[x + w * 0.5 - 4, y + h - 16], [x + w * 0.5 + 4, y + h - 16], [x + w * 0.5 + 2, y + h - 9], [x + w * 0.5 - 2, y + h - 9]], INK);
    cv.rect(x + w * 0.12, y + 4, 3, 12, WHITE);
    cv.rect(x + w * 0.85, y + 4, 3, 12, WHITE);
  } else if (kind === "sales") {
    cv.vgrad(x, y, w, h, [240, 210, 140], [250, 235, 200]);
    cv.rect(x + w * 0.2, y + h - 12, 18, 10, [179, 39, 30]);
    cv.rect(x + w * 0.2, y + h - 14, 18, 3, [140, 30, 24]);
    cv.rect(x + w * 0.55, y + h - 10, 14, 8, [22, 50, 79]);
    cv.circle(x + w * 0.75, y + 7, 4, [176, 141, 58]);
    cv.line(x + w * 0.1, y + 6, x + w * 0.9, y + 6, [176, 141, 58], 1);
  } else if (kind === "rocket") {
    cv.vgrad(x, y, w, h, [12, 22, 44], [40, 60, 100]);
    cv.circle(x + w * 0.2, y + 5, 1, WHITE);
    cv.circle(x + w * 0.7, y + 8, 1, WHITE);
    cv.circle(x + w * 0.85, y + 4, 1, WHITE);
    cv.poly([[x + w * 0.5 - 4, y + 4], [x + w * 0.5 + 4, y + 4], [x + w * 0.5 + 2, y + h - 12], [x + w * 0.5 - 2, y + h - 12]], [232, 234, 238]);
    cv.poly([[x + w * 0.5 - 3, y + h - 12], [x + w * 0.5 + 3, y + h - 12], [x + w * 0.5, y + h - 4]], [240, 160, 40]);
  } else {
    cv.vgrad(x, y, w, h, [170, 200, 225], [225, 228, 232]);
    cv.rect(x, y + h - 8, w, 8, [90, 110, 90]);
  }
}

// ------------------------------------------------------------------ map
// Approximate continent outlines, in longitude/latitude pairs, drawn from
// general knowledge. Projected to the map box with a simple linear map.
type LonLat = [number, number];
const CONTINENTS: LonLat[][] = [
  // North America
  [[-168, 66], [-158, 71], [-140, 70], [-128, 70], [-115, 68], [-100, 68], [-92, 66], [-85, 66], [-80, 62], [-76, 58], [-70, 58], [-65, 60], [-60, 52], [-55, 47], [-60, 44], [-70, 42], [-75, 38], [-80, 32], [-84, 30], [-90, 29], [-95, 29], [-97, 26], [-100, 24], [-105, 20], [-110, 23], [-114, 28], [-120, 34], [-125, 40], [-125, 48], [-130, 54], [-140, 60], [-155, 58], [-162, 55], [-168, 66]],
  // Greenland
  [[-58, 64], [-52, 60], [-44, 60], [-40, 64], [-32, 68], [-28, 70], [-22, 70], [-20, 74], [-30, 76], [-45, 76], [-58, 74], [-58, 64]],
  // South America
  [[-78, 8], [-72, 12], [-64, 11], [-60, 8], [-52, 5], [-50, 0], [-44, -3], [-38, -5], [-35, -9], [-40, -20], [-48, -28], [-52, -33], [-58, -38], [-62, -41], [-66, -45], [-68, -50], [-70, -54], [-74, -50], [-74, -40], [-72, -30], [-70, -20], [-78, -10], [-80, -4], [-81, 2], [-78, 8]],
  // Africa
  [[-6, 35], [10, 37], [20, 32], [30, 31], [32, 31], [35, 28], [38, 22], [40, 18], [43, 12], [48, 11], [51, 10], [46, 4], [41, -2], [40, -10], [36, -18], [33, -26], [28, -33], [20, -35], [16, -28], [12, -18], [10, -8], [9, -1], [6, 4], [-8, 5], [-16, 12], [-17, 15], [-16, 20], [-14, 26], [-10, 30], [-6, 35]],
  // Europe
  [[-10, 36], [-9, 43], [-2, 48], [0, 50], [4, 52], [8, 55], [8, 58], [12, 56], [18, 56], [21, 55], [24, 58], [21, 60], [18, 62], [12, 62], [10, 64], [14, 66], [18, 69], [25, 71], [30, 70], [35, 68], [40, 67], [44, 68], [48, 68], [44, 64], [40, 60], [38, 56], [34, 52], [30, 50], [28, 46], [30, 44], [28, 44], [24, 40], [22, 38], [20, 40], [16, 42], [12, 44], [8, 44], [4, 44], [0, 40], [-2, 37], [-6, 36], [-10, 36]],
  // Asia
  [[40, 68], [50, 69], [60, 69], [70, 72], [80, 73], [90, 75], [100, 76], [110, 74], [120, 73], [130, 72], [140, 72], [150, 70], [160, 69], [170, 67], [178, 65], [170, 60], [162, 58], [158, 52], [150, 59], [142, 55], [140, 50], [135, 43], [128, 38], [122, 38], [120, 32], [122, 28], [118, 24], [110, 20], [108, 12], [105, 9], [100, 8], [98, 12], [96, 16], [92, 20], [90, 22], [86, 20], [82, 16], [80, 14], [78, 8], [76, 10], [74, 14], [72, 20], [68, 24], [62, 25], [58, 26], [54, 27], [50, 29], [48, 30], [44, 30], [42, 28], [40, 26], [38, 22], [36, 20], [34, 18], [32, 20], [30, 24], [28, 28], [26, 30], [24, 32], [22, 34], [20, 36], [18, 38], [16, 40], [14, 42], [12, 44], [10, 46], [8, 48], [6, 50], [4, 52], [2, 54], [0, 56], [4, 58], [8, 60], [12, 62], [16, 64], [20, 66], [25, 68], [30, 68], [35, 68], [40, 68]],
  // Australia
  [[114, -22], [114, -30], [116, -35], [120, -34], [124, -33], [130, -32], [134, -33], [138, -35], [140, -38], [144, -39], [148, -39], [150, -37], [152, -32], [154, -28], [154, -24], [150, -22], [146, -19], [142, -15], [142, -11], [138, -12], [136, -15], [132, -12], [130, -13], [126, -14], [122, -17], [118, -20], [114, -22]],
];

function drawMap(cv: Canvas, x: number, y: number, w: number, h: number): void {
  // latitude band -55..75, longitude -180..180
  const px = (lon: number): number => x + ((lon + 180) / 360) * w;
  const py = (lat: number): number => y + ((75 - lat) / 130) * h;
  cv.rect(x, y, w, h, [222, 232, 238]);
  // faint graticule
  for (let lon = -150; lon <= 150; lon += 30) cv.line(px(lon), y, px(lon), y + h, [200, 212, 222], 1);
  for (let lat = -30; lat <= 60; lat += 30) cv.line(x, py(lat), x + w, py(lat), [200, 212, 222], 1);
  for (const cont of CONTINENTS) {
    const pts: [number, number][] = cont.map((p) => [px(p[0]), py(p[1])]);
    cv.poly(pts, [168, 178, 160]);
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      cv.line(a[0], a[1], b[0], b[1], [120, 130, 112], 1);
    }
  }
  cv.frame(x, y, w, h, INK, 1);
}

// ------------------------------------------------------------------ stories
// All 42 stories happened, or were first reported, on Sunday 29 November
// 2026 in UTC. Headlines and summaries are written here in my own words.
type Story = {
  n: number;
  region: string;
  field: string;
  place: string;
  chip: string;
  headline: string;
  summary: string;
  why: string;
  source: string;
  status: string;
  kind: string;
  lon: number;
  lat: number;
};

const HEROES: Story[] = [
  {
    n: 1, region: "EUROPE", field: "ELECTION", place: "MADRID", chip: "38.6M VOTERS",
    headline: "SPAIN VOTES IN A SNAP ELECTION",
    summary: "Polls put the PP ahead of the Socialists, with Vox set to hold the balance in the 350-seat house.",
    why: "The result decides if the far right enters national government.",
    source: "Reuters", status: "CONFIRMED", kind: "spain", lon: -6, lat: 39,
  },
  {
    n: 2, region: "MIDDLE EAST", field: "SPORT", place: "LUSAIL", chip: "57 LAPS",
    headline: "VERSTAPPEN WINS THE QATAR GP",
    summary: "Verstappen takes the win at Lusail as the title fight heads to a final-round showdown in Abu Dhabi.",
    why: "The championship now rests on one race, with Antonelli still leading the standings.",
    source: "GP Today", status: "CONFIRMED", kind: "f1", lon: 51, lat: 25,
  },
  {
    n: 3, region: "NORTH AMERICA", field: "SPACE", place: "CAPE CANAVERAL", chip: "11,000 LB",
    headline: "FALCON 9 LIFTS CYGNUS TO ISS",
    summary: "A Falcon 9 lifts the Cygnus XL freighter with 11,000 pounds of cargo bound for the space station.",
    why: "The crew gets fresh supplies, and the booster lands back for a ninth flight.",
    source: "NASA Spaceflight", status: "CONFIRMED", kind: "space", lon: -81, lat: 28,
  },
];

const MEDIUMS: Story[] = [
  {
    n: 4, region: "EUROPE", field: "SPORT", place: "BOLOGNA", chip: "15:00 CET",
    headline: "ITALY V SPAIN FOR THE CUP",
    summary: "Italy chase a fourth straight title as Spain seek revenge.",
    why: "", source: "Reuters", status: "CONFIRMED", kind: "tennis", lon: 13, lat: 40,
  },
  {
    n: 5, region: "EUROPE", field: "SPORT", place: "GENEVA", chip: "2-2",
    headline: "GAME FIVE, LEVEL AT 2-2",
    summary: "Sindarov has white in game five, match level at 2-2.",
    why: "", source: "NDTV Sports", status: "CONFIRMED", kind: "chess", lon: 5, lat: 46,
  },
  {
    n: 6, region: "EUROPE", field: "SPORT", place: "VALENCIA", chip: "BEZZECCHI POLE",
    headline: "MARQUEZ SAYS GOODBYE",
    summary: "Bezzecchi starts from pole as Marquez rides his final race.",
    why: "", source: "Crash", status: "CONFIRMED", kind: "moto", lon: 2, lat: 35,
  },
  {
    n: 7, region: "NORTH AMERICA", field: "SPORT", place: "USA", chip: "10 GAMES",
    headline: "TEN GAMES ON SUNDAY",
    summary: "Ten games fill the Sunday slate, with the 49ers at 9-1.",
    why: "", source: "NFL", status: "CONFIRMED", kind: "nfl", lon: -98, lat: 39,
  },
  {
    n: 8, region: "EUROPE", field: "SPORT", place: "LONDON", chip: "17:30 CET",
    headline: "ARSENAL HOST MAN CITY",
    summary: "The leaders host the champions in a title test.",
    why: "", source: "LiveScore", status: "CONFIRMED", kind: "football", lon: -2, lat: 51,
  },
  {
    n: 9, region: "EUROPE", field: "SPORT", place: "LIVERPOOL", chip: "DERBY DAY",
    headline: "DERBY DAY ON MERSEYSIDE",
    summary: "Everton host Liverpool in the Merseyside derby.",
    why: "", source: "LiveScore", status: "CONFIRMED", kind: "football", lon: -8, lat: 56,
  },
  {
    n: 10, region: "NORTH AMERICA", field: "MARKETS", place: "NEW YORK", chip: "$6.4BN",
    headline: "CYBER SUNDAY SALES PEAK",
    summary: "Sunday online spending is forecast at 6.4 billion.",
    why: "", source: "Reuters", status: "REPORTED", kind: "sales", lon: -74, lat: 41,
  },
  {
    n: 11, region: "NORTH AMERICA", field: "SPACE", place: "VANDENBERG", chip: "27TH FLIGHT",
    headline: "SECOND FALCON 9 OF THE DAY",
    summary: "A Falcon 9 lifts a classified payload on its 27th flight.",
    why: "", source: "Space Launch Live", status: "CONFIRMED", kind: "rocket", lon: -121, lat: 35,
  },
  {
    n: 12, region: "EUROPE", field: "SPORT", place: "COMO", chip: "21:45 CET",
    headline: "JUVENTUS VISIT COMO",
    summary: "Juventus visit Como in the late Sunday kick-off.",
    why: "", source: "LiveScore", status: "CONFIRMED", kind: "football", lon: 19, lat: 48,
  },
  {
    n: 13, region: "EUROPE", field: "SPORT", place: "DORTMUND", chip: "18:30 CET",
    headline: "DORTMUND HOST LEVERKUSEN",
    summary: "Dortmund host Leverkusen in the late Bundesliga game.",
    why: "", source: "LiveScore", status: "CONFIRMED", kind: "football", lon: 12, lat: 53,
  },
];

// The "Also on Sunday" list: one line each, number, headline, source.
const ALSO: { n: number; headline: string; source: string }[] = [
  { n: 14, headline: "Deportivo La Coruna v Barcelona", source: "LiveScore" },
  { n: 15, headline: "Valencia v Osasuna", source: "LiveScore" },
  { n: 16, headline: "Celta Vigo v Villarreal", source: "LiveScore" },
  { n: 17, headline: "Real Sociedad v Sevilla", source: "LiveScore" },
  { n: 18, headline: "Sassuolo v Napoli", source: "LiveScore" },
  { n: 19, headline: "Roma v Monza", source: "LiveScore" },
  { n: 20, headline: "Udinese v Fiorentina", source: "LiveScore" },
  { n: 21, headline: "Freiburg v RB Leipzig", source: "LiveScore" },
  { n: 22, headline: "Hoffenheim v Augsburg", source: "LiveScore" },
  { n: 23, headline: "Lyon v Monaco", source: "LiveScore" },
  { n: 24, headline: "Auxerre v Marseille", source: "LiveScore" },
  { n: 25, headline: "Toulouse v Rennes", source: "LiveScore" },
  { n: 26, headline: "Brighton v Newcastle", source: "LiveScore" },
  { n: 27, headline: "Crystal Palace v Hull", source: "LiveScore" },
  { n: 28, headline: "Fulham v Bournemouth", source: "LiveScore" },
  { n: 29, headline: "Sunderland v Tottenham", source: "LiveScore" },
  { n: 30, headline: "Saints at Bengals", source: "NFL" },
  { n: 31, headline: "Giants at Colts", source: "NFL" },
  { n: 32, headline: "Jets at Dolphins", source: "NFL" },
  { n: 33, headline: "Falcons at Vikings", source: "NFL" },
  { n: 34, headline: "Titans at Jaguars", source: "NFL" },
  { n: 35, headline: "Ravens at Texans", source: "NFL" },
  { n: 36, headline: "Patriots at Chargers", source: "NFL" },
  { n: 37, headline: "Commanders at Cardinals", source: "NFL" },
  { n: 38, headline: "Lakers at Grizzlies, 15-3 v 14-5", source: "NBA" },
  { n: 39, headline: "Celtics at Spurs, 12-6 v 15-4", source: "NBA" },
  { n: 40, headline: "Heat at Cavaliers", source: "NBA" },
  { n: 41, headline: "Hawks at Knicks", source: "NBA" },
  { n: 42, headline: "Advent Sunday opens the season of hope", source: "National Catholic Reporter" },
];

const REGION_COLORS: Record<string, RGB> = {
  EUROPE: NAVY,
  "NORTH AMERICA": [0, 128, 128],
  "MIDDLE EAST": [178, 34, 34],
  GLOBAL: [48, 48, 48],
};

const UTC_ENTRIES: [string, string][] = [
  ["04:39", "USSF-380 LIFTS OFF"],
  ["08:00", "POLLS OPEN IN SPAIN"],
  ["13:00", "MOTOGP FINALE"],
  ["14:00", "DAVIS CUP FINAL"],
  ["15:47", "CYGNUS LIFTS OFF"],
  ["16:00", "QATAR GP STARTS"],
];

const NUMBERS: [string, string][] = [
  ["38.6M", "VOTERS CALLED IN SPAIN"],
  ["57", "LAPS AT LUSAIL"],
  ["11,000", "LB OF CARGO ON CYGNUS"],
  ["10", "NFL GAMES ON SUNDAY"],
  ["2", "FALCON 9 LAUNCHES IN ONE DAY"],
];

// ------------------------------------------------------------------ layout
const PAGE = 1024;
const M = 14; // page margin
const R = PAGE - M; // right edge of content

function drawHero(cv: Canvas, s: Story, x: number, y: number, w: number, h: number): void {
  cv.frame(x, y, w, h, INK, 1);
  // scene band
  const sh = 124;
  if (s.kind === "spain") sceneSpain(cv, x + 1, y + 1, w - 2, sh - 1);
  else if (s.kind === "f1") sceneF1(cv, x + 1, y + 1, w - 2, sh - 1);
  else sceneSpace(cv, x + 1, y + 1, w - 2, sh - 1);
  // badge, place label, stat chip over the scene
  badge(cv, x + 20, y + 20, String(s.n), NAVY);
  const plw = textWidth(s.place, 1) + 10;
  cv.rect(x + w - 6 - plw, y + 6, plw, 14, NAVY);
  drawText(cv, s.place, x + w - 6 - plw + 5, y + 10, 1, WHITE, "sans");
  const chw = textWidth(s.chip, 1) + 10;
  cv.rect(x + 8, y + sh - 22, chw, 16, RED);
  drawText(cv, s.chip, x + 13, y + sh - 18, 1, WHITE, "sans");
  // kicker + status tag
  const ty = y + sh + 8;
  drawText(cv, s.region + " · " + s.field, x + 8, ty, 1, [90, 80, 70], "sans");
  const tw = tag(cv, x + w - 8 - (textWidth(s.status, 1) + 10), ty - 2, s.status, INK, null);
  void tw;
  // headline, two lines, serif scale 3
  const hl = wrap(s.headline, w - 16, 3);
  let hy = ty + 13;
  for (const line of hl.slice(0, 2)) {
    drawText(cv, line, x + 8, hy, 3, INK, "serif");
    hy += 23;
  }
  // summary, two lines, sans scale 1
  const sl = wrap(s.summary, w - 16, 1);
  let sy = hy + 2;
  for (const line of sl.slice(0, 2)) {
    drawText(cv, line, x + 8, sy, 1, INK, "sans");
    sy += 8;
  }
  // why it matters, two lines, serif scale 1
  const wl = wrap("WHY IT MATTERS: " + s.why, w - 16, 1);
  let wy = sy + 2;
  for (const line of wl.slice(0, 2)) {
    drawText(cv, line, x + 8, wy, 1, INK, "serif");
    wy += 8;
  }
  // source line
  drawText(cv, "Source: " + s.source, x + 8, wy + 2, 1, [90, 80, 70], "sans");
}

function drawMedium(cv: Canvas, s: Story, x: number, y: number, w: number, h: number): void {
  cv.frame(x, y, w, h, INK, 1);
  const sh = 32;
  mediumStrip(cv, x + 1, y + 1, w - 2, sh - 1, s.kind);
  // place label and stat chip over the strip
  const plw = textWidth(s.place, 1) + 8;
  cv.rect(x + 4, y + 4, plw, 12, NAVY);
  drawText(cv, s.place, x + 8, y + 7, 1, WHITE, "sans");
  const chw = textWidth(s.chip, 1) + 8;
  cv.rect(x + w - 4 - chw, y + 4, chw, 12, RED);
  drawText(cv, s.chip, x + w - chw, y + 7, 1, WHITE, "sans");
  // kicker + status tag (short region form so the tag never collides)
  const regionShort = s.region === "NORTH AMERICA" ? "N. AMERICA" : s.region;
  const ty = y + sh + 6;
  drawText(cv, regionShort + " · " + s.field, x + 6, ty, 1, [90, 80, 70], "sans");
  tag(cv, x + w - 6 - (textWidth(s.status, 1) + 10), ty - 2, s.status, INK, null);
  // headline, two lines, serif scale 2
  const hl = wrap(s.headline, w - 12, 2);
  let hy = ty + 13;
  for (const line of hl.slice(0, 2)) {
    drawText(cv, line, x + 6, hy, 2, INK, "serif");
    hy += 15;
  }
  // summary, two lines, sans scale 1
  const sl = wrap(s.summary, w - 12, 1);
  let sy = hy + 2;
  for (const line of sl.slice(0, 2)) {
    drawText(cv, line, x + 6, sy, 1, INK, "sans");
    sy += 8;
  }
  // source line
  drawText(cv, "Source: " + s.source, x + 6, sy + 2, 1, [90, 80, 70], "sans");
  // bottom accent bar
  cv.rect(x + 1, y + h - 4, w - 2, 3, NAVY);
}

function main(): void {
  const cv = new Canvas(PAGE, PAGE, PAPER);
  cv.rect(0, 0, PAGE, PAGE, PAPER);
  cv.frame(8, 8, PAGE - 16, PAGE - 16, INK, 2);

  // ---- masthead line
  drawTextCentered(cv, "THE WORLD IN ONE DAY", PAGE / 2, 16, 2, INK, "sans");
  const counts = "42 STORIES · 4 REGIONS · 5 FIELDS · SUNDAY 29 NOV 2026";
  drawText(cv, counts, R - textWidth(counts, 1), 18, 1, [90, 80, 70], "sans");

  // ---- date headline
  drawTextCentered(cv, "Sunday 29 November 2026", PAGE / 2, 34, 5, INK, "serif");

  // ---- red subhead
  drawTextCentered(cv, "SPAIN VOTES · QATAR GP · CYGNUS LAUNCH · DAVIS CUP FINAL", PAGE / 2, 76, 2, RED, "serif");

  // ---- region chips
  const chips: [string, RGB][] = [
    ["EUROPE 24", NAVY],
    ["NORTH AMERICA 16", [0, 128, 128]],
    ["MIDDLE EAST 1", [178, 34, 34]],
    ["GLOBAL 1", [48, 48, 48]],
  ];
  let cw = 0;
  for (const c of chips) cw += textWidth(c[0], 2) + 18;
  cw += (chips.length - 1) * 12;
  let cx = Math.floor((PAGE - cw) / 2);
  for (const c of chips) {
    cx += chip(cv, cx, 92, c[0], c[1]);
    cx += 12;
  }

  // ---- UTC strip
  cv.rect(M, 120, R - M, 22, NAVY);
  drawText(cv, "THE DAY IN UTC", M + 10, 127, 1, WHITE, "sans");
  let ux = M + 10 + textWidth("THE DAY IN UTC", 1) + 18;
  for (const e of UTC_ENTRIES) {
    const ew = textWidth(e[0] + " " + e[1], 1);
    drawText(cv, e[0], ux, 127, 1, [255, 210, 90], "sans");
    drawText(cv, e[1], ux + textWidth(e[0] + " ", 1), 127, 1, [205, 215, 228], "sans");
    ux += ew + 16;
  }
  cv.hline(M, 146, R, INK, 1);

  // ---- heroes
  const hw = 326;
  const hx = [M, M + hw + 9, M + 2 * (hw + 9)];
  for (let i = 0; i < 3; i++) drawHero(cv, HEROES[i], hx[i], 150, hw, 240);
  cv.hline(M, 394, R, INK, 1);

  // ---- medium rows
  const mw = 192;
  const mx = [M, M + mw + 9, M + 2 * (mw + 9), M + 3 * (mw + 9), M + 4 * (mw + 9)];
  for (let i = 0; i < 5; i++) drawMedium(cv, MEDIUMS[i], mx[i], 398, mw, 116);
  for (let i = 0; i < 5; i++) drawMedium(cv, MEDIUMS[i + 5], mx[i], 520, mw, 116);
  cv.hline(M, 640, R, INK, 1);

  // ---- also on sunday
  drawText(cv, "ALSO ON SUNDAY - 29 MORE DATED STORIES", M, 646, 2, INK, "sans");
  for (let i = 0; i < ALSO.length; i++) {
    const a = ALSO[i];
    const col = i < 15 ? 0 : 1;
    const row = i < 15 ? i : i - 15;
    const ax = col === 0 ? M : M + 508;
    drawText(cv, a.n + ". " + a.headline + " - " + a.source, ax, 664 + row * 8, 1, INK, "sans");
  }
  cv.hline(M, 788, R, INK, 1);

  // ---- where it happened: map + numbers
  drawText(cv, "WHERE IT HAPPENED", M, 794, 2, INK, "sans");
  const mapX = M;
  const mapY = 812;
  const mapW = 640;
  const mapH = 140;
  drawMap(cv, mapX, mapY, mapW, mapH);
  // pins for the 13 numbered hero and medium stories
  const pinned = [...HEROES, ...MEDIUMS];
  for (const s of pinned) {
    const px = mapX + ((s.lon + 180) / 360) * mapW;
    const py = mapY + ((75 - s.lat) / 130) * mapH;
    const col = REGION_COLORS[s.region];
    cv.circle(Math.round(px), Math.round(py), 6, col);
    cv.ring(Math.round(px), Math.round(py), 6, WHITE, 1);
    const ns = String(s.n);
    const nw = textWidth(ns, 1);
    drawText(cv, ns, Math.round(px - nw / 2), Math.round(py - 3), 1, WHITE, "sans");
  }
  // legend
  const leg = "PINS ARE NUMBERED STORIES - COLOURS ARE REGIONS";
  drawText(cv, leg, M, 958, 1, INK, "sans");
  let lx = M + textWidth(leg, 1) + 14;
  const legItems: [string, RGB][] = [
    ["EUROPE", NAVY],
    ["N. AMERICA", [0, 128, 128]],
    ["M. EAST", [178, 34, 34]],
    ["GLOBAL", [48, 48, 48]],
  ];
  for (const li of legItems) {
    cv.rect(lx, 958, 8, 8, li[1]);
    drawText(cv, li[0], lx + 12, 958, 1, INK, "sans");
    lx += 12 + textWidth(li[0], 1) + 14;
  }

  // ---- numbers sidebar
  const nbX = 662;
  const nbY = 812;
  const nbW = 348;
  const nbH = 140;
  cv.rect(nbX, nbY, nbW, nbH, NAVY);
  drawText(cv, "THE DAY IN NUMBERS", nbX + 12, nbY + 8, 2, WHITE, "sans");
  for (let i = 0; i < NUMBERS.length; i++) {
    const ny = nbY + 30 + i * 21;
    drawText(cv, NUMBERS[i][0], nbX + 12, ny, 2, [255, 210, 90], "sans");
    drawText(cv, NUMBERS[i][1], nbX + 12 + textWidth(NUMBERS[i][0], 2) + 10, ny + 4, 1, [205, 215, 228], "sans");
  }

  // ---- footers
  cv.frame(M, 968, R - M, 22, INK, 1);
  drawText(cv, "DATE CHECK - Every story on this page happened, or was first reported, on Sunday 29 November 2026 in any time zone.", M + 6, 971, 1, INK, "sans");
  drawText(cv, "Stories from earlier days were left out on purpose, even when they were still in the news.", M + 6, 980, 1, [90, 80, 70], "sans");
  cv.frame(M, 994, R - M, 18, INK, 1);
  drawText(cv, "HOW SURE - OFFICIAL: the authority's own record. CONFIRMED: two or more independent outlets. REPORTED: one outlet. CLAIM: one side's account, attributed.", M + 6, 997, 1, INK, "sans");
  drawText(cv, "Sources: Reuters, GP Today, NASA Spaceflight, NDTV Sports, Crash, NFL, LiveScore, Space Launch Live, NBA, National Catholic Reporter.", M + 6, 1005, 1, [90, 80, 70], "sans");

  fs.mkdirSync("/output", { recursive: true });
  fs.writeFileSync("/output/entry.png", writePng(cv.w, cv.h, cv.buf));
}

main();
