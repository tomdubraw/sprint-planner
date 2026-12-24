import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { UserAvatar } from "@/components/user-avatar";
import { normalizeText } from "@/lib/normalize-text";
import { cn } from "@/lib/utils";
import { memberLabel } from "../members/member-label";

export type TaskFilter = { text: string; assignees: Set<string | "none"> };

export function emptyFilter(): TaskFilter {
  return { text: "", assignees: new Set() };
}

/** Text matches `KEY-n` and the title, ignoring case and accents; no assignee selected = no assignee filter. */
export function filterTasks<T extends { number: number; title: string; assigneeId: string | null }>(
  tasks: T[],
  filter: TaskFilter,
  projectKey: string,
): T[] {
  const text = normalizeText(filter.text.trim());
  return tasks.filter((task) => {
    if (text !== "") {
      const haystack = normalizeText(`${projectKey}-${task.number} ${task.title}`);
      if (!haystack.includes(text)) return false;
    }
    if (filter.assignees.size === 0) return true;
    return filter.assignees.has(task.assigneeId ?? "none");
  });
}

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

  function toggle(id: string | "none") {
    const assignees = new Set(value.assignees);
    if (!assignees.delete(id)) assignees.add(id);
    onChange({ ...value, assignees });
  }

  function assigneeButton(id: string | "none", label: string, name: string | null) {
    const pressed = value.assignees.has(id);
    return (
      <button
        key={id}
        type="button"
        aria-pressed={pressed}
        aria-label={label}
        title={label}
        onClick={() => toggle(id)}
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
          onChange={(e) => onChange({ ...value, text: e.target.value })}
          className="h-8 w-full pl-8 md:w-44"
        />
      </div>
      <fieldset className="flex min-w-0 items-center gap-1.5">
        <legend className="sr-only">{t("filters.assignees")}</legend>
        {members.map((member) =>
          assigneeButton(member.id, memberLabel(t, member.name, member.disabled), member.name),
        )}
        {assigneeButton("none", t("task.unassigned"), null)}
      </fieldset>
    </div>
  );
}
