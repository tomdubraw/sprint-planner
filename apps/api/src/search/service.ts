import { type Db, schema } from "@sp/db";
import { and, desc, eq, inArray, isNull, like, notInArray, or, type SQL, sql } from "drizzle-orm";
import { memberProjects, visibleProjects } from "../http/access";
import { escapeLike, MAX_SEARCH_LIMIT } from "../tasks/search";

const { task, project, column, workspace } = schema;

const MIN_SIMILARITY = 0.5;
/** Terminées affichées sur demande dans « Mes tâches ». */
const MAX_DONE_TASKS = 100;

const taskKey = sql<string>`${project.key} || '-' || ${task.number}`;

export type WorkspaceTask = {
  id: string;
  key: string;
  title: string;
  projectId: string;
  projectName: string;
  done: boolean;
};

/**
 * Même règle que `isTaskDone` : colonne « terminé », et aucune sous-tâche ailleurs. Lu avec la tâche,
 * dans la requête qui contrôle l'accès.
 */
const isDone = sql<boolean>`(${column.isDone} and not exists (
  select 1 from ${task} sub join ${column} sub_column on sub_column.id = sub.column_id
  where sub.parent_id = ${task.id} and not sub_column.is_done
))`;

/**
 * Tâches dont `q` est le numéro (`12`), la clé (`WEB-12`) ou le début de la clé (`WEB-1`), sinon
 * `undefined`. `exact` : le numéro est complet.
 */
function byTaskKey(db: Pick<Db, "select">, workspaceId: string, q: string) {
  const [, key, number] = /^(?:([a-z][a-z0-9]*)-)?([1-9]\d{0,8})$/i.exec(q) ?? [];
  if (number === undefined) return undefined;
  const ids = db
    .select({ id: task.id })
    .from(task)
    .innerJoin(project, eq(project.id, task.projectId))
    .where(
      and(
        eq(project.workspaceId, workspaceId),
        key === undefined
          ? eq(task.number, Number(number))
          : and(eq(project.key, key.toUpperCase()), like(sql`${task.number}::text`, `${number}%`)),
      ),
    );

  // Une clé vise un seul projet : ses plus petits numéros suffisent. Un numéro seul vise tous les
  // projets, et ceux hors de portée ne doivent pas en évincer d'autres.
  const some = key === undefined ? ids : ids.orderBy(task.number).limit(MAX_SEARCH_LIMIT);
  const matches = sql`${task.id} = any(array(${some}))`;
  return { matches, exact: sql`(${matches} and ${task.number} = ${Number(number)})` };
}

/** `target` contient chacun des mots ; il n'est calculé qu'une fois par ligne, mais sans index. */
const containsAll = (target: SQL, words: string[]) =>
  sql`${target} like all(${sql.param(words.map((w) => `%${escapeLike(w)}%`))}::text[])`;

/**
 * Tâches de l'espace, dans les projets actifs que voit `userId`, dont la clé commence par `q` ou qui
 * contiennent chaque mot de `q` : en morceau de mot ou, à partir de 4 lettres, par un mot entier
 * ressemblant. Ordre : clé exacte, début de clé, mots exacts dans le titre, mots exacts, puis les autres.
 */
export async function searchWorkspace(
  db: Db,
  userId: string,
  workspaceId: string,
  q: string,
  limit: number,
): Promise<WorkspaceTask[]> {
  return db.transaction(async (tx) => {
    // Seuil de `%`, limité à cette transaction. Le texte cherché passe par la fonction de l'index.
    const { rows: settings } = await tx.execute<{ text: string }>(
      sql`select search_text(${q}) as text,
        set_config('pg_trgm.similarity_threshold', ${String(MIN_SIMILARITY)}, true)`,
    );
    const words = [...new Set(settings[0]?.text.split(/\s+/).filter(Boolean))];
    if (words.length === 0) return [];

    const text = schema.taskSearchText(task);
    const contains = (word: string) => like(text, `%${escapeLike(word)}%`);
    const find = (match: SQL | undefined, max: number, ...order: SQL[]) =>
      tx
        .select({
          id: task.id,
          key: taskKey,
          title: task.title,
          projectId: project.id,
          projectName: project.name,
          done: isDone,
        })
        .from(task)
        .innerJoin(project, eq(project.id, task.projectId))
        .innerJoin(column, eq(column.id, task.columnId))
        .where(
          and(
            eq(project.workspaceId, workspaceId),
            isNull(project.archivedAt),
            visibleProjects(userId),
            match,
          ),
        )
        .orderBy(...order, desc(task.updatedAt), task.id)
        .limit(max);

    // L'index trigrammes ne sert qu'à partir de 3 caractères.
    const byKey = byTaskKey(tx, workspaceId, q);
    const short = words.filter((w) => w.length < 3);
    const exact = await find(
      or(
        byKey?.matches,
        and(
          ...words.filter((w) => w.length >= 3).map(contains),
          short.length > 0 ? containsAll(text, short) : undefined,
        ),
      ),
      limit,
      ...(byKey ? [desc(byKey.exact), desc(byKey.matches)] : []),
      desc(containsAll(sql`search_text(${task.title})`, words)),
    );

    // La ressemblance ignore la ponctuation : un mot avec `%`, `_` ou `\` reste cherché tel quel.
    const isLong = (word: string) =>
      word.replace(/[^a-z]/g, "").length >= 4 && !/[%_\\]/.test(word);
    // Le lexique ne contient pas de mot composé : « e-mails » s'y cherche en « e » et « mails ».
    const parts = words.flatMap((w) => (isLong(w) ? w.split(/[-']/).filter(Boolean) : [w]));
    const long = parts.filter(isLong);
    if (exact.length === limit || long.length === 0) return exact;
    // Une sous-requête par condition, chacune avec son index : réunies par un `or` dans le même
    // parcours, PostgreSQL recalculerait `search_words` pour chaque ligne trouvée. Pas de plafond de
    // mots ressemblants : ceux des projets hors de portée ne doivent pas en évincer d'autres.
    const similar = long.map((word) => {
      const near = sql`array(select ${schema.searchWord.word} from ${schema.searchWord} where ${schema.searchWord.word} % ${word})`;
      const ids = tx.select({ id: task.id }).from(task);
      return inArray(
        task.id,
        tx
          .select({ id: task.id })
          .from(task)
          .where(contains(word))
          .union(ids.where(sql`${schema.taskSearchWords(task)} && ${near}`)),
      );
    });
    const others = parts.filter((w) => !isLong(w));
    const approximate = await find(
      and(
        ...similar,
        others.length > 0 ? containsAll(text, others) : undefined,
        notInArray(
          task.id,
          exact.map((t) => t.id),
        ),
      ),
      limit - exact.length,
    );
    return [...exact, ...approximate];
  });
}

export type MyTask = WorkspaceTask & {
  workspaceId: string;
  workspaceName: string;
  status: string;
  priority: typeof task.$inferSelect.priority;
  dueDate: string | null;
};

const byPriority = sql`array_position(array['urgent', 'high', 'medium', 'low', 'none'], ${task.priority})`;

/**
 * Tâches assignées à `userId` dans les projets actifs qu'il voit en tant que membre : les ouvertes par
 * échéance, puis, avec `includeDone`, les dernières terminées.
 */
export async function listMyTasks(db: Db, userId: string, includeDone: boolean): Promise<MyTask[]> {
  const mine = (source: Pick<Db, "select">, done: boolean) =>
    source
      .select({
        id: task.id,
        key: taskKey,
        title: task.title,
        projectId: project.id,
        projectName: project.name,
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        status: column.name,
        done: sql<boolean>`${done}::boolean`,
        priority: task.priority,
        dueDate: task.dueDate,
      })
      .from(task)
      .innerJoin(project, eq(project.id, task.projectId))
      .innerJoin(workspace, eq(workspace.id, project.workspaceId))
      .innerJoin(column, eq(column.id, task.columnId))
      .where(
        and(
          eq(task.assigneeId, userId),
          isNull(project.archivedAt),
          memberProjects(userId),
          eq(isDone, done),
        ),
      );
  const open = (source: Pick<Db, "select">) =>
    // `asc` place les tâches sans échéance à la fin.
    mine(source, false).orderBy(task.dueDate, byPriority, desc(task.updatedAt), task.id);
  if (!includeDone) return open(db);
  // Un seul instantané : une tâche terminée entre les deux lectures ne sort ni deux fois ni aucune.
  return db.transaction(
    async (tx) => [
      ...(await open(tx)),
      ...(await mine(tx, true).orderBy(desc(task.updatedAt), task.id).limit(MAX_DONE_TASKS)),
    ],
    { isolationLevel: "repeatable read" },
  );
}
