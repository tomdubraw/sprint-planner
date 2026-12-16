import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "../../api/client";
import type { BacklogSprint } from "../../api/queries/backlog";
import { ErrorText, Field } from "../../components/field";

function isoDay(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function StartSprintDialog({
  sprint,
  defaultSprintDays,
  onDone,
  onCancel,
}: {
  sprint: BacklogSprint;
  defaultSprintDays: number;
  onDone: () => Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const today = new Date();
  const [name, setName] = useState(sprint.name);
  const [goal, setGoal] = useState(sprint.goal ?? "");
  const [startDate, setStartDate] = useState(sprint.startDate ?? isoDay(today));
  const [endDate, setEndDate] = useState(
    sprint.endDate ??
      isoDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() + defaultSprintDays)),
  );
  const [error, setError] = useState<string | null>(null);
  const invalid = startDate === "" || endDate === "" || endDate < startDate;

  const start = useMutation({
    mutationFn: async () => {
      const { response } = await api.POST("/api/sprints/{sprintId}/start", {
        params: { path: { sprintId: sprint.id } },
        body: {
          name: name.trim() || sprint.name,
          goal: goal.trim() === "" ? null : goal.trim(),
          startDate,
          endDate,
        },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects", sprint.projectId] });
      await onDone();
    },
    onError: (err) =>
      setError(
        err instanceof ApiError && err.status === 409
          ? t("backlog.alreadyActive")
          : t("backlog.actionError"),
      ),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!invalid) start.mutate();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("backlog.startDialog.title", { name: sprint.name })}
      className="fixed inset-0 z-10 flex items-center justify-center bg-black/30"
    >
      <form
        onSubmit={submit}
        className="flex w-full max-w-md flex-col gap-3 rounded bg-white p-4 shadow"
      >
        <h2 className="text-lg font-medium">
          {t("backlog.startDialog.title", { name: sprint.name })}
        </h2>
        <Field
          label={t("backlog.startDialog.name")}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Field
          label={t("backlog.startDialog.goal")}
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
        />
        <Field
          label={t("backlog.startDialog.startDate")}
          type="date"
          required
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
        />
        <Field
          label={t("backlog.startDialog.endDate")}
          type="date"
          required
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
        />
        {startDate !== "" && endDate !== "" && endDate < startDate && (
          <ErrorText>{t("backlog.startDialog.invalidDates")}</ErrorText>
        )}
        {error && <ErrorText>{error}</ErrorText>}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="rounded border border-neutral-300 px-3 py-1 text-sm"
            onClick={onCancel}
          >
            {t("backlog.cancel")}
          </button>
          <button
            type="submit"
            disabled={invalid || start.isPending}
            className="rounded bg-neutral-900 px-3 py-1 text-sm text-white disabled:opacity-50"
          >
            {t("backlog.startDialog.confirm")}
          </button>
        </div>
      </form>
    </div>
  );
}
