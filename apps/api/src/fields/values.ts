import type { schema } from "@sp/db";
import { badRequest } from "../errors";

export type FieldValue = string | number | boolean | string[];
export type FieldDef = Pick<typeof schema.customField.$inferSelect, "type" | "options">;

const MAX_TEXT = 2000;

/** Vraie date du calendrier au format `YYYY-MM-DD`. */
function isIsoDate(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === v;
}

/** Valide `value` contre le type du champ ; 400 sinon. */
export function validateValue(field: FieldDef, value: unknown): FieldValue {
  const optionIds = new Set(field.options.map((o) => o.id));
  switch (field.type) {
    case "text":
      if (typeof value === "string" && value.trim().length <= MAX_TEXT) return value.trim();
      throw badRequest(`Text must be a string of at most ${MAX_TEXT} characters`);
    case "number":
      if (typeof value === "number" && Number.isFinite(value)) return value;
      throw badRequest("Value must be a finite number");
    case "date":
      if (typeof value === "string" && isIsoDate(value)) return value;
      throw badRequest("Value must be a date (YYYY-MM-DD)");
    case "select":
      if (typeof value === "string" && optionIds.has(value)) return value;
      throw badRequest("Unknown option");
    case "multi_select":
      if (
        Array.isArray(value) &&
        value.every((v) => typeof v === "string" && optionIds.has(v)) &&
        new Set(value).size === value.length
      ) {
        return value as string[];
      }
      throw badRequest("Value must be a list of distinct options");
    case "checkbox":
      if (typeof value === "boolean") return value;
      throw badRequest("Value must be a boolean");
  }
}
