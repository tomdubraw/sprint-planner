import { sql } from "drizzle-orm";
import {
  bigint,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { task } from "./project";
import { workspace } from "./workspace";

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

/** Label de l'espace. Le nom est unique sans tenir compte de la casse. */
export const label = pgTable(
  "label",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("label_workspace_name_unique").on(t.workspaceId, sql`lower(${t.name})`)],
);

export const taskLabel = pgTable(
  "task_label",
  {
    taskId: text("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    labelId: text("label_id")
      .notNull()
      .references(() => label.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.labelId] }),
    index("task_label_label_idx").on(t.labelId),
  ],
);
