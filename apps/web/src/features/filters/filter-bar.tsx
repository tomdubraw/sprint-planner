import { FilterIcon } from "@animateicons/react/lucide/filter-icon";
import { XIcon } from "@animateicons/react/lucide/x-icon";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { fieldsQuery } from "@/api/queries/fields";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { normalizeText } from "@/lib/normalize-text";
import { useIconHover } from "@/lib/use-icon-hover";
import { ConditionEditor, operatorKey } from "./condition-editor";
import { useTaskFilter } from "./filter-context";
import { type Condition, isBlank, withoutBlanks } from "./match";
import { SavedFilters } from "./saved-filters";
import { filterFields, useConditionField, valueLabel } from "./use-condition-field";

/** The bound of the saved filters API. */
const MAX_CONDITIONS = 20;

type Scope = { projectId: string; workspaceId: string };
type ConditionProps = Scope & {
  condition: Condition;
  onChange: (condition: Condition) => void;
};

const contentClass = "max-h-(--radix-popover-content-available-height) overflow-y-auto p-3";

/** The editor of a condition just added, in the popover its field was picked in. */
function NewCondition({ condition, projectId, workspaceId, onChange }: ConditionProps) {
  const field = useConditionField(condition, projectId, workspaceId);
  return <ConditionEditor condition={condition} field={field} onChange={onChange} />;
}

/** « Status is To do, Doing »: opens its editor, or goes away. */
function ConditionChip({
  condition,
  projectId,
  workspaceId,
  onChange,
  onClose,
  onRemove,
}: ConditionProps & { onClose: () => void; onRemove: () => void }) {
  const { t, i18n } = useTranslation();
  const field = useConditionField(condition, projectId, workspaceId);
  const [open, setOpen] = useState(false);
  const remove = useIconHover();
  const name = field.name ?? t("filters.deletedValue");
  const values = [
    ...(condition.empty && field.emptyLabel !== null ? [field.emptyLabel] : []),
    ...condition.values.map((value) => valueLabel(field, value, i18n.language, t)),
  ].join(", ");
  const text = `${name} ${t(operatorKey(condition.op, field.kind))} ${values || "…"}`;
  const textClass = "min-w-0 truncate rounded-l-full py-1 pl-3";
  return (
    <li className="inline-flex max-w-full min-w-0 items-center rounded-full border bg-card text-xs text-card-foreground">
      {field.name === null ? (
        <span className={textClass}>{name}</span>
      ) : (
        <Popover
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            if (!next) onClose();
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              title={text}
              className={`${textClass} outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring`}
            >
              {text}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" aria-label={name} className={contentClass}>
            <ConditionEditor condition={condition} field={field} onChange={onChange} />
          </PopoverContent>
        </Popover>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        className="rounded-full"
        aria-label={t("filters.remove", { name: field.name === null ? name : text })}
        onClick={onRemove}
        {...remove.triggerProps}
      >
        <XIcon ref={remove.ref} size={12} />
      </Button>
    </li>
  );
}

/** Above the tasks of a view: add a condition, saved filters, and one chip per condition. */
export function FilterBar({ projectId, workspaceId }: Scope) {
  const { t } = useTranslation();
  const [filter, setFilter] = useTaskFilter();
  const { conditions } = filter;
  const fields = useQuery(fieldsQuery(projectId));
  const choices = filterFields(t, fields.data ?? []);
  const icon = useIconHover();
  const addButton = useRef<HTMLButtonElement>(null);
  const [adding, setAdding] = useState(false);
  /** The condition being written in the « Filter » popover; null while its field is picked. */
  const [added, setAdded] = useState<number | null>(null);
  const addedCondition = added === null ? undefined : conditions[added];

  const setConditions = (next: Condition[]) => setFilter({ ...filter, conditions: next });
  const change = (index: number) => (condition: Condition) =>
    setConditions(conditions.map((c, i) => (i === index ? condition : c)));

  function pick(field: string) {
    // The avatars already drive « Assignee is »: one condition, not two.
    const existing =
      field === "assignee"
        ? conditions.findIndex((c) => c.field === "assignee" && c.op === "is")
        : -1;
    if (existing === -1) setConditions([...conditions, { field, op: "is", values: [] }]);
    setAdded(existing === -1 ? conditions.length : existing);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Popover
        open={adding}
        onOpenChange={(open) => {
          setAdding(open);
          if (open) setAdded(null);
          else setFilter(withoutBlanks(filter));
        }}
      >
        <PopoverTrigger asChild>
          <Button
            ref={addButton}
            type="button"
            variant="outline"
            size="sm"
            disabled={!adding && conditions.length >= MAX_CONDITIONS}
            {...icon.triggerProps}
          >
            <FilterIcon ref={icon.ref} size={14} />
            {t("filters.add")}
          </Button>
        </PopoverTrigger>
        {/* One content for both steps: swapping it would send the focus back to the button. */}
        <PopoverContent
          align="start"
          aria-label={
            choices.find((field) => field.id === addedCondition?.field)?.label ?? t("filters.add")
          }
          className={addedCondition ? contentClass : "p-0"}
        >
          {addedCondition && added !== null ? (
            <NewCondition
              condition={addedCondition}
              projectId={projectId}
              workspaceId={workspaceId}
              onChange={change(added)}
            />
          ) : (
            <Command
              label={t("filters.fieldSearch")}
              filter={(_id, search, keywords) =>
                normalizeText(keywords?.join(" ") ?? "").includes(normalizeText(search)) ? 1 : 0
              }
            >
              <CommandInput placeholder={t("filters.fieldSearch")} />
              <CommandList>
                <CommandEmpty>{t("filters.fieldEmpty")}</CommandEmpty>
                <CommandGroup>
                  {choices.map((field) => (
                    <CommandItem
                      key={field.id}
                      value={field.id}
                      keywords={[field.label]}
                      onSelect={() => pick(field.id)}
                    >
                      <span className="truncate">{field.label}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          )}
        </PopoverContent>
      </Popover>
      <SavedFilters projectId={projectId} />
      {conditions.length > 0 && (
        <ul aria-label={t("filters.active")} className="contents">
          {conditions.map((condition, index) => (
            <ConditionChip
              // biome-ignore lint/suspicious/noArrayIndexKey: two conditions may be identical.
              key={index}
              condition={condition}
              projectId={projectId}
              workspaceId={workspaceId}
              onChange={change(index)}
              onClose={() => {
                setFilter(withoutBlanks(filter));
                // The chip goes away with the focus it had.
                if (isBlank(condition)) addButton.current?.focus();
              }}
              onRemove={() => {
                setConditions(conditions.filter((_, i) => i !== index));
                addButton.current?.focus();
              }}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
