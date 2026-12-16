import { useQuery } from "@tanstack/react-query";
import { Link, Outlet } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/client";
import { projectQuery } from "../../api/queries/projects";
import { ErrorText } from "../../components/field";
import { useCan } from "../permissions/use-can";

const tabClass = "rounded px-3 py-1 text-sm hover:bg-neutral-100";
const activeProps = { className: `${tabClass} bg-neutral-200 font-medium` };

function Tabs({ projectId, workspaceId }: { projectId: string; workspaceId: string }) {
  const { t } = useTranslation();
  const can = useCan(workspaceId);
  return (
    <nav className="flex gap-2">
      <Link
        to="/p/$projectId/backlog"
        params={{ projectId }}
        className={tabClass}
        activeProps={activeProps}
      >
        {t("project.tabs.backlog")}
      </Link>
      <Link
        to="/p/$projectId/board"
        params={{ projectId }}
        className={tabClass}
        activeProps={activeProps}
      >
        {t("project.tabs.board")}
      </Link>
      {can("project.update") && (
        <Link
          to="/p/$projectId/settings"
          params={{ projectId }}
          className={tabClass}
          activeProps={activeProps}
        >
          {t("project.tabs.settings")}
        </Link>
      )}
    </nav>
  );
}

export function NotFound() {
  const { t } = useTranslation();
  return <p className="mx-auto max-w-2xl px-4 py-8">{t("common.notFound")}</p>;
}

export function ProjectLayout({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const project = useQuery(projectQuery(projectId));

  if (project.isPending) return <p className="px-4 py-8">{t("common.loading")}</p>;
  if (project.isError) {
    if (project.error instanceof ApiError && project.error.status === 404)
      return (
        <main>
          <NotFound />
        </main>
      );
    return <ErrorText>{t("common.error")}</ErrorText>;
  }
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-6">
      <h1 className="flex items-baseline gap-2 text-2xl font-semibold">
        <span className="font-mono text-base text-neutral-500">{project.data.key}</span>
        {project.data.name}
      </h1>
      <Tabs projectId={projectId} workspaceId={project.data.workspaceId} />
      <Outlet />
    </main>
  );
}
