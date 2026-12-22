import type { Locale } from "./config";

// Тексты страницы «Сотрудники». Отдельный файл, чтобы не пересекаться с messages.ts.
const ru = {
  "link": "Сотрудники",
  "title": "Сотрудники",
  "back": "На главную",
  "intro": "Здесь вы создаёте кассиров, кладовщиков и администраторов. Пароль задаёте вы и сообщаете сотруднику лично. Отключённый сотрудник не может войти, история его работы остаётся.",
  "empty": "Сотрудников пока нет",
  "self": "это вы",
  "new.title": "Новый сотрудник",
  "field.name": "Имя",
  "field.login": "Логин (email или телефон +998…)",
  "field.password": "Пароль (не короче 8 символов)",
  "field.role": "Роль",
  "role.OWNER": "Владелец",
  "role.ADMIN": "Администратор",
  "role.CASHIER": "Кассир",
  "role.STOREKEEPER": "Кладовщик",
  "create": "Создать сотрудника",
  "status.active": "Активен",
  "status.inactive": "Отключён",
  "action.disable": "Отключить",
  "action.enable": "Включить",
  "action.reset": "Сменить пароль",
  "action.save": "Сохранить",
  "action.cancel": "Отмена",
  "reset.placeholder": "Новый пароль",
  "done.created": "Сотрудник «{name}» создан",
  "done.updated": "Изменения сохранены",
  "done.password": "Пароль изменён, сотрудник должен войти заново",
  "error.login": "Логин: email или телефон в формате +998XXXXXXXXX",
  "error.password": "Пароль: не короче 8 символов",
  "error.name": "Укажите имя",
  "error.taken": "Этот логин уже занят",
  "error.planLimit": "Достигнут лимит сотрудников на вашем тарифе. Отключите кого-то из сотрудников или перейдите на старший тариф.",
  "error.forbidden": "Нет права на это действие",
  "error.notFound": "Сотрудник не найден",
  "error.validation": "Данные не приняты",
  "error.network": "Нет связи с сервером. Повторите",
  "error.generic": "Не удалось выполнить действие",
} as const;

export type StaffKey = keyof typeof ru;

const uzLatn: Record<StaffKey, string> = {
  "link": "Xodimlar",
  "title": "Xodimlar",
  "back": "Bosh sahifaga",
  "intro": "Bu yerda kassir, omborchi va administratorlarni yaratasiz. Parolni o‘zingiz belgilab, xodimga shaxsan aytasiz. O‘chirilgan xodim kira olmaydi, uning ish tarixi saqlanadi.",
  "empty": "Hozircha xodimlar yo‘q",
  "self": "bu siz",
  "new.title": "Yangi xodim",
  "field.name": "Ismi",
  "field.login": "Login (email yoki telefon +998…)",
  "field.password": "Parol (kamida 8 belgi)",
  "field.role": "Lavozim",
  "role.OWNER": "Ega",
  "role.ADMIN": "Administrator",
  "role.CASHIER": "Kassir",
  "role.STOREKEEPER": "Omborchi",
  "create": "Xodim yaratish",
  "status.active": "Faol",
  "status.inactive": "O‘chirilgan",
  "action.disable": "O‘chirish",
  "action.enable": "Yoqish",
  "action.reset": "Parolni almashtirish",
  "action.save": "Saqlash",
  "action.cancel": "Bekor qilish",
  "reset.placeholder": "Yangi parol",
  "done.created": "«{name}» xodimi yaratildi",
  "done.updated": "O‘zgarishlar saqlandi",
  "done.password": "Parol almashtirildi, xodim qaytadan kirishi kerak",
  "error.login": "Login: email yoki +998XXXXXXXXX formatidagi telefon",
  "error.password": "Parol: kamida 8 belgi",
  "error.name": "Ismni kiriting",
  "error.taken": "Bu login band",
  "error.planLimit": "Tarifingizdagi xodimlar chegarasiga yetildi. Biror xodimni o‘chiring yoki yuqoriroq tarifga o‘ting.",
  "error.forbidden": "Bu amalga huquq yo‘q",
  "error.notFound": "Xodim topilmadi",
  "error.validation": "Ma’lumotlar qabul qilinmadi",
  "error.network": "Server bilan aloqa yo‘q. Qayta urining",
  "error.generic": "Amalni bajarib bo‘lmadi",
};

export const staffMessages: Record<Locale, Record<StaffKey, string>> = { ru, "uz-Latn": uzLatn };

export function staffTranslate(locale: Locale, key: StaffKey, vars?: Record<string, string | number>): string {
  const template = staffMessages[locale][key];
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => (name in vars ? String(vars[name]) : `{${name}}`));
}
