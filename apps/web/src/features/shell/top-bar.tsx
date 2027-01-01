import { PanelLeftIcon } from "@animateicons/react/lucide/panel-left-icon";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useParams } from "@tanstack/react-router";
import { Fragment, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { projectQuery } from "@/api/queries/projects";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { useIconHover } from "@/lib/use-icon-hover";
import { Bell } from "../notifications/bell";
import { workspacesQuery } from "../workspaces/queries";
import { useCurrentWorkspaceId } from "./use-current-workspace";

function Crumbs() {
  const { t } = useTranslation();
  const workspaceId = useCurrentWorkspaceId();
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const pathname = useLocation({ select: (l) => l.pathname });
  const workspaces = useQuery(workspacesQuery);
  const project = useQuery({ ...projectQuery(projectId ?? ""), enabled: !!projectId });
  const workspace = workspaces.data?.find((w) => w.id === workspaceId);

  const trail: { key: string; label: ReactNode; to?: ReactNode }[] = [];
  if (workspaceId && workspace) {
    trail.push({
      key: "workspace",
      label: workspace.name,
      to: (
        <Link to="/w/$workspaceId" params={{ workspaceId }}>
          {workspace.name}
        </Link>
      ),
    });
  } else if (pathname === "/admin") {
    trail.push({ key: "admin", label: t("shell.administration") });
  } else if (pathname === "/my-tasks") {
    trail.push({ key: "my-tasks", label: t("myTasks.title") });
  } else if (pathname === "/settings/notifications") {
    trail.push({ key: "notifications", label: t("notifications.preferences") });
  } else if (pathname === "/settings/api-keys") {
    trail.push({ key: "api-keys", label: t("apiKeys.title") });
  } else if (!workspaceId) {
    trail.push({ key: "root", label: t("workspaces.title") });
  }
  if (project.data) {
    trail.push({
      key: "project",
      label: (
        <>
          <span className="font-mono text-xs text-muted-foreground">{project.data.key}</span>{" "}
          {project.data.name}
        </>
      ),
    });
  } else if (workspaceId && pathname.endsWith("/members")) {
    trail.push({ key: "members", label: t("shell.members") });
  } else if (workspaceId && pathname.endsWith("/settings") && pathname.startsWith("/w/")) {
    trail.push({ key: "settings", label: t("shell.settings") });
  }

  return (
    // Long names are cut: they must not push the bell out of a small screen.
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap text-sm">
        {trail.map((item, index) => (
          <Fragment key={item.key}>
            {index > 0 && <BreadcrumbSeparator />}
            <BreadcrumbItem className="min-w-0">
              {index === trail.length - 1 ? (
                <BreadcrumbPage className="truncate">{item.label}</BreadcrumbPage>
              ) : (
                <BreadcrumbLink asChild className="truncate">
                  {item.to}
                </BreadcrumbLink>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

export function TopBar({ onToggleSidebar }: { onToggleSidebar: () => void }) {
  const { t } = useTranslation();
  const { ref, triggerProps } = useIconHover();
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
      <Button
        variant="ghost"
        size="icon"
        className="size-8"
        aria-label={t("shell.toggleSidebar")}
        onClick={onToggleSidebar}
        {...triggerProps}
      >
        <PanelLeftIcon ref={ref} size={16} />
      </Button>
      <Crumbs />
      <div className="ml-auto">
        <Bell />
      </div>
    </header>
  );
}
