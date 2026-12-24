import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import { adminWorkspace, superAdminMe } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const list = [
  adminWorkspace("w1", { name: "Acme", memberCount: 4, projectCount: 2 }),
  adminWorkspace("w4", { name: "Delta", owner: null, pendingOwnerEmail: null }),
  adminWorkspace("w2", { name: "Bêta", owner: null, pendingOwnerEmail: "future@x.y" }),
  adminWorkspace("w3", {
    name: "Gamma",
    owner: { userId: "o3", name: "Gaby", email: "gaby@x.y", disabled: true },
  }),
];

function setup(extra: Parameters<typeof server.use> = []) {
  server.use(
    http.get("/api/me", () => HttpResponse.json(superAdminMe)),
    http.get("/api/workspaces", () => HttpResponse.json([])),
    http.get("/api/admin/workspaces", () => HttpResponse.json(list)),
    http.get("/api/admin/users", () => HttpResponse.json([])),
    ...extra,
  );
}

const rowOf = async (name: string) =>
  (await screen.findByRole("link", { name })).closest("tr") as HTMLElement;

describe("administration: workspaces", () => {
  it("lists name, owner, counts and creation date", async () => {
    setup();
    await renderApp("/admin");
    const row = await rowOf("Acme");
    expect(within(row).getByText("Olive")).toBeInTheDocument();
    expect(within(row).getByText("olive@x.y")).toBeInTheDocument();
    expect(within(row).getByText("4")).toBeInTheDocument();
    expect(within(row).getByText("2")).toBeInTheDocument();
    for (const header of ["name", "owner", "members", "projects", "createdAt"] as const)
      expect(
        screen.getByRole("columnheader", { name: en.admin.workspaces[header] }),
      ).toBeInTheDocument();
  });

  it("shows « Pending invitation » with the address when nobody owns the workspace yet", async () => {
    setup();
    await renderApp("/admin");
    const row = await rowOf("Bêta");
    expect(within(row).getByText(en.admin.workspaces.pendingOwner)).toBeInTheDocument();
    expect(within(row).getByText("future@x.y")).toBeInTheDocument();
  });

  it("flags a disabled owner with a link to the workspace settings", async () => {
    setup();
    await renderApp("/admin");
    const row = await rowOf("Gamma");
    expect(within(row).getByText(en.admin.workspaces.ownerDisabled)).toBeInTheDocument();
    expect(within(row).getByRole("link", { name: en.admin.workspaces.transfer })).toHaveAttribute(
      "href",
      "/w/w3/settings",
    );
    expect(
      within(await rowOf("Acme")).queryByText(en.admin.workspaces.ownerDisabled),
    ).not.toBeInTheDocument();
  });

  it("opens a workspace and its settings", async () => {
    setup();
    await renderApp("/admin");
    const row = await rowOf("Acme");
    expect(within(row).getByRole("link", { name: "Acme" })).toHaveAttribute("href", "/w/w1");
    expect(
      within(row).getByRole("link", {
        name: en.admin.workspaces.settings.replace("{{name}}", "Acme"),
      }),
    ).toHaveAttribute("href", "/w/w1/settings");
  });

  it("filters by name, ignoring case and accents", async () => {
    setup();
    await renderApp("/admin");
    await screen.findByRole("link", { name: "Acme" });
    const search = screen.getByRole("searchbox", { name: en.admin.workspaces.search });
    await userEvent.type(search, "BETA");
    expect(screen.queryByRole("link", { name: "Acme" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Bêta" })).toBeInTheDocument();
    await userEvent.type(search, "zzz");
    expect(await screen.findByText(en.admin.workspaces.empty)).toBeInTheDocument();
  });

  it("creates a workspace with the existing dialog", async () => {
    let created: unknown;
    setup([
      http.post("/api/workspaces", async ({ request }) => {
        created = await request.json();
        return HttpResponse.json({ id: "w9" }, { status: 201 });
      }),
    ]);
    await renderApp("/admin");
    await screen.findByRole("link", { name: "Acme" });
    await userEvent.click(screen.getByRole("button", { name: en.workspaces.new }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText(en.workspaces.name), "Delta");
    await userEvent.type(within(dialog).getByLabelText(en.workspaces.ownerEmail), "d@x.y");
    await userEvent.click(within(dialog).getByRole("button", { name: en.workspaces.create }));
    await screen.findByText(en.workspaces.created);
    expect(created).toEqual({ name: "Delta", ownerEmail: "d@x.y" });
  });

  it("says « No owner » (not an empty invitation) and links to the settings", async () => {
    setup();
    await renderApp("/admin");
    const row = await rowOf("Delta");
    expect(within(row).getByText(en.admin.workspaces.noOwner)).toBeInTheDocument();
    expect(within(row).queryByText(en.admin.workspaces.pendingOwner)).not.toBeInTheDocument();
    expect(within(row).getByRole("link", { name: en.admin.workspaces.transfer })).toHaveAttribute(
      "href",
      "/w/w4/settings",
    );
  });
});
