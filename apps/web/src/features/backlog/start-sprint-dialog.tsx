import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ApiError, api } from "../../api/client";
import type { BacklogSprint } from "../../api/queries/backlog";
import { isoDay } from "./sprint-date-field";
import { datesReversed, SprintFields, type SprintForm } from "./sprint-fields";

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
  const [form, setForm] = useState<SprintForm>({
    name: sprint.name,
    goal: sprint.goal ?? "",
    startDate: sprint.startDate ?? isoDay(today),
    endDate:
      sprint.endDate ??
      isoDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() + defaultSprintDays)),
  });
  const { name, goal, startDate, endDate } = form;
  const invalid = startDate === "" || endDate === "" || datesReversed(form);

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
      toast.success(t("backlog.sprintStarted", { name: name.trim() || sprint.name }));
      await queryClient.invalidateQueries({ queryKey: ["projects", sprint.projectId] });
      await onDone();
    },
    onError: (err) =>
      toast.error(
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
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent aria-describedby={undefined}>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t("backlog.startDialog.title", { name: sprint.name })}</DialogTitle>
          </DialogHeader>
          <SprintFields form={form} onChange={setForm} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel}>
              {t("backlog.cancel")}
            </Button>
            <Button type="submit" disabled={invalid || start.isPending}>
              {t("backlog.startDialog.confirm")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
