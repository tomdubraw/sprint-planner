import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import { capabilityHandlers, project } from "../../test/fixtures";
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
    await waitFor(() => expect(removed).toBe(true));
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
        HttpResponse.json({ error: { code: "FORBIDDEN", message: "x" } }, { status: 403 }),
      ),
    );
    await renderApp("/w/w1/members");
    const row = (await screen.findByText("Eddy")).closest("tr") as HTMLElement;
    await userEvent.selectOptions(within(row).getByLabelText(en.members.role), "admin");
    expect(await within(row).findByRole("alert")).toHaveTextContent(en.common.error);
  });
});
