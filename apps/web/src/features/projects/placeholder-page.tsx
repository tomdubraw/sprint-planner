import { useTranslation } from "react-i18next";

// Placeholder until the backlog and board views land.
export function PlaceholderPage({ tab }: { tab: "backlog" | "board" }) {
  const { t } = useTranslation();
  return <h2 className="text-lg font-medium">{t(`project.tabs.${tab}`)}</h2>;
}
