import { PlusIcon } from "@animateicons/react/lucide/plus-icon";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ApiError, api } from "@/api/client";
import { backlogQuery } from "@/api/queries/backlog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useIconHover } from "@/lib/use-icon-hover";

/** Creates a task in a sprint (or the backlog when `sprintId` is null); resolves to `true` once created. */
function useCreateTask(projectId: string, sprintId: string | null) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const inFlight = useRef(0);
  const mutation = useMutation({
    mutationFn: async (title: string) => {
      const { response } = await api.POST("/api/projects/{projectId}/tasks", {
        params: { path: { projectId } },
        body: sprintId === null ? { title } : { title, sprintId },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: backlogQuery(projectId).queryKey }),
    onError: () => toast.error(t("backlog.createError")),
  });
  return {
    busy: () => inFlight.current > 0,
    create: async (title: string): Promise<boolean> => {
      inFlight.current += 1;
      try {
        await mutation.mutateAsync(title);
        return true;
      } catch {
        return false;
      } finally {
        inFlight.current -= 1;
      }
    },
  };
}

/**
 * « Créer une tâche » at the bottom of a section: Enter creates and keeps the field open. The
 * field is emptied on submit (so a repeated Enter cannot send the same title twice) and the title
 * comes back if the request fails and nothing else was typed meanwhile.
 */
export function QuickCreate({
  projectId,
  sprintId,
}: {
  projectId: string;
  sprintId: string | null;
}) {
  const { t } = useTranslation();
  const { create, busy } = useCreateTask(projectId, sprintId);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const { ref, triggerProps } = useIconHover();

  function close() {
    setOpen(false);
    setTitle("");
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const sent = title.trim();
    if (sent === "") {
      if (!busy()) close();
      return;
    }
    setTitle("");
    void create(sent).then((created) => {
      if (!created) setTitle((current) => (current === "" ? sent : current));
    });
  }

  if (!open) {
    return (
      <button
        type="button"
        className="flex h-8 w-full items-center gap-2 border-t px-3 text-sm text-muted-foreground outline-none transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => setOpen(true)}
        {...triggerProps}
      >
        <PlusIcon ref={ref} size={14} />
        {t("backlog.addTask")}
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="border-t px-3 py-1.5">
      <Input
        autoFocus
        aria-label={t("backlog.newTaskTitle")}
        placeholder={t("backlog.newTaskTitle")}
        className="h-8"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") close();
        }}
      />
    </form>
  );
}

/** The header's « Créer une tâche »: a dialog that creates in the backlog. */
export function CreateTaskDialog({
  projectId,
  open,
  onOpenChange,
}: {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { create, busy } = useCreateTask(projectId, null);
  const [title, setTitle] = useState("");

  function changeOpen(next: boolean) {
    if (!next) setTitle("");
    onOpenChange(next);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy() || title.trim() === "") return;
    void create(title.trim()).then((created) => {
      if (created) changeOpen(false);
    });
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent aria-describedby={undefined}>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t("backlog.newTaskDialogTitle")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="new-task-title">{t("backlog.newTaskTitle")}</Label>
            <Input
              id="new-task-title"
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => changeOpen(false)}>
              {t("backlog.cancel")}
            </Button>
            <Button type="submit" disabled={title.trim() === ""}>
              {t("backlog.createTask")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
