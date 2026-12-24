import { BUILT_IN_ROLES } from "@sp/permissions";
import type { TFunction } from "i18next";

/** A built-in role is named by the interface (its stored name is French); a custom one by its own name. */
export function roleLabel(t: TFunction, key: string, name: string | undefined): string {
  return key in BUILT_IN_ROLES ? t(`roles.${key}`) : (name ?? key);
}
