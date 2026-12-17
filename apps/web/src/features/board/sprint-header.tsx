import { useTranslation } from "react-i18next";
import type { BoardData } from "@/api/queries/board";
import { Button } from "@/components/ui/button";
import { daysLeft, daysOverdue, formatSprintRange } from "@/lib/format-date";

type Sprint = NonNullable<BoardData["sprint"]>;

/** Active sprint summary above the board: name, dates, time left, and « close sprint ». */
export function SprintHeader({
  sprint,
  canClose,
  closeReady,
  onClose,
}: {
  sprint: Sprint;
  canClose: boolean;
  /** The planned sprints (close destinations) are loaded. */
  closeReady: boolean;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const range = formatSprintRange(sprint.startDate, sprint.endDate, i18n.language);
  const overdue = daysOverdue(sprint.endDate);
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <h2 className="text-base font-semibold">{sprint.name}</h2>
          {range && <span className="text-sm text-muted-foreground">{range}</span>}
          {sprint.endDate &&
            (overdue > 0 ? (
              <span className="text-sm font-medium text-destructive">
                {t("board.overdue", { count: overdue })}
              </span>
            ) : (
              <span className="text-sm text-muted-foreground">
                {t("board.daysLeft", { count: daysLeft(sprint.endDate) })}
              </span>
            ))}
        </div>
        {sprint.goal && <p className="text-sm text-muted-foreground">« {sprint.goal} »</p>}
      </div>
      {canClose && (
        <Button type="button" variant="outline" size="sm" disabled={!closeReady} onClick={onClose}>
          {t("backlog.close")}
        </Button>
      )}
    </header>
  );
}
