import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "../../api/client";
import { membersQuery } from "../../api/queries/members";
import { ErrorText } from "../../components/field";
import { AccessPicker, type AccessValue } from "./access-picker";
import { RoleSelect } from "./role-select";

export type Member = {
  userId: string;
  name: string;
  roleKey: string;
  projectAccess: "all" | { projectIds: string[] };
  email?: string;
};

const buttonClass = "rounded border border-neutral-300 px-2 py-1 text-sm";

export function MemberRow({
  workspaceId,
  member,
  projects,
  showEmail,
  canUpdate,
  canRemove,
}: {
  workspaceId: string;
  member: Member;
  projects: { id: string; name: string }[];
  showEmail: boolean;
  canUpdate: boolean;
  canRemove: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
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
    onSuccess: refresh,
  });

  const editable = !isOwner;
  const summary =
    member.projectAccess === "all"
      ? t("members.accessAll")
      : member.projectAccess.projectIds.length === 0
        ? t("members.noAccess")
        : member.projectAccess.projectIds
            .map((id) => projects.find((p) => p.id === id)?.name)
            .filter((name): name is string => name !== undefined)
            .join(", ");

  return (
    <tr className="border-t border-neutral-200 align-top">
      <td className="px-3 py-2 font-medium">
        {member.name}
        {(patch.isError || remove.isError) && <ErrorText>{t("common.error")}</ErrorText>}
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
            <AccessPicker value={access} onChange={setAccess} projects={projects} />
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
              <button type="button" className={buttonClass} onClick={() => remove.mutate()}>
                {t("members.remove")}
              </button>
            )}
          </div>
        )}
      </td>
    </tr>
  );
}
