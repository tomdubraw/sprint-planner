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

async function openSession(request: FastifyRequest, opts: { disableRefresh?: boolean }) {
  const session = await getActiveSession(request.server.auth, request, opts);
  if (!session) throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
  const u = session.user;
  request.user = {
    id: u.id,
    email: u.email,
    name: u.name,
    image: u.image ?? null,
    isSuperAdmin: u.isSuperAdmin === true,
    locale: asLocale(u.locale),
  };
}

export async function requireSession(request: FastifyRequest, _reply: FastifyReply) {
  await openSession(request, {});
}

/** Comme `requireSession`, sans prolonger la session : une reconnexion du temps réel ne la garde pas ouverte. */
export async function requireSessionNoRefresh(request: FastifyRequest, _reply: FastifyReply) {
  await openSession(request, { disableRefresh: true });
}

/** preHandler : session ouverte et compte super-admin, sinon 401 / 403. */
export async function requireSuperAdmin(request: FastifyRequest, reply: FastifyReply) {
  await requireSession(request, reply);
  if (!request.user.isSuperAdmin) throw forbidden("Super-admin only");
}

declare module "fastify" {
  interface FastifyRequest {
    user: SessionUser;
  }
}
