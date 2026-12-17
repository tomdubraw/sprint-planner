const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` as a UTC date, so the calendar day never shifts with the time zone. */
function parseDay(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

function formatter(locale: string, withYear: boolean): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });
}

/** Whole calendar days after the end date (local today); 0 when there is none or on or before it. */
export function daysOverdue(end: string | null, today: Date = new Date()): number {
  if (!end) return 0;
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.max(0, Math.round((todayUtc - parseDay(end).getTime()) / DAY_MS));
}

/**
 * Compact date range for a sprint: the year appears only when it differs from the current one.
 * Dates in one year share a single year at the end ("30 janv. – 12 févr. 2027").
 */
export function formatSprintRange(
  start: string | null,
  end: string | null,
  locale: string,
  today: Date = new Date(),
): string {
  const currentYear = today.getFullYear();
  if (start === null && end === null) return "";
  const single = start ?? end;
  if (start === null || end === null) {
    const date = parseDay(single as string);
    return formatter(locale, date.getUTCFullYear() !== currentYear).format(date);
  }
  const from = parseDay(start);
  const to = parseDay(end);
  if (from.getUTCFullYear() === to.getUTCFullYear()) {
    return formatter(locale, to.getUTCFullYear() !== currentYear).formatRange(from, to);
  }
  return `${formatter(locale, from.getUTCFullYear() !== currentYear).format(from)} – ${formatter(
    locale,
    to.getUTCFullYear() !== currentYear,
  ).format(to)}`;
}

/** Whole days from today to the end date (calendar days); 0 on the end date or after it. */
export function daysLeft(end: string, today: Date = new Date()): number {
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.max(0, Math.round((parseDay(end).getTime() - todayUtc) / DAY_MS));
}
