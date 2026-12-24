import { EllipsisIcon } from "@animateicons/react/lucide/ellipsis-icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TableCell, TableRow } from "@/components/ui/table";
import { UserAvatar } from "@/components/user-avatar";
import { useIconHover } from "@/lib/use-icon-hover";
import { ApiError, api } from "../../api/client";
import { membersQuery } from "../../api/queries/members";
import { isStaleDataError, rolesQuery } from "../../api/queries/roles";
import { meQuery } from "../auth/me";
import { roleLabel } from "../roles/role-name";
import { accessSummary, canManageAccess, type Scope } from "./access";
import { AccessPicker, type AccessValue } from "./access-picker";
import { RoleSelect } from "./role-select";

export type Member = {
  userId: string;
  name: string;
  roleKey: string;
  roleName?: string;
  disabled?: boolean;
  projectAccess: "all" | { projectIds: string[] };
  hasHiddenProjects: boolean;
  /** The viewer holds every right of this member's role; the API refuses any change otherwise. */
  roleCovered: boolean;
  email?: string;
};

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
  const { ref: iconRef, triggerProps } = useIconHover();
  const menuButton = useRef<HTMLButtonElement>(null);
  const returnFocus = (event: Event) => {
    event.preventDefault();
    menuButton.current?.focus();
  };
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
  const failure = (error: unknown) =>
    toast.error(
      error instanceof ApiError && error.status === 403
        ? t("members.forbiddenAccess")
        : t("common.error"),
    );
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
      return body;
    },
    onSuccess: async (body) => {
      setEditing(false);
      toast.success(t(body.roleKey ? "members.toast.roleChanged" : "members.toast.accessChanged"));
      await refresh();
    },
    onError: async (error) => {
      failure(error);
      if (isStaleDataError(error)) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: rolesQuery(workspaceId).queryKey }),
          refresh(),
        ]);
      }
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
      toast.success(t("members.toast.removed"));
      await refresh();
    },
    onError: failure,
    onSettled: () => setConfirmingRemove(false),
  });

  const manageable = canManageAccess(scope, {
    all: member.projectAccess === "all",
    hasHiddenProjects: member.hasHiddenProjects,
  });
  const editable = !isOwner && !isSelf && manageable && member.roleCovered;
  const summary = accessSummary(
    t,
    projects,
    member.projectAccess === "all" ? null : member.projectAccess.projectIds,
    member.hasHiddenProjects,
  );

  return (
    <TableRow>
      <TableCell>
        <div className="flex items-center gap-2 font-medium">
          <UserAvatar name={member.name} />
          {member.name}
          {member.disabled && <Badge variant="secondary">{t("account.disabled")}</Badge>}
        </div>
      </TableCell>
      {showEmail && <TableCell className="text-muted-foreground">{member.email}</TableCell>}
      <TableCell>
        {editable && canUpdate ? (
          <RoleSelect
            workspaceId={workspaceId}
            name={member.roleName}
            label={t("members.role")}
            value={member.roleKey}
            onChange={(roleKey) => patch.mutate({ roleKey })}
          />
        ) : (
          roleLabel(t, member.roleKey, member.roleName)
        )}
      </TableCell>
      <TableCell className="whitespace-normal text-muted-foreground">{summary}</TableCell>
      <TableCell className="w-10 text-right">
        {editable && (canUpdate || canRemove) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                ref={menuButton}
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label={t("members.actionsFor", { name: member.name })}
                {...triggerProps}
              >
                <EllipsisIcon ref={iconRef} size={16} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {canUpdate && (
                <DropdownMenuItem
                  onSelect={() => {
                    setAccess(initialAccess);
                    setEditing(true);
                  }}
                >
                  {t("members.editAccess")}
                </DropdownMenuItem>
              )}
              {canUpdate && canRemove && <DropdownMenuSeparator />}
              {canRemove && (
                <DropdownMenuItem variant="destructive" onSelect={() => setConfirmingRemove(true)}>
                  {t("members.remove")}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Dialog open={editing} onOpenChange={setEditing}>
          <DialogContent onCloseAutoFocus={returnFocus}>
            <DialogHeader>
              <DialogTitle>{t("members.editAccess")}</DialogTitle>
              <DialogDescription>{member.name}</DialogDescription>
            </DialogHeader>
            <AccessPicker
              value={access}
              onChange={setAccess}
              projects={projects}
              allowAll={!scope.limited}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditing(false)}>
                {t("members.cancel")}
              </Button>
              <Button
                type="button"
                disabled={patch.isPending}
                onClick={() =>
                  patch.mutate({
                    projectAccess: access === "all" ? "all" : { projectIds: access },
                  })
                }
              >
                {t("members.save")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <Dialog open={confirmingRemove} onOpenChange={setConfirmingRemove}>
          <DialogContent onCloseAutoFocus={returnFocus}>
            <DialogHeader>
              <DialogTitle>{t("members.removeDialog.title", { name: member.name })}</DialogTitle>
              <DialogDescription>{t("members.removeDialog.message")}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setConfirmingRemove(false)}>
                {t("members.cancel")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={remove.isPending}
                onClick={() => remove.mutate()}
              >
                {t("members.removeDialog.confirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </TableCell>
    </TableRow>
  );
}
