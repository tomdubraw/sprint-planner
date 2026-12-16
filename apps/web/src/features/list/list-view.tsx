import { useState } from "react";
import { useTranslation } from "react-i18next";

export type ListTask = {
  id: string;
  key: string;
  title: string;
  priority: "none" | "low" | "medium" | "high" | "urgent";
  assigneeId: string | null;
  columnId: string;
};

type SortKey = "key" | "title" | "status" | "priority" | "assignee";

const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 } as const;

export function ListView({
  tasks,
  columns,
  assigneeNames,
  onOpen,
}: {
  tasks: ListTask[];
  columns: { id: string; name: string }[];
  assigneeNames: Map<string, string>;
  onOpen: (taskId: string) => void;
}) {
  const { t } = useTranslation();
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean } | null>(null);
  const columnNames = new Map(columns.map((c) => [c.id, c.name]));
  const status = (task: ListTask) => columnNames.get(task.columnId) ?? "";
  const assignee = (task: ListTask) =>
    task.assigneeId ? (assigneeNames.get(task.assigneeId) ?? "") : "";

  const text = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  const compare: Record<SortKey, (a: ListTask, b: ListTask) => number> = {
    key: (a, b) => text(a.key, b.key),
    title: (a, b) => text(a.title, b.title),
    status: (a, b) => text(status(a), status(b)),
    priority: (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority],
    assignee: (a, b) => text(assignee(a), assignee(b)),
  };
  const rows = sort
    ? [...tasks].sort((a, b) => (sort.desc ? -1 : 1) * compare[sort.key](a, b))
    : tasks;

  function toggle(key: SortKey) {
    setSort((old) => (old?.key === key ? { key, desc: !old.desc } : { key, desc: false }));
  }
  const header = (key: SortKey) => (
    <th
      scope="col"
      className="px-3 py-2 text-left font-medium"
      aria-sort={sort?.key === key ? (sort.desc ? "descending" : "ascending") : "none"}
    >
      <button type="button" onClick={() => toggle(key)}>
        {t(`list.${key}`)}
      </button>
    </th>
  );

  return (
    <table className="w-full rounded border border-neutral-200 bg-white text-sm">
      <thead>
        <tr>
          {header("key")}
          {header("title")}
          {header("status")}
          {header("priority")}
          {header("assignee")}
        </tr>
      </thead>
      <tbody>
        {rows.map((task) => (
          <tr key={task.id} className="border-t border-neutral-100">
            <td className="px-3 py-2 font-mono text-neutral-500">
              <button type="button" onClick={() => onOpen(task.id)}>
                {task.key}
              </button>
            </td>
            <td className="px-3 py-2">
              <button type="button" className="text-left" onClick={() => onOpen(task.id)}>
                {task.title}
              </button>
            </td>
            <td className="px-3 py-2">{status(task)}</td>
            <td className="px-3 py-2">{t(`task.priority.${task.priority}`)}</td>
            <td className="px-3 py-2">{assignee(task)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
