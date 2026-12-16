import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { LANGUAGES, type Language, setLanguage } from "../../i18n";
import { signOut } from "./auth-client";

export function AppHeader() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  async function handleSignOut() {
    await signOut();
    queryClient.removeQueries();
    await navigate({ to: "/login" });
  }

  return (
    <header className="flex items-center justify-between border-b border-neutral-200 bg-white px-6 py-3">
      <span className="font-semibold">{t("common.appName")}</span>
      <div className="flex items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          {t("header.language")}
          <select
            className="rounded border border-neutral-300 px-2 py-1"
            value={i18n.language}
            onChange={(e) => setLanguage(e.target.value as Language)}
          >
            {LANGUAGES.map((lng) => (
              <option key={lng} value={lng}>
                {t(`languages.${lng}`)}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={handleSignOut} className="underline">
          {t("header.signOut")}
        </button>
      </div>
    </header>
  );
}
