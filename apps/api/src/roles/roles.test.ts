import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { BUILT_IN_ROLES, type Grants } from "@sp/permissions";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { holdTx, waitsForLock } from "../testing/tx-hold";
import { createRole, deleteRole, updateRole } from "./service";

type Ctx = Awaited<ReturnType<typeof createTestContext>>;
type RoleBody = {
  key: string;
  name: string;
  builtIn: boolean;
  grants: Grants;
  memberCount: number;
  pendingInvitationCount: number;
  canAssign: boolean;
  canEdit: boolean;
};

/** Statut, code ET message : les clients s'appuient sur le corps d'erreur uniforme. */
function expectError(
  res: { statusCode: number; json: () => unknown },
  status: number,
  code: string,
  message: string,
) {
  expect(res.statusCode).toBe(status);
  expect((res.json() as { error: unknown }).error).toEqual({ code, message });
}

const clientGrants: Grants = {
  "task.create_backlog": "all",
  "task.update": "own",
  "task.delete": "own",
  "comment.create": "all",
  "comment.update": "own",
  "comment.delete": "own",
};

/** Peut gérer les rôles et les membres, mais pas tout ce que fait un administrateur. */
const managerGrants: Grants = {
  "role.manage": "all",
  "member.update": "all",
  "task.create_backlog": "all",
  "task.update": "all",
};

describe("custom roles", () => {
  let ctx: Ctx;
  let root: string;
  let n = 0;

  beforeAll(async () => {
    ctx = await createTestContext();
    await createUser(ctx, { email: "root@example.com", superAdmin: true });
    root = await signIn(ctx.app, "root@example.com");
  });
  afterAll(() => ctx.close());

  const call = (
    cookie: string | undefined,
    method: "GET" | "POST" | "PATCH" | "DELETE",
    url: string,
    payload?: object,
  ) => ctx.app.inject({ method, url, headers: cookie ? { cookie } : {}, payload });

  async function setup() {
    n++;
    const ownerEmail = `role-owner${n}@example.com`;
    const owner = await createUser(ctx, { email: ownerEmail });
    const ws = (await call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail })).json()
      .id as string;
    const cookie = await signIn(ctx.app, ownerEmail);
    const project = async (key: string) =>
      (await call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: key, key })).json() as {
        id: string;
      };
    const web = await project("WEB");
    const int = await project("INT");
    const base = `/api/workspaces/${ws}/roles`;
    const list = (c: string) => call(c, "GET", base);
    const listBody = async (c: string) => (await list(c)).json() as RoleBody[];
    const create = (c: string, body: object) => call(c, "POST", base, body);
    const patch = (c: string, key: string, body: object) =>
      call(c, "PATCH", `${base}/${key}`, body);
    const remove = (c: string, key: string, replacementKey?: string) =>
      call(
        c,
        "DELETE",
        `${base}/${key}${replacementKey ? `?replacementKey=${replacementKey}` : ""}`,
      );
    const dbRole = async (key: string) =>
      (
        await ctx.db
          .select()
          .from(schema.role)
          .where(and(eq(schema.role.workspaceId, ws), eq(schema.role.key, key)))
      )[0];
    const customRole = async (key: string, grants: Grants, name = key) => {
      await ctx.db
        .insert(schema.role)
        .values({ id: createId(), workspaceId: ws, key, name, grants });
    };
    const member = async (roleKey: string, projectIds: string[] | null = null) => {
      n++;
      const email = `role-m${n}@example.com`;
      const user = await createUser(ctx, { email });
      await addMember(ctx, { workspaceId: ws, userId: user.id, roleKey, projectIds });
      return { email, user, cookie: await signIn(ctx.app, email) };
    };
    const roleKeyOf = async (userId: string) =>
      (
        await ctx.db
          .select({ key: schema.role.key })
          .from(schema.workspaceMember)
          .innerJoin(schema.role, eq(schema.role.id, schema.workspaceMember.roleId))
          .where(
            and(
              eq(schema.workspaceMember.workspaceId, ws),
              eq(schema.workspaceMember.userId, userId),
            ),
          )
      )[0]?.key;
    /** Invitation posée en base : `state` règle expirée, acceptée ou annulée. */
    const invitationRow = async (
      roleKey: string,
      state: "pending" | "expired" | "accepted" | "revoked" = "pending",
    ) => {
      const role = await dbRole(roleKey);
      n++;
      const id = createId();
      await ctx.db.insert(schema.invitation).values({
        id,
        workspaceId: ws,
        email: `role-inv${n}@example.com`,
        roleId: role?.id as string,
        projectIds: null,
        tokenHash: createId(),
        invitedBy: owner.id,
        expiresAt:
          state === "expired" ? new Date(Date.now() - 60_000) : new Date(Date.now() + 3_600_000),
        acceptedAt: state === "accepted" ? new Date() : null,
        revokedAt: state === "revoked" ? new Date() : null,
      });
      return id;
    };
    const invitationRole = async (id: string) =>
      (
        await ctx.db
          .select({ key: schema.role.key })
          .from(schema.invitation)
          .innerJoin(schema.role, eq(schema.role.id, schema.invitation.roleId))
          .where(eq(schema.invitation.id, id))
      )[0]?.key;
    const lockWorkspace = (tx: Parameters<Parameters<typeof holdTx>[1]>[0]) =>
      tx.execute(sql`select id from workspace where id = ${ws} for no key update`);
    return {
      ws,
      owner,
      cookie,
      web,
      int,
      list,
      listBody,
      create,
      patch,
      remove,
      dbRole,
      customRole,
      member,
      roleKeyOf,
      invitationRow,
      invitationRole,
      lockWorkspace,
    };
  }

  describe("listing", () => {
    it("is open to role.manage, member.invite or member.update, forbidden otherwise, 404 outside the workspace", async () => {
      const s = await setup();
      await s.customRole("invite-only", { "member.invite": "all" });
      await s.customRole("update-only", { "member.update": "all" });
      await s.customRole("manage-only", { "role.manage": "all" });
      for (const key of ["invite-only", "update-only", "manage-only"]) {
        const m = await s.member(key);
        expect((await s.list(m.cookie)).statusCode, key).toBe(200);
      }
      const reader = await s.member("reader");
      const denied = await s.list(reader.cookie);
      expectError(denied, 403, "FORBIDDEN", "Missing permission");
      const stranger = await createUser(ctx, { email: `role-stranger${n}@example.com` });
      void stranger;
      const outside = await signIn(ctx.app, `role-stranger${n}@example.com`);
      expect((await s.list(outside)).statusCode).toBe(404);
      expect((await call(undefined, "GET", `/api/workspaces/${s.ws}/roles`)).statusCode).toBe(401);
    });

    it("lists built-in roles first in a fixed order, then custom roles by name, with their rights", async () => {
      const s = await setup();
      await s.create(s.cookie, { name: "Zèbre", grants: {} });
      await s.create(s.cookie, { name: "alpha", grants: clientGrants });
      await s.create(s.cookie, { name: "Beta", grants: {} });
      const roles = await s.listBody(s.cookie);
      expect(roles.map((r) => r.name)).toEqual([
        BUILT_IN_ROLES.owner.name,
        BUILT_IN_ROLES.admin.name,
        BUILT_IN_ROLES.editor.name,
        BUILT_IN_ROLES.reader.name,
        "alpha",
        "Beta",
        "Zèbre",
      ]);
      expect(roles.slice(0, 4).map((r) => [r.key, r.builtIn])).toEqual([
        ["owner", true],
        ["admin", true],
        ["editor", true],
        ["reader", true],
      ]);
      expect(roles[4]?.builtIn).toBe(false);
      expect(roles[4]?.grants).toEqual(clientGrants);
      expect(roles[1]?.grants).toEqual(BUILT_IN_ROLES.admin.grants);
    });

    it("counts members and pending invitations, expired ones included, accepted and revoked ones excluded", async () => {
      const s = await setup();
      await s.customRole("ct", {});
      await s.member("ct");
      await s.member("ct");
      await s.member("editor");
      await s.invitationRow("ct", "pending");
      await s.invitationRow("ct", "expired");
      await s.invitationRow("ct", "accepted");
      await s.invitationRow("ct", "revoked");
      await s.invitationRow("reader", "expired");
      const roles = await s.listBody(s.cookie);
      const by = (key: string) => roles.find((r) => r.key === key);
      expect([by("ct")?.memberCount, by("ct")?.pendingInvitationCount]).toEqual([2, 2]);
      expect([by("owner")?.memberCount, by("owner")?.pendingInvitationCount]).toEqual([1, 0]);
      expect([by("editor")?.memberCount, by("editor")?.pendingInvitationCount]).toEqual([1, 0]);
      expect([by("reader")?.memberCount, by("reader")?.pendingInvitationCount]).toEqual([0, 1]);
    });

    it("tells the caller which roles they can assign and edit", async () => {
      const s = await setup();
      await s.customRole("gestionnaire", managerGrants);
      await s.customRole("other", { "task.update": "own" });
      const mgr = await s.member("gestionnaire");
      const flags = (roles: RoleBody[]) =>
        Object.fromEntries(roles.map((r) => [r.key, [r.canAssign, r.canEdit]]));

      expect(flags(await s.listBody(mgr.cookie))).toEqual({
        owner: [false, false],
        admin: [false, false],
        editor: [false, false],
        reader: [true, true],
        gestionnaire: [true, false],
        other: [true, true],
      });
      expect(flags(await s.listBody(s.cookie))).toMatchObject({
        owner: [false, false],
        admin: [true, true],
        gestionnaire: [true, true],
      });
    });

    it("never offers editing to a member limited to some projects", async () => {
      const s = await setup();
      await s.customRole("gestionnaire", managerGrants);
      const limited = await s.member("gestionnaire", [s.web.id]);
      const roles = await s.listBody(limited.cookie);
      expect(roles.every((r) => r.canEdit === false)).toBe(true);
      expect(roles.find((r) => r.key === "reader")?.canAssign).toBe(true);
    });

    it("lets a super-admin who is a member edit the role they carry", async () => {
      const s = await setup();
      await s.customRole("gestionnaire", managerGrants);
      const su = await createUser(ctx, { email: `role-su${n}@example.com`, superAdmin: true });
      await addMember(ctx, { workspaceId: s.ws, userId: su.id, roleKey: "gestionnaire" });
      const cookie = await signIn(ctx.app, `role-su${n}@example.com`);
      const mine = (await s.listBody(cookie)).find((r) => r.key === "gestionnaire");
      expect(mine?.canEdit).toBe(true);
      expect((await s.patch(cookie, "gestionnaire", { grants: {} })).statusCode).toBe(200);
    });
  });

  describe("listing, owner and tie-breaks", () => {
    it("never offers the owner role, even to a super-admin who owns the workspace", async () => {
      const s = await setup();
      const su = await createUser(ctx, { email: `role-suo${n}@example.com`, superAdmin: true });
      await addMember(ctx, { workspaceId: s.ws, userId: su.id, roleKey: "owner" });
      const cookie = await signIn(ctx.app, `role-suo${n}@example.com`);
      const owner = (await s.listBody(cookie)).find((r) => r.key === "owner");
      expect([owner?.canAssign, owner?.canEdit]).toEqual([false, false]);
    });

    it("orders names that differ only by accents by role key, not by accent", async () => {
      const s = await setup();
      // Même nom pour le tri insensible aux accents : la clé tranche, pas l'accent.
      await ctx.db.insert(schema.role).values([
        { id: createId(), workspaceId: s.ws, key: "a-accent", name: "Eté", grants: {} },
        { id: createId(), workspaceId: s.ws, key: "b-plain", name: "Ete", grants: {} },
      ]);
      const names = (await s.listBody(s.cookie)).slice(4).map((r) => r.name);
      expect(names).toEqual(["Eté", "Ete"]);
    });
  });

  describe("creation", () => {
    it("creates the Client demandeur role, whose carrier is bounded as configured", async () => {
      const s = await setup();
      const res = await s.create(s.cookie, { name: "Client demandeur", grants: clientGrants });
      expect(res.statusCode).toBe(201);
      const body = res.json() as RoleBody;
      expect(body).toMatchObject({
        name: "Client demandeur",
        builtIn: false,
        grants: clientGrants,
        memberCount: 0,
        pendingInvitationCount: 0,
        canAssign: true,
        canEdit: true,
      });
      expect(body.key).toMatch(/\S/);
      expect(["owner", "admin", "editor", "reader"]).not.toContain(body.key);
      expect((await s.dbRole(body.key))?.grants).toEqual(clientGrants);

      const client = await s.member(body.key);
      const sprint = (
        await call(s.cookie, "POST", `/api/projects/${s.web.id}/sprints`, {})
      ).json() as { id: string };
      const created = await call(client.cookie, "POST", `/api/projects/${s.web.id}/tasks`, {
        title: "Ma demande",
      });
      expect(created.statusCode).toBe(201);
      const mine = created.json() as { id: string };
      expect(
        (await call(client.cookie, "PATCH", `/api/tasks/${mine.id}`, { title: "Ma demande v2" }))
          .statusCode,
      ).toBe(200);
      const others = (
        await call(s.cookie, "POST", `/api/projects/${s.web.id}/tasks`, { title: "Interne" })
      ).json() as { id: string };
      expect(
        (await call(client.cookie, "PATCH", `/api/tasks/${others.id}`, { title: "Piraté" }))
          .statusCode,
      ).toBe(403);
      expect(
        (
          await call(client.cookie, "POST", `/api/projects/${s.web.id}/tasks`, {
            title: "Dans le sprint",
            sprintId: sprint.id,
          })
        ).statusCode,
      ).toBe(403);
    });

    it("rejects an empty or 51-character name, accepts 50", async () => {
      const s = await setup();
      for (const name of ["", "   ", "x".repeat(51)]) {
        expect((await s.create(s.cookie, { name, grants: {} })).statusCode, name).toBe(400);
      }
      expect((await s.create(s.cookie, { name: "x".repeat(50), grants: {} })).statusCode).toBe(201);
    });

    it("answers 409 to a name already used, in another case, or by a built-in role", async () => {
      const s = await setup();
      expect((await s.create(s.cookie, { name: "Client", grants: {} })).statusCode).toBe(201);
      for (const name of ["Client", "CLIENT", " client ", BUILT_IN_ROLES.editor.name]) {
        const res = await s.create(s.cookie, { name, grants: {} });
        expect(res.statusCode, name).toBe(409);
        expectError(res, 409, "CONFLICT", "Role name already used");
      }
      const names = (await s.listBody(s.cookie)).map((r) => r.name.toLowerCase());
      expect(names.filter((x) => x === "client")).toHaveLength(1);
      expect(names.filter((x) => x === BUILT_IN_ROLES.editor.name.toLowerCase())).toHaveLength(1);
    });

    it("can reuse a name in another workspace", async () => {
      const s1 = await setup();
      const s2 = await setup();
      expect((await s1.create(s1.cookie, { name: "Partagé", grants: {} })).statusCode).toBe(201);
      expect((await s2.create(s2.cookie, { name: "Partagé", grants: {} })).statusCode).toBe(201);
    });

    it("rejects impossible grants with 400 and creates nothing", async () => {
      const s = await setup();
      const before = (await s.listBody(s.cookie)).length;
      expectError(
        await s.create(s.cookie, { name: "Impossible", grants: { "workspace.delete": "all" } }),
        400,
        "VALIDATION",
        "Permission workspace.delete cannot be granted",
      );
      for (const grants of [
        { "workspace.delete": "all" },
        { "does.not.exist": "all" },
        { "sprint.start": "own" },
        { "task.update": "sometimes" },
      ]) {
        const res = await s.create(s.cookie, { name: "Impossible", grants });
        expect(res.statusCode, JSON.stringify(grants)).toBe(400);
      }
      expect(await s.listBody(s.cookie)).toHaveLength(before);
    });

    it("refuses a right the actor does not hold, or hold only as own, with 403", async () => {
      const s = await setup();
      await s.customRole("gestionnaire", managerGrants);
      await s.customRole("own-manager", { "role.manage": "all", "task.update": "own" });
      const mgr = await s.member("gestionnaire");
      const ownMgr = await s.member("own-manager");
      const before = (await s.listBody(s.cookie)).length;
      const beyond = await s.create(mgr.cookie, {
        name: "Plus",
        grants: { "sprint.start": "all" },
      });
      expectError(beyond, 403, "FORBIDDEN", "Missing permission");
      const widerScope = await s.create(mgr.cookie, {
        name: "Autre",
        grants: { "comment.update": "own" },
      });
      expect(widerScope.statusCode).toBe(403);
      expect(
        (await s.create(ownMgr.cookie, { name: "Large", grants: { "task.update": "all" } }))
          .statusCode,
      ).toBe(403);
      expect(
        (await s.create(ownMgr.cookie, { name: "Étroit", grants: { "task.update": "own" } }))
          .statusCode,
      ).toBe(201);
      expect(await s.listBody(s.cookie)).toHaveLength(before + 1);
      expect(
        (await s.create(mgr.cookie, { name: "Dans mon plafond", grants: { "task.update": "own" } }))
          .statusCode,
      ).toBe(201);
    });

    it("refuses without role.manage and to a member limited to some projects", async () => {
      const s = await setup();
      await s.customRole("inviter", { "member.invite": "all" });
      await s.customRole("gestionnaire", managerGrants);
      const inviter = await s.member("inviter");
      const limited = await s.member("gestionnaire", [s.web.id]);
      expectError(
        await s.create(inviter.cookie, { name: "A", grants: {} }),
        403,
        "FORBIDDEN",
        "Missing permission",
      );
      expectError(
        await s.create(limited.cookie, { name: "B", grants: {} }),
        403,
        "FORBIDDEN",
        "Missing permission",
      );
      const stranger = await createUser(ctx, { email: `role-out${n}@example.com` });
      void stranger;
      const outside = await signIn(ctx.app, `role-out${n}@example.com`);
      expect((await s.create(outside, { name: "C", grants: {} })).statusCode).toBe(404);
      expect(await s.listBody(s.cookie)).toHaveLength(6);
    });
  });

  describe("modification", () => {
    it("renames and changes the rights, effective on the carrier's next request", async () => {
      const s = await setup();
      const key = (
        (await s.create(s.cookie, { name: "Client", grants: clientGrants })).json() as RoleBody
      ).key;
      const client = await s.member(key);
      const post = () =>
        call(client.cookie, "POST", `/api/projects/${s.web.id}/tasks`, { title: "Demande" });
      expect((await post()).statusCode).toBe(201);

      const res = await s.patch(s.cookie, key, { name: "Client lecteur", grants: {} });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ key, name: "Client lecteur", grants: {}, memberCount: 1 });
      expect((await post()).statusCode).toBe(403);
      expect((await s.dbRole(key))?.name).toBe("Client lecteur");

      const grantsOnly = await s.patch(s.cookie, key, { grants: clientGrants });
      expect(grantsOnly.json()).toMatchObject({ name: "Client lecteur", grants: clientGrants });
      expect((await post()).statusCode).toBe(201);
    });

    it("lets a built-in role change its rights but never its name", async () => {
      const s = await setup();
      const res = await s.patch(s.cookie, "reader", { grants: { "comment.create": "all" } });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        key: "reader",
        builtIn: true,
        name: BUILT_IN_ROLES.reader.name,
        grants: { "comment.create": "all" },
      });
      const rename = await s.patch(s.cookie, "editor", { name: "Rédacteur" });
      expectError(rename, 400, "VALIDATION", "A built-in role cannot be renamed");
      // Renvoyer le nom d'origine (le formulaire envoie tout) n'est pas un renommage.
      const same = await s.patch(s.cookie, "editor", {
        name: BUILT_IN_ROLES.editor.name,
        grants: { "comment.create": "all" },
      });
      expect(same.statusCode).toBe(200);
      expect((await s.dbRole("editor"))?.grants).toEqual({ "comment.create": "all" });
      expect((await s.dbRole("editor"))?.name).toBe(BUILT_IN_ROLES.editor.name);
    });

    it("never modifies the owner role, not even for a super-admin", async () => {
      const s = await setup();
      for (const body of [{ grants: {} }, { name: "Chef" }]) {
        const res = await s.patch(s.cookie, "owner", body);
        expectError(res, 400, "VALIDATION", "The owner role cannot be modified");
        expect(
          (await call(root, "PATCH", `/api/workspaces/${s.ws}/roles/owner`, body)).statusCode,
        ).toBe(400);
      }
      expect((await s.dbRole("owner"))?.grants).toEqual(BUILT_IN_ROLES.owner.grants);
    });

    it("refuses to modify the role one carries, but a member super-admin may", async () => {
      const s = await setup();
      await s.customRole("gestionnaire", managerGrants);
      const mgr = await s.member("gestionnaire");
      const res = await s.patch(mgr.cookie, "gestionnaire", { grants: { "role.manage": "all" } });
      expectError(res, 400, "VALIDATION", "You cannot modify the role you carry");
      expect((await s.dbRole("gestionnaire"))?.grants).toEqual(managerGrants);
    });

    it("refuses a role beyond the actor's rights, even to reduce it, and a target grant beyond them", async () => {
      const s = await setup();
      await s.customRole("gestionnaire", managerGrants);
      const mgr = await s.member("gestionnaire");
      const reduce = await s.patch(mgr.cookie, "admin", { grants: {} });
      expectError(reduce, 403, "FORBIDDEN", "Missing permission");
      expect((await s.dbRole("admin"))?.grants).toEqual(BUILT_IN_ROLES.admin.grants);
      const raise = await s.patch(mgr.cookie, "reader", { grants: { "sprint.start": "all" } });
      expect(raise.statusCode).toBe(403);
      expect((await s.dbRole("reader"))?.grants).toEqual({});
      expect(
        (await s.patch(mgr.cookie, "reader", { grants: { "task.update": "own" } })).statusCode,
      ).toBe(200);
    });

    it("refuses an empty patch with 400 and leaves the role unchanged", async () => {
      const s = await setup();
      const created = (
        await s.create(s.cookie, { name: "Stable", grants: clientGrants })
      ).json() as RoleBody;
      const res = await s.patch(s.cookie, created.key, {});
      expectError(res, 400, "VALIDATION", "/ Provide a name or grants");
      const row = await s.dbRole(created.key);
      expect([row?.name, row?.grants]).toEqual(["Stable", clientGrants]);
    });

    it("answers 403 without role.manage whatever the role key, and 404 with it for an unknown key", async () => {
      const s = await setup();
      await s.customRole("inviter", { "member.invite": "all" });
      const inviter = await s.member("inviter");
      for (const key of ["nope", "reader", "owner"]) {
        expectError(
          await s.patch(inviter.cookie, key, { name: "X" }),
          403,
          "FORBIDDEN",
          "Missing permission",
        );
        expectError(await s.remove(inviter.cookie, key), 403, "FORBIDDEN", "Missing permission");
      }
      expectError(
        await s.patch(s.cookie, "nope", { name: "X" }),
        404,
        "NOT_FOUND",
        "Role not found",
      );
      expectError(await s.remove(s.cookie, "nope"), 404, "NOT_FOUND", "Role not found");
    });

    it("answers 404 for an unknown role or a role of another workspace", async () => {
      const s = await setup();
      const other = await setup();
      const foreign = (
        await other.create(other.cookie, { name: "Étranger", grants: {} })
      ).json() as RoleBody;
      expectError(
        await s.patch(s.cookie, foreign.key, { name: "Pris" }),
        404,
        "NOT_FOUND",
        "Role not found",
      );
      expectError(
        await s.patch(s.cookie, "nope", { name: "Pris" }),
        404,
        "NOT_FOUND",
        "Role not found",
      );
      expectError(await s.remove(s.cookie, foreign.key), 404, "NOT_FOUND", "Role not found");
      expect((await other.dbRole(foreign.key))?.name).toBe("Étranger");
    });

    it("refuses 409 for a name already taken by another role, validates grants and limited actors", async () => {
      const s = await setup();
      await s.create(s.cookie, { name: "Un", grants: {} });
      const two = (await s.create(s.cookie, { name: "Deux", grants: {} })).json() as RoleBody;
      expectError(
        await s.patch(s.cookie, two.key, { name: "UN" }),
        409,
        "CONFLICT",
        "Role name already used",
      );
      expect(
        (await s.patch(s.cookie, two.key, { name: BUILT_IN_ROLES.admin.name })).statusCode,
      ).toBe(409);
      expect((await s.patch(s.cookie, two.key, { name: "DEUX" })).statusCode).toBe(200);
      expect(
        (await s.patch(s.cookie, two.key, { grants: { "workspace.delete": "all" } })).statusCode,
      ).toBe(400);
      expect((await s.patch(s.cookie, two.key, { name: "" })).statusCode).toBe(400);
      await s.customRole("gestionnaire", managerGrants);
      const limited = await s.member("gestionnaire", [s.web.id]);
      expectError(
        await s.patch(limited.cookie, two.key, { name: "Trois" }),
        403,
        "FORBIDDEN",
        "Missing permission",
      );
      await s.customRole("inviter", { "member.invite": "all" });
      const inviter = await s.member("inviter");
      expect((await s.patch(inviter.cookie, two.key, { name: "Trois" })).statusCode).toBe(403);
    });
  });

  describe("deletion", () => {
    it("refuses to delete a built-in role", async () => {
      const s = await setup();
      for (const key of ["owner", "admin", "editor", "reader"]) {
        expectError(
          await s.remove(s.cookie, key),
          400,
          "VALIDATION",
          "A built-in role cannot be deleted",
        );
        expect(await s.dbRole(key)).toBeDefined();
      }
    });

    it("deletes an unused role", async () => {
      const s = await setup();
      const key = ((await s.create(s.cookie, { name: "Éphémère", grants: {} })).json() as RoleBody)
        .key;
      expect((await s.remove(s.cookie, key)).statusCode).toBe(204);
      expect(await s.dbRole(key)).toBeUndefined();
      expect((await s.remove(s.cookie, key)).statusCode).toBe(404);
    });

    it("answers 409 for a used role without replacement and changes nothing", async () => {
      const s = await setup();
      await s.customRole("ct", {});
      const m = await s.member("ct");
      const inv = await s.invitationRow("ct", "pending");
      const res = await s.remove(s.cookie, "ct");
      expectError(res, 409, "CONFLICT", "Role is in use: choose a replacement role");
      expect(await s.dbRole("ct")).toBeDefined();
      expect(await s.roleKeyOf(m.user.id)).toBe("ct");
      expect(await s.invitationRole(inv)).toBe("ct");
    });

    it("counts a member alone as a use", async () => {
      const s = await setup();
      await s.customRole("ct", {});
      const m = await s.member("ct");
      expectError(
        await s.remove(s.cookie, "ct"),
        409,
        "CONFLICT",
        "Role is in use: choose a replacement role",
      );
      expect(await s.roleKeyOf(m.user.id)).toBe("ct");
    });

    it("counts an expired invitation alone as a use", async () => {
      const s = await setup();
      await s.customRole("ct", {});
      const inv = await s.invitationRow("ct", "expired");
      expect((await s.remove(s.cookie, "ct")).statusCode).toBe(409);
      expect(await s.invitationRole(inv)).toBe("ct");
    });

    it("moves members and invitations to the replacement role", async () => {
      const s = await setup();
      await s.customRole("ct", {});
      const m1 = await s.member("ct", [s.web.id]);
      const m2 = await s.member("ct");
      const pending = await s.invitationRow("ct", "pending");
      const expired = await s.invitationRow("ct", "expired");
      const accepted = await s.invitationRow("ct", "accepted");
      const revoked = await s.invitationRow("ct", "revoked");
      const bystander = await s.member("editor");
      const res = await s.remove(s.cookie, "ct", "editor");
      expect(res.statusCode).toBe(204);
      expect(await s.dbRole("ct")).toBeUndefined();
      for (const u of [m1.user.id, m2.user.id, bystander.user.id]) {
        expect(await s.roleKeyOf(u)).toBe("editor");
      }
      for (const inv of [pending, expired, accepted, revoked]) {
        expect(await s.invitationRole(inv)).toBe("editor");
      }
      const editor = (await s.listBody(s.cookie)).find((r) => r.key === "editor");
      expect([editor?.memberCount, editor?.pendingInvitationCount]).toEqual([3, 2]);
      const [access] = await ctx.db
        .select({ access: schema.workspaceMember.projectAccess })
        .from(schema.workspaceMember)
        .where(eq(schema.workspaceMember.userId, m1.user.id));
      expect(access?.access).toBe("selected");
    });

    it("refuses an impossible replacement with 400 and changes nothing", async () => {
      const s = await setup();
      await s.customRole("ct", {});
      const m = await s.member("ct");
      const reasons = {
        owner: "The owner role cannot be a replacement",
        ct: "A role cannot replace itself",
        unknown: "Unknown role",
      };
      for (const [replacement, message] of Object.entries(reasons)) {
        expectError(await s.remove(s.cookie, "ct", replacement), 400, "VALIDATION", message);
      }
      expect(await s.roleKeyOf(m.user.id)).toBe("ct");
      expect(await s.dbRole("ct")).toBeDefined();
    });

    it("refuses with 403 a role or a replacement beyond the actor's rights", async () => {
      const s = await setup();
      await s.customRole("gestionnaire", managerGrants);
      await s.customRole("ct", { "task.update": "own" });
      const mgr = await s.member("gestionnaire");
      const m = await s.member("ct");
      expectError(
        await s.remove(mgr.cookie, "ct", "admin"),
        403,
        "FORBIDDEN",
        "Missing permission",
      );
      expect(await s.roleKeyOf(m.user.id)).toBe("ct");
      await s.customRole("big", { "sprint.start": "all" });
      expect((await s.remove(mgr.cookie, "big")).statusCode).toBe(403);
      expect(await s.dbRole("big")).toBeDefined();
      expect((await s.remove(mgr.cookie, "ct", "reader")).statusCode).toBe(204);
      expect(await s.roleKeyOf(m.user.id)).toBe("reader");
    });

    it("refuses to delete the role one carries, without role.manage, or when limited", async () => {
      const s = await setup();
      await s.customRole("gestionnaire", managerGrants);
      await s.customRole("ct", {});
      const mgr = await s.member("gestionnaire");
      expectError(
        await s.remove(mgr.cookie, "gestionnaire", "reader"),
        400,
        "VALIDATION",
        "You cannot modify the role you carry",
      );
      const limited = await s.member("gestionnaire", [s.web.id]);
      expectError(await s.remove(limited.cookie, "ct"), 403, "FORBIDDEN", "Missing permission");
      const reader = await s.member("reader");
      expect((await s.remove(reader.cookie, "ct")).statusCode).toBe(403);
      expect(await s.dbRole("ct")).toBeDefined();
    });

    it("moves an accepted invitation alone to Reader and deletes the role", async () => {
      const s = await setup();
      await s.customRole("ct", {});
      const accepted = await s.invitationRow("ct", "accepted");
      const revoked = await s.invitationRow("ct", "revoked");
      expect((await s.remove(s.cookie, "ct")).statusCode).toBe(204);
      expect(await s.invitationRole(accepted)).toBe("reader");
      expect(await s.invitationRole(revoked)).toBe("reader");
    });

    it("gives the replacement role to an expired invitation that was transferred, resent and accepted", async () => {
      const s = await setup();
      await s.customRole("ct", {});
      const email = `role-invitee${n}@example.com`;
      const invited = await call(s.cookie, "POST", `/api/workspaces/${s.ws}/invitations`, {
        email,
        roleKey: "ct",
        projectIds: null,
      });
      expect(invited.statusCode).toBe(201);
      const id = invited.json().id as string;
      await ctx.db
        .update(schema.invitation)
        .set({ expiresAt: new Date(Date.now() - 60_000) })
        .where(eq(schema.invitation.id, id));
      expect((await s.remove(s.cookie, "ct")).statusCode).toBe(409);
      expect((await s.remove(s.cookie, "ct", "editor")).statusCode).toBe(204);
      expect(
        (await call(s.cookie, "POST", `/api/workspaces/${s.ws}/invitations/${id}/resend`))
          .statusCode,
      ).toBe(204);
      const mail = [...ctx.mailer.sent].reverse().find((m) => m.to === email);
      const token = mail?.text.match(/\/invitations\/([A-Za-z0-9_-]+)/)?.[1];
      const accept = await call(undefined, "POST", `/api/invitations/${token}/accept`, {
        name: "Invité",
        password: "password-123",
      });
      expect(accept.statusCode).toBe(200);
      const [u] = await ctx.db.select().from(schema.user).where(eq(schema.user.email, email));
      expect(await s.roleKeyOf(u?.id as string)).toBe("editor");
    });
  });

  describe("names given to the service directly", () => {
    it("trims a name on creation and on rename", async () => {
      const s = await setup();
      const created = await createRole(ctx.db, s.owner.id, s.ws, { name: "  Espacé ", grants: {} });
      expect(created.name).toBe("Espacé");
      expect((await s.dbRole(created.key))?.name).toBe("Espacé");
      const renamed = await updateRole(ctx.db, s.owner.id, s.ws, created.key, {
        name: "  Renommé  ",
      });
      expect(renamed.name).toBe("Renommé");
      expect((await s.dbRole(created.key))?.name).toBe("Renommé");
      // Le nom rogné est bien celui qui est comparé : ne pas se heurter à soi-même.
      const same = await updateRole(ctx.db, s.owner.id, s.ws, created.key, { name: " renommé " });
      expect(same.name).toBe("renommé");
    });
  });

  describe("roleName beside every roleKey", () => {
    it("is returned by workspaces, members and pending invitations, capabilities unchanged", async () => {
      const s = await setup();
      await s.create(s.cookie, { name: "Client demandeur", grants: clientGrants });
      const key = (await s.listBody(s.cookie)).find((r) => r.name === "Client demandeur")
        ?.key as string;
      const client = await s.member(key);
      await s.invitationRow(key, "pending");

      const workspaces = (await call(client.cookie, "GET", "/api/workspaces")).json();
      expect(workspaces).toContainEqual(
        expect.objectContaining({ id: s.ws, roleKey: key, roleName: "Client demandeur" }),
      );
      const owners = (await call(s.cookie, "GET", "/api/workspaces")).json() as {
        id: string;
        roleName: string;
      }[];
      expect(owners.find((w) => w.id === s.ws)?.roleName).toBe(BUILT_IN_ROLES.owner.name);
      const asRoot = (await call(root, "GET", "/api/workspaces")).json() as {
        id: string;
        roleKey: string;
        roleName: string;
      }[];
      expect(asRoot.find((w) => w.id === s.ws)).toMatchObject({
        roleKey: "owner",
        roleName: BUILT_IN_ROLES.owner.name,
      });

      const members = (await call(s.cookie, "GET", `/api/workspaces/${s.ws}/members`)).json() as {
        userId: string;
        roleKey: string;
        roleName: string;
      }[];
      expect(members.find((m) => m.userId === client.user.id)).toMatchObject({
        roleKey: key,
        roleName: "Client demandeur",
      });
      expect(members.find((m) => m.userId === s.owner.id)?.roleName).toBe(
        BUILT_IN_ROLES.owner.name,
      );

      const invitations = (
        await call(s.cookie, "GET", `/api/workspaces/${s.ws}/invitations`)
      ).json() as { roleKey: string; roleName: string }[];
      expect(invitations.map((i) => [i.roleKey, i.roleName])).toEqual([[key, "Client demandeur"]]);

      const caps = (
        await call(client.cookie, "GET", `/api/workspaces/${s.ws}/capabilities`)
      ).json();
      expect(caps).toEqual({ roleKey: key, grants: clientGrants });
    });
  });

  describe("races under the workspace lock", () => {
    it("fails a creation whose actor was demoted while it waited", async () => {
      const s = await setup();
      await s.customRole("gestionnaire", managerGrants);
      const mgr = await s.member("gestionnaire");
      const readerRole = await s.dbRole("reader");
      const hold = await holdTx(ctx.db, s.lockWorkspace);
      const pending = s.create(mgr.cookie, { name: "Tardif", grants: {} });
      await waitsForLock(ctx.db, pending);
      await hold.finish((tx) =>
        tx
          .update(schema.workspaceMember)
          .set({ roleId: readerRole?.id as string })
          .where(eq(schema.workspaceMember.userId, mgr.user.id)),
      );
      expectError(await pending, 403, "FORBIDDEN", "Missing permission");
      expect((await s.listBody(s.cookie)).some((r) => r.name === "Tardif")).toBe(false);
    });

    it("answers 404 to a creation whose actor was removed while it waited", async () => {
      const s = await setup();
      await s.customRole("gestionnaire", managerGrants);
      const mgr = await s.member("gestionnaire");
      const hold = await holdTx(ctx.db, s.lockWorkspace);
      const pending = s.create(mgr.cookie, { name: "Tardif", grants: {} });
      await waitsForLock(ctx.db, pending);
      await hold.finish((tx) =>
        tx.delete(schema.workspaceMember).where(eq(schema.workspaceMember.userId, mgr.user.id)),
      );
      expectError(await pending, 404, "NOT_FOUND", "Workspace not found");
      expect((await s.listBody(s.cookie)).some((r) => r.name === "Tardif")).toBe(false);
    });

    it("answers 404 to a creation whose workspace was deleted while it waited", async () => {
      const s = await setup();
      const hold = await holdTx(ctx.db, s.lockWorkspace);
      const pending = s.create(s.cookie, { name: "Tardif", grants: {} });
      await waitsForLock(ctx.db, pending);
      await hold.finish((tx) => tx.delete(schema.workspace).where(eq(schema.workspace.id, s.ws)));
      expectError(await pending, 404, "NOT_FOUND", "Workspace not found");
    });

    it("answers 409 to a creation that loses a name race against an uncommitted role", async () => {
      const s = await setup();
      const hold = await holdTx(ctx.db, (tx) =>
        tx
          .insert(schema.role)
          .values({ id: createId(), workspaceId: s.ws, key: "race", name: "Course", grants: {} }),
      );
      const pending = s.create(s.cookie, { name: "course", grants: {} });
      await waitsForLock(ctx.db, pending);
      await hold.finish();
      expectError(await pending, 409, "CONFLICT", "Role name already used");
    });

    it("answers 409 to a rename that loses a name race against an uncommitted role", async () => {
      const s = await setup();
      await s.customRole("ct", {});
      const hold = await holdTx(ctx.db, (tx) =>
        tx
          .insert(schema.role)
          .values({ id: createId(), workspaceId: s.ws, key: "race", name: "Course", grants: {} }),
      );
      const pending = s.patch(s.cookie, "ct", { name: "course" });
      await waitsForLock(ctx.db, pending);
      await hold.finish();
      expectError(await pending, 409, "CONFLICT", "Role name already used");
      expect((await s.dbRole("ct"))?.name).toBe("ct");
    });

    it("fails a modification whose target role was strengthened while it waited", async () => {
      const s = await setup();
      await s.customRole("gestionnaire", managerGrants);
      await s.customRole("ct", { "task.update": "own" });
      const mgr = await s.member("gestionnaire");
      const hold = await holdTx(ctx.db, s.lockWorkspace);
      const pending = s.patch(mgr.cookie, "ct", { name: "Renommé" });
      await waitsForLock(ctx.db, pending);
      await hold.finish((tx) =>
        tx
          .update(schema.role)
          .set({ grants: { "sprint.start": "all" } })
          .where(and(eq(schema.role.workspaceId, s.ws), eq(schema.role.key, "ct"))),
      );
      expect((await pending).statusCode).toBe(403);
      expect((await s.dbRole("ct"))?.name).toBe("ct");
    });

    it("answers 400 Unknown role to an assignment that waited while the role was deleted", async () => {
      const s = await setup();
      await s.customRole("ct", {});
      const target = await s.member("reader");
      const hold = await holdTx(ctx.db, s.lockWorkspace);
      const pending = call(s.cookie, "PATCH", `/api/workspaces/${s.ws}/members/${target.user.id}`, {
        roleKey: "ct",
      });
      await waitsForLock(ctx.db, pending);
      await hold.finish((tx) =>
        tx
          .delete(schema.role)
          .where(and(eq(schema.role.workspaceId, s.ws), eq(schema.role.key, "ct"))),
      );
      const res = await pending;
      expect(res.statusCode).toBe(400);
      expect(res.json().error.message).toBe("Unknown role");
      expect(await s.roleKeyOf(target.user.id)).toBe("reader");
    });

    async function reserved(s: Awaited<ReturnType<typeof setup>>) {
      await s.customRole("ct", {});
      const email = `role-late${n}@example.com`;
      const invited = await call(s.cookie, "POST", `/api/workspaces/${s.ws}/invitations`, {
        email,
        roleKey: "ct",
        projectIds: null,
      });
      const mail = [...ctx.mailer.sent].reverse().find((m) => m.to === email);
      const token = mail?.text.match(/\/invitations\/([A-Za-z0-9_-]+)/)?.[1];
      expect(invited.statusCode).toBe(201);
      const owner = s.owner.id;
      const accept = () =>
        call(undefined, "POST", `/api/invitations/${token}/accept`, {
          name: "Tardif",
          password: "password-123",
        });
      return { email, owner, accept };
    }

    it("makes the invitee join with the replacement role when the role is deleted between claim and membership", async () => {
      const s = await setup();
      const r = await reserved(s);
      const hold = await holdTx(ctx.db, s.lockWorkspace);
      const accepting = r.accept();
      await waitsForLock(ctx.db, accepting);
      await hold.finish((tx) => deleteRole(tx as unknown as Db, r.owner, s.ws, "ct", "editor"));
      expect((await accepting).statusCode).toBe(200);
      const [u] = await ctx.db.select().from(schema.user).where(eq(schema.user.email, r.email));
      expect(await s.roleKeyOf(u?.id as string)).toBe("editor");
    });

    it("refuses to delete without replacement between claim and membership; the invitee keeps the role", async () => {
      const s = await setup();
      const r = await reserved(s);
      const hold = await holdTx(ctx.db, s.lockWorkspace);
      const accepting = r.accept();
      await waitsForLock(ctx.db, accepting);
      await expect(
        hold.finish((tx) => deleteRole(tx as unknown as Db, r.owner, s.ws, "ct")),
      ).rejects.toMatchObject({ status: 409 });
      expect((await accepting).statusCode).toBe(200);
      const [u] = await ctx.db.select().from(schema.user).where(eq(schema.user.email, r.email));
      expect(await s.roleKeyOf(u?.id as string)).toBe("ct");
    });
  });
});
