import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PriorityIcon } from "@/components/task/priority-icon";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { UserAvatar } from "@/components/user-avatar";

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
  disabledAssignees,
  onOpen,
  filtered,
}: {
  tasks: ListTask[];
  columns: { id: string; name: string }[];
  assigneeNames: Map<string, string>;
  /** Assignees whose account is disabled: their name stays, with the mention. */
  disabledAssignees?: Set<string>;
  onOpen: (taskId: string) => void;
  /** Tasks exist but the filters hide them all. */
  filtered?: boolean;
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
    <TableHead
      scope="col"
      aria-sort={sort?.key === key ? (sort.desc ? "descending" : "ascending") : "none"}
    >
      <button
        type="button"
        className="rounded text-xs font-medium outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => toggle(key)}
      >
        {t(`list.${key}`)}
      </button>
    </TableHead>
  );

  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            {header("key")}
            {header("title")}
            {header("status")}
            {header("priority")}
            {header("assignee")}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 && (
            <TableRow>
              <TableCell colSpan={5} className="py-6 text-center text-muted-foreground">
                {t(filtered ? "list.empty" : "list.emptySprint")}
              </TableCell>
            </TableRow>
          )}
          {rows.map((task) => (
            <TableRow key={task.id}>
              <TableCell className="py-1.5 font-mono text-muted-foreground">
                <button
                  type="button"
                  className="rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => onOpen(task.id)}
                >
                  {task.key}
                </button>
              </TableCell>
              <TableCell className="max-w-0 w-full py-1.5">
                <button
                  type="button"
                  className="block max-w-full truncate rounded text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => onOpen(task.id)}
                >
                  {task.title}
                </button>
              </TableCell>
              <TableCell className="py-1.5">{status(task)}</TableCell>
              <TableCell className="py-1.5">
                <span className="flex items-center gap-1.5">
                  {task.priority !== "none" && (
                    <>
                      <PriorityIcon priority={task.priority} />
                      {t(`task.priority.${task.priority}`)}
                    </>
                  )}
                </span>
              </TableCell>
              <TableCell className="py-1.5">
                <span className="flex items-center gap-2">
                  <UserAvatar name={assignee(task) || (task.assigneeId ? "?" : null)} />
                  {assignee(task)}
                  {task.assigneeId && disabledAssignees?.has(task.assigneeId) && (
                    <>
                      {" "}
                      <span className="text-muted-foreground">({t("account.disabled")})</span>
                    </>
                  )}
                </span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
