import { QueryObserver } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { membersQuery } from "../../api/queries/members";
import en from "../../i18n/en-US.json";
import { adminUser, adminWorkspace, superAdminMe } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const t = en.admin.users;
const owned = [{ id: "w1", name: "Acme", roleKey: "owner", roleName: "Propriétaire" }];

const users = [
  adminUser("u1", { name: "Alice", email: "alice@x.y", isSuperAdmin: true }), // the caller
  adminUser("u2", {
    name: "Élodie Martin",
    email: "Elodie@Corp.test",
    workspaces: [...owned, { id: "w2", name: "Bêta", roleKey: "qa", roleName: "QA lead" }],
  }),
  adminUser("u3", { name: "Gaby", email: "gaby@x.y", disabled: true }),
  adminUser("u4", { name: "Sam", email: "sam@x.y", isSuperAdmin: true }),
];

function setup(extra: Parameters<typeof server.use> = []) {
  const calls = { patches: [] as unknown[], resets: [] as string[] };
  server.use(
    http.get("/api/me", () => HttpResponse.json({ ...superAdminMe, id: "u1" })),
    http.get("/api/workspaces", () => HttpResponse.json([])),
    http.get("/api/admin/workspaces", () => HttpResponse.json([adminWorkspace("w1")])),
    http.get("/api/admin/users", () => HttpResponse.json(users)),
    http.patch("/api/admin/users/:id", async ({ request, params }) => {
      calls.patches.push({ id: params.id, ...((await request.json()) as object) });
      return HttpResponse.json(users[1]);
    }),
    http.post("/api/admin/users/:id/password-reset", ({ params }) => {
      calls.resets.push(String(params.id));
      return new HttpResponse(null, { status: 204 });
    }),
    ...extra,
  );
  return calls;
}

async function openUsers() {
  await renderApp("/admin");
  await userEvent.click(await screen.findByRole("tab", { name: en.admin.usersTab }));
  await screen.findByText("Gaby");
}

const rowOf = (name: string) => screen.getByText(name).closest("tr") as HTMLElement;

async function pick(name: string, action: string) {
  await userEvent.click(
    within(rowOf(name)).getByRole("button", { name: t.actionsFor.replace("{{name}}", name) }),
  );
  await userEvent.click(await screen.findByRole("menuitem", { name: action }));
  return await screen.findByRole("dialog");
}

describe("administration: users", () => {
  it("lists name, e-mail, super-admin, state, workspaces with their role, and creation date", async () => {
    setup();
    await openUsers();
    for (const header of [
      "name",
      "email",
      "superAdmin",
      "status",
      "workspaces",
      "createdAt",
    ] as const)
      expect(screen.getByRole("columnheader", { name: t[header] })).toBeInTheDocument();
    const row = rowOf("Élodie Martin");
    expect(within(row).getByText("Elodie@Corp.test")).toBeInTheDocument();
    expect(within(row).getByText(t.active)).toBeInTheDocument();
    expect(within(row).getByText(/Acme/)).toHaveTextContent(en.roles.owner);
    expect(within(row).getByText(/Bêta/)).toHaveTextContent("QA lead");
    expect(within(rowOf("Gaby")).getByText(t.disabled)).toBeInTheDocument();
  });

  it("searches name or e-mail, ignoring case and accents", async () => {
    setup();
    await openUsers();
    const search = screen.getByRole("searchbox", { name: t.search });
    await userEvent.type(search, "ELODIE");
    expect(screen.getByText("Élodie Martin")).toBeInTheDocument();
    expect(screen.queryByText("Gaby")).not.toBeInTheDocument();
    await userEvent.clear(search);
    await userEvent.type(search, "élodie@corp");
    expect(screen.getByText("Élodie Martin")).toBeInTheDocument();
    expect(screen.queryByText("Sam")).not.toBeInTheDocument();
    await userEvent.clear(search);
    await userEvent.type(search, "nobody");
    expect(await screen.findByText(t.empty)).toBeInTheDocument();
  });

  it("disables only after a confirmation that lists the workspaces the account owns", async () => {
    const calls = setup();
    await openUsers();
    const dialog = await pick("Élodie Martin", t.disable);
    expect(calls.patches).toEqual([]);
    expect(within(dialog).getByText(t.confirm.disableOwned)).toBeInTheDocument();
    expect(within(dialog).getByText("Acme")).toBeInTheDocument();
    expect(within(dialog).queryByText("Bêta")).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: t.confirm.disableConfirm }));
    await waitFor(() => expect(calls.patches).toEqual([{ id: "u2", disabled: true }]));
    expect(await screen.findByText(t.toast.disabled)).toBeInTheDocument();
  });

  it("enables a disabled account after a confirmation", async () => {
    const calls = setup();
    await openUsers();
    const dialog = await pick("Gaby", t.enable);
    await userEvent.click(within(dialog).getByRole("button", { name: t.confirm.enableConfirm }));
    await waitFor(() => expect(calls.patches).toEqual([{ id: "u3", disabled: false }]));
  });

  it("names or removes a super-admin after a confirmation", async () => {
    const calls = setup();
    await openUsers();
    let dialog = await pick("Élodie Martin", t.makeSuperAdmin);
    await userEvent.click(within(dialog).getByRole("button", { name: t.confirm.promoteConfirm }));
    await waitFor(() => expect(calls.patches).toEqual([{ id: "u2", isSuperAdmin: true }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    dialog = await pick("Sam", t.removeSuperAdmin);
    await userEvent.click(within(dialog).getByRole("button", { name: t.confirm.demoteConfirm }));
    await waitFor(() =>
      expect(calls.patches).toEqual([
        { id: "u2", isSuperAdmin: true },
        { id: "u4", isSuperAdmin: false },
      ]),
    );
  });

  it("offers neither disabling nor removing the super-admin role on one's own row", async () => {
    setup();
    await openUsers();
    await userEvent.click(
      within(rowOf("Alice")).getByRole("button", {
        name: t.actionsFor.replace("{{name}}", "Alice"),
      }),
    );
    expect(await screen.findByRole("menuitem", { name: t.sendReset })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: t.disable })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: t.removeSuperAdmin })).not.toBeInTheDocument();
  });

  it("sends a reset link after a confirmation, and cannot for a disabled account", async () => {
    const calls = setup();
    await openUsers();
    const dialog = await pick("Élodie Martin", t.sendReset);
    expect(calls.resets).toEqual([]);
    expect(
      within(dialog).getByText(t.confirm.resetMessage.replace("{{email}}", "Elodie@Corp.test")),
    ).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: t.confirm.resetConfirm }));
    await waitFor(() => expect(calls.resets).toEqual(["u2"]));
    expect(await screen.findByText(t.toast.resetSent)).toBeInTheDocument();

    await userEvent.click(
      within(rowOf("Gaby")).getByRole("button", { name: t.actionsFor.replace("{{name}}", "Gaby") }),
    );
    expect(await screen.findByRole("menuitem", { name: t.sendReset })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("explains a mail outage on a 502 rather than a generic error", async () => {
    setup();
    server.use(
      http.post("/api/admin/users/:id/password-reset", () =>
        HttpResponse.json({ error: { code: "MAIL_FAILED", message: "x" } }, { status: 502 }),
      ),
    );
    await openUsers();
    const dialog = await pick("Élodie Martin", t.sendReset);
    await userEvent.click(within(dialog).getByRole("button", { name: t.confirm.resetConfirm }));
    expect(await screen.findByText(t.mailFailed)).toBeInTheDocument();
    expect(screen.queryByText(en.common.error)).not.toBeInTheDocument();
  });

  it("on a 403 (rights lost) leaves the console and drops the Administration link", async () => {
    let stillAdmin = true;
    setup();
    server.use(
      http.get("/api/me", () =>
        HttpResponse.json({ ...superAdminMe, id: "u1", isSuperAdmin: stillAdmin }),
      ),
      http.patch("/api/admin/users/:id", () => {
        stillAdmin = false;
        return HttpResponse.json({ error: { code: "FORBIDDEN", message: "x" } }, { status: 403 });
      }),
    );
    const { router } = await renderApp("/admin");
    await userEvent.click(await screen.findByRole("tab", { name: en.admin.usersTab }));
    await screen.findByText("Gaby");
    const dialog = await pick("Élodie Martin", t.disable);
    await userEvent.click(within(dialog).getByRole("button", { name: t.confirm.disableConfirm }));
    await waitFor(() => expect(router.state.location.pathname).not.toBe("/admin"));
    await userEvent.click(await screen.findByRole("button", { name: en.shell.userMenu }));
    expect(await screen.findByRole("menuitem", { name: en.header.signOut })).toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: en.shell.administration }),
    ).not.toBeInTheDocument();
  });

  it("on a 409 says the account changed and reloads the list", async () => {
    let listGets = 0;
    setup();
    server.use(
      http.get("/api/admin/users", () => {
        listGets += 1;
        return HttpResponse.json(users);
      }),
      http.patch("/api/admin/users/:id", () =>
        HttpResponse.json({ error: { code: "CONFLICT", message: "x" } }, { status: 409 }),
      ),
    );
    await openUsers();
    const before = listGets;
    const dialog = await pick("Élodie Martin", t.disable);
    await userEvent.click(within(dialog).getByRole("button", { name: t.confirm.disableConfirm }));
    expect(await screen.findByText(t.changedMeanwhile)).toBeInTheDocument();
    await waitFor(() => expect(listGets).toBeGreaterThan(before));
  });

  it("refetches a mounted members query once an account is disabled", async () => {
    let memberGets = 0;
    setup();
    server.use(
      http.get("/api/workspaces/w1/members", () => {
        memberGets += 1;
        return HttpResponse.json([]);
      }),
    );
    const { queryClient } = await renderApp("/admin");
    const observer = new QueryObserver(queryClient, membersQuery("w1"));
    const unsubscribe = observer.subscribe(() => {});
    await waitFor(() => expect(memberGets).toBe(1));
    await userEvent.click(await screen.findByRole("tab", { name: en.admin.usersTab }));
    await screen.findByText("Gaby");
    const dialog = await pick("Élodie Martin", t.disable);
    await userEvent.click(within(dialog).getByRole("button", { name: t.confirm.disableConfirm }));
    await waitFor(() => expect(memberGets).toBe(2));
    unsubscribe();
  });
});
