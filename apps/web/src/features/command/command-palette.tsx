import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { defaultFilter } from "cmdk";
import { Columns3, FolderKanban, ListTodo, Plus, SunMoon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { projectsQuery } from "@/api/queries/projects";
import { workspaceSearchQuery } from "@/api/queries/search";
import { ErrorText } from "@/components/field";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { useDebounced } from "@/lib/use-debounced";
import { cn } from "@/lib/utils";
import { useTheme } from "@/theme/theme-provider";
import { useCan } from "../permissions/use-can";
import { LAST_WORKSPACE_KEY, useCurrentWorkspaceId } from "../shell/use-current-workspace";
import { workspacesQuery } from "../workspaces/queries";
import { useCommandPalette } from "./use-command-palette";

/** Wait for a pause in the typing before asking the server. */
const SEARCH_DELAY_MS = 200;
/** Longest text the search route accepts. */
const MAX_SEARCH_LENGTH = 100;
/** Project keys are upper case: no project value starts like this. */
const TASK_VALUE = "task:";

/**
 * The server already chose and ordered the tasks: cmdk keeps them all, below the projects and actions
 * so that they do not push the selected row away when they arrive.
 */
const filter: typeof defaultFilter = (value, search, keywords) =>
  value.startsWith(TASK_VALUE) ? Number.MIN_VALUE : defaultFilter(value, search, keywords);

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
  useShortcut(() => setOpen(!open));
  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title={t("common.commandTitle")}
      description={t("common.commandDescription")}
      filter={filter}
    >
      <PaletteContent />
    </CommandDialog>
  );
}

/** Mounted while the palette is open: the text starts empty each time. */
function PaletteContent() {
  const { t } = useTranslation();
  const { setOpen } = useCommandPalette();
  const navigate = useNavigate();
  const { theme, setTheme } = useTheme();
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const currentId = useCurrentWorkspaceId();
  const workspaces = useQuery(workspacesQuery);
  // A page without a workspace searches the last one visited. A project page has one, maybe still loading.
  const lastId = localStorage.getItem(LAST_WORKSPACE_KEY);
  const fallback =
    currentId || projectId ? undefined : workspaces.data?.find((w) => w.id === lastId);
  const workspaceId = currentId ?? fallback?.id;
  const can = useCan(currentId ?? "");
  const projects = useQuery({ ...projectsQuery(workspaceId ?? ""), enabled: !!workspaceId });

  const [search, setSearch] = useState("");
  const text = search.trim();
  const query = useDebounced(text, SEARCH_DELAY_MS);
  const found = useQuery({
    ...workspaceSearchQuery(workspaceId ?? "", query),
    enabled: !!workspaceId && query !== "",
  });
  // Only what answers the text on screen is shown, and only once read again: access may have changed
  // since the cached answer. Without a workspace there is nothing to wait for.
  const answered = text !== "" && query === text && found.isFetchedAfterMount;
  const failed = answered && found.isError;
  const tasks = (answered && found.isSuccess && found.data) || [];
  const waiting = !!workspaceId && text !== "" && !answered;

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
    <>
      <CommandInput
        placeholder={t("command.placeholder")}
        maxLength={MAX_SEARCH_LENGTH}
        value={search}
        onValueChange={setSearch}
      />
      {fallback && (
        <p className="truncate border-b px-3 py-1.5 text-xs text-muted-foreground">
          {t("command.inWorkspace", { name: fallback.name })}
        </p>
      )}
      <CommandList label={t("common.commandTitle")}>
        {!waiting && !failed && <CommandEmpty>{t("command.empty")}</CommandEmpty>}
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
                value={`${TASK_VALUE}${task.id}`}
                onSelect={run(
                  () =>
                    void navigate({
                      to: "/p/$projectId/backlog",
                      params: { projectId: task.projectId },
                      search: { taskId: task.id },
                    }),
                )}
              >
                <span
                  className={cn(
                    "shrink-0 font-mono text-xs text-muted-foreground",
                    task.done && "line-through",
                  )}
                >
                  {task.key}
                </span>
                {task.done && <span className="sr-only">{t("relations.done")}</span>}
                <span className="min-w-0 flex-1 truncate">{task.title}</span>
                <span className="max-w-[40%] shrink-0 truncate text-xs text-muted-foreground">
                  {task.projectName}
                </span>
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
      {failed && (
        <div className="border-t px-3 py-2">
          <ErrorText>{t("relations.searchError")}</ErrorText>
        </div>
      )}
      <p
        role="status"
        className={
          waiting ? "border-t px-3 py-2 text-center text-sm text-muted-foreground" : "sr-only"
        }
      >
        {waiting && t("common.loading")}
        {answered && !failed && t("command.found", { count: tasks.length })}
      </p>
    </>
  );
}
