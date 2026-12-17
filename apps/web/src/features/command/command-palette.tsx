import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Columns3, FolderKanban, ListTodo, Plus, SunMoon } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { backlogQuery } from "@/api/queries/backlog";
import { projectsQuery } from "@/api/queries/projects";
import { PriorityIcon } from "@/components/task/priority-icon";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { useTheme } from "@/theme/theme-provider";
import { useCan } from "../permissions/use-can";
import { useCurrentWorkspaceId } from "../shell/use-current-workspace";
import { useTaskParam } from "../tasks/use-task-param";
import { useCommandPalette } from "./use-command-palette";

/** Cmd/Ctrl+K from anywhere in the shell. */
function useShortcut(toggle: () => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key?.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        toggle();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [toggle]);
}

export function CommandPalette() {
  const { t } = useTranslation();
  const { open, setOpen } = useCommandPalette();
  const navigate = useNavigate();
  const { openTask } = useTaskParam();
  const { theme, setTheme } = useTheme();
  const workspaceId = useCurrentWorkspaceId();
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const can = useCan(workspaceId ?? "");
  const projects = useQuery({
    ...projectsQuery(workspaceId ?? ""),
    enabled: open && !!workspaceId,
  });
  const backlog = useQuery({ ...backlogQuery(projectId ?? ""), enabled: open && !!projectId });

  useShortcut(() => setOpen(!open));

  const tasks = backlog.data
    ? [...backlog.data.sprints.flatMap((s) => s.tasks), ...backlog.data.backlog.tasks]
    : [];

  const run = (action: () => void) => () => {
    setOpen(false);
    action();
  };
  const goTo = (to: "/p/$projectId/backlog" | "/p/$projectId/board", id: string) =>
    run(() => void navigate({ to, params: { projectId: id } }));
  const toggleTheme = () => {
    const dark =
      theme === "dark" ||
      (theme === "system" && document.documentElement.classList.contains("dark"));
    setTheme(dark ? "light" : "dark");
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title={t("common.commandTitle")}
      description={t("common.commandDescription")}
    >
      <CommandInput placeholder={t("command.placeholder")} />
      <CommandList>
        <CommandEmpty>{t("command.empty")}</CommandEmpty>
        {projects.data && projects.data.length > 0 && (
          <CommandGroup heading={t("command.projects")}>
            {projects.data.map((p) => (
              <CommandItem
                key={p.id}
                value={`${p.key} ${p.name}`}
                onSelect={goTo("/p/$projectId/backlog", p.id)}
              >
                <FolderKanban className="size-4" />
                <span className="font-mono text-xs text-muted-foreground">{p.key}</span>
                {p.name}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {tasks.length > 0 && (
          <CommandGroup heading={t("command.tasks")}>
            {tasks.map((task) => (
              <CommandItem
                key={task.id}
                value={`${task.key} ${task.title}`}
                onSelect={run(() => openTask(task.id))}
              >
                <PriorityIcon priority={task.priority} />
                <span className="font-mono text-xs text-muted-foreground">{task.key}</span>
                {task.title}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        <CommandGroup heading={t("command.actions")}>
          {projectId && can("task.create_backlog") && (
            <CommandItem
              onSelect={run(
                () =>
                  void navigate({
                    to: "/p/$projectId/backlog",
                    params: { projectId },
                    search: { newTask: true },
                  }),
              )}
            >
              <Plus className="size-4" />
              {t("command.createTask")}
            </CommandItem>
          )}
          {projectId && (
            <>
              <CommandItem onSelect={goTo("/p/$projectId/backlog", projectId)}>
                <ListTodo className="size-4" />
                {t("command.goBacklog")}
              </CommandItem>
              <CommandItem onSelect={goTo("/p/$projectId/board", projectId)}>
                <Columns3 className="size-4" />
                {t("command.goBoard")}
              </CommandItem>
            </>
          )}
          <CommandItem onSelect={run(toggleTheme)}>
            <SunMoon className="size-4" />
            {t("command.toggleTheme")}
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
