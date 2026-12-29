import { ListTodoIcon } from "@animateicons/react/lucide/list-todo-icon";
import { PlusIcon } from "@animateicons/react/lucide/plus-icon";
import { SearchIcon } from "@animateicons/react/lucide/search-icon";
import { SettingsIcon } from "@animateicons/react/lucide/settings-icon";
import { TagIcon } from "@animateicons/react/lucide/tag-icon";
import { UserPlusIcon } from "@animateicons/react/lucide/user-plus-icon";
import { UsersIcon } from "@animateicons/react/lucide/users-icon";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useParams } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { projectsQuery } from "@/api/queries/projects";
import { Skeleton } from "@/components/ui/skeleton";
import { useIconHover } from "@/lib/use-icon-hover";
import { cn } from "@/lib/utils";
import { useCommandPalette } from "../command/use-command-palette";
import { useCan } from "../permissions/use-can";
import { useSettingsAccess } from "../settings/use-settings-access";
import { activeItemClass, itemClass, SectionLabel, SidebarLink } from "./sidebar-item";
import { LanguageMenu, ThemeMenu, UserMenu } from "./user-menu";
import { WorkspaceSwitcher } from "./workspace-switcher";

const IS_MAC = /Mac|iPhone|iPad/.test(
  (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ??
    navigator.platform,
);

function SearchButton({ onNavigate }: { onNavigate: () => void }) {
  const { t } = useTranslation();
  const { ref, triggerProps } = useIconHover();
  const { setOpen } = useCommandPalette();
  return (
    <button
      type="button"
      onClick={() => {
        onNavigate();
        setOpen(true);
      }}
      className={cn(itemClass, "border border-sidebar-border text-muted-foreground")}
      {...triggerProps}
    >
      <SearchIcon ref={ref} size={16} />
      <span className="truncate">{t("shell.search")}</span>
      <kbd className="ml-auto font-sans text-xs">{IS_MAC ? "⌘K" : "Ctrl K"}</kbd>
    </button>
  );
}

function AddProjectLink({
  workspaceId,
  onNavigate,
}: {
  workspaceId: string;
  onNavigate: () => void;
}) {
  const { t } = useTranslation();
  const { ref, triggerProps } = useIconHover();
  return (
    <Link
      to="/w/$workspaceId"
      params={{ workspaceId }}
      search={{ newProject: true }}
      aria-label={t("shell.newProject")}
      onClick={onNavigate}
      className="flex size-6 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
      {...triggerProps}
    >
      <PlusIcon ref={ref} size={14} />
    </Link>
  );
}

function Projects({ workspaceId, onNavigate }: { workspaceId: string; onNavigate: () => void }) {
  const { t } = useTranslation();
  const projects = useQuery(projectsQuery(workspaceId));
  const can = useCan(workspaceId);
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  return (
    <div className="flex flex-col gap-0.5">
      <SectionLabel
        action={
          can("project.create") && (
            <AddProjectLink workspaceId={workspaceId} onNavigate={onNavigate} />
          )
        }
      >
        {t("shell.projects")}
      </SectionLabel>
      {projects.isPending && <Skeleton className="mx-2 h-6" />}
      {projects.data?.map((project) => (
        <Link
          key={project.id}
          to="/p/$projectId/backlog"
          params={{ projectId: project.id }}
          onClick={onNavigate}
          aria-current={project.id === projectId ? "page" : undefined}
          className={cn(itemClass, project.id === projectId && activeItemClass)}
        >
          <span className="w-9 shrink-0 font-mono text-xs text-muted-foreground">
            {project.key}
          </span>
          <span className="truncate">{project.name}</span>
        </Link>
      ))}
    </div>
  );
}

export function AppSidebar({
  workspaceId,
  onNavigate,
}: {
  workspaceId: string | undefined;
  onNavigate: () => void;
}) {
  const { t } = useTranslation();
  const can = useCan(workspaceId ?? "");
  const settings = useSettingsAccess(workspaceId ?? "");
  const onMyTasks = useLocation({ select: (l) => l.pathname === "/my-tasks" });
  const onMembers = useLocation({ select: (l) => l.pathname.endsWith("/members") });
  const onLabels = useLocation({ select: (l) => l.pathname.endsWith("/labels") });
  const onSettings = useLocation({
    select: (l) => l.pathname.endsWith("/settings") && l.pathname.startsWith("/w/"),
  });

  return (
    <aside className="flex h-full w-60 shrink-0 flex-col gap-2 border-r border-sidebar-border bg-sidebar p-2 text-sidebar-foreground">
      <WorkspaceSwitcher workspaceId={workspaceId} onNavigate={onNavigate} />
      <SearchButton onNavigate={onNavigate} />
      <nav
        aria-label={t("shell.nav")}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto"
      >
        <SidebarLink to="/my-tasks" icon={ListTodoIcon} active={onMyTasks} onNavigate={onNavigate}>
          {t("myTasks.title")}
        </SidebarLink>
        {workspaceId && (
          <>
            <Projects workspaceId={workspaceId} onNavigate={onNavigate} />
            <SidebarLink
              to="/w/$workspaceId/members"
              params={{ workspaceId }}
              icon={UsersIcon}
              active={onMembers}
              onNavigate={onNavigate}
            >
              {t("shell.members")}
            </SidebarLink>
            <SidebarLink
              to="/w/$workspaceId/labels"
              params={{ workspaceId }}
              icon={TagIcon}
              active={onLabels}
              onNavigate={onNavigate}
            >
              {t("labels.title")}
            </SidebarLink>
            {settings.any && (
              <SidebarLink
                to="/w/$workspaceId/settings"
                params={{ workspaceId }}
                icon={SettingsIcon}
                active={onSettings}
                onNavigate={onNavigate}
              >
                {t("shell.settings")}
              </SidebarLink>
            )}
          </>
        )}
      </nav>
      <div className="flex flex-col gap-1">
        {workspaceId && can("member.invite") && (
          <SidebarLink
            to="/w/$workspaceId/members"
            params={{ workspaceId }}
            search={{ invite: true }}
            icon={UserPlusIcon}
            onNavigate={onNavigate}
          >
            {t("shell.invite")}
          </SidebarLink>
        )}
        <div className="flex items-center gap-1">
          <UserMenu onNavigate={onNavigate} />
          <ThemeMenu />
          <LanguageMenu />
        </div>
      </div>
    </aside>
  );
}
