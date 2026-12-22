// Диктовка названия голосом (встроенное распознавание речи браузера, бесплатно и без ключа). Чистые функции: покрыты тестами.

// Язык распознавания по языку интерфейса: узбекский (латиница) -> uz-UZ, иначе русский.
export const dictationLang = (locale: string): string => (locale.startsWith("uz") ? "uz-UZ" : "ru-RU");

// Продиктованный текст дописывается к уже введённому через пробел; длиннее maxLength не бывает (как у названия товара).
export function mergeSpoken(current: string, spoken: string, maxLength = 200): string {
  const said = spoken.replace(/\s+/g, " ").trim();
  if (!said) return current;
  const base = current.replace(/\s+$/, "");
  return (base ? `${base} ${said}` : said).slice(0, maxLength);
}

// Минимальное описание SpeechRecognition (в стандартных типах TypeScript его нет; в Chrome на Android он под именем webkitSpeechRecognition).
export type Recognizer = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
};

export function recognizerCtor(): (new () => Recognizer) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognizer; webkitSpeechRecognition?: new () => Recognizer };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}
