import { readFile } from "node:fs/promises";
import path from "node:path";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";

// Запасная обработка фото без sharp (D108): на серверах с процессором без SSE4/SIMD бинарный модуль sharp не загружается.
// JPEG/PNG читаются на чистом JavaScript, WebP читает и пишет WebAssembly (@jsquash/webp, версия без SIMD подбирается сама).
// Результат тот же, что у sharp: поворот по EXIF, до MAX_SIDE по большей стороне, WebP. Медленнее и тяжелее по памяти,
// поэтому лимит входа жёстче, чем у sharp.
// shortcut: лимит 24 Мп, при более крупных фото вернуть sharp-путь (сменить процессор VPS) или поднять память контейнера.
export const FALLBACK_MAX_PIXELS = 24_000_000;

type Rgba = { data: Uint8Array; width: number; height: number };
export type FallbackFormat = "jpeg" | "png" | "webp";

// Файлы .wasm читаем сами и отдаём готовым модулем: в Node встроенная загрузка по URL не работает.
const wasmDir = path.join(process.cwd(), "node_modules", "@jsquash", "webp", "codec");

async function loadWasm(file: string) {
  return WebAssembly.compile(await readFile(path.join(wasmDir, file)));
}

let encoderReady: Promise<unknown> | undefined;
let decoderReady: Promise<unknown> | undefined;

async function encodeWebp(img: Rgba): Promise<Uint8Array<ArrayBuffer>> {
  const mod = await import("@jsquash/webp/encode.js");
  const { simd } = await import("wasm-feature-detect");
  encoderReady ??= (async () => mod.init(await loadWasm(`enc/${(await simd()) ? "webp_enc_simd" : "webp_enc"}.wasm`)))();
  await encoderReady;
  const pixels = new Uint8ClampedArray(img.data.buffer, img.data.byteOffset, img.data.byteLength);
  const out = await mod.default({ data: pixels, width: img.width, height: img.height, colorSpace: "srgb" } as ImageData, { quality: 80 });
  return new Uint8Array(out);
}

async function decodeWebp(bytes: Uint8Array): Promise<Rgba> {
  const mod = await import("@jsquash/webp/decode.js");
  decoderReady ??= (async () => mod.init(await loadWasm("dec/webp_dec.wasm")))();
  await decoderReady;
  const r = await mod.default(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  return { data: new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength), width: r.width, height: r.height };
}

// Ориентация из EXIF (1..8); 1, если метки нет или файл не разобрать.
export function jpegOrientation(b: Uint8Array): number {
  let p = 2;
  while (p + 4 <= b.length && b[p] === 0xff) {
    const marker = b[p + 1];
    const len = (b[p + 2] << 8) | b[p + 3];
    if (marker === 0xe1 && len >= 16 && String.fromCharCode(...b.subarray(p + 4, p + 8)) === "Exif") {
      const t = p + 10;
      const le = b[t] === 0x49;
      const u16 = (o: number) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
      const u32 = (o: number) => (le ? (u16(o) | (u16(o + 2) << 16)) >>> 0 : ((u16(o) << 16) | u16(o + 2)) >>> 0);
      const ifd = t + u32(t + 4);
      if (ifd + 2 > b.length) return 1;
      const n = u16(ifd);
      for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12;
        if (e + 12 > b.length) break;
        if (u16(e) === 0x0112) {
          const v = u16(e + 8);
          return v >= 1 && v <= 8 ? v : 1;
        }
      }
      return 1;
    }
    if (marker === 0xda) break;
    p += 2 + len;
  }
  return 1;
}

// Уменьшение усреднением по площади, с учётом прозрачности (PNG). Не увеличивает.
export function fitInside(src: Rgba, maxSide: number): Rgba {
  const scale = Math.max(src.width, src.height) / maxSide;
  if (scale <= 1) return src;
  const width = Math.max(1, Math.round(src.width / scale));
  const height = Math.max(1, Math.round(src.height / scale));
  const out = new Uint8Array(width * height * 4);
  const sx = src.width / width;
  const sy = src.height / height;
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.min(src.height, Math.max(y0 + 1, Math.floor((y + 1) * sy)));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.min(src.width, Math.max(x0 + 1, Math.floor((x + 1) * sx)));
      let r = 0, g = 0, bl = 0, a = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * src.width + xx) * 4;
          const al = src.data[i + 3];
          r += src.data[i] * al;
          g += src.data[i + 1] * al;
          bl += src.data[i + 2] * al;
          a += al;
        }
      }
      const cnt = (y1 - y0) * (x1 - x0);
      const o = (y * width + x) * 4;
      if (a > 0) {
        out[o] = Math.round(r / a);
        out[o + 1] = Math.round(g / a);
        out[o + 2] = Math.round(bl / a);
      }
      out[o + 3] = Math.round(a / cnt);
    }
  }
  return { data: out, width, height };
}

// Поворот/отражение по EXIF-ориентации.
export function applyOrientation(src: Rgba, o: number): Rgba {
  if (o === 1) return src;
  const { width: w, height: h } = src;
  const swap = o >= 5;
  const nw = swap ? h : w;
  const nh = swap ? w : h;
  const out = new Uint8Array(nw * nh * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let nx: number, ny: number;
      switch (o) {
        case 2: nx = w - 1 - x; ny = y; break;
        case 3: nx = w - 1 - x; ny = h - 1 - y; break;
        case 4: nx = x; ny = h - 1 - y; break;
        case 5: nx = y; ny = x; break;
        case 6: nx = h - 1 - y; ny = x; break;
        case 7: nx = h - 1 - y; ny = w - 1 - x; break;
        default: nx = y; ny = w - 1 - x; break; // 8
      }
      const s = (y * w + x) * 4;
      const d = (ny * nw + nx) * 4;
      out[d] = src.data[s];
      out[d + 1] = src.data[s + 1];
      out[d + 2] = src.data[s + 2];
      out[d + 3] = src.data[s + 3];
    }
  }
  return { data: out, width: nw, height: nh };
}

function decodeRaster(bytes: Uint8Array, format: "jpeg" | "png"): Rgba {
  if (format === "jpeg") {
    const r = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: FALLBACK_MAX_PIXELS / 1e6, maxMemoryUsageInMB: 512 });
    return { data: r.data as Uint8Array, width: r.width, height: r.height };
  }
  // Размер PNG читаем из заголовка до распаковки: большой файл не должен съесть память.
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 24 || dv.getUint32(16) * dv.getUint32(20) > FALLBACK_MAX_PIXELS) throw new Error("png too large");
  const r = PNG.sync.read(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  return { data: new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength), width: r.width, height: r.height };
}

export async function processImageFallback(bytes: Uint8Array, format: FallbackFormat, maxSide: number) {
  const orientation = format === "jpeg" ? jpegOrientation(bytes) : 1;
  const raw = format === "webp" ? await decodeWebp(bytes) : decodeRaster(bytes, format);
  if (raw.width * raw.height > FALLBACK_MAX_PIXELS) throw new Error("image too large");
  const img = applyOrientation(fitInside(raw, maxSide), orientation);
  return { data: await encodeWebp(img), width: img.width, height: img.height };
}
