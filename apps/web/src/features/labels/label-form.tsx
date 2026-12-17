import { type FormEvent, type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { LabelColor } from "../../api/queries/labels";
import { LABEL_COLORS, labelDotClass } from "./label-colors";

export const MAX_LABEL_NAME = 50;

export type LabelDraft = { name: string; color: LabelColor };

/** Colour swatches as native radios: one tab stop, arrow keys move the choice. */
export function ColorPicker({
  value,
  onChange,
}: {
  value: LabelColor;
  onChange: (color: LabelColor) => void;
}) {
  const { t } = useTranslation();
  const group = useId();
  return (
    <div role="radiogroup" aria-label={t("labels.color")} className="flex flex-wrap gap-1.5">
      {LABEL_COLORS.map((color) => (
        <label key={color} title={t(`labels.colors.${color}`)} className="relative inline-flex">
          <input
            type="radio"
            name={group}
            value={color}
            checked={value === color}
            aria-label={t(`labels.colors.${color}`)}
            onChange={() => onChange(color)}
            className="peer absolute inset-0 size-full cursor-pointer opacity-0"
          />
          <span
            aria-hidden
            className={cn(
              "size-6 rounded-full border border-foreground/25 ring-offset-2 ring-offset-background transition-shadow peer-checked:ring-2 peer-checked:ring-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring",
              labelDotClass(color),
            )}
          />
        </label>
      ))}
    </div>
  );
}

/** Name and colour of a label; the parent owns the request and its error. */
export function LabelForm({
  initial,
  submitLabel,
  pending,
  error,
  onSubmit,
  children,
}: {
  initial: LabelDraft;
  submitLabel: string;
  pending: boolean;
  error: string | null;
  onSubmit: (draft: LabelDraft) => void;
  /** Extra buttons next to the submit one. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial.name);
  const [color, setColor] = useState(initial.color);
  const trimmed = name.trim();
  function submit(event: FormEvent) {
    event.preventDefault();
    if (trimmed !== "") onSubmit({ name: trimmed, color });
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <Field
        label={t("labels.name")}
        value={name}
        maxLength={MAX_LABEL_NAME}
        onChange={(event) => setName(event.target.value)}
        autoComplete="off"
      />
      <ColorPicker value={color} onChange={setColor} />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button type="submit" disabled={pending || trimmed === ""}>
          {submitLabel}
        </Button>
        {children}
      </div>
    </form>
  );
}
