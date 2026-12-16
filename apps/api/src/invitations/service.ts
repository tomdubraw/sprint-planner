import { createHash, randomBytes } from "node:crypto";
import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import type { AppDeps } from "../app";
import type { Auth } from "../auth/auth";
import { createCredentialUser, MIN_PASSWORD_LENGTH } from "../auth/auth";
import { badRequest, conflict, forbidden, gone, notFound } from "../errors";
import {
  assertTargetWithinActorScope,
  assertWithinActorScope,
  canSeeProject,
  type Membership,
} from "../http/access";
import { toHeaders } from "../http/auth-hooks";
import type { Mailer } from "../mailer";

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

type Deps = Pick<AppDeps, "db" | "config" | "mailer">;

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");

async function sendInvitationMail(
  deps: { config: AppDeps["config"]; mailer: Mailer },
  input: { to: string; workspaceName: string; token: string },
) {
  const link = `${deps.config.APP_URL}/invitations/${input.token}`;
  await deps.mailer.send({
    to: input.to,
    subject: `Invitation à rejoindre ${input.workspaceName}`,
    text: `Vous êtes invité(e) à rejoindre l'espace « ${input.workspaceName} ».\n\nAccepter l'invitation : ${link}\n\nCe lien est valable 7 jours.`,
    html: `<p>Vous êtes invité(e) à rejoindre l'espace « ${escapeHtml(input.workspaceName)} ».</p><p><a href="${link}">Accepter l'invitation</a></p><p>Ce lien est valable 7 jours.</p>`,
  });
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

async function projectIdsInWorkspace(db: Db, workspaceId: string, projectIds: string[]) {
  const unique = [...new Set(projectIds)];
  if (unique.length === 0) return unique;
  const rows = await db
    .select({ id: schema.project.id })
    .from(schema.project)
    .where(and(eq(schema.project.workspaceId, workspaceId), inArray(schema.project.id, unique)));
  if (rows.length !== unique.length) throw badRequest("Unknown project");
  return unique;
}

export async function findRole(db: Db, workspaceId: string, roleKey: string) {
  const [role] = await db
    .select()
    .from(schema.role)
    .where(and(eq(schema.role.workspaceId, workspaceId), eq(schema.role.key, roleKey)));
  return role;
}

export async function createInvitation(
  deps: Deps,
  input: {
    workspaceId: string;
    email: string;
    roleKey: string;
    projectIds: string[] | null;
    invitedBy: string;
    /** Membre qui invite : borne les projets accordés à son propre périmètre. */
    actor?: Membership;
    /** Seule la création d'espace peut inviter un propriétaire. */
    allowOwner?: boolean;
  },
): Promise<{ id: string }> {
  const { db } = deps;
  const email = input.email.toLowerCase();
  if (input.roleKey === "owner" && !input.allowOwner) {
    throw badRequest("The owner role cannot be granted by invitation");
  }
  const role = await findRole(db, input.workspaceId, input.roleKey);
  if (!role) throw badRequest("Unknown role");
  if (input.actor) assertWithinActorScope(input.actor, input.projectIds);
  const projectIds = input.projectIds
    ? await projectIdsInWorkspace(db, input.workspaceId, input.projectIds)
    : null;

  const [existing] = await db
    .select({ id: schema.workspaceMember.id })
    .from(schema.workspaceMember)
    .innerJoin(schema.user, eq(schema.user.id, schema.workspaceMember.userId))
    .where(
      and(eq(schema.workspaceMember.workspaceId, input.workspaceId), eq(schema.user.email, email)),
    );
  if (existing) throw conflict("Already a member");

  const [ws] = await db
    .select({ name: schema.workspace.name })
    .from(schema.workspace)
    .where(eq(schema.workspace.id, input.workspaceId));
  if (!ws) throw notFound("Workspace not found");

  const token = newToken();
  const id = createId();
  await db.insert(schema.invitation).values({
    id,
    workspaceId: input.workspaceId,
    email,
    roleId: role.id,
    projectIds,
    tokenHash: hashToken(token),
    invitedBy: input.invitedBy,
    expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
  });
  await sendInvitationMail(deps, { to: email, workspaceName: ws.name, token });
  return { id };
}

export async function listPendingInvitations(db: Db, viewer: Membership) {
  const { workspaceId } = viewer;
  const rows = await db
    .select({
      id: schema.invitation.id,
      email: schema.invitation.email,
      roleKey: schema.role.key,
      projectIds: schema.invitation.projectIds,
      expiresAt: schema.invitation.expiresAt,
    })
    .from(schema.invitation)
    .innerJoin(schema.role, eq(schema.role.id, schema.invitation.roleId))
    .where(
      and(
        eq(schema.invitation.workspaceId, workspaceId),
        isNull(schema.invitation.acceptedAt),
        isNull(schema.invitation.revokedAt),
      ),
    );
  return rows.map((r) => {
    const visible = r.projectIds?.filter((id) => canSeeProject(viewer, id)) ?? null;
    return {
      ...r,
      projectIds: visible,
      hasHiddenProjects: !!r.projectIds && !!visible && visible.length < r.projectIds.length,
      expiresAt: r.expiresAt.toISOString(),
    };
  });
}

async function loadScopedInvitation(db: Db, workspaceId: string, id: string) {
  const [inv] = await db
    .select()
    .from(schema.invitation)
    .where(and(eq(schema.invitation.id, id), eq(schema.invitation.workspaceId, workspaceId)));
  if (!inv) throw notFound("Invitation not found");
  if (inv.acceptedAt || inv.revokedAt) throw gone("Invitation is no longer pending");
  return inv;
}

export async function revokeInvitation(db: Db, actor: Membership, workspaceId: string, id: string) {
  const inv = await loadScopedInvitation(db, workspaceId, id);
  assertTargetWithinActorScope(actor, inv.projectIds);
  await db
    .update(schema.invitation)
    .set({ revokedAt: new Date() })
    .where(eq(schema.invitation.id, inv.id));
}

export async function resendInvitation(deps: Deps, workspaceId: string, id: string) {
  const inv = await loadScopedInvitation(deps.db, workspaceId, id);
  const token = newToken();
  await deps.db
    .update(schema.invitation)
    .set({ tokenHash: hashToken(token), expiresAt: new Date(Date.now() + INVITATION_TTL_MS) })
    .where(eq(schema.invitation.id, inv.id));
  const [ws] = await deps.db
    .select({ name: schema.workspace.name })
    .from(schema.workspace)
    .where(eq(schema.workspace.id, workspaceId));
  await sendInvitationMail(deps, { to: inv.email, workspaceName: ws?.name ?? "", token });
}

/** Invitation encore valable pour ce token, sinon 404 (inconnu) ou 410 (consommée/révoquée/expirée). */
export async function describeInvitation(db: Db, token: string) {
  const [inv] = await db
    .select({
      email: schema.invitation.email,
      acceptedAt: schema.invitation.acceptedAt,
      revokedAt: schema.invitation.revokedAt,
      expiresAt: schema.invitation.expiresAt,
      workspaceName: schema.workspace.name,
    })
    .from(schema.invitation)
    .innerJoin(schema.workspace, eq(schema.workspace.id, schema.invitation.workspaceId))
    .where(eq(schema.invitation.tokenHash, hashToken(token)));
  if (!inv) throw notFound("Invitation not found");
  if (inv.acceptedAt || inv.revokedAt || inv.expiresAt.getTime() <= Date.now()) {
    throw gone("Invitation is no longer valid");
  }
  const accountExists = await userByEmail(db, inv.email);
  return { workspaceName: inv.workspaceName, email: inv.email, accountExists: !!accountExists };
}

async function userByEmail(db: Db, email: string) {
  const [u] = await db
    .select({ id: schema.user.id, email: schema.user.email })
    .from(schema.user)
    .where(eq(schema.user.email, email.toLowerCase()));
  return u;
}

export type AcceptInput = {
  token: string;
  body: { name?: string; password?: string } | null | undefined;
  request: import("fastify").FastifyRequest;
};

export type AcceptResult = { setCookie: string[] };

/** Nom et mot de passe d'un compte à créer, ou 400. */
function newAccountInput(body: AcceptInput["body"]) {
  const name = body?.name?.trim();
  const password = body?.password;
  if (!name) throw badRequest("name is required");
  if (password === undefined || password.length < MIN_PASSWORD_LENGTH) {
    throw badRequest(`password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  return { name, password };
}

export async function acceptInvitation(
  deps: Deps & { auth: Auth },
  input: AcceptInput,
): Promise<AcceptResult> {
  const { db, auth } = deps;
  const tokenHash = hashToken(input.token);

  // 0. Sans compte, un corps invalide est refusé avant de réserver l'invitation.
  const [pending] = await db
    .select({ email: schema.invitation.email })
    .from(schema.invitation)
    .where(
      and(
        eq(schema.invitation.tokenHash, tokenHash),
        isNull(schema.invitation.acceptedAt),
        isNull(schema.invitation.revokedAt),
        gt(schema.invitation.expiresAt, sql`now()`),
      ),
    );
  if (pending && !(await userByEmail(db, pending.email))) newAccountInput(input.body);

  // 1. Réservation atomique : une seule requête obtient la ligne.
  const [inv] = await db
    .update(schema.invitation)
    .set({ acceptedAt: sql`now()` })
    .where(
      and(
        eq(schema.invitation.tokenHash, tokenHash),
        isNull(schema.invitation.acceptedAt),
        isNull(schema.invitation.revokedAt),
        gt(schema.invitation.expiresAt, sql`now()`),
      ),
    )
    .returning();
  if (!inv) {
    const [known] = await db
      .select({ id: schema.invitation.id })
      .from(schema.invitation)
      .where(eq(schema.invitation.tokenHash, tokenHash));
    throw known ? gone("Invitation is no longer valid") : notFound("Invitation not found");
  }

  let createdUserId: string | null = null;
  try {
    let userId: string;
    let setCookie: string[] = [];

    const account = await userByEmail(db, inv.email);
    if (account) {
      // 2. Compte existant : la session doit appartenir à cet e-mail.
      const session = await auth.api.getSession({ headers: toHeaders(input.request) });
      if (!session || session.user.email.toLowerCase() !== inv.email.toLowerCase()) {
        throw forbidden("Sign in with the invited email to accept this invitation");
      }
      userId = account.id;
    } else {
      // 3. Pas de compte : création, puis ouverture de session.
      const { name, password } = newAccountInput(input.body);
      const created = await createCredentialUser(auth, { email: inv.email, name, password });
      userId = created.id;
      createdUserId = created.id;
      const { headers } = await auth.api.signInEmail({
        body: { email: inv.email, password },
        returnHeaders: true,
      });
      setCookie = headers.getSetCookie();
    }

    // 4. Membre avec le rôle et l'accès de l'invitation.
    await db.transaction(async (tx) => {
      const [already] = await tx
        .select({ id: schema.workspaceMember.id })
        .from(schema.workspaceMember)
        .where(
          and(
            eq(schema.workspaceMember.workspaceId, inv.workspaceId),
            eq(schema.workspaceMember.userId, userId),
          ),
        );
      if (already) throw conflict("Already a member");
      const memberId = createId();
      await tx.insert(schema.workspaceMember).values({
        id: memberId,
        workspaceId: inv.workspaceId,
        userId,
        roleId: inv.roleId,
        projectAccess: inv.projectIds ? "selected" : "all",
      });
      if (inv.projectIds?.length) {
        // Les projets supprimés depuis l'invitation n'ont plus de clé étrangère à honorer.
        const existing = await tx
          .select({ id: schema.project.id })
          .from(schema.project)
          .where(
            and(
              eq(schema.project.workspaceId, inv.workspaceId),
              inArray(schema.project.id, inv.projectIds),
            ),
          );
        if (existing.length > 0) {
          await tx
            .insert(schema.workspaceMemberProject)
            .values(existing.map((p) => ({ memberId, projectId: p.id })));
        }
      }
    });
    return { setCookie };
  } catch (err) {
    // 5. Aucun compte orphelin, et le lien reste utilisable.
    if (createdUserId) await db.delete(schema.user).where(eq(schema.user.id, createdUserId));
    await db
      .update(schema.invitation)
      .set({ acceptedAt: null })
      .where(eq(schema.invitation.id, inv.id));
    throw err;
  }
}
