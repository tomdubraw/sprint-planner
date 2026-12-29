import { createHash, randomBytes } from "node:crypto";
import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { and, asc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { AppDeps } from "../app";
import type { Auth } from "../auth/auth";
import { createCredentialUser, MIN_PASSWORD_LENGTH } from "../auth/auth";
import { badRequest, conflict, forbidden, gone, notFound } from "../errors";
import {
  assertCoversGrants,
  assertTargetWithinActorScope,
  assertWithinActorScope,
  canSeeProject,
  type Membership,
} from "../http/access";
import { getActiveSession } from "../http/auth-hooks";
import type { Mailer } from "../mailer";
import { asLocale, DEFAULT_LOCALE, invitationMail, type Locale } from "../mails";
import type { Tx } from "../tasks/done";
import { lockWorkspace, lockWorkspaceAs } from "../workspaces/lock";

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Une réservation plus ancienne (processus interrompu) ne bloque plus l'invitation. */
export const CLAIM_TTL_MS = 5 * 60 * 1000;

const claimFree = (now: Date) =>
  or(
    isNull(schema.invitation.claimedAt),
    lt(schema.invitation.claimedAt, new Date(now.getTime() - CLAIM_TTL_MS)),
  );

type Deps = Pick<AppDeps, "db" | "config" | "mailer">;

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");

/** Langue du destinataire s'il a un compte et une langue, sinon celle de l'invitant, sinon le français. */
async function invitationLocale(
  db: Pick<Db, "select">,
  email: string,
  inviterId: string,
): Promise<Locale> {
  const [[recipient], [inviter]] = await Promise.all([
    db
      .select({ locale: schema.user.locale })
      .from(schema.user)
      .where(eq(schema.user.email, email.toLowerCase())),
    db
      .select({ locale: schema.user.locale })
      .from(schema.user)
      .where(eq(schema.user.id, inviterId)),
  ]);
  return asLocale(recipient?.locale) ?? asLocale(inviter?.locale) ?? DEFAULT_LOCALE;
}

async function sendInvitationMail(
  deps: { db: Db; config: AppDeps["config"]; mailer: Mailer },
  input: { to: string; workspaceName: string; token: string; invitedBy: string },
) {
  const link = `${deps.config.APP_URL}/invitations/${input.token}`;
  const locale = await invitationLocale(deps.db, input.to, input.invitedBy);
  await deps.mailer.send({
    to: input.to,
    ...invitationMail(locale, { workspaceName: input.workspaceName, link }),
  });
}

async function projectIdsInWorkspace(
  db: Pick<Db, "select">,
  workspaceId: string,
  projectIds: string[],
) {
  const unique = [...new Set(projectIds)];
  if (unique.length === 0) return unique;
  const rows = await db
    .select({ id: schema.project.id })
    .from(schema.project)
    .where(and(eq(schema.project.workspaceId, workspaceId), inArray(schema.project.id, unique)));
  if (rows.length !== unique.length) throw badRequest("Unknown project");
  return unique;
}

export async function findRole(db: Pick<Db, "select">, workspaceId: string, roleKey: string) {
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
    /** Membre qui invite : borne rôle et projets accordés à ses propres droits et périmètre. */
    actorId?: string;
    /** Seule la création d'espace peut inviter un propriétaire. */
    allowOwner?: boolean;
  },
): Promise<{ id: string }> {
  const { db } = deps;
  const email = input.email.toLowerCase();
  if (input.roleKey === "owner" && !input.allowOwner) {
    throw badRequest("The owner role cannot be granted by invitation");
  }

  const { id, token, workspaceName } = await db.transaction(async (tx) => {
    const actor = input.actorId
      ? await lockWorkspaceAs(tx, input.actorId, input.workspaceId, "member.invite")
      : undefined;
    const role = await findRole(tx, input.workspaceId, input.roleKey);
    if (!role) throw badRequest("Unknown role");
    if (actor) {
      assertCoversGrants(actor, role.grants);
      assertWithinActorScope(actor, input.projectIds);
    }
    const projectIds = input.projectIds
      ? await projectIdsInWorkspace(tx, input.workspaceId, input.projectIds)
      : null;

    const [existing] = await tx
      .select({ id: schema.workspaceMember.id })
      .from(schema.workspaceMember)
      .innerJoin(schema.user, eq(schema.user.id, schema.workspaceMember.userId))
      .where(
        and(
          eq(schema.workspaceMember.workspaceId, input.workspaceId),
          eq(schema.user.email, email),
        ),
      );
    if (existing) throw conflict("Already a member");

    const [ws] = await tx
      .select({ name: schema.workspace.name })
      .from(schema.workspace)
      .where(eq(schema.workspace.id, input.workspaceId));
    if (!ws) throw notFound("Workspace not found");

    const token = newToken();
    const id = createId();
    await tx.insert(schema.invitation).values({
      id,
      workspaceId: input.workspaceId,
      email,
      roleId: role.id,
      projectIds,
      tokenHash: hashToken(token),
      invitedBy: input.invitedBy,
      expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
    });
    return { id, token, workspaceName: ws.name };
  });
  await sendInvitationMail(deps, {
    to: email,
    workspaceName,
    token,
    invitedBy: input.invitedBy,
  });
  return { id };
}

export async function listPendingInvitations(db: Db, viewer: Membership) {
  const { workspaceId } = viewer;
  const rows = await db
    .select({
      id: schema.invitation.id,
      email: schema.invitation.email,
      roleKey: schema.role.key,
      roleName: schema.role.name,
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

/** Invitation en attente, rôle compris, lue sous le verrou ; le plafond et le périmètre de l'acteur s'y appliquent. */
async function loadManageableInvitation(
  tx: Tx,
  actor: Membership,
  workspaceId: string,
  id: string,
) {
  const [inv] = await tx
    .select({
      id: schema.invitation.id,
      email: schema.invitation.email,
      invitedBy: schema.invitation.invitedBy,
      projectIds: schema.invitation.projectIds,
      acceptedAt: schema.invitation.acceptedAt,
      revokedAt: schema.invitation.revokedAt,
      roleGrants: schema.role.grants,
    })
    .from(schema.invitation)
    .innerJoin(schema.role, eq(schema.role.id, schema.invitation.roleId))
    .where(and(eq(schema.invitation.id, id), eq(schema.invitation.workspaceId, workspaceId)));
  if (!inv) throw notFound("Invitation not found");
  if (inv.acceptedAt || inv.revokedAt) throw gone("Invitation is no longer pending");
  assertCoversGrants(actor, inv.roleGrants);
  assertTargetWithinActorScope(actor, inv.projectIds);
  return inv;
}

export async function revokeInvitation(db: Db, actorId: string, workspaceId: string, id: string) {
  await db.transaction(async (tx) => {
    const actor = await lockWorkspaceAs(tx, actorId, workspaceId, "member.invite");
    const inv = await loadManageableInvitation(tx, actor, workspaceId, id);
    await tx
      .update(schema.invitation)
      .set({ revokedAt: new Date() })
      .where(eq(schema.invitation.id, inv.id));
  });
}

export async function resendInvitation(
  deps: Deps,
  actorId: string,
  workspaceId: string,
  id: string,
) {
  const token = newToken();
  const { email, workspaceName, invitedBy } = await deps.db.transaction(async (tx) => {
    const actor = await lockWorkspaceAs(tx, actorId, workspaceId, "member.invite");
    const inv = await loadManageableInvitation(tx, actor, workspaceId, id);
    // Un nouveau lien relance aussi une réservation restée en suspens.
    await tx
      .update(schema.invitation)
      .set({
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
        claimedAt: null,
      })
      .where(eq(schema.invitation.id, inv.id));
    const [ws] = await tx
      .select({ name: schema.workspace.name })
      .from(schema.workspace)
      .where(eq(schema.workspace.id, workspaceId));
    return { email: inv.email, workspaceName: ws?.name ?? "", invitedBy: inv.invitedBy };
  });
  await sendInvitationMail(deps, { to: email, workspaceName, token, invitedBy });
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
  body: { name?: string; password?: string; locale?: Locale } | null | undefined;
  request: import("fastify").FastifyRequest;
};

export type AcceptResult = { setCookie: string[]; workspaceId: string };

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

async function joinWorkspace(tx: Tx, invitationId: string, userId: string) {
  const [ref] = await tx
    .select({ workspaceId: schema.invitation.workspaceId })
    .from(schema.invitation)
    .where(eq(schema.invitation.id, invitationId));
  if (!ref || !(await lockWorkspace(tx, ref.workspaceId))) {
    throw gone("Invitation is no longer valid");
  }
  const [inv] = await tx
    .select()
    .from(schema.invitation)
    .where(
      and(
        eq(schema.invitation.id, invitationId),
        isNull(schema.invitation.acceptedAt),
        isNull(schema.invitation.revokedAt),
      ),
    );
  if (!inv) throw gone("Invitation is no longer valid");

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
  // Avant l'appartenance, qui verrouille le compte : un démarrage de sprint prend les projets, puis
  // les comptes. Les projets supprimés depuis l'invitation n'ont plus de clé étrangère à honorer.
  const projects = inv.projectIds?.length
    ? await tx
        .select({ id: schema.project.id })
        .from(schema.project)
        .where(
          and(
            eq(schema.project.workspaceId, inv.workspaceId),
            inArray(schema.project.id, inv.projectIds),
          ),
        )
        .orderBy(asc(schema.project.id))
        .for("key share")
    : [];
  const memberId = createId();
  await tx.insert(schema.workspaceMember).values({
    id: memberId,
    workspaceId: inv.workspaceId,
    userId,
    roleId: inv.roleId,
    projectAccess: inv.projectIds ? "selected" : "all",
  });
  if (projects.length > 0) {
    await tx
      .insert(schema.workspaceMemberProject)
      .values(projects.map((p) => ({ memberId, projectId: p.id })));
  }
  await tx
    .update(schema.invitation)
    .set({ acceptedAt: sql`now()` })
    .where(eq(schema.invitation.id, inv.id));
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
        claimFree(new Date()),
        isNull(schema.invitation.acceptedAt),
        isNull(schema.invitation.revokedAt),
        gt(schema.invitation.expiresAt, sql`now()`),
      ),
    );
  if (pending && !(await userByEmail(db, pending.email))) newAccountInput(input.body);

  const claimedAt = new Date();
  // 1. Réservation atomique : une seule requête obtient la ligne.
  const [inv] = await db
    .update(schema.invitation)
    .set({ claimedAt })
    .where(
      and(
        eq(schema.invitation.tokenHash, tokenHash),
        claimFree(claimedAt),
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
      const session = await getActiveSession(auth, input.request);
      if (!session || session.user.email.toLowerCase() !== inv.email.toLowerCase()) {
        throw forbidden("Sign in with the invited email to accept this invitation");
      }
      userId = account.id;
    } else {
      // 3. Pas de compte : création, puis ouverture de session.
      const { name, password } = newAccountInput(input.body);
      const created = await createCredentialUser(auth, {
        email: inv.email,
        name,
        password,
        locale: input.body?.locale,
      });
      userId = created.id;
      createdUserId = created.id;
      const { headers } = await auth.api.signInEmail({
        body: { email: inv.email, password },
        returnHeaders: true,
      });
      setCookie = headers.getSetCookie();
    }

    // 4. Sous le verrou d'espace : l'invitation est relue (rôle, projets, annulation), puis
    // l'appartenance et `accepted_at` sont posés ensemble.
    await db.transaction((tx) => joinWorkspace(tx, inv.id, userId));
    return { setCookie, workspaceId: inv.workspaceId };
  } catch (err) {
    // 5. Aucun compte orphelin, et le lien reste utilisable : on ne libère que notre réservation.
    try {
      if (createdUserId) await db.delete(schema.user).where(eq(schema.user.id, createdUserId));
    } finally {
      await db
        .update(schema.invitation)
        .set({ claimedAt: null })
        .where(
          and(
            eq(schema.invitation.id, inv.id),
            eq(schema.invitation.claimedAt, claimedAt),
            isNull(schema.invitation.acceptedAt),
          ),
        );
    }
    throw err;
  }
}
