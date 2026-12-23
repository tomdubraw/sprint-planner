import { useTranslation } from "react-i18next";
import { formatExact, formatRelative } from "@/lib/relative-time";

/** A relative date in the current language; the exact date and time are its tooltip. */
export function RelativeTime({ iso, className }: { iso: string; className?: string }) {
  const { i18n } = useTranslation();
  const date = new Date(iso);
  return (
    <time dateTime={iso} title={formatExact(date, i18n.language)} className={className}>
      {formatRelative(date, i18n.language)}
    </time>
  );
}
