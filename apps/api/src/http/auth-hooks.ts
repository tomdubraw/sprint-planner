import type { FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "../errors";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  image: string | null;
  isSuperAdmin: boolean;
}

export function toHeaders(request: FastifyRequest): Headers {
  const headers = new Headers();
  for (const [k, v] of Object.entries(request.headers)) {
    if (Array.isArray(v)) for (const x of v) headers.append(k, x);
    else if (v !== undefined) headers.set(k, v);
  }
  return headers;
}

export async function requireSession(request: FastifyRequest, _reply: FastifyReply) {
  const session = await request.server.auth.api.getSession({ headers: toHeaders(request) });
  if (!session) throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
  const u = session.user;
  request.user = {
    id: u.id,
    email: u.email,
    name: u.name,
    image: u.image ?? null,
    isSuperAdmin: u.isSuperAdmin === true,
  };
}

declare module "fastify" {
  interface FastifyRequest {
    user: SessionUser;
  }
}
