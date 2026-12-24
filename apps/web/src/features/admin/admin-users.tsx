import { EllipsisIcon } from "@animateicons/react/lucide/ellipsis-icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ApiError, api } from "@/api/client";
import { type AdminUser, adminUsersQuery, refreshAdminViews } from "@/api/queries/admin";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { UserAvatar } from "@/components/user-avatar";
import { normalizeText } from "@/lib/normalize-text";
import { useIconHover } from "@/lib/use-icon-hover";
import { meQuery } from "../auth/me";
import { roleLabel } from "../roles/role-name";
import { formatCreated } from "./format";

type Action = "disable" | "enable" | "reset" | "promote" | "demote";

function UserRow({ user }: { user: AdminUser }) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const navigate = useNavigate();
  const me = useQuery(meQuery);
  const { ref: iconRef, triggerProps } = useIconHover();
  const menuButton = useRef<HTMLButtonElement>(null);
  const [action, setAction] = useState<Action | null>(null);
  // The API refuses to disable oneself or to drop one's own super-admin role.
  const isSelf = me.data?.id === user.id;
  const owned = user.workspaces.filter((w) => w.roleKey === "owner");

  // Whatever failed, what the console shows may be stale: reload it and the caller's own rights.
  // A 403 means the caller lost super-admin: leave the console.
  function failed(error: unknown) {
    void Promise.all([
      refreshAdminViews(client),
      client.invalidateQueries({ queryKey: meQuery.queryKey }),
    ]);
    if (error instanceof ApiError && error.status === 403) void navigate({ to: "/" });
    else
      toast.error(
        error instanceof ApiError && error.status === 409
          ? t("admin.users.changedMeanwhile")
          : t("common.error"),
      );
  }

  const patch = useMutation({
    mutationFn: async (body: { disabled?: boolean; isSuperAdmin?: boolean }) => {
      const { response } = await api.PATCH("/api/admin/users/{userId}", {
        params: { path: { userId: user.id } },
        body,
      });
      if (!response.ok) throw new ApiError(response.status);
      return body;
    },
    onSuccess: async (body) => {
      toast.success(
        t(
          body.disabled !== undefined
            ? body.disabled
              ? "admin.users.toast.disabled"
              : "admin.users.toast.enabled"
            : body.isSuperAdmin
              ? "admin.users.toast.promoted"
              : "admin.users.toast.demoted",
        ),
      );
      await refreshAdminViews(client);
    },
    onError: failed,
    onSettled: () => setAction(null),
  });
  const reset = useMutation({
    mutationFn: async () => {
      const { response } = await api.POST("/api/admin/users/{userId}/password-reset", {
        params: { path: { userId: user.id } },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: () => toast.success(t("admin.users.toast.resetSent")),
    onError: (error) =>
      error instanceof ApiError && error.status === 502
        ? toast.error(t("admin.users.mailFailed"))
        : failed(error),
    onSettled: () => setAction(null),
  });

  const pending = patch.isPending || reset.isPending;
  const confirm: Record<Action, { run: () => void; destructive: boolean }> = {
    disable: { run: () => patch.mutate({ disabled: true }), destructive: true },
    enable: { run: () => patch.mutate({ disabled: false }), destructive: false },
    reset: { run: () => reset.mutate(), destructive: false },
    promote: { run: () => patch.mutate({ isSuperAdmin: true }), destructive: false },
    demote: { run: () => patch.mutate({ isSuperAdmin: false }), destructive: true },
  };
  const names = { name: user.name, email: user.email };

  return (
    <TableRow>
      <TableCell>
        <div className="flex items-center gap-2 font-medium">
          <UserAvatar name={user.name} />
          {user.name}
        </div>
      </TableCell>
      <TableCell className="text-muted-foreground">{user.email}</TableCell>
      <TableCell>{user.isSuperAdmin ? t("admin.users.yes") : t("admin.users.no")}</TableCell>
      <TableCell>
        {user.disabled ? (
          <Badge variant="destructive">{t("admin.users.disabled")}</Badge>
        ) : (
          <Badge variant="secondary">{t("admin.users.active")}</Badge>
        )}
      </TableCell>
      <TableCell className="whitespace-normal text-muted-foreground">
        {user.workspaces.length === 0
          ? t("admin.users.none")
          : user.workspaces.map((w, index) => (
              <span key={w.id}>
                {index > 0 && ", "}
                {w.name} ({roleLabel(t, w.roleKey, w.roleName)})
              </span>
            ))}
      </TableCell>
      <TableCell className="text-muted-foreground">
        {formatCreated(user.createdAt, i18n.language)}
      </TableCell>
      <TableCell className="w-10 text-right">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              ref={menuButton}
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={t("admin.users.actionsFor", { name: user.name })}
              {...triggerProps}
            >
              <EllipsisIcon ref={iconRef} size={16} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={user.disabled} onSelect={() => setAction("reset")}>
              {t("admin.users.sendReset")}
            </DropdownMenuItem>
            {!user.isSuperAdmin && !user.disabled && (
              <DropdownMenuItem onSelect={() => setAction("promote")}>
                {t("admin.users.makeSuperAdmin")}
              </DropdownMenuItem>
            )}
            {user.isSuperAdmin && !isSelf && (
              <DropdownMenuItem onSelect={() => setAction("demote")}>
                {t("admin.users.removeSuperAdmin")}
              </DropdownMenuItem>
            )}
            {(user.disabled || !isSelf) && <DropdownMenuSeparator />}
            {user.disabled ? (
              <DropdownMenuItem onSelect={() => setAction("enable")}>
                {t("admin.users.enable")}
              </DropdownMenuItem>
            ) : (
              !isSelf && (
                <DropdownMenuItem variant="destructive" onSelect={() => setAction("disable")}>
                  {t("admin.users.disable")}
                </DropdownMenuItem>
              )
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <Dialog open={action !== null} onOpenChange={(open) => !open && setAction(null)}>
          <DialogContent
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              menuButton.current?.focus();
            }}
          >
            {action && (
              <>
                <DialogHeader>
                  <DialogTitle>{t(`admin.users.confirm.${action}Title`, names)}</DialogTitle>
                  <DialogDescription>
                    {t(`admin.users.confirm.${action}Message`, names)}
                  </DialogDescription>
                </DialogHeader>
                {action === "disable" && owned.length > 0 && (
                  <div className="flex flex-col gap-2 text-sm">
                    <p>{t("admin.users.confirm.disableOwned")}</p>
                    <ul className="list-disc pl-5">
                      {owned.map((w) => (
                        <li key={w.id}>{w.name}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setAction(null)}>
                    {t("admin.users.confirm.cancel")}
                  </Button>
                  <Button
                    type="button"
                    variant={confirm[action].destructive ? "destructive" : "default"}
                    disabled={pending}
                    onClick={confirm[action].run}
                  >
                    {t(`admin.users.confirm.${action}Confirm`)}
                  </Button>
                </DialogFooter>
              </>
            )}
          </DialogContent>
        </Dialog>
      </TableCell>
    </TableRow>
  );
}

export function AdminUsers() {
  const { t } = useTranslation();
  const users = useQuery(adminUsersQuery);
  const [search, setSearch] = useState("");
  const needle = normalizeText(search.trim());
  const rows = (users.data ?? []).filter(
    (u) => normalizeText(u.name).includes(needle) || normalizeText(u.email).includes(needle),
  );

  return (
    <>
      <Input
        type="search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        aria-label={t("admin.users.search")}
        placeholder={t("admin.users.search")}
        className="min-w-0 sm:max-w-xs"
      />
      {users.isPending && <p className="text-sm text-muted-foreground">{t("common.loading")}</p>}
      {users.isError && <ErrorText>{t("common.error")}</ErrorText>}
      {users.data && (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("admin.users.name")}</TableHead>
                <TableHead>{t("admin.users.email")}</TableHead>
                <TableHead>{t("admin.users.superAdmin")}</TableHead>
                <TableHead>{t("admin.users.status")}</TableHead>
                <TableHead>{t("admin.users.workspaces")}</TableHead>
                <TableHead>{t("admin.users.createdAt")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("admin.users.actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-6 text-center text-muted-foreground">
                    {t("admin.users.empty")}
                  </TableCell>
                </TableRow>
              )}
              {rows.map((user) => (
                <UserRow key={user.id} user={user} />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
