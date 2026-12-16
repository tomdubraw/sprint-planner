import { createId } from "@paralleldrive/cuid2";
import { schema } from "@sp/db";
import { and, eq } from "drizzle-orm";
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

/** Ajoute un utilisateur existant comme membre d'un espace, directement en base. */
export async function addMember(
  ctx: Pick<Ctx, "db">,
  input: {
    workspaceId: string;
    userId: string;
    roleKey: string;
    projectIds?: string[] | null;
  },
) {
  const [role] = await ctx.db
    .select()
    .from(schema.role)
    .where(and(eq(schema.role.workspaceId, input.workspaceId), eq(schema.role.key, input.roleKey)));
  if (!role) throw new Error(`unknown role ${input.roleKey}`);
  const id = createId();
  await ctx.db.insert(schema.workspaceMember).values({
    id,
    workspaceId: input.workspaceId,
    userId: input.userId,
    roleId: role.id,
    projectAccess: input.projectIds ? "selected" : "all",
  });
  if (input.projectIds?.length) {
    await ctx.db
      .insert(schema.workspaceMemberProject)
      .values(input.projectIds.map((projectId) => ({ memberId: id, projectId })));
  }
  return id;
}
