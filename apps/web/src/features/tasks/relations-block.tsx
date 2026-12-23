import { PlusIcon } from "@animateicons/react/lucide/plus-icon";
import { XIcon } from "@animateicons/react/lucide/x-icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import { type ComponentProps, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "@/api/client";
import { activityQuery } from "@/api/queries/activity";
import { type TaskDetail, taskQuery } from "@/api/queries/board";
import { projectsQuery } from "@/api/queries/projects";
import { type FoundTask, taskSearchQuery } from "@/api/queries/task-search";
import { ErrorText } from "@/components/field";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useIconHover } from "@/lib/use-icon-hover";
import { cn } from "@/lib/utils";
import { useCan } from "../permissions/use-can";
import { useTaskParam } from "./use-task-param";

/** Wait for a pause in the typing before asking the server. */
const SEARCH_DELAY_MS = 250;

type Relation = TaskDetail["relations"][number];
type RelationType = Relation["type"];

/** « Blocks » first: it is the one a reader looks for before touching a task. */
const TYPES: { type: RelationType; label: "blocks" | "blockedBy" | "relates" }[] = [
  { type: "blocks", label: "blocks" },
  { type: "blocked_by", label: "blockedBy" },
  { type: "relates", label: "relates" },
];

/** Project key of a task key (`WEB-12` → `WEB`). */
const projectKeyOf = (taskKey: string) => taskKey.slice(0, taskKey.lastIndexOf("-"));

function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/** « Add » button: its icon plays while the whole button is hovered or focused. */
function AddButton(props: ComponentProps<typeof Button>) {
  const { t } = useTranslation();
  const { ref, triggerProps } = useIconHover();
  return (
    <Button type="button" variant="ghost" size="sm" {...props} {...triggerProps}>
      <PlusIcon ref={ref} aria-hidden size={14} />
      {t("relations.add")}
    </Button>
  );
}

function RemoveButton({
  taskKey,
  disabled,
  onRemove,
}: {
  taskKey: string;
  disabled: boolean;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const { ref, triggerProps } = useIconHover();
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      disabled={disabled}
      aria-label={t("relations.remove", { key: taskKey })}
      onClick={onRemove}
      {...triggerProps}
    >
      <XIcon ref={ref} size={14} />
    </Button>
  );
}

function RelationRow({ relation, onOpen }: { relation: Relation; onOpen: (() => void) | null }) {
  const { t } = useTranslation();
  const content = (
    <>
      <span
        className={cn(
          "shrink-0 font-mono text-xs text-muted-foreground",
          relation.task.done && "line-through",
        )}
      >
        {relation.task.key}
      </span>
      {relation.task.done && <span className="sr-only">{t("relations.done")}</span>}
      <span className="min-w-0 flex-1 truncate">{relation.task.title}</span>
    </>
  );
  const layout = "flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm";
  return onOpen ? (
    <button
      type="button"
      className={cn(
        layout,
        "outline-none transition-colors hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50",
      )}
      onClick={onOpen}
    >
      {content}
    </button>
  ) : (
    <div className={layout}>{content}</div>
  );
}

/**
 * « Relations » of a task: three groups (blocks, blocked by, related to) with an add picker and a
 * per-row removal, both shown only to who may update the task.
 *
 * The picker searches the project's tasks on the server (parents and subtasks, whatever their sprint);
 * the task itself and the ones it is already related to, whatever the type, are left out.
 */
export function RelationsBlock({
  task,
  workspaceId,
  projectId,
}: {
  task: TaskDetail;
  workspaceId: string;
  projectId: string;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const can = useCan(workspaceId);
  const { openTask } = useTaskParam();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<RelationType>("relates");
  // Add errors show inside the picker (it covers the section), removal errors in the section.
  const [addError, setAddError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const canEdit = can("task.update", { authorId: task.authorId });
  const [search, setSearch] = useState("");
  const query = useDebounced(search.trim(), SEARCH_DELAY_MS);
  const inputRef = useRef<HTMLInputElement>(null);
  const found = useQuery({ ...taskSearchQuery(projectId, query), enabled: open });
  // Relations to a task of another project open in that project: its key prefix tells which.
  const ownKey = projectKeyOf(task.key);
  const foreign = task.relations.some((relation) => projectKeyOf(relation.task.key) !== ownKey);
  const projects = useQuery({ ...projectsQuery(workspaceId), enabled: foreign });

  const refresh = (otherId: string) =>
    Promise.all([
      // The other task may live in another project, whose views show the « blocked » mark too.
      client.invalidateQueries({ queryKey: ["projects"] }),
      client.invalidateQueries({ queryKey: taskQuery(task.id).queryKey, exact: true }),
      client.invalidateQueries({ queryKey: taskQuery(otherId).queryKey, exact: true }),
      client.invalidateQueries({ queryKey: activityQuery(task.id).queryKey }),
      client.invalidateQueries({ queryKey: activityQuery(otherId).queryKey }),
    ]);

  const add = useMutation({
    mutationFn: async ({ target, kind }: { target: FoundTask; kind: RelationType }) => {
      const { response } = await api.POST("/api/tasks/{taskId}/relations", {
        params: { path: { taskId: task.id } },
        body: { targetTaskId: target.id, type: kind },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onMutate: () => setAddError(null),
    onSuccess: () => changeOpen(false),
    onError: (e) => {
      const status = e instanceof ApiError ? e.status : null;
      // The picker leaves out the task itself, so a 400 can only be a parent and its subtask.
      setAddError(
        status === 409
          ? t("relations.alreadyRelated")
          : status === 400
            ? t("relations.parentSubtask")
            : t("relations.addError"),
      );
    },
    onSettled: (_data, _error, { target }) => refresh(target.id),
  });
  const remove = useMutation({
    mutationFn: async (relation: Relation) => {
      const { response } = await api.DELETE("/api/tasks/{taskId}/relations/{relationId}", {
        params: { path: { taskId: task.id, relationId: relation.id } },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onMutate: () => setError(null),
    onError: () => setError(t("relations.removeError")),
    onSettled: (_data, _error, relation) => refresh(relation.task.id),
  });

  // The list on screen answers what is typed: not a placeholder, and past the debounce.
  const settled = found.isSuccess && !found.isPlaceholderData && query === search.trim();
  const results = found.data;
  const candidates = useMemo(() => {
    if (!open || !results) return [];
    const related = new Set(task.relations.map((relation) => relation.task.id));
    return results.filter((result) => result.id !== task.id && !related.has(result.id));
  }, [open, results, task.id, task.relations]);

  function changeOpen(next: boolean) {
    setOpen(next);
    if (!next) {
      setAddError(null);
      setSearch("");
    }
  }

  /** Where a related task opens: here, in its own project, or nowhere when that project is unknown. */
  function opener(relation: Relation): (() => void) | null {
    const key = projectKeyOf(relation.task.key);
    if (key === ownKey) return () => openTask(relation.task.id);
    const target = projects.data?.find((candidate) => candidate.key === key);
    if (!target) return null;
    return () =>
      void navigate({
        to: "/p/$projectId/backlog",
        params: { projectId: target.id },
        search: { taskId: relation.task.id },
      });
  }

  if (task.relations.length === 0 && !canEdit) return null;

  return (
    <section aria-label={t("relations.title")} className="flex min-w-0 flex-col gap-2 px-2">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium">{t("relations.title")}</h3>
        {canEdit && (
          <Popover open={open} onOpenChange={changeOpen}>
            <PopoverTrigger asChild>
              <AddButton />
            </PopoverTrigger>
            <PopoverContent
              className="w-72 p-0"
              align="end"
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                inputRef.current?.focus();
              }}
            >
              <RadioGroupPrimitive.Root
                aria-label={t("relations.type")}
                value={type}
                onValueChange={(next) => setType(next as RelationType)}
                className="flex gap-1 border-b p-2"
              >
                {TYPES.map((entry) => (
                  <RadioGroupPrimitive.Item
                    key={entry.type}
                    value={entry.type}
                    className={cn(
                      "min-h-8 min-w-0 flex-1 rounded-md px-2 py-1 text-sm outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50",
                      type === entry.type && "bg-secondary text-secondary-foreground",
                    )}
                  >
                    {t(`relations.${entry.label}`)}
                  </RadioGroupPrimitive.Item>
                ))}
              </RadioGroupPrimitive.Root>
              {/* The server filters: cmdk must not filter the list a second time. */}
              <Command label={t("relations.search")} shouldFilter={false}>
                <CommandInput
                  ref={inputRef}
                  placeholder={t("relations.search")}
                  value={search}
                  onValueChange={setSearch}
                />
                <CommandList>
                  <CommandGroup>
                    {candidates.map((candidate) => (
                      <CommandItem
                        key={candidate.id}
                        value={candidate.id}
                        disabled={add.isPending}
                        onSelect={() => add.mutate({ target: candidate, kind: type })}
                      >
                        <span className="shrink-0 font-mono text-xs text-muted-foreground">
                          {candidate.key}
                        </span>
                        <span className="min-w-0 truncate">{candidate.title}</span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                </CommandList>
                {found.isError && !found.isPlaceholderData ? (
                  <p className="px-3 py-2">
                    <ErrorText>{t("relations.searchError")}</ErrorText>
                  </p>
                ) : !settled && candidates.length === 0 ? (
                  <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                    {t("common.loading")}
                  </p>
                ) : (
                  settled &&
                  candidates.length === 0 && (
                    <p className="px-3 py-6 text-center text-sm">{t("relations.noResults")}</p>
                  )
                )}
              </Command>
              {addError && (
                <div className="border-t px-3 py-2">
                  <ErrorText>{addError}</ErrorText>
                </div>
              )}
            </PopoverContent>
          </Popover>
        )}
      </div>
      {TYPES.map(({ type: groupType, label }) => {
        const rows = task.relations.filter((relation) => relation.type === groupType);
        if (rows.length === 0) return null;
        return (
          <div key={groupType} className="flex min-w-0 flex-col">
            <h4
              id={`${id}-${groupType}`}
              className="px-2 text-xs font-medium text-muted-foreground"
            >
              {t(`relations.${label}`)}
            </h4>
            <ul aria-labelledby={`${id}-${groupType}`} className="flex min-w-0 flex-col">
              {rows.map((relation) => (
                <li key={relation.id} className="flex min-w-0 items-center gap-1">
                  <RelationRow relation={relation} onOpen={opener(relation)} />
                  {canEdit && (
                    <RemoveButton
                      taskKey={relation.task.key}
                      disabled={remove.isPending}
                      onRemove={() => remove.mutate(relation)}
                    />
                  )}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {error && <ErrorText>{error}</ErrorText>}
    </section>
  );
}
