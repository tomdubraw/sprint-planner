import { CheckIcon } from "@animateicons/react/lucide/check-icon";
import { PlusIcon } from "@animateicons/react/lucide/plus-icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "@/api/client";
import { activityQuery } from "@/api/queries/activity";
import { type TaskDetail, taskQuery } from "@/api/queries/board";
import { labelsQuery } from "@/api/queries/labels";
import { ErrorText } from "@/components/field";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { LabelChip } from "../labels/label-chip";
import { LABEL_COLORS } from "../labels/label-colors";
import { MAX_LABEL_NAME } from "../labels/label-form";
import { useCan } from "../permissions/use-can";

/** The « Labels » property of the task panel: a multi-select with search, and creation on the fly. */
export function LabelsProperty({
  task,
  workspaceId,
}: {
  task: Pick<TaskDetail, "id" | "projectId" | "authorId" | "labelIds">;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const can = useCan(workspaceId);
  const id = useId();
  const labels = useQuery(labelsQuery(workspaceId));
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);

  const all = labels.data ?? [];
  const selected = new Set(task.labelIds);
  const chosen = task.labelIds
    .map((labelId) => all.find((label) => label.id === labelId))
    .filter((label) => label !== undefined);
  const canEdit = can("task.update", { authorId: task.authorId });
  const text = search.trim();
  const creatable =
    can("label.create") &&
    text !== "" &&
    !all.some((label) => label.name.toLowerCase() === text.toLowerCase());

  async function putLabels(labelIds: string[]) {
    const { response } = await api.PUT("/api/tasks/{taskId}/labels", {
      params: { path: { taskId: task.id } },
      body: { labelIds },
    });
    if (!response.ok) throw new ApiError(response.status);
  }
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ["projects", task.projectId] }),
      client.invalidateQueries({ queryKey: taskQuery(task.id).queryKey, exact: true }),
      client.invalidateQueries({ queryKey: activityQuery(task.id).queryKey }),
    ]);

  const apply = useMutation({
    mutationFn: putLabels,
    onMutate: () => setError(null),
    onError: async () => {
      setError(t("labels.saveError"));
      // The failure may come from a label deleted elsewhere: reload the list.
      await client.invalidateQueries({ queryKey: labelsQuery(workspaceId).queryKey });
    },
    onSettled: refresh,
  });
  const create = useMutation({
    mutationFn: async (name: string) => {
      const { data, response } = await api.POST("/api/workspaces/{workspaceId}/labels", {
        params: { path: { workspaceId } },
        body: { name, color: LABEL_COLORS[all.length % LABEL_COLORS.length] ?? "gray" },
      });
      if (!data) throw new ApiError(response.status);
      await putLabels([...task.labelIds, data.id]);
    },
    onMutate: () => setError(null),
    onSuccess: () => setSearch(""),
    onError: (e) =>
      setError(
        e instanceof ApiError && e.status === 409 ? t("labels.nameTaken") : t("labels.saveError"),
      ),
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: labelsQuery(workspaceId).queryKey }),
        refresh(),
      ]);
    },
  });
  const busy = apply.isPending || create.isPending;

  function toggle(labelId: string) {
    apply.mutate(
      selected.has(labelId)
        ? task.labelIds.filter((existing) => existing !== labelId)
        : [...task.labelIds, labelId],
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex min-h-8 items-start gap-2">
        <span id={`${id}-label`} className="w-24 shrink-0 pt-1.5 text-sm text-muted-foreground">
          {t("task.labels")}
        </span>
        <Popover
          open={open && canEdit}
          onOpenChange={(next) => {
            setOpen(next);
            if (!next) {
              setSearch("");
              setError(null);
            }
          }}
        >
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!canEdit}
              aria-labelledby={`${id}-label ${id}-value`}
              className="h-auto min-h-8 min-w-0 flex-1 justify-start py-1 font-normal whitespace-normal disabled:opacity-100"
            >
              <span id={`${id}-value`} className="flex min-w-0 flex-wrap items-center gap-1">
                {chosen.length > 0 ? (
                  chosen.map((label) => <LabelChip key={label.id} label={label} />)
                ) : (
                  <span className="text-muted-foreground">{t("task.noLabels")}</span>
                )}
              </span>
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-64 p-0" align="start">
            <Command label={t("task.labels")}>
              <CommandInput
                placeholder={t("labels.search")}
                maxLength={MAX_LABEL_NAME}
                value={search}
                onValueChange={setSearch}
              />
              <CommandList>
                {!creatable && <CommandEmpty>{t("labels.noResults")}</CommandEmpty>}
                <CommandGroup>
                  {all.map((label) => (
                    <CommandItem
                      key={label.id}
                      value={label.name}
                      disabled={busy}
                      aria-checked={selected.has(label.id)}
                      onSelect={() => toggle(label.id)}
                    >
                      <CheckIcon
                        size={16}
                        className={selected.has(label.id) ? undefined : "invisible"}
                      />
                      <LabelChip label={label} className="max-w-40" />
                    </CommandItem>
                  ))}
                </CommandGroup>
                {/* Its own forced group: it must stay visible while every label is filtered out. */}
                {creatable && (
                  <CommandGroup forceMount>
                    <CommandItem
                      value={`create ${text}`}
                      disabled={busy}
                      onSelect={() => create.mutate(text)}
                    >
                      <PlusIcon size={16} />
                      <span className="truncate">{t("labels.createNamed", { name: text })}</span>
                    </CommandItem>
                  </CommandGroup>
                )}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      </div>
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  );
}
