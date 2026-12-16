import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "../../api/client";
import { projectsQuery } from "../../api/queries/projects";
import { ErrorText, Field, SubmitButton } from "../../components/field";

export function CreateProjectForm({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const create = useMutation({
    mutationFn: async () => {
      const { response } = await api.POST("/api/workspaces/{workspaceId}/projects", {
        params: { path: { workspaceId } },
        body: { name, key },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      setName("");
      setKey("");
      await queryClient.invalidateQueries({ queryKey: projectsQuery(workspaceId).queryKey });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    create.mutate();
  }

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-4 rounded border border-neutral-200 bg-white p-4"
    >
      <h2 className="text-lg font-medium">{t("projects.createTitle")}</h2>
      <Field
        label={t("projects.name")}
        required
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Field
        label={t("projects.key")}
        required
        pattern="[A-Z][A-Z0-9]{1,9}"
        value={key}
        onChange={(e) => setKey(e.target.value.toUpperCase())}
      />
      {create.isError && <ErrorText>{t("common.error")}</ErrorText>}
      <SubmitButton disabled={create.isPending}>{t("projects.create")}</SubmitButton>
    </form>
  );
}
