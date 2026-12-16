import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { projectsQuery } from "../../api/queries/projects";
import { ErrorText } from "../../components/field";
import { useCan } from "../permissions/use-can";
import { CreateProjectForm } from "../projects/create-project-form";
import { workspacesQuery } from "./queries";

export function WorkspacePage({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const workspaces = useQuery(workspacesQuery);
  const projects = useQuery(projectsQuery(workspaceId));
  const can = useCan(workspaceId);
  const workspace = workspaces.data?.find((w) => w.id === workspaceId);

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-8">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{workspace?.name}</h1>
        <Link to="/w/$workspaceId/members" params={{ workspaceId }} className="text-sm underline">
          {t("projects.membersLink")}
        </Link>
      </div>
      <h2 className="text-lg font-medium">{t("projects.title")}</h2>
      {projects.isPending && <p>{t("common.loading")}</p>}
      {projects.isError && <ErrorText>{t("common.error")}</ErrorText>}
      {projects.data?.length === 0 && <p>{t("projects.empty")}</p>}
      <ul className="flex flex-col gap-2">
        {projects.data?.map((project) => (
          <li key={project.id}>
            <Link
              to="/p/$projectId/backlog"
              params={{ projectId: project.id }}
              className="flex items-center gap-3 rounded border border-neutral-200 bg-white px-4 py-3 hover:border-neutral-400"
            >
              <span className="font-mono text-sm text-neutral-500">{project.key}</span>
              <span className="font-medium">{project.name}</span>
            </Link>
          </li>
        ))}
      </ul>
      {can("project.create") && <CreateProjectForm workspaceId={workspaceId} />}
    </main>
  );
}
