import { createHash } from "node:crypto";
import { type Db, schema } from "@sp/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Auth } from "../auth/auth";
import { AppError, forbidden } from "../errors";
import { asLocale, type Locale } from "../mails";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  image: string | null;
  isSuperAdmin: boolean;
  locale: Locale | null;
}

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function toHeaders(request: FastifyRequest): Headers {
  const headers = new Headers();
  for (const [k, v] of Object.entries(request.headers)) {
    if (Array.isArray(v)) for (const x of v) headers.append(k, x);
    else if (v !== undefined) headers.set(k, v);
  }
  return headers;
}

/**
 * Session de la requête, ou `null` : sans session valide, ou pour un compte désactivé (une
 * session peut naître pendant la désactivation et survivre à la suppression des sessions).
 * Seul point de lecture de la session pour l'API. `disableRefresh` : lecture qui ne prolonge pas
 * la session (sondage du temps réel).
 */
export async function getActiveSession(
  auth: Auth,
  request: FastifyRequest,
  opts: { disableRefresh?: boolean } = {},
) {
  const session = await auth.api.getSession({
    headers: toHeaders(request),
    query: opts.disableRefresh ? { disableRefresh: true } : undefined,
  });
  if (!session || session.user.disabledAt) return null;
  return session;
}

export const unauthenticated = () =>
  new AppError("UNAUTHENTICATED", 401, "Authentication required");

/** Clé présentée par la requête, vide si l'en-tête n'en porte pas ; `undefined` sans schéma `Bearer`. */
function bearerToken(request: FastifyRequest): string | undefined {
  const match = /^bearer(?:\s+(.*))?$/i.exec(request.headers.authorization ?? "");
  return match ? (match[1] ?? "") : undefined;
}

function toSessionUser(u: {
  id: string;
  email: string;
  name: string;
  image?: string | null;
  isSuperAdmin?: boolean | null;
  locale?: string | null;
}): SessionUser {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    image: u.image ?? null,
    isSuperAdmin: u.isSuperAdmin === true,
    locale: asLocale(u.locale),
  };
}

/** Propriétaire actif de la clé, relu en base à chaque requête, ou `null`. */
async function userOfKey(db: Db, token: string): Promise<SessionUser | null> {
  const { apiKey, user } = schema;
  const tokenHash = hashToken(token);
  const [row] = await db
    .select({
      stale: sql<boolean>`${apiKey.lastUsedAt} is null or ${apiKey.lastUsedAt} < now() - interval '1 minute'`,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        image: user.image,
        isSuperAdmin: user.isSuperAdmin,
        locale: user.locale,
      },
    })
    .from(apiKey)
    .innerJoin(user, eq(user.id, apiKey.userId))
    .where(and(eq(apiKey.tokenHash, tokenHash), isNull(user.disabledAt)));
  if (row?.stale) {
    // Par l'empreinte : une clé régénérée entre-temps n'a pas encore servi.
    await db.update(apiKey).set({ lastUsedAt: sql`now()` }).where(eq(apiKey.tokenHash, tokenHash));
  }
  return row ? toSessionUser(row.user) : null;
}

/** Un en-tête `Bearer` est jugé sur la clé seule : jamais de repli sur le cookie. */
async function openSession(request: FastifyRequest, opts: { disableRefresh?: boolean }) {
  const token = bearerToken(request);
  if (token !== undefined) {
    const owner = await userOfKey(request.server.deps.db, token);
    if (!owner) throw unauthenticated();
    request.user = owner;
    return;
  }
  const session = await getActiveSession(request.server.auth, request, opts);
  if (!session) throw unauthenticated();
  request.user = toSessionUser(session.user);
  request.sessionId = session.session.id;
}

export async function requireSession(request: FastifyRequest, _reply: FastifyReply) {
  await openSession(request, {});
}

/** Comme `requireSession`, sans prolonger la session : une reconnexion du temps réel ne la garde pas ouverte. */
export async function requireSessionNoRefresh(request: FastifyRequest, _reply: FastifyReply) {
  await openSession(request, { disableRefresh: true });
}

/**
 * preHandler, à placer en premier : route fermée aux clés d'API, car elle donnerait un accès que
 * la révocation de la clé ne retirerait pas.
 */
export async function refuseApiKeys(request: FastifyRequest) {
  if (bearerToken(request) !== undefined) throw forbidden("Not available with an API key");
}

/** preHandler : seule la page de l'application peut appeler depuis un navigateur ; sans en-tête `Origin`, la requête passe. */
export async function refuseForeignOrigin(request: FastifyRequest) {
  const { origin } = request.headers;
  if (origin !== undefined && origin !== new URL(request.server.deps.config.APP_URL).origin) {
    throw forbidden("Forbidden origin");
  }
}

/** preHandler : clé d'API obligatoire, le cookie de session n'y suffit pas. */
export async function requireApiKey(request: FastifyRequest, reply: FastifyReply) {
  try {
    if (bearerToken(request) === undefined) throw unauthenticated();
    await openSession(request, {});
  } catch (err) {
    if (err instanceof AppError && err.status === 401) reply.header("www-authenticate", "Bearer");
    throw err;
  }
}

/** preHandler : session ouverte (jamais une clé) et compte super-admin, sinon 401 / 403. */
export async function requireSuperAdmin(request: FastifyRequest, reply: FastifyReply) {
  await refuseApiKeys(request);
  await requireSession(request, reply);
  if (!request.user.isSuperAdmin) throw forbidden("Super-admin only");
}

declare module "fastify" {
  interface FastifyRequest {
    user: SessionUser;
    /** Posé par une session seulement : à lire derrière `refuseApiKeys`. */
    sessionId: string;
  }
}
