import { BUILT_IN_ROLES } from "@sp/permissions";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import { capabilityHandlers, grantHandlers, me } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const members = [
  { userId: "u1", name: "Olive", image: null, roleKey: "owner", roleName: "Propriétaire" },
  { userId: "u2", name: "Bob", image: null, roleKey: "admin", roleName: "Administrateur" },
  { userId: "u3", name: "Cara", image: null, roleKey: "reader", roleName: "Lecteur" },
  {
    userId: "u4",
    name: "Dan",
    image: null,
    roleKey: "reader",
    roleName: "Lecteur",
    disabled: true,
  },
].map((m) => ({ disabled: false, ...m, projectAccess: "all", hasHiddenProjects: false }));

type Who = { roleKey: string; isSuperAdmin?: boolean };

/** Serves the caller's rights, the workspace list (renamable) and records the calls the page makes. */
function setup(who: Who = { roleKey: "owner" }, memberList: object[] = members) {
  const state = { name: "Acme" };
  const calls = {
    patches: [] as unknown[],
    transfers: [] as unknown[],
    deletes: 0,
    capabilityGets: 0,
  };
  const grants = BUILT_IN_ROLES[who.roleKey as "owner" | "admin"].grants;
  server.use(
    http.get("/api/me", () =>
      HttpResponse.json({ ...me, id: "u1", isSuperAdmin: who.isSuperAdmin === true }),
    ),
    http.get("/api/workspaces/w1/capabilities", () => {
      calls.capabilityGets += 1;
      return HttpResponse.json({ roleKey: who.roleKey, grants });
    }),
    http.get("/api/workspaces", () =>
      HttpResponse.json([
        { id: "w1", name: state.name, roleKey: who.roleKey, roleName: who.roleKey },
      ]),
    ),
    http.get("/api/workspaces/w1/members", () => HttpResponse.json(memberList)),
    http.patch("/api/workspaces/w1", async ({ request }) => {
      const body = (await request.json()) as { name: string };
      calls.patches.push(body);
      state.name = body.name;
      return HttpResponse.json({ id: "w1", name: state.name });
    }),
    http.post("/api/workspaces/w1/transfer-ownership", async ({ request }) => {
      calls.transfers.push(await request.json());
      return new HttpResponse(null, { status: 204 });
    }),
    http.delete("/api/workspaces/w1", () => {
      calls.deletes += 1;
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return calls;
}

const settingsLink = () => screen.queryByRole("link", { name: en.shell.settings });

describe("workspace settings: access", () => {
  it("links to the page for an administrator (workspace.update) and shows it", async () => {
    server.use(...capabilityHandlers("admin"));
    await renderApp("/w/w1/settings");
    expect(
      await screen.findByRole("heading", { name: en.workspaceSettings.title }),
    ).toBeInTheDocument();
    expect(settingsLink()).toHaveAttribute("aria-current", "page");
  });

  it("links to the page with role.manage alone, and shows only the roles section", async () => {
    server.use(...grantHandlers({ "role.manage": "all" }));
    await renderApp("/w/w1/settings");
    expect(await screen.findByRole("heading", { name: en.roles.title })).toBeInTheDocument();
    expect(settingsLink()).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: en.workspaceSettings.general.title })).toBeNull();
  });

  it("with workspace.update alone: the general section, no roles section", async () => {
    server.use(...grantHandlers({ "workspace.update": "all" }));
    await renderApp("/w/w1/settings");
    expect(
      await screen.findByRole("heading", { name: en.workspaceSettings.general.title }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: en.roles.title })).toBeNull();
  });

  it("hides the link from a reader, and a direct URL says « not found »", async () => {
    server.use(...capabilityHandlers("reader"));
    await renderApp("/w/w1/settings");
    expect(await screen.findByText(en.common.notFound)).toBeInTheDocument();
    expect(settingsLink()).toBeNull();
    expect(screen.queryByRole("heading", { name: en.workspaceSettings.title })).toBeNull();
  });

  it("shows the link to the owner even when no other right says so", async () => {
    server.use(
      http.get("/api/me", () =>
        HttpResponse.json({
          id: "u1",
          email: "a@b.c",
          name: "A",
          image: null,
          isSuperAdmin: false,
        }),
      ),
      http.get("/api/workspaces/w1/capabilities", () =>
        HttpResponse.json({ roleKey: "owner", grants: {} }),
      ),
    );
    await renderApp("/w/w1/settings");
    expect(
      await screen.findByRole("heading", { name: en.workspaceSettings.title }),
    ).toBeInTheDocument();
    expect(settingsLink()).toBeInTheDocument();
  });
});

describe("workspace settings: general", () => {
  it("renames the workspace and the workspace lists follow", async () => {
    const calls = setup();
    await renderApp("/w/w1/settings");
    const name = await screen.findByRole("textbox", { name: en.workspaceSettings.general.name });
    expect(name).toHaveValue("Acme");
    await userEvent.clear(name);
    await userEvent.type(name, "Acme 2");
    await userEvent.click(screen.getByRole("button", { name: en.workspaceSettings.general.save }));
    await waitFor(() => expect(calls.patches).toEqual([{ name: "Acme 2" }]));
    expect(
      await screen.findByRole("button", { name: `${en.shell.workspace}: Acme 2` }),
    ).toBeInTheDocument();
  });

  it("offers transfer and deletion to the owner only", async () => {
    setup({ roleKey: "admin" });
    await renderApp("/w/w1/settings");
    await screen.findByRole("textbox", { name: en.workspaceSettings.general.name });
    expect(
      screen.queryByRole("heading", { name: en.workspaceSettings.general.transfer.title }),
    ).toBeNull();
    expect(
      screen.queryByRole("heading", { name: en.workspaceSettings.general.delete.title }),
    ).toBeNull();
  });

  it("offers transfer and deletion to a super-admin who is not the owner", async () => {
    setup({ roleKey: "admin", isSuperAdmin: true });
    await renderApp("/w/w1/settings");
    expect(
      await screen.findByRole("heading", {
        name: en.workspaceSettings.general.transfer.title,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: en.workspaceSettings.general.delete.title }),
    ).toBeInTheDocument();
  });

  it("transfers to another member after a confirmation, then reloads the rights", async () => {
    const calls = setup();
    await renderApp("/w/w1/settings");
    const choice = await screen.findByRole("combobox", {
      name: en.workspaceSettings.general.transfer.member,
    });
    await userEvent.click(choice);
    // The current owner is not a candidate.
    expect(screen.queryByRole("option", { name: "Olive" })).toBeNull();
    expect(screen.getByRole("option", { name: "Cara" })).toBeInTheDocument();
    // A disabled account cannot own a workspace.
    expect(screen.queryByRole("option", { name: "Dan" })).toBeNull();
    await userEvent.click(screen.getByRole("option", { name: "Bob" }));
    await userEvent.click(
      screen.getByRole("button", { name: en.workspaceSettings.general.transfer.button }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(
      en.workspaceSettings.general.transfer.confirmDescription.replace("{{name}}", "Bob"),
    );
    expect(calls.transfers).toEqual([]);
    const before = calls.capabilityGets;
    await userEvent.click(
      within(dialog).getByRole("button", { name: en.workspaceSettings.general.transfer.confirm }),
    );
    await waitFor(() => expect(calls.transfers).toEqual([{ userId: "u2" }]));
    await waitFor(() => expect(calls.capabilityGets).toBeGreaterThan(before));
    // The list is ready for another choice, not left on the previous one.
    expect(
      await screen.findByRole("combobox", {
        name: en.workspaceSettings.general.transfer.member,
      }),
    ).toHaveTextContent(en.workspaceSettings.general.transfer.choose);
  });

  it("lets a super-admin who is a member (not owner) take ownership", async () => {
    setup(
      { roleKey: "admin", isSuperAdmin: true },
      members.map((m) =>
        m.userId === "u1"
          ? { ...m, roleKey: "admin" }
          : { ...m, roleKey: m.userId === "u2" ? "owner" : m.roleKey },
      ),
    );
    await renderApp("/w/w1/settings");
    await userEvent.click(
      await screen.findByRole("combobox", { name: en.workspaceSettings.general.transfer.member }),
    );
    expect(await screen.findByRole("option", { name: "Olive" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Bob" })).toBeNull();
  });

  it("tells that the current owner (not « you ») becomes an administrator", async () => {
    setup();
    await renderApp("/w/w1/settings");
    expect(
      await screen.findByText(en.workspaceSettings.general.transfer.description),
    ).toHaveTextContent("The current owner becomes an administrator.");
  });

  it("deletes the workspace only once its exact name is typed, then returns to the list", async () => {
    const calls = setup();
    const { router } = await renderApp("/w/w1/settings");
    const confirm = await screen.findByRole("textbox", {
      name: en.workspaceSettings.general.delete.confirmLabel.replace("{{name}}", "Acme"),
    });
    const button = screen.getByRole("button", { name: en.workspaceSettings.general.delete.button });
    expect(button).toBeDisabled();
    await userEvent.type(confirm, "acme");
    expect(button).toBeDisabled();
    await userEvent.clear(confirm);
    await userEvent.type(confirm, "Acme");
    expect(button).toBeEnabled();
    server.use(http.get("/api/workspaces", () => HttpResponse.json([])));
    await userEvent.click(button);
    await waitFor(() => expect(router.state.location.pathname).toBe("/workspaces"));
    expect(calls.deletes).toBe(1);
  });

  it("reloads the members when the transfer finds the person gone (404)", async () => {
    let gets = 0;
    setup();
    server.use(
      http.get("/api/workspaces/w1/members", () => {
        gets += 1;
        return HttpResponse.json(members);
      }),
      http.post("/api/workspaces/w1/transfer-ownership", () =>
        HttpResponse.json({ error: { code: "NOT_FOUND", message: "x" } }, { status: 404 }),
      ),
    );
    await renderApp("/w/w1/settings");
    await userEvent.click(
      await screen.findByRole("combobox", { name: en.workspaceSettings.general.transfer.member }),
    );
    await userEvent.click(screen.getByRole("option", { name: "Bob" }));
    await userEvent.click(
      screen.getByRole("button", { name: en.workspaceSettings.general.transfer.button }),
    );
    const before = gets;
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: en.workspaceSettings.general.transfer.confirm,
      }),
    );
    await waitFor(() => expect(gets).toBeGreaterThan(before));
  });
});
