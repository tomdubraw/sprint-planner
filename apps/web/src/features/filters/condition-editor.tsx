import { PlusIcon } from "@animateicons/react/lucide/plus-icon";
import { type FormEvent, useId, useState } from "react";
import { enUS, fr } from "react-day-picker/locale";
import { useTranslation } from "react-i18next";
import { ErrorText } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { normalizeText } from "@/lib/normalize-text";
import { useIconHover } from "@/lib/use-icon-hover";
import { cn } from "@/lib/utils";
import { isoDay, parseDay } from "../backlog/sprint-date-field";
import { parseNumber } from "../tasks/field-property";
import { type Condition, PERIOD_SEPARATOR, withValue } from "./match";
import { type ConditionField, valueLabel } from "./use-condition-field";

// The bounds of the saved filters API.
const MAX_VALUES = 50;
export const MAX_VALUE_LENGTH = 200;
/** Above this many values a search field helps. */
const SEARCH_FROM = 8;

/** The wording of an operator: a text is contained, the rest is or is not. */
export function operatorKey(op: Condition["op"], kind: ConditionField["kind"]): string {
  if (kind === "text") return op === "is" ? "filters.contains" : "filters.containsNot";
  return `filters.${op}`;
}

function ValueCheckbox({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-2 rounded-sm px-1 hover:bg-accent">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(on) => onChange(on === true)}
      />
      <Label htmlFor={id} title={label} className="min-w-0 flex-1 py-1.5 font-normal">
        <span className="truncate">{label}</span>
      </Label>
    </div>
  );
}

/** Texts or numbers: what is being typed already filters; Enter keeps it and starts another one. */
function TypedValues({
  field,
  values,
  onChange,
}: {
  field: ConditionField;
  values: string[];
  onChange: (values: string[]) => void;
}) {
  const { t, i18n } = useTranslation();
  const plus = useIconHover();
  const [kept, setKept] = useState(values);
  const [draft, setDraft] = useState("");
  /** The value of a text being typed; null when it is not a number and should be one. */
  function read(text: string): string | null {
    const trimmed = text.trim();
    if (field.kind === "text" || trimmed === "") return trimmed;
    return parseNumber(trimmed)?.toString() ?? null;
  }
  const invalid = read(draft) === null;

  function update(nextKept: string[], text: string) {
    setKept(nextKept);
    setDraft(text);
    const value = read(text);
    onChange(value ? [...new Set([...nextKept, value])] : nextKept);
  }
  function keep(event: FormEvent) {
    event.preventDefault();
    // The draft is already the last of the values.
    if (!invalid) update(values, "");
  }
  return (
    <div className="flex flex-col gap-1">
      <form onSubmit={keep} className="flex gap-1">
        <Input
          aria-label={t("filters.value")}
          aria-invalid={invalid}
          inputMode={field.kind === "number" ? "decimal" : undefined}
          maxLength={MAX_VALUE_LENGTH}
          className="h-8"
          value={draft}
          disabled={kept.length >= MAX_VALUES}
          onChange={(event) => update(kept, event.target.value)}
        />
        <Button
          type="submit"
          variant="outline"
          size="icon-sm"
          aria-label={t("filters.addValue")}
          disabled={invalid || draft.trim() === ""}
          {...plus.triggerProps}
        >
          <PlusIcon ref={plus.ref} size={14} />
        </Button>
      </form>
      {invalid && <ErrorText>{t("fields.invalidNumber")}</ErrorText>}
      {kept.map((value) => (
        <ValueCheckbox
          key={value}
          label={valueLabel(field, value, i18n.language, t)}
          checked
          onChange={() =>
            update(
              kept.filter((v) => v !== value),
              draft,
            )
          }
        />
      ))}
    </div>
  );
}

/** One period, replaced by each pick: the first day alone, then up to the second one. */
function PeriodCalendar({
  values,
  onChange,
}: {
  values: string[];
  onChange: (values: string[]) => void;
}) {
  const { t, i18n } = useTranslation();
  const period = values.find((value) => value.includes(PERIOD_SEPARATOR));
  const [from, to] = (period?.split(PERIOD_SEPARATOR) ?? []).map(parseDay);
  return (
    <fieldset className="border-t pt-2">
      <legend className="sr-only">{t("filters.period")}</legend>
      <Calendar
        mode="range"
        className="p-0"
        selected={from && { from, to }}
        defaultMonth={from}
        locale={i18n.language.startsWith("fr") ? fr : enUS}
        onSelect={(range) => {
          const others = values.filter((value) => value !== period);
          if (!range?.from) return onChange(others);
          const days = [range.from, range.to ?? range.from].map(isoDay);
          onChange([...others, days.join(PERIOD_SEPARATOR)]);
        }}
      />
    </fieldset>
  );
}

/** The operator and the values of one condition; every change filters at once. */
export function ConditionEditor({
  condition,
  field,
  onChange,
}: {
  condition: Condition;
  field: ConditionField;
  onChange: (condition: Condition) => void;
}) {
  const { t, i18n } = useTranslation();
  const [search, setSearch] = useState("");
  const { op, values } = condition;
  const typed = field.kind === "text" || field.kind === "number";
  const known = field.options ?? [];
  const options = typed
    ? []
    : [
        ...known,
        // A deleted value stays listed, so it can be taken out.
        ...values
          .filter(
            (value) =>
              field.options &&
              !(field.kind === "date" && value.includes(PERIOD_SEPARATOR)) &&
              !known.some((option) => option.id === value),
          )
          .map((id) => ({ id, label: valueLabel(field, id, i18n.language, t) })),
      ];
  const searchable = options.length > SEARCH_FROM;
  const shown = searchable
    ? options.filter((option) => normalizeText(option.label).includes(normalizeText(search.trim())))
    : options;
  const setValues = (next: string[]) => onChange({ ...condition, values: next });
  return (
    <div className="flex flex-col gap-2">
      <fieldset className="inline-flex items-center gap-0.5 self-start rounded-lg bg-muted p-0.5">
        <legend className="sr-only">{t("filters.operator")}</legend>
        {(["is", "isNot"] as const).map((value) => (
          <Button
            key={value}
            type="button"
            variant="ghost"
            size="sm"
            // The field list that had the focus is gone.
            autoFocus={value === "is"}
            aria-pressed={op === value}
            onClick={() => onChange({ ...condition, op: value })}
            className={cn(
              "h-7 text-muted-foreground",
              op === value && "bg-background text-foreground shadow-sm",
            )}
          >
            {t(operatorKey(value, field.kind))}
          </Button>
        ))}
      </fieldset>
      {typed && <TypedValues field={field} values={values} onChange={setValues} />}
      {searchable && (
        <Input
          type="search"
          aria-label={t("filters.valueSearch")}
          placeholder={t("filters.valueSearch")}
          className="h-8"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      )}
      {field.failed && <ErrorText>{t("common.error")}</ErrorText>}
      {!typed && !field.options && !field.failed && (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      )}
      <div className="flex max-h-60 flex-col overflow-y-auto">
        {field.emptyLabel !== null && (
          <ValueCheckbox
            label={field.emptyLabel}
            checked={condition.empty === true}
            onChange={(on) => onChange(withValue(condition, null, on))}
          />
        )}
        {shown.map((option) => {
          const checked = values.includes(option.id);
          return (
            <ValueCheckbox
              key={option.id}
              label={option.label}
              checked={checked}
              disabled={!checked && values.length >= MAX_VALUES}
              onChange={(on) => onChange(withValue(condition, option.id, on))}
            />
          );
        })}
      </div>
      {field.kind === "date" && <PeriodCalendar values={values} onChange={setValues} />}
    </div>
  );
}
