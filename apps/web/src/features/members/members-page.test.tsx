import { BUILT_IN_ROLES } from "@sp/permissions";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import { capabilityHandlers, me, project } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const owner = { userId: "u0", name: "Olive", image: null, roleKey: "owner", projectAccess: "all" };
const editor = {
  userId: "u2",
  name: "Eddy",
  image: null,
  roleKey: "editor",
  projectAccess: { projectIds: ["p1"] },
};

function commonHandlers(members: object[]) {
  return [
    http.get("/api/workspaces/w1/members", () => HttpResponse.json(members)),
    http.get("/api/workspaces/w1/projects", () => HttpResponse.json([project])),
  ];
}

describe("members page", () => {
  it("as an editor: no invite button, no email column", async () => {
    server.use(...capabilityHandlers("editor"), ...commonHandlers([owner, editor]));
    await renderApp("/w/w1/members");
    expect(await screen.findByText("Eddy")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: en.members.invite.submit }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: en.members.email })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: en.members.remove })).not.toBeInTheDocument();
  });

  it("as an admin: shows emails, translated roles, access summary and the owner row is read-only", async () => {
    server.use(
      ...capabilityHandlers("admin"),
      ...commonHandlers([
        { ...owner, email: "o@x.y" },
        { ...editor, email: "e@x.y" },
      ]),
      http.get("/api/workspaces/w1/invitations", () => HttpResponse.json([])),
    );
    await renderApp("/w/w1/members");
    expect(await screen.findByText("e@x.y")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: en.members.email })).toBeInTheDocument();
    const ownerRow = screen.getByText("Olive").closest("tr") as HTMLElement;
    expect(within(ownerRow).getByText(en.roles.owner)).toBeInTheDocument();
    expect(within(ownerRow).getByText(en.members.accessAll)).toBeInTheDocument();
    expect(within(ownerRow).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(ownerRow).queryByRole("button")).not.toBeInTheDocument();
    const editorRow = screen.getByText("Eddy").closest("tr") as HTMLElement;
    expect(within(editorRow).getByText("App")).toBeInTheDocument();
  });

  it("admin invites to selected projects, revokes and resends invitations", async () => {
    let invited: unknown;
    let revoked = false;
    let resent = false;
    server.use(
      ...capabilityHandlers("admin"),
      ...commonHandlers([owner]),
      http.get("/api/workspaces/w1/invitations", () =>
        HttpResponse.json([
          {
            id: "i1",
            email: "p@x.y",
            roleKey: "reader",
            projectIds: null,
            expiresAt: "2030-01-01",
          },
        ]),
      ),
      http.post("/api/workspaces/w1/invitations", async ({ request }) => {
        invited = await request.json();
        return HttpResponse.json({ id: "i2" }, { status: 201 });
      }),
      http.delete("/api/workspaces/w1/invitations/i1", () => {
        revoked = true;
        return new HttpResponse(null, { status: 200 });
      }),
      http.post("/api/workspaces/w1/invitations/i1/resend", () => {
        resent = true;
        return new HttpResponse(null, { status: 200 });
      }),
    );
    await renderApp("/w/w1/members");
    await userEvent.type(await screen.findByLabelText(en.members.invite.email), "n@x.y");
    await userEvent.selectOptions(screen.getByLabelText(en.members.invite.role), "reader");
    await userEvent.click(screen.getByLabelText(en.members.invite.accessSelected));
    await userEvent.click(screen.getByRole("checkbox", { name: "App" }));
    await userEvent.click(screen.getByRole("button", { name: en.members.invite.submit }));
    await waitFor(() =>
      expect(invited).toEqual({ email: "n@x.y", roleKey: "reader", projectIds: ["p1"] }),
    );

    const pending = (await screen.findByText("p@x.y")).closest("li") as HTMLElement;
    await userEvent.click(within(pending).getByRole("button", { name: en.members.pending.resend }));
    await waitFor(() => expect(resent).toBe(true));
    await userEvent.click(within(pending).getByRole("button", { name: en.members.pending.revoke }));
    await waitFor(() => expect(revoked).toBe(true));
  });

  it("admin changes a member role and removes a member", async () => {
    let patch: unknown;
    let removed = false;
    server.use(
      ...capabilityHandlers("admin"),
      ...commonHandlers([owner, editor]),
      http.get("/api/workspaces/w1/invitations", () => HttpResponse.json([])),
      http.patch("/api/workspaces/w1/members/u2", async ({ request }) => {
        patch = await request.json();
        return new HttpResponse(null, { status: 200 });
      }),
      http.delete("/api/workspaces/w1/members/u2", () => {
        removed = true;
        return new HttpResponse(null, { status: 200 });
      }),
    );
    await renderApp("/w/w1/members");
    const row = (await screen.findByText("Eddy")).closest("tr") as HTMLElement;
    await userEvent.selectOptions(within(row).getByLabelText(en.members.role), "admin");
    await waitFor(() => expect(patch).toEqual({ roleKey: "admin" }));
    await userEvent.click(within(row).getByRole("button", { name: en.members.remove }));
    expect(removed).toBe(false);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(en.members.removeDialog.message);
    await userEvent.click(within(dialog).getByRole("button", { name: en.members.cancel }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(removed).toBe(false);
    await userEvent.click(within(row).getByRole("button", { name: en.members.remove }));
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: en.members.removeDialog.confirm,
      }),
    );
    await waitFor(() => expect(removed).toBe(true));
  });

  it("shows no role selector, edit-access or remove on the current user's own row", async () => {
    const self = { ...editor, userId: "u1", name: "Me" };
    server.use(...capabilityHandlers("admin"), ...commonHandlers([owner, self, editor]));
    server.use(http.get("/api/workspaces/w1/invitations", () => HttpResponse.json([])));
    await renderApp("/w/w1/members");
    const own = (await screen.findByText("Me")).closest("tr") as HTMLElement;
    expect(within(own).queryByLabelText(en.members.role)).not.toBeInTheDocument();
    expect(within(own).queryByRole("button")).not.toBeInTheDocument();
    const other = screen.getByText("Eddy").closest("tr") as HTMLElement;
    expect(within(other).getByRole("button", { name: en.members.remove })).toBeInTheDocument();
  });

  it("tells the admin when the invited person is already a member (409)", async () => {
    server.use(
      ...capabilityHandlers("admin"),
      ...commonHandlers([owner, editor]),
      http.get("/api/workspaces/w1/invitations", () => HttpResponse.json([])),
      http.post("/api/workspaces/w1/invitations", () =>
        HttpResponse.json(
          { error: { code: "CONFLICT", message: "Already a member" } },
          { status: 409 },
        ),
      ),
    );
    await renderApp("/w/w1/members");
    await userEvent.type(await screen.findByLabelText(en.members.invite.email), "x@b.c");
    await userEvent.click(screen.getByRole("button", { name: en.members.invite.submit }));
    expect(await screen.findByRole("alert")).toHaveTextContent(en.members.invite.alreadyMember);
  });

  it("admin edits a member's project access", async () => {
    let patch: unknown;
    server.use(
      ...capabilityHandlers("admin"),
      ...commonHandlers([owner, editor]),
      http.get("/api/workspaces/w1/invitations", () => HttpResponse.json([])),
      http.patch("/api/workspaces/w1/members/u2", async ({ request }) => {
        patch = await request.json();
        return new HttpResponse(null, { status: 200 });
      }),
    );
    await renderApp("/w/w1/members");
    const row = (await screen.findByText("Eddy")).closest("tr") as HTMLElement;
    await userEvent.click(within(row).getByRole("button", { name: en.members.editAccess }));
    await userEvent.click(within(row).getByLabelText(en.members.invite.accessAll));
    await userEvent.click(within(row).getByRole("button", { name: en.members.save }));
    await waitFor(() => expect(patch).toEqual({ projectAccess: "all" }));
  });

  it("shows the translated error when a role change fails", async () => {
    server.use(
      ...capabilityHandlers("admin"),
      ...commonHandlers([owner, editor]),
      http.get("/api/workspaces/w1/invitations", () => HttpResponse.json([])),
      http.patch("/api/workspaces/w1/members/u2", () =>
        HttpResponse.json({ error: { code: "INTERNAL", message: "x" } }, { status: 500 }),
      ),
    );
    await renderApp("/w/w1/members");
    const row = (await screen.findByText("Eddy")).closest("tr") as HTMLElement;
    await userEvent.selectOptions(within(row).getByLabelText(en.members.role), "admin");
    expect(await within(row).findByRole("alert")).toHaveTextContent(en.common.error);
  });

  describe("as an admin limited to some projects", () => {
    const limitedSelf = {
      userId: "u1",
      name: "Me",
      image: null,
      roleKey: "admin",
      projectAccess: { projectIds: ["p1"] },
      hasHiddenProjects: false,
    };
    const visible = { ...editor, hasHiddenProjects: false };
    const everything = {
      userId: "u3",
      name: "Allie",
      image: null,
      roleKey: "editor",
      projectAccess: "all",
      hasHiddenProjects: false,
    };
    const partlyHidden = {
      userId: "u4",
      name: "Hugo",
      image: null,
      roleKey: "editor",
      projectAccess: { projectIds: ["p1"] },
      hasHiddenProjects: true,
    };
    const onlyHidden = {
      userId: "u5",
      name: "Hana",
      image: null,
      roleKey: "editor",
      projectAccess: { projectIds: [] },
      hasHiddenProjects: true,
    };
    const invitation = (id: string, projectIds: string[] | null, hasHiddenProjects: boolean) => ({
      id,
      email: `${id}@x.y`,
      roleKey: "reader",
      projectIds,
      hasHiddenProjects,
      expiresAt: "2030-01-01",
    });

    it("invites without an 'all projects' option, starting from an empty selection", async () => {
      let invited: unknown;
      server.use(
        ...capabilityHandlers("admin"),
        ...commonHandlers([owner, limitedSelf]),
        http.get("/api/workspaces/w1/invitations", () => HttpResponse.json([])),
        http.post("/api/workspaces/w1/invitations", async ({ request }) => {
          invited = await request.json();
          return HttpResponse.json({ id: "i2" }, { status: 201 });
        }),
      );
      await renderApp("/w/w1/members");
      await userEvent.type(await screen.findByLabelText(en.members.invite.email), "n@x.y");
      expect(screen.queryByLabelText(en.members.invite.accessAll)).not.toBeInTheDocument();
      expect(await screen.findByRole("checkbox", { name: "App" })).not.toBeChecked();
      await userEvent.click(screen.getByRole("button", { name: en.members.invite.submit }));
      await waitFor(() =>
        expect(invited).toEqual({ email: "n@x.y", roleKey: "reader", projectIds: [] }),
      );
    });

    it("hides edit access and remove on members it cannot fully manage", async () => {
      server.use(
        ...capabilityHandlers("admin"),
        ...commonHandlers([owner, limitedSelf, visible, everything, partlyHidden, onlyHidden]),
        http.get("/api/workspaces/w1/invitations", () => HttpResponse.json([])),
      );
      await renderApp("/w/w1/members");
      const row = (name: string) => screen.getByText(name).closest("tr") as HTMLElement;
      await screen.findByText("Eddy");
      expect(
        within(row("Eddy")).getByRole("button", { name: en.members.editAccess }),
      ).toBeInTheDocument();
      expect(
        within(row("Eddy")).getByRole("button", { name: en.members.remove }),
      ).toBeInTheDocument();
      for (const name of ["Allie", "Hugo", "Hana"]) {
        expect(within(row(name)).queryByRole("button")).not.toBeInTheDocument();
      }
    });

    it("keeps every control for a super-admin who is not a member", async () => {
      server.use(
        http.get("/api/me", () => HttpResponse.json({ ...me, isSuperAdmin: true })),
        http.get("/api/workspaces/w1/capabilities", () =>
          HttpResponse.json({ roleKey: "admin", grants: BUILT_IN_ROLES.admin.grants }),
        ),
        ...commonHandlers([owner, { ...everything }, partlyHidden]),
        http.get("/api/workspaces/w1/invitations", () => HttpResponse.json([])),
      );
      await renderApp("/w/w1/members");
      const row = (await screen.findByText("Allie")).closest("tr") as HTMLElement;
      expect(within(row).getByRole("button", { name: en.members.remove })).toBeInTheDocument();
      expect(screen.getByLabelText(en.members.invite.accessAll)).toBeInTheDocument();
    });

    it("hides revoke on invitations it cannot manage but keeps resend", async () => {
      server.use(
        ...capabilityHandlers("admin"),
        ...commonHandlers([owner, limitedSelf]),
        http.get("/api/workspaces/w1/invitations", () =>
          HttpResponse.json([
            invitation("ok", ["p1"], false),
            invitation("all", null, false),
            invitation("hidden", ["p1"], true),
          ]),
        ),
      );
      await renderApp("/w/w1/members");
      const item = async (id: string) =>
        (await screen.findByText(`${id}@x.y`)).closest("li") as HTMLElement;
      const revoke = en.members.pending.revoke;
      expect(within(await item("ok")).getByRole("button", { name: revoke })).toBeInTheDocument();
      for (const id of ["all", "hidden"]) {
        expect(within(await item(id)).queryByRole("button", { name: revoke })).toBeNull();
        expect(
          within(await item(id)).getByRole("button", { name: en.members.pending.resend }),
        ).toBeInTheDocument();
      }
    });

    it("summarises projects outside its scope as 'other projects'", async () => {
      server.use(
        ...capabilityHandlers("admin"),
        ...commonHandlers([owner, limitedSelf, partlyHidden, onlyHidden]),
        http.get("/api/workspaces/w1/invitations", () =>
          HttpResponse.json([invitation("hid", [], true)]),
        ),
      );
      await renderApp("/w/w1/members");
      const hugo = (await screen.findByText("Hugo")).closest("tr") as HTMLElement;
      expect(
        within(hugo).getByText(en.members.withOtherProjects.replace("{{names}}", "App")),
      ).toBeInTheDocument();
      const hana = screen.getByText("Hana").closest("tr") as HTMLElement;
      expect(within(hana).getByText(en.members.otherProjects)).toBeInTheDocument();
      expect(within(hana).queryByText(en.members.noAccess)).not.toBeInTheDocument();
      const pending = (await screen.findByText("hid@x.y")).closest("li") as HTMLElement;
      expect(within(pending).getByText(en.members.otherProjects)).toBeInTheDocument();
    });

    it("explains a 403 on role change, removal and revocation", async () => {
      const forbidden = () =>
        HttpResponse.json({ error: { code: "FORBIDDEN", message: "x" } }, { status: 403 });
      server.use(
        ...capabilityHandlers("admin"),
        ...commonHandlers([owner, limitedSelf, visible]),
        http.get("/api/workspaces/w1/invitations", () =>
          HttpResponse.json([invitation("ok", ["p1"], false)]),
        ),
        http.patch("/api/workspaces/w1/members/u2", forbidden),
        http.delete("/api/workspaces/w1/members/u2", forbidden),
        http.delete("/api/workspaces/w1/invitations/ok", forbidden),
      );
      await renderApp("/w/w1/members");
      const row = (await screen.findByText("Eddy")).closest("tr") as HTMLElement;
      await userEvent.selectOptions(within(row).getByLabelText(en.members.role), "admin");
      expect(await within(row).findByRole("alert")).toHaveTextContent(en.members.forbiddenAccess);
      await userEvent.click(within(row).getByRole("button", { name: en.members.remove }));
      await userEvent.click(
        within(await screen.findByRole("dialog")).getByRole("button", {
          name: en.members.removeDialog.confirm,
        }),
      );
      await waitFor(() =>
        expect(within(row).getByRole("alert")).toHaveTextContent(en.members.forbiddenAccess),
      );
      const pending = (await screen.findByText("ok@x.y")).closest("li") as HTMLElement;
      await userEvent.click(
        within(pending).getByRole("button", { name: en.members.pending.revoke }),
      );
      const section = pending.closest("section") as HTMLElement;
      expect(await within(section).findByRole("alert")).toHaveTextContent(
        en.members.forbiddenAccess,
      );
    });
  });
});
