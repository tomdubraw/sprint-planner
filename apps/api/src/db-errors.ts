/** SQLSTATE 23505 (Drizzle enrobe l'erreur pg dans `cause`). */
export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === "23505" || e?.cause?.code === "23505";
}

/** SQLSTATE 23503 : clé étrangère sans ligne cible (Drizzle enrobe l'erreur pg dans `cause`). */
export function isForeignKeyViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === "23503" || e?.cause?.code === "23503";
}
