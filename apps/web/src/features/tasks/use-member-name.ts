import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { membersQuery } from "@/api/queries/members";

/**
 * What someone outside the workspace is called, as the directory names nobody there:
 * « un administrateur » for a super-admin, « un membre » otherwise. With `start`, capitalised
 * for the beginning of a sentence or a heading.
 */
export function useOutsiderName() {
  const { t, i18n } = useTranslation();
  return (start: boolean, superAdmin: boolean): string => {
    const name = t(superAdmin ? "activity.superAdmin" : "activity.someone");
    return start ? name.charAt(0).toLocaleUpperCase(i18n.language) + name.slice(1) : name;
  };
}

/** Resolves a user id to the member's name, or to `useOutsiderName` outside the workspace. */
export function useMemberName(workspaceId: string) {
  const outsiderName = useOutsiderName();
  const members = useQuery({ ...membersQuery(workspaceId), enabled: workspaceId !== "" });
  return (id: string, start = false, superAdmin = false): string =>
    members.data?.find((m) => m.userId === id)?.name || outsiderName(start, superAdmin);
}
