import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import enUS from "./en-US.json";
import frFR from "./fr-FR.json";

export const LANGUAGES = ["fr-FR", "en-US"] as const;
export type Language = (typeof LANGUAGES)[number];
export const LANG_STORAGE_KEY = "sp.lang";

function isLanguage(value: string | null): value is Language {
  return LANGUAGES.some((l) => l === value);
}

export function detectLanguage(): Language {
  const stored = localStorage.getItem(LANG_STORAGE_KEY);
  if (isLanguage(stored)) return stored;
  return navigator.language.startsWith("fr") ? "fr-FR" : "en-US";
}

export async function setLanguage(lang: Language) {
  localStorage.setItem(LANG_STORAGE_KEY, lang);
  await i18n.changeLanguage(lang);
}

i18n.on("languageChanged", (lng) => {
  document.documentElement.lang = lng;
});

await i18n.use(initReactI18next).init({
  resources: { "fr-FR": { translation: frFR }, "en-US": { translation: enUS } },
  lng: detectLanguage(),
  fallbackLng: "en-US",
  interpolation: { escapeValue: false },
});

export default i18n;
