"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { catalogRequest, type CatalogErrorKey } from "./catalog-api";
import { CATALOG_UNITS, fill } from "./catalog-tools";
import { barcodeWarning, dayKey, findExact, isValidBarcode, normalizeCategory, normalizeName } from "./quick-entry-logic";

export type QuickLabels = {
  errors: Record<CatalogErrorKey, string>;
  statuses: Record<string, string>;
  units: Record<string, string>;
  barcode: string;
  barcodePlaceholder: string;
  find: string;
  camera: string;
  cameraStop: string;
  cameraHint: string;
  cameraError: string;
  name: string;
  category: string;
  unit: string;
  photo: string;
  photoHint: string;
  save: string;
  next: string;
  edit: string;
  cancel: string;
  foundTitle: string;
  newTitle: string;
  warnCheckDigit: string;
  errorBarcode: string;
  errorName: string;
  saved: string;
  updated: string;
  photoFailed: string;
  today: string;
  recent: string;
  del: string;
  delConfirm: string;
  deleted: string;
};

type Item = { id: string; barcode: string; name: string; category: string; unitCode: string; status: string; hasImage: boolean; updatedAt: string };
type Phase = "idle" | "found" | "new";
type Form = { name: string; category: string; unitCode: string };
type Message = { kind: "ok" | "error" | "warn"; text: string };

const COUNT_KEY = "storego-quick-count";
const RECENT_LIMIT = 10;
const emptyForm = (unitCode: string): Form => ({ name: "", category: "", unitCode });

// Минимальное описание BarcodeDetector. Встроенный есть не везде (Chrome на Android, часть настольных; в Safari на iPhone нет).
type DetectorCtor = new (options: { formats: string[] }) => { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> };

const cameraAvailable = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

// Встроенный распознаватель, а если его нет — библиотека barcode-detector (ZXing); её .wasm отдаётся с нашего сервера (public/zxing),
// а не с чужого CDN, и подгружается только при первом нажатии «Камера».
async function loadDetector(): Promise<DetectorCtor> {
  if ("BarcodeDetector" in window) return (window as unknown as { BarcodeDetector: DetectorCtor }).BarcodeDetector;
  const lib = await import("barcode-detector/ponyfill");
  lib.prepareZXingModule({
    overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? `/zxing/${path}` : prefix + path) },
  });
  return lib.BarcodeDetector as unknown as DetectorCtor;
}

function readCount(): number {
  try {
    const raw = JSON.parse(window.localStorage.getItem(COUNT_KEY) ?? "null") as { day?: string; count?: number } | null;
    return raw?.day === dayKey() && typeof raw.count === "number" ? raw.count : 0;
  } catch {
    return 0;
  }
}
function writeCount(count: number) {
  try {
    window.localStorage.setItem(COUNT_KEY, JSON.stringify({ day: dayKey(), count }));
  } catch {
    // Счётчик только для удобства: без хранилища браузера просто не запоминается.
  }
}

const inputClass = "h-14 w-full min-w-0 rounded-xl border border-input bg-background px-4 text-lg";

// Быстрый ввод в общий справочник (B1c): штрихкод со сканера, клавиатуры или камеры -> название и категория -> Enter -> следующий товар.
// Все правила (уникальность штрихкода, права) проверяет сервер; здесь только удобство и подсказки.
export function QuickEntry({ labels, initialCategories }: { labels: QuickLabels; initialCategories: string[] }) {
  const router = useRouter();
  const barcodeRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const categoryRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);

  const [barcode, setBarcode] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [found, setFound] = useState<Item | null>(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Form>(() => emptyForm("pcs"));
  const [categories, setCategories] = useState<string[]>(initialCategories);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [recent, setRecent] = useState<Item[]>([]);
  const [count, setCount] = useState(0);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraSupported, setCameraSupported] = useState(false);

  useEffect(() => {
    // Только после загрузки страницы: значения зависят от браузера, на сервере их нет.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- одноразовое чтение браузерного хранилища и возможностей
    setCount(readCount());
    setCameraSupported(cameraAvailable());
  }, []);

  const focusLater = (el: React.RefObject<HTMLInputElement | null>) => setTimeout(() => el.current?.focus(), 0);

  const stopCamera = useCallback(() => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraOn(false);
  }, []);
  useEffect(() => stopCamera, [stopCamera]);

  function fail(errorKey: CatalogErrorKey) {
    setMessage({ kind: "error", text: labels.errors[errorKey] });
    if (errorKey === "unauth") router.replace("/admin/login");
  }

  function reset(keepMessage = false) {
    setPhase("idle");
    setFound(null);
    setEditing(false);
    setBarcode("");
    setForm((f) => emptyForm(f.unitCode));
    if (fileRef.current) fileRef.current.value = "";
    if (!keepMessage) setMessage(null);
    focusLater(barcodeRef);
  }

  async function lookup(raw: string = barcode) {
    const code = raw.trim();
    if (!code || pending) return;
    if (!isValidBarcode(code)) {
      setMessage({ kind: "error", text: labels.errorBarcode });
      return;
    }
    setPending(true);
    setMessage(barcodeWarning(code) ? { kind: "warn", text: labels.warnCheckDigit } : null);
    const result = await catalogRequest<{ items: Item[] }>("GET", `?q=${encodeURIComponent(code)}`);
    setPending(false);
    if (!result.ok) return fail(result.errorKey);
    const exact = findExact(result.data.items, code);
    setBarcode(code);
    if (exact) {
      setFound(exact);
      setForm({ name: exact.name, category: exact.category, unitCode: exact.unitCode });
      setEditing(false);
      setPhase("found");
    } else {
      setFound(null);
      setForm((f) => emptyForm(f.unitCode));
      setPhase("new");
      focusLater(nameRef);
    }
  }

  async function save() {
    if (pending) return;
    const name = normalizeName(form.name);
    if (!name) {
      setMessage({ kind: "error", text: labels.errorName });
      focusLater(nameRef);
      return;
    }
    const category = normalizeCategory(form.category, categories);
    setPending(true);
    setMessage(null);
    const body = { name, category, unitCode: form.unitCode };
    const result = found
      ? await catalogRequest<Item>("PATCH", `/${found.id}`, body)
      : await catalogRequest<Item>("POST", "", { barcode: barcode.trim(), ...body });
    if (!result.ok) {
      setPending(false);
      // Кто-то (или другой экран) уже добавил этот штрихкод: показываем найденную запись вместо ошибки.
      if (result.errorKey === "barcodeTaken") return void lookup(barcode);
      return fail(result.errorKey);
    }
    const item = result.data;
    let photoFailed = false;
    const photo = fileRef.current?.files?.[0];
    if (photo) {
      const upload = new FormData();
      upload.append("file", photo, photo.name);
      const up = await catalogRequest("PUT", `/${item.id}/image`, upload);
      photoFailed = !up.ok;
    }
    setPending(false);
    if (category && !categories.includes(category)) setCategories((c) => [...c, category]);
    setRecent((r) => [item, ...r.filter((x) => x.id !== item.id)].slice(0, RECENT_LIMIT));
    if (!found) {
      const next = count + 1;
      setCount(next);
      writeCount(next);
    }
    reset(true);
    setMessage(
      photoFailed
        ? { kind: "warn", text: labels.photoFailed }
        : { kind: "ok", text: fill(found ? labels.updated : labels.saved, { name: item.name }) },
    );
  }

  // Удаление только что введённой записи (опечатка): та же функция сервера, что и в /admin/catalog.
  async function remove(item: Item) {
    if (pending || !window.confirm(fill(labels.delConfirm, { name: item.name }))) return;
    setPending(true);
    const result = await catalogRequest("DELETE", `/${item.id}`);
    setPending(false);
    if (!result.ok) return fail(result.errorKey);
    setRecent((r) => r.filter((x) => x.id !== item.id));
    setMessage({ kind: "ok", text: fill(labels.deleted, { name: item.name }) });
  }

  async function startCamera() {
    if (!cameraAvailable()) return;
    try {
      const Detector = await loadDetector();
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      setCameraOn(true);
      const video = videoRef.current;
      if (!video) return stopCamera();
      video.srcObject = stream;
      await video.play();
      const detector = new Detector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128"] });
      let busy = false;
      timerRef.current = window.setInterval(async () => {
        if (busy) return;
        busy = true;
        try {
          const codes = await detector.detect(video);
          const value = codes[0]?.rawValue?.trim();
          if (value) {
            stopCamera();
            setBarcode(value);
            void lookup(value);
          }
        } catch {
          // Кадр не распознан: пробуем на следующем.
        } finally {
          busy = false;
        }
      }, 350);
    } catch {
      stopCamera();
      setMessage({ kind: "error", text: labels.cameraError });
    }
  }

  const unitButtons = (
    <div className="flex gap-2" role="group" aria-label={labels.unit}>
      {CATALOG_UNITS.map((u) => (
        <button
          key={u}
          type="button"
          aria-pressed={form.unitCode === u}
          disabled={pending}
          onClick={() => setForm({ ...form, unitCode: u })}
          className={`h-14 min-w-16 flex-1 rounded-xl border text-lg font-semibold ${form.unitCode === u ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background"}`}
        >
          {labels.units[u]}
        </button>
      ))}
    </div>
  );

  const fields = (
    <div className="flex flex-col gap-3">
      <input
        ref={nameRef}
        aria-label={labels.name}
        placeholder={labels.name}
        value={form.name}
        maxLength={200}
        disabled={pending}
        onChange={(e) => setForm({ ...form, name: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            categoryRef.current?.focus();
          }
        }}
        className={inputClass}
      />
      <input
        ref={categoryRef}
        aria-label={labels.category}
        placeholder={labels.category}
        list="quick-categories"
        value={form.category}
        maxLength={100}
        disabled={pending}
        onChange={(e) => setForm({ ...form, category: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void save();
          }
        }}
        className={inputClass}
      />
      <datalist id="quick-categories">
        {categories.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      {unitButtons}
      <label className="flex flex-col gap-1 text-sm text-neutral-500">
        {labels.photo}
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" disabled={pending} className="text-base" />
        <span className="text-xs">{labels.photoHint}</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="lg" className="h-14 flex-1 text-lg" disabled={pending} onClick={() => void save()}>
          {labels.save}
        </Button>
        <Button type="button" size="lg" variant="outline" className="h-14 text-lg" disabled={pending} onClick={() => (editing ? setEditing(false) : reset())}>
          {labels.cancel}
        </Button>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3 text-sm text-neutral-500">
        <span>{fill(labels.today, { count })}</span>
      </div>

      <div className="flex flex-col gap-2 rounded-xl border p-4">
        <label htmlFor="quick-barcode" className="text-sm font-medium">
          {labels.barcode}
        </label>
        <div className="flex gap-2">
          <input
            id="quick-barcode"
            ref={barcodeRef}
            autoFocus
            autoComplete="off"
            inputMode="text"
            value={barcode}
            placeholder={labels.barcodePlaceholder}
            disabled={pending || phase !== "idle"}
            onChange={(e) => setBarcode(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey && barcode.trim())) {
                e.preventDefault();
                void lookup();
              }
            }}
            className={`${inputClass} font-mono`}
          />
          <Button type="button" size="lg" variant="outline" className="h-14" disabled={pending || phase !== "idle" || !barcode.trim()} onClick={() => void lookup()}>
            {labels.find}
          </Button>
        </div>
        {cameraSupported && phase === "idle" && (
          <div className="flex flex-col gap-2">
            <Button type="button" size="lg" variant="outline" className="h-12 self-start" onClick={() => (cameraOn ? stopCamera() : void startCamera())}>
              {cameraOn ? labels.cameraStop : labels.camera}
            </Button>
            <p className="text-xs text-neutral-500">{labels.cameraHint}</p>
          </div>
        )}
        <video ref={videoRef} playsInline muted className={cameraOn ? "w-full max-w-md rounded-xl bg-black" : "hidden"} />
      </div>

      {message && (
        <p role={message.kind === "error" ? "alert" : "status"} className={`text-base font-medium ${message.kind === "error" ? "text-red-600" : message.kind === "warn" ? "text-amber-700" : "text-green-700"}`}>
          {message.text}
        </p>
      )}

      {phase === "new" && (
        <div className="flex flex-col gap-3 rounded-xl border p-4">
          <h2 className="text-lg font-semibold">
            {labels.newTitle} <span className="font-mono text-base">{barcode}</span>
          </h2>
          {fields}
        </div>
      )}

      {phase === "found" && found && (
        <div className="flex flex-col gap-3 rounded-xl border p-4">
          <h2 className="text-lg font-semibold">
            {labels.foundTitle} <span className="font-mono text-base">{found.barcode}</span>
          </h2>
          {editing ? (
            fields
          ) : (
            <>
              <p className="text-xl font-semibold">{found.name}</p>
              <p className="text-base text-neutral-600">
                {[found.category, labels.units[found.unitCode] ?? found.unitCode, labels.statuses[found.status] ?? found.status].filter(Boolean).join(" · ")}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="lg" className="h-14 flex-1 text-lg" onClick={() => reset()}>
                  {labels.next}
                </Button>
                <Button type="button" size="lg" variant="outline" className="h-14 text-lg" onClick={() => { setEditing(true); focusLater(nameRef); }}>
                  {labels.edit}
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      {recent.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-neutral-500">{labels.recent}</h2>
          <ul className="flex flex-col divide-y rounded-xl border">
            {recent.map((r) => (
              <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2">
                <span className="min-w-0 break-words font-medium">{r.name}</span>
                <span className="font-mono text-sm text-neutral-500">
                  {r.barcode}
                  {r.category ? ` · ${r.category}` : ""}
                </span>
                <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => void remove(r)}>
                  {labels.del}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
