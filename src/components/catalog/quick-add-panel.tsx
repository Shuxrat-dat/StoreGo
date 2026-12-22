"use client";

import { Camera, ScanBarcode } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { joinSeries } from "@/components/admin/quick-entry-logic";
import type { CategoryOption, UnitOption } from "@/components/catalog/product-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MoneyInput } from "@/components/ui/money-input";
import { Badge, Card, EmptyState } from "@/components/ui/page";
import { formatMoney } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import { quickaddTranslate, type QuickAddKey } from "@/lib/i18n/quickadd-messages";
import { shrinkPhoto } from "./barcode-camera";
import { CameraScan } from "./camera-scan";
import { dictationLang, mergeSpoken } from "./dictation";
import { DictationButton } from "./dictation-button";
import { copyDirectoryPhoto, fetchDirectory } from "./directory-client";
import {
  buildProductPayload,
  buildPurchasePayload,
  buildReceivePayload,
  describeScan,
  emptyForm,
  mergeDirectory,
  seriesCarry,
  validateQuick,
  validateReceive,
  type DirectoryHit,
  type QuickErrors,
  type QuickForm,
  type ReceiveForm,
  type SeriesCarry,
} from "./quick-add-flow";

type Mode = "idle" | "new" | "found" | "receive";
type Found = { id: string; name: string; salePrice: string; unitCode: string; allowsFraction: boolean };
type Added = { id: string; name: string; salePrice: string; unitCode: string; received: string | null; isNew: boolean };
type Message = { ok: boolean; text: string };

const FIELD_ORDER = ["qa-name", "qa-unit", "qa-category", "qa-price", "qa-cost", "qa-qty", "qa-min"];
const selectCls =
  "h-11 w-full rounded-lg border border-input bg-background px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

// Быстрое добавление товара: сканер -> поля -> Ctrl+Enter, курсор возвращается к следующему товару.
export function QuickAddPanel({ units, categories }: { units: UnitOption[]; categories: CategoryOption[] }) {
  const { locale, unit } = useT();
  const tq = (key: QuickAddKey, vars?: Record<string, string | number>) => quickaddTranslate(locale, key, vars);
  const defaultUnitId = units.find((u) => u.code === "pcs")?.id ?? units[0]?.id ?? "";

  const [mode, setMode] = useState<Mode>("idle");
  const [barcode, setBarcode] = useState("");
  const [diag, setDiag] = useState<ReturnType<typeof describeScan> | null>(null);
  const [form, setForm] = useState<QuickForm>(() => emptyForm(defaultUnitId));
  const [errors, setErrors] = useState<QuickErrors>({});
  const [found, setFound] = useState<Found | null>(null);
  const [recv, setRecv] = useState<ReceiveForm>({ qty: "", cost: "" });
  const [recvErrors, setRecvErrors] = useState<Partial<Record<"qty" | "cost", QuickAddKey>>>({});
  const [added, setAdded] = useState<Added[]>([]);
  const [message, setMessage] = useState<Message | null>(null);
  const [pending, setPending] = useState(false);
  // Подсказка из общего справочника для штрихкода, которого нет в магазине (D72), и согласие взять её фото.
  const [dirHit, setDirHit] = useState<DirectoryHit | null>(null);
  const [takePhoto, setTakePhoto] = useState(true);
  // Камера телефона: чтение штрихкода, фото товара (загружается после создания) и чтение названия по фото.
  const [cameraOn, setCameraOn] = useState(false);
  const [productPhoto, setProductPhoto] = useState<Blob | null>(null);
  const [nameBusy, setNameBusy] = useState(false);
  // Серия оттенков: в поле названия только оттенок, общее начало и поля прошлого оттенка подставляются сами.
  const [series, setSeries] = useState(false);
  const [prefix, setPrefix] = useState("");
  const [carry, setCarry] = useState<SeriesCarry | null>(null);
  // Фокус ставится после перерисовки (когда поле уже появилось и не заблокировано), а не сразу после setState.
  // Защита от повторного запуска: сканер может прислать два Enter подряд (CR+LF), а state обновляется не мгновенно.
  const busy = useRef(false);
  async function guarded(fn: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    try {
      await fn();
    } finally {
      busy.current = false;
    }
  }
  const [focusReq, setFocusReq] = useState<{ id: string; n: number } | null>(null);
  const focusLater = (id: string) => setFocusReq({ id, n: Date.now() });
  useEffect(() => {
    if (focusReq) document.getElementById(focusReq.id)?.focus();
  }, [focusReq]);

  const selectedUnit = units.find((u) => u.id === form.unitId);
  const money = (v: string) => formatMoney(v, locale === "ru" ? "сум" : "so‘m");
  const set = <K extends keyof QuickForm>(key: K, value: QuickForm[K]) => setForm((f) => ({ ...f, [key]: value }));

  function reset() {
    setMode("idle");
    setBarcode("");
    setForm(emptyForm(defaultUnitId));
    setErrors({});
    setFound(null);
    setDirHit(null);
    setProductPhoto(null);
    setCameraOn(false);
    setRecv({ qty: "", cost: "" });
    setRecvErrors({});
    focusLater("qa-barcode");
  }

  function errorFromStatus(status: number, code: string | undefined): Message {
    if (code === "CONFLICT") return { ok: false, text: tq("quick.error.taken") };
    if (code === "FORBIDDEN" || status === 403) return { ok: false, text: tq("quick.error.forbidden") };
    return { ok: false, text: tq("quick.error.generic") };
  }

  // Enter или Tab в поле штрихкода (сканер присылает код и Enter; часть сканеров — Tab).
  async function commitBarcode(raw: string = barcode) {
    const code = raw.trim();
    if (!code || pending) return;
    setDiag(describeScan(code));
    setMessage(null);
    setPending(true);
    try {
      const res = await fetch(`/api/v1/products?barcode=${encodeURIComponent(code)}`);
      if (!res.ok) throw new Error("lookup");
      const item = (await res.json()).items?.[0] as Found | undefined;
      if (item) {
        setFound({ id: item.id, name: item.name, salePrice: item.salePrice, unitCode: item.unitCode, allowsFraction: item.allowsFraction });
        setMode("found");
      } else {
        const hit = await fetchDirectory(code);
        const base = { ...emptyForm(defaultUnitId), barcode: code };
        const merged = hit ? mergeDirectory(base, hit, defaultUnitId) : base;
        // В серии название из справочника не подставляется: в поле вводится только оттенок.
        setForm(series ? { ...merged, ...carry, name: "" } : merged);
        setDirHit(hit);
        setTakePhoto(true);
        setErrors({});
        setMode("new");
        focusLater(hit && !series ? "qa-price" : "qa-name");
      }
    } catch {
      setMessage({ ok: false, text: tq("panel.error.network") });
    }
    setPending(false);
  }

  // Фото товара: сжимается сразу (и HEIC с iPhone становится JPEG), на сервер уходит после создания товара.
  async function onProductPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      setProductPhoto(await shrinkPhoto(file, 1600));
      setMessage({ ok: true, text: tq("cam.photoProduct.ready") });
    } catch {
      setMessage({ ok: false, text: tq("panel.error.network") });
    }
  }

  // Фото названия: сервер читает его моделью, ответ — только подсказка в поле «Название».
  async function onNamePhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || nameBusy) return;
    setNameBusy(true);
    setMessage({ ok: true, text: tq("cam.photoName.reading") });
    try {
      const body = new FormData();
      body.append("file", await shrinkPhoto(file), "name.jpg");
      const res = await fetch("/api/v1/products/read-name", { method: "POST", body });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const reason = data?.error?.details?.reason;
        setMessage({
          ok: false,
          text: tq(data?.error?.code === "RATE_LIMITED" ? "cam.photoName.limit" : reason === "not_configured" ? "cam.photoName.off" : "cam.photoName.failed"),
        });
      } else if (typeof data?.name === "string" && data.name) {
        set("name", data.name);
        setMessage({ ok: true, text: tq("cam.photoName.done") });
      } else {
        setMessage({ ok: false, text: tq("cam.photoName.none") });
      }
    } catch {
      setMessage({ ok: false, text: tq("cam.photoName.failed") });
    }
    setNameBusy(false);
  }

  function startWithoutBarcode() {
    setBarcode("");
    setDiag(null);
    setMessage(null);
    setForm({ ...emptyForm(defaultUnitId), ...(series ? carry : null) });
    setDirHit(null);
    setErrors({});
    setMode("new");
    focusLater("qa-name");
  }

  async function saveNew() {
    if (pending) return;
    const errs = validateQuick(form, { allowsFraction: !!selectedUnit?.allowsFraction });
    if (series && errs.name) errs.name = "series.error";
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setPending(true);
    setMessage(null);
    try {
      const payload = buildProductPayload(series ? { ...form, name: joinSeries(prefix, form.name) } : form);
      const res = await fetch("/api/v1/products", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.error?.code === "CONFLICT") setErrors({ barcode: "quick.error.taken" });
        else setMessage(errorFromStatus(res.status, data?.error?.code));
        setPending(false);
        return;
      }
      const created = (await res.json()) as { id: string; name: string; salePrice: string; unitCode: string };
      let received: string | null = null;
      const purchase = buildPurchasePayload(created.id, form);
      if (purchase) {
        const pr = await fetch("/api/v1/purchases", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(purchase) });
        if (pr.ok) received = purchase.items[0].qty;
        else setMessage({ ok: false, text: tq("panel.error.partial", { name: created.name }) });
      }
      // Своё фото важнее фото справочника.
      const ownPhoto = !!productPhoto;
      let photoFailed = false;
      if (productPhoto) {
        const upload = new FormData();
        upload.append("file", productPhoto, "photo.jpg");
        photoFailed = !(await fetch(`/api/v1/products/${created.id}/image`, { method: "PUT", body: upload }).then((r) => r.ok, () => false));
      } else if (takePhoto && dirHit?.item?.hasImage) {
        photoFailed = !(await copyDirectoryPhoto(created.id, dirHit.item.id));
      }
      setAdded((prev) => [{ id: created.id, name: created.name, salePrice: created.salePrice, unitCode: created.unitCode, received, isNew: true }, ...prev]);
      const failedPurchase = !!purchase && !received;
      if (series) setCarry(seriesCarry(form));
      reset();
      setMessage(
        failedPurchase
          ? { ok: false, text: tq("panel.error.partial", { name: created.name }) }
          : photoFailed
            ? { ok: false, text: tq(ownPhoto ? "cam.photoProduct.failed" : "dir.error.photo", { name: created.name }) }
            : { ok: true, text: tq("panel.saved", { name: created.name }) },
      );
    } catch {
      setMessage({ ok: false, text: tq("panel.error.network") });
    }
    setPending(false);
  }

  async function saveReceive() {
    if (pending || !found) return;
    const errs = validateReceive(recv, { allowsFraction: found.allowsFraction });
    setRecvErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setPending(true);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/purchases", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(buildReceivePayload(found.id, recv)) });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setMessage(errorFromStatus(res.status, data?.error?.code));
        setPending(false);
        return;
      }
      setAdded((prev) => [{ id: found.id, name: found.name, salePrice: found.salePrice, unitCode: found.unitCode, received: recv.qty.trim(), isNew: false }, ...prev]);
      const qty = recv.qty.trim();
      reset();
      setMessage({ ok: true, text: tq("panel.received", { qty }) });
    } catch {
      setMessage({ ok: false, text: tq("panel.error.network") });
    }
    setPending(false);
  }

  // Enter в полях товара: к следующему полю, в последнем — сохранить. Ctrl+Enter — сохранить сразу.
  function onFormKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "Enter") return;
    const target = e.target as HTMLElement;
    if (target.tagName === "BUTTON") return;
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) return void guarded(saveNew);
    const index = FIELD_ORDER.indexOf(target.id);
    if (index === -1 || index === FIELD_ORDER.length - 1) return void guarded(saveNew);
    document.getElementById(FIELD_ORDER[index + 1])?.focus();
  }

  const fieldError = (key?: QuickAddKey) => (key ? <p className="text-sm text-red-600">{tq(key)}</p> : null);

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <Card>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2 rounded-xl border border-pos-line p-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={series}
                disabled={pending}
                onChange={(e) => {
                  setSeries(e.target.checked);
                  setCarry(null);
                }}
                className="size-4"
              />
              {tq("series.toggle")}
            </label>
            {series && (
              <>
                <Label htmlFor="qa-prefix">{tq("series.prefix")}</Label>
                <Input
                  id="qa-prefix"
                  value={prefix}
                  disabled={pending}
                  placeholder={tq("series.placeholder")}
                  onChange={(e) => {
                    // Другое начало — другая серия: цена прошлой не должна перейти молча.
                    setPrefix(e.target.value);
                    setCarry(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") focusLater("qa-barcode");
                  }}
                  className="h-11"
                />
                <p className="text-xs text-pos-muted">{tq("series.hint")}</p>
              </>
            )}
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="qa-barcode" className="text-base">
              {tq("panel.barcode")}
            </Label>
            <div className="relative">
              <ScanBarcode className="pointer-events-none absolute left-3 top-1/2 size-6 -translate-y-1/2 text-pos-primary" aria-hidden />
              <input
                id="qa-barcode"
                autoFocus
                autoComplete="off"
                inputMode="text"
                value={barcode}
                disabled={pending || mode !== "idle"}
                placeholder={tq("panel.barcode.placeholder")}
                onChange={(e) => setBarcode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey && barcode.trim())) {
                    e.preventDefault();
                    void guarded(commitBarcode);
                  }
                }}
                className="h-14 w-full rounded-xl border border-input bg-background pl-12 pr-3 font-mono text-lg outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"
              />
            </div>
            {diag && (
              <p className="text-xs text-pos-muted">
                {tq("panel.scanned", { code: diag.code, length: diag.length })}
                {!diag.digitsOnly && <span className="ml-2 text-pos-warning">{tq("panel.scanned.warn")}</span>}
              </p>
            )}
            {mode === "idle" && (
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="lg" className="h-11" disabled={pending} onClick={() => setCameraOn((on) => !on)}>
                  <Camera className="size-5" aria-hidden />
                  {tq(cameraOn ? "cam.stop" : "cam.scan")}
                </Button>
                <Button type="button" variant="outline" size="lg" className="h-11" disabled={pending} onClick={startWithoutBarcode}>
                  {tq("panel.noBarcode")}
                </Button>
              </div>
            )}
            {mode === "idle" && cameraOn && (
              <div className="flex flex-col gap-2">
                <CameraScan
                  onCode={(code) => {
                    setCameraOn(false);
                    setBarcode(code);
                    void guarded(() => commitBarcode(code));
                  }}
                  onError={() => {
                    setCameraOn(false);
                    setMessage({ ok: false, text: tq("cam.error") });
                  }}
                />
                <p className="text-xs text-pos-muted">{tq("cam.hint")}</p>
              </div>
            )}
          </div>

          {message && (
            <p role={message.ok ? "status" : "alert"} className={`text-sm font-medium ${message.ok ? "text-green-700" : "text-red-600"}`}>
              {message.text}
            </p>
          )}

          {mode === "found" && found && (
            <div className="flex flex-col gap-3 rounded-xl border border-pos-line bg-pos-tint p-4">
              <p className="text-sm font-semibold text-pos-muted">{tq("panel.found.title")}</p>
              <p className="text-lg font-bold">{found.name}</p>
              <p className="text-sm text-pos-muted">
                {money(found.salePrice)} / {unit(found.unitCode)}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="lg"
                  className="h-11"
                  onClick={() => {
                    setMode("receive");
                    focusLater("qa-recv-qty");
                  }}
                >
                  {tq("panel.found.receive")}
                </Button>
                <Link href={`/app/products/${found.id}`} className="inline-flex h-11 items-center rounded-lg border border-border px-4 text-sm font-medium hover:bg-muted">
                  {tq("panel.found.open")}
                </Link>
                <Button type="button" variant="outline" size="lg" className="h-11" onClick={reset}>
                  {tq("panel.cancel")}
                </Button>
              </div>
            </div>
          )}

          {mode === "receive" && found && (
            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                void guarded(saveReceive);
              }}
              className="flex flex-col gap-3 rounded-xl border border-pos-line bg-pos-tint p-4"
            >
              <p className="text-lg font-bold">{tq("panel.receive.title", { name: found.name })}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="qa-recv-qty">{tq("panel.field.qty")}</Label>
                  <Input id="qa-recv-qty" inputMode="decimal" value={recv.qty} disabled={pending} onChange={(e) => setRecv({ ...recv, qty: e.target.value })} aria-invalid={!!recvErrors.qty} className="h-11 bg-white" />
                  {fieldError(recvErrors.qty)}
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="qa-recv-cost">{tq("panel.field.cost")}</Label>
                  <MoneyInput id="qa-recv-cost" value={recv.cost} disabled={pending} onValueChange={(v) => setRecv({ ...recv, cost: v })} aria-invalid={!!recvErrors.cost} className="h-11 bg-white" />
                  {fieldError(recvErrors.cost)}
                </div>
              </div>
              <div className="flex gap-2">
                <Button type="submit" size="lg" className="h-11" disabled={pending}>
                  {tq("panel.receive.submit")}
                </Button>
                <Button type="button" variant="outline" size="lg" className="h-11" disabled={pending} onClick={reset}>
                  {tq("panel.cancel")}
                </Button>
              </div>
            </form>
          )}

          {mode === "new" && (
            <form
              noValidate
              onKeyDown={onFormKeyDown}
              onSubmit={(e) => {
                e.preventDefault();
                void guarded(saveNew);
              }}
              className="flex flex-col gap-4"
            >
              {dirHit?.item && (
                <div className="flex flex-col gap-2 rounded-xl border border-pos-line bg-pos-tint p-3">
                  <p className="text-sm font-medium">{tq("dir.filled")}</p>
                  {dirHit.item.hasImage && (
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={takePhoto} disabled={pending} onChange={(e) => setTakePhoto(e.target.checked)} className="size-4" />
                      {tq("dir.takePhoto")}
                    </label>
                  )}
                </div>
              )}
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="qa-name">{tq(series ? "series.shade" : "panel.field.name")}</Label>
                <Input id="qa-name" value={form.name} disabled={pending || nameBusy} onChange={(e) => set("name", e.target.value)} aria-invalid={!!errors.name} className="h-11" />
                {fieldError(errors.name)}
                {series && <p className="text-sm text-pos-muted">{tq("series.preview", { name: joinSeries(prefix, form.name) || "…" })}</p>}
                <div className="flex flex-wrap gap-2">
                  <DictationButton
                    lang={dictationLang(locale)}
                    startLabel={tq("voice.start")}
                    stopLabel={tq("voice.stop")}
                    errorLabel={tq("voice.error")}
                    disabled={pending || nameBusy}
                    className="h-11 rounded-lg border border-border px-3 text-sm font-medium hover:bg-muted"
                    onText={(spoken) => setForm((f) => ({ ...f, name: mergeSpoken(f.name, spoken) }))}
                  />
                  {/* Фото названия читает название целиком: в серии оно задвоило бы общее начало. */}
                  {!series && (
                    <label className={`inline-flex h-11 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium hover:bg-muted ${pending || nameBusy ? "pointer-events-none opacity-60" : ""}`}>
                      <Camera className="size-5" aria-hidden />
                      {tq("cam.photoName")}
                      <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => void onNamePhoto(e)} />
                    </label>
                  )}
                  <label className={`inline-flex h-11 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium hover:bg-muted ${pending ? "pointer-events-none opacity-60" : ""}`}>
                    <Camera className="size-5" aria-hidden />
                    {tq("cam.photoProduct")}
                    <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => void onProductPhoto(e)} />
                  </label>
                </div>
                {(productPhoto || !series) && <p className="text-xs text-pos-muted">{tq(productPhoto ? "cam.photoProduct.ready" : "cam.photoName.hint")}</p>}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="qa-unit">{tq("panel.field.unit")}</Label>
                  <select id="qa-unit" value={form.unitId} disabled={pending} onChange={(e) => set("unitId", e.target.value)} className={selectCls}>
                    {units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {unit(u.code)}
                      </option>
                    ))}
                  </select>
                  {selectedUnit?.allowsFraction && (
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={form.isWeighed} disabled={pending} onChange={(e) => set("isWeighed", e.target.checked)} className="size-4" />
                      {tq("quick.weighed")}
                    </label>
                  )}
                  {fieldError(errors.unit)}
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="qa-category">{tq("panel.field.category")}</Label>
                  <select id="qa-category" value={form.categoryId} disabled={pending} onChange={(e) => set("categoryId", e.target.value)} className={selectCls}>
                    <option value="">{tq("quick.categoryNone")}</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="qa-price">{tq("panel.field.price")}</Label>
                  <MoneyInput id="qa-price" value={form.salePrice} disabled={pending} onValueChange={(v) => set("salePrice", v)} aria-invalid={!!errors.price} className="h-11" />
                  {fieldError(errors.price)}
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="qa-min">{tq("panel.field.minStock")}</Label>
                  <Input id="qa-min" inputMode="decimal" value={form.minStock} disabled={pending} onChange={(e) => set("minStock", e.target.value)} aria-invalid={!!errors.minStock} className="h-11" />
                  {fieldError(errors.minStock)}
                </div>
              </div>
              <div className="grid gap-3 rounded-xl bg-pos-tint p-3 sm:grid-cols-2">
                <p className="text-xs text-pos-muted sm:col-span-2">{tq("panel.hint.stock")}</p>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="qa-cost">{tq("panel.field.cost")}</Label>
                  <MoneyInput id="qa-cost" value={form.costPrice} disabled={pending} onValueChange={(v) => set("costPrice", v)} aria-invalid={!!errors.cost} className="h-11 bg-white" />
                  {fieldError(errors.cost)}
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="qa-qty">{tq("panel.field.qty")}</Label>
                  <Input id="qa-qty" inputMode="decimal" value={form.qty} disabled={pending} onChange={(e) => set("qty", e.target.value)} aria-invalid={!!errors.qty} className="h-11 bg-white" />
                  {fieldError(errors.qty)}
                </div>
              </div>
              {form.barcode && (
                <p className="font-mono text-sm text-pos-muted">
                  {tq("panel.barcode")}: {form.barcode}
                </p>
              )}
              {fieldError(errors.barcode)}
              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" size="lg" className="h-12 text-base" disabled={pending}>
                  {tq("panel.save")}
                </Button>
                <Button type="button" variant="outline" size="lg" className="h-12" disabled={pending} onClick={reset}>
                  {tq("panel.cancel")}
                </Button>
                <span className="text-xs text-pos-muted">{tq("panel.shortcut")}</span>
              </div>
            </form>
          )}
        </div>
      </Card>

      <Card title={tq("panel.added.title")} description={added.length > 0 ? tq("panel.added.count", { count: added.length }) : undefined}>
        {added.length === 0 ? (
          <EmptyState icon={ScanBarcode} title={tq("panel.added.empty")} />
        ) : (
          <ul className="flex flex-col divide-y divide-pos-line">
            {added.map((a, i) => (
              <li key={`${a.id}-${i}`} className="flex items-center justify-between gap-3 py-3">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{a.name}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5">
                    {a.isNew && <Badge tone="info">{tq("panel.added.new")}</Badge>}
                    {a.received && (
                      <Badge tone="success">
                        +{a.received} {unit(a.unitCode)}
                      </Badge>
                    )}
                    <span className="text-xs text-pos-muted">{money(a.salePrice)}</span>
                  </span>
                </span>
                <Link href={`/app/products/${a.id}`} className="shrink-0 text-sm font-medium text-pos-primary underline underline-offset-4">
                  {tq("panel.added.edit")}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
