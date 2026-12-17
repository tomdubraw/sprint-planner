import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { projectQuery } from "@/api/queries/projects";

export const LAST_WORKSPACE_KEY = "sp.lastWorkspace";

/** The workspace in the URL, or the one owning the project being displayed. */
export function useCurrentWorkspaceId(): string | undefined {
  const params = useParams({ strict: false }) as { workspaceId?: string; projectId?: string };
  const project = useQuery({
    ...projectQuery(params.projectId ?? ""),
    enabled: !!params.projectId,
  });
  return params.workspaceId ?? project.data?.workspaceId;
}
