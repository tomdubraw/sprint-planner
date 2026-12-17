import { PencilIcon } from "@animateicons/react/lucide/pencil-icon";
import { Trash2Icon } from "@animateicons/react/lucide/trash-2-icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useIconHover } from "@/lib/use-icon-hover";
import { ApiError, api } from "../../api/client";
import { type Label, labelsQuery, refreshLabelViews } from "../../api/queries/labels";
import { ErrorText } from "../../components/field";
import { useCan } from "../permissions/use-can";
import { LabelChip } from "./label-chip";
import { LabelForm } from "./label-form";

/** The API answers 409 when the name (whatever its case) is already used in the workspace. */
function useFailureText() {
  const { t } = useTranslation();
  return (error: unknown) =>
    error instanceof ApiError && error.status === 409 ? t("labels.nameTaken") : t("common.error");
}

function CreateLabel({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const failureText = useFailureText();
  // Bumped after a creation to reset the form.
  const [epoch, setEpoch] = useState(0);
  const section = useRef<HTMLElement>(null);
  // The form is rebuilt after a creation: put the cursor back in the name field for the next one.
  useEffect(() => {
    if (epoch > 0) section.current?.querySelector("input")?.focus();
  }, [epoch]);
  const create = useMutation({
    mutationFn: async (body: { name: string; color: Label["color"] }) => {
      const { response } = await api.POST("/api/workspaces/{workspaceId}/labels", {
        params: { path: { workspaceId } },
        body,
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      setEpoch((n) => n + 1);
      await client.invalidateQueries({ queryKey: labelsQuery(workspaceId).queryKey });
    },
  });
  return (
    <section ref={section} aria-label={t("labels.new")} className="rounded-lg border p-4">
      <h2 className="mb-3 text-sm font-medium">{t("labels.new")}</h2>
      <LabelForm
        key={epoch}
        initial={{ name: "", color: "gray" }}
        submitLabel={t("labels.create")}
        pending={create.isPending}
        error={create.isError ? failureText(create.error) : null}
        onSubmit={(draft) => create.mutate(draft)}
      />
    </section>
  );
}

function EditDialog({
  workspaceId,
  label,
  onClose,
}: {
  workspaceId: string;
  label: Label;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const failureText = useFailureText();
  const update = useMutation({
    mutationFn: async (body: { name: string; color: Label["color"] }) => {
      const { response } = await api.PATCH("/api/workspaces/{workspaceId}/labels/{labelId}", {
        params: { path: { workspaceId, labelId: label.id } },
        body,
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      onClose();
      await refreshLabelViews(client, workspaceId);
    },
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("labels.edit")}</DialogTitle>
          <DialogDescription className="sr-only">{t("labels.editDescription")}</DialogDescription>
        </DialogHeader>
        <LabelForm
          initial={{ name: label.name, color: label.color }}
          submitLabel={t("labels.save")}
          pending={update.isPending}
          error={update.isError ? failureText(update.error) : null}
          onSubmit={(draft) => update.mutate(draft)}
        >
          <Button type="button" variant="outline" onClick={onClose}>
            {t("labels.cancel")}
          </Button>
        </LabelForm>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({
  workspaceId,
  label,
  onClose,
}: {
  workspaceId: string;
  label: Label;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: async () => {
      const { response } = await api.DELETE("/api/workspaces/{workspaceId}/labels/{labelId}", {
        params: { path: { workspaceId, labelId: label.id } },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      onClose();
      await refreshLabelViews(client, workspaceId);
    },
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("labels.deleteTitle", { name: label.name })}</DialogTitle>
          <DialogDescription>{t("labels.deleteDescription")}</DialogDescription>
        </DialogHeader>
        {remove.isError && <ErrorText>{t("common.error")}</ErrorText>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("labels.cancel")}
          </Button>
          <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>
            {t("labels.deleteConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LabelRow({
  label,
  canUpdate,
  canDelete,
  onEdit,
  onDelete,
}: {
  label: Label;
  canUpdate: boolean;
  canDelete: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const edit = useIconHover();
  const remove = useIconHover();
  return (
    <li className="flex items-center gap-2 border-t px-3 py-2 first:border-t-0">
      <LabelChip label={label} className="max-w-64" />
      <span className="flex-1" />
      {canUpdate && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("labels.editFor", { name: label.name })}
          onClick={onEdit}
          {...edit.triggerProps}
        >
          <PencilIcon ref={edit.ref} size={16} />
        </Button>
      )}
      {canDelete && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("labels.deleteFor", { name: label.name })}
          onClick={onDelete}
          {...remove.triggerProps}
        >
          <Trash2Icon ref={remove.ref} size={16} />
        </Button>
      )}
    </li>
  );
}

/** The labels of a workspace: list, create, rename and recolour, delete. */
export function LabelsPage({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const can = useCan(workspaceId);
  const labels = useQuery(labelsQuery(workspaceId));
  const [editing, setEditing] = useState<Label | null>(null);
  const [deleting, setDeleting] = useState<Label | null>(null);
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8">
      <h1 className="text-2xl font-semibold">{t("labels.title")}</h1>
      {can("label.create") && <CreateLabel workspaceId={workspaceId} />}
      {labels.isPending && <p className="text-sm text-muted-foreground">{t("common.loading")}</p>}
      {labels.isError && <ErrorText>{t("common.error")}</ErrorText>}
      {labels.data?.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("labels.empty")}</p>
      )}
      {labels.data && labels.data.length > 0 && (
        <ul className="rounded-lg border">
          {labels.data.map((label) => (
            <LabelRow
              key={label.id}
              label={label}
              canUpdate={can("label.update")}
              canDelete={can("label.delete")}
              onEdit={() => setEditing(label)}
              onDelete={() => setDeleting(label)}
            />
          ))}
        </ul>
      )}
      {editing && (
        <EditDialog workspaceId={workspaceId} label={editing} onClose={() => setEditing(null)} />
      )}
      {deleting && (
        <DeleteDialog
          workspaceId={workspaceId}
          label={deleting}
          onClose={() => setDeleting(null)}
        />
      )}
    </main>
  );
}
