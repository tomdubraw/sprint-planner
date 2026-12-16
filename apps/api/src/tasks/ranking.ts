import { generateKeyBetween } from "fractional-indexing";

export function rankBetween(before: string | null, after: string | null): string {
  return generateKeyBetween(before, after);
}

export function rankAtEnd(last: string | null): string {
  return generateKeyBetween(last, null);
}
