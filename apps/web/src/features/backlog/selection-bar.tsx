import { XIcon } from "@animateicons/react/lucide/x-icon";
import { ChevronUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useIconHover } from "@/lib/use-icon-hover";

/** Floating bar shown while tasks are checked: « N sélectionnées · Déplacer vers ▾ · ✕ ». */
export function SelectionBar({
  count,
  sprints,
  pending,
  onMove,
  onClear,
}: {
  count: number;
  /** Open sprints that can receive the tasks. */
  sprints: { id: string; name: string }[];
  pending: boolean;
  /** `null` moves to the backlog. */
  onMove: (sprintId: string | null) => void;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  const { ref, triggerProps } = useIconHover();
  return (
    <div className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-lg border bg-popover px-3 py-2 text-popover-foreground shadow-lg">
      <span className="text-sm font-medium">{t("backlog.selected", { count })}</span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" size="sm" disabled={pending}>
            {t("backlog.moveTo")}
            <ChevronUp />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" side="top">
          {sprints.map((sprint) => (
            <DropdownMenuItem key={sprint.id} onSelect={() => onMove(sprint.id)}>
              {sprint.name}
            </DropdownMenuItem>
          ))}
          {sprints.length > 0 && <DropdownMenuSeparator />}
          <DropdownMenuItem onSelect={() => onMove(null)}>
            {t("backlog.moveToBacklog")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={t("backlog.clearSelection")}
        onClick={onClear}
        {...triggerProps}
      >
        <XIcon ref={ref} size={16} />
      </Button>
    </div>
  );
}
