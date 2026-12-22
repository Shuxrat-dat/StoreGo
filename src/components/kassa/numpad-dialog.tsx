"use client";

import { Delete } from "lucide-react";
import { useState } from "react";
import { useT } from "@/lib/i18n/client";
import { applyPadKey, finishPadValue, type PadKey, type PadOptions } from "@/lib/numpad";

const keyCls = "flex h-14 items-center justify-center rounded-xl border border-pos-line bg-white text-xl font-semibold tabular-nums active:bg-pos-primary-soft";

// Цифровая панель для сенсорного экрана: набор суммы или количества пальцем. «Готово» отдаёт «сырое» значение ("137000", "1.25"),
// «Отмена» ничего не меняет. Первая нажатая цифра заменяет показанное значение (как на калькуляторе кассы), «стереть» правит его.
export function NumPadDialog({
  title,
  hint,
  initial,
  options,
  display,
  onDone,
  onCancel,
}: {
  title: string;
  hint?: string;
  initial: string;
  options: PadOptions;
  // Как показать «сырое» значение: с разрядами или запятой и единицей.
  display: (raw: string) => string;
  onDone: (raw: string) => void;
  onCancel: () => void;
}) {
  const { t } = useT();
  const [value, setValue] = useState(initial);
  const [fresh, setFresh] = useState(true);
  const decimal = options.decimals > 0;

  function press(key: PadKey) {
    const base = fresh && key !== "back" && key !== "clear" ? "" : value;
    setValue(applyPadKey(base, key, options));
    setFresh(false);
  }

  const digit = (key: PadKey) => (
    <button key={key} type="button" onClick={() => press(key)} className={keyCls}>
      {key}
    </button>
  );

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-pos-ink/50 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-[320px] rounded-2xl bg-white p-4 shadow-pos-card">
        <h2 className="truncate text-base font-bold">{title}</h2>
        {hint && <p className="text-xs text-pos-muted">{hint}</p>}
        <div className="my-3 flex min-h-14 items-center justify-end rounded-xl bg-pos-tint px-3 text-3xl font-extrabold tabular-nums" aria-live="polite">
          {display(value) || "0"}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {(["7", "8", "9", "4", "5", "6", "1", "2", "3"] as PadKey[]).map(digit)}
          {decimal ? (
            <button type="button" onClick={() => press(".")} className={keyCls} aria-label=",">
              ,
            </button>
          ) : (
            <button type="button" onClick={() => press("clear")} className={`${keyCls} text-base`}>
              {t("pos.pad.clear")}
            </button>
          )}
          {digit("0")}
          <button type="button" onClick={() => press("back")} className={keyCls} aria-label={t("pos.pad.back")}>
            <Delete className="size-6" aria-hidden />
          </button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button type="button" onClick={onCancel} className="h-12 rounded-xl border border-pos-line bg-white text-base font-semibold">
            {t("pos.pad.cancel")}
          </button>
          <button type="button" onClick={() => onDone(finishPadValue(value))} className="h-12 rounded-xl bg-pos-success text-base font-bold text-white hover:brightness-110">
            {t("pos.pad.done")}
          </button>
        </div>
      </div>
    </div>
  );
}
