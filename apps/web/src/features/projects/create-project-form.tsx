import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ApiError, api } from "@/api/client";
import { projectsQuery } from "@/api/queries/projects";
import { ErrorText, Field, SubmitButton } from "@/components/field";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * Project key from a name: initials of its words (up to 5), or the first 3 letters of a single word.
 * 2 to 5 uppercase letters; "PRJ" when the name has too few letters; "" for a blank name.
 */
export function suggestKey(name: string): string {
  if (name.trim() === "") return "";
  const ascii = name.normalize("NFD").replace(/\p{Diacritic}/gu, "");
  const words = ascii.split(/[^A-Za-z]+/).filter(Boolean);
  const initials =
    words.length > 1
      ? words
          .slice(0, 5)
          .map((w) => w.slice(0, 1))
          .join("")
      : "";
  const key = (initials || words.join("").slice(0, 3)).toUpperCase();
  return key.length >= 2 ? key : "PRJ";
}

function CreateProjectForm({ workspaceId, onDone }: { workspaceId: string; onDone: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  // Once the key has been typed by hand, the name no longer overwrites it.
  const [keyEdited, setKeyEdited] = useState(false);
  const create = useMutation({
    mutationFn: async () => {
      const { response } = await api.POST("/api/workspaces/{workspaceId}/projects", {
        params: { path: { workspaceId } },
        body: { name, key },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      toast.success(t("projects.created"));
      await queryClient.invalidateQueries({ queryKey: projectsQuery(workspaceId).queryKey });
      onDone();
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    create.mutate();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field
        label={t("projects.name")}
        required
        autoFocus
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          if (!keyEdited) setKey(suggestKey(e.target.value));
        }}
      />
      <Field
        label={t("projects.key")}
        required
        pattern="[A-Z][A-Z0-9]{1,9}"
        className="font-mono"
        value={key}
        onChange={(e) => {
          setKey(e.target.value.toUpperCase());
          setKeyEdited(e.target.value !== "");
        }}
      />
      {create.isError && <ErrorText>{t("common.error")}</ErrorText>}
      <SubmitButton disabled={create.isPending}>{t("projects.create")}</SubmitButton>
    </form>
  );
}

export function CreateProjectDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("projects.createTitle")}</DialogTitle>
          <DialogDescription>{t("projects.createDescription")}</DialogDescription>
        </DialogHeader>
        <CreateProjectForm workspaceId={workspaceId} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
