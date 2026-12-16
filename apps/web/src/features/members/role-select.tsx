import { useTranslation } from "react-i18next";

export const ASSIGNABLE_ROLES = ["admin", "editor", "reader"] as const;

export function RoleSelect({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
}) {
  const { t } = useTranslation();
  const options = ASSIGNABLE_ROLES.some((r) => r === value)
    ? [...ASSIGNABLE_ROLES]
    : [value, ...ASSIGNABLE_ROLES];
  return (
    <select
      aria-label={label}
      className="rounded border border-neutral-300 bg-white px-2 py-1 text-sm font-normal"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {options.map((role) => (
        <option key={role} value={role}>
          {t(`roles.${role}`, { defaultValue: role })}
        </option>
      ))}
    </select>
  );
}
