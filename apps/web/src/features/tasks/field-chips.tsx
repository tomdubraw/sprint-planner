import { useQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { type Field, type FieldValue, fieldsQuery } from "@/api/queries/fields";
import { cn } from "@/lib/utils";
import { parseDay } from "../backlog/sprint-date-field";

const MAX_CHIPS = 3;

/** The value as people read it; null when there is nothing to show (empty, unchecked, unknown option). */
export function formatFieldValue(
  field: Field,
  value: FieldValue | undefined,
  language: string,
  t: TFunction,
): string | null {
  const label = (id: string) => field.options.find((option) => option.id === id)?.label;
  switch (field.type) {
    case "text":
      return typeof value === "string" && value !== "" ? value : null;
    case "number":
      return typeof value === "number"
        ? new Intl.NumberFormat(language, { maximumFractionDigits: 20 }).format(value)
        : null;
    case "date":
      return typeof value === "string"
        ? (parseDay(value)?.toLocaleDateString(language, {
            day: "numeric",
            month: "short",
            year: "numeric",
          }) ?? null)
        : null;
    case "select":
      return typeof value === "string" ? (label(value) ?? null) : null;
    case "multi_select": {
      const labels = Array.isArray(value) ? value.flatMap((id) => label(id) ?? []) : [];
      return labels.length > 0 ? labels.join(", ") : null;
    }
    case "checkbox":
      return value === true ? t("fields.yes") : null;
  }
}

/**
 * The filled custom fields of a task on a board card: small « Name: value » chips, three at most, in
 * the order of the fields. A long value is cut with an ellipsis (its full text in the tooltip).
 */
export function TaskFieldChips({
  projectId,
  fieldValues,
  className,
}: {
  projectId: string;
  fieldValues: Record<string, FieldValue>;
  className?: string;
}) {
  const { t, i18n } = useTranslation();
  const fields = useQuery({
    ...fieldsQuery(projectId),
    enabled: Object.keys(fieldValues).length > 0,
  });
  const chips = (fields.data ?? [])
    .flatMap((field) => {
      const value = formatFieldValue(field, fieldValues[field.id], i18n.language, t);
      return value === null
        ? []
        : [{ id: field.id, text: t("fields.chip", { name: field.name, value }) }];
    })
    .slice(0, MAX_CHIPS);
  if (chips.length === 0) return null;
  return (
    <span className={cn("flex min-w-0 flex-wrap items-center gap-1", className)}>
      {chips.map((chip) => (
        <span
          key={chip.id}
          title={chip.text}
          className="inline-flex max-w-full min-w-0 rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground"
        >
          <span className="truncate">{chip.text}</span>
        </span>
      ))}
    </span>
  );
}
