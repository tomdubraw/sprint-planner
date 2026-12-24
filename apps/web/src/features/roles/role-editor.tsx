import { GRANTABLE, type Permission, type Scope } from "@sp/permissions";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ErrorText, Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ApiError, api } from "../../api/client";
import { isStaleDataError, type Role, refreshRoleViews, rolesQuery } from "../../api/queries/roles";
import { useGrants } from "../permissions/use-can";
import { clampGrants, type GrantDraft, PermissionGroups } from "./permission-groups";
import { roleLabel } from "./role-name";

export const MAX_ROLE_NAME = 50;
const DEFAULT_TEMPLATE = "reader";

/** The rights of a role as the editor edits them (`workspace.delete` is never editable). */
function draftOf(role: Role): GrantDraft {
  const draft: GrantDraft = {};
  for (const permission of GRANTABLE) {
    const scope = role.grants[permission];
    if (scope) draft[permission] = scope;
  }
  return draft;
}

/** Reminds who is touched by the save: members and invitations still waiting to be accepted. */
function AffectedNote({ role }: { role: Role }) {
  const { t } = useTranslation();
  const { memberCount, pendingInvitationCount } = role;
  if (memberCount === 0 && pendingInvitationCount === 0) return null;
  const text =
    pendingInvitationCount === 0
      ? t("roles.form.affected", { count: memberCount })
      : memberCount === 0
        ? t("roles.form.affectedInvitations", { count: pendingInvitationCount })
        : t("roles.form.affectedBoth", {
            members: t("roles.memberCount", { count: memberCount }),
            invitations: t("roles.pendingCount", { count: pendingInvitationCount }),
          });
  return <p className="text-sm font-medium">{text}</p>;
}

/** Creates a role (`role` null) or edits one; read-only when the API says the caller may not edit it. */
export function RoleEditor({
  workspaceId,
  role,
  roles,
  onClose,
}: {
  workspaceId: string;
  role: Role | null;
  roles: Role[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const actor = useGrants(workspaceId);
  const templateId = useId();
  const creating = role === null;
  const readOnly = role !== null && !role.canEdit;
  const template = roles.find((r) => r.key === DEFAULT_TEMPLATE) ?? roles[0];
  const [templateKey, setTemplateKey] = useState(template?.key ?? "");
  const [name, setName] = useState(role?.name ?? "");
  const [grants, setGrants] = useState<GrantDraft>(() =>
    role ? draftOf(role) : template ? clampGrants(actor, template.grants) : {},
  );
  const trimmed = name.trim();
  const displayName = role ? roleLabel(t, role.key, role.name) : "";

  const save = useMutation({
    mutationFn: async () => {
      if (role === null) {
        const { response } = await api.POST("/api/workspaces/{workspaceId}/roles", {
          params: { path: { workspaceId } },
          body: { name: trimmed, grants: grants as Record<string, Scope> },
        });
        if (!response.ok) throw new ApiError(response.status);
        return;
      }
      const { response } = await api.PATCH("/api/workspaces/{workspaceId}/roles/{roleKey}", {
        params: { path: { workspaceId, roleKey: role.key } },
        // A built-in role keeps its name.
        body: role.builtIn
          ? { grants: grants as Record<string, Scope> }
          : { name: trimmed, grants: grants as Record<string, Scope> },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      toast.success(t(creating ? "roles.form.created" : "roles.form.saved"));
      onClose();
      await refreshRoleViews(client, workspaceId);
    },
    onError: async (error) => {
      if (isStaleDataError(error)) {
        await client.invalidateQueries({ queryKey: rolesQuery(workspaceId).queryKey });
      }
    },
  });

  function chooseTemplate(key: string) {
    const source = roles.find((r) => r.key === key);
    if (!source) return;
    setTemplateKey(key);
    setGrants(clampGrants(actor, source.grants));
  }

  function change(permission: Permission, scope: Scope | undefined) {
    setGrants((current) => {
      const next = { ...current };
      if (scope) next[permission] = scope;
      else delete next[permission];
      return next;
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (trimmed !== "" && !readOnly) save.mutate();
  }

  const error =
    save.error instanceof ApiError && save.error.status === 409
      ? t("roles.form.nameTaken")
      : t("common.error");
  const title = creating
    ? t("roles.form.createTitle")
    : t(readOnly ? "roles.form.viewTitle" : "roles.form.editTitle", { name: displayName });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t("roles.form.description")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex min-w-0 flex-col gap-5">
          <div className="grid gap-4 sm:grid-cols-2">
            {role?.builtIn ? (
              <Field label={t("roles.form.name")} value={displayName} readOnly disabled />
            ) : (
              <Field
                label={t("roles.form.name")}
                value={name}
                maxLength={MAX_ROLE_NAME}
                disabled={readOnly}
                onChange={(event) => setName(event.target.value)}
                autoComplete="off"
              />
            )}
            {creating && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={templateId}>{t("roles.form.startFrom")}</Label>
                <Select value={templateKey} onValueChange={chooseTemplate}>
                  <SelectTrigger
                    id={templateId}
                    aria-label={t("roles.form.startFrom")}
                    className="w-full"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {roles.map((r) => (
                      <SelectItem key={r.key} value={r.key}>
                        {roleLabel(t, r.key, r.name)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
          <p className="text-sm text-muted-foreground">{t("roles.form.alwaysSee")}</p>
          {readOnly && <p className="text-sm text-muted-foreground">{t("roles.readOnly")}</p>}
          <PermissionGroups grants={grants} actor={actor} readOnly={readOnly} onChange={change} />
          {role !== null && !readOnly && <AffectedNote role={role} />}
          {save.isError && <ErrorText>{error}</ErrorText>}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={onClose}>
              {t("roles.form.cancel")}
            </Button>
            {!readOnly && (
              <Button type="submit" disabled={save.isPending || trimmed === ""}>
                {t(creating ? "roles.form.create" : "roles.form.save")}
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
