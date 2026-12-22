// Камера в браузере: распознавание штрихкода и сжатие фото. Общее для админки справочника и быстрого добавления товара.
// Камера работает только на HTTPS или localhost.

// Минимальное описание BarcodeDetector. Встроенный есть не везде (Chrome на Android, часть настольных; в Safari на iPhone нет).
export type DetectorCtor = new (options: { formats: string[] }) => { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> };

export const cameraAvailable = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

// Встроенный распознаватель, а если его нет — библиотека barcode-detector (ZXing); её .wasm отдаётся с нашего сервера (public/zxing),
// а не с чужого CDN, и подгружается только при первом нажатии «Камера».
export async function loadDetector(): Promise<DetectorCtor> {
  if ("BarcodeDetector" in window) return (window as unknown as { BarcodeDetector: DetectorCtor }).BarcodeDetector;
  const lib = await import("barcode-detector/ponyfill");
  lib.prepareZXingModule({
    overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? `/zxing/${path}` : prefix + path) },
  });
  return lib.BarcodeDetector as unknown as DetectorCtor;
}

export const BARCODE_FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128"];

// Фото с телефона (может быть HEIC и 12 МП) -> JPEG не шире maxSide пикселей; сервер принимает только такой JPEG.
export async function shrinkPhoto(file: File, maxSide = 1280): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw new Error("shrink");
  return blob;
}
