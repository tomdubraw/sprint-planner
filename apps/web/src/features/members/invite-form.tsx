import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "../../api/client";
import { invitationsQuery } from "../../api/queries/members";
import { ErrorText, Field, SubmitButton } from "../../components/field";
import { AccessPicker, type AccessValue } from "./access-picker";
import { ASSIGNABLE_ROLES, RoleSelect } from "./role-select";

export function InviteForm({
  workspaceId,
  projects,
  limited,
}: {
  workspaceId: string;
  projects: { id: string; name: string }[];
  limited: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [roleKey, setRoleKey] = useState<string>(ASSIGNABLE_ROLES[2]);
  const [chosen, setChosen] = useState<AccessValue>("all");
  // A limited actor never invites to "all projects": it starts from an empty selection.
  const access: AccessValue = limited && chosen === "all" ? [] : chosen;
  const invite = useMutation({
    mutationFn: async () => {
      const { response } = await api.POST("/api/workspaces/{workspaceId}/invitations", {
        params: { path: { workspaceId } },
        body: { email, roleKey, projectIds: access === "all" ? null : access },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      setEmail("");
      setChosen("all");
      await queryClient.invalidateQueries({ queryKey: invitationsQuery(workspaceId).queryKey });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    invite.mutate();
  }

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-4 rounded border border-neutral-200 bg-white p-4"
    >
      <h2 className="text-lg font-medium">{t("members.invite.title")}</h2>
      <Field
        label={t("members.invite.email")}
        type="email"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <div className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
        {t("members.invite.role")}
        <RoleSelect label={t("members.invite.role")} value={roleKey} onChange={setRoleKey} />
      </div>
      <AccessPicker value={access} onChange={setChosen} projects={projects} allowAll={!limited} />
      {invite.isError && (
        <ErrorText>
          {invite.error instanceof ApiError && invite.error.status === 409
            ? t("members.invite.alreadyMember")
            : invite.error instanceof ApiError && invite.error.status === 403
              ? t("members.forbiddenAccess")
              : t("common.error")}
        </ErrorText>
      )}
      <SubmitButton disabled={invite.isPending}>{t("members.invite.submit")}</SubmitButton>
    </form>
  );
}
