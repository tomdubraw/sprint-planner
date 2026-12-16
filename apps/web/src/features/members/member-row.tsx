import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "../../api/client";
import { membersQuery } from "../../api/queries/members";
import { ErrorText } from "../../components/field";
import { meQuery } from "../auth/me";
import { accessSummary, canManageAccess, type Scope } from "./access";
import { AccessPicker, type AccessValue } from "./access-picker";
import { RoleSelect } from "./role-select";

export type Member = {
  userId: string;
  name: string;
  roleKey: string;
  projectAccess: "all" | { projectIds: string[] };
  hasHiddenProjects: boolean;
  email?: string;
};

const buttonClass = "rounded border border-neutral-300 px-2 py-1 text-sm";

export function MemberRow({
  workspaceId,
  member,
  projects,
  showEmail,
  scope,
  canUpdate,
  canRemove,
}: {
  workspaceId: string;
  member: Member;
  projects: { id: string; name: string }[];
  showEmail: boolean;
  scope: Scope;
  canUpdate: boolean;
  canRemove: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const me = useQuery(meQuery);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  // The API refuses every change to one's own membership.
  const isSelf = me.data?.id === member.userId;
  const isOwner = member.roleKey === "owner";
  const initialAccess: AccessValue =
    member.projectAccess === "all" ? "all" : member.projectAccess.projectIds;
  const [editing, setEditing] = useState(false);
  const [access, setAccess] = useState<AccessValue>(initialAccess);

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: membersQuery(workspaceId).queryKey });
  const patch = useMutation({
    mutationFn: async (body: {
      roleKey?: string;
      projectAccess?: "all" | { projectIds: string[] };
    }) => {
      const { response } = await api.PATCH("/api/workspaces/{workspaceId}/members/{userId}", {
        params: { path: { workspaceId, userId: member.userId } },
        body,
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      setEditing(false);
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: async () => {
      const { response } = await api.DELETE("/api/workspaces/{workspaceId}/members/{userId}", {
        params: { path: { workspaceId, userId: member.userId } },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      setConfirmingRemove(false);
      await refresh();
    },
  });

  const manageable = canManageAccess(scope, {
    all: member.projectAccess === "all",
    hasHiddenProjects: member.hasHiddenProjects,
  });
  const editable = !isOwner && !isSelf && manageable;
  const summary = accessSummary(
    t,
    projects,
    member.projectAccess === "all" ? null : member.projectAccess.projectIds,
    member.hasHiddenProjects,
  );
  const mutationError = patch.error ?? remove.error;

  return (
    <tr className="border-t border-neutral-200 align-top">
      <td className="px-3 py-2 font-medium">
        {member.name}
        {(patch.isError || remove.isError) && (
          <ErrorText>
            {mutationError instanceof ApiError && mutationError.status === 403
              ? t("members.forbiddenAccess")
              : t("common.error")}
          </ErrorText>
        )}
      </td>
      {showEmail && <td className="px-3 py-2">{member.email}</td>}
      <td className="px-3 py-2">
        {editable && canUpdate ? (
          <RoleSelect
            label={t("members.role")}
            value={member.roleKey}
            onChange={(roleKey) => patch.mutate({ roleKey })}
          />
        ) : (
          t(`roles.${member.roleKey}`, { defaultValue: member.roleKey })
        )}
      </td>
      <td className="px-3 py-2">
        {editing ? (
          <div className="flex flex-col gap-2">
            <AccessPicker
              value={access}
              onChange={setAccess}
              projects={projects}
              allowAll={!scope.limited}
            />
            <div className="flex gap-2">
              <button
                type="button"
                className={buttonClass}
                onClick={() =>
                  patch.mutate({
                    projectAccess: access === "all" ? "all" : { projectIds: access },
                  })
                }
              >
                {t("members.save")}
              </button>
              <button type="button" className={buttonClass} onClick={() => setEditing(false)}>
                {t("members.cancel")}
              </button>
            </div>
          </div>
        ) : (
          <span>{summary}</span>
        )}
      </td>
      <td className="px-3 py-2">
        {editable && !editing && (
          <div className="flex gap-2">
            {canUpdate && (
              <button
                type="button"
                className={buttonClass}
                onClick={() => {
                  setAccess(initialAccess);
                  setEditing(true);
                }}
              >
                {t("members.editAccess")}
              </button>
            )}
            {canRemove && (
              <button
                type="button"
                className={buttonClass}
                onClick={() => setConfirmingRemove(true)}
              >
                {t("members.remove")}
              </button>
            )}
          </div>
        )}
        {confirmingRemove && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t("members.removeDialog.title", { name: member.name })}
            className="fixed inset-0 z-10 flex items-center justify-center bg-black/30"
          >
            <div className="flex w-full max-w-md flex-col gap-3 rounded bg-white p-4 shadow">
              <h2 className="text-lg font-medium">
                {t("members.removeDialog.title", { name: member.name })}
              </h2>
              <p className="text-sm">{t("members.removeDialog.message")}</p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  className="rounded border border-neutral-300 px-3 py-1 text-sm"
                  onClick={() => setConfirmingRemove(false)}
                >
                  {t("members.cancel")}
                </button>
                <button
                  type="button"
                  disabled={remove.isPending}
                  className="rounded bg-neutral-900 px-3 py-1 text-sm text-white disabled:opacity-50"
                  onClick={() => remove.mutate()}
                >
                  {t("members.removeDialog.confirm")}
                </button>
              </div>
            </div>
          </div>
        )}
      </td>
    </tr>
  );
}
