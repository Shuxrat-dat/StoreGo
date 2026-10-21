// Время смены показываем по Узбекистану (UTC+5, единый пояс): одинаково на сервере и в браузере,
// без расхождения при гидратации.
const formatter = new Intl.DateTimeFormat("ru-RU", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Asia/Tashkent",
});

export function formatTime(iso: string): string {
  return formatter.format(new Date(iso));
}
