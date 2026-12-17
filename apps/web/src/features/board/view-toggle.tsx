import { KanbanIcon } from "@animateicons/react/lucide/kanban-icon";
import { ListIcon } from "@animateicons/react/lucide/list-icon";
import { useTranslation } from "react-i18next";
import { useIconHover } from "@/lib/use-icon-hover";
import { cn } from "@/lib/utils";
import type { AnimatedIcon } from "../shell/sidebar-item";

export type View = "board" | "list";

function ToggleButton({
  icon: Icon,
  active,
  onClick,
  children,
}: {
  icon: AnimatedIcon;
  active: boolean;
  onClick: () => void;
  children: string;
}) {
  const { ref, triggerProps } = useIconHover();
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex h-7 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
        active && "bg-background text-foreground shadow-sm",
      )}
      {...triggerProps}
    >
      <Icon ref={ref} size={14} />
      {children}
    </button>
  );
}

/** Segmented Board | List control. */
export function ViewToggle({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  const { t } = useTranslation();
  return (
    <fieldset className="inline-flex items-center gap-0.5 rounded-lg bg-muted p-0.5">
      <legend className="sr-only">{t("board.viewLabel")}</legend>
      <ToggleButton icon={KanbanIcon} active={view === "board"} onClick={() => onChange("board")}>
        {t("board.viewBoard")}
      </ToggleButton>
      <ToggleButton icon={ListIcon} active={view === "list"} onClick={() => onChange("list")}>
        {t("board.viewList")}
      </ToggleButton>
    </fieldset>
  );
}
