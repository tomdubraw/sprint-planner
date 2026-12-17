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
import { datesReversed, SprintFields, type SprintForm } from "./sprint-fields";

/** Renames a sprint and changes its goal and dates (`sprint.manage`). */
export function EditSprintDialog({
  sprint,
  onDone,
  onCancel,
}: {
  sprint: BacklogSprint;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<SprintForm>({
    name: sprint.name,
    goal: sprint.goal ?? "",
    startDate: sprint.startDate ?? "",
    endDate: sprint.endDate ?? "",
  });
  const { name, goal, startDate, endDate } = form;
  const invalid = name.trim() === "" || startDate === "" || endDate === "" || datesReversed(form);

  const save = useMutation({
    mutationFn: async () => {
      const { response } = await api.PATCH("/api/sprints/{sprintId}", {
        params: { path: { sprintId: sprint.id } },
        body: {
          name: name.trim(),
          goal: goal.trim() === "" ? null : goal.trim(),
          startDate,
          endDate,
        },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      toast.success(t("backlog.sprintUpdated", { name: name.trim() }));
      await queryClient.invalidateQueries({ queryKey: ["projects", sprint.projectId] });
      onDone();
    },
    onError: () => toast.error(t("backlog.actionError")),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!invalid) save.mutate();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent aria-describedby={undefined}>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t("backlog.editDialog.title", { name: sprint.name })}</DialogTitle>
          </DialogHeader>
          <SprintFields form={form} onChange={setForm} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel}>
              {t("backlog.cancel")}
            </Button>
            <Button type="submit" disabled={invalid || save.isPending}>
              {t("backlog.editDialog.confirm")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
