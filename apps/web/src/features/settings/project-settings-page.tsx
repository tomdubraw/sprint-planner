import { useQuery } from "@tanstack/react-query";
import { projectQuery } from "../../api/queries/projects";
import { useCan, useCapabilitiesSettled } from "../permissions/use-can";
import { NotFound } from "../projects/project-layout";
import { ColumnsSettings } from "./columns-settings";
import { FieldsSettings } from "./fields-settings";

export function ProjectSettingsPage({ projectId }: { projectId: string }) {
  const project = useQuery(projectQuery(projectId));
  const can = useCan(project.data?.workspaceId ?? "");
  const settled = useCapabilitiesSettled(project.data?.workspaceId ?? "");
  if (!project.data || !settled) return null;
  if (!can("project.update")) return <NotFound />;
  return (
    <>
      <ColumnsSettings projectId={projectId} />
      <FieldsSettings projectId={projectId} />
    </>
  );
}
