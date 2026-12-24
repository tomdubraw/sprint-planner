import type { TFunction } from "i18next";

/** A member's name, followed by the « disabled » mention when the account is disabled. */
export function memberLabel(t: TFunction, name: string, disabled: boolean | undefined): string {
  return disabled ? `${name} (${t("account.disabled")})` : name;
}
