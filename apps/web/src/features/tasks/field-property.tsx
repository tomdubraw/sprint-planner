import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "@/api/client";
import { activityQuery } from "@/api/queries/activity";
import { type TaskDetail, taskQuery } from "@/api/queries/board";
import type { Field, FieldValue } from "@/api/queries/fields";
import { ErrorText } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useSyncedDraft } from "@/lib/use-synced-draft";
import { useCan } from "../permissions/use-can";
import { FIELD_ATTR } from "./field-attr";
import { formatFieldValue } from "./field-chips";
import { TaskDateProperty } from "./task-date-property";

const NO_VALUE = "__none__";
const MAX_TEXT = 2000;
const NUMBER = /^[+-]?(\d+[.,]?\d*|[.,]\d+)(e[+-]?\d+)?$/i;

/** A decimal comma is accepted; anything else that is not a plain number is null. */
export function parseNumber(text: string): number | null {
  const number = NUMBER.test(text) ? Number(text.replace(",", ".")) : Number.NaN;
  return Number.isFinite(number) ? number : null;
}

/** What an editor reports: a value to save (`null` clears it) or a refusal to show. */
type Editor = {
  field: Field;
  value: FieldValue | undefined;
  disabled: boolean;
  busy: boolean;
  onSave: (value: FieldValue | null) => void;
  onReject: (message: string) => void;
};

/** The label of a property row; a long unbroken name wraps inside its column. */
function FieldLabel({ id, children }: { id: string; children: string }) {
  return (
    <span
      id={id}
      title={children}
      className="min-w-0 w-24 shrink-0 pt-1.5 text-sm text-muted-foreground [overflow-wrap:anywhere]"
    >
      {children}
    </span>
  );
}

function decimalSeparator(language: string): string {
  return (
    new Intl.NumberFormat(language).formatToParts(1.5).find((p) => p.type === "decimal")?.value ??
    "."
  );
}

/** Text and number: a draft saved on blur or Enter; Escape puts the saved value back. */
function TextEditor({
  field,
  value,
  disabled,
  onSave,
  onReject,
  labelId,
}: Editor & { labelId: string }) {
  const { t, i18n } = useTranslation();
  const isNumber = field.type === "number";
  // A number takes the decimal separator of the language (3,5 in French) and nothing else, so it parses back exactly.
  const saved =
    value === undefined
      ? ""
      : isNumber
        ? String(value).replace(".", decimalSeparator(i18n.language))
        : String(value);
  const [draft, setDraft] = useSyncedDraft(saved);
  const cancelled = useRef(false);

  function commit() {
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    const text = draft.trim();
    if (text === "") {
      if (value === undefined) return;
      if (field.required) {
        setDraft(saved);
        onReject(t("fields.cannotClear"));
      } else {
        setDraft("");
        onSave(null);
      }
      return;
    }
    if (!isNumber) {
      setDraft(text);
      if (text !== saved) onSave(text);
      return;
    }
    // What is not a number is refused, not read as « empty ».
    const number = parseNumber(text);
    if (number === null) onReject(t("fields.invalidNumber"));
    else {
      setDraft(String(number).replace(".", decimalSeparator(i18n.language)));
      if (number !== value) onSave(number);
    }
  }
  function key(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") e.currentTarget.blur();
    else if (e.key === "Escape") {
      cancelled.current = true;
      setDraft(saved);
      e.currentTarget.blur();
    }
  }
  return (
    <Input
      {...{ [FIELD_ATTR]: "" }}
      aria-labelledby={labelId}
      aria-invalid={field.required && value === undefined}
      type="text"
      inputMode={isNumber ? "decimal" : undefined}
      maxLength={isNumber ? undefined : MAX_TEXT}
      className="h-8 min-w-0 flex-1"
      value={draft}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={key}
      onBlur={commit}
    />
  );
}

/** Select and multi-select: a menu of the options; each pick saves at once. */
function ListEditor({
  field,
  value,
  disabled,
  busy,
  onSave,
  labelId,
}: Editor & { labelId: string }) {
  const { t, i18n } = useTranslation();
  const valueId = useId();
  const text = formatFieldValue(field, value, i18n.language, t);
  const multiple = field.type === "multi_select";
  const selected = Array.isArray(value) ? value : [];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          aria-labelledby={`${labelId} ${valueId}`}
          className="min-w-0 flex-1 justify-start font-normal disabled:opacity-100"
        >
          <span
            id={valueId}
            className={text === null ? "truncate text-muted-foreground" : "truncate"}
          >
            {text ?? t("fields.emptyValue")}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-72 max-w-64">
        {multiple ? (
          field.options.map((option) => {
            const checked = selected.includes(option.id);
            return (
              <DropdownMenuCheckboxItem
                key={option.id}
                checked={checked}
                // A required field keeps at least one option, and a pick in flight is not raced.
                disabled={busy || (field.required && checked && selected.length === 1)}
                // Several picks in a row: the menu stays open.
                onSelect={(e) => e.preventDefault()}
                onCheckedChange={(on) => {
                  const next = field.options
                    .filter((o) => (o.id === option.id ? on : selected.includes(o.id)))
                    .map((o) => o.id);
                  onSave(next.length > 0 ? next : null);
                }}
              >
                <span className="truncate">{option.label}</span>
              </DropdownMenuCheckboxItem>
            );
          })
        ) : (
          <DropdownMenuRadioGroup
            value={typeof value === "string" ? value : NO_VALUE}
            onValueChange={(next) => {
              if (next === NO_VALUE) {
                if (value !== undefined) onSave(null);
              } else if (next !== value) onSave(next);
            }}
          >
            {!field.required && (
              <DropdownMenuRadioItem value={NO_VALUE}>{t("fields.noValue")}</DropdownMenuRadioItem>
            )}
            {field.options.map((option) => (
              <DropdownMenuRadioItem key={option.id} value={option.id}>
                <span className="truncate">{option.label}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * One custom field of a task, in the properties column of the panel: the editor of its type, a flag
 * when a required field is empty, and the refusal of the API (the input is kept so it can be fixed).
 */
export function FieldProperty({
  field,
  value,
  task,
  workspaceId,
}: {
  field: Field;
  value: FieldValue | undefined;
  task: Pick<TaskDetail, "id" | "projectId" | "authorId">;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const can = useCan(workspaceId);
  const labelId = useId();
  const [error, setError] = useState<string | null>(null);
  const disabled = !can("task.update", { authorId: task.authorId });

  const save = useMutation({
    mutationFn: async (next: FieldValue | null) => {
      const { response } = await api.PUT("/api/tasks/{taskId}/fields/{fieldId}", {
        params: { path: { taskId: task.id, fieldId: field.id } },
        body: { value: next },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onMutate: () => setError(null),
    onError: (e) =>
      setError(
        e instanceof ApiError && e.status === 400
          ? t("fields.invalidValue")
          : t("fields.saveError"),
      ),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ["projects", task.projectId] }),
        client.invalidateQueries({ queryKey: taskQuery(task.id).queryKey, exact: true }),
        client.invalidateQueries({ queryKey: activityQuery(task.id).queryKey }),
      ]),
  });
  const editor: Editor & { labelId: string } = {
    field,
    value,
    disabled,
    busy: save.isPending,
    labelId,
    onSave: (next) => save.mutate(next),
    onReject: setError,
  };

  let control: ReactNode = null;
  switch (field.type) {
    case "text":
    case "number":
      control = <TextEditor {...editor} />;
      break;
    case "select":
    case "multi_select":
      control = <ListEditor {...editor} />;
      break;
    case "checkbox":
      control = (
        <span className="flex h-8 items-center px-2">
          <Checkbox
            aria-labelledby={labelId}
            checked={save.isPending ? save.variables === true : value === true}
            disabled={disabled}
            // One request at a time: a click while a save is in flight is ignored.
            onCheckedChange={(checked) => !save.isPending && save.mutate(checked === true)}
          />
        </span>
      );
      break;
    case "date":
      break;
  }

  return (
    <div className="flex flex-col gap-1">
      {field.type === "date" ? (
        <TaskDateProperty
          label={field.name}
          value={typeof value === "string" ? value : null}
          disabled={disabled}
          clearable={!field.required}
          onChange={(next) => save.mutate(next)}
        />
      ) : (
        <div className="flex min-h-8 items-start gap-2">
          <FieldLabel id={labelId}>{field.name}</FieldLabel>
          {control}
        </div>
      )}
      {field.required && value === undefined && (
        <span className="text-xs text-destructive">{t("fields.required")}</span>
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  );
}
