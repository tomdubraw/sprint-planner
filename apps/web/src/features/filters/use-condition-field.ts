import { useQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { backlogQuery } from "@/api/queries/backlog";
import { type Field, fieldsQuery } from "@/api/queries/fields";
import { labelsQuery } from "@/api/queries/labels";
import { membersQuery } from "@/api/queries/members";
import { columnsQuery } from "@/api/queries/projects";
import { PRIORITIES } from "@/components/task/priority-icon";
import { parseDay } from "../backlog/sprint-date-field";
import { memberLabel } from "../members/member-label";
import { type Condition, customFieldKey, PERIOD_SEPARATOR } from "./match";

type Option = { id: string; label: string };

/** What a condition needs to be shown and edited. */
export type ConditionField = {
  /** Null once a custom field is deleted, « … » while that is not known. */
  name: string | null;
  kind: "list" | "date" | "text" | "number";
  /** Undefined while they load; empty for a text or a number. */
  options: Option[] | undefined;
  failed: boolean;
  /** How « no value » reads; null for a field that always has one. */
  emptyLabel: string | null;
};

/** The project's filterable fields, built-in ones first. */
export function filterFields(t: TFunction, fields: Field[]): Option[] {
  return [
    { id: "status", label: t("task.status") },
    { id: "assignee", label: t("task.assignee") },
    { id: "priority", label: t("task.priorityLabel") },
    { id: "label", label: t("task.labels") },
    { id: "sprint", label: t("task.sprint") },
    { id: "startDate", label: t("task.startDate") },
    { id: "dueDate", label: t("task.dueDate") },
    ...fields.map((field) => ({ id: customFieldKey(field.id), label: field.name })),
  ];
}

/** Reads only the list the condition's field needs. */
export function useConditionField(
  { field, values }: Condition,
  projectId: string,
  workspaceId: string,
): ConditionField {
  const { t } = useTranslation();
  const columns = useQuery({ ...columnsQuery(projectId), enabled: field === "status" });
  const members = useQuery({ ...membersQuery(workspaceId), enabled: field === "assignee" });
  const labels = useQuery({ ...labelsQuery(workspaceId), enabled: field === "label" });
  const backlog = useQuery({ ...backlogQuery(projectId), enabled: field === "sprint" });
  const fields = useQuery(fieldsQuery(projectId));

  const name =
    filterFields(t, fields.data ?? []).find((f) => f.id === field)?.label ??
    (fields.data ? null : "…");
  const named = (item: { id: string; name: string }) => ({ id: item.id, label: item.name });
  const base = { name, kind: "list", failed: false, emptyLabel: null } as const;
  switch (field) {
    case "status":
      return { ...base, options: columns.data?.map(named), failed: columns.isLoadingError };
    case "assignee":
      return {
        ...base,
        options: members.data?.map((m) => ({
          id: m.userId,
          label: memberLabel(t, m.name, m.disabled),
        })),
        failed: members.isLoadingError,
        emptyLabel: t("task.unassigned"),
      };
    case "priority":
      return {
        ...base,
        options: PRIORITIES.map((id) => ({ id, label: t(`task.priority.${id}`) })),
      };
    case "label":
      return {
        ...base,
        options: labels.data?.map(named),
        failed: labels.isLoadingError,
        emptyLabel: t("task.noLabels"),
      };
    case "sprint":
      return {
        ...base,
        // A sprint closed since it was chosen keeps its name; the other closed ones are not offered.
        options: backlog.data && [
          ...backlog.data.sprints.map(named),
          ...backlog.data.closedSprints.filter((s) => values.includes(s.id)).map(named),
        ],
        failed: backlog.isLoadingError,
        emptyLabel: t("task.inBacklog"),
      };
  }
  const custom = fields.data?.find((f) => customFieldKey(f.id) === field);
  if (field === "startDate" || field === "dueDate" || custom?.type === "date")
    return {
      ...base,
      kind: "date",
      options: ["overdue", "today", "next7"].map((id) => ({ id, label: t(`filters.${id}`) })),
      emptyLabel: t("task.noDate"),
    };
  if (custom?.type === "checkbox")
    return {
      ...base,
      options: [
        { id: "true", label: t("fields.yes") },
        { id: "false", label: t("fields.no") },
      ],
    };
  return {
    ...base,
    kind: custom?.type === "text" || custom?.type === "number" ? custom.type : "list",
    options: custom?.options,
    failed: fields.isLoadingError,
    emptyLabel: t("fields.noValue"),
  };
}

/** A value as people read it. */
export function valueLabel(
  { kind, options }: ConditionField,
  value: string,
  language: string,
  t: TFunction,
): string {
  if (kind === "text") return value;
  if (kind === "number")
    return new Intl.NumberFormat(language, { maximumFractionDigits: 20 }).format(Number(value));
  if (kind === "date" && value.includes(PERIOD_SEPARATOR)) {
    const days = [...new Set(value.split(PERIOD_SEPARATOR))].map((day) =>
      parseDay(day)?.toLocaleDateString(language, {
        day: "numeric",
        month: "short",
        year: "numeric",
      }),
    );
    return days.join(" – ");
  }
  if (!options) return "…";
  return options.find((option) => option.id === value)?.label ?? t("filters.deletedValue");
}
