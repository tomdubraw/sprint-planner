import { ChevronDown, ChevronsUp, ChevronUp, Equal, Minus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

export const PRIORITIES = ["none", "low", "medium", "high", "urgent"] as const;
export type Priority = (typeof PRIORITIES)[number];

const ICONS = {
  none: { Icon: Minus, className: "text-muted-foreground" },
  low: { Icon: ChevronDown, className: "text-sky-500" },
  medium: { Icon: Equal, className: "text-amber-500" },
  high: { Icon: ChevronUp, className: "text-orange-500" },
  urgent: { Icon: ChevronsUp, className: "text-red-500" },
} as const;

export function PriorityIcon({ priority, className }: { priority: Priority; className?: string }) {
  const { t } = useTranslation();
  const { Icon, className: color } = ICONS[priority];
  return (
    <Icon
      role="img"
      aria-label={t(`task.priority.${priority}`)}
      className={cn("size-4 shrink-0", color, className)}
    />
  );
}
