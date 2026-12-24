import { BUILT_IN_ROLES } from "@sp/permissions";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { toast } from "sonner";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import {
  builtInRoleFixtures,
  capabilityHandlers,
  me,
  project,
  roleFixture,
} from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const owner = {
  userId: "u0",
  name: "Olive",
  image: null,
  roleKey: "owner",
  projectAccess: "all",
  roleCovered: true,
};
const editor = {
  userId: "u2",
  name: "Eddy",
  image: null,
  roleKey: "editor",
  projectAccess: { projectIds: ["p1"] },
  roleCovered: true,
};

async function pickOption(trigger: HTMLElement, name: string) {
  await userEvent.click(trigger);
  await userEvent.click(await screen.findByRole("option", { name }));
}

const actionsOf = (name: string) => en.members.actionsFor.replace("{{name}}", name);

async function openRowMenu(row: HTMLElement, item: string, name = "Eddy") {
  await userEvent.click(within(row).getByRole("button", { name: actionsOf(name) }));
  await userEvent.click(await screen.findByRole("menuitem", { name: item }));
}

async function openInviteDialog() {
  await userEvent.click(await screen.findByRole("button", { name: en.members.invite.title }));
  return await screen.findByRole("dialog");
}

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
    expect(screen.queryByRole("button", { name: en.members.invite.title })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: en.members.email })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: en.members.remove })).not.toBeInTheDocument();
  });

  it("opens the invite dialog from ?invite=true; sending closes it, drops the param and toasts", async () => {
    let invited: unknown;
    server.use(
      ...capabilityHandlers("admin"),
      ...commonHandlers([owner]),
      http.get("/api/workspaces/w1/invitations", () => HttpResponse.json([])),
      http.post("/api/workspaces/w1/invitations", async ({ request }) => {
        invited = await request.json();
        return HttpResponse.json({ id: "i2" }, { status: 201 });
      }),
    );
    const { router } = await renderApp("/w/w1/members?invite=true");
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText(en.members.invite.email), "n@x.y");
    await userEvent.click(within(dialog).getByRole("button", { name: en.members.invite.submit }));
    await waitFor(() =>
      expect(invited).toEqual({ email: "n@x.y", roleKey: "reader", projectIds: null }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(router.state.location.search).toEqual({});
    expect(
      await screen.findByText(en.members.toast.invited.replace("{{email}}", "n@x.y")),
    ).toBeInTheDocument();
  });

  it("removes the invite param when the dialog is dismissed", async () => {
    server.use(
      ...capabilityHandlers("admin"),
      ...commonHandlers([owner]),
      http.get("/api/workspaces/w1/invitations", () => HttpResponse.json([])),
    );
    const { router } = await renderApp("/w/w1/members?invite=true");
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: en.members.cancel }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(router.state.location.search).toEqual({});
  });

  it("never opens the invite dialog without member.invite, even with ?invite=true", async () => {
    server.use(...capabilityHandlers("editor"), ...commonHandlers([owner, editor]));
    await renderApp("/w/w1/members?invite=true");
    expect(await screen.findByText("Eddy")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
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
        return new HttpResponse(null, { status: 204 });
      }),
      http.post("/api/workspaces/w1/invitations/i1/resend", () => {
        resent = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await renderApp("/w/w1/members");
    const dialog = await openInviteDialog();
    await userEvent.type(within(dialog).getByLabelText(en.members.invite.email), "n@x.y");
    await pickOption(
      within(dialog).getByRole("combobox", { name: en.members.invite.role }),
      en.roles.editor,
    );
    await userEvent.click(within(dialog).getByLabelText(en.members.invite.accessSelected));
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "App" }));
    await userEvent.click(within(dialog).getByRole("button", { name: en.members.invite.submit }));
    await waitFor(() =>
      expect(invited).toEqual({ email: "n@x.y", roleKey: "editor", projectIds: ["p1"] }),
    );

    const pending = (await screen.findByText("p@x.y")).closest("tr") as HTMLElement;
    await userEvent.click(within(pending).getByRole("button", { name: en.members.pending.resend }));
    await waitFor(() => expect(resent).toBe(true));
    expect(await screen.findByText(en.members.toast.resent)).toBeInTheDocument();
    await userEvent.click(within(pending).getByRole("button", { name: en.members.pending.revoke }));
    await waitFor(() => expect(revoked).toBe(true));
    expect(await screen.findByText(en.members.toast.revoked)).toBeInTheDocument();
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
        return new HttpResponse(null, { status: 204 });
      }),
      http.delete("/api/workspaces/w1/members/u2", () => {
        removed = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await renderApp("/w/w1/members");
    const row = (await screen.findByText("Eddy")).closest("tr") as HTMLElement;
    await pickOption(within(row).getByRole("combobox", { name: en.members.role }), en.roles.admin);
    await waitFor(() => expect(patch).toEqual({ roleKey: "admin" }));
    expect(await screen.findByText(en.members.toast.roleChanged)).toBeInTheDocument();
    await openRowMenu(row, en.members.remove);
    expect(removed).toBe(false);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(en.members.removeDialog.message);
    await userEvent.click(within(dialog).getByRole("button", { name: en.members.cancel }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(removed).toBe(false);
    await openRowMenu(row, en.members.remove);
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: en.members.removeDialog.confirm,
      }),
    );
    await waitFor(() => expect(removed).toBe(true));
    expect(await screen.findByText(en.members.toast.removed)).toBeInTheDocument();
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
    await userEvent.click(within(other).getByRole("button", { name: actionsOf("Eddy") }));
    expect(await screen.findByRole("menuitem", { name: en.members.remove })).toBeInTheDocument();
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
    const dialog = await openInviteDialog();
    await userEvent.type(within(dialog).getByLabelText(en.members.invite.email), "x@b.c");
    await userEvent.click(within(dialog).getByRole("button", { name: en.members.invite.submit }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      en.members.invite.alreadyMember,
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows the invitation expiry date in the app language", async () => {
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
            hasHiddenProjects: false,
            expiresAt: "2030-01-15T12:00:00.000Z",
          },
        ]),
      ),
    );
    await renderApp("/w/w1/members", "fr-FR");
    expect(await screen.findByText("15/01/2030")).toBeInTheDocument();
  });

  it("admin edits a member's project access", async () => {
    let patch: unknown;
    server.use(
      ...capabilityHandlers("admin"),
      ...commonHandlers([owner, editor]),
      http.get("/api/workspaces/w1/invitations", () => HttpResponse.json([])),
      http.patch("/api/workspaces/w1/members/u2", async ({ request }) => {
        patch = await request.json();
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await renderApp("/w/w1/members");
    const row = (await screen.findByText("Eddy")).closest("tr") as HTMLElement;
    await openRowMenu(row, en.members.editAccess);
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByLabelText(en.members.invite.accessAll));
    await userEvent.click(within(dialog).getByRole("button", { name: en.members.save }));
    await waitFor(() => expect(patch).toEqual({ projectAccess: "all" }));
    expect(await screen.findByText(en.members.toast.accessChanged)).toBeInTheDocument();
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
    await pickOption(within(row).getByRole("combobox", { name: en.members.role }), en.roles.admin);
    expect(await screen.findByText(en.common.error)).toBeInTheDocument();
  });

  describe("as an admin limited to some projects", () => {
    const limitedSelf = {
      userId: "u1",
      name: "Me",
      image: null,
      roleKey: "admin",
      projectAccess: { projectIds: ["p1"] },
      hasHiddenProjects: false,
      roleCovered: true,
    };
    const visible = { ...editor, hasHiddenProjects: false };
    const everything = {
      userId: "u3",
      name: "Allie",
      image: null,
      roleKey: "editor",
      projectAccess: "all",
      hasHiddenProjects: false,
      roleCovered: true,
    };
    const partlyHidden = {
      userId: "u4",
      name: "Hugo",
      image: null,
      roleKey: "editor",
      projectAccess: { projectIds: ["p1"] },
      hasHiddenProjects: true,
      roleCovered: true,
    };
    const onlyHidden = {
      userId: "u5",
      name: "Hana",
      image: null,
      roleKey: "editor",
      projectAccess: { projectIds: [] },
      hasHiddenProjects: true,
      roleCovered: true,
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
      const dialog = await openInviteDialog();
      await userEvent.type(within(dialog).getByLabelText(en.members.invite.email), "n@x.y");
      expect(within(dialog).queryByLabelText(en.members.invite.accessAll)).not.toBeInTheDocument();
      expect(await within(dialog).findByRole("checkbox", { name: "App" })).not.toBeChecked();
      await userEvent.click(within(dialog).getByRole("button", { name: en.members.invite.submit }));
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
      await userEvent.click(within(row("Eddy")).getByRole("button", { name: actionsOf("Eddy") }));
      expect(await screen.findByRole("menuitem", { name: en.members.editAccess })).toBeVisible();
      expect(screen.getByRole("menuitem", { name: en.members.remove })).toBeVisible();
      await userEvent.keyboard("{Escape}");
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
      await userEvent.click(within(row).getByRole("button", { name: actionsOf("Allie") }));
      expect(await screen.findByRole("menuitem", { name: en.members.remove })).toBeVisible();
      await userEvent.keyboard("{Escape}");
      const dialog = await openInviteDialog();
      expect(within(dialog).getByLabelText(en.members.invite.accessAll)).toBeInTheDocument();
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
        (await screen.findByText(`${id}@x.y`)).closest("tr") as HTMLElement;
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
      const pending = (await screen.findByText("hid@x.y")).closest("tr") as HTMLElement;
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
      const forbiddenToasts = () => screen.queryAllByText(en.members.forbiddenAccess);
      const nextToast = async () => {
        await waitFor(() => expect(forbiddenToasts()).toHaveLength(1));
        toast.dismiss();
        await waitFor(() => expect(forbiddenToasts()).toHaveLength(0));
      };
      await pickOption(
        within(row).getByRole("combobox", { name: en.members.role }),
        en.roles.admin,
      );
      await nextToast();
      await openRowMenu(row, en.members.remove);
      await userEvent.click(
        within(await screen.findByRole("dialog")).getByRole("button", {
          name: en.members.removeDialog.confirm,
        }),
      );
      await nextToast();
      const pending = (await screen.findByText("ok@x.y")).closest("tr") as HTMLElement;
      await userEvent.click(
        within(pending).getByRole("button", { name: en.members.pending.revoke }),
      );
      await nextToast();
    });
  });
});

describe("custom roles on the members screens", () => {
  const custom = [
    ...builtInRoleFixtures(),
    roleFixture("qa", { name: "QA" }),
    roleFixture("ops", { name: "Ops", canAssign: false }),
  ];
  const withCustom = { ...editor, userId: "u3", name: "Quinn", roleKey: "qa", roleName: "QA" };

  function setup() {
    server.use(
      ...capabilityHandlers("admin"),
      ...commonHandlers([owner, editor, withCustom]),
      http.get("/api/workspaces/w1/roles", () => HttpResponse.json(custom)),
      http.get("/api/workspaces/w1/invitations", () =>
        HttpResponse.json([
          {
            id: "i1",
            email: "p@x.y",
            roleKey: "qa",
            roleName: "QA",
            projectIds: null,
            hasHiddenProjects: false,
            expiresAt: "2030-01-01",
          },
        ]),
      ),
    );
  }

  it("names a custom role in the member rows and the pending invitations", async () => {
    setup();
    await renderApp("/w/w1/members");
    const row = (await screen.findByText("Quinn")).closest("tr") as HTMLElement;
    expect(await within(row).findByRole("combobox", { name: en.members.role })).toHaveTextContent(
      "QA",
    );
    const pending = (await screen.findByText("p@x.y")).closest("tr") as HTMLElement;
    expect(within(pending).getByText("QA")).toBeInTheDocument();
  });

  it("offers the roles the caller can assign, custom ones included, in the row select", async () => {
    setup();
    await renderApp("/w/w1/members");
    const row = (await screen.findByText("Eddy")).closest("tr") as HTMLElement;
    await userEvent.click(await within(row).findByRole("combobox", { name: en.members.role }));
    const names = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(names).toEqual([en.roles.admin, en.roles.editor, en.roles.reader, "QA"]);
  });

  it("invites with a custom role", async () => {
    let invited: unknown;
    setup();
    server.use(
      http.post("/api/workspaces/w1/invitations", async ({ request }) => {
        invited = await request.json();
        return HttpResponse.json({ id: "i2" }, { status: 201 });
      }),
    );
    await renderApp("/w/w1/members?invite=true");
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText(en.members.invite.email), "n@x.y");
    await pickOption(within(dialog).getByRole("combobox", { name: en.members.invite.role }), "QA");
    await userEvent.click(within(dialog).getByRole("button", { name: en.members.invite.submit }));
    await waitFor(() =>
      expect(invited).toEqual({ email: "n@x.y", roleKey: "qa", projectIds: null }),
    );
  });

  it("defaults the invite role to Reader and never lists a role the caller cannot assign", async () => {
    server.use(
      ...capabilityHandlers("admin"),
      ...commonHandlers([owner]),
      http.get("/api/workspaces/w1/invitations", () => HttpResponse.json([])),
      http.get("/api/workspaces/w1/roles", () =>
        HttpResponse.json([
          ...builtInRoleFixtures().map((r) =>
            r.key === "reader" ? { ...r, canAssign: false } : r,
          ),
          roleFixture("qa", { name: "QA" }),
        ]),
      ),
    );
    await renderApp("/w/w1/members?invite=true");
    const dialog = await screen.findByRole("dialog");
    const select = await within(dialog).findByRole("combobox", { name: en.members.invite.role });
    // Reader is not assignable: the first assignable role is chosen.
    await waitFor(() => expect(select).toHaveTextContent(en.roles.admin));
    await userEvent.click(select);
    const names = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(names).toEqual([en.roles.admin, en.roles.editor, "QA"]);
  });

  it("marks a disabled member as disabled", async () => {
    server.use(
      ...capabilityHandlers("admin"),
      ...commonHandlers([owner, { ...editor, disabled: true }]),
      http.get("/api/workspaces/w1/invitations", () => HttpResponse.json([])),
    );
    await renderApp("/w/w1/members");
    const row = (await screen.findByText("Eddy")).closest("tr") as HTMLElement;
    expect(within(row).getByText(en.account.disabled)).toBeInTheDocument();
    const ownerRow = screen.getByText("Olive").closest("tr") as HTMLElement;
    expect(within(ownerRow).queryByText(en.account.disabled)).not.toBeInTheDocument();
  });

  it("hides every action on a member and an invitation whose role the viewer cannot assign", async () => {
    const roles = [...builtInRoleFixtures(), roleFixture("ops", { name: "Ops", canAssign: false })];
    const ops = {
      ...editor,
      userId: "u4",
      name: "Opal",
      roleKey: "ops",
      roleName: "Ops",
      roleCovered: false,
    };
    server.use(
      ...capabilityHandlers("admin"),
      ...commonHandlers([owner, editor, ops]),
      http.get("/api/workspaces/w1/roles", () => HttpResponse.json(roles)),
      http.get("/api/workspaces/w1/invitations", () =>
        HttpResponse.json(
          ["ops", "editor"].map((roleKey, i) => ({
            id: `i${i}`,
            email: `${roleKey}@x.y`,
            roleKey,
            projectIds: null,
            hasHiddenProjects: false,
            expiresAt: "2030-01-01",
          })),
        ),
      ),
    );
    await renderApp("/w/w1/members");
    const eddy = (await screen.findByText("Eddy")).closest("tr") as HTMLElement;
    expect(
      await within(eddy).findByRole("combobox", { name: en.members.role }),
    ).toBeInTheDocument();
    const opal = screen.getByText("Opal").closest("tr") as HTMLElement;
    expect(within(opal).queryByRole("combobox")).toBeNull();
    expect(within(opal).queryByRole("button", { name: actionsOf("Opal") })).toBeNull();
    const kept = (await screen.findByText("editor@x.y")).closest("tr") as HTMLElement;
    expect(
      within(kept).getByRole("button", { name: en.members.pending.resend }),
    ).toBeInTheDocument();
    const hidden = screen.getByText("ops@x.y").closest("tr") as HTMLElement;
    expect(within(hidden).queryByRole("button")).toBeNull();
  });

  it("lets a remove-only viewer remove covered members only, without reading the roles", async () => {
    let roleGets = 0;
    server.use(
      http.get("/api/me", () => HttpResponse.json(me)),
      http.get("/api/workspaces/w1/capabilities", () =>
        HttpResponse.json({ roleKey: "hr", grants: { "member.remove": "all" } }),
      ),
      ...commonHandlers([
        owner,
        editor,
        { ...editor, userId: "u4", name: "Opal", roleCovered: false },
      ]),
      http.get("/api/workspaces/w1/roles", () => {
        roleGets += 1;
        return HttpResponse.json({}, { status: 403 });
      }),
    );
    await renderApp("/w/w1/members");
    const eddy = (await screen.findByText("Eddy")).closest("tr") as HTMLElement;
    await within(eddy).findByRole("button", { name: actionsOf("Eddy") });
    const opal = screen.getByText("Opal").closest("tr") as HTMLElement;
    expect(within(opal).queryByRole("button", { name: actionsOf("Opal") })).toBeNull();
    await openRowMenu(eddy, en.members.remove);
    expect(roleGets).toBe(0);
  });

  it("reloads the members and roles when a role change finds stale data (404)", async () => {
    let memberGets = 0;
    let roleGets = 0;
    server.use(
      ...capabilityHandlers("admin"),
      http.get("/api/workspaces/w1/members", () => {
        memberGets += 1;
        return HttpResponse.json([owner, editor]);
      }),
      http.get("/api/workspaces/w1/projects", () => HttpResponse.json([project])),
      http.get("/api/workspaces/w1/roles", () => {
        roleGets += 1;
        return HttpResponse.json(builtInRoleFixtures());
      }),
      http.get("/api/workspaces/w1/invitations", () => HttpResponse.json([])),
      http.patch("/api/workspaces/w1/members/u2", () =>
        HttpResponse.json({ error: { code: "NOT_FOUND", message: "x" } }, { status: 404 }),
      ),
    );
    await renderApp("/w/w1/members");
    const row = (await screen.findByText("Eddy")).closest("tr") as HTMLElement;
    const select = await within(row).findByRole("combobox", { name: en.members.role });
    const [members, roles] = [memberGets, roleGets];
    await pickOption(select, en.roles.admin);
    await waitFor(() => expect(memberGets).toBeGreaterThan(members));
    expect(roleGets).toBeGreaterThan(roles);
  });

  it("reloads the roles when an invitation finds its role gone (400)", async () => {
    let roleGets = 0;
    server.use(
      ...capabilityHandlers("admin"),
      ...commonHandlers([owner]),
      http.get("/api/workspaces/w1/roles", () => {
        roleGets += 1;
        return HttpResponse.json(builtInRoleFixtures());
      }),
      http.get("/api/workspaces/w1/invitations", () => HttpResponse.json([])),
      http.post("/api/workspaces/w1/invitations", () =>
        HttpResponse.json(
          { error: { code: "BAD_REQUEST", message: "Unknown role" } },
          { status: 400 },
        ),
      ),
    );
    await renderApp("/w/w1/members");
    const dialog = await openInviteDialog();
    await userEvent.type(within(dialog).getByLabelText(en.members.invite.email), "x@b.c");
    await waitFor(() => expect(roleGets).toBeGreaterThan(0));
    const before = roleGets;
    await userEvent.click(within(dialog).getByRole("button", { name: en.members.invite.submit }));
    await waitFor(() => expect(roleGets).toBeGreaterThan(before));
  });
});
