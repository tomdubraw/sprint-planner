import { ChevronsUpDownIcon } from "@animateicons/react/lucide/chevrons-up-down-icon";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useIconHover } from "@/lib/use-icon-hover";
import { meQuery } from "../auth/me";
import { roleLabel } from "../roles/role-name";
import { workspacesQuery } from "../workspaces/queries";

export function WorkspaceSwitcher({
  workspaceId,
  onNavigate,
}: {
  workspaceId: string | undefined;
  onNavigate: () => void;
}) {
  const { t } = useTranslation();
  const workspaces = useQuery(workspacesQuery);
  const me = useQuery(meQuery);
  const { ref, triggerProps } = useIconHover();
  const current = workspaces.data?.find((w) => w.id === workspaceId);
  const name = current?.name ?? t("common.appName");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          aria-label={`${t("shell.workspace")}: ${name}`}
          className="h-9 w-full justify-start gap-2 px-2 font-medium"
          {...triggerProps}
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground">
            {Array.from(name)[0]?.toUpperCase()}
          </span>
          <span className="truncate">{name}</span>
          <ChevronsUpDownIcon ref={ref} size={14} className="ml-auto text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuLabel className="text-xs text-muted-foreground">
          {t("shell.workspaces")}
        </DropdownMenuLabel>
        {workspaces.data?.map((workspace) => (
          <DropdownMenuItem key={workspace.id} asChild>
            <Link to="/w/$workspaceId" params={{ workspaceId: workspace.id }} onClick={onNavigate}>
              <span className="truncate">{workspace.name}</span>
              <span className="ml-auto text-xs text-muted-foreground">
                {roleLabel(t, workspace.roleKey, workspace.roleName)}
              </span>
              {workspace.id === workspaceId && <Check className="size-4" />}
            </Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/workspaces" onClick={onNavigate}>
            {t("shell.allWorkspaces")}
          </Link>
        </DropdownMenuItem>
        {me.data?.isSuperAdmin && (
          <DropdownMenuItem asChild>
            <Link to="/workspaces" search={{ create: true }} onClick={onNavigate}>
              {t("shell.createWorkspace")}
            </Link>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
