import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ListTodo } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { MY_TASKS_KEY, myTasksQuery } from "@/api/queries/search";
import { EmptyState } from "@/components/empty-state";
import { ErrorText } from "@/components/field";
import { PriorityIcon } from "@/components/task/priority-icon";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { daysOverdue, formatSprintRange } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { workspacesQuery } from "../workspaces/queries";

export function MyTasksPage() {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const id = useId();
  const [showDone, setShowDone] = useState(false);
  const tasks = useQuery(myTasksQuery(showDone));
  const workspaces = useQuery(workspacesQuery);
  const severalWorkspaces = (workspaces.data?.length ?? 0) > 1;

  // Opening the page reads the tasks, but a write started on the previous page may end after that.
  useEffect(
    () =>
      client.getMutationCache().subscribe((event) => {
        if (event.type !== "updated") return;
        if (event.action.type === "success" || event.action.type === "error")
          void client.invalidateQueries({ queryKey: MY_TASKS_KEY });
      }),
    [client],
  );

  return (
    <main className="mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-6 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t("myTasks.title")}</h1>
        <div className="flex items-center gap-2">
          <Checkbox
            id={id}
            checked={showDone}
            onCheckedChange={(checked) => setShowDone(checked === true)}
          />
          <Label htmlFor={id}>{t("myTasks.showDone")}</Label>
        </div>
      </div>
      {tasks.isPending && <p className="text-sm text-muted-foreground">{t("common.loading")}</p>}
      {tasks.isError && <ErrorText>{t("common.error")}</ErrorText>}
      {tasks.data?.length === 0 && (
        <EmptyState
          icon={ListTodo}
          title={t("myTasks.emptyTitle")}
          description={t("myTasks.empty")}
        />
      )}
      {tasks.data && tasks.data.length > 0 && (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("list.key")}</TableHead>
                <TableHead>{t("list.title")}</TableHead>
                <TableHead>{t("myTasks.project")}</TableHead>
                <TableHead>{t("list.status")}</TableHead>
                <TableHead>{t("list.priority")}</TableHead>
                <TableHead>{t("task.dueDate")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tasks.data.map((task) => {
                const late = task.done ? 0 : daysOverdue(task.dueDate);
                return (
                  <TableRow key={task.id}>
                    <TableCell className="font-mono text-muted-foreground">
                      <span className={cn(task.done && "line-through")}>{task.key}</span>
                      {task.done && <span className="sr-only"> {t("relations.done")}</span>}
                    </TableCell>
                    <TableCell className="w-full whitespace-normal">
                      <Link
                        to="/p/$projectId/backlog"
                        params={{ projectId: task.projectId }}
                        search={{ taskId: task.id }}
                        className="block min-w-48 rounded outline-none [overflow-wrap:anywhere] hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {task.title}
                      </Link>
                    </TableCell>
                    <TableCell>
                      {task.projectName}
                      {severalWorkspaces && (
                        <span className="block text-xs text-muted-foreground">
                          {task.workspaceName}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>{task.status}</TableCell>
                    <TableCell>
                      {task.priority !== "none" && (
                        <span className="flex items-center gap-1.5">
                          <PriorityIcon priority={task.priority} />
                          {t(`task.priority.${task.priority}`)}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      {formatSprintRange(null, task.dueDate, i18n.language)}
                      {late > 0 && (
                        <span className="block text-xs text-destructive">
                          {t("board.overdue", { count: late })}
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </main>
  );
}
