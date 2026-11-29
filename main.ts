// Sum 29 leader-font broadsheet — core engine (my own code).
// Pixel buffer + embedded outline-font text + PNG encoder, Node stdlib only.
import * as fs from "node:fs";
import * as zlib from "node:zlib";

const W = 1024;
const H = 1024;
const buf = new Uint8Array(W * H * 3);

function rgb(r: number, g: number, b: number): number[] {
  return [r, g, b];
}

// ---- colours ----
const PAPER = rgb(247, 242, 231);
const INK = rgb(28, 28, 30);
const NAVY = rgb(22, 38, 74);
const RED = rgb(178, 44, 38);
const REDBRIGHT = rgb(192, 57, 43);
const GOLD = rgb(212, 175, 55);
const WHITE = rgb(255, 255, 255);
const GREY = rgb(117, 117, 117);
const SEA = rgb(196, 211, 218);
const LAND = rgb(238, 217, 189);
const LAND2 = rgb(235, 208, 198);
const SKY1 = rgb(188, 216, 234);
const SAND = rgb(232, 217, 168);
const NIGHT = rgb(16, 26, 54);

// ---- VLQ decode (mirrors the build-time encoder) ----
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64V: Record<string, number> = {};
for (let i = 0; i < B64.length; i++) B64V[B64[i]] = i;

function vlqDecode(s: string, pos: number): [number, number] {
  let v = 0;
  let shift = 0;
  while (true) {
    const c = B64V[s[pos++]];
    v |= (c & 31) << shift;
    if ((c & 32) === 0) break;
    shift += 5;
  }
  const n = (v & 1) !== 0 ? -((v >> 1) + 1) : v >> 1;
  return [n, pos];
}

type Pt = [number, number];
type Glyph = { adv: number; contours: Pt[][] };
const glyphCache = new Map<string, Glyph>();

function getGlyph(face: string, ch: string): Glyph | null {
  const key = face + "\u0000" + ch;
  const hit = glyphCache.get(key);
  if (hit) return hit;
  const f = (FACES as any)[face];
  if (!f) return null;
  const enc: string | undefined = f.glyphs[ch];
  if (enc === undefined) return null;
  const parts = enc.split(";");
  const advRes = vlqDecode(parts[0], 0);
  const adv = advRes[0];
  const contours: Pt[][] = [];
  for (let i = 1; i < parts.length; i++) {
    const s = parts[i];
    if (!s) continue;
    const pts: Pt[] = [];
    let pos = 0;
    let px = 0;
    let py = 0;
    while (pos < s.length) {
      const dx = vlqDecode(s, pos);
      pos = dx[1];
      const dy = vlqDecode(s, pos);
      pos = dy[1];
      px += dx[0];
      py += dy[0];
      pts.push([px, py]);
    }
    if (pts.length >= 3) contours.push(pts);
  }
  const g: Glyph = { adv, contours };
  glyphCache.set(key, g);
  return g;
}

function faceUpm(face: string): number {
  return (FACES as any)[face].upm;
}

function textWidth(face: string, size: number, text: string): number {
  const f = (FACES as any)[face];
  const scale = size / f.upm;
  let w = 0;
  for (const ch of text) {
    const g = getGlyph(face, ch);
    if (g) w += g.adv * scale;
    else w += size * 0.5;
  }
  return w;
}

function fitSize(face: string, size: number, text: string, maxW: number): number {
  let s = size;
  while (s > 6 && textWidth(face, s, text) > maxW) s -= 0.5;
  return s;
}

// ---- pixel primitives ----
function setPx(x: number, y: number, c: number[]): void {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 3;
  buf[i] = c[0];
  buf[i + 1] = c[1];
  buf[i + 2] = c[2];
}

function fillRect(x: number, y: number, w: number, h: number, c: number[]): void {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(W, Math.round(x + w));
  const y1 = Math.min(H, Math.round(y + h));
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) {
      const i = (yy * W + xx) * 3;
      buf[i] = c[0];
      buf[i + 1] = c[1];
      buf[i + 2] = c[2];
    }
  }
}

function hline(x: number, y: number, w: number, c: number[]): void {
  fillRect(x, y, w, 1, c);
}

function vline(x: number, y: number, h: number, c: number[]): void {
  fillRect(x, y, 1, h, c);
}

// Even-odd scanline fill for a polygon given in float pixel coords.
function fillPolyFloat(pts: Pt[], c: number[]): void {
  if (pts.length < 3) return;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(H - 1, Math.ceil(maxY));
  const n = pts.length;
  for (let y = y0; y <= y1; y++) {
    const yc = y + 0.5;
    const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      if ((a[1] <= yc && b[1] > yc) || (b[1] <= yc && a[1] > yc)) {
        const t = (yc - a[1]) / (b[1] - a[1]);
        xs.push(a[0] + t * (b[0] - a[0]));
      }
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.ceil(xs[k]));
      const xb = Math.min(W - 1, Math.floor(xs[k + 1]));
      for (let x = xa; x <= xb; x++) setPx(x, y, c);
    }
  }
}

function fillPoly(pts: Pt[], c: number[]): void {
  fillPolyFloat(pts, c);
}

function fillCircle(cx: number, cy: number, r: number, c: number[]): void {
  const y0 = Math.max(0, Math.floor(cy - r));
  const y1 = Math.min(H - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++) {
    const dy = y + 0.5 - cy;
    const dx = Math.sqrt(Math.max(0, r * r - dy * dy));
    const xa = Math.max(0, Math.ceil(cx - dx));
    const xb = Math.min(W - 1, Math.floor(cx + dx));
    for (let x = xa; x <= xb; x++) setPx(x, y, c);
  }
}

function ringCircle(cx: number, cy: number, r: number, w: number, c: number[]): void {
  const y0 = Math.max(0, Math.floor(cy - r - w));
  const y1 = Math.min(H - 1, Math.ceil(cy + r + w));
  for (let y = y0; y <= y1; y++) {
    const dy = y + 0.5 - cy;
    for (let x = Math.max(0, Math.floor(cx - r - w)); x <= Math.min(W - 1, Math.ceil(cx + r + w)); x++) {
      const d = Math.sqrt((x + 0.5 - cx) * (x + 0.5 - cx) + dy * dy);
      if (d >= r - w / 2 && d <= r + w / 2) setPx(x, y, c);
    }
  }
}

function drawLine(x0: number, y0: number, x1: number, y1: number, w: number, c: number[]): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len < 0.5) {
    fillCircle(x0, y0, w / 2, c);
    return;
  }
  const nx = (-dy / len) * (w / 2);
  const ny = (dx / len) * (w / 2);
  fillPolyFloat(
    [
      [x0 + nx, y0 + ny],
      [x1 + nx, y1 + ny],
      [x1 - nx, y1 - ny],
      [x0 - nx, y0 - ny],
    ],
    c
  );
}

// ---- text ----
// Even-odd scanline fill for a set of contours together (so counter
// holes in glyphs like o, 0, 8, a, e stay hollow).
function fillContours(contours: Pt[][], c: number[]): void {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pts of contours) {
    for (const p of pts) {
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
  }
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(H - 1, Math.ceil(maxY));
  for (let y = y0; y <= y1; y++) {
    const yc = y + 0.5;
    const xs: number[] = [];
    for (const pts of contours) {
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % n];
        if ((a[1] <= yc && b[1] > yc) || (b[1] <= yc && a[1] > yc)) {
          const t = (yc - a[1]) / (b[1] - a[1]);
          xs.push(a[0] + t * (b[0] - a[0]));
        }
      }
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.ceil(xs[k]));
      const xb = Math.min(W - 1, Math.floor(xs[k + 1]));
      for (let x = xa; x <= xb; x++) setPx(x, y, c);
    }
  }
}

function drawGlyph(face: string, ch: string, size: number, x0: number, baseline: number, c: number[]): void {
  const g = getGlyph(face, ch);
  if (!g) return;
  const scale = size / faceUpm(face);
  const contours: Pt[][] = g.contours.map((contour) =>
    contour.map((p) => [x0 + p[0] * scale, baseline - p[1] * scale] as Pt)
  );
  fillContours(contours, c);
}

function drawText(
  face: string,
  size: number,
  x: number,
  baseline: number,
  text: string,
  c: number[],
  align: string = "left"
): void {
  const w = textWidth(face, size, text);
  let x0 = x;
  if (align === "center") x0 = x - w / 2;
  else if (align === "right") x0 = x - w;
  const f = (FACES as any)[face];
  const scale = size / f.upm;
  for (const ch of text) {
    const g = getGlyph(face, ch);
    if (g) {
      drawGlyph(face, ch, size, x0, baseline, c);
      x0 += g.adv * scale;
    } else {
      x0 += size * 0.5;
    }
  }
}

function wrapText(face: string, size: number, text: string, maxW: number): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const word of words) {
    const trial = cur === "" ? word : cur + " " + word;
    if (textWidth(face, size, trial) <= maxW || cur === "") {
      cur = trial;
    } else {
      lines.push(cur);
      cur = word;
    }
  }
  if (cur !== "") lines.push(cur);
  // split any overlong line by characters
  const out: string[] = [];
  for (const line of lines) {
    if (textWidth(face, size, line) <= maxW) {
      out.push(line);
      continue;
    }
    let part = "";
    for (const ch of line) {
      if (textWidth(face, size, part + ch) <= maxW) part += ch;
      else {
        out.push(part);
        part = ch;
      }
    }
    if (part !== "") out.push(part);
  }
  return out;
}

// ---- PNG encoder ----
const CRC_TABLE: number[] = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t.push(c >>> 0);
  }
  return t;
})();

function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

function writePng(path: string): void {
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0;
    raw.set(buf.subarray(y * W * 3, (y + 1) * W * 3), y * (1 + W * 3) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = zlib.deflateSync(raw, { level: 9 });
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  fs.mkdirSync("/output", { recursive: true });
  fs.writeFileSync(path, png);
}

// Embedded font outlines (Liberation Serif + Sans) follow, generated at build time from the system TTFs.
const FACES = {"serif":{"upm":2048,"asc":1825,"desc":-443,"cap":1341,"glyphs":{" ":"ggB","!":"0qB;6c4FHzBZ5BrB9B7BlCZAtCA1BK5Ba/BuBhC+BAYAqCI2Ba6BsB+B+BkCaAsCA2BH6BZ+BrBkC9BAZArC;uO6zC0NA7Dv7B7FA","\"":"o0B;ggB6zCqMA7DhezEA;+H6zCqMA7DhezEA","#":"ggC;29B4gBArGnQA7EravGA8EsarTA5EraxGA8Esa3KAAsGgMA0DmTzPAAuG4QA4EuZwGA1EtZqTA4EuZwGA3EtZoKAAtGrLAxDlT;8U4gBqTAyDmTpTA","$":"ggC;ienB5DI5EQ3Fe3GmBbMxCmBAgUkEAkC9LwBrB0C1B4D9B8EjCMAgBB4BDuCDAsjBhH2CrG6CJIbWvBkBhCyBFKVchByBvBkCDMJmBRgCZ4CAgBA8Ca0EsCgFgEmF0FyFWCgCGqDI0EMAiIkFAA9HyJb0J5BAtRhEA5BoKpBe/BiB1CkBtDoBdC9CGA5d+FjCiFrC6EpD0ElEuEjFAPAxBAzCA1DZzFxC9FlEnG7FxGVBlCDxDH/ELA3IjFA;uxB0ULiDjBoD9BwDzC2DPGxBSxCgBxDsBAjhBuDgByD8ByD4C2D2DAOAsBAoCAkD;kR2iCUhE6B5EKHcVuBlBgC1BMDiBP8BXyChBA2bjDXnDvBnDnCpD9CAJAfAxBAnC","%":"0qD;wbnB7GAo7Bs2C+GA;itBm+BJtFf3ExB/DpCnD7CxCxD5BlEhB5EL/EYhFmC/E4D/EmFAWAkCAyDAgFKsFe2E0B+DoCmD8CwCwD6BkEiB6EMgFXiFjCiFzDkF/EAVAlCAxDA/E;qjBm+BJ2Ef0EzByEnCuELAhBA3BAvCA1CPzCxBxCzCvCzDATA7BAjDArEK/Ee5EyBxEmCpEKAgBA2BAsCA6CS4C2B2C4C0C+DAUA6BAiDAoE;omD0VJtFf3ExB/DnCpD9CxCvD5BlEhB5ELhFY/EmC/E4DhFmFAWAmCAyDAgFU0F+B2FkD4FuE8FUA+BAoDAyEAgFVgFlCiFxDkFhFAVAlCAxDA/E;y8C0VJ2Ef0EzByEnCuELAhBA3BAvCA1CPzCxBxCzCvCzDATA7BAjDArEK/Ee5EyBxEmCpEKAgBA2BAsCA6CS4C2B2C4C0C+DAUA6BAiDAoE","&":"yjD;69B2jCHxCZ7CpBjD5BtDPJrBhBtC1BpDrCRH1BT3CjB9DvBsa/X2CiG+B6FoBwFSqF7I2BAqDycAApD1I1BxC9H7CnHlDvGxD7FoO/MqKxBApDvVA1K2J3D7C1E3CzF1CzGzCPAzBAzCA1DA3HY3HoC5H6D3HoFAWAmCAyDAgFImDcyDsB8DgCmEQMuBmBuC+BsD2CQG0BUyCgB2DsBjE2E9CgF5BoFRwFYwEoCwE4D0EoF0EWAkCAyDAgFAwFRyF1B0F3C2F7DARAxBA1CA3D;0lBkEwGUiG4ByFgDgFmElfycnD5BjD1ChDxD/CrEANAnBAlCA/CWxE+B1EqD3E0E5EUA8BAiDAsEA;kbkkCU9E4BvEiDlEmE5D8F4CwF6DGMQmBa+BmB4CAKAaAwBAgCF6CPuCdiClB2BzBqB9BepCS1CGnDLjDjB/C7B9CzCALAjBA7BAzC","'":"iX;sF6zCqMA7DhezEA","(":"0qB;2R8eIpIa1IsBjJ+BtJEFOTYhBgBtBsB7ByBnC+B1CmCjDOHqBXoCpBiD3BAnFpG8DtG+E1GiG7GoHDKJgBP0BVqCdgDjB0DpBoExB+EAeA6CA0EAyGM6HoByIgCsJ8CiKGIWWiBoByB2B+BmCsC0C6CmDoD0DYOsCoB8DiCwF8CAnF7D3CjE9DlEjFtEnGBJFZJtBP/BRxCXjDZ3DfnEAHAXApBA5BAnCA5CArDA5D",")":"0qB;kEnbAoF2D0C+D4DoE+EyEiGCKGcMwBOkCU4CYqDe+DgBwEAIAYAoBA6BAoCA6CAoDA6DHqIZyIpB4I5BgJDGNWViBfwBnB+BxBqC5B6CjCmDPIrBatCsBpD+BAoFqG7DyG/E0GhG8GlHEJIfSzBWpCe9CiBxDsBnEwB9EAdA5CAzEAvGL5HnBzI/BrJ7CjKFHVVhBnBxB1B9BlCrCzC5ClDnDzDXNrCnB7DhCvF9C","*":"ggC;oGyiCgE+I2TjM1CuU4JA9CtU6T8LgE5I3UjG4UhG/D5I5T4L+CpU3JA2CwU1TlM/D+IwUmG","+":"moC;qnBqnBAzatGAA0avaAAsGwaAA0auGAAza0aAArG",",":"ggB;+XiDTtE7B7EhDnFrExFRF1BP7CZ/DjBA6E6EgCuDsCiC8CWoDPuBrB6BRK3Bc7BmBpBuBZ2BH8BI2Ba4BqB4B8B4BaAwCAiCLmChBoC5BuCvCAHAZArBA9B","-":"0qB;4EsZAyJohBAAxJ",".":"ggB;yX4FHzBZ5BrB9B7BlCZAtCA1BK5Ba/BuBhC+BAYAqCI2Ba6BsB+B+BkCaAsCA2BH6BZ+BrBkC9BAZArC","/":"yjB;oGnBnGAud01CkGA","0":"ggC;k7BoqBNlKpB5IjCvH/CjG7D3E3ErDxFhCtGVpDMpDgBrD4BpDuCrDkDpD6DrDyErDmFAKAgBA2BAqCAgDA0DAqEAgFcwKwC0KoE6K8F+KcAyCAqEAgGAqDJqDhBsD1BsDrCsDhDsD3DuDtEuDjFAJAfAzBApCA/CAzDAnEA9E;0vBoqBP+JrByJtCsJpDgJPAzBAxCA1DA/BH/BZ9BpB9B5B7BrC7B7C5BrD5B9DAJAfA1BAnCA/CAzDApEA9EOrKsB7JoCtJmD7IQAwBAwCAwDAiCKiCagCuBgCgCgCyCgCkD+B2D+BoEAKAeA0BAoCA6CAwDAmEA4E","1":"ggC;mnBgFkR1BApDhtBAAqDmR2BAskC9QhGAqDuY8NoDA","2":"ggC;+4BApzBAAmJ0LyKgLsK2KyLKaasCuBiEgC0FAQAyBA0CA0DNiEtBmEnCkEnDoEPAzBAxCA1DA7BDrCJ5CRnDZVL/BjBlCnKjEAAkQwFmBgFa0EQmEG8GV8GlC+GxD8G/EATA/BAnDAxEJ5DhBxE1BlFrC7FFFPRbfnBpBxB3B9BjCpCvCzC7CFFTPfbtBlB5BxBnC9BzCnChDxC3F/EhGtFkrBA","3":"ggC;g7B6Wf3F7C9F7EhG3GpGbA1CAtEAlGAxLW9KgCV0RkEA6C3L0BXuCZoDbiEdeA+CA8ES6E2B6E6C2E+DAWA+BAqDAyERkExBmE3CoE3DoERA1BE7CE9DG9IQAkF+ISwDWwDyBuD0CsDwDAQAwBAyCAyDNmErBiEpCgElD8DPAvBAvCAvDA7BDtCJ7CRrDZVLhCjBlCnKjEAAkQ8GwBqImBIAcAsBA+BAqGJuFf0ExB6DnC+C9CiCxDoBlEO5ETtE3B1E/C5ElEhFRBzBH3CL5DR0FnB0FrCuFvDuFzEARA3BA9CAhE","4":"ggC;0yBuSAtS3KAAuSrlBAAqI+oBw5BmHAA74BsLAA9I;8nBylCJA/dlqBqeA","5":"ggC;qegxBoHXmHnCkH1DkHlFAXApCA5DApFdrG9CvG3ExG3G3GbA1CAvEAnGAnLW9JgCV0RkEA6C3L2BXqCZ8CbyDdcA0CA8ES8E4B4E+C2EiEAWAiCAwDA6EH8DX+DnB+D3B+DRIzBW3CmB5D0BNAtBAnCAnDAzFLvFjB/FAAypBwqBAAxJ7kBAA3agHkBuHM","6":"ggC;m8BgaZzGvC3GjE7G3F/GXArCA7DAtFAxDMxDgBxD4BzDsC1DkDzD4D1DwE3DkFAKAgBAyBAoCA+CAyDAmEA6EQkHwB8HuC2IuDuJIGUOkBayBkBgCuBuC4B8CkCqDsCSA4BA+CAiEAkJRiJzBAtOjEAlCyIpBU/BUxCYlDaVAjCApCHpCbrCrBrC9BtCvCvC/CvCzDvCjEAHBZApBB7BBrCD9CBtDD/DkFsCiF2BkFgBkFKyFX0FrC4F7D4FtFAXAlCA1DAjF;qiB2D4DU0D6BwDiDuDqEAWAkCAyDA+ELiFnB8E/B6E5C0ENApBAlCAhDA5IZrJpCSvJyBrJ4CpJ4DlJSA0BA2CA6DA","7":"ggC;yMggCjEAA6T8zBAA5ErlB/uChIA2kBoqC5kBA","8":"ggC;y4Bs/BNzDnB9DhCnE9CzELFhBN3BZvChB0D7B2D7C4D/D8DhFAPAvBAvCAvDZ9FxC9FjE/F7F/FbAzCAtEAlGAnGMtFkBzE8B3D0C9CqDhCkEnB6EN0FQqEwB2EwC+EwDqFOGoBOkCagDkB5C2B/CyCjDuDpDqEAOAqBAkCAiDaoFsCsF+DwFyF0FYAoCA4DAoFA8FViGjCmGxDqG9EATA/BAnDAxE;8vB0WP+EtB6EtC2EtDyEPAzBAzCA1DAhER9DxB5D1C1D3DATA/BAnDAxEOjFuB7EoCzEoDpEQAwBAyCAyDAkESkE0BgE2CgE6DAUA+BAmDAwE;qtBs/BNoEnBoEjCkE9CkENAnBAjCA/CApDPnDvBnDtCnDtDARA1BA3CA7DMnEmBjE+B/D4C7DOAoBAkCAgDAwDQsDuBsDsCqDsDASAyBA2CA4D","9":"ggC;kEo6BcsG0CyGuE2GmG8GaAuCAgEA0FAyDJyDfwDxBuDnCuD9CsDxDsDlEsD5EALAfA3BArCAjDA3DAvEAjFHpFZpFrBrF5BrFtCtF9CvFvDvF/DxFfA7CA7EA3GA3JQ9I0BAwOiEAmC/IqBP8BRwCViDVcAyCAwCIyCcyCsByC8B0CwC0CgD0CyD2CkEAICaAqBC8BEuCC+CEuDEgE3EpC5E1B7Ef7EJzFa7FwC/FkEnG4FAYAmCA2DAmF;of4vC1DJjDhB1C1BnCrC1BhDlB3DXrEHjFQ3EsB1EsC1EoDxEQAwBAuCAuDAkIakIwCPwJrBsJrCmJpDiJPAzBAzCA1DA",":":"yjB;mZ4FHzBZ5BrB9B7BlCZArCA1BK5Ba/BuBhC+BAYAqCI2Bc6BqB+B+BkCaAsCA0BH6BZ+BrBkC7BAZAtC;mZw0BH1BZ5BrB9B9BjCZApCA1BI5Ba9BsBjC+BAaAsCI0Ba6BsB+B8BmCaAuCA2BJ4BZgCtBiC9BAXApC",";":"yjB;mZw0BH1BZ5BrB9B9BjCZApCA1BI5Ba9BsBjC+BAaAsCI0Ba6BsB+B8BmCaAuCA2BJ4BZgCtBiC9BAXApC;4ZiDTtE7B7EhDnFrExFRF3BP7CZ/DjBA6E6EgCwDsCiC8CWoDPwBvB6BRK1Ba7BmBpBuBZ0BH+BI2Ba4BsB4B8B4BaAuCAiCLmChBqC3BuCvCAHAbArBA9B","<":"moC;sG+oBAkDy7BqdAtGxyBtYyyBtYAtG","=":"moC;+hC8gBArGx7BAAsG;+hCw6BArGx7BAAsG",">":"moC;wG0LAuGyyBuYxyBuYAuGy7BpdAjD","?":"64B;wb8V/EAzB8U+I6B2CgByCgCyC+CuC8DAQA0BAyCA2DNwEnBoEhCkE7C8DPAxBAzCA1DAxGXxFpClCnKjEAA8PyJgC8IWmGJsFfyE1B4DpC8C/CiCzDoBpEO/ETnF7BvFlD3FrEhGTD3BLhDTlEbxDZ;khB4FHzBZ5BrB9B7BlCZArCA1BK5Ba/BuBhC+BAYAqCI2Ba6BsB+B+BkCaAsCA0BH6BZ+BrBkC7BAZAtC","@":"81D;k7CvL/ErDjGnDnHlDrI/CTA/BAlDAxEAvHYrImCrJ2DnKmFFKRiBb0BpBsCzBgD/B4DrCqE3CiFAcAwCAqEA+FI0EY+EmBqF4B0FmCgG2CqGmD2G2DgHOIqBYkCoBiD4B8DqC4E4C0FqDwG4DIAaAqBA6BAsCA+CAuDA+DAqFJqFduFxBuFlCyF7C0FtD0FjE4F1EAJAZAtBA9BAxCAjDA1DAnEXvGnCzH5D5IpF7JJFfTxBdnCtB9C3BxDlClExC5E9CVAjCAvDA7EA3BGpBUXgBHsBEwDMqEhD3CzD1CpE5C9E3CHAZApBA5BAnCOrCoBrCkCtCgDAMAiBA4BAwCIkEWgFmB6F2B2GOWqBiCkCuDiD6EUQgCuBoDsCyEsDUG8BQkDcsEoBQAwBAyCAyDAoCAsFLjHjhBHrBLhCLzCNnDALAlBSjC4B3BSA4BA+DUwE+BkFmD2FuEEKKaSuBY+BgByCmBkDuB2D0BoEAUA4BAiDAmEJ+DbiExBiEjCkE3CmEpDoE/DoExEsEHAZArBA7BArCA9CAvDA/DA3DHhETpEjBzExB7E/BjFtCtF7C1FpDFNTnBhBhCvB9C7B5DpCxE3CtFjDpGAHAXApBA3BApCA5CApDA5DUvG6BrHgDnIoEhJKFaPuBZgClB0CvBkD5B4DlCqEvCaAqCA+DAuFAgFK6Fc0GwBsHkCQMyBkB0C6B0D0C;mnCuyBhDInELxEf9E3BpFtCDHJXPpBV5BdpCjB5CpBrDxB7DARA3BA9CAhEKhEe9CyB3BmCRkCI6CYwDmBoE2BIGWUmBgB2BuB","A":"u8C;6cqDApDxbAAqDwJ2BycwvC8LA2dvvC0K1BApDtjBAAqDoL2BpImY/gBAtIlY;oqBwrCrO1oBmdA","B":"s1C;87Bw/BT6D3B2DhD0DlEyDVA/BArDA3EA9MAA1f2NAgFQgFwB8EwC6EwDASA2BA6CA+D;miC8XXsElCoE1DoEjFkEZAtCA/DA1FA/OAAnjB8IHwJDqFSsF2BqF8CqF+DAUA4BAgDAmE;2DAAqD4K2BA8pC3K0BAqDqmBA8HR4H5B0H9CuHjEATA9BAlDAvER7D1BnE7CzE9D/EPDxBJxCRxDX4FlB6FtCgGxDkG5EAPAzBAzCA3DH/CZhDpBhD5B/CpCjD7ChDrDhD9DjDfA/CA/EA/GA3aM","C":"s1C;swBnBjFMlFgBpF4BrFuCrFkDvF6DzFwEzFmFAKAeAyBAmCA6CAuDAiEA2EKuFiBuF2BuFuCuFiDwF4DwFuEwFkFyFKAiBA0BAsCAgDA4DAqEAiFAyNZwOrCMpSjEA7B8KzCsBxDsBtEuBpFuBLAjBA7BAzCA/DJ9Db9DtB7DjC5DzC5DnD3D5D1DtEAJAdAxBAjCA5CArDAhEAzEelJ+CpJ6EtJ4GxJeA4CA0EAuGA8DG0EWoFiBgGwBIGWSkBc0BoBqCwMiEAL1T/G3BnHlBxHX3HH","D":"u8C;oqCwqBJsEbuEvBuEhCuEzCwEnDwE7DwEtEwEHAbArBA7BAvCA/CAxDAjEAnLAApoCmIL0JD6DK6Da6DuB4D+B2DyC4DkD2D2D0DoEAKAcAwBAiCA2CAoDA8DAuE;4pB6zC6FJ4Ff2FzB4FnC2F7C0FxD0FlE0F7EAJAfAzBAnCA9CAxDAlEA7EJnFhBpF1BnFpCpFhDrF1DrFrErFhFrFJAfA1BArCA/CA1DArEA/EA7dI3KAAqD4K2BA8pC3K0BAqD","E":"muC;2DqD4K2BA8pC3K0BAqD8+BAAhUjEA/ByN7DM1EKtFEnGC1NAA3gB0WA+BgKgEAA3Z/DA9BkKzWAAliBwQAsHCgGGyEKmDOyDwPkEAlBjW9iCA","F":"mnC;wa0lBAzgB+N1BApD9jBAAqD+J2BA8pC3K0BAqD8+BAAhUjEA/ByN7DM1EKtFEnGC1NAA9iB2YA+BgK6DAA3Z5DA9BkK","G":"u8C;owCsEjEnBnFrBlGtBpHxBRA1BA5CA9DAjFMlFgBpF4BrFsCrFkDvF4DzFwEzFkFAKAeAyBAoCA6CAwDAiEA4EMwFgBwF4BwFsCuFkDwF6DuFuEwFmFuFKAgBA2BAqCAgDA2DAqEAgFAgPduO5CA/RlEA1BsKzCyBzDyBxE0BxF0BNAnBAhCA9CA/DJ9Db7DvB7DhC7D1C3DpD3D7D3DtEAJAdAvBAlCA3CArDA9DAzEenJ8CpJ4EtJ2GvJeA6CA0EAyGAgDG6DOyEasFiBYOoCqBA6X3K0BAsD+eAArDlIzB","H":"u8C;2DAAqD4K2BA8pC3K0BAqDyhBAApD3KzBA9gBunBAA+gB3K0BAqDwhBAApD3KzBA7pC4K1BApDvhBAAqD4K2BAqjBtnBAApjB4K1BApD","I":"0qB;sbgF4K1BApDvhBAAqD4K2BA8pC3K0BAqDwhBAApD3KzB","J":"6xB;0Z8uC3K0BAqDogBAApDvJzBA7zBJtEd/EzBvFnC/FTN/BrBnDpCxElDLAnBA/BA5CAnHQ1FsBAoPkEA8B1IgCvByDxBUAgCA6DY4CoC0B2DSmF","K":"u8C;y0C6zCApD1JzBzc/b6jB7tBiJ1BApDvUA5gBsqBpLhJApcgM1BApD5iBAAqD4K2BA8pC3K0BAqDyhBAApD3KzBAvnBkoBwnBpI0BAqD","L":"muC;unBwwC9MzBAvpCwQAmGCsFIuEMyDS8DuRiEAjBhY1hCAAqD4K2BA8pC3K0BAqD4jBA","M":"6xD;81BAlCA1eioCAhjCoL1BApDxcAAqD4K2BA8pC3K0BAqDsZAob3/B4d4/BgYAApD3KzBA7pC4K1BApD/hBAAqDoL2BAijC","N":"u8C;moC8uCnL0BAqDycAApD3KzBA7uChGA1zBsrCArmCoL1BApDxcAAqD4K2BA8pC3K0BAqDsZAkrBh+B","O":"u8C;qSgqBa9JyC3JmEtJ+FlJcA2CAwEAqGAyDKyDawDuBwDgCwDwCuDkDuD2DuDoEAKAeAyBAoCA6CAwDAiEA4Eb8JvC0JnEoJ9FgJbA1CAvEApGAxDHzDbvDrBvD9BvDvCrD/CtDzDrDjEAJAdAxBAlCA5CAvDAhEA1E;oFgqBUgK+B2ImDsHwEgG4F2EgHqDqIgC0JWiFJkFhBiF1BkFrCkFhDmF1DkFtEmFhFAJAfAzBApCA/CAzDAnEA9EJrFfrFzBrFpCrF9CtFzDtFnEtF9EtFJAdAxBAlCA5CAtDAhEA1EA/EKhFiBhF2BhFsCjFiDlF4DlFuEnFkFAKAgBA2BAsCAgDA2DAsEAgF","P":"mnC;01Bg7BTiF3B8EhD4ElEwEVAlCAvDA/EAjGAA1nBwGAoFUmF4BkFiDiFmEAWAiCAsDA4E;wa8gBA7bqN1BApDpjBAAqD+J2BA8pC3K0BAqD0fAmHLoGlBqF9BqE1CsDtDsCnEuB/EQ5FfvG7CvG7EzG5GzGdA1CAxEArGA","Q":"u8C;qS8pBa9JyC1JmEtJ+FjJcA2CAwEAqGAyDIyDcwDsBwD+BwDyCuDiDuD0DuDmEAKAeA0BAmCA8CAwDAkEA4Eb+JxC0JnEqJ/FgJbA1CAtEAnGAxDHxDbxDrBvD9BtDvCtDhDtDzDrDlEAJAdAxBAlCA5CAvDAhEA1E;oF8pBUiK+B2ImDsHwEgG4F4EgHqDqIgC0JWiFJiFhBiF1BkFrCkFhDmF1DmFtEmFhFAJAfA1BApCA9CA1DApEA9ELpHf1G3B/FtCpFjDzE5D9DvEpDlFzCkD7DiGzGmHjGeA6CAkFIAjEjBL9BP3CVxDXXAlCAhFYnGmCNMpBoBlCgChD6CPUxBgCxCmDxDyEnFH/EKhFiBjF2BhFuCjFiDlF4DlFwElFkFAKAgBA2BAqCA+CA2DAqEA+E","R":"s1C;wa4kBA3f2M1BApD1iBAAqD+J2BA8pC3K0BAqDmkBA6HV4H/B0HpDyHzEAXAlCA1DAjFRtE1B7E7CrF/D7FPDvBPxCVvDhB2WvhBiJ1BApDhUAxX4kB;m6By8BR2E3BwE9CqEhEkEXAlCAzDAjFA1KAA5jBiLAwFQoFyBiF0C6E0DAUA6BAkDAqE","S":"mnC;2IyWiEAmCpL2BxB8C3BgE/BiFjCKAiBA2BAuCAuESyE2B4E4C6E+DAQAwBAuCAuDHqCVyClB0C1B8CLIlBY9BqB1C4BPGvBQtCctDoBPGxBSzCczDoBPItBUvCkBtDwBLKlBiB9B0B1CsCHQVwBlBuC1BwDAMAiBA6BAyCeiF6CqF2EsFyG0FaAwCAmEA6FAyKVuL/BAtRhEAlCoKrDgC3DwBjEavEKnENrEnBxEjCzE/CALAjBA7BAzCIjCWnCmBtC2BzCMHmBV+BlB2C1BQFwBPuCbwDlBQFyBR0Cb0DpBQHwBVuCjBwDzBMLmBhB+B3B2CvCIPWxBmBxC2BxDALAjBA7BAzCdjG5CpGzEtGvGxGbAzCArEAjGA5DE1EQvFWrGiBJEfM1BWpCc","T":"muC;2TAAqDqN2BAupClDApHB/FH3ELxDR1BhNlEAA2T4pCAA1TnEA1BiNzBI9CIpEKzFKPArBArCAnDAhDAAppCqN1BApD","U":"u8C;uoC8uCnL0BAqDycAApD3KzBAhyBH3DZ3DnB5D5B3DrC3D5C3DrD3D7D3DfA9CA9EA7GApIerI6CnI4EpIyGAcAyCAqEAiGAozB3K0BAqDwhBAApD3KzBApyBMrFgBzE4B7DuCnDkDvC6D3BwEhBmFLiGWkGmCoGwDsGgFAWAkCAwDA8E","V":"u8C;g7C6zCApDlJzB1hB5wClDAhiB6wCtJ0BAqD8hBAApDnLzBsZ19BqZ29B/K0BAqD","W":"64D;81C9BpDA3V45BpW35BpDA3b6wCpH0BAqDggBAApDpMzB+Th7ByWk6B6CA4Vj6BgTi7BhN0BAqD4bAApDpHzB","X":"u8C;6TgFsK1BApDrbAAqDoJ2Bwc8lBpYgkBtJ0BAqDyiBAApDzKzBsR7ZuT8ZrK0BAqDubAApDnJzBxXrf6cvqBwJ1BApDxiBAAqD0K2B/VwgB","Y":"u8C;s0BghBA/bqN1BApD1mBAAqDqN2BA0btdouBtJ0BAqDujBAApDnLzBiY1mB8W2mBzK0BAqDobAApDlJzB","Z":"muC;kG8FgvByoCzPAjHB7FH3ELvDR9BlNpEAA6Ti5BAArFpvBlpCkSAkECiFKgGMgHUYGqCQ2DgQsEA1BpXr/BA","[":"0qB;wJjRA+pDwcAA9CxSxCA9+CySxCA9C","\\":"yjB;As0CkGAudz1CnGA","]":"0qB;0EjRA+CySyCA++CxSyCA+CwcAA9pD","^":"i8B;yc6zCiDA4av7BtGA7VyyB7VxyBrGA","_":"ggC;fvQAsGgiCAArG","`":"0qB;yd+lCjW4QAqCqNAoM/QAhC","a":"64B;idi8B4EP4EtB0EvCyEtDAPAxBAvCAxDA1nBqHxBA5CjQAlB8F5DjDpEnC3EpBpFNvDIhDczCqBjC+BzBuClBiDVwDHkEKiDaoDuBwDgC4DUI8BYkDqBsE4BSA6BC+CCmEC6IIAmJHgDbgDrB+C9B8CJAbAtBA/BA/FXtFlCjCpHvDAA6MwJ0BqIS;slB+dlIHhEP1DlBtD9BjDxCANApBAjCA/CS5E2BtD4ChC+DV4EQ2FuBYMsCkB","b":"ggC;8vBgfP4FvB2FvC2FvD0FPAzBAxCA1DAxEJrGfNFlBRAxuB4FX6GHoEckEwCiEoE+D8FAaAyCAkEA8F;yIw0CxIwBA6C+SAA/UAhCB3CDtDFjEqDkC4DyBkEcyEKiGdkG1CoGxEsGrGAdA3CAzEAtGb9HzChItEhIjGlIZAvCAlEA5FAlDEhEQhFW/FiBJEbMxBSjCc","c":"64B;80ByD/BjB/ClB9DnB7EnBLAhBA3BAtCA1GQ5FuB7EuChEsDjDsElCsFrBqGNoHeuH2CwHyE4HsG6HcAwCAoEA+FA6IP0JtBArQtDA1CsK1FmC3GY9DLrDlB7C/BrC5C5BxDpBrEZlFH/FUvG+BnGmDhGuE3FWAgCAqDA2EAwIQsHyB","d":"ggC;mtBsE1DtC/D5BnEfxELzFQ7EsBlEsCrDoDzCoE7BmFjBiGLiHc4HwC6HqE+H+FgIaAwCAkEA6FA6GL8GhBFuBDmCBgDA4DAoP7JwBA6CoUAAt0CoHxBA5CvQA;8P6cQ9FwB7FwC7FwD7FQAyBAyCA0DA2GUgG6BAuuB9Fa3GI5DNpDlB3ChCpC7C3B3DpBvEXrFHlG","e":"64B;oQydAjBe7I8CpJQJwBduCxBwDlCMAoBAgCA6CAiCC4CGyDMoEQYGoCQAvD9Bf7ClB5DnB1ErBJAhBAzBArCA3Ge1G4CxG0ErGuGAIAYAqBA4BAqCA6CAqDA6Da2HuC0HgE0H0FyHYAoCA2DAoFAqFLyEnB8D/BmD5CuCxD4BtEiBlFM/FAjF;6dq3BnDVrD9BrDpDtDxEATA9BAlDAvEkZALwFhBqF5BiFvC8ELAjBA5BAzCA","f":"0qB;iOw1BjKAAiDkKuCAkEUyG+B2GoD6GwE+GSA4BA+CAiEA0EJqEbA5MhDA5C2HrCgB3CK9BN5BpB3BlC1BhDATA3BAhDAlEA3J0PAAnFzPAAzwB2MhCA5C3fAA6C2IiC","g":"ggC;s2BmoBXhFnCjF5DjFpFlFVAlCAvDA/EA9EIxEW9DlIMRcVuBZgCbcAwCAsRA4EP2ExB0ExC0EzDANArBAnCAlDNvDrB7DpCnElD1EbJzCftE1BlGpCTA7BAlDArEAhGOhGuBlGoCnGoDAOAoBAkCAgDI8BcmCsB2CgCgDMIkBa8BsB0C8B7Bc/BuBlCiCrCyCAaAwC8JkLpE8CjDgE5BiFToGY8EqC+E6DkFqFmFYAkCA2DAiFAuBBkCF2CHqDNQDuBP6N+GmC1C1I/I6BzCqBlDa1DIpE;6zB9HH6BZ8BrB8B9BgCHAbArBA9BA3WArBtBtB/BvBxCzBlDAXAnCQzCuBxCuCvCsDrCQAwBAwCAwDAoFQuFuBuFuC0FsDAOAqBAkCAiD;gfuYqDQmDuBiDuC+CuDAQAwBAuCAwDLiEjB+D5B4DxC0DLAnBA/BA7CAnDNlDrBlDlChDjDAPAxBAxCAzDMhEkB/D8B7D0C5DOAmBAiCA8CA","h":"ggC;sUs/BDzFJ3D2CsByDwBsE0BqF6BgBA+CA6DR8DzB6D5C8D7DAPAzBAzCA1DAzmBkHxBA5CpZAA6C6HyBA8lBT2E9BsDnDgCxEWtGNzHrBA5uB+HxBA5C3ZAA6CuHyBAkwC3IwBA6CkTA","i":"yjB;2X+tCHtBXzBnB3B3B9BVAjCAtBIzBY3BoB9B4BAWAiCIwBY0BoB4B4B+BWAiCAwBH0BX4BnB+B3BAVAjC;iXsEiKxBA5CteAA6CgKyBAgyBpIyBA6C2SA","j":"yjB;yY+tCHtBXzBnB3B3B9BVAhCAvBIzBY3BoB9B4BAWAiCIwBY0BoB4B4B+BWAkCAuBH0BX4BnB+B3BAVAjC;+XtCRjG5BlG9ClGjEpGRA1BA7CA/DAlEI7EcAuM+CA2B5GqCpB8CN8BQ6BwB8BuC8BuDASA0BA4CA6DAg8B5IyBA6CmTA","k":"ggC;wVqciY+ZjG2BA6C4UAA5CpHtB3QjRwVjhBsGtBA5ChYAA6CsFyBjQqZ1HtIA7QoGxBA5ChYAA6CuHyBAkwC1IwBA6CiTA","l":"yjB;+WsEiKxBA5CteAA6CgKyBAkwC/JwBA6CsUA","m":"yjD;sUg2B2CsBuDyBmE0B8E4BgBAgDAqCF4CTkDfuDtBObsB1C+CuB+D0B+E4B+FgCIAaAqBA8BAwDHiDZyCrBkC7B0BtCmB/CWvDIhEAzmByHxBA5C1aAA6C4IyBAwlBT2E7BsDjDgCrEWpCDzDLHBZBrBH7BHHBXDlBH3BLJBfFaxDI7DAzmB6IxBA5C7bAA6C2IyBAwlBJ0Cf0C1B4CpC4CJAfA1BApCAlGNvHrBAtuB6IxBA5CzaAA6CuHyBAgyBtHyBA6CmRA","n":"ggC;oUg2B6CuBwDwBqE0BiF4BeA2CA6DR8DzB6D5C8D7DAPAzBAzCA1DAzmBkHxBA5CpZAA6C6HyBAwlBJ0Cd4CzB6ClC+CJAfA1BApCAnGNxHrBA5uB+HxBA5CrZAA6CiHyBAgyBhHyBA6C4QA","o":"ggC;k7B2dNnHpBpGjCpF/CpE7DrD3EtCxFtBtGPzGgB1GgD1G+E3G+GAeA6CA4EAyGcwHwCyHoE4H8F6HcAyCAqEAgGA2Gd4G9C4G5E6G3GAdA7CA3EAzG;8vB2dP2GvBwGtCqGtDkGPAzBAxCA1DAhEX9DlC5DzD1DhFAbAzCArEAjGO9GuBzGqCrGoDhGQAwBAyCAwDAkEYiEqCiE6DgEsFAcAyCAqEAgG","p":"ggC;wJs2B1GyBA6CwQAEtD2BmBwCmBoDqBgEqBKAaAuBAgCA2Ff6F9CgG7EiG5GAdA3CAxEArGZxHxC3HlE7H7FjIZArCA9DAxFA7GMxGgBK/DChDA7PoKvBA9C/bAA+CuHwB;4vBiePgGtB+FtC8FtD8FPAvBAtCAvDA1GPvFxBA9uB6FZsGH2DOmDmB4CiCmC8C4B4DmBwEYsFImG","q":"ggC;6yBy9BsEAAr0CwGvBA9C9YAA+CiIwBAqQG0FO6ExDnC/DzBrEf5EJzFQ7EsBlEsCrDsDzCoE7BoFjBmGLkHcyHwC4HoE8H+F+HaAuCAkEA2FAgHL+GhB;8PmdQ/FwB9FuC/FwD/FQAyBA0CA0DAyEKqGeOGsBUA6uB9Fa3GI5DNpDlB3ChCpC5C3B1DpBtEXpFHhG","r":"0qB;wpBq8BA7P1CAzD8G7BDzCJnDP9DXXLrCfA7rBiKxBA5C7bAA6CuHyBAgyBtHyBA6CkRASpHuC4ByDiC4EsC6F2CeA6CA","s":"6xB;mtBwQVrEhCtEvDtE5EvEVA/BArDA3EAxCErDKjES7EaXKnCaAuO6CAiDlIwC7B8CpBoDZyDHqFU4D+BqCoDYyETyD3BgD/CuClE8BxF6BlG0C7F2DFMRmBf+BrB2CAIAcAqBA+BW+D+BkEqDoE0EsESA2BA6CA+DAoHP8ItBA5M9CAzC6G7BqBrCc7CSpDGxCJxCdzCxBzClCAHAZApBA7BK7Bc/BwBlCkCrCKDeHwBRkCVqIhDwG9CIHYZmBpB4B5BEJOfW1BerCAfA9C","t":"yjB;8UnB/CO/CqB9CoC/CkDAMAoBAgCA6CAmpB1HAA6C6HuCqGqN+DAApNuNAAnFtNAAhoBehE4CjEYAoCAgEI6EYAhEvBXlCb/Cb3DdbAzCA","u":"ggC;yT4QU1E8BrDkD/BsEVwHQgHuBAuuB7IyBA6CmTAAr2BuHxBA5CjRAP4E1CpBxDtBtExBrF1BfA9CAvDIhDaxCsBjC8BzBuClB+CVwDHiEAsmBvHyBA6C8RA","v":"ggC;6iBnBzEAlY03B/FyBA6CsbAA5CpJ1BkRxoBsQ2oBpJyBA6C4VAA5CzFpB","w":"u8C;2hCnB7EAvO4mBpO3mBzEApU03B9GyBA6C+bAA5C3J1B+N1nBmOqmBoFAkOxmBqNioBzJyBA6CsWAA5CvGpB","x":"ggC;u+B6CA5CzaAA6C6HuBxN6U7P9UiIpBA5CjVAA6C6GgBqTwZ/QiZ9GyBA6C0aAA5C5H1BqL7QgNgRhIyBA6CkVAA5C3GpBvQrVqTjd","y":"ggC;uMzb5EI5EcA2M+CAiC/FqChBiDL4BIiCWqCmB0C0BKOauBuBoCgCoDGUW4BiBgDwBkErWg3B/FyBA6CobAA5CnJ1B8PhpBsPmpBlJyBA6C8VAA5CjGpB9Wp6BxE/JvFpJNJrBZnCvBlD/BJAbAtBAhCA","z":"64B;uDAA6CogB+yB5NAnEJ3FbJHdX9BtI9CAA0PsrBAAhDngB1yBmRAiCEyCKkDQ2DYMKoBemDqM+CAxBnU","{":"u9B;spBjR/DU/D4BjEiDlEmEASA0BA4CA6DAuSN2DlB0DhC0D7C2DNApBCjCC/CEA6CkDK4CWqCmB8B0BwBiCiBwCUgDGsDAsSQuEyByEwC0EyD2EQAyBAyCAyDAuIAA9C7DA5CNzCnBzCjCtC/CANAnBAhCA7CAzUNjDlBtDhC5D5CjEJBhBH1BLtCPAF6CjBgD9BgD9CmD3DALAjBA9BAzCA7UKpDcrDwBrDkCrDMAiBA4BAwCA8DAA9C","|":"0Z;0JzbAu0DsGAAt0D","}":"u9B;0LjRA+C8DA6CO2CoByCkCuCgDAOAmBAkCA8CA8UMmDoBuD+B6D6CiEMCgBI6BOuCSAG5CiB9CgChD8ClD8DAMAiBA8BAyCA0UJqDbsDvBsDjCsDLAhBA3BAvCA7DAA+CwIAiERiE5BiE9CiElEARAzBA3CA7DArSGrDU/CiBvCwBhC8BzBqClB4CVkDJA5CrDRrDtBpDpCrDlDANArBApCAnDAtSPrEzBxEzC1E1D3EPAtBAtCAtDA","~":"olC;4wBsftDQ1DsB/DsClEqD/E6D1F2DTA3BAtCNrCnBtCjCtC/CBPDxBHxCLzDpGAgB4F+BwF6CoF2DgFOAuBAoCAoDAgCHwCT+ClBwDxBKHcXuBlBiC3BqFjEoFtDSA0BAmCOoCmBsCiCsC8CCSIyBM2CQ4DuGA5BnInDvINJlBbjCvB7ChCJAdAzBAnCA","–":"ggC;8gCghBArG3hCAAsG","—":"ggE;8gEghBArG3hEAAsG","‘":"0qB;qMu+BUuE6B4EiDoFoEyFSG4BQ+CciEoBA7E5E/BtDrChC7CVnDQtBsB1BUJ4Bd6BlBqBtBa1BI9BH1BZ1BpB3B7B3BZAvCA/BKjCiBpC2BvCsCAKAcAuBAgC","’":"0qB;qegrCTvE7B5EhDlFrEzFRF1BN7Cb/DjBA6E6E+BuDuCiC6CWqDPuBrB6BRK3Bc7BmBpBuBZ2BH8BI2Ba4BqB4B8B4BaAwCAgCJkChBqC1BwCrCAJAbAtBAhC","“":"64B;sgBu+BUuE6B4EiDoFoEyFSG4BQ+CciEoBA7E5E/BtDrChC7CVnDOtBuB1BSJ6Bd6BlBqBtBa1BI9BH1BZ1BpB3B7B3BZAtCAhCMlCiBpC4BtCwCAIAaAsBA+B;kGu+BUuE6B4EiDoFoEyFSG4BQ+CciEoBA7E5E/BtDrChC7CVnDOtBuB1BSJ6Bd6BlBqBtBa1BI9BH1BZ1BpB3B7B3BZAtCAhCMlCiBpC4BtCwCAIAaAsBA+B","”":"64B;uYgrCTvE7B5EhDlFrEzFRF1BN7Cb/DjBA6E6E+BuDuCiC6CWqDPuBrB6BRK3Bc7BmBpBuBZ2BH8BI2Ba4BqB4B8B4BaAwCAgCJkChBqC1BwCrCAJAbAtBAhC;2yBgrCTvE7B5EhDlFrEzFRF1BN7Cb/DjBA6E6E+BuDuCiC6CWqDPuBrB6BRK3Bc7BmBpBuBZ2BH8BI2Ba4BqB4B8B4BaAwCAiCLmChBoC5BuCvCAHAbApBA9B","·":"0qB;8csqBH1Bb5BpB9B9BjCZArCA1BI5Ba9BsBjC+BAaAsCI0Ba6BsB+B8BmCaAuCA2BJ6BZgCtBiC9BAXApC","•":"6sB;0lBsqBRrD1BzD3C/D7DnELAnBA9BA5CApDSzD2B/D4CnE8DAMAoBA+BA6CSsD0B0D6CgE8DoEMAmBAgCA4CAsDR0D1BgE3CoE7DALAnBA9BA5C","£":"ggC;i8B0JAzJr0BAAqHwEgE+D8D4C8D2B+DS8DP4DxBqFJahByCjKAAkF+HA5B6EpB2EZwEHuEaqFuCuFkEwF2F0FaAuCAiEA2FAwEHsGVODuBJqCRoDXAjQhEAlCoK9FwCjGarDH7CZvCnB/B5BxBrCjB7CTrDH7DO7IsBxJsRAAjFrQAYhGIxEH/CbrDrB5D/BnEJJhBZ1BvBrC/B","€":"ggC;+I6zB8BsIyDoIsFmIkHkIaAwCAkEA4FA0CBmDH6DNuERMDoBJgCT6CZI3PnEAnBqI1BsBnCsB7CuBrDuBdA5CAvEbzEzCxEpE1EjGBbFzCLrEPjG8VAAhFjWADxDAjCA7CE1BkWAAjF7VAmBhHoC9GqD9GuE7GQAwBAwCAwDA0CGgDWuDiB6DyBSW6BkCyB+JmEAHjRpF3BrFlBvFXxFHpDIrDavDqBzD8B1DqC5D+C7DuD/D+DDgBL+CR+Eb8G/GAAkF0GAB4CB2BC0DCmCzGAAiF","é":"64B","í":"yjB","ñ":"ggC","á":"64B","ü":"ggC","à":"64B","è":"64B","ê":"64B","ô":"ggC","ö":"ggC","ä":"64B","É":"muC","Í":"0qB","Ñ":"u8C","Á":"u8C","Ü":"u8C","À":"u8C","Â":"u8C","Ã":"u8C","Ä":"u8C","Å":"u8C","Æ":"6xD;2tBqDwJ2BAmY3ZA9MlY8J1BApDjZAAqDwI2BuoBsqCnKkBAqDm+BAAhUhEAhCyN7DM1EKtFEnGCxIAA3gByRA8BgKgEAA3Z/DA7BkKxRAAliBsLAsHC+FG0EKmDO0DwPiEAjBjWx8BA;m3B6iBAkqB1WjqB","Ç":"s1C","È":"muC","Ê":"muC","Ë":"muC","Ì":"0qB","Î":"0qB","Ï":"0qB","Ð":"u8C;unB6zC+FJ+Ff+F1BgGpCgG9CgG1DgGpEiG9EAJAdAzBAlCA7CAtDAjEA3EJrFfrFxBrFpCpF7CpFxDpFlEpF5EnFJAfAzBAnCA9CAzDAnEA7EArfI3KAAqD4K2BAqiBjLAAkFkLAAuiB3K0BAqD;iyBusBAjFxXAAthBmIL0JD8DI6Dc4DsB4D8B4DwC2DgD2DyD0DkEAKAcAwBAiCA0CAoDA8DAuEJwEbyEtBwE/ByEzCwElDyE3DyErEyEJAbAvBAhCA1CApDA7DAtEAjKAA3hB","Ò":"u8C","Ó":"u8C","Ô":"u8C","Õ":"u8C","Ö":"u8C","×":"moC;kkBgmBxVvVtEwEwV0VvVsV0E0EsVvV0VwVuEvEvVvVwVzVtEvE","Ø":"u8C;oFgqBUgK+B2ImDsHwEgG4F2EgHqDqIgC0JW2HN+GpBkGnCsFhD2HoJmHAzK5M0ElGqDtHgCzIW7JJrFfrFzBrFpCrF9CtFzDtFnEtF9EtFJAdAxBAlCA5CAtDAhEA1EA1HO7GqB/FkCnFgDxHhJtHA0K6M1EmGrDuH/B8IVkK;qSgqBIvHYzGqB5F4B9E2sBi2B5D4D3E2C1FyBzGSxDHzDbvDrBvD9BvDvCrD/CtDzDrDjEAJAdAxBAlCA5CAvDAhEA1E;kqCgqBHoHXuGnB0F3B8EvsBj2B4D1D2EzC0FxBwGPyDKyDawDuBwDgCwDwCuDkDuD2DuDoEAKAeAyBAoCA6CAwDAiEA4E","Ù":"u8C","Ú":"u8C","Û":"u8C","Ý":"u8C","Þ":"mnC;01B8qBToF7BiFhD+ErE4EVAhCAvDA5EAjGAAnpBwGAmFUmF+BkFmDkFuEAWAiCAwDA6E;qjB2jCmHLoGlBqF9BqE1CsDtDsCnEuB/EQ5FfvG7CvG7EzG5GzGdA1CAxEArGAtJAA3L4K1BApD3gBAAqD+J2BA8pC9J0BAqD4gBAApD3KzBAlL","ß":"ggC;62Bq+BxDNlFVJDbNvBVhCfFHRZfnBpB5BAdA1CKtCe3CwB/CmCpDMHiBX4BnBwC3B2CnC2C9C0C1D0CpEALAnBA/BA7CTpE3BpE/CpElEpERA3BA7CAhEAnCE5CIrDS/DWPKzBgBAgM6CAiC7FqC9BiElCaAsCAkEU+C+B4BoDSyEJ2CdgDzBoDlC0DJIhBW1BkBrC0BzCkCxC6C1CuDzCkEAMAmBA+BA2CQwDuB0DwC+DuDiEQCuBIuCOsDSJkFfgF1B8ErC2ENAnBAhCA9CA5CHvCXhClB3B3BpBlCd3CRlDF1DArlCjTAA6C4IyBA+9BW8FkC+FyDgG+EgGWAkCAwDA8EA4FZ2FvCwFjEsF5FAdA1CAxEArG","â":"64B","ã":"64B","å":"64B","æ":"s1C;4vBydAzFczHuCrHOHoBViCjB+CzBMAgBA4BAsCAiCC6CGwDMoEQYGoCQAvD/BhB3CjB1DnBtErBJAfAzBAnCAzGQxFwBvEyCtDwD1EvDjFxCvFvB5FPvDIhDczCqBjC+BzBuClBiDVwDHkEKiDaoDuBwDgC4DUI8BYkDqBsE4BSA6BC+CCmEC6IIAmJHgDbgDrB+C9B8CJAbAtBA/BA/FXtFlCjCpHvDAA6MwJ0BqIS6EJkEbqDtByC/BgDkCyDyBiEc0EKwFZwFtCwFhEwF1FAZArCA9DAvFAjF;6X0F0DI6Da6DqBgE8BJaLwBPiCP2CAYAoCAgKlIHhEP1DlBtD9BjDxCANApBAjCA/CS5E2BtD4ChC+DV;k7Bq3B9CR7C3B5C7C3ChEAVAlCAxDAhFwWAJqFhBoF1BkFrCiFLAhBA3BAvCA","ç":"64B","ë":"64B","ì":"yjB","î":"yjB","ï":"yjB","ð":"ggC;qO8kCoOmIzGiEhH6CA8EwFxBiF7B4EnCsEzC0Q4JA7FjMlHsClCsCzCuClDuCzDwClEwC1EwCjFyC1FAfC/CC9EE/GElCN5GpB7FjC/E/ChE7DlD3EnCxFrBtGNzGe1G6C1G0E3GwGAcA0CAuEAmGcgHwCkHoEoH8FqHcAyCAqEAgGAwGR6FzB7BsFxCgFnD2E/DqEtS3K;8vB4bPmGvBgGtC6FtD2FPAzBAxCA1DA/DV9D/B5DpD3DzEAZAtCAjEA1FOtGuBlGqC7FoDxFQAwBAyCAwDAkEWiEkCiEyDgEgFAaAsCA+DAyF","ò":"ggC","ó":"ggC","õ":"ggC","÷":"omC;ipBuiCb3CzCnDTA7BA5CcnD0CAUA8Bc4C0CoDUA+BA4CboDzCATA7B;ipBySb3CzCnDTA7BA5CcnD0CAUA8Bc4C0CoDUA+BA4CboDzCATA7B;8gC2tBArGx7BAAsG","ø":"ggC;w7B8/B1H7KmDtEqCrFsBnGOnHNnHpBpGjCpF/CpE7DrD3EtCxFtBtGPrEI9DWxDkBnD0BrF1H3GA+HkLnDuEpCuFtBuGNwHcwHwCyHoE4H8F6HcAyCAqEAgGAwEHiEX2DnBsD3BoFyH;kQ2dE3EKlES1DajDqZkkBlCqC1C0BjDgBzDKhEX9DlC5DzD1DhFAbAzCArEAjG;8vB2dPqItB2GpZnkBkChCwCvBgDbsDJkEYiEqCiE6DgEsFAcAyCAqEAgG","ù":"ggC","ú":"ggC","û":"ggC","ý":"ggC","þ":"ggC;svBiePiGrB+FrC8FpD6FPAtBAtCAtDA1GPvFxBA9uB6FZsGH8Da8DuC6DgE6D2FAaAyCAmEA8F;wJw0CzIwBA6C+SAA/UAhCB5CDtDFlE2BmBwCmBoDqBgEqBKAaAuBAgCA2Ff6F9CgG7EiG5GAdA3CAxEArGZxHxC3HlE7H7FjIZArCA9DAxFA7GMxGgBK/DChDA7PoKvBA9C/bAA+CuHwB","ÿ":"ggC"}},"serifBold":{"upm":2048,"asc":1825,"desc":-443,"cap":1341,"glyphs":{" ":"ggB","!":"0qB;6YoalHA3Fy5B2SA;oV5BnCMvCkB1C8B9C0CAIAaAsBA+BMoCkBwC8B2C0C+CIAcAqBA+BAoCLwCjB2C7B+CzCAHAZArBA9BLnCjBvC7B1CzC9CHAbApBA9BA","\"":"inC;6oB6zCkQA7EhevGA;mO6zCkQA7EhevGA","#":"ggC;quB2Z3E1Z9IA4E2Z7QAzE1ZjJA4E2Z5JAA2HsLAqD+R1OAA2HkQAyE6YgJAzE5Y8QA0E6Y+IAzE5Y4JAA1HjLAlD9RqOAA1H;qZqzBpD9R8QAsD+R","$":"ggC;kdnB5DI5EQ3Fe3GmBbMxCmBAgU6FAoCzLwBrByCxB0D1B4E9BIAYAqBB4BBAwe/J4E7IiGJUb6BtBiDhCoEAOAuBAqCAoDa0EsCgFiEmF0FyFWCgCGqDI2EMAiIsGAA9HwJb0J5BAtR1FA/B+IlBe3BkBnCoB7CqBbCvCIA9ZuHlD4GrDKHeZyBpBmC5BIJWhBkB1ByBtCENMrBWpCcnDAJAbAvBAhCZzFxC9FlEnG7FxGVBlCDxDH/ELA3IrGA;gvB0URsD1BiEHGZUrBe7BsBJEdKvBSlCaAlc6Ce6C6B+C0C+CyDAOAqBAkCAgD;+S2iCOlDuB3DIFWRmBb0BpBKDaJuBTgCZAuXvCVvCtBxChCzC3CAJAbAvBAhC","%":"ggE;goBnBrJAo7Bs2CuJA;61Bm+BJtFf3ExB/DpCnD7CxCxD5BlEhB5EL/EYhFmC/E4D/EmFAWAkCAyDAgFKsFe2E0B+DoCmD8CwCwD6BkEiB6EMgFXiFjCiFzDkF/EAVAlCAxDA/E;qoBm+Bb6IxCoIdA3CA3BP1BrBzBtCxBpDARA5BA9CAjEalJsCnIcAyCA6BQ4BwB6ByC4ByDASA4BA+CAiE;g0D0VJtFf3ExB/DnCpD9CxCvD5BlEhB5ELhFY/EmC/E4DhFmFAWAmCAyDAgFU0F+B2FkD4FuE8FUA+BAoDAyEAgFVgFlCiFxDkFhFAVAlCAxDA/E;ymD0Vb6IxCoIdA3CA3BP1BtBzBrCxBpDARA5BA9CAjEalJsCnIcAyCA6BQ4ByB6BwC4ByDASA4BA+CAiE","&":"0qD;mhCijCHvCV5ClBhDzBrDNJpBfnC1BhDpCNFtBRnCbnDpB4XtVwC8ImBqK9G0BAgE6dAA/D7GzB1B1F/BjGnCzFtC/E1CvE4NrMoHxBA9D/XAtH8G7FxDxGxCnHvB/HPxIYvImCtI2DrIkFAYAmCA2DAkFImDcyDqB8D+BqEQMuBoBsCgCsD6COGuBSqCcoDqBtD2EtC8EvBkFPuFYuEqCwE6D2EsF6EWAkCAyDA+EAwFR0F3B2F7C6FhEARAzBA3CA7D;opBsFmGQ0FsBgFsCsEoD5d4bjC5B/BvC/BnD7B9DALAlBA9BA1CStE2BtE4CrE8DpEQAuBAuCAsDA;0iBikCW3EgClGIHYboBpB4B9BqCyBkCiCgC0C6BmDAMAiBA8BAyCN4EpBsDlCgChDWhCJhChB9B1B7BrCAJAfA1BArC","'":"yjB;4J6zCkQA7EhevGA","(":"0qB;2W8eGzHU/HgBtIsB7IObqBxCkCpEiD/FMHiBZ4BrBwC7BAjHpG8DtG+E1GiG7GoHDKJgBP0BVqCdgDjB0DpBoExB+EAeA6CA2EAyGO6HmB0IiCqJ8CkKGIWWiBoByB2B+BmCsC0C8CmDoD0DYOsCmB6DiCuF6CAjH9C3ChD7DlDhFrDnGBJDZHtBL9BNxCRjDV1DXnEAdA3CAzEAtG",")":"0qB;kEnbAkH+C4CiDgEoDiFsDqGCKEaIuBMgCOyCSmDU2DYqEAeA2CAyEAsGF0HTgIfuItB8INanByClCmE/C+FLIhBa3BsBvC+BAkHqG7DyG/E0GhG8GlHEJIfSzBWpCe9CiBxDsBnEwB9EAdA3CAzEAvGL7HnBxI/BtJ7CjKFHVXhBlBxB1B9BlCrC1C7ClDnDzDXNrClB7DjCtF7C","*":"ggC;4iB+3ByE3TxOAsEgU9R3O7FqNmTwFlT0F8FqN+RxOrE6TyOAxE5TgSmO+FhNvTvFwTrF9FlN","+":"+oC;+oBgmBApZ9IAAqZnZAA+IoZAAsZ+IAArZqZAA9I",",":"ggB;kb0GZjFtCxFhE/F1FvGXFrCT7DftFtBA4FsE8BmFmDGKScgBuBqBiCASAyBNyBtB6BVMjCmBhCuBvB4BbkCJuCMiCgBiC6BiCuCkCIAaAsBA8BA4CNgDnBmDjCsD/CAJAhBAzBArC","-":"0qB;2E2YA8KohBAA7K",".":"ggB;gQ5BnCMvCkB1C8B9C0CAIAaAsBA+BMoCkBwC8B2C0C+CIAcAqBA+BAoCLwCjB2C7B+CzCAHAZArBA9BLnCjBvC7B1CzC9CHAbApBA9BA","/":"yjB;yHnB5IAsdy1C4IA","0":"ggC;k7BoqBNlKpB5IjCvH/CjG7D3E3ErDxFhCtGVpDMpDgBrD4BpDuCrDkDpD6DrDyErDmFAKAgBA2BAqCAgDA0DAqEAgFcwKwC0KoE6K8F+KcAyCAqEAgGAqDJqDhBsD1BsDrCsDhDsD3DuDtEuDjFAJAfAzBApCA/CAzDAnEA9E;6oBoqBH0JZoJrBgJ9B2IJAbAtBAhCAjBHjBZjBnBhB5BhBpChB7CfpDf7DAJAdAxBAlCA5CAvDAhEA1EI/JYvJoBjJ4BzIKAaAuBAgCAkBImBakBsBkB8BkBuCkBgDkBwDkBiEAKAeAyBAmCA6CAsDAiEA2E","1":"ggC;6qB8GyOvBArFjvBAAsFwOwBAm/BtO3EAqF0X8N8IA","2":"ggC;w6BAj1BAA6LmFuF4E8E6JoKuJ+KIYaqCsB4D8BqFAQAuBAuCAsDNwDlB2DjC+D7CiELAfA3BArCAhELtEnBPLtBnB1CjMtFAAiT6CSqDW+DWwEYMAgBA6BAuCA+GViHlCmHvDqH/EATA/BAnDAzEHxDbhEpBxE9BhFRT5B7B9ClDjEtEHFTPjBdvBnB/BxBtC/B5CpCpD1CzF1E/FnFkpBA","3":"ggC;07B6WH7CX9CpB9C5B/CnC/C5ChDrDjD5DjDdA1CAxEArGAxLUxL8BXqU4FAoDtNyFpC6FX6DUgE6BiEgDmEoEASA0BA2CA6DN6DnB8DjC+D/CgEPCtBCrCGpDGnHOAyHgHQ4CU4CwB2CuC2CoDAQAsBAsCAoDLyDlB2D/B6D3C+DLAhBA5BAxCAzDPhExBPJtBb1CjMtFAAiTiHwByImBKAaAuBA+BA0GJ2Ff8ExB+DnCkD9CmCxDqBlEO5ERrE1BzE5C7E9DjFPBzBHxCL1DR+EbqErB0D9BgDrCoC7C2BrDgB7DKrE","4":"ggC;o1ByQAxQ5QAAyQ1iBAAmK4lBw5B4NAA72BsIAA5M;ukBm2BUoN9YhmBqYA","5":"ggC;geyxBuHXqHpCqH5DoHrFAXApCA7DAtFfrG9CvG7ExG7G3GdA1CAzEArGAzLUvL8BXqU4FAoDtNwBVkCX2CZoDZWAmCAsDK+CcuCwBiCkCyB2CkBqDU+DIwEN+ErB6EpC0ElDyEPAvBAvCAvDAnEL7DnB9BZnGAAgrB4rBAA9N5kBAA/VoHoBwGO","6":"ggC;o8BgabzGvC3GpE7G9F/GZApCA9DAvFAzDKzDiB1D2B1DuC1DiD3D4D5DuE5DkFAKAgBA0BAoCA+CAyDAmEA8EQkHwB8HyC2IwDuJIGWOkBayBkBiCuBwC4B+CkCsDsCSA6BA+CAkEAyJVoJ/BAhTtFA1CkMvEuC9EaxBH1BX1BnB1B3B5BnC5B3C7BnD9B3DBbD3CFtEJpG4GmC4GY4FZ+FrCiGhEkGzFAXAnCA5DAnF;6hBiFmCUkC6B+BkD6BqEAUA6BAkDAqEJuEdyEvB0EjC2EJAbAvBAjCA1EL3EhBAJGvIQrHcnGmBjFyB9D+B7CoC1ByCR","7":"ggC;4M87BtFAA+Xy1BAA9ExgB7uC9OAqjB8lChhBA","8":"ggC;65Bm/BNzDnB9DjCpE9C1ELDlBN7BV1Cd0D7B2D9C2DhE6DhFAPAvBAtCAtDb9FxC9FnE/F/F/FbA3CAvEApGAtGMxFkB1E8B5D0C/CqDlCkEnB6EN0FQmEuB0EuCgFsDuFOGqBOkCagDkBhD0BjDwCnDuDnDsEAOAqBAmCAiDcmFwCsFoEwF+F2FYAsCA6DAuFAkGXsGlCwGzD2GjFATA9BAlDAvE;gqB0WJ4Ed0ExByElCuEJAhBAzBArCAvCPvCzBpCzCpC3DATA7BAhDApEK3EavEuBnEgChEKAeA0BAmCA2CQyCyB0CyCwC0DASA4BA+CAiE;ioBm/BHiEZ+DnB8D5B4DHAZApBA5BA/BN9BrB9BpC9BnDAPAxBAxCAzDIlEW9DmB5D0BxDIAYAqBA4BAkCOkCsBiCoCgCkDAQAyBA0CA0D","9":"ggC;wDo6BeuG2CyG0E2GsG6GaAuCAiEA2FA0DJ0Df0DxBwDnCyD9CuDxDuDlEuD5EALAfA3BArCAjDA3DAvEAjFPrHvBhItC1IvDrJHDVPjBXzBjBjCrBxC1B/C/BvDpCTA/BAnDAxEAhKWrJgCAiTuFA2CjMmDzBiF1BWAkCAuDewD8C0D6E4D2GCcE4CGwEIsGvG3BtGR3Fa/FyClGmEtG+FAYAqCA6DAqF;8Vg6BElEQzDYhDiBvCsB/B2BrB+BbqCH4EI0EcAcHiJZiJrBiJ7BkJJAhBA1BArCAlCJ9BdxBzBpBnChB7CXvDNjED5E",":":"0qB;6U5BpCMtCkB1C8B7C0CAIAaAsBA+BMqCkBwC6B2C0C8CIAaAsBA+BAoCLwCjB2C7B+CzCAHAZArBA9BLnCjBvC7B1CzC9CHAZArBA9BA;6UonBpCMtCkB1C8B7C0CAIAcAqBA+BMqCiBuC6B4CyC8CKAaAuBA+BAqCLwCjB2C9B8CzCAHAZArBA7BLnCjBvC7B1CzC9CHAZArBA9BA",";":"0qB;+UonBpCMtCkB1C8B7C0CAIAcAqBA+BMqCiBuC6B4CyC8CKAaAuBA+BAqCLwCjB2C9B8CzCAHAZArBA7BLnCjBvC7B1CzC9CHAZArBA9BA;kgB0GZjFtCvFhEhG1FtGXFrCT7DhBvFtBA4FsE8BoFmDGKScgBwBqBiCAQAyBPyBvB8BVMjCkBjCuBvB4BbkCJuCK+BiBgC2BkCsCoCKAcAuBAiCA2CNgDnBmDjCuD/CAJAhBAzBArC","<":"+oC;sG2nBA0Fw7BodA9I9vBjX+vBlXA9I","=":"+oC;8hCmiBA/Iv7BAAgJ;8hC47BA9Iv7BAA+I",">":"+oC;wGsKA+IgwBmX/vBkXA+Iw7BndAzF","?":"ggC;6b5BpCMtCkB1C8B7C0CAIAaAsBA+BMqCkBwC6B2C0C8CIAaAsBA+BAoCLwCjB2C7B+CzCAHAZArBA9BLnCjBvC7B1CzC9CHAZArBA9BA;2esYtGAxDyT+FyBmDoBgDgC6C8C2C0DAOAqBAkCAgDLoEjBkE7BgEzC8DNApBAlCAhDA9ETrE/B1CjMxFAAuSoKgCgKW0GL6Ff8E3B+DtCkDjDoC5DqBvEOlFT3E5BlF/CxFnEhGRDzBP5CX7DjBtFvB","@":"i3D;swDgvBXtGnCzH5D3IpF7JJFfTzBfpCrB7C5BzDlCnExC7E/CXAjCAzDAhFAtDQtCuBxBuCRuDnD1ClDnCrDxBvDfzDJ3CS7C0B9C4ChD6DAOAsBAqCAoDMwEoBsF+BqG6CmHWWkCiCyDwD+E6EcM0CgBsE6BkGuCWAiCAwDA6EAuLVxH5hBTpDZnFAJAdIxBa9BQAyBAmDU0D8BmEkD0EsECIKaOsBU+BauCegDmByDqBkEASA6BA+CAmEH6Db8DrB+D9B+DvCiEhDiEzDkElEmEfA9CA7EA5GA1DH7DTlEjBtEvB1E/B9EtClF5CtFpDFNTlBfhCrB5C5B1DlCvEzCnF/CjGAHAXAnBA5BAnCA3CApDA3DSpG4BjH6C/HgE5IIFaNqBZ8BjBuCtB+C3BuDhCgErCYAkCA0DAiFAgFK+Fe4GyB0HmCQM0BkB0C6B4D0C4C/DhFvDnGtDvHpD1InDVAhCAtDA5EAxHYvImCrJ2DpKkFFKRgBb2BnBsCzBgD/B2DrCsE1CgFAcAyCAqEAgGI0EYgFoBqF6B2FoCgG4CsGqD2G4DiHOIqBYmCoBgD4B+DmC6E4C0FmDyG4DIAaAqBA8BAsCA+CAuDAgEAsFJuFduFxByFlC0F5C2FvD4FhE6F1EAJAZAtBA/BAxCAjDA1DAnE;ouB4TWxEgCzEOAqBAoBG4BOkCayCiBQOuBqBwHijBvBIpCClDNpDlBnDhCrD7CBHHXJnBP3BVlCZ3CdlDhB3DAPAvBAvCAvD","A":"u8C;4ayEAxEvZAAyEoG2B6douCkSA2dnuCsG1BAxEplBAAyE2J2B/H2VlgBA1H1V;ioB8nC5NhlBobA","B":"s1C;82Bk/BL0DlBwD/BsD3CqDNArBAnCAlDA1IAAldmJAqDOqDqBoDmCmDiDAQA0BAyCA2D;m9BuYPkExBkEzCkEzDiERA5BA9CAjEA5KAA/hBiIHkGD0DS0D2ByD4CyD8DASA2BA8CA+D;kCAAyE6K2BAsnC5K0BAyE2oBAqIRmI1BiI3CgI9DATA7BAjDArER9D5BtE7C3EjEnFPDvBJtCPtDX8FlB8FnC+FvDgGxEARAzBA5CA7DJhDZhDtBhD9BjDxChDhDjD1DlDlEjDHAZApBA5BArCA7CAtDA9DAvcM","C":"u8C;+yBnBpFMrFgBvF4BvFwCzFkD3F6D3FyE7FoFAKAeAyBAkCA6CAsDAiEA0EMsFiBuF4BuFuCuFmDwF8DwFyEyFqFyFMAgBA4BAsCAkDA6DAuEAmFAsHHuHZ0HpB4H5BMjUzFA3BkMpEuCzE4B9EiBpFMzDJxDZvDtBxD9BtDxCtDjDrDzDrDnEAJAbAvBAhCA1CAnDA7DAtEc5I0C9IsEhJkGjJaAyCAkEA8FA4DImEW0EmBiF0BYUoC+BgC4N2FALnVxDjBjFnB1GrBnIvBPAtBAtCArDA","D":"u8C;uhC8pBZgJvC6IjE2I5FyIdA5CAzEAxGAzEAA5lC4FLkFDkEOqEqBwEmC0EiDIea6CsB0E+ByGAaAwCAmEA6F;iqB6zC0FJyFd0FzBwFnCwF7CwFvDsFjEuF5EAJAfAzBApCA9CAzDAnEA9EJrFfrFxBrFpCpF7CpFxDpFlEpF5EnFJAfAzBAnCA9CAzDAnEA7EAhcIrOAAyE4K2BAsnC3K0BAyE","E":"s1C;mCyE4K2BAsnC3K0BAyEsnCAApV1FA/ByN7DM1EKtFEnGC/MAA3e+VA+BoJyFAA3ZxFA9BwJ9VAApgB6PAsHC+FG0EKmDOyDwP2FAlBrXtrCA","F":"muC;0gB4jBAvd+N1BAxExrBAAyE+J2BAsnC3K0BAyE8lCAAxW7FA/B6OnCGxDI/EIrGGHAXApBA3BApKAApiBuUA+B0KyFAAncxFA9B4K","G":"yjD;83CsE1EpBnGrB7HtBtJvBPAxBAxCAxDAnHUjI8B9IkD5JsEFKPcbwBlBiCxB4C9BoDnC8DxCwEAaAuCAkEA2FMqFkBqF8BuF0CuFsDwFmEyF8EyF0F2FMAgBA4BAuCAkDA8DAwEAoFAqGHiITQDuBHuCPsDTUFgCRmDbyEpBAnTzFAvB8K7C2B5D4BzE6BvF8BLAlBA/BA3CAzDJxDZxDtBvD/BtDvCtDjDrD1DrDnEAJAbAvBAhCA1CAnDA7DAtEc7I0C9IuE/IkGhJaAwCAmEA6FAiHS4G0BAoY3K0BA0E0mBAAzElIzB","H":"yjD;mCAA0E4K0BAqnC3K2BAyEmpBAAxE3K1BA/eoiBAAgf3K2BAyEqpBAAxE5K1BApnC6KzBAzEppBAA0E4K0BAuhBniBAAthB4KzBAzE","I":"6xB;4iBoG4KzBAzElpBAA0E4K0BAqnC3K2BAyEmpBAAxE3K1B","J":"ggC;qf0tC3K0BAyE+nBAAxEvJzBAzyBd7G5C/G1EjHxGnHbAzCApEAhGAzCCjDG3DMnEOVG/BUAgTyFA8BlLgCvByDxBWA+BAoCMuCkByC8B4C0CAMAkBA6BAyC","K":"yjD;67C6zCAxEnKzB1btY8kB9uB6H1BAxErbApfsoBnHnGA7biM1BAxEvqBAAyE4K2BAsnC3K0BAyEopBAAxE5KzBAjiBmmBkiB1H0BAyE","L":"s1C;ytBovC9MzBA/mCiRAmGCsFIuEMyDSkFuR0FArCpZtrCAAyE4K2BAsnC1K0BAyEqrBA","M":"64D;k3BAtDA9e6mCAxgCoL1BAxE5dAAyE4K2BAsnC3K0BAyE+gBA+Xj3BuYk3B0hBAAxE3KzBArnC4K1BAxE1pBAAyEoL2BAygC","N":"u8C;moC0tCnL0BAyE6dAAxE3KzBAztCpHA1zBsjCAj9BoL1BAxE5dAAyE4K2BAsnC3K0BAyE2cAipBx1B","O":"yjD;gbgqBW5JiCtJsDhJ6E1IYAmCA4DAmFA+CI+Ca8CsB6C6B8CuC6C+C4CwD4CgEAKAeAyBAmCA4CAuDAgEA2EV2JhCqJrD+I5EwIXAlCA1DAlFA9CH9CZ7CnB7C7B7CpC5C7C3CrD3C7DAJAdAxBAjCA5CArDAhEAzE;oGgqBWgKiC2IsDsH4EgGkG2EwHqD8IgCmKWsFJuFhBsF1BuFrCuFhDwF1DuFtEwFhFAJAfAzBApCA/CAzDAnEA9ELpFfrF3BrFtCtFjDrF5DtFxEtFlFvFJAfA1BApCA/CAzDApEA/EApFKrFiBrF2BtFuCtFiDvF4DxFuExFkFAKAgBA2BAsCAgDA0DAsEAgF","P":"muC;u2Bg7BN8EtB0EpCqEnDkERA5BA7CAjEA9EAAllBmFAqESmE0BiE4CgE6DAUAgCAoDA0E;2gB8gBAza+N1BAxEzrBAAyE+J2BAsnC3K0BAyE+kBA8IX8InC8I1D6InFAZArCA/DAxFPjGtBrFrCvErD1DnE7CpFhClGlBlHN","Q":"yjD;oGgqBWgKiC2IsDsH4EgGkG2EwHqD8IgCmKWsFJuFhBsF1BuFrCuFhDwF1DuFtEwFhFAJAfAzBApCA/CAzDAnEA9ELtHhB1G7BhGvCpFpD1E/D9D3EpDvFxCkD5DuEhFkExD4DlCuDV+CEmCMArFlBLlCRnDXnEbdA9CAlFOtGoBLIjBU9BkBzCyBLMhBiB5B6BxCyCNQnB0BhC0C7C2DnFMnFiBnF4BrFuCrFkDrF4DtFwEvFmFAKAgBA0BAqCAgDA0DAoEA+E;gbgqBW5JiCtJsDhJ6E1IYAmCA4DAmFA+CI+Ca8CsB6C6B8CuC6C+C4CwD4CgEAKAeAyBAmCA4CAuDAgEA2EV2JhCqJrD+I5EwIXAlCA1DAlFA9CH9CZ7CnB7C7B7CpC5C7C3CrD3C7DAJAdAxBAjCA5CArDAhEAzE","R":"u8C;2gBwjBAnd4K1BAxEtoBAAyE+J2BAsnC3K0BAyEioBAoJVmJjCmJxDkJ/EAXAnCA5DAnFHpEZ7DpBvD7BhDpC3C9CnCtD7B9DvBsW/eiJ1BAxEjbArXwjB;w7Bo8BPyEtBqEtCgErD6DTA9BAnDAvEA3IAAxiBiJA4EQwEwBsEwCkEwDAUA8BAiDAqE","S":"mnC;6G2ZwFA6CtN6BzB6C1B6D7B6E/BMAiBA4BAwCAmEI2DWiDkBwC0BgCiCsByCcgDIuDNuCnB0CjC8C/CiDNGrBOpCalDiBtK6D3JmENMlBkBhC8B5C0CHSVyBnB2C1B4DAMAmBA+BA4CeyF6C0F4E2FyG4FcA4CAwEAsGAiLVmM/BA9TxFA5CwLpDgCxDwB7DajEK7DL9DhBhE3BhEvCALAhBA7BAxCOlCoBtCmCzCgD7CODsBNqCXmDf+GvCuG3CiGhDyFpDMTgB9B6BlDuCvEANApBAjCAhDPnGtBtFvCxEtD3DrE9CtFhCrGnBrHNhEEhFQ/FY/GiBJEfM1BUrCc","T":"s1C;sTAAyEqN2BA+mClDAzGBxFHvELtDR1BxP1FAAuXuxCAAtX3FA1ByPnDQvEK3FI/GChDAA5mCqN1BAxE","U":"u8C;s0B0H4EU8EgC+EoDiF0EAUA+BAmDAuEAqxBnL0BAyEwcAAxEvJzBA5wBHzDZ1DpB1D5B3DrC3D7C5DrD5D9D7DfA7CA7EA5GAvIgBxI+C5I8E7I8GAeA4CA0EAwGAqwBvJ0BAyE+nBAAxE3KzBAlxBUhF+BlFmDnFuEpFUA6BAiDAqEA","V":"u8C;g7C6zCAxE9H1BrgBvvCpIAhiBwvC7G2BAyEukBAAxE1I1ByX92BgW+2BtI2BAyE","W":"ggE;69C9B1HA7U2zB1U1zB1HA3byvCpH0BAyE0lBAAxE5JzB8R9xB0TgxB6HA2T7wB6O6xBxK0BAyEkbAAxEpHzB","X":"u8C;0UoGsK1BAxEzcAAyEoJ2B+aoiB/XklBtJ0BAyE6oBAAxEzKzB0OzW6R0WrK0BAyE2cAAxEnJzB5W9cubtqBwJ1BAxE5oBAAyE0K2BjS+b","Y":"u8C;+4BghBA3aqN1BAxEruBAAyEqN2BAsavZgtBtJ0BAyEkrBAAxEnLzBkTjjBwSkjBnK0BAyEwcAAxE7IzB","Z":"s1C;kGkHsuBimC/OAxGBxFHtELtDR9BlNxFAAiV4gCAAzG1uB1mCwRAgEC6EK0FMwGUYGqCQ2DgQ0FA1BxYhnCA","[":"0qB;wJjRA+pDwcAAlE1MxCAt8C2MxCAlE","\\":"yjB;nBq0C4IAsdx1C5IA","]":"0qB;0EjRAmE2MyCAu8C1MyCAmEwcAA9pD","^":"sqC;65BqYzUyvBzUxvB9IA4aw7B0FA4av7B","_":"ggC;f5RAgJgiCAA/I","`":"0qB;oc8lC3W4QAqC6RAqKhRA/B","a":"ggC;kiBi8BmFHuEX6DpBkD3BsCpC4B3CgBpDM5DAlmB8FvBAjEzVArBwEzFjDjHzCfA/CAnEI1DcjDqBxC+B/BuCtBiDZwDJkEKsDiByD0B4DsC8DUI8BWmDmBuE2BWAiCCsDC4EE0HGAyIR0EzBsD1C+B5DWxFZlGtCrCpHjEAAmOqSmCKAaAwBAgCA;kmBwdnFF9CP5ClBxC7BtCxCANAlBAhCA7CenF6ChFYAoCAuES6E0B","b":"mnC;2vBifL4FhB0F3BwFvCuFLAnBA/BA7CAlDH5EZNHrBZA9sBuEXsFHiDYiDoCiD6DgDoFAcAyCAoEAgG;0HqzC/FuBAiEiYAAxVT5L2BiByCmBsDoBqEsBIAcAsBAgCAqGbmGzCiGrE+FjGAdA7CA5EA1Gd1H5C9H3ElIxGtIbAxCAnEA/FAzFI7Ga9HqBlJ8B","c":"64B;01ByD7BjB3ClBzDlBvEnBJAfAzBApCA5He5H8C5H2E5H0GAgBA8CA8EA6GOkFqB0FoCkGiD0GaOwCsBiEqC4FmDSA0BA2CA6DAkJR+JzBArRvEAzCqKzCwBzDqBZAxCA/BLnCjBxC5B7CxCFVT/BhBpDtB1EANAtBApCAnDQlGuB9FuC1FuDvFQA0BA0CA4DAgIO4GsB","d":"mnC;6tBqDnH1DJBbFvBHhCLVAlCAvGetG6CtG0ErGyGAeA+CA6EA6Gc2HyC4HoE6HgG8HaAuCAiEA2FA8GN8GnBFsBBiCD6CAuDA8O/FwBAkEiYAAlzCuGvBAjEzWA;wX2dM7FkB9F6BhGyCjGMAgBA4BAsCAkFWoFgCAosB7EgB/EK7CX7CpChD7DhDrFAXAnCA1DAnF","e":"64B;8em8B8FZ4FrCyF/DuFxFAZAxCAlEA7FAjF5eAAfY9IoCnIOHoBZkCnB+C5BMAiBA8BAyCAmGO2HsBA5ElChBjDjBhEnB/EpBJAfAzBAnCAlHehH6ChH4E9GyGAgBA+CA+EA+Ga2HwC0HkE0H4FyHaAwCAmEA6FA;me81B7BP7BvB5BxC7BxDATA9BAnDAvE0NAHgIbmHFGPUZgBlBuBRA5BA","f":"0qB;6Jo0B7IAAqE8IuCAqGYiGqCkG6DoGsFsGWAmCAyDAgFA2FJ2EbA/N/DA5B6G3BkBlCMtBHpBXhBnBb3BVnCP1CHnDD3DAxI+LAAvG9LAAzuByJvBAjE/hBAAkEsGwB","g":"ggC;iQ2V7E8CtDiEjCkFVoGc+EyCgFoEkF+FoFaAsCA+DAyFA2BBuCFkDH8DNQDuBPiO+GmC1CjHjK2BxCoBhDWrDI7DZ/ExCjFlElF7FpFZAtCA/DAzFAxJYvB3EKfcjBsBrB+BvBaAsCA2NAgFHsEX2DpBgD5BsCpC2B5CgBrDK7DNzDtB9DpCpEnD3EbL3CfvE3BpGrCVA/BArDA1EAtGOzGsB3GqC9GmDAMAmBAgCA6CKyBa8BuBkCgCwCOImBWiCmB8C2B9BiBjC6BpCwCvCmDAgBA+C;ixBrKP0CvB6BtCkBvDM5TAtChC1BlChBrCJtCQ/BuB/BsC/BsD/BOAoBAiCA+CAyEM2EkB4E6B8EyCAKAgBA0BAqC;8e0ZoCOoCsBkCoCkCkDAOAsBAoCAkDHyDXyDpBuD3BuDJAbAtBAhCAjCNjCnB/BjC/B/CANArBAnCAjDgBlH8ClHIAcAqBA+BA","h":"mnC;obs/BDvEHnFqEmCqE+BkEuB8Da0DK6DHqDZ4CrBqC7B4BtCqB/CYvDIhEArlB8FvBAjEldAAkEoFwBA+iBH2Cb4CrB6C9B8CHAXApBA5BA3ER3ExBA9rBsFvBAjEldAAkE4FwBAytC/FwBAkEiYA","i":"yjB;ob0FuGvBAjE7eAAkEsGwBAwvB/FwBAkEiYA;yIovCMkCiBqC4BuCwC2CgBA+CAkCLoCfwC3B2CtCAfA/CLhCfpC3BvCrC3CHAXApBA3BAjCMpCgBvC4B1CuCAIAYAqBA4B","j":"0qB;yiBovCLjCfnC3BxCtC1CfA/CAjCMnCgBxC4B1CuCAIAYAqBA4BMiCgBqC4BwCuC2CIAYAqBA4BAiCLqCfwC3B2CtCAfA/C;iiBtCZ9FrCjG9DpGxFtGXAlCAzDAjFAtFIpFcAiOgEA2CjHwBbyBJ4BQ4ByB8B0C+B0DAQAuBAsCAqDA+4BrKkCAkEucA","k":"mnC;obmc+WgZnGuBAkEsWAAjE3GrB/N3OmU7gBoFvBAjEncAAkEuDwB3LyUlH/EAxP6FvBAjEtdAAkEyFwBAytC/FwBAkEiYA","l":"yjB;+a0FuGvBAjE7eAAkEsGwBAytC/FwBAkEiYA","m":"0qD;kb01BoEmCoE+BiEuB6DayDK6EP+DtBiDrCmCpDmGqD0FsCkFuB2EQ4DHmDZ4CrBoC7B2BtCoB/CYvDIhEArlB8FvBAjEldAAkEoFwBA+iBH2CX4CpB6C3B8CHAZAnBA5BA5EVlF9BO5CGnDArlB8FvBAjEldAAkEoFwBA+iBH2CX4CpB6C3B8CHAZAnBA5BAtET/E5BAzrBsFvBAjEldAAkE4FwBAwvB3FwBAkE6WA","n":"mnC;kb01BoEmCoE+BiEuB6Da0DK6DHqDZ4CrBqC7B4BtCqB/CYvDIhEArlB8FvBAjEldAAkEoFwBA+iBH2Cb4CrB6C9B8CHAXApBA5BA3ER3ExBA9rBsFvBAjEldAAkE4FwBAwvB3FwBAkE6WA","o":"ggC;k7B2db7HvC3HnE1H9FzHbAzCApEAjGA3Ge1G8C1G6EzG2GAgBA+CA8EA6Ga4HyC2HmE0H8FyHcAyCAqEAiGA+Gf6G7C2G7EyG5GAdA5CA3EAxG;6oB2dH2GXoGpB8F3BwFJAdAxBAlCApCTnC7BhClD9BtEAbA1CAtEAlGI9GWtGmB9F2BrFKAcAwBAiCAuCWqCgCmCsDkC4EAcAyCAsEAiG","p":"mnC;yZ43BwDgC+DuBmEa0EKkGbiG1CgGvEgGpGAdA9CA5EA5Gb3HzC7HpE9HhGjIZAtCAhEA1FAzGO3GoBIrEE7EA5M0IvBAjEhhBAAkEsGwBA4qCtGwBAkE6XA;2vBgeFwFP4EZgElBoDxByC7B8BlCiBxCMxFTjF3BApsBmFfsFJyCMoCmB8B8ByB2CmBwDcoEQgFG4F","q":"mnC;yXgcMzFiBxF6BxFyCxFOAoBAiCA+CAkDKyEgBOIsBaA4sBvEa/EIlDZjDpCjD/DhDvFAZAvCAjEA5F;0/BzVsGvBAjEhhBAAkE0IwBAuNU6LnDjCzDvBhEdrEJvGetG+CrG6EpG4GAeA+CA6EA4GcyH0C0HuE4HkG4HcAyCAqEAgGA4CB8DJ8EN+FTuH2C2FA","r":"64B;6cyuB0D2DkEyDyEwDkFqDIAcAsBA+BAsDAAtVvDA1D8HrCFhDV7DhBzEvBHDVNlBX1BfA1jBuJvBAjEjjBAAkE0HwBAwvBzHwBAkE2YA","s":"6xB;2uB0SX9EnC9E5D/EnF/EXAjCAzDA/EA5CEzDMtEWpFcXKlCaAgQkEAsCnIsBjBiCnB0CpBoDtBeA4CA2CK2Cc2CuB2CiCAcA4CJ4Bd8BzB+BnCgCRGxBQ3Ca3DmBtE6BnE4ChEyD7DuEAOAsBAmCAkDYiEoCqE2DuEmF2ESA6BA8CAkEAwDDiEJyERmFZAhPjEA/B8GlBe5BgBrCiB/CkBXAlCAtEdrE3CAZArCK1BgB7B2B9BsChCQDyBP0CX2DjBuE5BqExCiEtD+DlEANApBAjCA/C","t":"0qB;sbnBnEQrEsBtEuCxEqDAOAsBAoCAkDA2mB1HAAiEiJuCqHqNsJAApNsMAAvGrMAAxlBahEyCjEWAiCA2DIuEYApFrBVpCZlDdhEfdA5CA","u":"mnC;isBkFnElCnE9BhEtB5DZzDJ5DIpDa3CsBpC8B3BuCpBgDXwDHiEAslB7FwBAkE+XAAxoBI1Cc3CsB5C+B7CIAaAoBA6BA4ES4EyBA+rBrFwBAkEuXAAj1B4FvBAjE5WA","v":"ggC;okBnBxHAxYs2BjEwBAkEieAAjE/GzBiPvhByN0hB7GwBAkEmTAAjEnEnB","w":"u8C;02B80ByNthBsL2hB7GwBAkEiTAAjEvEnB3Tz2BxHAtN+gBrN9gBxHA5Us2BrEwBAkEidAAjE/GzB0MxhB0NuhB","x":"ggC;+B22BAiEsfAAhExG1ByIlNqLqN7FyBAiEgUAAhElFpBvQrT0Szc0FpBAhErfAAiEyGuBnK6PzN9P8FpBAhE/TAAiEoFgB4SgW7Qia","y":"ggC;8c5BvX+2BjEwBAkEieAAjE/GzB6NvgBqM0gB7GwBAkEmTAAjEnEnBlXh5BvE9JvFtJNJrBZpCtBlD/BJAbAtBAhCAjFKlFcAkP4DA2C7HiChByCL2CSqD2BGIUagBqBsB8BGMSmBc+BoB2CGMQmBc8BmB2C","z":"64B;wCAA6CgbqyB1GAnEJ3FbJHdX9B1JvEAAwR0tBAAhD/ahyBsJAiCEyCKkDQ2DYOKmBeqDyNwEA1BjW","{":"uyB;glBjR3EU5E4B7EiD/EmEASA0BA4CA6DAuSLqDnBsD/BqD5CsDNApBClCChDEAqFoDQqDmBsD+BwD4CAOAqBAoCAkDAsSUuE6ByEiD0EoE2EUA6BAgDAoEAuIAAtF7DAjCLhCf9B3B7BrCAJAhBA1BArCAzUNjDnBtDlC5D/CjELBhBH5BLvCPAFgDjBiD9BoD7CqD3DALAjBA9BA1CA7UetF4CvFIAaAsBA8BA8DAAtF","|":"mc;0JzbAu0D+IAAt0D","}":"uyB;gFjRAuF8DAkCMgCgBgC4B8BuCAKAiBA0BAsCA8UOmDoBwDkC4D+CiEMCkBI6BOyCSAG9CiBhD+BnD8CrD4DAMAkBA+BA0CA0UduF3CwFHAZArBA7BA7DAAuFuIA8ER6E5B8E9C8ElEARAzBA3CA7DArSOvDqBrDoCpDiDjDMAmBBgCB6CBApFvDRrDpBpDlCnD/CANAlBAhCA7CAtSTtE7BxElDzEtE3ERA3BA9CAhEA","~":"yiC;yvBiehCIvCWhDkBxD0BJIZYvBmB/B2BpFkEnFuDPAxBAlCNlCpBhCjChChDBPDxBHxCLxD5IA4BsJqDuJOKsBgBqC0BmDqCMAiBA6BAwCAgCFwCV+CfwDvBKHgBZ2BrBqC7BgF/DoFtDQAuBAiCOiCsBiCoCiCkDCQGwBIuCOwDgJA/BtJvDtJNJrBfnCzBjDnCJAhBA1BAtCA","–":"ggC;8gCqiBA9I3hCAA+I","—":"ggE;8gEqiBA9I3hEAA+I","‘":"0qB;iKw6BaiFsCyFiEiG0FyGaGsCW+DgBwFwBA3FpE5BlFjDFJTbfvBrBjCARAzBQxBuB5BWLmCjBkCtBwB3BcjCKtCL9BfhC3BjCtCnCJAZAtBA/BA3CO/CoBlDkCrDgDAKAgBA0BAqC","’":"0qB;uhB+oCZjFtCxFhEhG1FtGZFpCT9DhBtFtBA6FsE8BoFmDGKScgBwBqBiCAQAyBT2B3BiCTK3BchCsBvB4BbkCJwCK+BiBiC2BkCsCmCKAaAuBAgCA4CN+CnBmDjCuD9CAJAhBA1BArC","“":"ggC;mGw6BaiFsCyFiEiG0FyGaGsCW+DgBwFwBA3FpE5BlFjDFJTbfvBrBjCARAzBQxBuB5BWLmCjBkCtBwB3BcjCKtCL9BfhC3BjCtCnCJAZAtBA/BA3CO/CoBlDkCrDgDAKAgBA0BAqC;qiBw6BaiFsCyFiEiG0FyGaGsCW+DgBwFwBA3FpE5BlFjDFJTbfvBrBjCARAzBQxBuB5BWLmCjBkCtBwB3BcjCKtCL9BfhC3BjCtCnCJAZAtBA/BA3CO/CoBlDkCrDgDAKAgBA0BAqC","”":"ggC;o6B+oCZjFrCxF/D/FxFtGZFpCT9DhBvFvBA6FsE8BmFmDGKScgBuBqBiCAQA0BR2B3BgCTK5BejCsBvB6BbiCJwCMgCgBgC4BkCuCmCKAaAuBAgCA4CN8CnBmDjCqD/CAJAfA1BArC;oe+oCZhFtCzFjE/F1FxGXFpCT7DftFtBA6FsE8BmFmDGKScgBuBqBiCAQA0BR2B3BgCTK5BejCsBvB6BbiCJwCMgCgBgC4BkCuCmCKAaAuBAgCA4CN+CpBmDjCsDhDAJAfAzBApC","·":"2qB;qV+fnCMvCkB1C8B9C0CAIAaAsBA+BMoCkBwC8B2C0C+CIAaAsBA+BAoCLwCjB2C7B+CzCAHAZArBA9BLnCjBvC7B1CzC9CHAZArBA9BA","•":"6sB;sWiZ3DUjE8BxEmD7EsEAOAsBAoCAmDU6D+BkEmDwEuE8EOAqBAoCAkDA4DTkE7ByElD8ErEANArBAnCAlDT5D9BjElDvEtE7ENApBAnCAjDA","£":"ggC;g8B+NA9Nx2BAA2HuE8D+D4D4C6D2B8DS8DPyDxBiFLahBuClKAAqGwFA5B0EpByEZsEHoEeqF4CuF0EwFwG0FeA4CA0EAuGAkCB0CFkDH0DLQDwBJuCRwDZAhTtFA1CkMxFwC3FazCHnCX9BlBxB1BnBlCb1CPlDFzDOzImBlJ2PAApG7OAUlFIrEb3FvC3GRV1BjC","€":"ggC;0BklB8GADmEAsCEuC7GAAqGsHAqByHiCyG8CyFyDyEsEwDkFyC8FwB0GQ+GHkIXKBgBF2BLqCNI5RxFA3BsJ1C4B7CqB/CYlDInDL7CnBvC/BjC5C3B1DrBtEfnFThG4RAApG9RAFtEC7CE1B+RAApG3RAgBvG+BtG8CrG6DpGMAoBA+BA6CA4DKoDe+CyBuCmC4BqKyFAHzSpKrC1KXvDIxDazDoB3D6B7DsC9D6C/DsDjE8DDeL+CR6Eb6GrHA","é":"64B","í":"yjB","ñ":"mnC","á":"ggC","ü":"mnC","à":"ggC","è":"64B","ê":"64B","ô":"ggC","ö":"ggC","ä":"ggC","É":"s1C","Í":"6xB","Ñ":"u8C","Á":"u8C","Ü":"u8C","À":"u8C","Â":"u8C","Ã":"u8C","Ä":"u8C","Å":"u8C","Æ":"ggE;2zBouC9IkBAuEspCAApV1FA/ByNzHW7IGvMAA3e2RA+BoJyFAA3ZxFA9BwJ1RAApgBqPA4FC4EG+DK+COyDwP2FAlBrXlnCAAyE4K2BA2V5cA5M1VwJ1BAxE3aAAyE0H2B;47B6iBAuqB3YtqB","Ç":"u8C","È":"s1C","Ê":"s1C","Ë":"s1C","Ì":"6xB","Î":"6xB","Ï":"6xB","Ð":"u8C;urB6zC0FJyFd0FzBwFnCwF7CwFvDsFjEuF5EAJAfAzBApCA9CAzDAnEA9EJrFfrFxBrFpCpF7CpFxDpFlEpF5EnFJAfAzBAnCA9CAzDAnEA7EAhcI/MAAyEsJ2BA6flLAA0HmLAA+f3K0BAyE;6iC8pBZgJvC6IjE2I5FyIdA5CAzEAxGAzEAAnfgQAAzH/PAA9e4FLkFDkEOqEqBwEmC0EiDIea6CsB0E+ByGAaAwCAmEA6F","Ò":"yjD","Ó":"yjD","Ô":"yjD","Õ":"yjD","Ö":"yjD","×":"+oC;kkBkkBpUnUpGsGoUsUnUkUwGwGkUnUsUoUqGrGnUnUoUrUpGrG","Ø":"yjD;mSgJ5C+CtCoD/ByD1BgEpBoEd2ERgFFqFWgKiC2IsDsH4EgGkG2EwHqD8IgCmKWyHL6GjBmG5BuFzC4GkIiJAjKpM4C7CuCnDgCvD2B9DoBnEexES/EGnFLpFfrF3BrFtCtFjDrF5DtFxEtFlFvFJAfA1BApCA/CAzDApEA/EAtHM3GkBlG6BvF0C1GjIpJA;gbgqBE9FMnFS1EchE6mB+uBjDkEhE+C9E6B5FS9CH9CZ7CnB7C7B7CpC5C7C3CrD3C7DAJAdAxBAjCA5CArDAhEAzE;yoCgqBD4FLmFRyEb+D1mB/uBkDjEiE9C8E5B6FR+CI+Ca8CsB6C6B8CuC6C+C4CwD4CgEAKAeAyBAmCA4CAuDAgEA2E","Ù":"u8C","Ú":"u8C","Û":"u8C","Ý":"u8C","Þ":"muC;khBoG4KzBAzElpBAA0E4K0BAqnC3K2BAyEmpBAAxE3K1BA7JwDA8IX8InC8I1D6InFAZArCA/DAxFPjGtBrFrCvErD1DnE7CpFhClGlBlHNpIA;+zB8qBN8EtB0EpCqEnDkERA5BA7CAjEA/BAAllBoCAqESmE0BiE4CgE6DAUAgCAoDA0E","ß":"mnC;yhBixBMgDiBsD4B6DuCkEKEeMwBUmCcN0Ed0EtB0E9ByEJAdAvBAjCArCTlC7BhClD/BrEAbA1CAtEAnGAv7BlXAAkEkFwBA81Ba6HwC2HmE0H8FwHcAyCAoEAgGAoGNuFrB0ElC6DjDgDhEmC7EuB5FS1GnDJnDbnDtBpD/BAHAZArBA9BG9BWpCiB3CwBhDKJaZuBtB+B/BiFtFiEpFELKlBS9Ba3CAdA1CXrEjCxE1D3EhF7ETA7BAlDAtEAtCEhDIzDSpEWNIrBWAwPkEAsC7IiDxC8DZUAyBM4BgB6B2B+BoCAcA4CHgCXqClB2C1BiDJIZcvBsB/B+BvByB3BmClC6CtCsDDONsBVmCdkDAgBAgD","â":"ggC","ã":"ggC","å":"ggC","æ":"u8C;49Bq8BuGZuGvCuGlEwG5FAZAtCAhEA1FAjF1gBAApDgBpH0CxHOHsBZoCnBmD5BMAkBA+BA0CA4BCsCI+CK0DQUG8BQA5EhChB7ClB3DlBxEpBJAdAvBAjCArEI1EY9EmBlF4BFITWhBmBtB2BhFtDtFtC1FtB/FPvESvEyBxE2CvE4DASA2BA4CA+DYmFoCoGMIiBc6BsByC+BUE6BQgDYmEiBSA0BC6CE8DEmGGAuIH4CZ4CpB0C7B0CHAbArBA9BA1FZxFrCtCrHhEAAkO2K2BoKS0EH+DZqDrB0C9BkDgCyDuBgEcuEK;kdqGkESoF4BWMkCoBZuBdoCdkDfgEAKAgBA0BAoCAoDzEFrEZrE9BDJLfV1BdrCAJAZAtBA/BIzCYzCoBxC4BvCYAoCA;4+B81B/BP9BxB9BxC9BxDATA9BAlDAvEoOAX6JlC0IbAzCA","ç":"64B","ë":"64B","ì":"yjB","î":"yjB","ï":"yjB","ð":"ggC;qO6lC6KoGzFyD7FuCA4GqKlDuJ3E6RqKA3H9L9GyEnE+D1EsDlF6CxFmChG0BvGgB9GMrHAlCN5GpB7FjC/E/ChE7DlD3EnCxFrBtGNzGe1G6C1G0E3GwGAcA0CAuEAmGcgHwCkHoEoH8FqHcAyCAqEAgGA2DD4CLpBmE5B+DpC2D7CuD9PnJ;6oB6bH6FZ0FrByF9BuFJAbAtBAhCAnCTlC9BhClDhCvEAXApCA5DApFIjGY5FqBxF4BpFIAcAsBAgCAqCWqCkCoCwDmC8EAYAmCA0DAiF","ò":"ggC","ó":"ggC","õ":"ggC","÷":"omC;8gC+uBA9Iv7BAA+I;ijBuL5BK/BclCyBrCkCAcA0CK6BcgCyBmCkCsCcA0CA6BJgCbmCxBsCjCAbAzCJ5Bb/BxBlCjCrCbAzCA;ijB64B5BK/BclCyBrCkCAcA0CK6BcgCyBmCkCsCcA0CA6BJgCbmCxBsCjCAbAzCJ5Bb/BxBlCjCrCbAzCA","ø":"ggC;gM8FjDsEnCsFpBwGNyHa4HyC2HmE0H8FyHcAyCAqEAiGAqEF+DTwDhBmDtB2E8G4HArH5KiDpEmCrFqBpGOrHb7HvC3HnE1H9FzHbAzCApEAjGAjEG3DStDgBjDsB5EjH/HA;mX2dA5DEvDoQ4XzB+D/C+DZArCApCTnC7BhClD9BtEAbA1CAtEAlG;6oB2dD0GpQ7XwB3D8C1DYAoCAuCWqCgCmCsDkC4EAcAyCAsEAiG","ù":"mnC","ú":"mnC","û":"mnC","ý":"ggC","þ":"mnC;iIqzClHuBAiEoZAAxVD/FNvF2EuC2GkCIAaAqBA6BAwGdwG5CyGzEwGxGAfA7CA7EA3GbxHxC1HpE7H/F/HZAvCAjEA5FAtHO/GoBIrEE7EA5M0IvBAjEhhBAAkEsGwB;8wBsdL6FjB+F9BiG1CmGLAfA3BAtCAzFVtF/BAnsBmFfsFJ8CYgDqCiD8DoDsFAYAoCA2DAoF","ÿ":"ggC"}},"serifItalic":{"upm":2048,"asc":1825,"desc":-443,"cap":1341,"glyphs":{" ":"ggB","!":"0qB;gZ4FHzBZ5BrB9B7BlCZAtCA1BK5Ba/BuBhC+BAYAqCI2Bc6BqB+B+BkCaAsCA2BH6BZ+BrBkC9BAZArC;sX6zC0NApOv7B7FA","\"":"41B;8pB6zCqMAlJhezEA;6R6zCqMAlJhezEA","#":"ggC;w9B4gBjBtGnQAxJpavGAyJqarTAvJpaxGAyJqa1KAiBuGgMAgHmTzPAkBuG4QAoJuZwGAlJtZqTAoJuZwGAnJtZoKAjBtGrLA9GlT;2U4gBqTA+GmTpTA","$":"ggC;4EmXiEAC9LyB1BsC5BoD7BgE9BKAgBB0BAoCBsGikB/HyElHsFHOXsBlBoC3BkDAKAeAwBAkCcuFyCyFqE2FgG4FaAwCCkEE6FGuBgIkFAtB/H6IVwIzBhDtRhEAJ2KzEwClGoBpFleyIlFyH5FINatBqBpC8BpDAJAbAvBAjCdlG3CtGxEzGtG7GdB1CFxEHrGLvBzIjFAwBwI1GOhGkBrF6B3EuC;0vB2XRuD1BqEHIbWrBmB9B2BJEZOtBY/BgB9FthBoEkBoEmCqEqDsEwEAQA0BA0CA2D;uXigCKhCcnCuBzCiC5CMFgBP4BdsCnB+E+b1DX3DzB5DzC7DvDANAnBAjCA/C","%":"0qD;8TnB7GAwqCs2C+GA;+X+mB7DIrDY7CqBpC4B7BqCnB6CZsDH6DMuEkBmF6BiG0C8GWOiCsBsDoC6EmDQAyBAyCA0DA+DHuDX+CnBsC5B6BnCqB5CanDI5DFlDPxDpBtF5B3EpC/D5CnDrDxC5D5BrEhB7EL;2nBomCdiF9CmFJAZAtBA/BAvCN1CnB5ChC/C9CHdT5CjB1ExBxGAJAhBA1BArCe7E2C/EIAaAsBA+BAwCO4CoB+CiCkD+CIcW2CkBuE0BmGAMAkBA6BAyC;gqC1B9DIrDY7CqBpC4B5BqCpB6CZqDH6DGmDQ6DoBsF6B2EqC+D4CmDsDwC6D6BqEiB8EM+DHuDX8CpBsC3B6BpCqB3CapDI5DLrEjBlF9BjGzC9GVNhCrBrDpC5EnDPAxBAzCAzDA;65CydfkF9CoFJAZAtBA/BAvCN1CnB5ChC/C7CFdV7ChB3ExBzGAJAfA1BApCe5E2ChFIAaAsBA+BAwCO4CoB+CiCkD+CIcW2CkBuE0BmGAMAiBA6BAwC","&":"yjD;gmC8kCJzCb7CvBlDjCtDPJzBfzC1B1DpCVHjCXxDpB9E3BwVjZmEiGqD+FuC2F0BwFxI2BSqDycARpD/I1B/DlIpEtH1E3GjFhGwKjMkKvBTrDvVAhHyI/DzC5ExCvFrCnGnCPAvBAvCAvDA/GYjHkCnH2DtHiFAWAiCAsDA4EKkDeyDwBgEmCwEUOgCsBmDqCyEmDUI6BUiDkBqEwBzDkGjDqHAIAaAoBA6Ba2EsCgFiEmF0FuFWAkCAyDA+EA0DHgEXqEpB4E3BKNgBtB2BpCqCnDAJAbAvBAhC;0hB+qBjElC/DjD9D/D3D5EANArBApCAnDSjE4BnE+CrEiExEQA0BAyCA2DAwDKkEe8EwByFmCKKecwBuBmCgC;ijB+iCIlCWzCmBhD2BvDGHUZgBnBsB5B0HqD0G8DGMUgBgB4BuBuCAgBA+CL8ClBgD9BgD3CkDJAfA1BApCAnDNnDpBnDnClDjDALAjBA9BAzC","'":"sb;6Q6zCqMAlJhezEA","(":"0qB;2PmIGjFW1EiBrEyB9D+BzDuClD6C5CqDtCdnFrGwEjGgG/FuH3F8IAcAyCAqEAgGMsGiBoI4BgKwC6LGKOcauBkBiCuB0C6BoDiC6DuCsEIIYUoBkB4BwBmCgC4CuCmD6C4DqDaMsCmBgE+B0F4CdnFpE3C3E7DhF9EtFjGDHJbTrBX/BhBvCnBhDvBzD3BlEBPJtBNrCTrDXpEfpFjBnGpBlHARA1BA7CA9D",")":"0qB;hGnbeoFoE2C0E6DgF+EsFgGEIKaSsBa8BgBsCoB+CwBwD2BgEEQIuBQsCUsDcoEgBqFoBmGsBmHAUA+BAmDAuEN2FpBmGjC0GhDmHNKpBanCuBhD+BeoFwGzEmGhGgGrH2F5IAbAxCAnEA/FB7CJpDN3DTpEZ3EdlFlB1FpBlGFJNbZvBlBhCtB1C3BpDjC7DtCtEHHXTnBjB3BxBnC/B3CtCnD7C3DpDZLrClB9D9BxF1C","*":"ggC;qMyiCgE+I2TjM1CuU4JA9CtU6T8LgE5I3UjG4UhG/D5I5T4L+CpU3JA2CwU1TlM/D+IwUmG","+":"s2C;wvBqnBAzatGAA0avaAAsGwaAA0auGAAza0aAArG",",":"ggB;+X0CTpE9B1EnDjFxEvFRF3BP9CZhElBA6EiFiC2DuCkC6CYmDT4B5B4BXOlCsBTW5BgCAUAgCI2Ba4BqB4B8B4BaAwCA+BLiChBkC3BmCtCAJAdAvBAlC","-":"0qB;4EsZAyJohBAAxJ",".":"ggB;uU4FHzBZ5BrB9B7BlCZAtCA1BK5Ba/BuBhC+BAYAqCI2Ba6BsB+B+BkCaAsCA2BH6BZ+BrBkC9BAZArC","/":"yjB;gBnB7GAusB01C4GA","0":"ggC;manB/EOpEmBzDiC/C8CpC2D1BwEfqFJkGE+DOsEW+EgBsFoB8FyBsG6B8GkCsHIIYWmBmB4B0BmCkC2C0CmDiD2DwDWAiCAwDA8EAiFLsEnB4D/BiD5CqCzD2BrEiBnFK/FD5DNrEV7EfrFpB/FxBvG5B/GjCxHHHXVlBlB3B1BlCjC1CzClDhD1DxDVAlCAxDA/EA;uzBg+BFoER2DdkDnByC1B+B/BuBtCa3CK7CNjDrBxDnC5DlDLdjB1C5BxExCrGBLHlBL/BP3CVxDZpEfjFjB9FAVAlCAxDAhFMtEkBtE6BvE0CvEKAiBA2BAsCA8DcmEyCyEoE6E+FEQKwBSyCYwDgByEoByFuByG0ByHAYAsCA6DAuF","1":"ggC;shBgF8Q1BTpDhtBAUqDuR2BiMskC/RhGUqD8a8NoDA","2":"ggC;qzBAnzBA0BmJoN2J+GkFgH0FmHmGoH2GEIKWSmBY2BgBmCoB0CuBkD0ByDASA0BA6CA8DNqDrBoDnCkDlDkDNApBAlCAhDA/BDvCL/CRvDbTJ9BhB/DnKjEA6CkQ2FmBoFa2EQmEG8FT+F3BkG/CmGjEARAxBA1CA3DPvEtBtFtCnGrDjHHHXTnBjB1BzBnC/B1CvCnD9C1DrDHDTPjBXvBhB/BrBrC1B7C/BnDpCnNvJ0qBA","3":"ggC;qWnBlDEhEM9EW3FeJEZKtBQ/BYqC0RkEAY3LwBbsChBqDlBoErBeA+CA4FU0F6ByFgDwFoEAWAgCAqDA2EHyDZkDpB2C5BqCrC6B7CsBtDgB9DQlHQckFiJSsEaqE+BqE+CoEiEASA2BA8CA+DNuDlBuDhCwD5CuDNApBAjCAhDA9BDtCL7CRtDZVLhChB/DnKjEA6CkQ4GwBwHmBKAeAwBAmCA8FTiG3BoG/CuGlEARAzBA1CA3DV5EhCjFrDrF5E3FVDlCHxDR/EVyElB0ElC6EnD8EpEANAtBApCAnDJjDZlDtBnD/BpDzCrDjDtD3DvDpExDdA7CA5EA3GA","4":"ggC;kvBoTtDnTjKAuDoT1kBAoBwH+uBw5BgKA/J74B0MArBjI;gvB4pC1lBruBidA+F6hB","5":"ggC;0egxBuGVuG/ByGpDyG1EATA7BAhDArEHxDbzDrB1D9BzDvC3D/C3DzD5DjE5DHAZApBA5BApCA7CArDA9DAvKW3JgCsC0RkEAY3LwBXmCZ+Cb0DdcA4CAwFYwFmCwF0DyFiFAYAqCA6DAsFH4DXoDpB2C3BoCpC4B3CoBpDY5DIvGLhGjB/FAqHypBwqBA1BxJ7kBA1E3agHkB2GM","6":"ggC;6dnB7FehG+CnG4EtG4GAcAyCAqEAgGUuI+B6JmDiLuEuMKIcWuBmBgC0B0CmCmDyC4DiDsEyDWAkCAwDA+EA6IZsJvCxCtOjEAV4IzF6CzFevCJzCb5CtB9ChChDzClDnDpD5DvDrEBHDZHnBJ5BNrCP7CTrDV7D4CuBwDwBmEwBgF0BIAcAsBAgCAmFTqF9BuFjDyFtEARAzBA5CA7DNhFpB3FlCrGhD/GZPxCxBjExC7FzDRA1BA7CA9DA;oQ2ZOpFqBtFmCxFiD1FOAoBAiCA+CAoEcsE2CwEwEyEqGAaAqCA+DAuFLuDjBsD9BsDzCuDLAnBA/BA5CA5DHnEV1EnBjF1BXlHHtH","7":"ggC;kRggCjEAwD6T8zBAb5EpzB/uC1IA6xBoqClkBA","8":"ggC;y+BokCR1EzBlF3CzF5DlGNDrBNpCTnDd4CrB6ClC+ChDgD9DALAnBA9BA5CP3GtB5FtC9EtDhEtEjDrFnCrGrBpHNhGU/F+B/FmD7FuEASA4BA+CAkEK8EcsEwBgEkCuD2CiDqDyC+DkCwE2BhCoBnC+BtC0CxCsDAMAiBA4BAwCeuG2CuGyEuGsGwGcAyCAqEAgGAiFHsEZ4DpBgD7BsCpC2B9CiBtDK9D;sb2D+EW8EkC8EwD6E+EAaAuCAiEA2FFmDV6CfqCvB+B7BwBrCiB1CWlDGzEL9DjBrD5B5CxCjCpDvBhEd5EJvFGrDW9CiBtCuBhC+BxBsCjB4CTmDH;uiBkvBkEWmEgCqEsDsE4EAUA+BAoDAwEJgDhBgD1B+CrC+CLAhBA5BAvCAjETlE9BlElDjEtEAVA/BAtDA3EK9CiB9C2B/CsChDKAgBA2BAsCA","9":"ggC;qlB40C+FdkG5CoG3EqGzGAbAzCArEAjGTzI9B9JnDlLxExMHHbVrBjB7BxBvChC/CvCxD9CjEtDTA/BAnDAzEAvFGjFW3EgBrEwBuC6NkEAW3IqBV+BXuCZgDdcA2CAyCK2Cc6CwB8CiCiD2CkDoDmD8DsDuECIEYGqBI6BMqCO6CQqDS8D9CvBxDxBpEvB9ExBHAZArBA7BAjFWnFkCvFwDzF+EAUA6BAkDAqEO6EqBuFoCiGkD0GaOyCuBkEoC8FoDSA2BA4CA+DA;8yB65BNqFpBuFlCyFhD2FNAnBAhCA9CApEZrEvCtEjExE5FAXAlCA1DAlFO9DqB7DkC5DiD5DMAmBA8BA2CA0Ie6I8Cc2O",":":"0qB;2X4FHzBZ5BrB9B7BlCZAtCA1BK5Ba/BuBhC+BAYAqCI2Ba6BsB+B+BkCaAsCA2BH6BZ+BrBkC9BAZArC;wgBu0BHzBZ5BrB9B7BlCZAtCA1BI5Bc/BsBhCgCAYAqCI2Bc6BqB+B+BkCaAsCA2BH6Bb+BpBkC9BAZArC",";":"0qB;kiBu0BHzBZ5BrB9B7BlCZAtCA1BI5Bc/BsBhCgCAYAqCI2Bc6BqB+B+BkCaAsCA2BH6Bb+BpBkC9BAZArC;0Z0CTpE/B1ElDjFxEvFRF3BP9CZhElBA6EiFiC0DuCmC6CYmDT4B5B4BXOlCsBTW5BgCAUAgCI2Ba4BqB4B8B4BaAwCA+BLiChBkC3BmCtCAJAdAvBAlC","<":"s2C;wO+oBAkDy7BqdAtGxyBtYyyBtYAtG","=":"s2C;kqC8gBArGx7BAAsG;kqCw6BArGx7BAAsG",">":"s2C;wO0LAuGyyBuYxyBuYAuGy7BpdAjD","?":"ggC;sf8V/EAiC8UoJ6ByDoByDqCwDuDwDwEAUA6BAgDAmEFoDR6CfsCrB+B3BwBjCiBvCW9CGjCF1CPlDb1DlBRN1BpBjDnKjEA+B8PgF6B+EqBgFYgFIsFJ0EZ+DtBoD/BwCxC4BlDiB1DMpELpFjB3E7BnE1C3DrDjDlEzC7EjC1FxB1DZ;iiB4FHzBZ5BrB9B7BlCZArCA1BK5Ba/BuBhC+BAYAqCI2Bc6BqB+B+BkCaAsCA0BH6BZ+BrBkC7BAZAtC","@":"41D;67CvL/ErDhGnDpHlDrI/CTA9BAnDAxEAvHYtImCpJ2DnKmFFKRiBb0BpBsCzBgD/B4DrCqE3CiFAcAwCAqEA+FI0EY+EmBqF4B0FmCgG2CqGmD2G2DgHOIqBYkCoBiD4B8DqC4E4C0FqDwG4DIAaAqBA8BAqCA+CAuDA+DAqFJqFduFxBuFlCyF7C0FtD0FjE4F1EAJAZAtBA9BAxCAjDA1DAnEXvGpCzH3D5IpF7JJFfTxBdpCtB7C3BxDlClExC5E9CVAjCAvDA7EA3BGpBUXgBHsBEwDMqEhD3CzD1CpE5C9E3CHAZApBA5BAnCOrCoBrCkCtCgDAMAiBA4BAwCIkEWgFmB6F2B2GOWqBiCkCuDiD6EUQgCuBoDsCyEsDUG8BQkDcsEoBQAyBAwCAyDAoCAsFLjHjhBhBlGL1ESjC4B3BSA4BA+DUwE+BkFmD2FuEEKKaSuBY+BgByCmBkDuB2D0BoEAUA4BAiDAmEJ+DdiEvBiEjCkE3CmErDoE9DoExEsEHAZArBA5BAtCA9CAvDA/DA3DHhETpEjBzExB7E/BjFtCtF7C1FpDFNTnBhBhCvB9C7B5DpCxE3CtFjDpGAHAXApBA3BApCA5CApDA5DUvG6BrHgDnIoEhJKFaPuBZiClByCvBkD5B4DlCqEvCYAsCA8DAwFAgFK6Fc0GwBsHkCQMyBkB0C6B0D0C;8nCuyBhDInELxEf9E3BpFtCDHJXPpBV5BdpCjB5CpBrDxB7DARA3BA9CAhEKhEe9CyB3BmCRkCI6CYwDmBoE2BIGWUmBgB2BuB","A":"muC;wQqDTpD7WAUqDgH2B0qBwvC+LA0PvvC6H1BVpD1dAWqD+I2B/DmY/gBA5MlY;mtBwrCvV1oBmdA","B":"muC;+nBkvB+FQ4FwBwFyCoFyDAUA+BAmDAuEPoDvBmDxCmDxDkDRA3BA9CAhEA7JAvFhf;umBoF+FS8F4B4F+C2FiEAWAgCAsDA4EVmEhCiEvDgE5E8DTA/BAnDAxEAzLAnG7jB6IHqHD;mBAUqDqI2BiN8pCvK0BUqDuiBAwGHyFb4ErB+D9BgDtCkChDqBxDOjEVxEhC9EvDnF5ExFTB5BHjDNpER8EfiFhCkFpDoFrEAPAxBAxCAxDJrDZpDtBnD/BpDxClDjDnD1DlDnEjDJAZAtBA/BAvCAjDA1DAnEA9XM","C":"s1C;2rBlBpEKtEatEuBxE+BxEyC1EiD3E2D5EmEAgBA+CAgFA+GaoIuCqJgEqK2FsLMGkBU8BgByCsBsD6BiEmC8E0CyFgDeA8CA6EA2GAuNZ+NrC5CpShEAA8KrCsBpDsBjEuBhFuBLAjBA7BAzCAhGX7GnC3H5DxInFDLPfX3BjBtCrBhD1B5DhCvEpClFAbA1CArEAlGa3GuC5GkE9G2F/GYAoCA6DAoFAgEI4Ea0FqBsG8BIGaUqBiB8BuBwEyMiEA5D1TlEpBpFrBxGtB1HtBNApBAnCAhDA","D":"u8C;stCixBP6GvB+FvCgFxDiEvEmDxFqCvGsBxHOjKA3MpoCkJLsHD0EM2EiB4E4B4EwC8EmD8E8DgF0EgFqFAKAgBA0BAqCA+CA0DAoEA+E;gxB6zCiFHkFbkFrBmF9BmFvCoF/CoFzDqFjEAHAZAnBA5BArCA7CArDA7DZ9HpC9I9D9JvF7KLFhBR5BdxCpBnD1B/DjC3EtCtF5CdA7CA5EA3GAheI1KASqDgL2BgN8pCtK0BSqD","E":"muC;kX8uCvK0BUqD8+BAxDhUjEAMyN5DMzEKrFEnGC1NA5F3gB0WA4DgKgEAxE3Z/DADkKzWAhGliBwQAqHCgGG2EKqDOqGwPkEAjFjW7iCAUqD+K2B","F":"muC;8b0lB3FzgB2N1BTpD7jBAUqDkK2BiN8pCvK0BUqDgiCAxDhUjEAMyN5DMxEKtFEnGC5QAlG9iB6bA2DgK6DAvE3Z5DAFkK","G":"u8C;krBjBpEIpEctEsBvEgCvEwCzEiDzE2D3EmEAgBA+CAgFA+GaqIuCsJiEqK2FqLMGkBU6BgB0CsBqD6BkEmC6EyCyFgDeA8CA6EA4GAmOd4N5ClD/RlEAGsKpE6C9E+BzFoBnGM9FX7GnC1H1DxInFFJNhBZ1BhBtCtBhD3B5DhCtErClFAbA1CAvEApGazGsC3GgE/G0FlHWAmCAyDAiFAkDG8DUyEgBoFsBIGYOmBa4BiB+DiWtK0BSsD+eARrDvIzB1EnahF3B5F1BxGxBnHvBPAvBAxCAxDA","H":"u8C;rBAQqDgL2B+M8pCrK0BQqDyhBAPpDlLzB3F9gBunBA4F+gBrK0BQqDyhBAPpDjLzB9M7pCsK1BRpDvhBAQqDkL2BmGqjBtnBAlGpjBsK1BPpD","I":"0qB;iXgFsK1BPpDthBAQqDgL2B+M8pCrK0BQqDyhBAPpDjLzB","J":"64B;unB8uCtK0BSqDogBARpD5JzBjJ7zBvBzG/B3FtC5E/C/DtDhD9DnCrEpB9ENlFO/GoBTK9Bc0CwOiEAK1IWXoBX4BbqCdWA+BA+DYkDoCqC2DuBmF","K":"s1C;86C6zCTpD3JzB3iBtc+bttBsI1BTpDlTA1Z8qB9IpHvFxe4L1BTpD3iBAUqD+K2BiN8pCvK0BUqDyhBATpD/KzBjG7iBsqB8iBtH0BUqD","L":"mnC;mWsFsNA0FC+EIqEM2DS+GuRiEArFhYn9BAUqD+K2BiN8pCvK0BUqD4jBATpDlNzB","M":"0qD;itBAlCAtOioC5LhjCgL1BTpDvcAUqD+K2BiN8pCvK0BUqD8XA8M9/BslB+/BkZATpD/KzBhN7pCwK1BTpD/hBAUqDwL2B6LijC","N":"s1C;kpC8uC/K0BUqDycATpD/KzB9N7uChGAhesrCtMrmCgL1BTpDvcAUqD+K2BiN8pCvK0BUqDoYA+Y5+B","O":"u8C;+sCg0BZuGrC4G/DkHzFuHTA/BAnDAzEAhFZ5FrCzG9DrHxFDLPjBX5BhBzCrBpD1BhE/B3EpCxFAXAnCA3DAnFarGqC1G+D/GwFpHUAgCAmDAyEAiFa8FqC2G+DwHwFEMQkBY6BkByCsBsD2BiEiC4EqCyFAYAmCA2DAkF;upBnBtFQjG0B7G0C1H2DDINWVoBd0BnBmCxB0C5BkDhC0DAUA4BAgDAmEakIqCoJ+DwKuF0LKGiBU2BiBsCsBgD8B4DoCsE2CiFiDcAyCAsEAiGAuFPkGzB8GzC2H1DEHOVWlBe1BoBlCyBzC6BjDiCxDATA3BAhDAlEF7DTlEdtErB5E5BjFjCtFxC3F9ChGJFhBT1BfpCtBhD5B1DlCrEzChFhDbAxCArEAhGA","P":"muC;omBwmB2FM+EgBkE4BuDuC0CkD+B8DkBwEMoFRuE1BsE7CqE9DoERA3BA5CA/DAnJA/G1nB;ib8gB9E7b2N1BTpD7jBAUqDkK2BiN8pCvK0BUqDyhBA6GVgHjCiHvDoH7EAVAhCAtDA5EJvDZxDtBxD/BxDxCzDlDzD1DzDpE1DHAZApBA7BArCA9CAtDA/DA","Q":"u8C;iHkgBakIqCoJ+DwKuF0LKGiBU2BiBsCsBgD8B4DoCsE2CiFiDcAyCAsEAiGAuFPkGzB8GzC2H1DEHOVWlBe1BoBlCyBzC6BjDiCxDATA3BAhDAlER3GzB/H5CjJ7DrKHHXTnBjB3BzBnC/B3CtCnD9C3DrDVF/BNpDZ1EjBmFhH8EvFKDeN0BVmCdYAsCAmFIXjElBL/BP7CV1DXXAlCApDOzDmB7DiClE8CLUjB8B9BiDzCsE7BgDrFShG0B5G2CxH4DDINWVmBd2BlBkCvB0C3BiDhCyDAUA4BAgDAmE;ytCg0BZuGrC4G/DkHzFuHTA/BAnDAzEAhFZ5FrCzG9DrHxFDLPjBX5BhBzCrBpD1BhE/B3EpCxFAXAnCA3DAnFarGqC1G+D/GwFpHUAgCAmDAyEAiFa8FqC2G+DwHwFEMQkBY6BkByCsBsD2BiEiC4EqCyFAYAmCA2DAkF","R":"muC;4b4kBzF3fmL1BTpDrhBAUqDkK2BiN8pCvK0BUqDohBA8GTgH9BiHnDkHxEATA7BAhDArEJ1EhBpE1B3DrCrDjD7C3DvCtE9BjFxBmOvhBmJ1BTpDnTArP4kB;wmBsqB4FW8FgC+FsDkG4EAUA8BAiDAsEHwDbiDrB0C9BkCxC0BhDmBzDWlEInJApG5jB","S":"ggC;4EmXiEAC9LwBzBwC5BwD9BwEhCMAgBA4BAuCAmFUoF6BsFgDwFoEASA0BA2CA6DX6DnCyEJIdYxBoBlC4BLGlBU/BiB3CwBNGnBWhCiB7CwBLIlBY/BmB3C4BJKdgBxB0BlCoCFORoBdkCpB+CAKAaAuBAgCe0F6C2F4E4F0G8FcA0CAuEAkGAuKT6J3BhDtRhEAJ2KpBc9BczCiBnDiBJAZAvBA/BAlEPpEvBrExCtExDANArBApCAlDMjCiBtC4B5CuChDMFgBP4BbuCnBoIvE4HxEKJef0BzBmCpCGNSnBgBjCqB9CAHAbApBA9BHnDZnDpBnD5BrDrCpD7CrDtDrD9DtDfA9CA/EA9GAnEG5EUrFgB/FsBHGXQpBa5BkB","T":"mnC;gLAUqDyN2B+MupClDA5FB/EHlELrDR/DhNlEAwD2T8iCAvD1TnEAUiNnDQjEKhFI9FChDA9MppCiN1BTpD","U":"u8C;mxC8uC9K0BSqDycARpDhLzB5IhyBbzDtBzD9B1DtC3D/C3DvD5D/D7DxE9DdA3CAzEAtGApHYtHmCvH2DxHmFAWAkCAwDA8EUyG+IyyBtK0BSqDwhBARpDhLzB5IpyBTrGK7DcpDuB5CiCpC0C5BoDpB6DXsEHmGYyGoC+G2DqHmFEWKgCSqDa2E","V":"muC;w6C6zCTpDlIzBttB5wClDAtS6wC9H0BUqD6eATpDxKzB0Nl9ByhBm9BvJ0BWqD","W":"0qD;+mC9B9DAjJk4Bjaj4BhEAlM6wChH0BSqDmdARpDhKzB4Iv6B0ay5B8CAuJ15Bma06BpK0BSqD0YARpDxHzB","X":"muC;+uBivB+OhqBoJ1BTpDhgBAUqDoK2B9K2f5Y1fkK1BTpDpbAUqDuJ2Bge8lB3MgkBlJ0BUqD6eATpD/IzB4IxZ+TyZnI0BUqDyZATpDvJzB","Y":"mnC;imBgFiN1BTpD1mBAUqDyN2B8E0brOouBlJ0BUqDmiBATpDjMzB4LlnByYmnB/K0BUqDobATpDtJzBvd7tB","Z":"mnC;24BuuCvMAjHB/FH3ELxDRnElNpEAwD6Ty2BAfrFx2BlpCgPAmECoFKoGOmHUWGiCOwGgQsEA5FpX58BAiB8F","[":"6xB;sHjR2S+pDwcAP9ChTxC3Q9+CkSxCP9C","\\":"yjB;8Js0CkGAsNz1CpGA","]":"6xB;hDjRQ+C+SyC4Q++ChSyCQ+CwcA1S9pD","^":"g2B;of6zCiDA4av7BtGA7VyyB7VxyBrGA","_":"ggC;fvQAsGgiCAArG","`":"0qB;kmB8lClT4QMqC2MA8J/QJhC","a":"ggC;qxBsEiHxBP5C5RA6B4JlF5E9EvD1EhCvEV7DWhEkCpEuDvE8EAUA6BAiDAoEUgG4B+GgDiImEgJIGYQoBa4BmBoCwB4C6BoDmC4DwCSA6BA8CAkEAsHT8G/B6CkCsDA;wvBq0B7CyB5DuBZApCArDR9D5BtE9C9EjEDHHXPnBT3BbnCf3CnBnDrB3DARAzBA1CA5DMtDgBxD4B3DsC9DKAcAwBAiCA0DS4D0B+D2CkE6D","b":"ggC;iTw0CpIwBQ6C4SAzExbjBxGpBvF8C0CwD2CoE8C+E+CIAcAsBA+BAgEVmEjCuEvDyE7EATA5BA/CAnER7F3B9G9C/HhE/IHFXPpBZ3BnBpCvB5C7BrDlC5DxCTA5BA/CAnEAhDG1DQrEc9EoBHEXQlBY3BiB;wP2GgCpBqCd2CRiDFuDSiE6ByE+CkFkEEIIYQoBW4BcoCiB2CoBoDuB4DASA0BA4CA6DLyDhB0D5B2DxC6DJAdAvBAjCAjCJ3CdrDvB/DjCHHXVlBlB1B1B","c":"64B;swB8I/CrC9DvC9ExC5F1CLAhBA3BAvCAhFYnFkCpF2DtFiFAUA+BAmDAwES8F0B4G4C2H6DwIIGYQoBa6BmBoCyB6C8BoDmC6DyCSA2BA4CA8DAyCDoDJgET0EZaJuChB5CrQtDAf8KjC4BtCmB5CYjDInDR7D1BrE3C9E7DDHHXPnBV3BblChB3CpBlDtB3DATA3BA/CAjEG3DUnDgB3CuBnC4B3BoCnB0CXgDHwEM0EmB2E+B6E4C","d":"ggC;+wB66BEiBI2BKoCQ+CSwDYkEa4EesFzJwBQ6CoUA/Ot0CiHxBP5C5RA6B4JlF5E9EvD1EhCvEV9DYhEkCnE0DtEiFAUA4BAgDAmES8F4B6G8C+HgE8IIGYQoBc4BmBoCwB4C8BoDoC4DyCUA4BAgDAmEAwFL6EhB;wvBq0B5CwB/DyBZAvCAlDR5D3BnE7C7EhEDHHXPpBV3BbpChB3CpBpDtB5DARAzBA1CA5DMtDgBxD4B3DsC9DKAcAuBAiCAiCK0CamDuB6DgCIIWamBoB2B6B","e":"64B;+1BwvBJlCfpCzBrCpCvC9CzCzD3CnE5C9E9CHAbBrBD9BDvCD/CHzDHjEHHxEO/DoB/DiC/D+C/DOAmBAiCA8CAiDIyDWgEmBwE2BIEYQqBY6BiB6BzCpDtClExCjFvC9FzCLAhBA5BAvCAjFWlFkCpFyDtF+EAWA+BAqDA0ES2F0B2G4CyH8DyIIGYQmBc2BoBoCyB2C+BkDoC2D0CSAyBA2CA4DA+DNkEpBsEnCyEhDALAhBA5BAvC;4P4dsGgB0GkCgHoDoHqEAOAqBAoCAiDd4D7CoEdA1CAtCN7CpBtDnC7DjDLXjBnC7B3DzCnFBNHlBLjCP7C","f":"yjB;6LnbrKAiO4wCjKAQiD0KuCYkE6B+GgD6GmE2GqFyGUA8BAmDAsEAyEJkEblCnMhDAlBkHnCgB/CK9BN/BlBjChCjC7CDTJ7BTlDZrE5B3JiNAbnFhNA","g":"ggC;kawGiCK2CasDwB+DgCIIYYqBqB4B4B8G0mB7DgBRC3BKVC9BENAnBArDR/D5BvE7CjFjEDHHXPnBT3BblChB3CnBlDtB3DARA1BA3CA9DMtDgBzD4B3DuC7DKAeA0BAmCA;spBgK1CxCtD3CpE7CjFjDHAbArBA9BAhEWlEkCpEwDvE8EAUA6BAgDAoEU+F4BgHgD8HmE+IIGYQqBc4BmBqCwB6C8BqDoC6DyCUA4BAgDAmEAsCBuDJwENwFTKBcHuBJiCPvK77B7BvGnDrGzElG/F/FZAtCAjEA3FAjDG9DO1EavFkBHETKjBUxBakBoO6CAoC7H6ClCsDvB8DdwEJ8DQiEwBoEuCuEwDCSK0BO4CW6D","h":"ggC;uTw0CrHwBQ6CgSAzGnlBf3E8CqD4DsDwEsDqFuDMAgBA4BAsCAmDNkDnBmDjCmD/CALAnBA9BA5CDxBL9CDTJ3BP/CVlEdrFjBzGpB3HxB/ImIvBP5C5SAsGskBU0DO+CKoCCyBXgDnCqDZAtCA3CPvDtBnEtChFtDHLThBjB3BvBvC9GxnBpKA","i":"yjB;oSsE6JxBP5CtUAyJs2BhIyBQ6C2SA;2f+tCHtBXzBnB3B3B9BVAjCAtBIzBY3BoB9B4BAWAiCIwBY0BoB4B4B+BWAiCAwBH0BX4BnB+B3BAVAjC","j":"yjB;1DnbhFQ9EsBiC2L+CAe7G+BnBwCNiCQkCwBoCwCqCwDCSKyBO4CW4D0Kg8BxIyBQ6CmTA7Kl9BzBpG1ClG3DlG3EjGRAzBA1CA5DA;ugB+tCHtBXzBnB3B3B9BVAjCAtBIzBY3BoB9B4BAWAiCIwBY0BoB4B4B+BWAiCAwBH0BX4BnB+B3BAVAjC","k":"64B;2Sw0CtIwBQ6CiTA3Kv8B4a+Z7F2BQ6CoSAP5ChFtBrSxRmP1gBkGtBP5C3OAzN+dnJ1I7DnVrKA","l":"yjB;+RsE6JxBP5CtUA6Ow0ChIwBQ6C2SA","m":"u8C;y2B0uByCkDqDqDmEyD+E2DKAeAwBAmCA2CN4CnB8ChCgD9CALAlBA/BA3CDjCN1DDRH3BP9CX/DbnFhBrGpBxHvB1ImIxBR5C5SAuGskBUwDO8CKqCC2BVgD9BoDVAjCA1BJpCf7CzBvDpCLPlBxB9BxC1CxDFbN1ClG/jBrKAsGskBW4DQ+CImCEwBVgDhCoDXAlCA1BLrCf/C3B1DtCLPjBvB9BtC1CvDDbNzClG/jBrKAyJs2BrHyBQ6CsRA3BjMyCmDuDqDmEwDiF2DKAcAwBAkCA6CN6CpB+CjCgDhDANAnBAjCA9C","n":"ggC;mvB4uBXgDnCqDZAtCA1CPvDtBpEvChFtDHLThBjB5BxBxC7GrnBrKAyJu2BrHyBQ6CsRA1B/LgDsD4DsDwEsDoFsDKAiBA2BAsCAmDNkDnBmDjCmD/CALAnBA9BA5CDxBL9CDTJ3BP/CVlEdrFjBzGpB3HxB/ImIvBP5C5SAsGskBU0DO+CKoCCyB","o":"ggC;6OoVOnEmBpEiCrE8CtEMAkBA6BAyCAkDS4D2BoE8C8EgEEIIYQoBU2BcoCgB2CoBoDsB2DASA2BA8CA+DNqElBsEhCuE7CuELAlBA7BA1CAjDR1D3BnE5C5E/DBHJXNnBT1BbnCf1ClBnDrB1DARA3BA7CAhE;2anBpFazFwC5FmEjG6FAWAkCAyDA+ESwF0BqG2CoH4DkIIEWQmBY2BiBmCsB0C2BkD+ByDqCUA4BAgDAmEAqFZ0FvC6FlEkG5FAVAjCAxDA9ERvFzBpG1CnH3DjIHDVPlBX1BhBlCrBzC1BjD9BxDpCTA3BA/CAlEA","p":"ggC;yOEVzF/CpRgKvBP9C7bAQ+CyHwB2NmtCtGyBQ6CyQAlBvJqF6EiFwD6EiCwEW8DVkEjCoEtDwE7EATA5BAhDAnER/F5B/G7C9HjE/IHFXPnBZ3BlBpCvB3C7BpDlC3DvCRA5BA9CAjEA1DGrFULElBO;iQ2GkCpBuCd6CRkDFqDS8D4BoE6C6EgEEIIYQqBW6BaqCiB6CoBqDuB8DASAyBA2CA4DLwDf0D3B4DtC6DJAbAtBAhCA/BJ3CdtDvBjEjCHHTVjBlBvB1B","q":"ggC;ma2GwCGiDOyDaiEiBYQmCuByH2qBrGoBrGOpDR5D1BpE7C5E9DBHJXNnBT3BZnCd1ClBnDpB3DARA1BA7CA9DMzDiB1D4B1DwC3DKAgBA2BAqCA;+pB2G3C7BvD9BnE/B9EjCJAZAvBA/BApEWrE+BtEsDvE0EAUAgCAoDA0ESmG2BiH6CgI+D8IIGYOqBa4BkBqCuB6C6BqDiC6DuCUA+BAoDAwEA2CD6DJ6EP8FXIBYFmBH4BNxOvwCyHvBP9ClSAqE6XqCkK","r":"6xB;otBq8B6CDkCL3CrP1CArC+H7CPxDrBnEtC/EpDHLblBrB9B9B3C1GvmBrKAyJs2BrHyBQ6CqRA9BnN4CyD0D2DwE4DsF6DMAiBA6BAwCA","s":"6xB;orBoRX1EnC1E3DxEnFxEXApCA5DApFA1IgB5I8CyCkO6CAiBxIiBd0BhBmClB2CpBeA6CAmDG6CQqCc+BoBwByBiB+BWoCG0CLgChBmC5BwCxC4CNGlBUhCgB7CsBjD6BjDqCjD+ChDuDAKAeAyBAmCWmEkCoEuDsE8EwEUA6BAkDAqEA2HRiJzBpChN9CAb4GjCyBtCiB3CWhDGzCJ3Cb7CtB/ChCAJAdAvBAlCK5BgB/B0BnCqCtCOHsBVqClBmDzBoD9BkDvCkDhDgDzDAJAdAzBAlC","t":"yjB;wQ8KW5CkC5CSA0BA0EQ8EsBqB9C7DrC7D1B7DhB9DJvCMzCkB1C8B5C0CAKAiBA0BAsCG0CQkEESK4BQ6CWgEemFkBqGqBuHwByI1HAQ6CqIuCyIqNgEApCpNuNAfnFtNAhGpiBb9EHrD","u":"ggC;4QiMY/CoCpDaAuCA4CQwDuBoEuCiFuDGMWiBiB4ByBwC+GwnBsKAxJr2BsHxBP5CrRA2BiM/CrD1DrDvErDnFtDJAhBA1BAtCAlDOjDoBlDkClDgDAMAmBAgCA6CG+BQ6DESI4BQ8CWiEemFiBsGqBwHwB2I9GwBQ6CyRArGpkBTzDN9CJnCBxB","v":"64B;+uBuyBVuC9B0CLEjBKQ6C8LAmB1BOnCJ9CfnDzBzDnC9DtapqBxEA5L03BhHyBS6CgQAiJ3tByPsZ4BmDoBiDYgDI6C","w":"s1C;o4BnBjEA3H2mB7T1mBrEA1K03BrGyBQ6CqPAmIlsBqTylB2EA0H5lBqMqYyBuDkBiDU6CIwCVuC9B0CLEjBKQ6C8LAmB1BOnCJtCfjDzB3DnCtE","x":"64B;8IoFUvBgCdP5CxLAXiBH0BIiBYwBmB+B4BsCKIaawBqBgC8BiR8P3K2Y1GyBQ6CwPAiJrW4HsHoHmIAMAmBJWZcTG9BWQ6CiLAgBlBKvBRjCxB1C3CnD3D5DrNxMgMvboHpBP5C/PAtKgZ1KnKrDxDnDhEAPArB","y":"64B;oD46BgQAiJ3tB2OsZ4BsDoBkDY+CI0CTuC/B0CLEjBKQ6C8LAoB1BMnCJ1CfnDzBzDnClE3Y1pBtHzL/HzKPJvBbxCvBxDhCJAbAvBAhCA7EItEcqC2M6CAgB/FiChBiDLkCIkCamCqBoC8BoCqCoC+CqCuDqC+D6CkFtL01B/GyB","z":"6xB;tBAS6CojB+yBpJApEJ5FbLHjBXtDtI9CA6C0PomBAPhDjjB1yBqMAqEM6FmBSK0BiB4EmJ+CAvEjR","{":"mzB;+WjRrDOtDqBrDoCrDiDAMAmBA+BA4CQiFoDuSOuEJwCfyC1ByCrCwCLAhBC7BExCEQ6CmDK8CWwCmBkC0B8BiCwBwCkBgDasDoDsSqBuEqCyEsD0EsE2EQAyBAyCAyDAuIAP9C7DA7CN7CnB9CjC/C/CBNHnBLhCP7C1DzUdjD7BtD1C5DxDjELBhBH3BLvCPAFoCbqCvBuClCwC7CAJAdAvBAjCJvD1D7UP5ES3DyB1C4CzB4DR8DAP9C","|":"mjB;2QzbAu0DsGAAt0D","}":"mzB;oCjRQ+C8DA8CO8CoB+CkCgDgDCOImBMkCQ8C2D8UekD6BwD2C4DwDkEMCkBI6BOyCSAGlCcpCwBtCoCxC8CAKAeAwBAmCIoD2D0UQ6EHkCXmCpBmC3BkCJAZAtBA/BA7DAQ+CwIAmDF4CTqCf8BtBwB7BiBnCUzCGhDPnFnDrSLpEM1CiBzC8BvCyCtCKAgBB2BBsCBP5CxDRzDvB5DrC7DpDBNHrBLlCPjDnDtSpBrErCxEtD1EvE3EPAvBAtCAtDA","~":"olC;uyBsftDQ1DsB/DsClEqD/E6D1F2DRA5BAtCNrCnBtCjCtC/CBPDxBHxCLzDpGAgB4F+BwF6CoF2DgFOAsBAqCAoDAgCHwCT+ClBwDxBKHcXuBlBiC3BqFjEoFtDSA0BAmCOoCmBsCiCsC8CCSIyBM2CQ4DuGA5BnInDvINJnBbhCvB7ChCJAfAxBAnCA","–":"ggC;8gCghBArG3hCAAsG","—":"6xD;uyDghBArGpzDAAsG","‘":"0qB;8S6+BUqEgC2EmDkFyEwFSG4BQ+CaiEmBA5EhFhCzDrClC7CXlDU3B6B3BYNmCrBUV6B/BAVA9BH1BZ3BpB3B7B3BZAvCA9BMhCgBjC6BlCuCAKAeAwBAmC","’":"0qB;4mByqCTpE/B1ElDjFxEvFRF3BP9CZhElBA6EiFiC0DsCmC8CYmDT4B5B4BXOlCsBTW5BgCAWA+BI2Ba4BqB4B8B4BaAwCA+BLiCfkC5BmCtCAJAdAvBAlC","“":"mnC;ysB6+BUqE+B2EoDkFyEwFSG4BQ+CaiEmBA5EhFhC1DrCjC7CXlDU3B6B3BYNmCrBUV6B/BAVA9BH1BZ3BpB3B7B3BZAvCA9BMhCgBjC6BlCuCAKAeAwBAmC;4S6+BUqEgC2EmDkFyEwFSG4BQ+CaiEmBA5EhFhCzDrClC7CXlDU3B6B3BYNmCrBUV6B/BAVA9BH1BZ3BpB3B7B3BZAvCA9BMhCgBjC6BlCuCAKAeAwBAmC","”":"mnC;4mByqCTpE/B1ElDjFxEvFRF3BP9CZhElBA6EiFiC0DsCmC8CYmDT4B5B4BXOlCsBTW5BgCAWA+BI2Ba4BqB4B8B4BaAwCA+BLiCfkC5BmCtCAJAdAvBAlC;ygCyqCTpE9B1EnDjFxEvFRF3BP9CZhElBA6EiFiC2DsCkC8CYmDT4B5B4BXOlCsBTW5BgCAWA+BI2Ba4BqB4B8B4BaAwCA+BLiCfkC5BmCtCAJAdAvBAlC","·":"ggB","•":"6sB;+mBsqBRrDzBzD5C/D7DnELAlBA/BA5CApDSzD2B/D4CnE8DAMAoBA+BA6CSsD2B0D4CgE8DoEMAmBAgCA4CAqDR2D1B+D3CqE7DALAnBA9BA5C","£":"ggC;23B0J1BzJr0BAoBqH4FuE8CuC6CgD6CyD8CmEAKAcAyBAkCLiEjBuFjKAekF+HAlB6FL0FgBgH+CkH+EqH+GuHeA4CA0EAuGA4IViJ/B5CrRhEAN2LnBW5BYrCa7CcZApCAzEb1ExC3EnE7E/FAZArCA9DAvFI3IsRAdjFrQAJ9FR1EX9CtBrDjC7D3CnELJlBZ9BvB1C/B","€":"ggC;kM6zBqDsIiFoI6GmIyIkIaAwCAkEA4FAyCBmDH2DNqERMDmBJ+BT2CZxC3PnEAIqItBsBhCsBxCuBjDuBdA5CAzEb/ExCrFnE1F/FHbV1ClBtEzBnG8VAbhFlWA7BnKoWAdjF7VAHpGQtFwBrFuCrFwDpFOAqBAoCAiDA4CImDWwDmB+D0BUU+B+BqD+JmEApDjRjF3BpFlBtFXzFHrGevG+C1G6E7G4GAcAyCAoEAgGEwD/GAekFyGAYsFkB8EzGAciF","é":"64B","í":"yjB","ñ":"ggC","á":"ggC","ü":"ggC","à":"ggC","è":"64B","ê":"64B","ô":"ggC","ö":"ggC","ä":"ggC","É":"muC","Í":"0qB","Ñ":"s1C","Á":"muC","Ü":"u8C","À":"muC","Â":"muC","Ã":"muC","Ä":"muC","Å":"muC;i+Bm8CF9BVlChBtCvB3CVLjCnBgPnsC6H1BVpD1dAWqD+I2B/DmY/gBA5MlYuI1BTpD7WAUqDgH2BopB8sCvC0C1CwEAaAsCO4CuBiDqCqDoDyDKAgBA0BAqCA4CNiDtBqDpCyDnDAJAfAzBApC;mtBwrCvV1oBmdA;i5Bm8CJ2BZ6BtBgC9BmCZArCA1BH5Bb/BrBlC/BAZArCIzBa7BsB/B8BlCYAqCAKA0BI6BcgCqBoC+BAaAwC","Æ":"6xD;+xBmd3ZAlRlYyJ1BRpDjZASqDmI2Bw1BsqC/JkBSqDikCAxDhUjEAMyN5DMzEKrFEnGC1NA5F3gB0WA4DgKgEAxE3Z/DADkKzWAhGliBwQAqHCgGG2EKqDOqGwPkEAjFjW7iCAUqD+K2B;oc6iB2WAuHkqB","Ç":"s1C","È":"muC","Ê":"muC","Ë":"muC","Ì":"0qB","Î":"0qB","Ï":"0qB","Ð":"u8C;gxB6zCiFHkFbkFrBmF9BmFvCoF/CoFzDqFjEAHAZAnBA5BArCA7CArDA7DZ9HpC9I9D9JvF7KLFhBR5BdxCpBnD1B/DjC3EtCtF5CdA7CA5EA3GAheI1KASqDgL2BgGqiBnLAekFoLAiGuiBtK0BSqD;stCixBP6GvB+FvCgFxDiEvEmDxFqCvGsBxHOjKA9F3hBuXAdjFtXA7FthBkJLsHD0EM2EiB4E4B4EwC8EmD8E8DgF0EgFqFAKAgBA0BAqCA+CA0DAoEA+E","Ò":"u8C","Ó":"u8C","Ô":"u8C","Õ":"u8C","Ö":"u8C","×":"s2C;osBgmBxVvVtEwEwV0VvVsV0E0EsVvV0VwVuEvEvVvVwVzVtEvE","Ø":"u8C;upBnBhHStGyB7F4ClF4D5K5KtHA2O2O/CyElCgFnBuFN8FakIqCoJ+DwKuF0LKGiBU2BiBsCsBgD8B4DoCsE2CiFiDcAyCAsEAiGA+GPsGzB4FxCkF1DyKyKmHAnOnOmD1EqChFsBxFO/FF7DTlEdtErB5E5BjFjCtFxC3F9ChGJFhBT1BfpCtBhD5B1DlCrEzChFhDbAxCArEAhGA;+sCg0BR+G3BoGlzBnzB8BrC2CtCwDvCqExCMAkBA+BA0CAiFa8FqC2G+DwHwFEMQkBY6BkByCsBsD2BiEiC4EqCyFAYAmCA2DAkF;+SufQ1GyB7FkzBizB9BsC1CuCxDuCpEyCLAjBA7BAzCAhFZ5FrCzG9DrHxFDLPjBX5BhBzCrBpD1BhE/B3EpCxFAXAnCA3DAnF","Ù":"u8C","Ú":"u8C","Û":"u8C","Ý":"mnC","Þ":"muC;sjBsW2FM+EgBkE4BuDuC0CkD+B8DkBwEMoFRuE1BsE7CqE9DoERA3BA5CA/DAnJA/G1nB;+rB2jC6GVgHjCiHvDoH7EAVAhCAtDA5EJvDZxDtBxD/BxDxCzDlDzD1DzDpE1DHAZApBA7BArCA9CAtDA/DAxMAhC3L2N1BTpD7jBAUqDkK2BiN8pC1J0BUqD4gBATpD/KzB/BlL","ß":"ggC;mqBuwBI7BUhCkBtCyBzCIFaVsBhB8BxBgC7B+BrCgC7C+BrDAJAbAtBA/BXnFlCtFzDxFhF5FVA/BApDA1EAlCE5CIpDS7DWNKtBgBkCgM6CAU7FiC9BgElCaAsCA4CO6CsB+CqCgDoDAMAmBA+BA4CHgCVoClByC1B8CHGXUlBgB3BsB9DiE7D+FAIAaAsBA8BKkEc4DwBoDiC6C0CuCoD+B8DyBuEiBW+EIkEJ8Cb4CvByChCuCJAbAvBAhCA9CHxCXpClBhC3B1BlCtB3CjBlDZ1DlMrlCjTAO6CiJyB+K+9B4B8FmD+FyEgGgGgGWAkCAwDA8EA2EP0EzByEzCwE3DARA3BA9CAhEH1EXpF5HrBhHpCHJVhBnB1B1BrCAJAbAvBAhC","â":"ggC","ã":"ggC","å":"ggC","æ":"s1C;wyCmwBPhDxBzDzChEzDxEHDXHlBP3BVlCb1CjBlDnB1DvBTB5BDhDHpEJPpHGjDS1CcnCoB7B0BtBgChBsCT2CF8DMgEmBkE+BqE4C6BzC3FtEzFlDvF7BrFTpDKtDezDwB5DkCFMPgBZ4BjBuC5CvCxDxClE1C9E3CHAZArBA7BAtDYzDmC7D0DjEkFASA6BA+CAkES8F4B+G8C+HiEgJIGYQoBa4BmBoCwB2C6BoDmC4DwCUA4BAgDAkEAmCFyCPkDZwDlBUN+BtBkDgCuDuB+DcoEK0DN4DlB8DhC+D7CALAfA3BAtC;uYwG2BIoCY4CmBqD2BGGUSgBgBuBsBLmDD0CW+IgCoIsD0H2EiH3C6B5CoB1Ca3CIjDT1D7BlEjD3ErEDHHXPpBV3BZpChB3CnBpDtB5DAPAxBAvCAxDKvDgBxDyBzDoC3DIAaAqBA8BA;ynCswBXuDpC2DXAnCA/CbrDvC1DnEhE7FDXLpCV5DbrFsFiByFmCyFqD4FsEAQAuBAsCAsD","ç":"64B","ë":"64B","ì":"yjB","î":"yjB","ï":"yjB","ð":"ggC;+7BkpBHjFZlFrBnF9BpFtCrF/CtFxDtFjExFfA/CA/EA/GApFazFsC7F+DhGwFAWAgCAqDA2ESmF0BiG2C8G6D4HIEWOmBW2BgBkCqB0CyBiD6ByDkCSA6BA+CAkEAmGX4FnClBgG5BqFrC0E9CgErU3KiBgG2PmI7FiExG6Cc8EmFxB4E7BqEnC+DzCsS4JhB7FrNlHgDvDiDnFmD/GoD5IAXAjCAzDA/E;ujByzB/CPvDvB/DxCvEvDLbhB3C3BvEtCpGAPAxBAzCA1DOjEoBlEiCpE+CrEMAkBA6BAyCAgDQyDyBiEyCyEyDMciB2C4BuEuCmGAQAyBAyCAyDNoElBqEhCsE7CsELAlBA9BA1CA","ò":"ggC","ó":"ggC","õ":"ggC","÷":"omC;grBuiCb3CzCnDTA7BA5CcnD0CAUA8Bc4C0CoDUA+BA4CboDzCATA7B;grBySb3CzCnDTA7BA5CcnD0CAUA8Bc4C0CoDUA+BA4CboDzCATA7B;6iC2tBArGx7BAAsG","ø":"ggC;2anBhEI3DcrDsBhDgCtHvI1GAyKgMlCwDzBgEdqEJ6ESwF0BqG2CoH4DkIIEWQmBY2BiBmCsB0C2BkD+ByDqCUA4BAgDAmEAkEJ6DbuDtBiDhCqHoIwGApK5LmCtDwB7DepEK3ERvFzBpG1CnH3DjIHDVPlBX1BhBlCrBzC1BjD9BxDpCTA3BA/CAlEA;mkB03BjDRxDzBlE3CzE5DBHJXNlBT1BXlCf1CjBlDpBzDARA3BA7CA/DG/DSvDye8iB7B2CpC+B3CkBnDM;+wB8kBVoHte3iB6BvCoC3B2ChBiDLkDS0D0BkE4C2E8DCIKWOmBU2BakCgB0CkBkDsByDASA2BA8CAgE","ù":"ggC","ú":"ggC","û":"ggC","ý":"64B","þ":"ggC;mWoxByF6EoFwD8EiC0EWkEVoEjCyEvD2E7EATA5BA/CAnET7F3B9G/C9HjE9IHFZPpBb5BlBrCxB7C7BrDnC9DxCTA7BAjDArEA3DIrFULElBMVzFjDpRgKvBP9C7bAQ+C2HwB+SqrDpIwBQ6C+SA;yO2GiCpBsCd6CRkDFyDSkE2B0E8CiF+DEIKYQqBY6BcqCmB6CqBsDyB8DASAyBA2CA4DLwDhB0D7B2DxC8DJAfAxBAnCAhCJ3CbxDvBnEhCHHXXlBlB3B3B","ÿ":"64B"}},"serifBoldItalic":{"upm":2048,"asc":1825,"desc":-443,"cap":1341,"glyphs":{" ":"ggB","!":"6xB;+Zoa9FA4Dy5B2SA;kU5BnCMvCkB1C8B9C0CAIAaAsBA+BMoCkBwC8B2C0C+CIAcAqBA+BAoCLwCjB2C7B+CzCAHAZArBA9BLnCjBvC7B1CzC9CHAbApBA9BA","\"":"inC;2vB6zC8OAlKhenFA;yX6zC8OAlKhenFA","#":"ggC;ysB2ZnJ1ZtJAoJ2ZrQAjJ1ZzJAoJ2ZxJAsB2HkLAuG+RtOAsB2H8PA+I6YwJA/I5YsQAgJ6YuJA/I5YwJArB1H7KApG9RiOArB1H;icqzBtG9RsQAwG+R","$":"ggC;ysB00C2IbkI1BvD9TxFANoMhEqCvEoBjFpbwIrFsH/FIPYtBoBtC4BrDAJAdAzBAlCN9FtBnFpCvEnD5DjEhDjFpC/FzB9GdzB3IrGAyBwItGMhGa1FsBpF8BgEwWwFACtNqBxBiC1B2C7BsD/BMAiBA4BBwCAiGmgBjI8EnH2FHQXwBlBuC3BwDAKAiBA2BAsCOqFqB0EoC+DiDoDgE0C6E+B4FoB0GSwBgIuGA;6qB0VFkCVsChB0CvB+CHGZQpBe5BoBtF7ciDkBoDiCqD8CuD6DAMAkBA+BA0C;+YuhCIjCapCoBxC6B1CaRuC1B2E0Y9CV/CrB/ClCjD9CAJAhBA1BAtC","%":"0qD;gWnBrJAwqCs2CuJA;iyBilCFhDP5DpBtF3B3EpC/D3CnDpDxC5D5BnEhB5EL9DItDY7CoBrC6B5BoCpB6CZoDH6DagHwCqHmE2H6FgIWAmCAyDAgFAmEPoEvBqExCqEvDAPAvBAvCAvD;mUq1BK3DgB1CyBxBoCR+BOmCqBuCoC4CkDGaUqCgB+DuBwFAKAgBA0BAqCT4E7B6EXAnCA7BNlCrBrCpCzClDFZTvCdlErB5FAJAfA1BApC;ikDucFhDP5DpBtF3B3EpC/D3CnDpDxC5D5BnEhB5EL9DItDY7CoBrC6B5BoCpB6CZoDH6DagHwCqHmE2H6FgIWAmCAyDAgFAmEPoEvBqExCqEvDAPAvBAvCAvD;mmC2MK3DgB1CyBxBoCR+BOmCqBuCoC4CkDGaUqCgB+DuBwFAKAgBA0BAqCT4E7B6EXAnCA7BNlCrBrCpCzClDFZTvCdlErB5FAJAfA1BApC","&":"yjD;2kC8kCH1CZ/CrBnD9BvDPJtBhBtC1BtDtCTH7BXhDlBrE3BwT9VkDoFwCiF8B6EmB0EnH0BWgE6dAV/D5HzB5B9DzC7ErD9FjE9GJLdfxB3BlCrC6KjM0HxBV9D3WApGwHhErC7EnCzFjCrG/BPAxBAvCAxDAjHYnHmCpH0DrHkFAWAkCAwDA+EMqDgB0D4BgEuCsESO6BmB+CkCmE8CUG6BWiDiBoEwBrCqE1BsEfwEJyEa4EsC+EiEmF0FsFWAkCAwDA+EA0DHgEXsEpB4E3BKNgBtB0BnCqCnDAJAbAvBAhC;qgBkpBlFnD5ErEFNNnBZhCjB9CAJAZAtBA/BQzDwB5DuC9DuDjEOAmBAiCA8CA+FQwFsBkFsC0EoD;mlB+iCKxDevDyBzDmCxDyD+BoDsCkD8C6CqDAKAcAwBAkCJ0Cb4CtB4ChC8CbA1CApCLrCnBrC/BtC7CALAfA3BAtC","'":"yjB;mS6zC8OAlKhenFA","(":"0qB;mVwHU/I8B3HmDrGsEjFrBvGhGqE9F8F7FwH1FgJAcA2CAuEAmGC8CKsDO8DSqEa8EeqFkB4FqBqGEKQcYuBkBgCsB0C2BmDiC4DqCsEIGYWmBiB2BwBmC+B2CqCmD6C0DmDaMuCmBgE+B2F4CrB3HlCzBnClCrCzCvCjDzC1D1CjE5CzE9CjFDRJxBT1CX3DhB7EnB7FvB/G3BhIAXAnCA5DAnF",")":"0qB;xJnbqB4HsE4D8E4FoF0H4FyJESM0BS2Ca6DkB8EqBgGwBiH6BkIAYAsCA8DAuFT+I7B0HhDqGrEiFkBwGmGtEgG9F6FrH0F9IAbAzCAtEAjGB5CJpDN5DRpEZ5EdnFjB5FpBnGDJPbXtBjBhCrBzC1BnD/B5DpCrEHFXVlBhB1BvBlC9B1CrCjD3CzDnDZLtCnBjE/B1F5C","*":"ggC;wnBy3BsBnUrOqCuHiT/T3L3DiO6TuChSyI8HmMuPlRlBoUsOnCzH7SgUmL6D5NjUrCuSrI9HhM","+":"+oC;gqBgmBApZ9IAAqZnZAA+IoZAAsZ+IAArZqZAA9I",",":"ggB;uV0GXjFpCzF7DhGtFxGXFlCR1DflFpBA4F8D2B4EiDGKQccwBmBiCASAyBNyBrB8BTM9BoB9BwBrB6BbkCHuCMiCiBiC4BiCuCkCIAaAsBA8BA2CN8CnBgDjCkD9CAJAhBA1BArC","-":"0qB;2C2YiC8KohBAhC7K",".":"ggB;qL5BnCMvCkB1C8B9C0CAIAaAsBA+BMoCkBwC8B2C0C+CIAaAsBA+BAoCLwCjB2C7B+CzCAHAZArBA9BLnCjBvC7B1CzC9CHAZArBA9BA","/":"yjB;gBnB3IAssBy1C4IA","0":"ggC;49Bu7BD5DNrEV7EfrFpB/FxBvG5B/GjCxHHHXVlBlB3B1BlCjC3CzClDhD1DxDVAjCAxDA9EA9EOpEmB1DiC9C8CpC2D1BwEfqFJkGE+DOuEW8EgBuFqB8FyBuG6B8GkCsHIIYWmBmB2B0BoCiC2CyCkDiD2DwDWAiCAwDA6EAiFLsEnB2D/BiD5CqCzD2BrEiBnFK/F;quB08Bb2IxC8IHAZArBA7BA5CbjD1CrDtEzDlGBPJvBNvCVtDZvEftFlBvGrBtHARA3BA7CAhEEhEKvDU/CatCgB7BqBrBwBZ4BHqCQyC0B6C0CkD4DCIIaMqBQ8BWuCa+CeuDkBgECMEiBI4BMuCQmDS8DWyEYoFAOCqBCkCEiD","1":"ggC;kkB8G+OvBdrFjvBAesFsPwBiL8+B5PtEeqFia8NoIA","2":"ggC;yzBAj1BAiC6L4L2JmLuKwKmL8J8LAWA+BAqDA0ELqDlBoD9BmD3CiDJAdAzBAlCAnFZ1EtC5EjMtFAsDiT+CSuDWiEW0EYMAgBA6BAuCA+FTiG3BoGhDuGlEAPAzBAzCA1DJtDbhExB5EjCtFRV5BjC9CtDjE7EHFXTnBf3BrBnC5B5ClCnDzC3D/CJFbRtBdhCpBzC3BlDhC5DvCrE5CgqBA","3":"ggC;2VnB5GEhGQpFYvEkB6CqU4FActNgBR8BV2CbwDdcA0CAsEUwE6B0EkD4EqEAUA6BAgDAoELyDlByD9ByD1CyDLCjBE9BGzCKlHOsByHiHQwDQiDeyCwBiC+B0BuCmB+CWuDI+DLmDjBkD7BmDzCmDJAfA1BApCAnFZvEtC5EjMtFAsDiTgHwBkImBMAgBA4BAsCA8FTkG5BoG/CuGnEARAxBA1CA1DV9E/BjFrDtF1EzFTD9BHnDPxEVkEnBoEpCsEtDuEzEANAtBApCAnDJjDbjDtBlDjCnDzCnDnDpD5DrDtEtDHAXAnBA3BAnCA5CAnDA3DA","4":"ggC;owBmR9ClRxPA+CmR1iBA4ByJ2vBw5B2MA5Jv3B6JAhCxL;yqBqjC7fxmBiYAqEkYQwCaoDegEoB2E","5":"ggC;ogB8xBiGVmGjCoGvDqG9EATA/BAnDAzEJvDbxDtBzDhC1DxC1DnD1D3D5DrE5DHAZArBA7BArCA/CAvDA/DAtFG7GSNEtBKpCSpDY6CqU4FActNkBX4BXoCX8CZaAuCAqEYsEmCwE2D0EmFAWAiCAsDA6EFyDRiDfyCpBkC3B2BjCmBvCW7CIvBBhCHxCNjDRVHhCb5FA0HqrBorBAnC1MrjBA9D5WkGmBgHM","6":"ggC;2cnB9Fe/F8CjG4EnG2GAcA0CAqEAiGWoIkC0JwDiL+EuMKIcYyBmBkC2B2CmCsD2C+DkDyE0DWAkCAyDA+EA+IV2I/BrDhTtFARkMlEuCzEahCHlCZrCrBtC7BzCrC3C/C9CvD/C/DFdR3CbzEpBvGoEgCmEuBiEagEK6EV+E/BiFtDmF3EATA5BAjDApEN5EtBxFpClGnD7GbPxCvBpEvChGvDRA1BA7CA9DA;yU+ZKlFcnFyBlFkCnFKAcAuBAiCA6CagDuCkDiEoD2FAWAgCAqDA0EL2DhB2D5ByDvCwDJAZAtBA9BA7ET1F9BVlHHtH","7":"ggC;8P87BtFAoE+Xy1BAb9E5tB7uClQAswBknChhBA","8":"ggC;i+B6jCPzEzBhFzCxF1D9FNDrBNpCVlDd0CrB4ClC6ChD+C9DALAnBA9BA5CP3GtB5FtC9EtDhErEjDrFnCrGrBpHN5FW9FkC/FyDjG+EAUA8BAkDAsEUiF8BsFmD6FsEkGSE0BM2CU6DchCwBjCsCpCoDrCkEAMAgBA4BAuCe8F2C+FyEgGqGiGcAyCAsEAiGAqFRsF1BsF3CuF9DAPAxBAzCA1D;+bk5BOhEoB7CiC3B8CR4CY6CmCgD2DkDmFAUA6BAgDAmENmErB+CnC6BjDS1CV3CjC5CvD7C9EATA/BAnDAxE;iSgRUlF6B1DgDlCmEXuDawDqCwD+DwDuFAYAmCA2DAkFTgF3ByD/CmClEWtDZvDrCvD/DxDzFAVAhCAvDA5E","9":"ggC;4kB20C8CH+CXgDnBiD3BmDnCoD5CqDnDsD3DAbAvCApEA9FVrIhCzJrD/K3EnMJHbVvBlBjCzB1CjCpDxC9DhDvEvDVAjCAvDA9EAzJW7IgCsDiTuFASjMwEtCuFZgCImCYoCqBuC6ByCoC2C6C6CsD+C6DGeQ6Ce2EoByGlI9ChIf9EYhFmCnF0DpFiFAUA+BAoDAwEOyEuBqFqC8FoD0GcQwCuBoEuC+FuDSAyBA4CA4DA;0tBm3BJwFf2FzB+FnCkGHAbArBA9BA5CZ/CvClDjEpD3FAVA/BArDA1EKxDgBxDyBvDoCvDKAcAuBAgCAoFUmG6BYsM",":":"0qB;sXonBpCMtCkB1C8B7C0CAIAcAqBA+BMqCiBuC6B4CyC8CIAcAsBAgCAqCLwCjB2C9B8CzCAHAZArBA7BLnCjBvC7B1CzC9CHAbApBA9BA;2O5BnCMvCkB1C8B9C0CAIAaAsBA+BMoCkBwC8B2C0C+CIAaAsBA+BAoCLwCjB2C7B+CzCAHAZArBA9BLnCjBvC7B1CzC9CHAZArBA9BA",";":"0qB;6Z0GXjFpCzF7DhGtFxGXFlCR1DflFpBA4F8D2B4EiDGKQccwBmBiCASAyBNyBrB8BTM9BoB9BwBrB6BbkCHuCMiCiBiC4BiCuCkCIAaAsBA8BA2CN8CnBgDjCkD9CAJAhBA1BArC;8XonBpCMtCkB1C8B7C0CAIAcAqBA+BMqCiBuC6B4CyC8CIAcAsBAgCAqCLwCjB2C9B8CzCAHAZArBA7BLnCjBvC7B1CzC9CHAbApBA9BA","<":"+oC;qG2nBA0Fw7BodA9I9vBjX+vBlXA9I","=":"+oC;8iCmiBA/Iv7BAAgJ;8iC47BA9Iv7BAA+I",">":"+oC;yJsKA+IgwBmX/vBkXA+Iw7BndAzF","?":"ggC;s7BmhCVvFjC3FxD/F9EpGXFnCT1DfnFtBhFrB9DzMtGADyT2GuByDgBkDuB0C+BkCqC2B4CmBmDW0DIiEFgDRyCdmCnB4B1BsB/BgBtCU3CGhDNvEnBLJnBdhEjMxFAwCuS6JoC2JYmGTqG7BuGlDyGrEARA5BA9CAlE;8V5BpCMtCkB1C8B7C0CAIAaAsBA+BMqCkBwC6B2C0C8CIAcAqBA+BAoCLwCjB2C7B+CzCAHAZArBA9BLnCjBvC7B1CzC9CHAbApBA9BA","@":"wqD;48Bo1CiFJkFdoFxBoFlCqF5CsFvDuFhEwF1EAJAZAtBA/BAxCAjDA1DAnEV5GhC5HtD9I5E/JJFZRtBd9BnBxC1BjDhCzDrCnE5CTA9BAlDAvEAlCKrCczCuB3CiCDcL0CvC7BhD9B5DjCrEnCZAvCA3CQ5CwB9CyCjDwDAOAqBAoCAiDM+EmB2FgCuG4CmHGGSQgBeqBoB4ByBiCgCwCqC8C2CaKyCiBmE0B8FsCWAkCAwDA8EAuLVxHrhBZxDT5CJhCDpBGvBUhBgBTuBFyCSgD4BuD+C8DiECIIcMqBS+BWuCciDgBwDmBkEAUA4BAgDAkEH4DX6DpB8D3B8DpCgE5CgEpDgE5DkEbA3CAtEApGA/Gb9H1C7IrE3JlGFLRnBb/BnB3CzBzD/BrErClF1C/FAfA9CA9EA9GSnG2B/G8C7H+D1IIFaNsBZ8BhBsCtB+C3BwDhCgErCYAkCA0DAiFAyDEmEQ2EWqFiBUI4BagDsBmE8BMIkBa8BsB0C+BoD3EhFvDnGtDvHpD1InDVAhCAtDA5EAzHYvImCvJ2DtKkFFKRiBd2BpBsCzBiDhC2DrCuE5CiFAcAwCAoEA8FI0EW+EmBqF0B2FkCgG0CqGiD2GwDgHOIoBYiCoB8C4B4DoCyE6CsFoDmG4DIAYAoBA6BAoCA6CAoDA6DA;ooBgUUjE8BhEOAqBAkCIoCYoCoBsC4B+HwiBtDKjDH3CXvCpBjC5BvBvC1BjE9BxFjClHANApBAnCAjD","A":"s1C;8SyEbxEzYAcyEuG2B4pBouCgPA8PnuC6G1BbxEpiBAcyE0I2B5D2VvdAvL1V;irB8lCtShjB4YA","B":"s1C;qqB4vB0EIgEauDqB4C8BmCsCwB8CeuDKgEPgDrBiDrCiDpDkDNArBApCAlDAxFAlFld;8oBwGoFSkF4BiF8CgFgEAUA6BAgDAmER6D5B8D9C+DlE+DRA5BA9CAjEAjHA/F/hBmGHuFD;woBLxVMjUAYyEkL2ByMsnCvK0BcyE0kBAkHJmGZmFtBoE/BsDxCsClDsB1DQpEVvEhC3EvD9E5ElFTB7BJjDLrET6EfgFnCmFrDqFzEAPAxBAxCAzDJnDdnDvBnDlClD3ClDrDlD/DlDzEjDJAdAvBAlCA3CArDA/DAzEA","C":"s1C;8pBnBvEKvEazEuBzEiC3EyC3EmD7E4D7EqEAgBAgDAgFAgHamIuCmJiEoK2FmLMGkBU8BgB0CsBuD6BkEmC+EyC0FgDgBA8CA8EA4GAuOZkPtCpDhVnFAAkMhCsB7CsBzDuBrEuBJAfAzBApCAxFVnGlCjHxD5HhFDJNfXzBfpCnB9CxBxD7BnEjC9EAZAtCAjEA3FWxGmC3GyD/GiFjHUAgCAoDAyEAuDIoEUgFkB6FyBIGWQmBc2BmB6E4NqFAjEnVlElBrFpB1GpB9HtBPAvBAxCAxDA","D":"u8C;gmCswBL2GnB6F/B8E7CiEzDkDtEmCpFsBhGOpCApM5lCyELmDD8DM8DgBgE4BiEwCkEkDoE6DoEyEsEoFAKAcAyBAkCA2CAqDA+DAyE;suB6zCoFHqFbsFrBsF/BsFvCuFhDuF1DwFlEAHAZAnBA5BArCA7CArDA7DZ9HrC9I9D5JxF5KLFjBR5BdzCpBpD1BhEhC5EtCxF5CfA9CA7EA5GAlaIlMAYyEiL2ByMsnCtK0BayE","E":"s1C;uX0tCtK0BayE4hCA3DpV1FAMyN5DMzEKrFEnGCzIAtF3eyRAyDoJyFAxE3ZxFAHwJxRA1FpgBuLAoHC+FG0EKqDOuGwP2FAnFrX5lCAYyEiL2B","F":"s1C;4iBglBtF3e0N1BXxEpqBAYyEoK2ByMsnCtK0BayEulCA/DxW7FAU6OpCG9DIxFIlHGJAZAtBA/BAzIA5FhhB2WA6D0KyFA/EncxFAB4K","G":"u8C;sE2gBaqIwCsJmEqK6FqLMGkBU+BgB0CsBuD6BmEmCgFyC2FgDgBA+CA8EA8GA0HHwHXqHlBoH1BtDnTnFAC8KhEwC1E4BpFiB9FMrFXjGlC7GzD1HjFDJNfV1BfpCnB/CvB1D5BpEjC/EAbAxCApEA/FWpGgCtGqD1G2E5GUA6BAiDAoEA4HWiHgCoE4XtKgCYoEslBAXnEvI/B5EnbhFtBhGtB9GrB9HrBTA3BA/CAlEAtEItEcxEsBxEgC1EwC1EkD5E0D5EoEAgBAgDA+EAgH","H":"yjD;dAa0EgL0ByMqnCtK2BayE+nBAZxEhL1BtF/eweAuFgftK2BayEioBAZxEjL1BxMpnCwKzBZzEhoBAa0EiL0B8FuhBveA7FthBuKzBZzE","I":"6xB;gdoGuKzBZzE7nBAa0EgL0ByMqnCtK2BayE+nBAZxEhL1B","J":"ggC;qmB0tCtK0BayE2mBAZxE5JzB7IzyBhC5G7D/G1FjHtHpHbAvCAnEA9FAzIQ7GsBsDgTmFAIlLmBpByBfgCRqCFuCM2CoB8C+BkD6CCMGgBI4BOsC","K":"s1C;qdoGkL1BXxEzoBAYyEiL2ByMsnCtK0BayEqnBAZxEtKzB1F3gBgkB4gBhH0BayEyaAZxE1IzBxd5aiWxsBsI1BXxEjYAvS4nB5F5C","L":"muC;sd0GiHAyDC2EE8FI+GMUE4BKqHuRoFAxFpZ5jCAYyEiL2ByMsnCrK0BayEupBAZxEzMzB","M":"6xD;ouBA5CA5NsoC1LjiC+K1BXxE5dAYyEiL2ByMsnCtK0BayE6eAqKz2B4d02BuhBAZxEhLzBxMrnCuK1BXxEhpBAYyEmM2B2LkiC","N":"u8C;ysC0tC9K0BayE6dAZxEhLzBzNztClHA5hBwlCpLn/B+K1BXxE5dAYyEiL2ByMsnCtK0BayEibAmb73B","O":"u8C;gmC20BTiG3BoG/CwGjE2GPAzBAzCA3DAjEZ5EpCtF9DhGtFDLLjBT5BdzCjBpDrBhE1B5E7BxFAXAlCAzDAjFS/F4BlG8CrGiExGQAyBA0CA2DAoEY6EqCwF8DkGuFEMMiBW6BcyCmBoDsBgE2B4E+BuFAYAmCA4DAmF;+nBnBxFSnGyB9G2C1H4DDINYVmBf2BlBmCxB2C5BmDhC0DAUA8BAiDAqEYkIqCmJ6DqKsFuLMGgBU4BgBuCuBkD6B6DmCwE0CmFiDcA4CAwEAqGAyFRoGxB+G1C2H3DEHOXWlBe1BoBlCyB1C6BlDiCzDATA7BAhDApEZjIpCnJ9DvKvF1LJFhBR1BfrCrBhD3B3DjCtEvCjF9CdA1CAxEApGA","P":"muC;moB4nB8EYiFkCmF0DsFiFAUA8BAiDAsEN6DrB6DpCgElDgENArBAnCAlDApEAxGjlB;giB8gB3Eza2N1BVxEpqBAWyEkK2B0MsnCvK0BYyEmhBA+HViIjCiIvDkI9EAVAjCAtDA7EJtDbtDtBvD/BxDzCxDnDzD3D1DrE3DHAZArBA9BAtCA/CAxDAhEA","Q":"u8C;64C4yBPpGtBtHrCvIpDzJHHTTjBjBzBzB/B/BvCvC9C9CrDrDTF7BThDfpErBgChD0DhFwDxDwDlCsDViCEwDMa7E7BT3CV3DZ1EdZAtCAhGYpHqCNOnBoBhCiC7C+CLUhB8B7BiDxCqEjFa5F6BtG8ChH+DDILWTmBb2BjBkCrB0CzBiD7ByDASA4BA8CAiEYkIqCmJ6DqKsFuLMGgBU4BgBuCuBkD6B6DmCwE0CmFiDcA4CAwEAqGAyFRoGxB+G1C2H3DEHOXWlBe1BoBlCyB1C6BlDiCzDATA7BAhDApE;gmC20BTiG3BoG/CwGjE2GPAzBAzCA3DAjEZ5EpCtF9DhGtFDLLjBT5BdzCjBpDrBhE1B5E7BxFAXAlCAzDAjFS/F4BlG8CrGiExGQAyBA0CA2DAoEY6EqCwF8DkGuFEMMiBW6BcyCmBoDsBgE2B4E+BuFAYAmCA4DAmF","R":"s1C;wiBwjBlFnduK1BXxElnBAYyEoK2ByMsnCtK0BayEuhBAkITiI9BgInD+HxEAVA/BArDA1EVhF9BvFpD7FzEpGTF7BPjDZrElByM/emJ1BXxE/YA/MwjB;knBsqBmFUuF+BwFmD4FuEASA4BA6CAgEPgErB8DrC4DpD0DNArBApCAlDApEAjGxiB","S":"mnC;gbnBzGIpGchGsB1F+BgEwWwFACtNwBzBsC1BmD7BiE/BKAeA0BAmCA0EQ2EuB6EsC8EqDAOAoBAkCA+CX6DnCyEJIdYvBqBlC4BLIlBU9BkB3CyBNIlBWhCkB7C0BLIlBa9BsB3C8BJMdiBvB4BlCuCFORsBdoCpBmDAKAcAyBAkCI8Ca+CqB8C6B+CqCgD8C+CsDgD+DgDgBAgDAgFAgHAyKVuK/BvD9TxFANoM3C2BhDmBvDY7DIzDL1DjB5D9B/D1CAJAfA1BApCKhCiBpC2B1CsC/CMFiBT6BfwCrB6PzJKLehB0B3BoCtCGNSrBgBlCqBjDAJAbAvBAhCJrDbtDtBtD/BtDzCtDlDvD3DvDrExDHAbArBA7BAvCAhDAxDAjEA","T":"muC;uKAYyE0N2BwM+mC5DAhCB3CDrDJ/DLNBtBJ1ExPtFAkEuX+kCAjEtXvFAayPrBGnCInDKlEMXAnCA1DAvM5mCgN1BXxE","U":"u8C;uKovCayE2mBAZxEhLzBhH/oBT5DNpDJ7CBpCI9DarDqB7C6BpCqC5B8CpBsDZ+DHmFWyFiC8FsDoG4EEUMgCSoDayEyI2wB9K0BayEwcAZxE5JzBtIlwBrC5HlE3HhGzH/HtHdA7CA3EAzGA1Hc7HwChIoElI+FAaAqCA+DAwFK8Ee0GkHmpB","V":"s1C;i+C6zCXxEnI1BjtBvvChHA5SwvCxG2BYyEmiBAXxE/I1B0M92Bue+2BjI2BYyE","W":"6xD;8rC9B7FA7Jg1BjZ/0BpGA3LyvCjI0BayEojBAZxEjKzB0G7yB6Y6zBoGAwJj0B0WmzBnK0BayEgbAZxEzHzB","X":"s1C;iQoGuJ1BXxE/bAYyEyJ2B6cuhB7O+lBjJ0BayEqmBAZxEpKzB+I9W4T+WtJ0BayEicAZxExJzB/ZjemQnpBmJ1BXxEpmBAYyEqK2BpKoa","Y":"muC;8rBoGgN1BXxEjtBAYyE0N2B+E0bzO4rBjJ0BayE4nBAZxExLzBkL3iB4W4iB9J0BayEwcAZxElJzBjdrrB","Z":"muC;y0BmtC/LApDB7DDpEH5ELPDvBJnElNxFA2DiV66BAlBzGtzB1mC2LA8DC+EK+FO8GUWGiCOwGgQ0FA/FxY5gCAoBkH","[":"0qB;mDjR2S+pDobAXlEjNxCpQt8CoMxCXlE","\\":"yjB;mVnBhNy1C+HAoNx1C","]":"0qB;zGjRYmEkNyCqQu8CnMyCYmEobA1S9pD","^":"+oC;s6BqYzUyvBzUxvB9IA4aw7B0FA4av7B","_":"ggC;xJ5RAgJgiCAA/I","`":"0qB;miB8lC5T4QOqCyQAyIhRL/B","a":"ggC;uzB0F6G/BPzD1VAH0IlCrC7CtCzDvCpEzCJAbAvBAjCA9DWhEkClEwDpE+EAUA8BAkDAsES+F2B+G8C8HgE8IIGYQqBa4BmBqCwB6C6BqDmC6DwCUA6BAiDAqEAoIVuHjCkFqCsDA;+R+VIpDarDsBzD8B1DaAuCAwBK8BeuCyB6CmCEIQWYkBiB0BmGmjBrDyBrESvCR9CzBpD3C3D7DJdZ5CtB3E/BxGAPAxBAvCAxD","b":"ggC;4rB2kBHqDZwDpB0D5B2DZAxCArBJ5BbnCvB3CjCFHPXZlBlB1BhGriBkCrBgEzBQAuBAsCS4C2BmD6C0D+DIec6CsB4EgCyGAQAuBAwCAuD;ictB7DE5EO1FWzGgBJEfO1BWrCemOqwC3FuBWiE6WA3E7anB1GrBtFoCyC8C0CyD0CmE2CKAcAuBAiCA6DVgEjCmEvDsE7EATA5BA/CAnER/FxBhH1ChI3DhJHFVPjBZxBlBhCvBvC5B9ClCtDvCRA1BA5CA9DA","c":"64B;uYnBtFYxFkC3F2D5FiFAUA+BAmDAwESmG4BgH8C8HgE0IIGYOoBa6BiBoCuB4C2BqDiC4DqCSA4BA+CAkEA0CDsDJmEP8EXaHwCbhD/RvEAb2K5B0BlCmBrCW3CI1CRlDzB1D3ClE7DJdd5CxB3ElCxGARAzBA3CA7DMxDgBzD4B3DsC5DKAgBA2BAqCAyCG8CWoDgB2DwBIEUQkBYyBkB4C9D/CpC/DrC7EvC5FvCLAjBA7BAzCA","d":"ggC;oRnBzDW7DiC/DuDnE6EAUA4BAiDAmEQgGwBgHyCgIwD+IIGWQkBcyBmBiCwBwC8B+CoCuDyCSA2BA4CA8DAkGN4EpBG8BW8F8CgR/JwBYiEmbA5OvzCmGxBX3D3UANgJlCvC9CvC1DzCrEzCJAZAtBA/BA;+RkWc7G2CnHYAkCAuBKgCeyCyBiDmCGIQWakBkB0BiGsiBnCsBlE0BPAtBApCR1CzBjD5CtD7DHdZ7CpB1E7BzGAPAvBAtCAvD","e":"64B;g2BwvBPhDxBxDxC/DzDvEHDXHlBP1BTlCb1ChBlDnBzDtBTB5BDjDHpEJH1BBxCGtDQ/CcxCoBhC0BzB+BjBqCV0CHwCI+CUqDkB4DyBGEWOiBYwBgB4C9DlDpClEtC/EtC/FvCLAjBA5BAzCAxFWzFiC3FwD3F8EAWAgCAsDA2ES8F2B4G8C6HgE2IIGWQmBa0BkBkCwByC6BiDkCwDwCQAwBAyCAwDAuENyEpB6EjCgFhDALAjBA5BAxC;qV4f+DeoEiCwEiD4EmEAMAmBAgCA4CT0C9B0CNApBArCZ1CrClD/DvDxFBRH1BN7CT9D","f":"0qB;8No0BjKAYqEyKuCuB0H8BkGmD+F0E6FgG0FWAkCAuDA8EAqFJ0EftC7N/DAXgHxBgB9BK1BN5BnB9BhC/B9CDPHvBPtCTvD5B7J8MAjBvG7MA7NvvC5QA","g":"ggC;oSmWIrDYtDqBzD4B1DaAqCAqBI6BaoCsB4C+BGIQWcmBoB0B2GskB7DmBlEMvCR7CxBnD3CzD3DHdb7CrB3E/B1GAPAvBAxCAvD;6BuTSiGyBkH2CiI2DiJIGWQmBa0BkBiCwByC6BiDkCwDwCSA6BA+CAkEAuFFkGP8GZwHjB3K77B/BtGzDpGnFlG7GjGbAxCApEA/FAnDE/DQ1EYtFkBbQvCuBsB6PwDAoClIuBlBiCnB0CrBoDtBIAaAsBA8BAyEaoFqCGMWmBiB+BwB2CCMIoBKgCQ6CYqEY4DWkDYyCnCvC/CxCzD1CrE3CHAbArBA/BA3DW9DkClEwDpE+EAUA6BAgDAmE","h":"mnC;obiwBkFsF0F6DqGqC6GYkDNoDnBuDhC0D9CALAhBA5BAvCH7DZlF9FlhBoHvBZjEjYAsGyjBUqDM4CKkCCyBL0ChB+B3BkBvCMpCRjDzB5D3CxE5DDLPfV3BhBrCzGjlBzQA0OmzC1FwBWkE6WAnF9c/B/J","i":"yjB;iV0FuHvBVjExYAsJk1B1FwBWkE6WA;6PovCMkCiBqC4BuCwC2CgBA+CAkCLoCfwC3B2CtCAfA/CLhCfpC3BvCrC3CHAXApBA3BAjCMpCgBvC4B1CuCAIAYAqBA4B","j":"yjB;nGnbrFIjFcuCiO+DAwBrH6Cd4BQ8B0BkCyCqC2DCQIsBOsCSqDiK+4B/JkCWkEmbA3Kl9B5BjGlDlGzEnGhGnGVAhCAvDA5EA;4QovCMkCiBqC4BuCwC2CgBA+CAkCLoCfwC3B2CtCAfA/CJhChBpC1BvCtC3CHAXApBA3BAjCMnCgBxC4B1CuCAIAYAqBA4B","k":"ggC;oY2f+VwVrFuBWkEwVAVjE3FrBlP/N8NzhBgFvBVjEzTArKqc3GrEnE9X5QA2OmzC3FwBYkE6WA","l":"yjB;0U0FuHvBVjExYA4OmzC1FwBWkE6WA","m":"yjD;osCqtBH0Cb+BrBkB/BMpBJ5BdnCxB3ClCJPbtBtBtChCrDFbNxClGljB1QAsGyjBUqDO4CIkCCyBJ0Cb+BtBkB/BM5BPrCxB9CzCvDzDDLNjBV5BfzCzGjlBzQAoJi1BxFyBakEwUAFvK0CiDoDgDiEgD2EgDMAmBA+BA4CA6CN+ClBgDhCkD7CALAhBC5BAxC0EuFiF8DwFqC+FY6CN+CpBiDjCmDhDALAlBA9BA3CHnDZ/E9FnhBoHvBZjEjYAsGyjBUqDM4CKkCCyB","n":"mnC;4vBqtBL0ChB+B3BkBvCMpCRjDzB5D3CxE5DDLPfV3BhBrCzGjlBzQAoJi1BxFyBakE8UAP9KkFuF0F+DoGqC4GamDNoDnBuDhCyD7CALAjBA7BAzCD9BHxCPjDV5DtFzeoHvBZjEjYAsGyjBUqDM4CKkCCyB","o":"ggC;2qBinBDwDLiDT0CZkCjB0BpBmBzBW5BIlCT1C3BjD/CzDjEBHHXLnBP3BTnCZ3CdnDjB3DARAzBA1CA5DKzDc1DuB5DgC7DeA2CAmCS2C4BiD8CyDiECIGYMmBO4BUmCY4CemDgB2DASA4BA6CAgE;sZnBtFa1FyC/FkEnG8FAWAkCAwDA+ESwF0BsG4CmH6DiIIEYQmBY4BiBmCsB2C2BmDgC2DqCUA6BAiDAqEAuFZ2FvCgGlEoG7FAVAjCAvDA9ERvFzBpG3CnH5DhIHDXPlBX3BhBlCrB1C1BlD/B1DpCTA5BAhDApEA","p":"ggC;k8BunBPhGvB9GxC9HxD7IHFVPjBZzBnBhCvBxC7B/ClCtDxCRA3BA7CA/DAjFQxEyBD5BX9FrC3OgKvBXhEvhBAYiEwGwBsNkrClGyBY4DyVALzIgEuEiEmDoE+BsEU4DV+DjCmEvDqE9EATA5BA/CAlE;2rB2kBd6G7CqHXArCAnCPvCxB3CzC/CzDjGxiBmCvBwDvBMAmBAuCS6C0BoD4CyD8DIea6CqB0E8ByGAQAwBAwCAwD","q":"ggC;iSmWIrDYtDqBzD4B1DYAqCAqBK+BeuCwBgDmCGIQWcmBmB0ByG6jB/DmBxEM5BJ7Bb9BvB/BhCjC1ClCnDnC7DrCtEAZAtCA/DA1F;4hBq8BsNV0N9BpOtvC4FtBVhE5WAyEmYoB2GsBuFlCtC/CxC5D1CzE5CHAbArBA/BA3DW/DkChEyDpE+EAUA4BAgDAmEQkGwBiHyCgIwD+IIGWQkBa0BmBiCwBwC8BgDmCuDwCSA6BA8CAkEA","r":"6xB;sbkuBkCsD8CwD4D0DwE2DKAeAwBAmCA6CFsCNzDhVtDA3CyIvCJ3CbhDvBrDhCFJTffzBtBnCxGnlB5QAsJk1BpHwBWkEuXA","s":"6xB;qrBySZ5ErC7E/D/ExFjFZArCA9DAxFA5CExDOrEWjFeVK/Bc8CqQkEAenImCtCyC3BgDhBqDL0CK4CiB8C2BgDsCAIAYAqBA4BZ6CvC2DHETMjBUvBcjEsCrDoCnD4CjDsD9C+DAKAgBA0BAqCMmEkB0D6BiDyCwCqD+BiEsB6EcwFI4HP0IvB1ChPjEAZ8GnC8BlEuCZArCArCHpCZnCpBnC7BAbAxCIpBWxBkB5B0B/BMFmBV+BhB4CxB4F1DsFtEGLQhBc7BoBxCAfA/C","t":"yjB;4a0G4CMkEoB0BrE9BjB1CnBxDpBpEtBHAZApBA7BAvDOvDmBzDiC1D8CAMAmBA+BA4CK2DaqF4F2flHAWiE8IuC2IqNkJArCpN8JAjBvG7JA1F5fXtEHhDanDwChDUA4BA","u":"mnC;8VwNMzCiB9B4BjBwCLsCSkD2B8D4C0E+DEKOgBW2BeqC0GilB0QAnJh1B6GxBZjEjWAQgLjFvFzF7DnGrC3GXlDOpDoBtDkCvDgDAMAmBAgCA6CCcEuBIiCMyCESIyBQ4CW4Dc8EiB8FoBiHuBiInHwBakEkYArGvjBTpDL1CJlCBxB","v":"64B;0U66BqJ7oB2M0TgC8DkCsFAQAwBH4BZ+BNMpBgBVGjCUYiEuOAmB1BOnCJ/CfpDzBxDnC7DpbpqB1HA3Mu2B5DwBWkE","w":"s1C;iqCuwBHgCXyBnBoB3BanCUYiEqPAuB/BQhDH7CZhDpBnD5BtDjZpqBtHAtG0hBvSzhBpIA1Ks2B/EwBWkEgTA8HjpBqTojBoGAgHnjBqK0SWwBakCe6CiBuDASA4B","x":"ggC;ubsXpKzI1EzEHPZxBALAlBUxBgCbXhE5NAXiBH0BIqBY0BqBgC4BuCIIcWsBmBgC0B4R+OzMsYrFyBWiE2SAqKpUsGqFiD8CiD2DAQAuBbwBxCeYiEqNAgBlBKvBRvCxB5C3CjD3DtD/M7KoO9bsFpBVhE7SA","y":"64B;m5B62BJ9CdpDzBxDlC9Dtb3sBxG1JzHtJPJzBbzCvB3DjCJAbAvBAhCA/GOXGpCS0CkP4DAoB7H8BhBwCLmCS8CyBuD4CkE4DOYqBmCkC0DiDkFrNu1B5DwBWkE+SAwJ9nBqL4S8B2DkC0FAQAuBH4BZ+BNMpBgBVGjCUYiEuOAmB1BOnC","z":"6xB;zDAQkDogBgyBrEAlEJ3FbLHlBX3D1JvEAiDwRopBARrDngB3xBmFAgCEyCKiDQ0DYQKwBekFkLwEAzE1T","{":"ysB;kZjR7DQ7DuB/DsC/DsDAOAqBAoCAiDO8EgDmRM6DLwCjBwC5BqCzCqCLAfC3BCrCCeqFqDQyDmB4D+BgE4CCOIqBMoCSkDuD0TsBsEuCqEyDmE4EmEUA6BAgDAoEAuIAdtF7DAlCHpCZrCrBvC7BBJFfH1BNrC/DvWflD7BtD7C5D3DhELBjBH5BLzCPAFsCbwCxByClC2C7CAJAdAxBAlCJpDpD/SL5Da/DwCrEcA2CA8DAftF","|":"mc;2IzbAu0D+IAAt0D","}":"ysB;vHjRgBuF8DAmCIqCasCsBuC8BCKGiBI0BOsCiE4WgBmD8BwD4C4D2DiEMCkBI+BO2CSAGpCctCwBzCoC3C8CAKAeAyBAmCKmDoD4SM8DZgEvCqEbAzCA7DAeuFuIAiEP+DtB+DtC8DtDANAlBAjCA7CPjF9CjRL5DWjEmC/CwD7BgFVdpFvDPzDpB1DjC5D9CBNHnBLjCP9CvD1TpBnEtCnEzDpE3EpETA5BA/CAnEA","~":"+oC;+zBiehCIvCWhDkBxD0BJIZYvBmB/B2BpFkEnFuDPAxBAlCNlCpBhCjChChDBPDxBHxCLxD5IA4BsJqDuJOKsBgBqC0BmDqCMAiBA6BAwCAkCH0CVoDlB4DzBOLqBjBoC9BiDzC8CpCyC1BoCf+BJiCOiCsBiCoCiCkDCQGwBIuCOwDgJA/BtJvDtJNJrBfnCzBjDnCJAhBA1BAtCA","–":"ggC;2/BqiBA9I3hCAA+I","—":"ggE;6/DqiBA9I3hEAA+I","‘":"0qB;wO06BYkFsC0F6DiGuFyGYGmCS2DgBmFqBA3F9D1B1EhDFJPbbvBlBhCARAxBOxBsB7BULgClB+BvBqB7BcjCItCLhCfhC5BhCtCjCHAZArBA7BA1CO7CoB/CkCjD+CAKAiBA2BAsC","’":"0qB;imB8oCXjFpCzF7DhGtFxGXFlCR1DflFpBA4F8D2B4EiDGKQccwBmBiCASAyBNyBrB8BTM9BoB9BwBrB6BbkCHuCMiCiBiC4BiCuCkCIAaAsBA8BA2CN8CnBgDjCkD9CAJAhBA1BArC","“":"ggC;kM06BYkFsC0F6DiGuFyGYGmCS2DgBmFqBA3F9D1B1EhDFJPbbvBlBhCARAxBOxBsB7BULgClB+BvBqB7BcjCItCLhCfhC5BhCtCjCHAZArBA7BA1CO7CoB/CkCjD+CAKAiBA2BAsC;smB06BYkFsC0F6DiGuFyGYGmCS2DgBmFqBA3F9D1B1EhDFJPbbvBlBhCARAxBOxBsB7BULgClB+BvBqB7BcjCItCLhCfhC5BhCtCjCHAZArBA7BA1CO7CoB/CkCjD+CAKAiBA2BAsC","”":"ggC;89B8oCXjFrCzF5DhGtFxGXFlCR1DflFpBA4F+D2B2EiDGKQccwBmBiCASAyBNyBrB8BTM9BoB9BwBrB6BbkCHuCMiCgBiC6BiCuCkCIAaAsBA8BA2CN8CnBgDjCkD9CAJAhBA1BArC;0jB8oCXjFrCzF5DhGtFxGXFlCR1DflFpBA4F+D2B2EiDGKQccwBmBiCASAyBNyBrB8BTM9BoB9BwBrB6BbkCHuCMiCgBiC6BiCuCkCIAaAsBA8BA2CN8CnBgDjCkD9CAJAhBA1BArC","·":"ggB","•":"6sB;qXiZ3DUjE8BxEmD7EsEAOAsBAoCAmDU6D+BkEmDwEuE8EOAsBAmCAkDA4DTkE7ByElD8ErEANArBAnCAlDT5D9BjElDvEtE7ENArBAlCAjDA","£":"ggC;y4B2MpC1Mx2BAqB2H8FwE6CsC4CiD6CyD6CoEAKAgBAyBAoCJ6DbsEhKAkBqGwFAlB+FNsFIuDawDqBwD8ByDsCyD+CyDuD0DgE0DIAYAqBA4BAqCA6CAsDA6DAmCB0CFkDH2DNODsBJqCRmDXrDhTtFARkM/EwCrFajEbjE3CnEvEnEpGAZApCA/DAvFGpGsQAjBpGlPAChCAnCJrDdhEzB3ElCtFHHbZrBnB9B5B","€":"ggC;OklB8GAY4EcoE7GAiBqGsHAqDoI+EkI0GgIqI+HcAyCAqEAgGA6GHgIXKBgBF0BLoCN7C5RxFADsJrC4B1CqB7CYjDI5DblExCzEnEhF9FFXRpCd5DpBrF4RAhBpG9RAHdLxBLhCP1CANDpB+RAjBpG3RAH5FO/EoB/EkC9E+C7EMAiBA4BAuCA6DKwDekDyB6CmCyDqKyFAvDzS3KrC5KXtGevG2CxG0EzGsGAcA2CAuEAoGA0BCyBrHA","é":"64B","í":"yjB","ñ":"mnC","á":"ggC","ü":"mnC","à":"ggC","è":"64B","ê":"64B","ô":"ggC","ö":"ggC","ä":"ggC","É":"s1C","Í":"6xB","Ñ":"u8C","Á":"s1C","Ü":"u8C","À":"s1C","Â":"s1C","Ã":"s1C","Ä":"s1C","Å":"s1C","Æ":"64D;4zBouC5IkBYuEqnCA3DpV1FAMyNtHW7IGvMAtF3e2RAyDoJyFAxE3ZxFAHwJ1RA1FpgBqPA2FC6EGgEKiDOoGwP2FAnFrX9lCAYyEiL2B6D2V3ZA7P1VqJ1BXxE/aAYyE6H2B;ozB6iBgHioB9choB","Ç":"s1C","È":"s1C","Ê":"s1C","Ë":"s1C","Ì":"6xB","Î":"6xB","Ï":"6xB","Ð":"u8C;u5CoxBZ9HrC9I9D5JxF5KLFjBR5BdzCpBpD1BhEhC5EtCxF5CfA9CA7EA5GAlaIlMAYyEiL2ByF6f3KAsB0H4KA0F+ftK0BayEygBAoFHqFbsFrBsF/BsFvCuFhDuF1DwFlEAHAZAnBA5BArCA7CArDA7D;gmCswBL2GnB6F/B8E7CiEzDkDtEmCpFsBhGOpCAvFnfiQApBzHjQAtF9eyELmDD8DM8DgBgE4BiEwCkEkDoE6DoEyEsEoFAKAcAyBAkCA2CAqDA+DAyE","Ò":"u8C","Ó":"u8C","Ô":"u8C","Õ":"u8C","Ö":"u8C","×":"+oC;8lBkkBpUnUpGsGoUsUnUkUwGwGkUnUsUoUqGrGnUnUoUrUpGrG","Ø":"u8C;+nBnB1GQjGsBxFsC/EoD1J1JpJAqOqOlD2EnCmFrB4FNoGYkIqCmJ6DqKsFuLMGgBU4BgBuCuBkD6B6DmCwE0CmFiDcA4CAwEAqGAgHPsGxB2FxCkFzDuKuKiJAhPjP+CzEiC/EoBvFO9FZjIpCnJ9DvKvF1LJFhBR1BfrCrBhD3B3DjCtEvCjF9CdA1CAxEApGA;uXqeElEMlD4rB0rB1CiFvD0DpEmClFYjEZ5EpCtF9DhGtFDLLjBT5BdzCjBpDrBhE1B5E7BxFAXAlCAzDAjF;gmC20BNyGxrBxrB0CxEsDpDkE9B+EVoEY6EqCwF8DkGuFEMMiBW6BcyCmBoDsBgE2B4E+BuFAYAmCA4DAmF","Ù":"u8C","Ú":"u8C","Û":"u8C","Ý":"muC","Þ":"muC;ojB0XiFKsEgB2D0BiDqCqCgD2B0DiBoEK+EPkErBiErCgEpD+DPAtBArCArDAzCAxGllB;+uB2jC8GVgHjCkHxDmH/EAVA/BArDA3EJvDZxDtBxD/BzDxCxDjDzD1DzDnE1DHAZApBA5BArCA7CArDA9DAhJA5BvKwKzBZzE9nBAa0EgL0ByMqnCtK2BayE+nBAZxEhL1B3B7J","ß":"ggC;ivBkyBG1BQhCetCoB5CGHSVgBjBqBzBgE3FqDzGAHAXApBA3BZnFrCtF/D1FxF7FVAlCAxDA/EAvFOvGoBLGnBWmC+NkEAiBrI6C3BoDRiCMmCkBoC6BsC0CAKAgBA0BAqCLoDlBmEFKPcbuBnBgCHKZcnBwB5BkC9B4CrBgDboDHuDQ2DsBmEsC2EqDkFMEmBK+BS4CaSiFG8DXmFpCkFbAvCApCVtC/BvCpD1CzEDbNxCXnEhB/FtKv7B9VAWkEsFwBwJ81BmC+H0D2HmF0H2GsHaAuCAgEA2FAuFTqF9BmFlDkFvEATA7BAlDArEF1DPxE1DL1DjB1D5B3DzCALAfA3BArC","â":"ggC","ã":"ggC","å":"ggC","æ":"u8C;q4B4f6CSoDiB2D2BkEmCKOcsBwBoCkCmDAeA8CX0CpC0CNApBAtCZ9CvCrDhE5D3FBRHzBN1CR5D;u3B+3B+BiByCkBoDiB8DkBeA+CAuEN0EpB4ElC8EhDALAhBA5BAxCP/CzBxDxC/D1DvEHDXHlBP3BVlCZ1ChBlDnB1DtBTB9BDjDHtELH1BBxCMxDmB1D+B1D2C5DMAiBA6BAwCAgES0F0BMIgBW4BkBuC0B4C9DlDpCjErC/EvC/FvCLAjBA7BAzCAnHW5FiCtEwD9C8E3C7CtD5ChE3C3E3CLAjBA5BAxCAjEWpEmCxEyD3EgFAUA6BAiDAqEU8F4B8GgD6HmE8IIGaQqBa8BoBsCwB8C8BuDmCgEyCUA8BAkDAsEAkCD+CN2DXuEfIDaLoBT6Bb;+mBwQFkEKsEgBoF0BmGqCkHKMaiBuB4BgCwChEsC5FqCRA3BAxCRhD1BvD3C/D9DBHHVNlBR1BVjCdzChBhDlBxDAPAtBAvCAtDIrDatDsBxD+BzDgBA+CA2BKqCgB8C2ByDsCSayBsC","ç":"64B","ë":"64B","ì":"yjB","î":"yjB","ï":"yjB","ð":"ggC;4gBisChFyDrFuCmB4GoJjD2I5E0TqKrB3HlN9G6F7GkE7HwC7Ia9JR7GzB5H1C3I5D3JHFVPnBbzBlBlCxBzC7BjDnCzDxCTA7BAlDArEArFa1FuChGgEpG0FAUAgCAoDAyEQwFyBkGyC6G0DwHIEWMmBW2BemCmB0CuBkD2ByDgCUA8BAiDAsEAqHZRmElBgE5B4DtC0DxRnJsB8H;6S2RKlDalDuBlD+BlDeA4CAoCS0C4BkD+CwDkECIGYMmBQ2BSmCY2CemDgB0DASA0BA2CA6DH8CX8CpB+C3BgDfA9CAlCRzC3BhD7CxDhEJdb5CtB3E/BxGAPAxBAxCAzD","ò":"ggC","ó":"ggC","õ":"ggC","÷":"omC;4hC+uBA9Iv7BAA+I;+jBuL5BK/BclCyBrCkCAcA0CK6BcgCyBmCkCsCcA0CA6BJgCbmCxBsCjCAbAzCJ5Bb/BxBlCjCrCbAzCA;+jB64B5BK/BclCyBrCkCAcA0CK6BcgCyBmCkCsCcA0CA6BJgCbmCxBsCjCAbAzCJ5Bb/BxBlCjCrCbAzCA","ø":"ggC;sZnB7DIxDWnDmB/C2B1G5H9HAoK8LpCwD1BgEfsEJ8ESwF0BsG4CmH6DiIIEYQmBY4BiBmCsB2C2BmDgC2DqCUA6BAiDAqEA+DHyDXqDnBgD3BwGyH4HA9JxLqCxD0B9DgBrEK3ERvFzBpG3CnH5DhIHDXPlBX3BhBlCrB1C1BlD/B1DpCTA5BAhDApEA;yS2TqXkbjBmDvBqC/BsBrCOlCT1C3BjD/CzDjEBHHXLnBP3BTnCZ3CdnDjB3DARAzBA1CA5D;6a+EmCS0C4BkD6CwDgECIGWMoBQ2BSkCY2CekDgB0DASA4BC8CAgEhX7aoB/C0BlCgCnBqCN","ù":"mnC","ú":"mnC","û":"mnC","ý":"64B","þ":"ggC;47BunBPhGxB/GxC/HxD9IHFVPjBZzBlBjCvBvC5B/ClCvDvCRA1BA7CA/DArBC9BIrCM7CQPGvBWX5GFfN9CZ7EhB7GgKvBXhEvhBAYiEwGwBySmpDlGyBY4DkXAhDxRnDpSJbbzCkC0CgD2C4D4CyE6CKAgBA2BAqCA0DV4DhC+DvDkE5EATA5BAhDApE;qrB2kBHqDXuDnB0D3B4DZAvCApBJ7BftCxB/CnCDHPTXjBjBxBhGliBmCpB+D1BQAuBAuCS6C0BoD2CyD6DIea6CsB2E+ByGAQAwBAyCAwD","ÿ":"64B"}},"sansBold":{"upm":2048,"asc":1854,"desc":-434,"cap":1409,"glyphs":{" ":"yjB","!":"0qB;uc0arOA/Bu9BsSA;iMAA8QgSAA7Q","\"":"28B;uyBk4B1NA1B+fmRA;6Xk4B1NA1B+fiRA","#":"mnC;64B81BpE3UuNAApJrPAjF5X3JAgF6XlTA/E5XxJA+E6X1JAAqJ4LAsE4U9MAAoJ8OAoFiYyJAjFhYmTAoFiY4JAnFhYoKAAnJ;ic81BvE3UqTAsE4U","$":"mnC;slC4Zd3F7C7F3E/FzGjGdB3CB1EFvGHA9K5GAA4K5Ge/GsCnH4DrHkFDYNoCX6DhBoFgQ+CevD4BtDsCrDmDpDOBmBDiCF8CHAuYPGlBIHAhFuBjF8BjFsCjF+CLUf6B5BgDtCoEAOAqBAmCAiDcoF2CsFwEwFoG0FcAyCEoEEgGIAsI6GAArIoEN0Ed+EvBqF/BORoBzBiC3C+C7DEPMxBWxCcxDvQtCX4CpB6C7B8CtC+CJCdExBGlCKA/VWDWDoBH4BPqCT4CbqDf6DnBsErBSX2BlC8CzDgEjFARAzBA3CA7D;wgB0qChFd1D/BjC/CXhEQ/CuBrDIDWPkBV0BhBMDkBL8BT0Cb;k1BwZRqD1B4DHGZOrBa7BiBNErBMnCWlDcA9WoDM6CWsCe+BqBwByBiB6BWmCGuC","%":"6xD;uuDgbV7GjC9GvDhH9EjHVA/BAtDA3EAvFcxF2CvFuExFoGAcAyCAqEAgGWgHgCgHsDiH2EgHYAmCA0DAiFAyFbwF1CuFtEsFlGAbAzCApEAhG;wiBA7MAw5Bi4CiNA;wZi5CyFbyF1CuFrEuFlGAbAxCArEAhGV7GjC9GxDhH9ElHVAhCAtDA5EAtFcvF2CvFwExFoGAcAyCAqEAgGWiHgCgHsDgH2E+GYAkCA0DAiFA;ghDgbH8EV2ElByE1BqEJAbAtBA/BAtCRnCzBjC1C/B3DATA5BAhDApEI7EY1EoBtE4BlEKAcAuBAiCAoCSmCyBiC2CiC2DAUA6BAgDAoE;+hBi9BH6EV2ElBwE1BqEJAZAvBA/BAtCPpCzBjCzC/B1DATA5BAjDApEI7EYzEqBvE4BpEKAcAuBAiCAoCQmC0BkC0CgC4DAUA6BAiDAqE","&":"u8C;0FiYUwE8BkFmD2FuEqGWKiCgBuDyB6EoC/B0EvBuEZoEJkEY+EqCgF6DkFsFoFWAkCAyDA+EAsFTyF7B4FjDgGrEARAxBA1CA3DJxCd/CvBpDjC1DRN1BnB3ChC9D7CVJ/BdpDxB1ElC8G1KsIpKiDkF2CwFoC6F8BoGiNrErCjH3C3GnDrG1D/F2C/B6CtB4CZ8CJ8DIuDYA1M3DftEL/CI3DYrEmBhF2BHIbWrBkB9B0BtFvD5FxChGvBrGPpHavHwCzHmE7H6FAYAoCA4DAoF;s2B8lCJ6BbgCvBiChCmCHAXApBA3BAtCJtCfvC1BvCrCAHAbArBA9Ba3FyCpGqGiD+F0DGIScgBqBqB+BAWAiC;oxBsPtJ2LxH8L1E5CrDrD/B9DVvEQlDwBpDyCvDyD1DOAqBAmCAiDA2EY+FoCQOwBqB","'":"ue;kWk4B1NAzB+fgRA","(":"0qB;+Yxa5E+H3E2JxEuLtEmNAIAaAsBA+BAuCAgDAyDAkESsJ0B2K4CiM6DsNEIQUYkBiBwBsBgC2BuCgC6CqCqDyRA7E/H3E3J1EvLvEnNAHAZArBA5BAtCA9CAvDA/DSnJ0BxK6C9L8DrNEHQVYjBkBxBsBhC2BvCiC9CqCtD",")":"0qB;Exa+EkI4E6J0EwLwEkNAIAaAsBA6BAuCA+CAwDAgERqJ1B2K5CiM9DuNDIPUXkBhBwBrBgC1BuC/B8CpCqDyRA8E9H2E3JyEtLuElNAHAZArBA7BAtCA9CAvDAhERrJzB1K1ChM5DrNDHPTXjBhBxBtB/B1BtC/B9CpCpD","*":"6xB;4e+mC2OwGoEpMzP5D0LpNvLxHjJ4PpJ3PzL2H8LmNzP6DoEqM+OvGjBkRuNA","+":"4qC;usByjBAvZjOAAwZ9YAAgO+YAAwZkOAAvZkZAA/N",",":"yjB;gbkEF/DTvEf/ErBvFHJTdjBvBxBlCxLA8B0CiCsDkCkEoC+EAKAcAwBAiChIAAiTiSA","-":"0qB;gFyZAoPwgBAAnP",".":"yjB;2IAAiTiSAAhT","/":"yjB;oBxCmSq/C8OA7Rp/C","0":"mnC;+hCisBdlL7CpL5ErL1GtLdA7CA5EA1GAhHWlGkClFyDnE+EpDsGrC6HrBmJP0KOmIoB2IiCmJ8C4JGEUQiBWuBiB8BqBoC2B2C8BkDoCWAgCAuDA4EA8DL8DhB6D3B4DtC4DlD4D9D2DxE0DpFALAhBA3BAvCAlDA7DAzEApF;qwBisBRwM5BmNJMfkBzB6BpCyCJAdAxBAlCA1CLzCjB3C5B1CzCDZNxCXlEf7FAXApCA5DApFUtM6BlNKLgBhB2B7BqCxCKAeA0BAmCAwCM0CmB0C+B2C2CEcQwCYqEiB+FAYAmCA0DAkF","1":"mnC;iIAAiN6VAAi8BjVlNA6NiWqO0QAA/qCmUAAhN","2":"mnC;uEAAmMqCmEuDiF0E+F4F4GUQ6BuBgDuCmEuD6IiI8HmJAKAcAuBAiCF2CRqCbgCnB0BzBoB/BcrCS1CG5CL7CjB9C9B9CzCBLFjBH9BLzC1RgB0BmGqDmGiFsG6GsGaAwCAkEA4FAmHZqHtCuHhEyH1FAXAlCA1DAjFJpDb5DxBpEjC3EPPtBzBrCzCpD1DRN3BtB9CnChEnDRNzBpB3ClC5DhDNNrBpBnCnCjDjDDHJXRpBX3B8oBAAtO","3":"mnC;yiCuYHjDXjDpBlD3BnDpCnD3CnDpDpD5DrDdA5CA1EAxGAnHaxHuC9HkElI2FBYJqCN8DTsF8RyBU/CexCoBlC0B3BgCrBqCf2CTgDFmDMqDmBsD+BuD4CAMAoBAgCA6CR+CxBiD1CgD1DkDPAxBAzCA1DAjGAAmO4FA6DM4DmB6D+B6D2CAMAiBA6BAwCL4CjB8C9B+CzCiDLAhBA5BAxCA5CL9CjBjD7BnDzCALDfD3BHrCxRoB0B4FuDgGqFkGkHsGaAuCAiEA2FAgHXoHrCuH7D2HtFAVAhCAtDA5ETnE5BxE/C7EnElFRD1BJ7CR/DXAHkFlBmFtCqFzDuF7EARAxBA1CA1D","4":"mnC;46B+RA9R3QAA+RhoBAAmNmlB+4B0TAAh5B4LAAhN;gqB67BA+BEyCEiDG2DCKCaf9BpBrCzB1C9BjDtUhf4ZA","5":"mnC;0jCqdHxDZzDrB1D9B3DtC7D/C9DxD/DhEjEdA7CA3EAzGA5GYjHoCtH2D5HoFDWJkCTyDZ+EyRuBiB5C2B1CwC1CkDxCKAgBA2BAqCAsDQwDyB2D0C6D2DAQAuBAwCAuDNyDrB4DpC8DnDiENAnBAhCA7CAvDLjDhB5C3BvCvCjRAiDyxB+0BAAhN/kBAtBnWsDuC6D6BmEgByEMuGf4G7CiH9EsH5GAZAxCAlEA7F","6":"mnC;yiC6cfjH9CtH9EzH7G7HbAxCArEAhGA9DK9DiB9D2B/DsChEiDjE4DjEuEjEkFAKAgBA2BAsCAgDA2DAsEAgFI8Fa+FqB8F8B+FsC+F8C+FuD+FgE+FgBA+CA+EA8GA2FT+F7BkGhDsGpEGTQ/BalDmBxExQpCxB6DpC2C/C0B3DSzDb1DzC5DtE/DlGAbA3CAtEApG8BsC4CsC0DuCyEwCMAmBAgCA4CAgGdqG5CwG1E4GxGAZArCAhEAzF;+wBqcN4DpB8DjC8DhD+DLAjBA9BAzCA/CNjDtBnDpCtDnDALAlBA7BA1CO/DsBpEqCxEmD7EMAkBA6BA0CAgDQkD0BmD0CoD2DAOAuBAqCAoD","7":"mnC;yhCkqCnDlF5DnGtEnH/EpIDHLbTrBZ9BjBvCrBhDxBzD7BlEBJHbJtBPhCV1CXlDd5DhBtEATA/BAnDAzEpSAMkGiBoH6BwIwC2JGKQgBa2BmBqCyBgD8B2DmCqEyCgFIKUgBkB0ByBoCgC+CwCyD8CmEsD8E3rBAAuOi8BA","8":"mnC;ojC6YHjDXjDpBlD5BnDnCpD5CpDrDrD5DrDdA7CA3EAzGAzHc5HwC/HqElI+FAYAqCA8DAsFUuE6B4EiDoFoEyFQCyBIyCOyDUAI1DsB5DyCjE2DnE+EAOAsBAoCAkDewF8C4F6E+F2GkGcA0CAsEAkGAmHXsHpCwH5DyHpFAVAjCAvDA9ER5DzBpE1C3E5DlFNBrBJpCNlDTAHqEpBwEvC0E3D4E/EARAzBA3CA7D;gvBghCLkDhBgD5BgDvC+CLAhBA5BAxCA1CFpCR9BdzBpBlB1BdjCPtCF5CG9CQxCelCoB5B0BrB+BdsCT2CF8CM8CkB6C6B8CyCAOAoBAkCA+C;ixBoaFoDV6ChBsCvB+B9BwBrCiB3CWnDGlDNpDrBpDnCrDlDANAnBAjCA/CO5DoB5DkCzD+CzDOAqBAkCAiDAsDOqDqBqDoCoDkDAQAwBAwCAwD","9":"mnC;uiCutBH7FZ5FrB7F7B5FrC7F9C5FvD5F/D5FfA9CA9EA7GA9FUhG8BpGiDvGsEFWPgCbsDlB2EwQqC0B/DsC7CoD3BgER4Dc4D2C8DsE+DmGAcCyCAsECiG1BrC5CtC5DxC7EzCLAlBA9BA3CA9FgBlG+CvG+E1G+GAcAwCAoEA8FIwDYyDoByD4B2DoC2D6C6DoD6D4D8DeA4CAyEAuGA+DJ+DhB+D1B8DtC+DhD8D3D8DvE8DjFAJAhBA1BAtCAhDA5DAtEAlF;8vB45BNmErBsEnCyEjD4ELAjBA5BAzCA9CPhDzBlDzCpD1DANAtBApCAnDO3DmB9DkCjE8CpEMAkBA6BA0CA+CQkDuBsDsC0DsDAMAoBAgCA6C",":":"0qB;qMgvBA0RgSAAzR;qMAAyRgSAAxR",";":"0qB;uMgvBA0RgSAAzR;uekEF/DTvEf/ErBvFHJTdjBvBxBlCvLAgC8CiCwDkCmEkC6EAIAcAsBA+BhIAAyRgSA","<":"4qC;sFogBAkUmgCuYAnOh0BpUi0BnUAlO","=":"4qC;qF00BA+NmgCAA9N;qFmSA6NmgCAA5N",">":"4qC;sF6HAmOg0BoU/zBqUAoOmgCtYAjU","?":"muC;6mCkgCJnDhB1D1BlErCxENJtBfpC1BnDpC3EtDnE7DlEtFBdD5C1QASuDqB6DkCsE6C4EMImBc+BqB4C+BsGoF6FuGAIAaAsBA8BN6CrB+CnCgDjDkDNAnBAhCA7CApDNxDtB7DnCjEnDBLDjBH9BJzC5RY6BuG6D0G6F4G4HgHcA0CAsEAkGAyHZ4HxCkIlEqI7FAXAlCA1DAlF;sbAA8QiSAA7Q","@":"68D;s1DqtBPjGvBhHtC/HvD9IFFVPhBZxBjB9BvBtC5B5CjCpDvCPAxBAvCAxDA7CM/CiB/C4BhDwCAKAeA0BAmCMmELAjCrDpDzDtE7DxFhELAnBA/BA5CA/EahFsClF+DrFyFAWAkCAyDAgFQyFwByGyCwHwDuIIGUOkBayBkBgCuBwC4B8CiCsDsCSA2BA4CA8DA0FV0E/B0DtD0C3EMAuCwJ4JApHzff9EXlENpDDxCY/CmC3CQAuBA4CSqD0B4D2CqE6DKegB2C2ByEqCsGASA0BA4CA6DT6F3B0G/CoHlEiIJEZOtBY9BgBxCoBhDyB1D8BlEkCXAnCA1DAnFA/HZ/IvC9JhE9K3FFLTlBf9BtB1C7BvDnCnEzC/EhD5FAdA7CA5EA3GUvG8BnHiDhIsE5IIDcNsBXgChBwCpBkDzB0D9BoElCYAoCA6DAqFAmJUmJ6BoJgDmJoE8DzH7F9C/G5CnI1CtJzCVA9BApDAzEA7HY5IoC3J2D3KoFFMTiBd4BrBuC5BmDjC8DxCyE9CqFAeA2CAyEAsGIyEY+EoBqF2B0FoC+F2CqGoD0G2DgHOIqBYmCmBiD4B8DmC6E4C0FmDyG2DIAaAsBA8BAuCA+CAwDAiEAiIV8IjC6JxD2K9EGJSfcxBqBpC0B7CgCxDsClE4C5EAbAxCAnEA9F;+sCitBNiDtBoDpCwDnD0DLAjBA5BAxCAjDPzDtB/DtCtEtDJbf1CzBvEnCnGAPArBArCApDMzDkB5D+B7D0ChEMAmBA+BA4CAqCK4CgBmD0B2DqCMUkB8B+BiD2CsEGaUsCiB+DuByFAeA6C","A":"u8C;6mCA5HwWxhBA5HvWtSAkgBi4C4VAggBh4C;muBwqCLrBdjDtB7EDNPrBXnChBjDtBhE1B9E/B5FpC3GqZA1IqZ1CwI","B":"u8C;02CkZH/CbhDrBjD/BhDvClDjDlDzDnDnEnDfA/CA/EA/GAhsBAAi4CqoBAiIVmIjCmIvDoI7EAVAhCArDA5EP9DxBnEzCzEzD/EPDzBJzCR3DZsFnBuFtCwFzDyF7EARA1BA5CA9D;g/Bu/BP+CrB4CrC2CpDyCNAtBApCAnDA/UAA5VkVA8DK4DiB2D2ByDsCAKAiBA2BAsC;kkCyaH8CbyCrBkC9B4BvCqBhDgBxDSlEGrXAAnZiYAsEMqEoBoEgCkE6CAMAoBAgCA6C","C":"u8C;2xBoNgEI2DasDqBiD6B4CsCuC8CiCsD6B+DiQhGvDrGtFpGlHnGjJnGbAzCArEAjGApFMtFkBtF8BxF0CxFsDzFmE3F8E3F0FAKAiBA2BAsCAgDA4DAsEAiFMuFgBwF4ByFwCyFkD2F6D2FyE2FoF6FKAgBA2BAqCAgDA0DAqEAgFAgIXwIrCgJ7DwJtFIXYnCmB5D4BnFnQtE1BsD7CyDjE2DtF6DPAxBAxCAxDAnGfrG7CrG7EtG3GAdA5CAzEAxGazHwC3HmE7H6F9HaAqCA+DAwFA","D":"u8C;i3C2sBVnH/BhIpD7I1E3JJFdPvBZjClB3CvBrD7B/DlCxEvCZArCA9DAvFAzjBAAi4C8fA0FL0Ff4F3B6FvC6FjD+F7DgGxEiGnFAJAfAzBApCA9CAxDAnEA9E;wkC2sBdkH3CoHzEqHtGuHbAxCAnEA/FAhNAAx7B0PAgDIiDYkDqBmD6BqDoCqD6CuDsDuD6DAcA0CAuEAkG","E":"s1C;yIAAi4ColCAAnO5yBAAjWgvBAAnO/uBAAlXs1BAAnO","F":"muC;gb6pCAnbitBAAnOhtBAApgBtSAAi4C+gCAAnO","G":"yjD;syBmNgEI4EayFqBsG6BIGWUkBgB0BuBAmMvVAA0NsmBAArgBtEzDtG5DpI7DnK/DXApCA7DArFArFMvFkBvF8BvFyCzFsD1FiE1F8E3FyFAKAiBA2BAsCAkDA4DAuEAkFMuFiBwF6ByFyC0FoD0FgE2F4E4FuF4FKAiBA2BAsCAiDA4DAuEAkFAsHL2GhBgG5BqFvCyElD8D9DmD1EuCrF/QjF9BsDhDsDlEsDpFuDPAvBAtCAvDAxGfxG9C1G9E1G7GAdA3CAxEAtGcxH0C3HqE7HkGhIaAqCAgEAwFA","H":"u8C;shCAA4lBrmBAA3lBtSAAi4CuSAAhjBsmBAAijBuSAAh4C","I":"yjB;yIAAi4CuSAAh4C","J":"mnC;4gBnB7GYhHoClH2DnHmFDaPwCXkEhB6FqS2CcrDwBrDkCpD4CpDKAiBA0BAsCA4CO6CsB6CqC6CoDAOAoBAmCAgDAmuBxRAAuO+jBAAl8Bf/G9CjH7EtH5GxHbAzCAtEAjGA","K":"u8C;wlCAzfuoB7KpIAjgBtSAAi4CuSAA9nB2nB+nBwVAzlBnlB2oB5yB","L":"muC;yIAAi4CuSAA5pCovBAAnO","M":"0qD;2xCAAs1BAoCCmDCcCyCGqEIgGhC3H5BvGvBnFlB9D7PjxBjNA7PkxB1GuXKzGItFElEC9CAr1BrQAAi4C2YA4PnxBsB3EgD5L+DkOmQ2zByYAAh4C","N":"u8C;m+BArmB6jCQ1EKnEI1DCnDA9zBrQAAi4CiVA+mBrkCZgJJmIAmzBsQAAh4C","O":"yjD;m+CusBVpH/BnItDhJ3E/JJFdPzBblClB7CxBtD9BjEnC3ExCZAxCAlEA9FAnFMpFkBrF+BvF2CzFuDzFmE3F+E7F4FAKAgBA2BAqCAgDA0DAqEAgFMqFkBuF6BwFyCyFqD2FiE4F4E6FwF8FKAgBA0BAqCA+CAyDAoEA+EAoFLsFjBuF7BwFzC0FrD2FjE4F7E8FzFAJAfAzBApCA9CAxDAnEA9E;srCusBboHvCwHnE2H7FgIXApCA5DApFAjDHjDXlDnBnD3BnDnCnD5CpDnDrD3DAbA1CAvEApGcrHyC1HqE9HiGlIYAoCA2DAoFAkDIkDYmDqBmD4BoDqCqD4CqDqDqD6DAeA6CA0EAyG","P":"s1C;gxCm8BPxEtBjFtC5FrDrGHDTJjBRzBZ/BhBvCnB9CvBrD1BTA7BAhDArEA7VAA/etSAAi4CynBAgIdkI1CqIxEuIrGAZAvCAlEA5F;u+B87BHoDX6CpBsC3B+BpCyB5CiBrDW5DGhTAAxcyTA8DQ+DsBgEsCiEqDAOAqBAoCAkD","Q":"yjD;m+CusBHvEZ1ErB7E7B/EtCnF/CrFvDzFhE3FdF9CR5Ef3GrBuBhDiC9C6C7CwD5COAqBAkCAiDAuHUDzM3HpBrHNpFW1FkChGyDvGgFHaXwCpBkE3B4FvEYvEwBzEkCzE8C3EwD3EoE7E8E7E0FAKAeAwBAkCA4CAsDAgEAyEMqFkBuF6BwFyCyFqD2FiE4F4E6FwF8FKAgBA0BAqCA+CAyDAoEA+EAoFLsFjBuF7BwFzC0FrD2FjE4F7E8FzFAJAfAzBApCA9CAxDAnEA9E;srCusBboHvCwHnE2H7FgIXApCA5DApFAjDHjDXlDnBnD3BnDnCnD5CpDnDrD3DAbA1CAvEApGcrHyC1HqE9HgGnIYAoCA4DAoFAkDIkDYmDqBmD4BoDqCqD4CqDqDqD6DAeA6CA2EAyG","R":"u8C;ilCAtUuhBzVAAthBtSAAi4CgsBA+HbkIvCqInEwI9FAZArCA9DAxFV7E9BtFpD9FxEtGRD1BL3CV9Dd6X/kB;8iCi9BHgDXyCpBmC3B4BpCsB3CgBpDU5DGzXAA/ZkYA8DO+DqB+DmCgEiDAMAmBAgCA4C","S":"s1C;swCsZJnDbnDvBpDjCpD1CpDpDrD7DrDvEtDJAbAtBA/BAzCAlDA3DArEAzIY7IoClJ4DvJoFFYPqCb6DlBqF6R+CuBtDyCrD0DpD2ElDSA4BA+CAiEAwEG+DSqDc4CqBkC0BwBiCcsCK4CH+BbkCrBmC9BsCPGvBUxCgBvDuBVElCOxDY/EgBrJuCnI2CLIlBW9BmB3C2BHKbgBpB2B9BsCDOPsBXoChBmDAKAcAuBAiCIgDcgDsBiDgCiDwCiDiDkD2DkDmEmDIAaAsBA6BAuCA+CAwDAgEAmITmI9BoIlDmIvEEXOlCY1DiBlF7RtCjB8C/B6C9C8C3D8CPAvBAtCAtDA9DFrDP7CZrCjB5BvBpB5BZjCHtCc1D2CjEOFqBRmCfiDpBWDgCNqDX2EfoMjDsLjEMLoBjB+B9B6CzCGPWzBgBzCwB1DALAfA3BArC","T":"muC;qwB6pCA5pCtSAA6pCtcAAoOsrCAAnO","U":"u8C;mtBnBxEIzEczEsBzE+B3EwC3EiD3EyD5EmEAIAYAqBA6BAqCA6CAsDA8DAi3BuSAAz1BUnF8BpFiDpFsErFUA6BAgDAmEAgFWiFkCmFyDoF+EAWA+BAqDA0EAg1BuSAAj2BJlEfpEzBpEnCrE7CtExDtElExE7ExEJAbAtBAhCAzCAnDA5DArEA","V":"s1C;k0BA1SAxgBi4CoTAkSx4BejDiB3DoBxEsBlFqBsFmDoLiSy4BiTA","W":"64D;+hDA7VA9L+yB/BmJ1B0JrD3QFZRvCfjEpB5F3BtHjCjJxC3K7CtM7VA1Wi4C2SA4M74B8C3NgB6EkB0FsB0GyBuHGYQkCa0DmBiFyBuG6B+HmCsJyC6K0UAkL7uBYtDgBjFoB3GuBtIyBoHqDsO0KgxB2SA","X":"s1C;8gCAjWijBjWhjBvTAwequB9b4pBwTAyTjfyTkfsTA3a3pBqdpuB","Y":"s1C;+zBkkBAjkBrSAAkkBrf+zBqTAkVnlBsVolBqTA","Z":"muC;wqCA1mCAAiN0vBy8B7qBAAuOs/BAA5MzvB58BmyBA","[":"0qB;mHxaAq3D8hBAA7LnRAAv/CoRAA9L","\\":"yjB;mTxC7Rs/C8OAmSr/C","]":"0qB;yBxaA+LsRAAw/CrRAA8L8hBAAp3D","^":"4qC;05BkgBrUgvBnU/uBlOAuY+3BkUAyY93B","_":"mnC;nBzPA8EypCAA7E","`":"0qB;sZ+pCnVoRA2CkQA2P/RA9B","a":"mnC;yYnB/EWjFgCnFqDtF2EAUA6BAgDAoEcoFyCsFoEsFgGwFaAuCAiEC2FCyOIAuDJqDZoDvBoD/BoDJAfAzBApCAtCHrCbpCrBpC9BBJBfFxBHnCpSc2B+EoDgF8EiFyGiFaAsCA+DAyFAwGZyGpC4G/D8GvFAXAjCA1DAhFAzYUrF+BzEYAoCA8DMAvJhEfTD7BHVBjCFPArBApDMnDoBlDgClD8CBMDmBFgCH4CLAlE5FhFlEhGvC9GZ;gtBqf/ID7FXrF1BFHPbZrBlB/BAdA5CIrCcrCsBrC+BrCeA4CAoCIyCc8CsBoDgCIQYwBmBuC2BwDAIAcAsBA+B","b":"muC;+oCiiBZvIxC1IlE9I7FlJXArCA7DAvFA5DMlEmBzE+BhF4CFMPkBb6BnByCDABtBBjCF3CHvDBHHZhRAM4GE2IAqtCyRAA7ZH/KIA0BiD+B0CoCoCyC6B8CuBkDgBwDU4DGgDJiDZiDtBiD/BkDxCkDjDmD1DmDnEAHAZAnBA7BApCA7CArDA7D;02BiiBN4FnB2FjC0F9CyFNApBAnCAhDAxDXzDnC1D1D1DnFAVAjCAvDA9EOtFsBzFqC3FmD9FOAsBAmCAkDAoDM8CiBsC6B+ByCyBqDiBgEW4EGuF","c":"mnC;klBnB7DK7Da/DuB/DgC/DyChEmDjE2DlEqEAIAYAqBA4BAqCA6CAsDA6DImEaqEqBqE8BuEqCuE+CwEuD0E+D0EgBA8CA8EA4GAmGX2GnCkH3DyHnFEVM9BUpDczE1RbV2CrB4C/B8C1CiDLAfA3BArCAlDL3ChBpC3B9BvCtBlDhB7DVzEFpFGvFW3EiB/DwBnD+BxCsC7B6ChBoDL0CM6CmBiDgCoD4CCMEmBI+BM4C0RZd1D3BnE3C1ExDlFZLvCjBhE5B3FzCPAxBAxCAxDA","d":"muC;40BADcH4BHwCJsDAUA8BHAvDrF3E5DhGpCpHX/CK/Ca/CuBhDiCjDyCjDmDlD4DlDqEAIAaAoBA6BAsCA6CAsDA8DcwIwC2IoE8I+FiJYAsCA8DAuFA6DLmEjB0E7BgFzCGLQjBc5BoBzCEADkLA2YyRAA/tCE5GM9H;+zBmiBNwFrB2FpC2FlD8FNApBAnCAjDAvDVvDlCvDxDtD/EAXAlCA1DAjFGrFW1EiB9DwBnD+BvCsC5B6ChBoDLwDY0DqC2D6D4DqFAWAkCAwDA+E","e":"mnC;0kBnB5DK7Da9DuB7D+B/DyC/DkDhE0DhEoEAIAaAsBA8BAuCAgDAwDAiEImEaoEoBqE6BqEsCsE8CsEsDuE8DwEeA8CA4EA2GA0DJ2Db4DvB2DjC4D3C6DpD6D9D6DvEAJAbAtBAhCAxCAnDA3DArEAPrrBAO9EsB/EqC/EmD/EOAoBAkCA+CAoEQsDwBwCyC0BwDyQtB/BpEvC3D/CjDrDxC7DhCrEtB5EZnFJ;0kB65BjDRlDzBnD1CpD3DAPBtBBtCBrDoaATiEtBkEnCkEhDiELAhBA5BAxCA","f":"0qB;yd43BA33BvRAA43B7JAA8L8JAAiHUyE6ByEiDwEoEuEUA8BAiDAsEAoFH8FXApLjFSpEb7D1CAJAZAtBA9BApFqNAA7L","g":"muC;olBjbrGS1G6B/G+CrHkEDSJ0BR4CX6DyRiCahCuBjCkCnC4CnCKAeAyBAmCA0DSyD2BuD6CuD+DASA0BA6CA8DAyDE2GDAzB9C9BvCnCjCvC3B9CrBlDfvDR5DF/CI/Cc/CsBjD+BjDwCjDiDlDyDnDmEAIAYAqBA6BAqCA6CAsDA8DasIyCyIkE2I8F+IaAsCAgEAyFA6GX2FpCwE5DuDpFKACuBCiCG4CIuDCKIc0QAHnHDrIA9xBHzDXzDpBzD5BzDnC1D5CzDrD1D5D1DfA7CA9EA5GA;+zB4iBNqFtBuFpC0FnD4FNApBAjCA/CApDL5CftC5B/BtCvBlDjB5DTzEHnFGlFWtEiB5DyBjD+BrCsC3B8CfoDLwDY0DmC0D0D2DkFAWAgCAsDA2E","h":"muC;oak2BoC6DkD4DgE0D+EyDOAuBAqCAoDAuFZwFvC0FjE2F5FAZArCA/DAxFA7qBvRAA8lBFmER0DdiDpBwC1B+BjCsBtCc5CInDVvDhCzDrD5D5EARAxBA1CA3DAlkBxRAA48CyRAApZPpN","i":"yjB;+I6vCA+MyRAA9M;+IAA0jCyRAAzjC","j":"yjB;gJ6vCA+MyRAA9M;0Ixa3FE7EOAsMmDHmCIgCY8BmB4B4BAMAmBA+BA2CAsnCyRAAzrCRvE1BzE7C1E9D3ERA1BA3CA7DA","k":"mnC;k0BAhS0exHnFArZxRAA48CyRAAj1BkYgc8SA3XrayZnpB","l":"yjB;+IAA48CyRAA38C","m":"6xD;4wBAA+lBFmEN0DZiDjBwCtB+B3BsBjCcrCI3CV7ChCjDrDnD3EARAxBA3CA3DAnkBxRAAw0BB6FHyGBWDiC4QAElBGpCGtDKxEAPAtBIAgC6D8C4D0D0DuEyDOAoBAkCA+CA2DHqDV+CjBwCzBmChC4BxCuB/CgBtDMAkC8D8C4D0D0DuEwDOAuBAqCAoDAgFZgFxCkFlEkF7FAZApCA9DAvFA9qBtRAA+lBFmEN0DZiDjBwCtB+B3BsBjCcrCIzCT7C7B/ChDlDrEARBzBD3CD5DAhlB","n":"muC;40BAA+lBFmER0DdiDpBwC1B+BjCsBtCc5CInDVvDhCzDrD5D5EARAxBA1CA3DAnkBxRAAw0BB6FHyGBWDiC4QAElBGpCGtDKxEAPAtBIAoC6DkD4DgE0D+EyDOAuBAqCAoDAuFZwFvC0FjE2F5FAZArCA/DAxFA9qB","o":"muC;mpC8hBJjEZnEtBnE/BrExCtEjDvE3DxEnEzEHAXAnBA5BAnCA3CApDA3DA/DKhEcjEuBlEiCnE0CpEoDtE6DtEsEAIAYAqBA6BAoCA6CAsDA6DIkEcmEsBoEgCqEwCuEkDwE0DyEoE0EIAYAoBA6BAoCA6CAoDA6DAkEJmEZoEtBoE9BoExCoEjDqEzDsEnEAHAZApBA7BArCA7CAtDA/D;62B8hBP+FtB6FvC2FtDwFNAtBApCApDA3DLnDhB3C5BnCvC3BlDnB9DX1EHrFQ1FuB3FuC5FuD7FOAuBAoCAoDA6DMoDiB6C6BoCwC6BqDoB+DY2EIuF","p":"muC;+oCkiBbxIvC3InE9I9FjJXArCA5DAtFA3DMnEmBzE+BhF2CFMPiBb6BnByCLAGtBCpCErDAnEA9ZxRAA0uCD2IL8GiRAGbGzBGnCG/CAZAtCIAyDuF6E8DgGsCoHYgDJgDZgDtBkD/BkDxCkDjDmD1DoDnEAHAZApBA5BArCA7CArDA9D;02BkiBFqFV0EhB+DxBmD9BwCrC4B7CiBnDMvDXzDpCzD5D1DrFAVAhCAtDA5EOvFuB1FqC5FoD7FOAoBAmCAgDAqDM6CiBuC8BgCyCwBoDkBgEU4EIwF","q":"muC;oF4hBcwIyC2IoE8IgGkJYAsCA8DAuFA6GX2FpCwE5DuDpFC2BEoCG4CKoDIe8QAHnHDpIAzuCtRAAkcK2JDAzB9C9BxCnCjCzC3B7CrBnDfzDR7DF/CK/Ca/CuBhDiCjDyCjDmDlD4DlDqEAIAaAoBA6BAsCA6CAsDA8D;+zBkiBNwFrB0FnC4FlD8FNApBAnCAhDApDL5ChBtC5B/BvCvBpDjB9DT1EHtFGrFW1EiB9DyBnD+BvCsC5B8ChBoDLwDYyDqC0D6D4DqFAWAkCAwDA8E","r":"6xB;+IAA4zBBgGHgHBYDkC4QAElBGvCG5DKhFANAtBIA+C6G0DkGKGiBQ2BcuCoBIAaAoBA6BAiDHsCVA1O/DWvDIpDVtD9BvDrDzDzEATA/BAnDAxEAlhB","s":"mnC;+hC4THvCXvCnBxC3BxCnC1C5C1CnD3C3D3CbA1CAtEAlGA/GSlH0BlH4CrH8DDSP4BX+ChBiEuPqCgBrCyBnCqCjC8ChCQAwBAwCAwDAmHe+G6CAgBAgDJ2BhB2B1B6BrC8BLCnBI/BO7CSjH0BzG8B/FkCvFsCJQhBwB1ByCrCwDAMAiBA8BAyCe+E6CgF0EoFyGqFcAyCAoEAgGAmGRwG3B8G9CmHjEERKzBS5Ca7DxPzBViCrBiC9BgCzCiCLAlBA/BA5CAnGZnGrCAdA5CKvBcxBwBzBkC1BMBiBH4BJwCPoEd6EjBqFrB8FzBOJuBbqCvBoDhCINctBsBpC+BnDALAhBA5BAxC","t":"0qB;oajB9DQ9D0BjE0CjE2DASAyBA2CA4DA8nBxIAA8LuJAwF8PgLAA7P6MAA7L5MAAjjBe7E6C3EgBA+CAwCIsDUA7K9GzB7HP","u":"muC;wZ0jCA9lBGlESzDehDqBvC2B9BiCrBuCb6CHoDWwDiC0DsD6D6EASAyBA2CA4DAokByRAAv0BEjIM/G3QAJmEH2DDiDBwCJAlC5DjD1DhEzD9ExDNAtBApCAnDAtFavFwCzFkE1F4FAaAsCAgEAyFA+qB","v":"mnC;2tBA/UAlY0jCySA6L5lBUjCepDqBvEyB1FQ+BemDqBwE4B6FGUS4BgBgDsBkE4BsFkCwGwC4H+C8IsSA","w":"yjD;iyCAxSA3KopBN+BV+CZgEfgFnD/N7KjpBxSAvR0jCwQAkL1zBc0EyBqH0K4nB6SAsK3nBQ9BS1CWpDa/D4BoI4JurBoQA","x":"mnC;mzBA3PwY7PvY1SA4Y+iBxX2gB+SAuOjWsOkWiTAxXvgB+YjjB","y":"mnC;2Rxa9FGjFUAwMiGPiEU0E4BIMYgBmB4B4BsCEOQmBYiCiB8C3a+iCySA0K1fqB7DwB3E2B1F6BxGyB+FiE2OgK+fsSA3alnChDpG7D9FzExFrFlFRA3BA5CA/DA","z":"ggC;kFAAuM6fwqBndAA2M0wBAAxMzfnqB2iBAA5M","{":"6xB;6iBxapEUvE6B1EiD9EqEASA2BA4CA8DAwUNyDpByDjCwD/CyDNAtBCpCAnDCAmM4DS0DuBwDoCuDkDAOAqBAoCAiDAwUUyE6B2EiD2EqE4ESA0BA2CA4DAqMAA7LzDA5CL1CnB1C/BxC7CANAlBAhCA7CA5SNjDrBvDnC5DjDjELBhBH5BLvCPAHiDjBkDhCqD9CuD5DALAhBA5BAxCA5SKpDenD0BnDmCnDMAiBA4BAwCA0DAA9L","|":"6jB;4JtcAm5DsQAAl5D","}":"6xB;2CzOyDA8CM4CoB0CgCwC6CAOAoBAiCA8CA6SOiDqBuDoC4DiDkEMCiBK8BMyCUAI9CiBjD+BrD+CvD6DAMAkBA8BA0CA6SJoDdqDvBoDlCoDLAhBA5BAxCAxDAA8LqMAsETyE3B2E/C6ElEARA3BA5CA/DAvUOvDoBxDmCvDgDxDQAsBBsCDqDDAlM3DPzDtBxDnCvDlDANApBAjCAhDAvUTvE7BxEjD3ErE7EPAzBAzCA1DApMA","~":"4qC;o1BogBzCGjDO3DcnEkBJEbItBShCW/DqB1DcnDS7CGrCF5CPlDZvDlBHFXPpBb3BnBAqN2DqCiE0BuEgB4EKiHXiIlC4HxC4G5BWAkCAkEM+DiB6D6B0DwCA1N5EzCvGrCJAhBAzBArCA","–":"mnC;8DgcA2Ms/BAA1M","—":"ggE;AgcA2MggEAA1M","‘":"yjB;2I+zBAmMGgEUyEgBiFuBwFGKWciBwByBkCuLA9B5ChCtDhClEjC7EAHAbArBA/B+HAApQ","’":"yjB;8a8rCF/DRtEf9EpBpFHJVflBzBzBpCrLAyDmFyCgFyB+EQ4E9HAAoQ+RA","“":"ggC;mkB+zBAmMGkEUwEiBiFwBuFIKUckBwByBkCsLA9B5ChCtDhClEjC7EAHAbArBA/B+HAApQ;uJ+zBAmMGgEUyEgBiFuBwFGKWciBwByBkCuLA9B5ChCtDhClEjC7EAHAbArBA/B+HAApQ","”":"ggC;w2BisCFhETvEf/ErBxFHJVdjBxBxBlCvLA0DmF0CgFyB+EQ4E9HAAoQ+RA;0bisCFjERxEf9ErBrFHJVfjBxBzBnCrLAyDmFyCgFyB+EQ4E9HAAoQ+RA","·":"0qB;6ImhBAiTgSAAhT","•":"6sB;2oBoqBV/D/BrEtD5E3EnFPArBArCApDA9DWpEgC3EsDlF4EAQAsBAuCAqDWgEgCsEqD6E2EkFQAsBAsCAoDAgEVuE/B6EpDmF1EAPArBAtCApD","£":"mnC;8lC2W1BtFhDzFtE3F7F7FRA5BA9CAjEArrBAA6MiDkC8C6C2CwDuCmEAOAmBAiCA8CA4F3LAA0KkLAAwPaqGwCqGmEuG8FuGaAwCAkEA6FAsFRyFxB6F3C+F3DGTQ3Bc/CmBlExO9CnC2ElEwEHAXApBA5BA5CN1CrBzCnCxCjDAPAtBAtCAtDAhO8RAAzK7RAAzFJrDf3DxBhEnCrELFlBV9BhB3CxB4XAoDMqDmBqD+BqD2CCMGkBM6BOyC","€":"mnC;kpBuMqCMuCiBwC6B0CwCCKCgBIyBIoCqRf3B7FpD7F5E9FrG7FXAlCA1DAlFAxDIzDa1DoB3D6B7DsC7D8C/DsD/D8DAIDYDqBF6BHqCJ6CLsDN8DhIAwCqJ6EADmDEwDpHAwCqJuFAsByHkCwG8CyF2DwEsEyDmFwCgGwB2GQ8FXoGlCyG1D+GjFEVK/BSpDa1EvRfTqClBuC3BuCpCyCJAbAtBA/BAjDRlDzBlD5CnD7DBTF5BH/CNlEuUA5BpJ9SADvDGlDoVA7BpJ/SAUxEe9DoBrD2B1C+BjCqCxB0CbgDJ","é":"mnC","í":"yjB","ñ":"muC","á":"mnC","ü":"muC","à":"mnC","è":"mnC","ê":"mnC","ô":"muC","ö":"muC","ä":"mnC","É":"s1C","Í":"yjB","Ñ":"u8C","Á":"u8C","Ü":"u8C","À":"u8C","Â":"u8C","Ã":"u8C","Ä":"u8C","Å":"u8C","Æ":"ggE;m6BAAwWjcA3KvWhTA4rBi4CusCAAlO5rBAAlW+nBAA5N9nBAA1XsuBAAlO;m6BwqC5DAdjCpB7C1BzDhCrEtCjF5C9FjDzGxDtH4VA","Ç":"u8C","È":"s1C","Ê":"s1C","Ë":"s1C","Ì":"yjB","Î":"yjB","Ï":"yjB","Ð":"u8C;i3C2sBVnH/BhIpD7I1E3JJFdPvBZjClB3CvBrD7B/DlCxEvCZArCA9DAvFAzjBAAklBhIAA2NiIAAolB8fA0FL0Ff4F3B6FvC6FjD+F7DgGxEiGnFAJAfAzBApCA9CAxDAnEA9E;wkC2sBdiH1CmHzEqHrGsHbAxCApEAhGAhNAA5WoWAA1NnWAA1W0PAgDIkDYkDoBmD6BoDoCqD6CuDoDuD6DAcA0CAuEAkG","Ò":"yjD","Ó":"yjD","Ô":"yjD","Õ":"yjD","Ö":"yjD","×":"4qC;sFsUoWsW/VgW8J4JgW7VgWgW8J7J/VjWgW7V7J/J/VkWnWrW","Ø":"yjD;mJxE0J0NlDoD3CyDpC+D9BoEtByEhB+EVoFF0FMqFkBuF6BwFyCyFqD2FiE4F4E6FwF8FKAgBA0BAqCA+CAyDAoEA+EAgGJ2FZsFvBiF/BkFqHiMA7I1MwD1DwDlFyDzGyDlIAVAjCAvDA9EVpHhCnIrDhJ3E/JJFdPxBbnClB5CxBvD9BhEnC3ExCbAxCAnEA9FArGK7FcrFwB7EkC1FhI;urCusBJiGfsF1B6ErCmE5hBnwBmGxCkHbkDImDYkDqBoD4BoDqCoD6CsDqDqD6DAeA6CA0EAyG;6XusBKjGgBtF0B9EqCnE2hBgwBjGsC9GajDHjDXlDnBnD3BnDnCnD5CpDnDrD3DAbA1CAvEApG","Ù":"u8C","Ú":"u8C","Û":"u8C","Ý":"s1C","Þ":"s1C;gxCiuBPtErBhFrCxFpDlGHDVJjBRxBZhCfvClB9CtBtD1BTA7BAjDArEA7VAA1RtSAAi4CuSAAxOkVAgIbkI1CqItEuIlGAZAvCAjEA5F;u+B6tBPwDxByDxC4DxD6DPAxBAxCAxDAhTAA1dyTA6DQ+DwBgEuCkEwDAOAsBAmCAkD","ß":"muC;yqCwTZjFpCjF9DnFvFnFXAjCA1DAhFAzIW3HgCA8M8BXyCboDf8DhBYAmCAwCIuCauCsBqC8BAcA2CJ4BbiCvBsChC0CLIhBW5BmBxC2BzEyDpD+D9BoEV0EG8BWkCiBwCwB4CIGUSkBgByBsB0D6DqD0EAWAkCLiChBmC5BqCxCsCJAhBA1BAtCAnDPnDvBpDtCrDvDARAzBA3CA7DAp/BxRAA++BgBsHgDsH+EwHgHyHeA6CA2EAyGAyGV6GjCiHvDqH9EATA5BA/CAnEP7DxB5EFHTZdpBrB7BHFVVjBfzBvBFFRPfbrBnBPTxB9BAJAdU7B+BvCQLwBjBuC5BwDxCyEjEqDxE+B/EWtF","â":"mnC","ã":"mnC","å":"mnC","æ":"6xD;quCnB1EInEU9DkBxDyBnDgC5CwCvC8CjCsDnCrDvC7C3CvCjD/BrDxBzDjB9DTnEHjFWnFgCrFsDvF2EAUA4BAiDAmEcoF0CoFqEsFiGuFcAwCCqEE+FEgPIAuDJsDdoDxBoDlCmDLAfA3BArCAzCJxCZtCvBtC/BBJBdFvBHlCpSc0B+EqDgF+EgFyGkFaAuCAiEA2FAsGN0FnB6EhCgE9CsE+C+EiC0FoBmGO0DJ2Db4DvB2DjC4D3C6DpD6D9D6DvEAJAbAtBAhCAxCAnDA3DArEAlBrrBAOzEuB3EoC7EoD/EOAoBAiCA+CAoEQqDwByCyC0BwDyQtB/BpEvC3D/CjDrDxC7DhCrEtB5EZnFJ;gfgLqCK4CeiDwBuDkCIQYwBqByC4ByDAIAcAsBAgCA6CvJDnGXzF1BFHPbbrBnB/BAdA5CKrCcrCuBrCiCrCgBA8CA;quC65BjDRlDzBnD1CpD3DAPBtBBtCBrDoaATiEvBkElCkEhDiELAhBA5BAxCA","ç":"mnC","ë":"mnC","ì":"yjB","î":"yjB","ï":"yjB","ð":"muC;w1BkvC0EhFgEnFsDtF4CxFmC3FwB9FehGKnGAHJjEZlEtBlE9BpExCrEjDtEzDvEnExEHAXAnBA5BAnCA5CAnDA5DA9DIhEajEoBlE6BpEsCrE8CtEsDvE8DAcA4CAwEAqGK0Da4DuB4D+B6DyC+DkD+D0DgEoEiEIAYAoBA6BAoCA4CAqDA4DA6FPsEvBrE+H/E4GnSzHAwLsKsEhDsC1D0CrE8C/EkDqSAwF/CwE7C4QiHA3L;62B6dP+EtB6EvC0EtDyENAtBApCApDA3DJnDb3CvBnChC3BzCnBnDX7DHtEQ1EuB1EuC5EsD7EOAuBAqCAoDA+DSgE2BkE6CkE+DAUA8BAmDAsE","ò":"muC","ó":"muC","õ":"muC","÷":"omC;0bi8BAyO8OAAxO;iDyjBAgOmgCAA/N;0b0KAyO8OAAxO","ø":"muC;mpC8hBJjEZnEtBnE/BrExCtEjDvE3DxEnEzEHAXAnBA5BAnCA3CApDA3DA3FMpFgB5E4BrEuChH3HtLAqMuNnD+EnCyFtBsGNgHIkEcmEsBoEgCqEwCuEkDwE0DyEoE0EIAYAoBA6BAoCA6CAoDA6DA+FJuFf8EzBsEnCqGkHwLAvL7MiD5EoCzFqBtGOlH;uX8hBItFa3EuZ6chC8BtCsB5CalDI3DLnDhB3C5BnCvC3BlDnB9DX1EHrF;62B8hBHwFX0EtZ3ckC/BsCrB4CbgDH6DMoDiB6C6BoCwC6BqDoB+DY2EIuF","ù":"muC","ú":"muC","û":"muC","ý":"mnC","þ":"muC;+I48CyRAA7cHvKIAyDuF6E8DgGsCoHYgDHgDbiDrBkD7BkDvCkD/CmDxDmDjEAfA9CA9EA7GbjIvCrInEvI9F3IXArCA5DAtFA3DMnEmBzE+BhF2CFMPiBb6BnByCLAGtBCpCErDAnEA9ZxRA;02BwgBNsFpBoFjCqFhDmFNApBAlCAhDAxDVxDlCzDxD1D/EATA9BAlDAtEOjFuBnFqCrFoDvFOAoBAmCAgDAqDK6CiBuC2BgCsCwBiDkB4DUsEIkF","ÿ":"mnC"}}};
// Sum 29 leader-font broadsheet — story data + layout constants (my own code).
// Content transcribed from the prose brief only.

type Hero = {
  n: number;
  loc: string;
  stat: string;
  region: string;
  field: string;
  tag: string;
  headline: string;
  deck: string;
  why: string;
  source: string;
};

const HEROES: Hero[] = [
  {
    n: 1, loc: "MADRID", stat: "38.6M VOTERS", region: "EUROPE", field: "ELECTION",
    tag: "CONFIRMED",
    headline: "Spain votes in a snap election",
    deck: "Polls open 09:00 UTC. 38.6M choose 350 seats; the People’s Party leads.",
    why: "Decides whether the far right governs.",
    source: "Source: Reuters.",
  },
  {
    n: 2, loc: "LUSAIL", stat: "57 LAPS", region: "MID. EAST", field: "SPORT",
    tag: "CONFIRMED",
    headline: "Russell on pole in Qatar",
    deck: "Russell on pole for the 57-lap race at 16:00 UTC. Antonelli P2, Norris P3, Verstappen P6.",
    why: "Verstappen can seal second tonight.",
    source: "Source: Formula 1.",
  },
  {
    n: 3, loc: "CAPE CANAVERAL", stat: "5,000 KG", region: "N. AMERICA", field: "SPACE",
    tag: "OFFICIAL",
    headline: "Cygnus flies to the station",
    deck: "A Falcon 9 lifts the Cygnus XL freighter at 15:47 UTC with 5,000 kg of cargo.",
    why: "The crew gets fresh supplies Tuesday.",
    source: "Source: NASA.",
  },
];

const NUMBERS: [string, string][] = [
  ["38.6M", "VOTERS CALLED IN SPAIN"],
  ["$6.4BN", "CYBER SUNDAY FORECAST"],
  ["57", "LAPS AT LUSAIL"],
  ["5,000 KG", "CARGO ABOARD CYGNUS"],
  ["10", "NFL GAMES ON SUNDAY"],
  ["30,000", "EXPECTED AT MANILA RALLY"],
];

type Medium = {
  n: number;
  loc: string;
  stat: string;
  region: string;
  field: string;
  tag: string;
  headline: string;
  deck: string;
};

const MEDIUMS: Medium[] = [
  { n: 4, loc: "VALENCIA", stat: "1:27.844", region: "EUROPE", field: "SPORT", tag: "CONFIRMED",
    headline: "Marquez says goodbye at Valencia",
    deck: "Bezzecchi on pole in 1:27.844. Marquez’s final race. — MotoGP" },
  { n: 5, loc: "BOLOGNA", stat: "15:00 CET", region: "EUROPE", field: "SPORT", tag: "CONFIRMED",
    headline: "Italy v Spain",
    deck: "Italy chase a fourth straight title. — Davis Cup" },
  { n: 6, loc: "USA", stat: "10 GAMES", region: "N. AMERICA", field: "SPORT", tag: "CONFIRMED",
    headline: "Ten games on Sunday",
    deck: "Six kick off at 18:00 UTC; Raiders close the night. — NFL" },
  { n: 7, loc: "VANDENBERG", stat: "27TH FLIGHT", region: "N. AMERICA", field: "SPACE", tag: "OFFICIAL",
    headline: "A secret ride for the Space Force",
    deck: "A Falcon 9 lifts the classified USSF-389 payload. — SpaceX" },
  { n: 8, loc: "VIENNA", stat: "13:00 GMT", region: "GLOBAL", field: "ENERGY", tag: "CONFIRMED",
    headline: "OPEC+ sets the 2027 oil map",
    deck: "Ministers meet at 13:00 GMT. Brent near $62. — Reuters" },
  { n: 9, loc: "QUITO", stat: "5 PROVINCES", region: "LATIN AM.", field: "ELECTION", tag: "CONFIRMED",
    headline: "Ecuador votes amid the floods",
    deck: "Elections go ahead despite floods in five provinces. — Euronews" },
  { n: 10, loc: "NEW YORK", stat: "$6.4BN", region: "N. AMERICA", field: "MARKETS", tag: "REPORTED",
    headline: "Cyber Sunday: $6.4bn forecast",
    deck: "Online spending forecast $6.4bn, up 7.5%. — Adobe Analytics" },
  { n: 11, loc: "SYDNEY", stat: "CROSS OF VALOUR", region: "OCEANIA", field: "AWARDS", tag: "CONFIRMED",
    headline: "Bondi hero takes top honour",
    deck: "Al-Ahmed receives the Cross of Valour in Sydney. — Reuters" },
  { n: 12, loc: "MANILA", stat: "2027 BUDGET", region: "SE ASIA", field: "POLITICS", tag: "REPORTED",
    headline: "Senate wraps up budget fight",
    deck: "Budget debates end in a ‘bloodbath’ row. — Phil. Star" },
  { n: 13, loc: "LONDON", stat: "LICENCE FEE", region: "EUROPE", field: "MEDIA", tag: "REPORTED",
    headline: "Netflix to pay the BBC fee",
    deck: "Viewers will be charged the BBC licence fee. — Sunday Times" },
];

type Also = { n: number; head: string; deck: string; source: string };

const ALSO: Also[] = [
  { n: 14, head: "ARSENAL HOST MAN CITY", deck: "Leaders host the champions.", source: "Premier League" },
  { n: 15, head: "SEAHAWKS AT 49ERS", deck: "NFC West rivals meet at 21:25 UTC.", source: "NFL" },
  { n: 16, head: "PATRIOTS AT CHARGERS", deck: "New England visit SoFi at 21:05 UTC.", source: "NFL" },
  { n: 17, head: "RAIDERS AT BROWNS", deck: "Primetime closes Sunday at 01:20 UTC.", source: "NBC" },
  { n: 18, head: "SAINTS AT BENGALS", deck: "Early window opens at 18:00 UTC.", source: "NFL" },
  { n: 19, head: "TITANS AT JAGUARS", deck: "Jacksonville heavily favoured at home.", source: "NFL" },
  { n: 20, head: "JETS AT DOLPHINS", deck: "Miami host New York at 18:00 UTC.", source: "NFL" },
  { n: 21, head: "LAI MAKES TABLE TENNIS HISTORY", deck: "First Malaysian champion, U-15.", source: "New Sunday Times" },
  { n: 22, head: "ADVENT SUNDAY", deck: "First Sunday of Advent opens the season.", source: "National Catholic Reporter" },
  { n: 23, head: "NETANYAHU MEETS EISENKOT", deck: "Rivals sit down Sunday morning to talk unity.", source: "CNN" },
  { n: 24, head: "MANILA RALLY DRAWS 30,000", deck: "Anti-corruption march expected.", source: "Philippine Star" },
  { n: 25, head: "SARA WON’T CAMPAIGN", deck: "Duterte backs no senatorial bet.", source: "Philippine Star" },
  { n: 26, head: "P66M DRUG HAUL AT NAIA", deck: "Shabu seized at Manila airport.", source: "United News" },
  { n: 27, head: "INFLATION SEEN AT 7.2–8.2%", deck: "Philippine central bank forecasts the range.", source: "United News" },
  { n: 28, head: "ROMUALDEZ CASE DROPPED", deck: "Court clears an executive in the case.", source: "United News" },
  { n: 29, head: "P1,200 WAGE DEMAND", deck: "Labour groups press ahead of Bonifacio Day.", source: "United News" },
  { n: 30, head: "ANWAR KEEPS LOKE", deck: "PM wants his transport minister to stay.", source: "New Sunday Times" },
  { n: 31, head: "GPS WINS 29 SEATS UNOPPOSED", deck: "Clean sweep in Sarawak election.", source: "New Sunday Times" },
  { n: 32, head: "TARIQUE: KEEP SCHOOLS CLEAN", deck: "Urges teachers: shun politics.", source: "Daily Morning Voice" },
  { n: 33, head: "MEASLES DEATHS IN DHAKA", deck: "Outbreak claims lives in the capital.", source: "Daily Morning Voice" },
  { n: 34, head: "RUTO AND TSHISEKEDI THAW", deck: "Presidents play chess over Kabila.", source: "Sunday Nation" },
  { n: 35, head: "GACHAGUA TAKES ON JUBILEE", deck: "Rival party challenges Kenyatta’s base.", source: "Taifa Jimapili" },
  { n: 36, head: "SH8.4BN STATE HOUSE ROW", deck: "Renovation bill called wasteful.", source: "Sunday Standard" },
  { n: 37, head: "HARRY MEETS KING", deck: "Prince meets his father, The Sun reports.", source: "Sun on Sunday" },
  { n: 38, head: "TRIPLE LOCK WARNING", deck: "Scrapping it ‘costs £1,600 a year’.", source: "Sunday Express" },
  { n: 39, head: "UGANDA TRIALS EBOLA VACCINE", deck: "mRNA jab enters testing.", source: "United News" },
  { n: 40, head: "677 TARANTULAS SEIZED", deck: "Live spiders and scorpions held in Peru.", source: "United News" },
  { n: 41, head: "TETRA PAK FINED", deck: "Monopoly abuse draws a penalty.", source: "United News" },
  { n: 42, head: "NEW JERSEY FLOODS", deck: "Coastal flooding hits the shore.", source: "United News" },
  { n: 43, head: "HONG KONG ALIGNS LAWS", deck: "Legal system moves closer to the mainland.", source: "United News" },
  { n: 44, head: "LURED TO RUSSIA", deck: "Filipinos promised cleaning jobs, sent to train.", source: "United News" },
];

const CHIPS: [string, number[]][] = [
  ["EUROPE 7", rgb(31, 78, 156)],
  ["N. AMERICA 11", rgb(192, 57, 43)],
  ["SE ASIA 11", rgb(194, 24, 122)],
  ["AFRICA 4", rgb(46, 139, 87)],
  ["GLOBAL 3", rgb(117, 117, 117)],
  ["MID. EAST 2", rgb(14, 124, 123)],
  ["LATIN AM. 2", rgb(230, 126, 34)],
  ["S. ASIA 2", rgb(158, 157, 36)],
  ["E. ASIA 1", rgb(91, 155, 213)],
  ["OCEANIA 1", rgb(126, 87, 194)],
];

const REGION_COLOR: Record<string, number[]> = {
  "EUROPE": rgb(31, 78, 156),
  "N. AMERICA": rgb(192, 57, 43),
  "SE ASIA": rgb(194, 24, 122),
  "AFRICA": rgb(46, 139, 87),
  "GLOBAL": rgb(117, 117, 117),
  "MID. EAST": rgb(14, 124, 123),
  "LATIN AM.": rgb(230, 126, 34),
  "S. ASIA": rgb(158, 157, 36),
  "E. ASIA": rgb(91, 155, 213),
  "OCEANIA": rgb(126, 87, 194),
};

const TAG_COLOR: Record<string, number[]> = {
  "CONFIRMED": rgb(31, 78, 156),
  "OFFICIAL": rgb(46, 139, 87),
  "REPORTED": rgb(117, 117, 117),
};

const UTC_ITEMS: [string, string][] = [
  ["04:38", "USSF-389"],
  ["09:00", "SPAIN VOTES"],
  ["13:00", "OPEC+ MEETS"],
  ["14:00", "DAVIS CUP"],
  ["15:47", "CYGNUS"],
  ["16:00", "QATAR GP"],
  ["16:30", "ARSENAL V MAN CITY"],
];

// Map pins: x, y, region colour key, number
const PINS: [number, number, string, number][] = [
  [296, 440, "EUROPE", 1],
  [400, 448, "MID. EAST", 2],
  [125, 458, "N. AMERICA", 3],
  [65, 438, "N. AMERICA", 4],
  [312, 452, "EUROPE", 5],
  [330, 440, "EUROPE", 6],
  [348, 428, "EUROPE", 7],
  [155, 472, "LATIN AM.", 8],
  [590, 470, "OCEANIA", 9],
  [525, 460, "SE ASIA", 10],
  [470, 442, "S. ASIA", 11],
  [352, 462, "AFRICA", 12],
  [308, 424, "EUROPE", 13],
];

const FOOT1_LEAD = "DATE CHECK — ";
const FOOT1 =
  "Every story on this page happened, or was first reported, on Sunday 29 November 2026 in any time zone. " +
  "Stories from earlier days were left out on purpose, even when the news was still in the news.";
const FOOT2_LEAD = "HOW SURE — ";
const FOOT2 =
  "OFFICIAL: the authority’s own record. CONFIRMED: two or more independent outlets. REPORTED: one outlet’s account, attributed. " +
  "Sources: Reuters, Formula 1, NASA, SpaceX, MotoGP, Davis Cup, NFL, Adobe Analytics, Philippine Star, The Sunday Times, " +
  "United News, New Sunday Times, Daily Morning Voice, Sunday Nation, The Sunday Age.";
// Sum 29 leader-font broadsheet — layout + drawing (my own code).

function tagRect(xRight: number, yTop: number, tag: string, size: number): void {
  const w = textWidth("sansBold", size, tag) + 10;
  const h = 14;
  fillRect(xRight - w, yTop, w, h, TAG_COLOR[tag]);
  drawText("sansBold", size, xRight - w / 2, yTop + 11, tag, WHITE, "center");
}

function drawHero(h: Hero, x0: number, x1: number): void {
  const ix = x0 + 6;
  const iw = x1 - x0 - 12;
  // card border
  fillRect(x0, 167, x1 - x0, 1, INK);
  fillRect(x0, 400, x1 - x0, 1, INK);
  fillRect(x0, 167, 1, 234, INK);
  fillRect(x1 - 1, 167, 1, 234, INK);
  // ---- illustration strip 168..199 ----
  if (h.n === 1) {
    fillRect(x0 + 1, 168, x1 - x0 - 2, 20, SKY1);
    fillRect(x0 + 1, 188, x1 - x0 - 2, 11, SAND);
    // Spanish flag top-left
    fillRect(ix + 2, 171, 18, 4, rgb(192, 57, 43));
    fillRect(ix + 2, 175, 18, 4, rgb(232, 196, 32));
    fillRect(ix + 2, 179, 18, 4, rgb(192, 57, 43));
    // ballot box: white box, red circle seal, black slot
    fillRect(ix + 95, 174, 58, 25, WHITE);
    fillRect(ix + 95, 174, 58, 2, INK);
    fillRect(ix + 120, 171, 8, 3, INK);
    fillCircle(ix + 124, 187, 8, RED);
    // voters: tiny figures
    const cols = [rgb(31, 78, 156), rgb(46, 139, 87), rgb(230, 126, 34)];
    const vx = [ix + 30, ix + 66, ix + 200];
    for (let i = 0; i < 3; i++) {
      fillCircle(vx[i], 186, 3, INK);
      fillRect(vx[i] - 2, 189, 5, 10, cols[i]);
    }
  } else if (h.n === 2) {
    fillRect(x0 + 1, 168, x1 - x0 - 2, 31, NIGHT);
    // floodlight towers
    for (const tx of [ix + 14, ix + 224]) {
      fillRect(tx, 170, 2, 18, rgb(120, 120, 120));
      fillRect(tx - 4, 168, 10, 4, WHITE);
    }
    // track
    fillRect(x0 + 1, 188, x1 - x0 - 2, 11, rgb(40, 40, 44));
    for (let d = 0; d < 8; d++) fillRect(x0 + 8 + d * 32, 193, 14, 2, WHITE);
    // blue car
    fillRect(ix + 55, 181, 30, 7, rgb(31, 110, 220));
    fillRect(ix + 64, 176, 12, 5, rgb(31, 110, 220));
    fillCircle(ix + 62, 189, 3, INK);
    fillCircle(ix + 79, 189, 3, INK);
    // red car
    fillRect(ix + 150, 181, 30, 7, rgb(200, 40, 40));
    fillRect(ix + 159, 176, 12, 5, rgb(200, 40, 40));
    fillCircle(ix + 157, 189, 3, INK);
    fillCircle(ix + 174, 189, 3, INK);
  } else {
    fillRect(x0 + 1, 168, x1 - x0 - 2, 31, NIGHT);
    // stars
    const stars: [number, number][] = [[20, 173], [48, 180], [80, 172], [170, 174], [200, 181], [228, 172], [240, 186], [100, 178]];
    for (const s of stars) fillCircle(ix + s[0], s[1], 1, WHITE);
    // Earth as a shallow blue curve along the bottom of the strip only
    const arc: Pt[] = [];
    for (let ax = ix + 88; ax <= ix + 168; ax += 4) {
      const t = (ax - (ix + 88)) / 80;
      arc.push([ax, 199 - Math.round(7 * Math.sin(Math.PI * t))]);
    }
    arc.push([ix + 168, 199]);
    arc.push([ix + 88, 199]);
    fillPoly(arc, rgb(40, 90, 170));
    // launch tower
    fillRect(ix + 92, 174, 8, 25, rgb(120, 120, 120));
    fillRect(ix + 88, 180, 16, 2, rgb(120, 120, 120));
    fillRect(ix + 88, 188, 16, 2, rgb(120, 120, 120));
    // rocket: nose + body + red band + flame (drawn last, on top)
    fillPoly([[ix + 127, 168], [ix + 120, 178], [ix + 134, 178]], WHITE);
    fillRect(ix + 120, 178, 14, 16, WHITE);
    fillRect(ix + 120, 186, 14, 3, RED);
    fillPoly([[ix + 122, 194], [ix + 132, 194], [ix + 127, 199]], rgb(240, 140, 40));
  }
  // badge
  fillCircle(x0 + 18, 180, 12, NAVY);
  ringCircle(x0 + 18, 180, 12, 1, WHITE);
  drawText("sansBold", 14, x0 + 18, 185, String(h.n), WHITE, "center");
  // location label top-right on navy
  const locW = textWidth("sansBold", 12, h.loc) + 12;
  fillRect(x1 - 2 - locW, 168, locW, 16, NAVY);
  drawText("sansBold", 12, x1 - 2 - locW / 2, 180, h.loc, WHITE, "center");
  // stat bar
  fillRect(x0 + 1, 200, x1 - x0 - 2, 13, RED);
  drawText("sansBold", 12.5, ix + 2, 211, h.stat, WHITE);
  // region + field + tag (region shrinks to fit so it never touches the tag)
  const hTagW = textWidth("sansBold", 10.5, h.tag) + 10;
  const hRegSize = fitSize("sansBold", 12.5, h.region + " · " + h.field, iw - hTagW - 8);
  drawText("sansBold", hRegSize, ix, 229, h.region + " · " + h.field, INK);
  tagRect(x1 - 6, 218, h.tag, 10.5);
  // headline: bold heavy serif, sentence case, 2 lines
  const hl = wrapText("serifBold", 28, h.headline, iw);
  console.log("hero " + h.n + " headline lines=" + hl.length + " " + JSON.stringify(hl));
  let y = 258;
  for (const line of hl) {
    drawText("serifBold", 28, ix, y, line, INK);
    y += 30;
  }
  // deck: clean serif, up to 3 lines
  const dk = wrapText("serif", 14.5, h.deck, iw);
  console.log("hero " + h.n + " deck lines=" + dk.length + " " + JSON.stringify(dk));
  y = 306;
  for (const line of dk) {
    drawText("serif", 14.5, ix, y, line, INK);
    y += 18;
  }
  // WHY IT MATTERS
  drawText("sansBold", 10.5, ix, 360, "WHY IT MATTERS", RED);
  drawText("serif", 13, ix, 375, h.why, INK);
  // source — must sit fully inside the card with clear space below
  drawText("serif", 11, ix, 391, h.source, INK);
}

function drawNumbersPanel(x0: number, x1: number): void {
  fillRect(x0, 167, x1 - x0, 234, NAVY);
  drawText("sansBold", 12, (x0 + x1) / 2, 184, "THE DAY IN NUMBERS", GOLD, "center");
  let y = 210;
  for (const item of NUMBERS) {
    drawText("sansBold", 26, (x0 + x1) / 2, y, item[0], GOLD, "center");
    drawText("sansBold", 10, (x0 + x1) / 2, y + 13, item[1], WHITE, "center");
    y += 33;
  }
}

function drawMedium(m: Medium, x0: number, x1: number, yTop: number): void {
  const ix = x0 + 6;
  const iw = x1 - x0 - 12;
  const yBot = yTop + 127;
  fillRect(x0, yTop, x1 - x0, 1, INK);
  fillRect(x0, yBot - 1, x1 - x0, 1, INK);
  fillRect(x0, yTop, 1, 127, INK);
  fillRect(x1 - 1, yTop, 1, 127, INK);
  // header strip: navy location left, red stat right
  const split = x0 + Math.floor((x1 - x0) * 0.52);
  fillRect(x0 + 1, yTop + 1, split - x0 - 1, 12, NAVY);
  fillRect(split, yTop + 1, x1 - split - 1, 12, RED);
  const locSize = fitSize("sansBold", 10.5, m.loc, split - x0 - 10);
  drawText("sansBold", locSize, ix, yTop + 10, m.loc, WHITE);
  const statSize = fitSize("sansBold", 10.5, m.stat, x1 - split - 10);
  drawText("sansBold", statSize, x1 - 6, yTop + 10, m.stat, WHITE, "right");
  // region + field + tag (region shrinks to fit so it never touches the tag)
  const mTagW = textWidth("sansBold", 9.5, m.tag) + 10;
  const mRegSize = fitSize("sansBold", 11.5, m.region + " · " + m.field, iw - mTagW - 6);
  console.log("medium " + m.n + " region size=" + mRegSize);
  drawText("sansBold", mRegSize, ix, yTop + 30, m.region + " · " + m.field, INK);
  tagRect(x1 - 6, yTop + 19, m.tag, 9.5);
  // headline: bold serif, 2 lines max
  const hl = wrapText("serifBold", 18, m.headline, iw);
  console.log("medium " + m.n + " headline lines=" + hl.length + " " + JSON.stringify(hl));
  let y = yTop + 52;
  for (const line of hl) {
    drawText("serifBold", 18, ix, y, line, INK);
    y += 21;
  }
  // deck: clean serif, 2 lines max
  const dk = wrapText("serif", 13, m.deck, iw);
  console.log("medium " + m.n + " deck lines=" + dk.length + " " + JSON.stringify(dk));
  y = yTop + 92;
  for (const line of dk) {
    drawText("serif", 13, ix, y, line, INK);
    y += 16;
  }
}

function drawMap(): void {
  // header
  drawText("sansBold", 14, 16, 412, "WHERE IT HAPPENED", INK);
  // map box
  fillRect(16, 416, 637, 73, SEA);
  fillRect(16, 416, 637, 1, INK);
  fillRect(16, 488, 637, 1, INK);
  fillRect(16, 416, 1, 73, INK);
  fillRect(652, 416, 1, 73, INK);
  const land: Pt[][] = [
    [[22, 430], [55, 421], [105, 420], [140, 428], [138, 444], [105, 452], [65, 452], [38, 444], [22, 436]],
    [[165, 421], [182, 421], [180, 429], [166, 429]],
    [[128, 456], [158, 452], [172, 461], [162, 478], [144, 485], [130, 471]],
    [[298, 426], [325, 421], [342, 427], [336, 438], [312, 441], [298, 435]],
    [[302, 444], [344, 442], [360, 453], [350, 472], [326, 481], [306, 466]],
    [[360, 421], [470, 417], [555, 423], [572, 436], [540, 450], [470, 454], [410, 450], [372, 441], [360, 430]],
    [[545, 463], [598, 459], [612, 467], [598, 479], [556, 479], [543, 471]],
  ];
  for (const poly of land) fillPoly(poly, LAND);
  fillPoly([[540, 462], [600, 458], [615, 466], [600, 478], [555, 478], [540, 470]], LAND2);
  // pins
  for (const pin of PINS) {
    const col = REGION_COLOR[pin[2]];
    fillCircle(pin[0], pin[1], 8, col);
    ringCircle(pin[0], pin[1], 8, 1, WHITE);
    drawText("sansBold", pin[3] >= 10 ? 9 : 10, pin[0], pin[1] + 3.5, String(pin[3]), WHITE, "center");
  }
  // legend box
  fillRect(660, 416, 346, 1, INK);
  fillRect(660, 488, 346, 1, INK);
  fillRect(660, 416, 1, 73, INK);
  fillRect(1005, 416, 1, 73, INK);
  drawText("sansBold", 11, 668, 427, "PINS ARE NUMBERED STORIES — COLOURS ARE REGIONS", INK);
  const pinLines = [
    "1 MADRID · 2 LUSAIL · 3 CAPE CANAVERAL · 4 VANDENBERG ·",
    "5 VALENCIA · 6 BOLOGNA · 7 VIENNA · 8 QUITO · 9 SYDNEY ·",
    "10 MANILA · 11 DHAKA · 12 NAIROBI · 13 LONDON",
  ];
  let ly = 440;
  for (const line of pinLines) {
    drawText("serif", 10.5, 668, ly, line, INK);
    ly += 11;
  }
  // region swatches, 2 rows of 5
  const names = ["EUROPE", "N. AMERICA", "SE ASIA", "AFRICA", "GLOBAL", "MID. EAST", "LATIN AM.", "S. ASIA", "E. ASIA", "OCEANIA"];
  for (let r = 0; r < 2; r++) {
    for (let i = 0; i < 5; i++) {
      const idx = r * 5 + i;
      const sx = 668 + i * 67;
      const sy = 466 + r * 11;
      fillRect(sx, sy, 8, 8, REGION_COLOR[names[idx]]);
      drawText("sansBold", 9, sx + 11, sy + 8, names[idx], INK);
    }
  }
}

function drawAlso(): void {
  drawText("sansBold", 14, 16, 770, "ALSO ON SUNDAY — 31 MORE DATED STORIES", INK);
  const leftX = 16;
  const rightX = 516;
  const colW = 489;
  let li = 0;
  let ri = 0;
  for (const a of ALSO) {
    const col = a.n <= 29 ? 0 : 1;
    const idx = col === 0 ? li++ : ri++;
    const x = col === 0 ? leftX : rightX;
    const y = 782 + idx * 11.7;
    const numW = textWidth("sansBold", 11, a.n + ". ");
    drawText("sansBold", 11, x, y, a.n + ".", INK);
    let cx = x + numW + 2;
    drawText("serifBold", 11, cx, y, a.head, INK);
    cx += textWidth("serifBold", 11, a.head);
    const mid = " — " + a.deck + " — " + a.source;
    drawText("serif", 11, cx, y, mid, INK);
    const total = numW + 2 + textWidth("serifBold", 11, a.head) + textWidth("serif", 11, mid);
    if (total > colW) console.log("ALSO " + a.n + " OVERFLOW width=" + total.toFixed(0) + " max=" + colW);
  }
}

function drawFooterPara(lead: string, body: string, yStart: number): number {
  const leadW = textWidth("serifBold", 11, lead);
  const firstW = 989 - leadW;
  const firstLines = wrapText("serif", 11, body, firstW);
  const restLines = wrapText("serif", 11, body, 989);
  // first line: lead (bold) + first chunk of body (regular)
  let y = yStart;
  const first = firstLines[0];
  drawText("serifBold", 11, 16, y, lead, INK);
  drawText("serif", 11, 16 + leadW, y, first, INK);
  y += 13;
  // remaining body words after the first chunk
  const used = first.length;
  let remaining = body.slice(used).trim();
  if (remaining !== "") {
    const more = wrapText("serif", 11, remaining, 989);
    for (const line of more) {
      drawText("serif", 11, 16, y, line, INK);
      y += 13;
    }
  }
  void restLines;
  return y;
}

function main(): void {
  fillRect(0, 0, W, H, PAPER);
  // frame
  fillRect(3, 3, 1018, 2, INK);
  fillRect(3, 1019, 1018, 2, INK);
  fillRect(3, 3, 2, 1018, INK);
  fillRect(1019, 3, 2, 1018, INK);
  // kicker
  drawText("sansBold", 13, 16, 20, "THE WORLD IN ONE DAY", INK);
  drawText("sansBold", 13, 1005, 20, "44 DATED STORIES · 10 REGIONS · 17 FIELDS", INK, "right");
  hline(16, 23, 989, INK);
  // masthead: bold heavy classic Times-like serif, TITLE CASE (leaders' treatment)
  drawText("serifBold", 72, 512, 76, "Sunday 29 November 2026", INK, "center");
  hline(16, 95, 989, INK);
  hline(16, 98, 989, INK);
  // subhead: RED ITALIC serif (leaders' treatment)
  drawText("serifItalic", 19, 512, 116, "Spain votes · Russell on pole · Cygnus flies · OPEC+ sets 2027 quotas", RED, "center");
  // region chips
  const chipW = 989 / 10;
  for (let i = 0; i < CHIPS.length; i++) {
    const x = 16 + i * chipW;
    fillRect(Math.round(x) + (i === 0 ? 0 : 1), 122, Math.floor(chipW) - 1, 16, CHIPS[i][1]);
    drawText("sansBold", 12, Math.round(x) + chipW / 2, 134, CHIPS[i][0], WHITE, "center");
  }
  // UTC strip
  fillRect(16, 143, 989, 18, NAVY);
  const segs: [string, number[]][] = [["THE DAY IN UTC", WHITE]];
  for (const it of UTC_ITEMS) {
    segs.push([it[0], GOLD]);
    segs.push([it[1], WHITE]);
  }
  let totalW = 0;
  for (const s of segs) totalW += textWidth("sansBold", 13, s[0]);
  const gap = (989 - 16 - totalW) / (segs.length - 1);
  let ux = 24;
  for (const s of segs) {
    drawText("sansBold", 13, ux, 156, s[0], s[1]);
    ux += textWidth("sansBold", 13, s[0]) + gap;
  }
  // heroes + numbers panel
  const heroXs: [number, number][] = [[16, 277], [288, 549], [560, 821]];
  for (let i = 0; i < 3; i++) drawHero(HEROES[i], heroXs[i][0], heroXs[i][1]);
  drawNumbersPanel(832, 1005);
  // map band
  drawMap();
  // mediums
  const medXs: [number, number][] = [[16, 205], [216, 405], [416, 605], [616, 805], [816, 1005]];
  for (let i = 0; i < 5; i++) drawMedium(MEDIUMS[i], medXs[i][0], medXs[i][1], 492);
  for (let i = 0; i < 5; i++) drawMedium(MEDIUMS[5 + i], medXs[i][0], medXs[i][1], 622);
  // ALSO list
  drawAlso();
  // footer
  let fy = drawFooterPara(FOOT1_LEAD, FOOT1, 976);
  fy = drawFooterPara(FOOT2_LEAD, FOOT2, fy + 2);
  console.log("footer ends y=" + fy);
  writePng("/output/entry.png");
  console.log("wrote /output/entry.png");
}

main();

// End of the Sum 29 leader-font broadsheet entry.
