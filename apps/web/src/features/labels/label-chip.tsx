import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { type Label, labelsQuery } from "@/api/queries/labels";
import { cn } from "@/lib/utils";
import { labelColorClass } from "./label-colors";

export function LabelChip({
  label,
  className,
}: {
  label: Pick<Label, "name" | "color">;
  className?: string;
}) {
  return (
    <span
      title={label.name}
      className={cn(
        "inline-flex max-w-32 min-w-0 items-center rounded-full px-2 py-0.5 text-xs font-medium",
        labelColorClass(label.color),
        className,
      )}
    >
      <span className="truncate">{label.name}</span>
    </span>
  );
}

const MAX_CHIPS = 3;

/**
 * The labels of a task on a board card or a backlog row: three chips, then « +N » (the hidden
 * names in its tooltip and for screen readers). `className` sizes the wrapper: a card lets the
 * chips wrap, a row caps their width so the title keeps its room.
 */
export function TaskLabelChips({
  workspaceId,
  labelIds,
  className,
}: {
  workspaceId: string;
  labelIds: string[];
  className?: string;
}) {
  const { t } = useTranslation();
  const labels = useQuery({
    ...labelsQuery(workspaceId),
    enabled: workspaceId !== "" && labelIds.length > 0,
  });
  // Ids the list does not know yet (just created or deleted) are skipped, never shown raw.
  const known = labelIds
    .map((id) => labels.data?.find((label) => label.id === id))
    .filter((label): label is Label => label !== undefined);
  if (known.length === 0) return null;
  const hidden = known.slice(MAX_CHIPS);
  const names = hidden.map((label) => label.name).join(", ");
  return (
    <span className={cn("flex min-w-0 items-center gap-1", className)}>
      {known.slice(0, MAX_CHIPS).map((label) => (
        <LabelChip key={label.id} label={label} />
      ))}
      {hidden.length > 0 && (
        <span title={names} className="shrink-0 text-xs text-muted-foreground">
          <span aria-hidden>+{hidden.length}</span>
          <span className="sr-only">{t("labels.more", { names })}</span>
        </span>
      )}
    </span>
  );
}
