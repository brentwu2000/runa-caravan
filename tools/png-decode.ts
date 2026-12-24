// Minimal PNG decoder for the art build (tools/gen-placeholder-art.ts): reads the checked-in
// CC0 source sheets under client/assets/art/. Supports non-interlaced PNGs of colour type
// 0/2/3/4/6, bit depth 8 (and 1/2/4 for palette / grey). Returns straight RGBA8 pixels.
import { inflateSync } from 'node:zlib';

export interface DecodedPng {
  w: number;
  h: number;
  px: Uint8Array; // RGBA8, row-major
}

const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Largest image the art build accepts (pixels): far above any sheet, far below OOM. */
export const MAX_PIXELS = 16 * 1024 * 1024;

export function decodePng(buf: Uint8Array, name = 'png'): DecodedPng {
  if (buf.length < 8) throw new Error(`${name}: not a PNG`);
  for (let i = 0; i < 8; i++) if (buf[i] !== SIG[i]) throw new Error(`${name}: not a PNG`);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let pos = 8;
  let w = 0;
  let h = 0;
  let depth = 8;
  let ctype = 6;
  let sawIhdr = false;
  let sawEnd = false;
  let palette: Uint8Array = new Uint8Array(0);
  let trns: Uint8Array = new Uint8Array(0);
  const idat: Uint8Array[] = [];
  while (pos < buf.length) {
    if (pos + 12 > buf.length) throw new Error(`${name}: truncated chunk header at ${pos}`);
    const len = dv.getUint32(pos);
    const type = String.fromCharCode(...buf.subarray(pos + 4, pos + 8));
    const start = pos + 8;
    if (start + len + 4 > buf.length) throw new Error(`${name}: truncated ${type} chunk`);
    const data = buf.subarray(start, start + len);
    pos += 12 + len;
    if (!sawIhdr && type !== 'IHDR') throw new Error(`${name}: first chunk is ${type}, not IHDR`);
    if (type === 'IHDR') {
      if (sawIhdr) throw new Error(`${name}: duplicate IHDR`);
      if (len !== 13) throw new Error(`${name}: IHDR length ${len}`);
      sawIhdr = true;
      w = dv.getUint32(start);
      h = dv.getUint32(start + 4);
      depth = data[8] ?? 8;
      ctype = data[9] ?? 6;
      if ((data[12] ?? 0) !== 0) throw new Error(`${name}: interlaced PNG not supported`);
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') {
      sawEnd = true;
      break;
    }
  }
  if (!sawIhdr) throw new Error(`${name}: missing IHDR`);
  if (idat.length === 0) throw new Error(`${name}: missing IDAT`);
  if (!sawEnd) throw new Error(`${name}: missing IEND (truncated file)`);
  if (w === 0 || h === 0) throw new Error(`${name}: empty image ${w}x${h}`);
  if (w * h > MAX_PIXELS) throw new Error(`${name}: ${w}x${h} exceeds ${MAX_PIXELS} pixels`);
  const channels: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const ch = channels[ctype];
  if (ch === undefined) throw new Error(`${name}: colour type ${ctype}`);
  if (depth !== 8 && !(depth < 8 && (ctype === 3 || ctype === 0))) {
    throw new Error(`${name}: bit depth ${depth} with colour type ${ctype}`);
  }
  if (ctype === 3 && palette.length === 0) throw new Error(`${name}: palette image without PLTE`);
  const stride = Math.ceil((w * ch * depth) / 8);
  const expected = h * (stride + 1);
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat), { maxOutputLength: expected + 1 });
  } catch (err) {
    throw new Error(`${name}: bad image data (${(err as Error).message})`, { cause: err });
  }
  if (raw.length !== expected) {
    throw new Error(`${name}: image data is ${raw.length} bytes, expected ${expected}`);
  }
  const bpp = Math.max(1, (ch * depth) >> 3);
  const cur = new Uint8Array(stride);
  const prev = new Uint8Array(stride);
  const out = new Uint8Array(w * h * 4);
  let rp = 0;
  for (let y = 0; y < h; y++) {
    const ft = raw[rp++] ?? 0;
    if (ft > 4) throw new Error(`${name}: filter type ${ft} on row ${y}`);
    for (let i = 0; i < stride; i++) {
      const x = raw[rp++] ?? 0;
      const a = i >= bpp ? (cur[i - bpp] ?? 0) : 0;
      const b = prev[i] ?? 0;
      const c = i >= bpp ? (prev[i - bpp] ?? 0) : 0;
      let v = x;
      if (ft === 1) v = x + a;
      else if (ft === 2) v = x + b;
      else if (ft === 3) v = x + ((a + b) >> 1);
      else if (ft === 4) v = x + paeth(a, b, c);
      cur[i] = v & 255;
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      let r: number;
      let g: number;
      let bl: number;
      let al = 255;
      if (depth < 8) {
        const bit = x * depth;
        const s = cur[bit >> 3] ?? 0;
        const v = (s >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
        if (ctype === 3) {
          if (v * 3 + 2 >= palette.length)
            throw new Error(`${name}: palette index ${v} out of range`);
          r = palette[v * 3] ?? 0;
          g = palette[v * 3 + 1] ?? 0;
          bl = palette[v * 3 + 2] ?? 0;
          al = v < trns.length ? (trns[v] ?? 255) : 255;
        } else {
          r = g = bl = Math.round((v * 255) / ((1 << depth) - 1));
        }
      } else if (ctype === 3) {
        const v = cur[x] ?? 0;
        if (v * 3 + 2 >= palette.length)
          throw new Error(`${name}: palette index ${v} out of range`);
        r = palette[v * 3] ?? 0;
        g = palette[v * 3 + 1] ?? 0;
        bl = palette[v * 3 + 2] ?? 0;
        al = v < trns.length ? (trns[v] ?? 255) : 255;
      } else if (ctype === 0) {
        r = g = bl = cur[x] ?? 0;
      } else if (ctype === 4) {
        r = g = bl = cur[x * 2] ?? 0;
        al = cur[x * 2 + 1] ?? 255;
      } else if (ctype === 2) {
        r = cur[x * 3] ?? 0;
        g = cur[x * 3 + 1] ?? 0;
        bl = cur[x * 3 + 2] ?? 0;
      } else {
        r = cur[x * 4] ?? 0;
        g = cur[x * 4 + 1] ?? 0;
        bl = cur[x * 4 + 2] ?? 0;
        al = cur[x * 4 + 3] ?? 255;
      }
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = bl;
      out[o + 3] = al;
    }
    prev.set(cur);
  }
  return { w, h, px: out };
}
