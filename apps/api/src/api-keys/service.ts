import { randomBytes } from "node:crypto";
import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { notFound } from "../errors";
import { hashToken, unauthenticated } from "../http/auth-hooks";
import type { Tx } from "../tasks/done";

const { apiKey, session, user } = schema;
const columns = {
  id: apiKey.id,
  name: apiKey.name,
  start: apiKey.start,
  createdAt: apiKey.createdAt,
  lastUsedAt: apiKey.lastUsedAt,
};

type Row = { id: string; name: string; start: string; createdAt: Date; lastUsedAt: Date | null };
const toDto = (row: Row) => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
});

export async function listApiKeys(db: Db, userId: string) {
  const rows = await db
    .select(columns)
    .from(apiKey)
    .where(eq(apiKey.userId, userId))
    .orderBy(desc(apiKey.createdAt), desc(apiKey.id));
  return rows.map(toDto);
}

type Caller = { userId: string; sessionId: string };

/**
 * Relit sous verrou le compte et la session de l'appelant : une réinitialisation du mot de passe
 * attend l'écriture de la clé puis la supprime, ou a déjà supprimé la session (401). Le compte
 * avant la session, comme `updateAdminUser` : l'ordre inverse s'interbloquerait avec une
 * désactivation.
 */
async function lockCaller(tx: Tx, caller: Caller) {
  const [account] = await tx
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.id, caller.userId), isNull(user.disabledAt)))
    .for("key share");
  if (!account) throw unauthenticated();
  const [live] = await tx
    .select({ id: session.id })
    .from(session)
    .where(and(eq(session.id, caller.sessionId), gt(session.expiresAt, sql`now()`)))
    .for("key share");
  if (!live) throw unauthenticated();
}

function newSecret() {
  const key = `sp_${randomBytes(32).toString("base64url")}`;
  return { key, stored: { tokenHash: hashToken(key), start: key.slice(0, 7) } };
}

/** Crée une clé ; sa valeur complète n'existe que dans ce retour. */
export async function createApiKey(db: Pick<Db, "transaction">, input: Caller & { name: string }) {
  return db.transaction(async (tx) => {
    await lockCaller(tx, input);
    const { key, stored } = newSecret();
    const [created] = await tx
      .insert(apiKey)
      .values({ id: createId(), userId: input.userId, name: input.name, ...stored })
      .returning(columns);
    return { ...toDto(created as Row), key };
  });
}

/** Remplace la valeur d'une clé sur la même ligne : l'ancienne est aussitôt inconnue. */
export async function rotateApiKey(db: Db, input: Caller & { keyId: string }) {
  return db.transaction(async (tx) => {
    await lockCaller(tx, input);
    const { key, stored } = newSecret();
    const [rotated] = await tx
      .update(apiKey)
      .set({ ...stored, lastUsedAt: null })
      .where(and(eq(apiKey.id, input.keyId), eq(apiKey.userId, input.userId)))
      .returning(columns);
    if (!rotated) throw notFound("API key not found");
    return { ...toDto(rotated), key };
  });
}

export async function deleteApiKey(db: Db, userId: string, keyId: string) {
  const deleted = await db
    .delete(apiKey)
    .where(and(eq(apiKey.id, keyId), eq(apiKey.userId, userId)))
    .returning({ id: apiKey.id });
  if (deleted.length === 0) throw notFound("API key not found");
}
