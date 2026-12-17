import { sql } from "drizzle-orm";
import { bigint, index, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { task } from "./project";

/** Historique d'une tâche. `data` porte les noms au moment du changement. */
export const taskActivity = pgTable(
  "task_activity",
  {
    id: text("id").primaryKey(),
    // Ordre d'insertion, même au sein d'une transaction.
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    taskId: text("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    // Projet de la tâche à l'écriture de l'entrée (sans clé étrangère : l'historique garde son périmètre).
    projectId: text("project_id").notNull(),
    actorId: text("actor_id")
      .notNull()
      .references(() => user.id),
    type: text("type").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("task_activity_task_created_idx").on(t.taskId, t.createdAt)],
);
