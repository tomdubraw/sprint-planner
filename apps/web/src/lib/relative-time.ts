/** `max`: the count at which the unit gives way to the next one ("60 minutes" is "1 hour"). */
const UNITS: { unit: Intl.RelativeTimeFormatUnit; size: number; max: number }[] = [
  { unit: "minute", size: 60, max: 60 },
  { unit: "hour", size: 3_600, max: 24 },
  { unit: "day", size: 86_400, max: 30 },
  { unit: "month", size: 2_592_000, max: 12 },
  { unit: "year", size: 31_536_000, max: Number.POSITIVE_INFINITY },
];

const relativeFormats = new Map<string, Intl.RelativeTimeFormat>();
const exactFormats = new Map<string, Intl.DateTimeFormat>();

function relativeFormat(locale: string): Intl.RelativeTimeFormat {
  let format = relativeFormats.get(locale);
  if (!format) {
    format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    relativeFormats.set(locale, format);
  }
  return format;
}

/** "3 hours ago", "yesterday", "now": the largest unit that fits, once the count is rounded. */
export function formatRelative(date: Date, locale: string, now: number = Date.now()): string {
  const seconds = Math.round((date.getTime() - now) / 1000);
  const abs = Math.abs(seconds);
  let index = -1;
  UNITS.forEach((u, i) => {
    if (abs >= u.size) index = i;
  });
  if (index < 0) return relativeFormat(locale).format(0, "second");
  let value = Math.round(abs / (UNITS[index]?.size ?? 1));
  while (value >= (UNITS[index]?.max ?? 0)) {
    index += 1;
    value = Math.round(abs / (UNITS[index]?.size ?? 1));
  }
  return relativeFormat(locale).format(Math.sign(seconds) * value, UNITS[index]?.unit ?? "year");
}

/** Exact local date and time, for a tooltip. */
export function formatExact(date: Date, locale: string): string {
  let format = exactFormats.get(locale);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" });
    exactFormats.set(locale, format);
  }
  return format.format(date);
}
