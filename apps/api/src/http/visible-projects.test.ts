import { schema } from "@sp/db";
import { eq, type SQL } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, type TestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { canSeeProject, loadMembership, memberProjects, visibleProjects } from "./access";

/** Les deux conditions SQL doivent donner la même réponse que `loadMembership` + `canSeeProject`. */
describe("visibleProjects and memberProjects", () => {
  let ctx: TestContext;
  const ws: string[] = [];
  const projects: { id: string; workspaceId: string; name: string }[] = [];

  beforeAll(async () => {
    ctx = await createTestContext();
    await createUser(ctx, { email: "root@example.com", superAdmin: true });
    const cookie = await signIn(ctx.app, "root@example.com");
    const post = async (url: string, payload: object) =>
      (await ctx.app.inject({ method: "POST", url, headers: { cookie }, payload })).json()
        .id as string;
    for (const w of ["A", "B"]) {
      const id = await post("/api/workspaces", { name: w, ownerEmail: "root@example.com" });
      ws.push(id);
      for (const p of ["1", "2"]) {
        const name = `${w}${p}`;
        projects.push({
          id: await post(`/api/workspaces/${id}/projects`, { name, key: `P${name}` }),
          workspaceId: id,
          name,
        });
      }
    }
  });
  afterAll(() => ctx.close());

  // `access` : appartenance à l'espace A ; `null`, tous les projets ; absente, aucune appartenance.
  const cases: {
    name: string;
    superAdmin?: boolean;
    demoted?: boolean;
    access?: string[] | null;
    visible: string[];
    member: string[];
  }[] = [
    { name: "full member", access: null, visible: ["A1", "A2"], member: ["A1", "A2"] },
    { name: "limited member", access: ["A1"], visible: ["A1"], member: ["A1"] },
    { name: "limited member without project", access: [], visible: [], member: [] },
    { name: "non-member", visible: [], member: [] },
    {
      name: "super-admin outside",
      superAdmin: true,
      visible: ["A1", "A2", "B1", "B2"],
      member: [],
    },
    {
      name: "super-admin limited member",
      superAdmin: true,
      access: ["A1"],
      visible: ["A1", "A2", "B1", "B2"],
      member: ["A1", "A2"],
    },
    {
      name: "demoted super-admin still assigned",
      superAdmin: true,
      demoted: true,
      visible: [],
      member: [],
    },
  ];

  it.each(cases)("$name", async (c) => {
    const { id: userId } = await createUser(ctx, {
      email: `${c.name.replaceAll(" ", "-")}@example.com`,
      superAdmin: c.superAdmin,
    });
    if (c.access !== undefined) {
      await addMember(ctx, {
        workspaceId: ws[0] as string,
        userId,
        roleKey: "reader",
        projectIds: c.access && projects.filter((p) => c.access?.includes(p.name)).map((p) => p.id),
      });
    }
    if (c.demoted) {
      const [column] = await ctx.db
        .select()
        .from(schema.column)
        .where(eq(schema.column.projectId, projects[0]?.id as string));
      await ctx.db.insert(schema.task).values({
        id: "assigned",
        projectId: projects[0]?.id as string,
        number: 1,
        title: "t",
        columnId: column?.id as string,
        assigneeId: userId,
        authorId: userId,
        planRank: "a0",
        boardRank: "a0",
      });
      await ctx.db
        .update(schema.user)
        .set({ isSuperAdmin: false })
        .where(eq(schema.user.id, userId));
    }

    const visible: string[] = [];
    const member: string[] = [];
    for (const p of projects) {
      const m = await loadMembership(ctx.db, userId, p.workspaceId);
      if (!m || !canSeeProject(m, p.id)) continue;
      visible.push(p.name);
      if (m.memberId !== null) member.push(p.name);
    }
    expect({ visible, member }).toEqual({ visible: c.visible, member: c.member });

    const names = async (condition: SQL) =>
      (
        await ctx.db
          .select({ name: schema.project.name })
          .from(schema.project)
          .where(condition)
          .orderBy(schema.project.name)
      ).map((r) => r.name);
    expect(await names(visibleProjects(userId))).toEqual(visible);
    expect(await names(memberProjects(userId))).toEqual(member);

    // Même réponse pour une colonne de la requête : la condition lit aussi ces deux tables.
    const { project, user, workspaceMember } = schema;
    const byUser = await ctx.db
      .select({ name: project.name })
      .from(project)
      .innerJoin(user, eq(user.id, userId))
      .where(memberProjects(user.id))
      .orderBy(project.name);
    expect(byUser.map((r) => r.name)).toEqual(member);
    const byMember = await ctx.db
      .select({ name: project.name })
      .from(project)
      .innerJoin(workspaceMember, eq(workspaceMember.userId, userId))
      .where(memberProjects(workspaceMember.userId))
      .orderBy(project.name);
    expect(byMember.map((r) => r.name)).toEqual(member);
  });
});
