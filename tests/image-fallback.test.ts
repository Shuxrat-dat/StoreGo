import sharp from "sharp";
import { applyOrientation, jpegOrientation, processImageFallback } from "@/modules/catalog/image-fallback";

// Запасная обработка фото без sharp (D108). sharp здесь нужен только чтобы сделать входные файлы и прочитать результат.
const MAX = 800;
const red = { r: 200, g: 40, b: 40 };

describe("запасная обработка фото", () => {
  it("JPEG с EXIF-поворотом: размер как у sharp, цвет сохранён, метаданных нет", async () => {
    const jpg = await sharp({ create: { width: 2000, height: 1500, channels: 3, background: red } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    expect(jpegOrientation(new Uint8Array(jpg))).toBe(6);

    const out = await processImageFallback(new Uint8Array(jpg), "jpeg", MAX);
    expect([out.width, out.height]).toEqual([600, 800]); // после поворота высокое фото
    const ref = await sharp(jpg).rotate().resize({ width: MAX, height: MAX, fit: "inside" }).webp().toBuffer({ resolveWithObject: true });
    expect([ref.info.width, ref.info.height]).toEqual([out.width, out.height]);

    const meta = await sharp(Buffer.from(out.data)).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.exif).toBeUndefined();
    const { data } = await sharp(Buffer.from(out.data)).raw().toBuffer({ resolveWithObject: true });
    expect(Math.abs(data[0] - red.r)).toBeLessThan(12);
    expect(Math.abs(data[1] - red.g)).toBeLessThan(12);
  });

  it("маленькое PNG с прозрачностью не увеличивается, прозрачность остаётся", async () => {
    const png = await sharp({ create: { width: 120, height: 80, channels: 4, background: "#00ff0080" } }).png().toBuffer();
    const out = await processImageFallback(new Uint8Array(png), "png", MAX);
    expect([out.width, out.height]).toEqual([120, 80]);
    const { data } = await sharp(Buffer.from(out.data)).raw().ensureAlpha().toBuffer({ resolveWithObject: true });
    expect(data[3]).toBeGreaterThan(100);
    expect(data[3]).toBeLessThan(160);
  });

  it("WebP на входе читается и уменьшается", async () => {
    const webp = await sharp({ create: { width: 1600, height: 800, channels: 3, background: red } }).webp().toBuffer();
    const out = await processImageFallback(new Uint8Array(webp), "webp", MAX);
    expect([out.width, out.height]).toEqual([800, 400]);
  });

  it("повреждённый файл даёт ошибку", async () => {
    await expect(processImageFallback(new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), "jpeg", MAX)).rejects.toThrow();
  });

  it("все 8 ориентаций ставят пиксели туда же, куда EXIF", () => {
    // Картинка 2x1: левый пиксель красный, правый синий.
    const src = { data: new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]), width: 2, height: 1 };
    const at = (img: ReturnType<typeof applyOrientation>, x: number, y: number) => (img.data[(y * img.width + x) * 4] === 255 ? "R" : "B");
    // ориентация: [ширина, высота, пиксель (0,0), последний пиксель]
    const cases: Record<number, [number, number, string, string]> = {
      1: [2, 1, "R", "B"],
      2: [2, 1, "B", "R"],
      3: [2, 1, "B", "R"],
      4: [2, 1, "R", "B"],
      5: [1, 2, "R", "B"],
      6: [1, 2, "R", "B"],
      7: [1, 2, "B", "R"],
      8: [1, 2, "B", "R"],
    };
    for (const [o, [w, h, first, last]] of Object.entries(cases)) {
      const img = applyOrientation(src, Number(o));
      expect([img.width, img.height]).toEqual([w, h]);
      expect([at(img, 0, 0), at(img, img.width - 1, img.height - 1)]).toEqual([first, last]);
    }
  });
});
