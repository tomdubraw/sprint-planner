import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { project, task } from "./project";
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

/**
 * Relation entre deux tâches. `blocks` : la source bloque la cible ; `relates` est symétrique.
 * Une seule relation par paire, quel que soit le sens ou le type : « a bloque b » et « b bloque a »
 * forment un cycle de deux et sont refusés.
 */
export const taskRelation = pgTable(
  "task_relation",
  {
    id: text("id").primaryKey(),
    sourceTaskId: text("source_task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    targetTaskId: text("target_task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    type: text("type", { enum: ["relates", "blocks"] }).notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("task_relation_source_target_type_unique").on(t.sourceTaskId, t.targetTaskId, t.type),
    uniqueIndex("task_relation_pair_unique").on(
      sql`least(${t.sourceTaskId}, ${t.targetTaskId})`,
      sql`greatest(${t.sourceTaskId}, ${t.targetTaskId})`,
    ),
    check("task_relation_distinct", sql`${t.sourceTaskId} <> ${t.targetTaskId}`),
    index("task_relation_target_idx").on(t.targetTaskId),
  ],
);

export const FIELD_TYPES = [
  "text",
  "number",
  "date",
  "select",
  "multi_select",
  "checkbox",
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export type FieldOption = { id: string; label: string };

/** Champ personnalisé d'un projet. Le nom est unique dans le projet, sans tenir compte de la casse. */
export const customField = pgTable(
  "custom_field",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: text("type").$type<FieldType>().notNull(),
    options: jsonb("options").$type<FieldOption[]>().notNull().default(sql`'[]'::jsonb`),
    required: boolean("required").notNull().default(false),
    position: integer("position").notNull(),
  },
  (t) => [uniqueIndex("custom_field_project_name_unique").on(t.projectId, sql`lower(${t.name})`)],
);

export const taskFieldValue = pgTable(
  "task_field_value",
  {
    taskId: text("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    fieldId: text("field_id")
      .notNull()
      .references(() => customField.id, { onDelete: "cascade" }),
    value: jsonb("value").$type<string | number | boolean | string[]>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.fieldId] }),
    index("task_field_value_field_idx").on(t.fieldId),
  ],
);

/** `empty` ajoute « aucune valeur » : pas une chaîne réservée, un champ texte peut contenir n'importe quoi. */
export type Condition = { field: string; op: "is" | "isNot"; values: string[]; empty?: true };
export type TaskFilter = { text: string; conditions: Condition[] };

/** Filtre enregistré par une personne pour un projet. Ses références (label, membre…) peuvent avoir disparu. */
export const savedFilter = pgTable(
  "saved_filter",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    filter: jsonb("filter").$type<TaskFilter>().notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("saved_filter_user_project_name_unique").on(
      t.userId,
      t.projectId,
      sql`lower(${t.name})`,
    ),
  ],
);

/** Commentaire d'une tâche, en Markdown. `seq` donne l'ordre d'écriture, même à la même milliseconde. */
export const comment = pgTable(
  "comment",
  {
    id: text("id").primaryKey(),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    taskId: text("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    authorId: text("author_id")
      .notNull()
      .references(() => user.id),
    body: text("body").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    editedAt: timestamp("edited_at"),
  },
  (t) => [index("comment_task_created_idx").on(t.taskId, t.createdAt, t.seq)],
);

export const ATTACHMENT_SOURCES = ["description", "comment"] as const;
export const ATTACHMENT_KINDS = ["image", "pdf", "file"] as const;

/**
 * Pièce jointe d'une tâche. Rattachée à la tâche, pas à un commentaire : un fichier collé dans un
 * commentaire pas encore envoyé n'a pas de commentaire. `storage_key` est générée par l'API.
 */
export const attachment = pgTable(
  "attachment",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    source: text("source", { enum: ATTACHMENT_SOURCES }).notNull(),
    uploaderId: text("uploader_id")
      .notNull()
      .references(() => user.id),
    filename: text("filename").notNull(),
    kind: text("kind", { enum: ATTACHMENT_KINDS }).notNull(),
    mimeType: text("mime_type").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    storageKey: text("storage_key").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("attachment_task_created_idx").on(t.taskId, t.createdAt)],
);

/**
 * Clés de fichiers dont la ligne `attachment` a disparu (suppression directe ou cascade).
 * Alimentée par le déclencheur `attachment_to_garbage` ; l'API retire le fichier puis la clé.
 */
export const storageGarbage = pgTable("storage_garbage", {
  storageKey: text("storage_key").primaryKey(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
