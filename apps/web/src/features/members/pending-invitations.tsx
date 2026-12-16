import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "../../api/client";
import { invitationsQuery } from "../../api/queries/members";
import { ErrorText } from "../../components/field";
import { accessSummary, canManageAccess, type Scope } from "./access";

const buttonClass = "rounded border border-neutral-300 px-2 py-1 text-sm";

export function PendingInvitations({
  workspaceId,
  projects,
  scope,
}: {
  workspaceId: string;
  projects: { id: string; name: string }[];
  scope: Scope;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const invitations = useQuery(invitationsQuery(workspaceId));
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: invitationsQuery(workspaceId).queryKey });

  const revoke = useMutation({
    mutationFn: async (id: string) => {
      const { response } = await api.DELETE("/api/workspaces/{workspaceId}/invitations/{id}", {
        params: { path: { workspaceId, id } },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: refresh,
  });
  const resend = useMutation({
    mutationFn: async (id: string) => {
      const { response } = await api.POST("/api/workspaces/{workspaceId}/invitations/{id}/resend", {
        params: { path: { workspaceId, id } },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: refresh,
  });

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-medium">{t("members.pending.title")}</h2>
      {invitations.isError && <ErrorText>{t("common.error")}</ErrorText>}
      {invitations.data?.length === 0 && <p>{t("members.pending.empty")}</p>}
      {revoke.isError && (
        <ErrorText>
          {revoke.error instanceof ApiError && revoke.error.status === 403
            ? t("members.forbiddenAccess")
            : t("common.error")}
        </ErrorText>
      )}
      {resend.isError && <ErrorText>{t("common.error")}</ErrorText>}
      <ul className="flex flex-col gap-2">
        {invitations.data?.map((invitation) => (
          <li
            key={invitation.id}
            className="flex items-center gap-3 rounded border border-neutral-200 bg-white px-4 py-2 text-sm"
          >
            <span className="font-medium">{invitation.email}</span>
            <span>{t(`roles.${invitation.roleKey}`, { defaultValue: invitation.roleKey })}</span>
            <span>
              {accessSummary(t, projects, invitation.projectIds, invitation.hasHiddenProjects)}
            </span>
            <span className="text-neutral-500">
              {t("members.pending.expires", {
                date: new Date(invitation.expiresAt).toLocaleDateString(),
              })}
            </span>
            <span className="ml-auto flex gap-2">
              <button
                type="button"
                className={buttonClass}
                onClick={() => resend.mutate(invitation.id)}
              >
                {t("members.pending.resend")}
              </button>
              {canManageAccess(scope, {
                all: invitation.projectIds === null,
                hasHiddenProjects: invitation.hasHiddenProjects,
              }) && (
                <button
                  type="button"
                  className={buttonClass}
                  onClick={() => revoke.mutate(invitation.id)}
                >
                  {t("members.pending.revoke")}
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
