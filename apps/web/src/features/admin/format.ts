/** A creation date in the interface language, without the time. */
export function formatCreated(iso: string, language: string): string {
  return new Intl.DateTimeFormat(language, { dateStyle: "medium" }).format(new Date(iso));
}
