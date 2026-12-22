"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cameraAvailable, loadDetector, shrinkPhoto } from "@/components/catalog/barcode-camera";
import { mergeSpoken } from "@/components/catalog/dictation";
import { DictationButton } from "@/components/catalog/dictation-button";
import { catalogRequest, type CatalogErrorKey } from "./catalog-api";
import { fill } from "./catalog-tools";
import { barcodeWarning, dayKey, findExact, isValidBarcode, joinSeries, normalizeName } from "./quick-entry-logic";

export type QuickLabels = {
  errors: Record<CatalogErrorKey, string>;
  statuses: Record<string, string>;
  barcode: string;
  barcodePlaceholder: string;
  find: string;
  camera: string;
  cameraStop: string;
  cameraHint: string;
  cameraError: string;
  name: string;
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
  more: string;
  carry: string;
  carryClear: string;
  // Диктовка названия голосом (язык распознавания — по языку интерфейса).
  voiceLang: string;
  voiceStart: string;
  voiceStop: string;
  voiceError: string;
  // Серия оттенков: общее начало + оттенок.
  series: string;
  seriesPrefix: string;
  seriesPrefixPlaceholder: string;
  seriesShade: string;
  seriesHint: string;
  seriesPreview: string;
  errorShade: string;
  today: string;
  recent: string;
  del: string;
  delConfirm: string;
  deleted: string;
};

type Item = { id: string; barcode: string; name: string; status: string; hasImage: boolean; updatedAt: string };
type Phase = "idle" | "found" | "new";
type Message = { kind: "ok" | "error" | "warn"; text: string };

const COUNT_KEY = "storego-quick-count";
const RECENT_LIMIT = 10;
const PHOTO_MAX_SIDE = 800; // столько же, сколько хранит сервер: больше пересылать незачем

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

// Быстрый ввод в общий справочник (B1c): штрихкод со сканера, клавиатуры или камеры -> название и фото -> Enter -> следующий товар.
// Категория, единица и цены здесь не вводятся (по решению владельца): сервер ставит единицу «шт» и пустую категорию.
// Все правила (уникальность штрихкода, права) проверяет сервер; здесь только удобство и подсказки.
export function QuickEntry({ labels }: { labels: QuickLabels }) {
  const router = useRouter();
  const barcodeRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);

  const [barcode, setBarcode] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [found, setFound] = useState<Item | null>(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [recent, setRecent] = useState<Item[]>([]);
  const [count, setCount] = useState(0);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraSupported, setCameraSupported] = useState(false);
  // «Ещё штрихкод» для того же товара: название и фото переносятся на следующий штрихкод. Ref нужен, потому что камера
  // вызывает lookup из старого замыкания; state — только для показа подсказки.
  // shade — то, что подставится в поле, когда включена серия (оттенок без общего начала).
  const carryRef = useRef<{ name: string; shade: string; photo: File | null } | null>(null);
  const [carryName, setCarryName] = useState<string | null>(null);
  const setCarry = (value: { name: string; shade: string; photo: File | null } | null) => {
    carryRef.current = value;
    setCarryName(value?.name ?? null);
  };
  // Серия оттенков: общее начало запоминается между товарами, вводится только оттенок. Ref нужен камере (старое замыкание).
  const [series, setSeries] = useState(false);
  const [prefix, setPrefix] = useState("");
  const seriesRef = useRef(false);
  const toggleSeries = (on: boolean) => {
    seriesRef.current = on;
    setSeries(on);
  };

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
    setName("");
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
      setName(exact.name);
      setEditing(false);
      setPhase("found");
    } else {
      setFound(null);
      setName(carryRef.current ? (seriesRef.current ? carryRef.current.shade : carryRef.current.name) : "");
      setPhase("new");
      focusLater(nameRef);
    }
  }

  async function save(more = false) {
    if (pending) return;
    const seriesNew = series && !found;
    const shade = normalizeName(name);
    if (seriesNew && !shade) {
      setMessage({ kind: "error", text: labels.errorShade });
      focusLater(nameRef);
      return;
    }
    const clean = seriesNew ? joinSeries(prefix, name) : shade;
    if (!clean) {
      setMessage({ kind: "error", text: labels.errorName });
      focusLater(nameRef);
      return;
    }
    setPending(true);
    setMessage(null);
    const result = found
      ? await catalogRequest<Item>("PATCH", `/${found.id}`, { name: clean })
      : await catalogRequest<Item>("POST", "", { barcode: barcode.trim(), name: clean });
    if (!result.ok) {
      setPending(false);
      // Кто-то (или другой экран) уже добавил этот штрихкод: показываем найденную запись вместо ошибки.
      if (result.errorKey === "barcodeTaken") return void lookup(barcode);
      return fail(result.errorKey);
    }
    const item = result.data;
    const photo = fileRef.current?.files?.[0] ?? carryRef.current?.photo ?? undefined;
    setCarry(more ? { name: item.name, shade: seriesNew ? shade : item.name, photo: photo ?? null } : null);
    setPending(false);
    setRecent((r) => [item, ...r.filter((x) => x.id !== item.id)].slice(0, RECENT_LIMIT));
    if (!found) {
      const next = count + 1;
      setCount(next);
      writeCount(next);
    }
    reset(true);
    setMessage({ kind: "ok", text: fill(found ? labels.updated : labels.saved, { name: item.name }) });
    // Фото грузится в фоне: можно сразу вводить следующий товар. Сначала телефон уменьшает снимок (на сервер идёт ~100 КБ, а не 4 МБ).
    if (photo) void uploadPhoto(item.id, photo);
  }

  async function uploadPhoto(id: string, photo: File) {
    let body: Blob = photo;
    try {
      body = await shrinkPhoto(photo, PHOTO_MAX_SIDE);
    } catch {
      // Браузер не смог уменьшить (редкий формат): отправляем как есть, сервер обработает сам.
    }
    const upload = new FormData();
    upload.append("file", body, "photo.jpg");
    const up = await catalogRequest("PUT", `/${id}/image`, upload);
    if (!up.ok) setMessage({ kind: "warn", text: labels.photoFailed });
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

  const seriesNew = series && !found;
  const fields = (
    <div className="flex flex-col gap-3">
      <input
        ref={nameRef}
        aria-label={seriesNew ? labels.seriesShade : labels.name}
        placeholder={seriesNew ? labels.seriesShade : labels.name}
        value={name}
        maxLength={200}
        disabled={pending}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void save();
          }
        }}
        className={inputClass}
      />
      {seriesNew && <p className="text-sm text-neutral-600">{fill(labels.seriesPreview, { name: joinSeries(prefix, name) || "…" })}</p>}
      <div className="flex flex-wrap gap-2">
        <DictationButton
          lang={labels.voiceLang}
          startLabel={labels.voiceStart}
          stopLabel={labels.voiceStop}
          errorLabel={labels.voiceError}
          disabled={pending}
          className="h-12 rounded-xl border border-input bg-background px-4 text-base"
          onText={(spoken) => setName((n) => mergeSpoken(n, spoken))}
        />
      </div>
      <label className="flex flex-col gap-1 text-sm text-neutral-500">
        {labels.photo}
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" disabled={pending} className="text-base" />
        <span className="text-xs">{labels.photoHint}</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="lg" className="h-14 flex-1 text-lg" disabled={pending} onClick={() => void save()}>
          {labels.save}
        </Button>
        {!found && (
          <Button type="button" size="lg" variant="outline" className="h-14 text-lg" disabled={pending} onClick={() => void save(true)}>
            {labels.more}
          </Button>
        )}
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
        <label className="flex items-center gap-3 text-base font-medium">
          <input type="checkbox" checked={series} disabled={pending} onChange={(e) => toggleSeries(e.target.checked)} className="size-5" />
          {labels.series}
        </label>
        {series && (
          <>
            <input
              aria-label={labels.seriesPrefix}
              placeholder={labels.seriesPrefixPlaceholder}
              value={prefix}
              maxLength={150}
              disabled={pending}
              onChange={(e) => setPrefix(e.target.value)}
              className={inputClass}
            />
            <p className="text-xs text-neutral-500">{labels.seriesHint}</p>
          </>
        )}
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

      {carryName && phase !== "found" && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed p-3 text-base">
          <span>{fill(labels.carry, { name: carryName })}</span>
          <Button type="button" size="sm" variant="ghost" onClick={() => setCarry(null)}>
            {labels.carryClear}
          </Button>
        </div>
      )}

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
              <p className="text-base text-neutral-600">{labels.statuses[found.status] ?? found.status}</p>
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
                <span className="font-mono text-sm text-neutral-500">{r.barcode}</span>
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
