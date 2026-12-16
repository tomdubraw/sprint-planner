import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "../../api/client";
import { ErrorText, Field, SubmitButton } from "../../components/field";
import { meQuery } from "../auth/me";
import { workspacesQuery } from "./queries";

function CreateWorkspaceForm() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const create = useMutation({
    mutationFn: async () => {
      const { response } = await api.POST("/api/workspaces", { body: { name, ownerEmail } });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      setName("");
      setOwnerEmail("");
      await queryClient.invalidateQueries({ queryKey: workspacesQuery.queryKey });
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
      <h2 className="text-lg font-medium">{t("workspaces.createTitle")}</h2>
      <Field
        label={t("workspaces.name")}
        required
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Field
        label={t("workspaces.ownerEmail")}
        type="email"
        required
        value={ownerEmail}
        onChange={(e) => setOwnerEmail(e.target.value)}
      />
      {create.isError && <ErrorText>{t("common.error")}</ErrorText>}
      <SubmitButton disabled={create.isPending}>{t("workspaces.create")}</SubmitButton>
    </form>
  );
}

export function WorkspaceListPage() {
  const { t } = useTranslation();
  const me = useQuery(meQuery);
  const workspaces = useQuery(workspacesQuery);

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-8">
      <h1 className="text-2xl font-semibold">{t("workspaces.title")}</h1>
      {workspaces.isPending && <p>{t("common.loading")}</p>}
      {workspaces.isError && <ErrorText>{t("common.error")}</ErrorText>}
      {workspaces.data?.length === 0 && <p>{t("workspaces.empty")}</p>}
      <ul className="flex flex-col gap-2">
        {workspaces.data?.map((workspace) => (
          <li key={workspace.id}>
            <Link
              to="/w/$workspaceId"
              params={{ workspaceId: workspace.id }}
              className="flex items-center justify-between rounded border border-neutral-200 bg-white px-4 py-3 hover:border-neutral-400"
            >
              <span className="font-medium">{workspace.name}</span>
              <span className="text-sm text-neutral-500">
                {t(`roles.${workspace.roleKey}`, { defaultValue: workspace.roleKey })}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {me.data?.isSuperAdmin && <CreateWorkspaceForm />}
    </main>
  );
}
