import { PencilIcon } from "@animateicons/react/lucide/pencil-icon";
import { Trash2Icon } from "@animateicons/react/lucide/trash-2-icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, Plus } from "lucide-react";
import { type RefObject, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorText } from "@/components/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { useIconHover } from "@/lib/use-icon-hover";
import { ApiError, api } from "../../api/client";
import { type Role, refreshRoleViews, rolesQuery } from "../../api/queries/roles";
import { RoleEditor } from "./role-editor";
import { roleLabel } from "./role-name";

function DeleteRoleDialog({
  workspaceId,
  role,
  roles,
  onClose,
  returnFocusRef,
}: {
  workspaceId: string;
  role: Role;
  roles: Role[];
  onClose: () => void;
  returnFocusRef: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [replacement, setReplacement] = useState("");
  const used = role.memberCount + role.pendingInvitationCount > 0;
  const candidates = roles.filter((r) => r.canAssign && r.key !== role.key && r.key !== "owner");
  const name = roleLabel(t, role.key, role.name);
  const deleted = useRef(false);
  const remove = useMutation({
    mutationFn: async () => {
      const { response } = await api.DELETE("/api/workspaces/{workspaceId}/roles/{roleKey}", {
        params: {
          path: { workspaceId, roleKey: role.key },
          query: used ? { replacementKey: replacement } : {},
        },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      deleted.current = true;
      onClose();
      await refreshRoleViews(client, workspaceId);
    },
    // The role was given to someone since the list was loaded: reload it so the counts are current.
    onError: async (error) => {
      if (error instanceof ApiError && error.status === 409) {
        await client.invalidateQueries({ queryKey: rolesQuery(workspaceId).queryKey });
      }
    },
  });
  const conflict = remove.error instanceof ApiError && remove.error.status === 409;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          // The trash button that opened this dialog is gone once the role is deleted.
          if (!deleted.current) return;
          event.preventDefault();
          returnFocusRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("roles.deleteDialog.title", { name })}</DialogTitle>
          <DialogDescription>
            {used
              ? t("roles.deleteDialog.used", {
                  members: t("roles.memberCount", { count: role.memberCount }),
                  invitations: t("roles.pendingCount", { count: role.pendingInvitationCount }),
                })
              : t("roles.deleteDialog.unused")}
          </DialogDescription>
        </DialogHeader>
        {used && (
          <div className="flex flex-col gap-1.5">
            <Label>{t("roles.deleteDialog.replacement")}</Label>
            <Select value={replacement} onValueChange={setReplacement}>
              <SelectTrigger aria-label={t("roles.deleteDialog.replacement")} className="w-full">
                <SelectValue placeholder={t("roles.deleteDialog.choose")} />
              </SelectTrigger>
              <SelectContent>
                {candidates.map((r) => (
                  <SelectItem key={r.key} value={r.key}>
                    {roleLabel(t, r.key, r.name)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {remove.isError && (
          <ErrorText>{conflict ? t("roles.deleteDialog.nowUsed") : t("common.error")}</ErrorText>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("roles.deleteDialog.cancel")}
          </Button>
          <Button
            variant="destructive"
            disabled={remove.isPending || (used && replacement === "")}
            onClick={() => remove.mutate()}
          >
            {t("roles.deleteDialog.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RoleRow({
  role,
  onOpen,
  onDelete,
}: {
  role: Role;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const edit = useIconHover();
  const remove = useIconHover();
  const name = roleLabel(t, role.key, role.name);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-3 py-2 first:border-t-0">
      <span className="min-w-0 max-w-full truncate font-medium">{name}</span>
      {role.builtIn && <Badge variant="secondary">{t("roles.builtIn")}</Badge>}
      <span className="text-sm text-muted-foreground">
        {t("roles.memberCount", { count: role.memberCount })}
      </span>
      <span className="flex-1" />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={t(role.canEdit ? "roles.edit" : "roles.view", { name })}
        onClick={onOpen}
        {...edit.triggerProps}
      >
        {role.canEdit ? <PencilIcon ref={edit.ref} size={16} /> : <Eye className="size-4" />}
      </Button>
      {role.canEdit && !role.builtIn && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("roles.delete", { name })}
          onClick={onDelete}
          {...remove.triggerProps}
        >
          <Trash2Icon ref={remove.ref} size={16} />
        </Button>
      )}
    </li>
  );
}

/** The roles of a workspace: list, create, edit (rights) and delete. */
export function RolesSection({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const roles = useQuery(rolesQuery(workspaceId));
  const newButton = useRef<HTMLButtonElement>(null);
  // `null` opens the editor on a new role.
  const [editing, setEditing] = useState<Role | null | undefined>(undefined);
  // Kept by key: the dialog reads the role from the live list, so its counts stay current.
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const deleting = roles.data?.find((role) => role.key === deletingKey);
  // Someone who may edit no role (limited access to projects) cannot create one either.
  const canWrite = roles.data?.some((role) => role.canEdit) ?? false;
  return (
    <section aria-labelledby="roles-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="roles-title" className="text-lg font-medium">
          {t("roles.title")}
        </h2>
        {canWrite && (
          <Button ref={newButton} type="button" size="sm" onClick={() => setEditing(null)}>
            <Plus />
            {t("roles.new")}
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">{t("roles.description")}</p>
      {roles.isPending && <p className="text-sm text-muted-foreground">{t("common.loading")}</p>}
      {roles.isError && <ErrorText>{t("common.error")}</ErrorText>}
      {roles.data?.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("roles.empty")}</p>
      )}
      {roles.data && roles.data.length > 0 && (
        <ul className="rounded-lg border">
          {roles.data.map((role) => (
            <RoleRow
              key={role.key}
              role={role}
              onOpen={() => setEditing(role)}
              onDelete={() => setDeletingKey(role.key)}
            />
          ))}
        </ul>
      )}
      {editing !== undefined && roles.data && (
        <RoleEditor
          key={editing?.key ?? "new"}
          workspaceId={workspaceId}
          role={editing}
          roles={roles.data}
          onClose={() => setEditing(undefined)}
        />
      )}
      {deleting && roles.data && (
        <DeleteRoleDialog
          workspaceId={workspaceId}
          role={deleting}
          roles={roles.data}
          onClose={() => setDeletingKey(null)}
          returnFocusRef={newButton}
        />
      )}
    </section>
  );
}
