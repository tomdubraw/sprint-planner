import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api, errorDetail } from "../../api/client";
import { columnsQuery } from "../../api/queries/projects";
import { ErrorText } from "../../components/field";

type Column = { id: string; name: string; isDone: boolean; position: number };

const buttonClass = "rounded border border-neutral-300 px-2 py-1 text-sm disabled:opacity-40";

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
  const [name, setName] = useState(column.name);
  const [moveTo, setMoveTo] = useState("");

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
    else if (trimmed !== column.name) patch.mutate({ name: trimmed });
  }

  return (
    <li className="flex flex-wrap items-center gap-2 rounded border border-neutral-200 bg-white p-2">
      <input
        aria-label={t("settings.columns.name")}
        className="min-w-40 flex-1 rounded border border-neutral-300 px-2 py-1 text-sm"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={commitName}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      <label className="flex items-center gap-1 text-sm">
        <input
          type="checkbox"
          checked={column.isDone}
          onChange={(e) => patch.mutate({ isDone: e.target.checked })}
        />
        {t("settings.columns.isDone")}
      </label>
      <button
        type="button"
        className={buttonClass}
        disabled={index === 0}
        onClick={() => patch.mutate({ position: index - 1 })}
      >
        {t("settings.columns.moveUp")}
      </button>
      <button
        type="button"
        className={buttonClass}
        disabled={index === columns.length - 1}
        onClick={() => patch.mutate({ position: index + 1 })}
      >
        {t("settings.columns.moveDown")}
      </button>
      <select
        aria-label={t("settings.columns.moveTo")}
        className="rounded border border-neutral-300 px-2 py-1 text-sm"
        value={moveTo}
        onChange={(e) => setMoveTo(e.target.value)}
      >
        <option value="">{t("settings.columns.noDestination")}</option>
        {columns
          .filter((c) => c.id !== column.id)
          .map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
      </select>
      <button type="button" className={buttonClass} onClick={() => remove.mutate()}>
        {t("settings.columns.delete")}
      </button>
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
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-medium">{t("settings.columns.title")}</h2>
      {columns.isPending && <p>{t("common.loading")}</p>}
      {columns.isError && <ErrorText>{t("common.error")}</ErrorText>}
      {error && <ErrorText>{error}</ErrorText>}
      <ul className="flex flex-col gap-2">
        {ordered.map((column, index) => (
          <ColumnRow
            key={`${column.id}:${column.name}`}
            column={column}
            index={index}
            columns={ordered}
            onError={handleError}
            onChanged={refresh}
          />
        ))}
      </ul>
      <form onSubmit={submit} className="flex items-end gap-2">
        <label className="flex flex-1 flex-col gap-1 text-sm font-medium text-neutral-700">
          {t("settings.columns.newName")}
          <input
            className="rounded border border-neutral-300 px-3 py-2 text-sm font-normal"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
        </label>
        <button
          type="submit"
          disabled={add.isPending}
          className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {t("settings.columns.add")}
        </button>
      </form>
    </section>
  );
}
