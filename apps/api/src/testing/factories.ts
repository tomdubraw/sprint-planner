import type { FastifyInstance } from "fastify";
import { createCredentialUser } from "../auth/auth";
import type { createTestContext } from "./context";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;

export const TEST_PASSWORD = "password-123";

export function createUser(
  ctx: Pick<Ctx, "auth">,
  input: { email: string; name?: string; superAdmin?: boolean },
) {
  return createCredentialUser(ctx.auth, {
    email: input.email,
    name: input.name ?? input.email.split("@")[0] ?? "user",
    password: TEST_PASSWORD,
    isSuperAdmin: input.superAdmin ?? false,
  });
}

/** Renvoie l'en-tête `cookie` d'une session ouverte pour cet e-mail. */
export async function signIn(app: FastifyInstance, email: string): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/sign-in/email",
    payload: { email: email.toLowerCase(), password: TEST_PASSWORD },
  });
  if (res.statusCode !== 200) throw new Error(`signIn failed: ${res.statusCode} ${res.body}`);
  return res.headers["set-cookie"]
    ?.toString()
    .split(/,(?=\s*[^;,]+=)/)
    .map((c) => c.split(";")[0]?.trim())
    .join("; ") as string;
}
