import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { membersQuery } from "@/api/queries/members";

/**
 * Resolves a user id to the member's name; « un membre » when unknown. With `start`, the fallback
 * is capitalised for the beginning of a sentence or a heading.
 */
export function useMemberName(workspaceId: string) {
  const { t, i18n } = useTranslation();
  const members = useQuery({ ...membersQuery(workspaceId), enabled: workspaceId !== "" });
  return (id: string, start = false): string => {
    const name = members.data?.find((m) => m.userId === id)?.name;
    if (name) return name;
    const fallback = t("activity.someone");
    return start
      ? fallback.charAt(0).toLocaleUpperCase(i18n.language) + fallback.slice(1)
      : fallback;
  };
}
