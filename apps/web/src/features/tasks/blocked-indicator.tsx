import { BanIcon } from "@animateicons/react/lucide/ban-icon";
import { useTranslation } from "react-i18next";

/** Shown on a card or a row whose task is blocked by an unfinished task. */
export function BlockedIndicator() {
  const { t } = useTranslation();
  return (
    <span
      role="img"
      aria-label={t("relations.blocked")}
      title={t("relations.blocked")}
      className="shrink-0 text-destructive"
    >
      <BanIcon aria-hidden size={14} />
    </span>
  );
}
