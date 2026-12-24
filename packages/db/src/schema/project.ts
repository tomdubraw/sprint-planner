import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { workspace } from "./workspace";

export const project = pgTable(
  "project",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    nextTaskNumber: integer("next_task_number").notNull().default(1),
    defaultSprintDays: integer("default_sprint_days").notNull().default(14),
    archivedAt: timestamp("archived_at"),
  },
  (t) => [unique("project_workspace_key_unique").on(t.workspaceId, t.key)],
);

export const column = pgTable("column", {
  id: text("id").primaryKey(),
  projectId: text("project_id")
    .notNull()
    .references(() => project.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  isDone: boolean("is_done").notNull().default(false),
  position: integer("position").notNull(),
});

export const sprint = pgTable(
  "sprint",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    name: text("name").notNull(),
    goal: text("goal"),
    startDate: date("start_date", { mode: "string" }),
    endDate: date("end_date", { mode: "string" }),
    status: text("status", { enum: ["planned", "active", "closed"] })
      .notNull()
      .default("planned"),
    startedAt: timestamp("started_at"),
    closedAt: timestamp("closed_at"),
  },
  (t) => [
    unique("sprint_project_number_unique").on(t.projectId, t.number),
    uniqueIndex("sprint_one_active_per_project").on(t.projectId).where(sql`${t.status} = 'active'`),
  ],
);

export const task = pgTable(
  "task",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    descriptionVersion: integer("description_version").notNull().default(1),
    columnId: text("column_id")
      .notNull()
      .references(() => column.id),
    priority: text("priority", { enum: ["none", "low", "medium", "high", "urgent"] })
      .notNull()
      .default("none"),
    assigneeId: text("assignee_id").references(() => user.id, { onDelete: "set null" }),
    authorId: text("author_id")
      .notNull()
      .references(() => user.id),
    sprintId: text("sprint_id").references(() => sprint.id, { onDelete: "set null" }),
    // Sous-tâche : suit le projet et le sprint de sa parente, supprimée avec elle.
    parentId: text("parent_id").references((): AnyPgColumn => task.id, { onDelete: "cascade" }),
    planRank: text("plan_rank").notNull(),
    boardRank: text("board_rank").notNull(),
    startDate: date("start_date", { mode: "string" }),
    dueDate: date("due_date", { mode: "string" }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    unique("task_project_number_unique").on(t.projectId, t.number),
    index("task_sprint_idx").on(t.sprintId),
    index("task_parent_idx").on(t.parentId),
  ],
);

export const sprintSnapshot = pgTable(
  "sprint_snapshot",
  {
    sprintId: text("sprint_id")
      .notNull()
      .references(() => sprint.id, { onDelete: "cascade" }),
    taskId: text("task_id").notNull(),
    taskNumber: integer("task_number").notNull(),
    taskTitle: text("task_title").notNull(),
    columnId: text("column_id").notNull(),
    columnName: text("column_name").notNull(),
    done: boolean("done").notNull(),
    parentTaskId: text("parent_task_id"),
  },
  (t) => [primaryKey({ columns: [t.sprintId, t.taskId] })],
);
