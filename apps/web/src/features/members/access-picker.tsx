import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

type Project = { id: string; name: string };

/** `value` is "all" or the selected project ids. */
export type AccessValue = "all" | string[];

export function AccessPicker({
  value,
  onChange,
  projects,
  allowAll = true,
}: {
  value: AccessValue;
  onChange: (value: AccessValue) => void;
  projects: Project[];
  /** False for a limited actor, who may not grant "all projects". */
  allowAll?: boolean;
}) {
  const { t } = useTranslation();
  const prefix = useId();
  const selected = value === "all" ? [] : value;
  return (
    <div className="flex flex-col gap-2 text-sm">
      {allowAll && (
        <>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              className="size-4 accent-primary"
              checked={value === "all"}
              onChange={() => onChange("all")}
            />
            {t("members.invite.accessAll")}
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              className="size-4 accent-primary"
              checked={value !== "all"}
              onChange={() => onChange(value === "all" ? [] : value)}
            />
            {t("members.invite.accessSelected")}
          </label>
        </>
      )}
      {value !== "all" && (
        <div className={cn("flex flex-col gap-2", allowAll && "ml-6")}>
          {projects.map((p) => (
            <div key={p.id} className="flex items-center gap-2">
              <Checkbox
                id={`${prefix}-${p.id}`}
                checked={selected.includes(p.id)}
                onCheckedChange={(checked) =>
                  onChange(
                    checked === true ? [...selected, p.id] : selected.filter((id) => id !== p.id),
                  )
                }
              />
              <Label htmlFor={`${prefix}-${p.id}`} className="font-normal">
                {p.name}
              </Label>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
