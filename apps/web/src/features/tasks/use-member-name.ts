import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { membersQuery } from "@/api/queries/members";

/**
 * Resolves a user id to the member's name. Outside the workspace the directory names nobody:
 * « un administrateur » for a super-admin, « un membre » otherwise. With `start`, the fallback
 * is capitalised for the beginning of a sentence or a heading.
 */
export function useMemberName(workspaceId: string) {
  const { t, i18n } = useTranslation();
  const members = useQuery({ ...membersQuery(workspaceId), enabled: workspaceId !== "" });
  return (id: string, start = false, superAdmin = false): string => {
    const name = members.data?.find((m) => m.userId === id)?.name;
    if (name) return name;
    const fallback = t(superAdmin ? "activity.superAdmin" : "activity.someone");
    return start
      ? fallback.charAt(0).toLocaleUpperCase(i18n.language) + fallback.slice(1)
      : fallback;
  };
}
