import { KanbanIcon } from "@animateicons/react/lucide/kanban-icon";
import { LayoutListIcon } from "@animateicons/react/lucide/layout-list-icon";
import { SettingsIcon } from "@animateicons/react/lucide/settings-icon";
import { useQuery } from "@tanstack/react-query";
import { Link, Outlet } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { taskQuery } from "@/api/queries/board";
import { projectQuery } from "@/api/queries/projects";
import { ErrorText } from "@/components/field";
import { Skeleton } from "@/components/ui/skeleton";
import { useIconHover } from "@/lib/use-icon-hover";
import { cn } from "@/lib/utils";
import { TaskFilterProvider } from "../filters/filter-context";
import { useLiveProject } from "../live/use-live-project";
import { useCan } from "../permissions/use-can";
import type { AnimatedIcon } from "../shell/sidebar-item";
import { TaskPanel } from "../tasks/task-panel";
import { useTaskParam } from "../tasks/use-task-param";
import { ProjectHeaderSlot } from "./project-header-slot";

const tabClass =
  "flex h-7 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";
const activeTabClass = "bg-background text-foreground shadow-sm";

function TabLink({
  to,
  projectId,
  icon: Icon,
  children,
}: {
  to: "/p/$projectId/backlog" | "/p/$projectId/board" | "/p/$projectId/settings";
  projectId: string;
  icon: AnimatedIcon;
  children: string;
}) {
  const { ref, triggerProps } = useIconHover();
  return (
    <Link
      to={to}
      params={{ projectId }}
      className={tabClass}
      activeProps={{ className: cn(tabClass, activeTabClass) }}
      {...triggerProps}
    >
      <Icon ref={ref} size={14} />
      {children}
    </Link>
  );
}

/** Segmented control: Backlog | Board | Settings (settings only with project.update). */
function Tabs({ projectId, workspaceId }: { projectId: string; workspaceId: string }) {
  const { t } = useTranslation();
  const can = useCan(workspaceId);
  return (
    <nav
      aria-label={t("project.tabsLabel")}
      className="inline-flex items-center gap-0.5 rounded-lg bg-muted p-0.5"
    >
      <TabLink to="/p/$projectId/backlog" projectId={projectId} icon={LayoutListIcon}>
        {t("project.tabs.backlog")}
      </TabLink>
      <TabLink to="/p/$projectId/board" projectId={projectId} icon={KanbanIcon}>
        {t("project.tabs.board")}
      </TabLink>
      {can("project.update") && (
        <TabLink to="/p/$projectId/settings" projectId={projectId} icon={SettingsIcon}>
          {t("project.tabs.settings")}
        </TabLink>
      )}
    </nav>
  );
}

export function NotFound() {
  const { t } = useTranslation();
  return <p className="mx-auto max-w-2xl px-4 py-8">{t("common.notFound")}</p>;
}

/** The task panel of `?taskId=`; an unknown or unreachable task closes it instead of showing an error. */
function UrlTaskPanel({
  taskId,
  projectId,
  workspaceId,
}: {
  taskId: string;
  projectId: string;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const { closeTask } = useTaskParam();
  const task = useQuery(taskQuery(taskId));
  // A task of another project is as unreachable from here as an unknown one, unless the cache is
  // only late: the task may have moved here, which the read on its way will tell.
  const elsewhere = task.data !== undefined && task.data.projectId !== projectId;
  const gone =
    (task.error instanceof ApiError && task.error.status === 404) ||
    (elsewhere && task.fetchStatus === "idle");
  const notified = useRef(false);
  useEffect(() => {
    if (!gone || notified.current) return;
    notified.current = true;
    toast.error(t("task.gone"));
    closeTask();
  }, [gone, closeTask, t]);
  if (gone || elsewhere) return null;
  return (
    <TaskPanel
      taskId={taskId}
      projectId={projectId}
      workspaceId={workspaceId}
      onClose={closeTask}
    />
  );
}

export function ProjectLayout({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const project = useQuery(projectQuery(projectId));
  const { taskId } = useTaskParam();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  // Nothing to listen to while the project is unknown or gone.
  const liveDown = useLiveProject(
    projectId,
    !project.isPending && !(project.error instanceof ApiError && project.error.status === 404),
  );
  // Without the live connection the page polls: only a read that fails, or waits for the network, is a problem.
  const offline = liveDown && (project.isRefetchError || project.fetchStatus === "paused");

  // A project that is gone is gone even if its data is still cached.
  if (project.error instanceof ApiError && project.error.status === 404)
    return (
      <main>
        <NotFound />
      </main>
    );
  if (project.isPending)
    return (
      <div className="flex flex-col gap-4 px-6 py-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  // A failed background refetch keeps the screen (and the open task panel with its draft).
  if (project.isLoadingError) return <ErrorText>{t("common.error")}</ErrorText>;
  return (
    <main className="flex min-h-full flex-col">
      <h1 className="sr-only">
        {project.data.key} {project.data.name}
      </h1>
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 pt-4">
        <Tabs projectId={projectId} workspaceId={project.data.workspaceId} />
        <div ref={setSlot} className="flex flex-wrap items-center gap-3 max-md:w-full" />
      </div>
      <div aria-live="polite">
        {offline && (
          <p className="mx-6 mt-3 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
            {t("project.offline")}
          </p>
        )}
      </div>
      <div className="flex-1 px-6 py-4">
        <ProjectHeaderSlot.Provider value={slot}>
          <TaskFilterProvider key={projectId}>
            <Outlet />
          </TaskFilterProvider>
        </ProjectHeaderSlot.Provider>
      </div>
      {taskId && (
        <UrlTaskPanel
          // The project too: a task followed to its new project must be read again.
          key={`${projectId}:${taskId}`}
          taskId={taskId}
          projectId={projectId}
          workspaceId={project.data.workspaceId}
        />
      )}
    </main>
  );
}
