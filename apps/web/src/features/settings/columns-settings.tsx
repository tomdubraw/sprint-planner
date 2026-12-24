import { ArrowDownIcon } from "@animateicons/react/lucide/arrow-down-icon";
import { ArrowUpIcon } from "@animateicons/react/lucide/arrow-up-icon";
import { Trash2Icon } from "@animateicons/react/lucide/trash-2-icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useIconHover } from "@/lib/use-icon-hover";
import { useSyncedDraft } from "@/lib/use-synced-draft";
import { ApiError, api, errorDetail } from "../../api/client";
import { columnsQuery } from "../../api/queries/projects";
import { ErrorText } from "../../components/field";

type Column = { id: string; name: string; isDone: boolean; position: number };

/** Radix Select forbids an empty item value: this stands for "no destination". */
const NO_DESTINATION = "none";

function ColumnRow({
  column,
  index,
  columns,
  onError,
  onChanged,
}: {
  column: Column;
  index: number;
  columns: Column[];
  onError: (error: unknown) => void;
  onChanged: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useSyncedDraft(column.name);
  const [moveTo, setMoveTo] = useState("");
  const up = useIconHover();
  const down = useIconHover();
  const trash = useIconHover();

  const patch = useMutation({
    mutationFn: async (body: { name?: string; isDone?: boolean; position?: number }) => {
      const { response, error } = await api.PATCH("/api/columns/{columnId}", {
        params: { path: { columnId: column.id } },
        body,
      });
      if (!response.ok) throw new ApiError(response.status, errorDetail(error));
    },
    onSuccess: onChanged,
    onError,
  });
  const remove = useMutation({
    mutationFn: async () => {
      const { response, error } = await api.DELETE("/api/columns/{columnId}", {
        params: { path: { columnId: column.id }, query: moveTo ? { moveTo } : {} },
      });
      if (!response.ok) throw new ApiError(response.status, errorDetail(error));
    },
    onSuccess: onChanged,
    onError,
  });

  function commitName() {
    const trimmed = name.trim();
    if (trimmed === "") setName(column.name);
    else {
      setName(trimmed);
      if (trimmed !== column.name) patch.mutate({ name: trimmed });
    }
  }

  return (
    <li className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-2 text-card-foreground">
      <div className="flex shrink-0 flex-col">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-6"
          aria-label={t("settings.columns.moveUp")}
          {...up.triggerProps}
          disabled={index === 0}
          onClick={() => patch.mutate({ position: index - 1 })}
        >
          <ArrowUpIcon ref={up.ref} size={16} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-6"
          aria-label={t("settings.columns.moveDown")}
          {...down.triggerProps}
          disabled={index === columns.length - 1}
          onClick={() => patch.mutate({ position: index + 1 })}
        >
          <ArrowDownIcon ref={down.ref} size={16} />
        </Button>
      </div>
      <Input
        aria-label={t("settings.columns.name")}
        className="min-w-40 flex-1"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={commitName}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      {column.isDone && <Badge variant="secondary">{t("settings.columns.doneBadge")}</Badge>}
      <div className="flex items-center gap-2 text-sm">
        <Checkbox
          id={`${column.id}-done`}
          checked={column.isDone}
          onCheckedChange={(checked) => patch.mutate({ isDone: checked === true })}
        />
        <Label htmlFor={`${column.id}-done`} className="font-normal">
          {t("settings.columns.isDone")}
        </Label>
      </div>
      <Select
        value={moveTo === "" ? NO_DESTINATION : moveTo}
        onValueChange={(value) => setMoveTo(value === NO_DESTINATION ? "" : value)}
      >
        <SelectTrigger size="sm" aria-label={t("settings.columns.moveTo")} className="w-44">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_DESTINATION}>{t("settings.columns.noDestination")}</SelectItem>
          {columns
            .filter((c) => c.id !== column.id)
            .map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-8 text-destructive hover:text-destructive"
        aria-label={t("settings.columns.delete")}
        {...trash.triggerProps}
        onClick={() => remove.mutate()}
      >
        <Trash2Icon ref={trash.ref} size={16} />
      </Button>
    </li>
  );
}

export function ColumnsSettings({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const columns = useQuery(columnsQuery(projectId));
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<string | null>(null);

  function columnErrorMessage(err: unknown): string {
    if (err instanceof ApiError && err.status === 400) {
      // The API's 400s for columns: a missing/invalid destination, or a broken done/not-done invariant.
      if (err.detail?.includes("moveTo")) return t("settings.columns.destinationRequired");
      if (err.detail?.includes("at least one")) return t("settings.columns.invariantError");
    }
    return t("common.error");
  }

  async function refresh() {
    setError(null);
    await queryClient.invalidateQueries({ queryKey: columnsQuery(projectId).queryKey });
  }

  function handleError(err: unknown) {
    setError(columnErrorMessage(err));
  }

  const add = useMutation({
    mutationFn: async () => {
      const { response } = await api.POST("/api/projects/{projectId}/columns", {
        params: { path: { projectId } },
        body: { name: newName.trim(), isDone: false },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      setNewName("");
      await refresh();
    },
    onError: handleError,
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (newName.trim() !== "") add.mutate();
  }

  const ordered = [...(columns.data ?? [])].sort((a, b) => a.position - b.position);

  return (
    <section className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-8">
      <h2 className="text-lg font-semibold">{t("settings.columns.title")}</h2>
      {columns.isPending && <p>{t("common.loading")}</p>}
      {columns.isLoadingError && <ErrorText>{t("common.error")}</ErrorText>}
      {error && <ErrorText>{error}</ErrorText>}
      <ul className="flex flex-col gap-2">
        {ordered.map((column, index) => (
          <ColumnRow
            key={column.id}
            column={column}
            index={index}
            columns={ordered}
            onError={handleError}
            onChanged={refresh}
          />
        ))}
      </ul>
      <form onSubmit={submit} className="flex items-end gap-2">
        <div className="flex flex-1 flex-col gap-1.5">
          <Label htmlFor="new-column-name">{t("settings.columns.newName")}</Label>
          <Input
            id="new-column-name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
        </div>
        <Button type="submit" disabled={add.isPending}>
          {t("settings.columns.add")}
        </Button>
      </form>
    </section>
  );
}
