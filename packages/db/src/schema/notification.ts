import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { comment } from "./content";
import { project, sprint, task } from "./project";

export const NOTIFICATION_TYPES = [
  "assigned",
  "commented",
  "status_changed",
  "sprint_started",
  "sprint_closed",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/**
 * Ce qui concerne une personne, écrit dans la transaction de l'action qui le provoque. `id` est le
 * seul ordre : les insertions se suivent sous un verrou (voir `notify`), qui voit un id voit tous
 * ceux d'avant. `project_id` est le projet de l'événement, même si la tâche en a changé depuis.
 */
export const notification = pgTable(
  "notification",
  {
    id: bigint("id", { mode: "number" }).generatedAlwaysAsIdentity().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    type: text("type", { enum: NOTIFICATION_TYPES }).notNull(),
    actorId: text("actor_id")
      .notNull()
      .references(() => user.id),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    taskId: text("task_id").references(() => task.id, { onDelete: "cascade" }),
    sprintId: text("sprint_id").references(() => sprint.id, { onDelete: "cascade" }),
    commentId: text("comment_id").references(() => comment.id, { onDelete: "cascade" }),
    /** Noms des statuts au moment du changement ; vide pour les autres types. */
    data: jsonb("data").$type<{ from?: string; to?: string }>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    readAt: timestamp("read_at"),
    emailedAt: timestamp("emailed_at"),
  },
  (t) => [
    check("notification_one_subject", sql`num_nonnulls(${t.taskId}, ${t.sprintId}) = 1`),
    index("notification_user_idx").on(t.userId, t.id.desc()),
    index("notification_created_idx").on(t.createdAt),
    index("notification_task_idx").on(t.taskId),
    index("notification_comment_idx").on(t.commentId),
  ],
);

/** Préférences d'e-mail, et état des envois à cette personne. Sans ligne, tout est actif. */
export const notificationSettings = pgTable("notification_settings", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  email: boolean("email").notNull().default(true),
  mutedTypes: text("muted_types", { enum: NOTIFICATION_TYPES })
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  mutedWorkspaces: text("muted_workspaces").array().notNull().default(sql`'{}'::text[]`),
  lastSentAt: timestamp("last_sent_at"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at"),
});
