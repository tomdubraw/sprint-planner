import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { UserAvatar } from "@/components/user-avatar";
import { cn } from "@/lib/utils";
import { MAX_VALUE_LENGTH } from "../filters/condition-editor";
import { type Condition, isBlank, type TaskFilter, withValue } from "../filters/match";
import { memberLabel } from "../members/member-label";

export function TaskFilters({
  members,
  value,
  onChange,
}: {
  members: { id: string; name: string; disabled?: boolean }[];
  value: TaskFilter;
  onChange: (value: TaskFilter) => void;
}) {
  const { t } = useTranslation();

  // The avatars show and change the « Assignee is » condition.
  const index = value.conditions.findIndex((c) => c.field === "assignee" && c.op === "is");
  const condition: Condition = value.conditions[index] ?? {
    field: "assignee",
    op: "is",
    values: [],
  };

  /** `null` is the « unassigned » button. */
  function assigneeButton(id: string | null, label: string, name: string | null) {
    const pressed = id === null ? condition.empty === true : condition.values.includes(id);
    function toggle() {
      const next = withValue(condition, id, !pressed);
      const conditions =
        index === -1
          ? [...value.conditions, next]
          : value.conditions.map((c, i) => (i === index ? next : c));
      onChange({ ...value, conditions: conditions.filter((c) => c !== next || !isBlank(c)) });
    }
    return (
      <button
        key={id ?? "none"}
        type="button"
        aria-pressed={pressed}
        aria-label={label}
        title={label}
        onClick={toggle}
        className={cn(
          "rounded-full ring-offset-background transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
          pressed
            ? "opacity-100 ring-2 ring-primary ring-offset-2"
            : "opacity-70 hover:opacity-100",
        )}
      >
        <UserAvatar name={name} />
      </button>
    );
  }

  return (
    <div className="flex min-w-0 flex-1 items-center gap-3 max-md:basis-full">
      <div className="relative min-w-0 flex-1 md:flex-none">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          aria-label={t("filters.search")}
          placeholder={t("filters.search")}
          value={value.text}
          maxLength={MAX_VALUE_LENGTH}
          onChange={(e) => onChange({ ...value, text: e.target.value })}
          className="h-8 w-full pl-8 md:w-44"
        />
      </div>
      <fieldset className="flex min-w-0 items-center gap-1.5">
        <legend className="sr-only">{t("filters.assignees")}</legend>
        {members.map((member) =>
          assigneeButton(member.id, memberLabel(t, member.name, member.disabled), member.name),
        )}
        {assigneeButton(null, t("task.unassigned"), null)}
      </fieldset>
    </div>
  );
}
