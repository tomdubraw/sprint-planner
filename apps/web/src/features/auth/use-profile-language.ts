import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api } from "../../api/client";
import { type Language, setLanguage } from "../../i18n";
import { meQuery } from "./me";

/**
 * The profile language wins over the browser's once per signed-in user, for the life of the shell.
 * Later `/api/me` answers never change the interface: from then on the language menu decides.
 * An empty profile changes nothing.
 */
export function useApplyProfileLanguage() {
  const me = useQuery(meQuery).data;
  const appliedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!me || appliedFor.current === me.id) return;
    appliedFor.current = me.id;
    if (me.locale) void setLanguage(me.locale);
  }, [me]);
}

/** Menu handler: switches the interface at once, then saves the choice in the profile. */
export function useChooseLanguage() {
  const { i18n } = useTranslation();
  const queryClient = useQueryClient();
  // Saves run one after the other so the server ends on the last choice.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef(0);
  return async (language: Language) => {
    const mine = ++latest.current;
    queryClient.setQueryData(meQuery.queryKey, (me) => (me ? { ...me, locale: language } : me));
    await setLanguage(language);
    queue.current = queue.current.then(async () => {
      try {
        const { response } = await api.PATCH("/api/me", { body: { locale: language } });
        if (!response.ok) throw new Error("language not saved");
      } catch {
        // `i18n.t` reads the language now: a captured `t` would still speak the previous one.
        if (mine === latest.current) toast.error(i18n.t("header.languageNotSaved"));
      }
    });
  };
}
