import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { rolesQuery } from "../../api/queries/roles";
import { roleLabel } from "../roles/role-name";

/** The role an invitation starts with: Reader when it may be assigned, else the first assignable one. */
export function defaultInviteRole(roles: { key: string; canAssign: boolean }[]): string {
  const assignable = roles.filter((role) => role.canAssign);
  return assignable.find((role) => role.key === "reader")?.key ?? assignable[0]?.key ?? "";
}

/** The roles the caller may assign (custom ones included); the current value always stays listed. */
export function RoleSelect({
  workspaceId,
  value,
  name,
  onChange,
  label,
  className,
  id,
  listCurrent = true,
}: {
  workspaceId: string;
  value: string;
  /** Display name of `value` when it is a custom role not (or no longer) in the assignable list. */
  name?: string;
  onChange: (value: string) => void;
  label?: string;
  className?: string;
  id?: string;
  /** List `value` even when it is not assignable (an existing member keeps its role). */
  listCurrent?: boolean;
}) {
  const { t } = useTranslation();
  const roles = useQuery(rolesQuery(workspaceId));
  const options = (roles.data ?? []).filter((role) => role.canAssign);
  const listed = options.some((role) => role.key === value);
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} aria-label={label} size="sm" className={cn("w-36", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {!listed && listCurrent && value !== "" && (
          <SelectItem value={value}>{roleLabel(t, value, name)}</SelectItem>
        )}
        {options.map((role) => (
          <SelectItem key={role.key} value={role.key}>
            {roleLabel(t, role.key, role.name)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
