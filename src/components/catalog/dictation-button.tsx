"use client";

import { Mic, Square } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { recognizerCtor, type Recognizer } from "./dictation";

const noSubscribe = () => () => {};

// Кнопка «Диктовать»: нажали, сказали название, текст пришёл в onText. Браузер без распознавания речи (например, iPhone) кнопку не видит.
// Тексты передаёт вызывающий: компонент работает и в админке, и в кабинете магазина (у них разные словари).
export function DictationButton({
  lang,
  startLabel,
  stopLabel,
  errorLabel,
  disabled = false,
  className,
  onText,
}: {
  lang: string;
  startLabel: string;
  stopLabel: string;
  errorLabel: string;
  disabled?: boolean;
  className?: string;
  onText: (text: string) => void;
}) {
  const supported = useSyncExternalStore(noSubscribe, () => recognizerCtor() !== null, () => false);
  const [listening, setListening] = useState(false);
  const [failed, setFailed] = useState(false);
  const recRef = useRef<Recognizer | null>(null);
  // Свежая функция вставки текста: распознавание живёт дольше одной перерисовки.
  const onTextRef = useRef(onText);
  useEffect(() => {
    onTextRef.current = onText;
  });
  useEffect(() => () => recRef.current?.stop(), []);

  if (!supported) return null;

  function toggle() {
    if (listening) return recRef.current?.stop();
    const Ctor = recognizerCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = lang;
    rec.interimResults = false;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const text = e.results[0]?.[0]?.transcript;
      if (text) onTextRef.current(text);
    };
    rec.onerror = (e) => {
      // «no-speech» и «aborted» — не ошибка: человек ничего не сказал или сам остановил.
      if (e.error && e.error !== "no-speech" && e.error !== "aborted") setFailed(true);
    };
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setFailed(false);
    try {
      rec.start();
      setListening(true);
    } catch {
      setFailed(true);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={toggle}
        disabled={disabled}
        aria-pressed={listening}
        className={`${className ?? ""} inline-flex items-center justify-center gap-2 ${listening ? "border-red-500 bg-red-50 text-red-700" : ""}`}
      >
        {listening ? <Square className="size-5" aria-hidden /> : <Mic className="size-5" aria-hidden />}
        {listening ? stopLabel : startLabel}
      </button>
      {failed && (
        <p role="alert" className="w-full text-sm text-red-600">
          {errorLabel}
        </p>
      )}
    </>
  );
}
