import { useTranslation } from "react-i18next";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

export const ASSIGNABLE_ROLES = ["admin", "editor", "reader"] as const;

export function RoleSelect({
  value,
  onChange,
  label,
  className,
  id,
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  className?: string;
  id?: string;
}) {
  const { t } = useTranslation();
  const options = ASSIGNABLE_ROLES.some((r) => r === value)
    ? [...ASSIGNABLE_ROLES]
    : [value, ...ASSIGNABLE_ROLES];
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} aria-label={label} size="sm" className={cn("w-36", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((role) => (
          <SelectItem key={role} value={role}>
            {t(`roles.${role}`, { defaultValue: role })}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
