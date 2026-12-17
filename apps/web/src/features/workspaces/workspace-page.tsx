import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FolderKanban, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { projectsQuery } from "@/api/queries/projects";
import { EmptyState } from "@/components/empty-state";
import { ErrorText } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCan } from "../permissions/use-can";
import { CreateProjectDialog } from "../projects/create-project-form";
import { useSearchFlag } from "../shell/use-search-flag";
import { workspacesQuery } from "./queries";

export function WorkspacePage({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const workspaces = useQuery(workspacesQuery);
  const projects = useQuery(projectsQuery(workspaceId));
  const can = useCan(workspaceId);
  const [creating, setCreating] = useSearchFlag("newProject");
  const workspace = workspaces.data?.find((w) => w.id === workspaceId);
  const canCreate = can("project.create");

  const newButton = (
    <Button size="sm" onClick={() => setCreating(true)}>
      <Plus />
      {t("projects.new")}
    </Button>
  );

  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-6 px-6 py-8">
      <div className="flex items-center justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight">{workspace?.name}</h1>
          <p className="text-sm text-muted-foreground">{t("projects.title")}</p>
        </div>
        {canCreate && newButton}
      </div>
      {projects.isPending && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      )}
      {projects.isError && <ErrorText>{t("common.error")}</ErrorText>}
      {projects.data?.length === 0 && (
        <EmptyState
          icon={FolderKanban}
          title={t("projects.emptyTitle")}
          description={t("projects.empty")}
          action={canCreate ? newButton : undefined}
        />
      )}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {projects.data?.map((project) => (
          <li key={project.id}>
            <Link
              to="/p/$projectId/backlog"
              params={{ projectId: project.id }}
              className="flex items-center gap-3 rounded-lg border bg-card p-4 text-card-foreground transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                {project.key}
              </span>
              <span className="truncate font-medium">{project.name}</span>
            </Link>
          </li>
        ))}
      </ul>
      {canCreate && (
        <CreateProjectDialog workspaceId={workspaceId} open={creating} onOpenChange={setCreating} />
      )}
    </main>
  );
}
