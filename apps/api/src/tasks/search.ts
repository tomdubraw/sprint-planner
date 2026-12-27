import { type Db, schema } from "@sp/db";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { doneByTask } from "../relations/service";

export const DEFAULT_SEARCH_LIMIT = 20;
export const MAX_SEARCH_LIMIT = 50;

export type FoundTask = {
  id: string;
  key: string;
  title: string;
  done: boolean;
  parentId: string | null;
};

/** `%` et `_` du texte saisi sont des caractères, pas des jokers. */
export function escapeLike(text: string) {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Tâches d'un projet (parentes et sous-tâches, de tous les états : backlog, sprints à venir, actif,
 * clos) dont le titre contient `q`, ou dont la clé le contient quand `q` ressemble à une clé : un
 * chiffre, ou la forme `CLÉ-…`. Sans cela « web » ferait correspondre toutes les clés `WEB-n`.
 * Ordre : clé exacte (`WEB-12`, ou `12`), puis les titres qui correspondent, puis le numéro décroissant.
 * `q` vide : les dernières tâches du projet. `limit` est borné par la route (`MAX_SEARCH_LIMIT`).
 */
export async function searchTasks(
  db: Db,
  projectId: string,
  q: string,
  limit: number,
): Promise<FoundTask[]> {
  const [project] = await db
    .select({ key: schema.project.key })
    .from(schema.project)
    .where(eq(schema.project.id, projectId));
  const projectKey = project?.key ?? "";
  const text = q.trim();
  const keyText = sql<string>`${schema.project.key} || '-' || ${schema.task.number}`;
  const pattern = `%${escapeLike(text)}%`;
  const looksLikeKey =
    /\d/.test(text) || text.toLowerCase().startsWith(`${projectKey.toLowerCase()}-`);
  const titleMatch = sql<boolean>`${schema.task.title} ilike ${pattern}`;
  const exact = sql<boolean>`(lower(${keyText}) = lower(${text}) or ${schema.task.number}::text = ${text})`;
  const rows = await db
    .select({
      id: schema.task.id,
      key: keyText,
      title: schema.task.title,
      parentId: schema.task.parentId,
    })
    .from(schema.task)
    .innerJoin(schema.project, eq(schema.project.id, schema.task.projectId))
    .where(
      and(
        eq(schema.task.projectId, projectId),
        text === ""
          ? undefined
          : or(titleMatch, looksLikeKey ? sql`${keyText} ilike ${pattern}` : undefined),
      ),
    )
    .orderBy(...(text === "" ? [] : [desc(exact), desc(titleMatch)]), desc(schema.task.number))
    .limit(limit);
  const done = await doneByTask(
    db,
    rows.map((row) => row.id),
  );
  return rows.map((row) => ({ ...row, done: done.get(row.id) === true }));
}
