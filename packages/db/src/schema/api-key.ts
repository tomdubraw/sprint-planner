import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { user } from "./auth";

/**
 * Clé d'API personnelle : seuls son empreinte SHA-256 et son début sont gardés. Un déclencheur sur
 * `account` (migration 0019) supprime les clés et les sessions d'une personne quand son mot de passe change.
 */
export const apiKey = pgTable(
  "api_key",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    start: text("start").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    /** À la minute près : pas une écriture par requête. */
    lastUsedAt: timestamp("last_used_at"),
  },
  (t) => [index("api_key_user_idx").on(t.userId)],
);
