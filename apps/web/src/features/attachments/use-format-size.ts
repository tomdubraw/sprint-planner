import { useTranslation } from "react-i18next";

const KIB = 1024;

/** `340 KB` / `340 Ko`: the unit comes from the translations, the number from the locale. */
export function useFormatSize() {
  const { t, i18n } = useTranslation();
  return (bytes: number) => {
    const [unit, divisor] =
      bytes < KIB
        ? (["b", 1] as const)
        : bytes < KIB * KIB
          ? (["kb", KIB] as const)
          : (["mb", KIB * KIB] as const);
    const value = new Intl.NumberFormat(i18n.language, {
      maximumFractionDigits: unit === "mb" ? 1 : 0,
    }).format(bytes / divisor);
    return t(`attachments.size.${unit}`, { value });
  };
}
