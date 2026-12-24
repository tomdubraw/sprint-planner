import { sql } from "drizzle-orm";
import {
  boolean,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { project } from "./project";

export const workspace = pgTable("workspace", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const role = pgTable(
  "role",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    grants: jsonb("grants")
      .$type<Record<string, "all" | "own">>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    builtIn: boolean("built_in").notNull().default(false),
  },
  (t) => [
    unique("role_workspace_key_unique").on(t.workspaceId, t.key),
    uniqueIndex("role_workspace_name_unique").on(t.workspaceId, sql`lower(${t.name})`),
  ],
);

export const workspaceMember = pgTable(
  "workspace_member",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    roleId: text("role_id")
      .notNull()
      .references(() => role.id),
    projectAccess: text("project_access", { enum: ["all", "selected"] })
      .notNull()
      .default("all"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [unique("workspace_member_workspace_user_unique").on(t.workspaceId, t.userId)],
);

export const workspaceMemberProject = pgTable(
  "workspace_member_project",
  {
    memberId: text("member_id")
      .notNull()
      .references(() => workspaceMember.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.projectId] })],
);

export const invitation = pgTable("invitation", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id")
    .notNull()
    .references(() => workspace.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  roleId: text("role_id")
    .notNull()
    .references(() => role.id),
  projectIds: jsonb("project_ids").$type<string[]>(),
  tokenHash: text("token_hash").notNull(),
  invitedBy: text("invited_by")
    .notNull()
    .references(() => user.id),
  expiresAt: timestamp("expires_at").notNull(),
  /** Réservée par une acceptation en cours ; `accepted_at` n'est posé qu'avec l'appartenance. */
  claimedAt: timestamp("claimed_at"),
  acceptedAt: timestamp("accepted_at"),
  revokedAt: timestamp("revoked_at"),
});
