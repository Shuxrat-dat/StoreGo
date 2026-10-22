"use client";

import { useLayoutEffect, useRef, type ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { caretFor, cleanMoneyInput, countSignificant, formatMoneyInput, removeSignificantAt } from "@/lib/money-input";

type Props = Omit<ComponentProps<"input">, "value" | "onChange" | "type" | "inputMode" | "ref"> & {
  // Чистое число без пробелов ("1250000" или "18000.5"): с ним работают проверки и API, как и раньше.
  value: string;
  onValueChange: (raw: string) => void;
  decimals?: number;
  // true — обычный <input> со своими стилями (поля кассы и диалогов), иначе поле общего вида.
  bare?: boolean;
};

// Поле суммы: разряды через пробел при вводе и вставке, курсор остаётся на месте.
export function MoneyInput({ value, onValueChange, decimals = 2, bare = false, ...rest }: Props) {
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  const display = formatMoneyInput(value);

  useLayoutEffect(() => {
    const el = ref.current;
    if (caret.current !== null && el && document.activeElement === el) {
      const pos = caretFor(display, caret.current);
      el.setSelectionRange(pos, pos);
    }
    caret.current = null;
  });

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const text = e.target.value;
    const pos = e.target.selectionStart ?? text.length;
    let next = cleanMoneyInput(text, decimals);
    let count = countSignificant(text.slice(0, pos));
    const type = (e.nativeEvent as InputEvent).inputType ?? "";
    // Удалили только пробел-разделитель: вместо «залипания» удаляем соседнюю цифру.
    if (next === value && type.startsWith("delete")) {
      if (type === "deleteContentBackward" && count > 0) {
        next = removeSignificantAt(value, count - 1);
        count -= 1;
      } else if (type === "deleteContentForward") {
        next = removeSignificantAt(value, count);
      }
    }
    caret.current = count;
    onValueChange(cleanMoneyInput(next, decimals));
  }

  const props = { ...rest, ref, value: display, inputMode: decimals > 0 ? ("decimal" as const) : ("numeric" as const), autoComplete: "off", onChange: handleChange };
  return bare ? <input {...props} /> : <Input {...props} />;
}
