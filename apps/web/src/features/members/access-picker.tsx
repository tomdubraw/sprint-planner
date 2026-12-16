import { useTranslation } from "react-i18next";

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
  const selected = value === "all" ? [] : value;
  return (
    <div className="flex flex-col gap-1 text-sm">
      {allowAll && (
        <>
          <label className="flex items-center gap-2">
            <input type="radio" checked={value === "all"} onChange={() => onChange("all")} />
            {t("members.invite.accessAll")}
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              checked={value !== "all"}
              onChange={() => onChange(value === "all" ? [] : value)}
            />
            {t("members.invite.accessSelected")}
          </label>
        </>
      )}
      {value !== "all" && (
        <div className={allowAll ? "ml-6 flex flex-col gap-1" : "flex flex-col gap-1"}>
          {projects.map((p) => (
            <label key={p.id} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={selected.includes(p.id)}
                onChange={(e) =>
                  onChange(
                    e.target.checked ? [...selected, p.id] : selected.filter((id) => id !== p.id),
                  )
                }
              />
              {p.name}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
