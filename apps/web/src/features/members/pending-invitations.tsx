import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApiError, api } from "../../api/client";
import { invitationsQuery } from "../../api/queries/members";
import { rolesQuery } from "../../api/queries/roles";
import { ErrorText } from "../../components/field";
import { roleLabel } from "../roles/role-name";
import { accessSummary, canManageAccess, type Scope } from "./access";

export function PendingInvitations({
  workspaceId,
  projects,
  scope,
}: {
  workspaceId: string;
  projects: { id: string; name: string }[];
  scope: Scope;
}) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const invitations = useQuery(invitationsQuery(workspaceId));
  const roles = useQuery(rolesQuery(workspaceId));
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: invitationsQuery(workspaceId).queryKey });
  const failure = (error: unknown) =>
    toast.error(
      error instanceof ApiError && error.status === 403
        ? t("members.forbiddenAccess")
        : t("common.error"),
    );

  const revoke = useMutation({
    mutationFn: async (id: string) => {
      const { response } = await api.DELETE("/api/workspaces/{workspaceId}/invitations/{id}", {
        params: { path: { workspaceId, id } },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      toast.success(t("members.toast.revoked"));
      await refresh();
    },
    onError: failure,
  });
  const resend = useMutation({
    mutationFn: async (id: string) => {
      const { response } = await api.POST("/api/workspaces/{workspaceId}/invitations/{id}/resend", {
        params: { path: { workspaceId, id } },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      toast.success(t("members.toast.resent"));
      await refresh();
    },
    onError: failure,
  });

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-medium">{t("members.pending.title")}</h2>
      {invitations.isError && <ErrorText>{t("common.error")}</ErrorText>}
      {invitations.data?.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("members.pending.empty")}</p>
      )}
      {invitations.data && invitations.data.length > 0 && (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("members.email")}</TableHead>
                <TableHead>{t("members.role")}</TableHead>
                <TableHead>{t("members.access")}</TableHead>
                <TableHead>{t("members.pending.expiry")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("members.actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invitations.data.map((invitation) => (
                <TableRow key={invitation.id}>
                  <TableCell className="font-medium">{invitation.email}</TableCell>
                  <TableCell>{roleLabel(t, invitation.roleKey, invitation.roleName)}</TableCell>
                  <TableCell className="whitespace-normal text-muted-foreground">
                    {accessSummary(
                      t,
                      projects,
                      invitation.projectIds,
                      invitation.hasHiddenProjects,
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {new Date(invitation.expiresAt).toLocaleDateString(i18n.language)}
                  </TableCell>
                  <TableCell>
                    {/* Resend and revoke are refused for a role the viewer cannot assign; unknown while roles load. */}
                    {roles.data?.find((role) => role.key === invitation.roleKey)?.canAssign !==
                      false && (
                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => resend.mutate(invitation.id)}
                        >
                          {t("members.pending.resend")}
                        </Button>
                        {canManageAccess(scope, {
                          all: invitation.projectIds === null,
                          hasHiddenProjects: invitation.hasHiddenProjects,
                        }) && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => revoke.mutate(invitation.id)}
                          >
                            {t("members.pending.revoke")}
                          </Button>
                        )}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
