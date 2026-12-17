import { CalendarDaysIcon } from "@animateicons/react/lucide/calendar-days-icon";
import { XIcon } from "@animateicons/react/lucide/x-icon";
import { useId, useState } from "react";
import { enUS, fr } from "react-day-picker/locale";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useIconHover } from "@/lib/use-icon-hover";
import { isoDay, parseDay } from "../backlog/sprint-date-field";

/** A task date property: calendar popover, "No date" when empty, clear button. Values are `YYYY-MM-DD`. */
export function TaskDateProperty({
  label,
  value,
  disabled,
  clearable = true,
  onChange,
}: {
  label: string;
  value: string | null;
  disabled: boolean;
  /** False for a required field: the date can be replaced, not removed. */
  clearable?: boolean;
  onChange: (value: string | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState(false);
  const selected = value ? parseDay(value) : undefined;
  const picker = useIconHover();
  const clear = useIconHover();
  return (
    <div className="flex min-h-8 items-center gap-2">
      <span
        id={`${id}-label`}
        className="min-w-0 w-24 shrink-0 text-sm text-muted-foreground [overflow-wrap:anywhere]"
      >
        {label}
      </span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            aria-labelledby={`${id}-label ${id}-value`}
            className="min-w-0 justify-start font-normal disabled:opacity-100"
            {...picker.triggerProps}
          >
            <CalendarDaysIcon ref={picker.ref} size={16} />
            <span id={`${id}-value`} className={selected ? undefined : "text-muted-foreground"}>
              {selected
                ? selected.toLocaleDateString(i18n.language, {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })
                : t("task.noDate")}
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <Calendar
            mode="single"
            selected={selected}
            defaultMonth={selected}
            locale={i18n.language.startsWith("fr") ? fr : enUS}
            onSelect={(date) => {
              // Clicking the selected day deselects it: just close, the clear button removes a date.
              if (date) onChange(isoDay(date));
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
      {selected && !disabled && clearable && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={`${t("task.clearDate")} (${label})`}
          onClick={() => onChange(null)}
          {...clear.triggerProps}
        >
          <XIcon ref={clear.ref} size={12} />
        </Button>
      )}
    </div>
  );
}
