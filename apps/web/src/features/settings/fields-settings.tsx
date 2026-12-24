import { ArrowDownIcon } from "@animateicons/react/lucide/arrow-down-icon";
import { ArrowUpIcon } from "@animateicons/react/lucide/arrow-up-icon";
import { PlusIcon } from "@animateicons/react/lucide/plus-icon";
import { Trash2Icon } from "@animateicons/react/lucide/trash-2-icon";
import { XIcon } from "@animateicons/react/lucide/x-icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorText } from "@/components/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { ApiError, api } from "../../api/client";
import { type Field, fieldsQuery, refreshFieldViews } from "../../api/queries/fields";
import { projectQuery } from "../../api/queries/projects";
import { useCan } from "../permissions/use-can";

type FieldType = Field["type"];
type OptionPatch = Array<{ id?: string; label: string }>;

const TYPES: FieldType[] = ["text", "number", "date", "select", "multi_select", "checkbox"];
const MAX_NAME = 100;
const MAX_OPTION = 100;
const MAX_OPTIONS = 100;
const MAX_FIELDS = 50;
const hasOptions = (type: FieldType) => type === "select" || type === "multi_select";

function useFailureText() {
  const { t } = useTranslation();
  return (error: unknown) =>
    error instanceof ApiError && error.status === 409 ? t("fields.nameTaken") : t("common.error");
}

function Confirm({
  open,
  title,
  description,
  confirmLabel,
  pending,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            {t("fields.cancel")}
          </Button>
          <Button variant="destructive" disabled={pending} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A removable chip of a list of options. */
function OptionChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  const { t } = useTranslation();
  const icon = useIconHover();
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-md bg-muted py-0.5 pr-0.5 pl-2 text-sm">
      <span className="truncate" title={label}>
        {label}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t("fields.removeOption", { label })}
        onClick={onRemove}
        {...icon.triggerProps}
      >
        <XIcon ref={icon.ref} size={12} />
      </Button>
    </span>
  );
}

/** The « new option » input with its add button; the parent owns the text and the adding. */
function AddOption({
  value,
  onChange,
  onSubmit,
  disabled = false,
}: {
  value: string;
  onChange: (text: string) => void;
  onSubmit: () => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const plus = useIconHover();
  return (
    <div className="flex items-center gap-2">
      <Input
        aria-label={t("fields.newOption")}
        className="h-8 min-w-0 flex-1"
        maxLength={MAX_OPTION}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onSubmit();
          }
        }}
      />
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        aria-label={t("fields.addOption")}
        disabled={disabled}
        onClick={onSubmit}
        {...plus.triggerProps}
      >
        <PlusIcon ref={plus.ref} size={16} />
      </Button>
    </div>
  );
}

function OptionRow({
  label,
  position,
  disabled,
  onRename,
  onRemove,
}: {
  label: string;
  position: number;
  disabled: boolean;
  onRename: (label: string) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useSyncedDraft(label);
  const trash = useIconHover();
  function commit() {
    const trimmed = text.trim();
    if (trimmed === "") setText(label);
    else {
      setText(trimmed);
      if (trimmed !== label) onRename(trimmed);
    }
  }
  return (
    <li className="flex items-center gap-2">
      <Input
        aria-label={t("fields.optionN", { n: position })}
        className="h-8 min-w-0 flex-1"
        maxLength={MAX_OPTION}
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="text-destructive hover:text-destructive"
        aria-label={t("fields.removeOption", { label })}
        disabled={disabled}
        onClick={onRemove}
        {...trash.triggerProps}
      >
        <Trash2Icon ref={trash.ref} size={16} />
      </Button>
    </li>
  );
}

function FieldRow({
  field,
  index,
  count,
  onChanged,
}: {
  field: Field;
  index: number;
  count: number;
  onChanged: () => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const failureText = useFailureText();
  const [name, setName] = useSyncedDraft(field.name);
  const [newOption, setNewOption] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; label: string } | null>(null);
  const up = useIconHover();
  const down = useIconHover();
  const trash = useIconHover();

  const patch = useMutation({
    mutationFn: async (body: {
      name?: string;
      required?: boolean;
      position?: number;
      options?: OptionPatch;
    }) => {
      const { response } = await api.PATCH("/api/projects/{projectId}/fields/{fieldId}", {
        params: { path: { projectId: field.projectId, fieldId: field.id } },
        body,
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onMutate: () => setError(null),
    onSuccess: onChanged,
  });
  const remove = useMutation({
    mutationFn: async () => {
      const { response } = await api.DELETE("/api/projects/{projectId}/fields/{fieldId}", {
        params: { path: { projectId: field.projectId, fieldId: field.id } },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: onChanged,
    onError: (e) => {
      setConfirmDelete(false);
      setError(failureText(e));
    },
  });

  /** Saves the whole option list; resolves to whether it was accepted. */
  async function saveOptions(options: OptionPatch): Promise<boolean> {
    if (options.length > MAX_OPTIONS) {
      setError(t("fields.tooManyOptions"));
      return false;
    }
    try {
      await patch.mutateAsync({ options });
      return true;
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 400 ? t("fields.optionError") : t("common.error"),
      );
      return false;
    }
  }
  const asPatch = (): OptionPatch => field.options.map((o) => ({ id: o.id, label: o.label }));

  function commitName() {
    const trimmed = name.trim();
    if (trimmed === "") setName(field.name);
    else {
      setName(trimmed);
      if (trimmed !== field.name)
        patch.mutate({ name: trimmed }, { onError: (e) => setError(failureText(e)) });
    }
  }
  function move(position: number) {
    patch.mutate({ position }, { onError: (e) => setError(failureText(e)) });
  }

  return (
    <li className="flex flex-col gap-2 rounded-lg border bg-card p-2 text-card-foreground">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex shrink-0 flex-col">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label={t("fields.moveUp")}
            disabled={index === 0 || patch.isPending}
            onClick={() => move(index - 1)}
            {...up.triggerProps}
          >
            <ArrowUpIcon ref={up.ref} size={16} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label={t("fields.moveDown")}
            disabled={index === count - 1 || patch.isPending}
            onClick={() => move(index + 1)}
            {...down.triggerProps}
          >
            <ArrowDownIcon ref={down.ref} size={16} />
          </Button>
        </div>
        <Input
          aria-label={t("fields.name")}
          className="min-w-40 flex-1"
          maxLength={MAX_NAME}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
        <Badge variant="secondary">{t(`fields.types.${field.type}`)}</Badge>
        <div className="flex items-center gap-2 text-sm">
          <Checkbox
            id={`${field.id}-required`}
            checked={field.required}
            onCheckedChange={(checked) =>
              patch.mutate(
                { required: checked === true },
                { onError: () => setError(t("common.error")) },
              )
            }
          />
          <Label htmlFor={`${field.id}-required`} className="font-normal">
            {t("fields.required")}
          </Label>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 text-destructive hover:text-destructive"
          aria-label={t("fields.delete")}
          onClick={() => setConfirmDelete(true)}
          {...trash.triggerProps}
        >
          <Trash2Icon ref={trash.ref} size={16} />
        </Button>
      </div>
      {hasOptions(field.type) && (
        <div className="flex flex-col gap-2 pl-8">
          <ul className="flex flex-col gap-1.5">
            {field.options.map((option, optionIndex) => (
              <OptionRow
                key={option.id}
                label={option.label}
                position={optionIndex + 1}
                disabled={patch.isPending}
                onRename={(label) =>
                  void saveOptions(
                    asPatch().map((o) => (o.id === option.id ? { id: o.id, label } : o)),
                  )
                }
                onRemove={() => setRemoving({ id: option.id, label: option.label })}
              />
            ))}
          </ul>
          <AddOption
            value={newOption}
            onChange={setNewOption}
            disabled={patch.isPending}
            onSubmit={async () => {
              const label = newOption.trim();
              if (label !== "" && (await saveOptions([...asPatch(), { label }]))) setNewOption("");
            }}
          />
        </div>
      )}
      {error && <ErrorText>{error}</ErrorText>}
      <Confirm
        open={confirmDelete}
        title={t("fields.deleteTitle")}
        description={t("fields.deleteDescription")}
        confirmLabel={t("fields.deleteConfirm")}
        pending={remove.isPending}
        onConfirm={() => remove.mutate()}
        onCancel={() => setConfirmDelete(false)}
      />
      <Confirm
        open={removing !== null}
        title={t("fields.removeOptionTitle")}
        description={t("fields.removeOptionDescription")}
        confirmLabel={t("fields.removeOptionConfirm")}
        pending={patch.isPending}
        onConfirm={async () => {
          const id = removing?.id;
          await saveOptions(asPatch().filter((o) => o.id !== id));
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
      />
    </li>
  );
}

function CreateField({
  projectId,
  count,
  onCreated,
}: {
  projectId: string;
  count: number;
  onCreated: () => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const failureText = useFailureText();
  const [name, setName] = useState("");
  const [type, setType] = useState<FieldType>("text");
  const [required, setRequired] = useState(false);
  const [options, setOptions] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: async (list: string[]) => {
      const { response } = await api.POST("/api/projects/{projectId}/fields", {
        params: { path: { projectId } },
        body: { name: name.trim(), type, options: hasOptions(type) ? list : [], required },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onMutate: () => setError(null),
    onSuccess: async () => {
      setName("");
      setType("text");
      setRequired(false);
      setOptions([]);
      setDraft("");
      await onCreated();
    },
    onError: (e) => setError(failureText(e)),
  });

  /** The options plus the typed text; null (with the reason shown) when it cannot be added. */
  function withDraft(): string[] | null {
    const label = draft.trim();
    if (label === "") return options;
    if (options.some((o) => o.toLowerCase() === label.toLowerCase())) {
      setError(t("fields.optionDuplicate"));
      return null;
    }
    if (options.length >= MAX_OPTIONS) {
      setError(t("fields.tooManyOptions"));
      return null;
    }
    return [...options, label];
  }
  function addOption() {
    const next = withDraft();
    if (next === null) return;
    setError(null);
    setOptions(next);
    setDraft("");
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim() === "") return;
    if (count >= MAX_FIELDS) {
      setError(t("fields.tooManyFields"));
      return;
    }
    const list = hasOptions(type) ? withDraft() : [];
    if (list !== null) create.mutate(list);
  }

  return (
    <form
      aria-label={t("fields.add")}
      onSubmit={submit}
      className="flex flex-col gap-3 rounded-lg border p-3"
    >
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-40 flex-1 flex-col gap-1.5">
          <Label htmlFor="new-field-name">{t("fields.newName")}</Label>
          <Input
            id="new-field-name"
            maxLength={MAX_NAME}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <Select value={type} onValueChange={(next) => setType(next as FieldType)}>
          <SelectTrigger aria-label={t("fields.type")} className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TYPES.map((candidate) => (
              <SelectItem key={candidate} value={candidate}>
                {t(`fields.types.${candidate}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex h-9 items-center gap-2 text-sm">
          <Checkbox
            id="new-field-required"
            checked={required}
            onCheckedChange={(checked) => setRequired(checked === true)}
          />
          <Label htmlFor="new-field-required" className="font-normal">
            {t("fields.newRequired")}
          </Label>
        </div>
      </div>
      {hasOptions(type) && (
        <div className="flex flex-col gap-2">
          {options.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {options.map((label) => (
                <li key={label} className="max-w-full min-w-0">
                  <OptionChip
                    label={label}
                    onRemove={() => setOptions(options.filter((o) => o !== label))}
                  />
                </li>
              ))}
            </ul>
          )}
          <AddOption value={draft} onChange={setDraft} onSubmit={addOption} />
        </div>
      )}
      {error && <ErrorText>{error}</ErrorText>}
      <Button type="submit" className="self-start" disabled={create.isPending}>
        {t("fields.add")}
      </Button>
    </form>
  );
}

/**
 * Project settings, « Custom fields ». Shown with `project.update` only (the settings page is gated
 * the same way): nothing of it is read-only.
 */
export function FieldsSettings({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const project = useQuery(projectQuery(projectId));
  const can = useCan(project.data?.workspaceId ?? "");
  const fields = useQuery(fieldsQuery(projectId));
  if (!can("project.update")) return null;
  const ordered = [...(fields.data ?? [])].sort((a, b) => a.position - b.position);
  const refresh = () => refreshFieldViews(client, projectId);

  return (
    <section
      aria-labelledby="fields-settings-title"
      className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-8"
    >
      <h2 id="fields-settings-title" className="text-lg font-semibold">
        {t("fields.title")}
      </h2>
      {fields.isPending && <p>{t("common.loading")}</p>}
      {fields.isLoadingError && <ErrorText>{t("fields.loadError")}</ErrorText>}
      {fields.isSuccess && ordered.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("fields.empty")}</p>
      )}
      <ul className="flex flex-col gap-2">
        {ordered.map((field, index) => (
          <FieldRow
            key={field.id}
            field={field}
            index={index}
            count={ordered.length}
            onChanged={refresh}
          />
        ))}
      </ul>
      <CreateField projectId={projectId} count={ordered.length} onCreated={refresh} />
    </section>
  );
}
