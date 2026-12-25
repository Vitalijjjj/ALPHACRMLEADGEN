// КП click names for the card (kept apart from kp.ts so the client bundle does not carry the site data)
export const CLICK_LABEL: Record<string, string> = { more_projects: "«Переглянути більше проєктів»", discuss: "«Обговорити»", phone: "телефон", telegram: "Telegram", whatsapp: "WhatsApp", case: "кейс" };
export type KpLang = "uk" | "ru" | "pl" | "en";
export const KP_LANGS: KpLang[] = ["uk", "pl", "en", "ru"];
export const KP_LANG_LABEL: Record<KpLang, string> = { uk: "Українська", pl: "Polski", en: "English", ru: "Русский" };
