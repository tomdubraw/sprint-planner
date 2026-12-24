import { GRANTABLE, SCOPABLE } from "@sp/permissions";
import { useQuery } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { capabilitiesQuery } from "../../api/queries/capabilities";
import { invitationsQuery, membersQuery } from "../../api/queries/members";
import { rolesQuery } from "../../api/queries/roles";
import en from "../../i18n/en-US.json";
import fr from "../../i18n/fr-FR.json";
import {
  builtInRoleFixtures,
  grantHandlers,
  type RoleFixture,
  roleFixture,
} from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { renderWithProviders } from "../../test/render-with-providers";
import { server } from "../../test/setup";
import { workspacesQuery } from "../workspaces/queries";
import { RolesSection } from "./roles-section";

type Json = { [key: string]: string | Json };
/** Looks a dotted permission (`task.update`) up in the nested catalog. */
const label = (catalog: Json, permission: string): string => {
  const [resource, action] = permission.split(".") as [string, string];
  return (catalog[resource] as Json)[action] as string;
};

const ACTOR_ALL = {
  "comment.create": "all",
  "role.manage": "all",
  "label.create": "all",
  "label.update": "all",
  "label.delete": "all",
  "task.update": "all",
};

const builtIns = builtInRoleFixtures();
const reader = builtIns.find((r) => r.key === "reader") as RoleFixture;
const qa = roleFixture("qa", { name: "QA", grants: { "label.create": "all" }, memberCount: 3 });

/** Serves a mutable role list for an actor holding `grants`, and records the writes. */
function setup(
  actor: Record<string, string> = ACTOR_ALL,
  initial: RoleFixture[] = [...builtIns, qa],
) {
  const roles = initial.map((r) => ({ ...r }));
  const calls = {
    posts: [] as unknown[],
    patches: [] as { key: string; body: unknown }[],
    deletes: [] as { key: string; replacementKey: string | null }[],
  };
  server.use(
    ...grantHandlers(actor),
    http.get("/api/workspaces/w1/roles", () => HttpResponse.json(roles)),
    http.post("/api/workspaces/w1/roles", async ({ request }) => {
      const body = (await request.json()) as { name: string; grants: Record<string, "all"> };
      calls.posts.push(body);
      if (roles.some((r) => r.name.toLowerCase() === body.name.toLowerCase())) {
        return HttpResponse.json(
          { error: { code: "CONFLICT", message: "taken" } },
          { status: 409 },
        );
      }
      const created = roleFixture(body.name.toLowerCase(), body);
      roles.push(created);
      return HttpResponse.json(created, { status: 201 });
    }),
    http.patch("/api/workspaces/w1/roles/:key", async ({ request, params }) => {
      const body = (await request.json()) as Partial<RoleFixture>;
      calls.patches.push({ key: String(params.key), body });
      const row = roles.find((r) => r.key === params.key) as RoleFixture;
      Object.assign(row, body);
      return HttpResponse.json(row);
    }),
    http.delete("/api/workspaces/w1/roles/:key", ({ request, params }) => {
      calls.deletes.push({
        key: String(params.key),
        replacementKey: new URL(request.url).searchParams.get("replacementKey"),
      });
      roles.splice(
        roles.findIndex((r) => r.key === params.key),
        1,
      );
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return calls;
}

const open = async (name: string) => {
  await userEvent.click(await screen.findByRole("button", { name }));
  return await screen.findByRole("dialog");
};
const editName = (n: string) => en.roles.edit.replace("{{name}}", n);
const viewName = (n: string) => en.roles.view.replace("{{name}}", n);
const deleteName = (n: string) => en.roles.delete.replace("{{name}}", n);
const perm = (p: string) => label(en.roles.permissions as Json, p);

function Observers() {
  useQuery(membersQuery("w1"));
  useQuery(invitationsQuery("w1"));
  useQuery(rolesQuery("w1"));
  useQuery(workspacesQuery);
  useQuery(capabilitiesQuery("w1"));
  return null;
}

describe("roles list", () => {
  it("lists roles with the built-in badge and the member count, built-in names translated", async () => {
    setup();
    await renderApp("/w/w1/settings");
    const admin = (await screen.findByText(en.roles.admin)).closest("li") as HTMLElement;
    expect(within(admin).getByText(en.roles.builtIn)).toBeInTheDocument();
    const custom = screen.getByText("QA").closest("li") as HTMLElement;
    expect(within(custom).queryByText(en.roles.builtIn)).toBeNull();
    expect(
      within(custom).getByText(en.roles.memberCount_other.replace("{{count}}", "3")),
    ).toBeInTheDocument();
    // The stored French name of a built-in role never leaks into the English UI.
    expect(screen.queryByText("Administrateur")).toBeNull();
  });

  it("names built-in roles in French too", async () => {
    setup();
    await renderApp("/w/w1/settings", "fr-FR");
    expect(await screen.findByText(fr.roles.editor)).toBeInTheDocument();
  });

  it("opens a role the caller cannot edit read-only: every control disabled, no save", async () => {
    setup(ACTOR_ALL, [...builtIns, { ...qa, canEdit: false }]);
    await renderApp("/w/w1/settings");
    const dialog = await open(viewName("QA"));
    expect(within(dialog).getByRole("textbox", { name: en.roles.form.name })).toBeDisabled();
    for (const box of within(dialog).getAllByRole("checkbox")) expect(box).toBeDisabled();
    for (const radio of within(dialog).getAllByRole("radio")) expect(radio).toBeDisabled();
    expect(within(dialog).queryByRole("button", { name: en.roles.form.save })).toBeNull();
    expect(screen.queryByRole("button", { name: deleteName("QA") })).toBeNull();
  });

  it("offers no deletion for a built-in role", async () => {
    setup();
    await renderApp("/w/w1/settings");
    await screen.findByText(en.roles.admin);
    expect(screen.queryByRole("button", { name: deleteName(en.roles.admin) })).toBeNull();
    expect(screen.getByRole("button", { name: deleteName("QA") })).toBeInTheDocument();
  });
});

describe("role editor", () => {
  it("creates a role starting from Reader and sends the exact body", async () => {
    const calls = setup(ACTOR_ALL, [
      ...builtIns.filter((r) => r.key !== "reader"),
      { ...reader, grants: { "comment.create": "all" } },
    ]);
    await renderApp("/w/w1/settings");
    const dialog = await open(en.roles.new);
    await userEvent.type(
      within(dialog).getByRole("textbox", { name: en.roles.form.name }),
      "Triage",
    );
    await userEvent.click(within(dialog).getByRole("checkbox", { name: perm("label.create") }));
    const editTasks = within(dialog).getByRole("radiogroup", { name: perm("task.update") });
    await userEvent.click(within(editTasks).getByRole("radio", { name: en.roles.scope.own }));
    await userEvent.click(within(dialog).getByRole("button", { name: en.roles.form.create }));
    await waitFor(() =>
      expect(calls.posts).toEqual([
        {
          name: "Triage",
          grants: { "comment.create": "all", "label.create": "all", "task.update": "own" },
        },
      ]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("Triage")).toBeInTheDocument();
  });

  it("« Start from » prefills the rights of the chosen role", async () => {
    setup();
    await renderApp("/w/w1/settings");
    const dialog = await open(en.roles.new);
    const box = within(dialog).getByRole("checkbox", { name: perm("label.create") });
    expect(box).not.toBeChecked();
    await userEvent.click(within(dialog).getByRole("combobox", { name: en.roles.form.startFrom }));
    await userEvent.click(await screen.findByRole("option", { name: "QA" }));
    expect(box).toBeChecked();
  });

  it("disables a right the actor lacks, with the reason, and sends none of them", async () => {
    const calls = setup({ "role.manage": "all", "label.create": "all", "task.update": "own" });
    await renderApp("/w/w1/settings");
    const dialog = await open(en.roles.new);
    const deleteLabels = within(dialog).getByRole("checkbox", { name: perm("label.delete") });
    expect(deleteLabels).toBeDisabled();
    expect(deleteLabels).toHaveAccessibleDescription(en.roles.form.notHeld);
    expect(within(dialog).getByRole("checkbox", { name: perm("label.create") })).toBeEnabled();
    // Held only as « their own »: that scope is offered, « all » is not.
    const tasks = within(dialog).getByRole("radiogroup", { name: perm("task.update") });
    expect(within(tasks).getByRole("radio", { name: en.roles.scope.own })).toBeEnabled();
    expect(within(tasks).getByRole("radio", { name: en.roles.scope.all })).toBeDisabled();
    expect(within(tasks).getByRole("radio", { name: en.roles.scope.none })).toBeEnabled();
    // Starting from Editor must not prefill rights the actor lacks.
    await userEvent.type(within(dialog).getByRole("textbox", { name: en.roles.form.name }), "X");
    await userEvent.click(within(dialog).getByRole("combobox", { name: en.roles.form.startFrom }));
    await userEvent.click(await screen.findByRole("option", { name: en.roles.editor }));
    await userEvent.click(within(dialog).getByRole("button", { name: en.roles.form.create }));
    await waitFor(() => expect(calls.posts).toHaveLength(1));
    expect(calls.posts[0]).toEqual({
      name: "X",
      grants: { "label.create": "all", "task.update": "own" },
    });
  });

  it("shows « name already used » on a 409 and keeps the editor open", async () => {
    setup();
    await renderApp("/w/w1/settings");
    const dialog = await open(en.roles.new);
    await userEvent.type(within(dialog).getByRole("textbox", { name: en.roles.form.name }), "qa");
    await userEvent.click(within(dialog).getByRole("button", { name: en.roles.form.create }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(en.roles.form.nameTaken);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("recalls how many members an edit touches, and sends name and grants", async () => {
    const calls = setup();
    await renderApp("/w/w1/settings");
    const dialog = await open(editName("QA"));
    expect(dialog).toHaveTextContent(en.roles.form.affected_other.replace("{{count}}", "3"));
    const name = within(dialog).getByRole("textbox", { name: en.roles.form.name });
    await userEvent.clear(name);
    await userEvent.type(name, "QA team");
    await userEvent.click(within(dialog).getByRole("checkbox", { name: perm("label.update") }));
    await userEvent.click(within(dialog).getByRole("button", { name: en.roles.form.save }));
    await waitFor(() =>
      expect(calls.patches).toEqual([
        {
          key: "qa",
          body: { name: "QA team", grants: { "label.create": "all", "label.update": "all" } },
        },
      ]),
    );
  });

  it("edits a built-in role's rights only: its name is fixed and not sent", async () => {
    const calls = setup();
    await renderApp("/w/w1/settings");
    const dialog = await open(editName(en.roles.reader));
    expect(within(dialog).getByRole("textbox", { name: en.roles.form.name })).toBeDisabled();
    await userEvent.click(within(dialog).getByRole("checkbox", { name: perm("label.create") }));
    await userEvent.click(within(dialog).getByRole("button", { name: en.roles.form.save }));
    await waitFor(() =>
      expect(calls.patches).toEqual([
        { key: "reader", body: { grants: { "label.create": "all" } } },
      ]),
    );
  });

  it("reminds that everyone sees the projects they can access", async () => {
    setup();
    await renderApp("/w/w1/settings");
    const dialog = await open(en.roles.new);
    expect(dialog).toHaveTextContent(en.roles.form.alwaysSee);
  });

  it("refetches roles, members, invitations, rights and the workspace list after a change", async () => {
    setup();
    const gets = { members: 0, invitations: 0, capabilities: 0, workspaces: 0, roles: 0 };
    server.use(
      http.get("/api/workspaces/w1/roles", () => {
        gets.roles += 1;
        return HttpResponse.json([...builtIns, qa]);
      }),
      http.get("/api/workspaces/w1/members", () => {
        gets.members += 1;
        return HttpResponse.json([]);
      }),
      http.get("/api/workspaces/w1/invitations", () => {
        gets.invitations += 1;
        return HttpResponse.json([]);
      }),
      http.get("/api/workspaces", () => {
        gets.workspaces += 1;
        return HttpResponse.json([]);
      }),
      http.get("/api/workspaces/w1/capabilities", () => {
        gets.capabilities += 1;
        return HttpResponse.json({ roleKey: "custom", grants: ACTOR_ALL });
      }),
    );
    await renderWithProviders(
      <>
        <Observers />
        <RolesSection workspaceId="w1" />
      </>,
    );
    await waitFor(() =>
      expect(gets).toMatchObject({ members: 1, invitations: 1, capabilities: 1, workspaces: 1 }),
    );
    const dialog = await open(editName("QA"));
    await userEvent.click(within(dialog).getByRole("checkbox", { name: perm("label.update") }));
    const before = { ...gets };
    await userEvent.click(within(dialog).getByRole("button", { name: en.roles.form.save }));
    for (const key of ["members", "invitations", "capabilities", "workspaces", "roles"] as const) {
      await waitFor(() => expect(gets[key], key).toBeGreaterThan(before[key]));
    }
  });

  it("keeps a right the actor lacks unsettable but not re-grantable, as a box and as a scope", async () => {
    setup({ "role.manage": "all" }, [
      ...builtIns,
      roleFixture("qa", { name: "QA", grants: { "label.delete": "all", "task.update": "all" } }),
    ]);
    await renderApp("/w/w1/settings");
    const dialog = await open(editName("QA"));
    const box = within(dialog).getByRole("checkbox", { name: perm("label.delete") });
    const tasks = within(dialog).getByRole("radiogroup", { name: perm("task.update") });
    expect(box).toBeChecked();
    expect(box).toBeEnabled();
    expect(within(tasks).getByRole("radio", { name: en.roles.scope.none })).toBeEnabled();
    await userEvent.click(box);
    expect(box).not.toBeChecked();
    expect(box).toBeDisabled();
    await userEvent.click(within(tasks).getByRole("radio", { name: en.roles.scope.none }));
    expect(within(tasks).getByRole("radio", { name: en.roles.scope.all })).toBeDisabled();
  });

  it("recalls pending invitations too in the save note", async () => {
    setup(ACTOR_ALL, [
      ...builtIns,
      { ...qa, memberCount: 2, pendingInvitationCount: 1 },
      roleFixture("solo", { name: "Solo", pendingInvitationCount: 1 }),
    ]);
    await renderApp("/w/w1/settings");
    const both = await open(editName("QA"));
    expect(both).toHaveTextContent(
      en.roles.form.affectedBoth
        .replace("{{members}}", "2 members")
        .replace("{{invitations}}", "1 pending invitation"),
    );
    await userEvent.click(within(both).getByRole("button", { name: en.roles.form.cancel }));
    const solo = await open(editName("Solo"));
    expect(solo).toHaveTextContent(en.roles.form.affectedInvitations_one.replace("{{count}}", "1"));
  });

  it("uses masculine scope labels for comments in French", async () => {
    setup();
    await renderApp("/w/w1/settings", "fr-FR");
    await userEvent.click(await screen.findByRole("button", { name: fr.roles.new }));
    const dialog = await screen.findByRole("dialog");
    const comments = within(dialog).getByRole("radiogroup", {
      name: fr.roles.permissions.comment.update,
    });
    expect(within(comments).getByRole("radio", { name: "Les siens" })).toBeInTheDocument();
    expect(within(comments).getByRole("radio", { name: "Tous" })).toBeInTheDocument();
    const tasks = within(dialog).getByRole("radiogroup", {
      name: fr.roles.permissions.task.update,
    });
    expect(within(tasks).getByRole("radio", { name: "Les siennes" })).toBeInTheDocument();
  });
});

describe("role editor: every grantable right", () => {
  it("shows each right once, as a checkbox or a scope choice, labelled in both languages", async () => {
    setup({ ...Object.fromEntries(GRANTABLE.map((p) => [p, "all"])) });
    await renderApp("/w/w1/settings");
    const dialog = await open(en.roles.new);
    for (const permission of GRANTABLE) {
      const english = label(en.roles.permissions as Json, permission);
      const french = label(fr.roles.permissions as Json, permission);
      expect(english, permission).toBeTruthy();
      expect(french, permission).toBeTruthy();
      expect(french, permission).not.toBe(english);
      const role = SCOPABLE.has(permission) ? "radiogroup" : "checkbox";
      expect(within(dialog).getAllByRole(role, { name: english }), permission).toHaveLength(1);
    }
    // Nothing else is offered: no `workspace.delete`, no extra control.
    expect(
      within(dialog).getAllByRole("checkbox").length +
        within(dialog).getAllByRole("radiogroup").length,
    ).toBe(GRANTABLE.length);
  });
});

describe("role deletion", () => {
  it("asks a simple confirmation for an unused role", async () => {
    const calls = setup(ACTOR_ALL, [...builtIns, { ...qa, memberCount: 0 }]);
    await renderApp("/w/w1/settings");
    const dialog = await open(deleteName("QA"));
    expect(within(dialog).queryByRole("combobox")).toBeNull();
    await userEvent.click(
      within(dialog).getByRole("button", { name: en.roles.deleteDialog.confirm }),
    );
    await waitFor(() => expect(calls.deletes).toEqual([{ key: "qa", replacementKey: null }]));
    await waitFor(() => expect(screen.queryByText("QA")).toBeNull());
  });

  it("requires a replacement among assignable roles for a used role, and shows both counters", async () => {
    const calls = setup(
      ACTOR_ALL,
      [...builtIns, qa, roleFixture("ops", { name: "Ops", canAssign: false })].map((r) =>
        r.key === "qa" ? { ...r, memberCount: 2, pendingInvitationCount: 1 } : r,
      ),
    );
    await renderApp("/w/w1/settings");
    const dialog = await open(deleteName("QA"));
    expect(dialog).toHaveTextContent(en.roles.memberCount_other.replace("{{count}}", "2"));
    expect(dialog).toHaveTextContent(en.roles.pendingCount_one.replace("{{count}}", "1"));
    const confirm = within(dialog).getByRole("button", { name: en.roles.deleteDialog.confirm });
    expect(confirm).toBeDisabled();
    await userEvent.click(
      within(dialog).getByRole("combobox", { name: en.roles.deleteDialog.replacement }),
    );
    const options = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(options).toEqual([en.roles.admin, en.roles.editor, en.roles.reader]);
    await userEvent.click(screen.getByRole("option", { name: en.roles.reader }));
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    await waitFor(() => expect(calls.deletes).toEqual([{ key: "qa", replacementKey: "reader" }]));
  });

  it("on a 409 refetches the roles and asks for a replacement with the fresh counts", async () => {
    setup(ACTOR_ALL, [...builtIns, { ...qa, memberCount: 0 }]);
    let attempts = 0;
    server.use(
      http.delete("/api/workspaces/w1/roles/qa", () => {
        attempts += 1;
        return HttpResponse.json(
          { error: { code: "CONFLICT", message: "in use" } },
          { status: 409 },
        );
      }),
      http.get("/api/workspaces/w1/roles", () =>
        HttpResponse.json([...builtIns, { ...qa, memberCount: attempts > 0 ? 4 : 0 }]),
      ),
    );
    await renderApp("/w/w1/settings");
    const dialog = await open(deleteName("QA"));
    await userEvent.click(
      within(dialog).getByRole("button", { name: en.roles.deleteDialog.confirm }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      en.roles.deleteDialog.nowUsed,
    );
    expect(
      await within(dialog).findByRole("combobox", { name: en.roles.deleteDialog.replacement }),
    ).toBeInTheDocument();
    expect(dialog).toHaveTextContent(en.roles.memberCount_other.replace("{{count}}", "4"));
    expect(
      within(dialog).getByRole("button", { name: en.roles.deleteDialog.confirm }),
    ).toBeDisabled();
  });

  it("moves focus to « New role » once the role is deleted", async () => {
    setup(ACTOR_ALL, [...builtIns, { ...qa, memberCount: 0 }]);
    await renderApp("/w/w1/settings");
    const dialog = await open(deleteName("QA"));
    await userEvent.click(
      within(dialog).getByRole("button", { name: en.roles.deleteDialog.confirm }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.getByRole("button", { name: en.roles.new })).toHaveFocus());
  });

  describe("role editor: stale list", () => {
    it("reloads the roles when saving finds the role gone (404)", async () => {
      let gets = 0;
      setup();
      server.use(
        http.get("/api/workspaces/w1/roles", () => {
          gets += 1;
          return HttpResponse.json([...builtIns, qa]);
        }),
        http.patch("/api/workspaces/w1/roles/qa", () =>
          HttpResponse.json({ error: { code: "NOT_FOUND", message: "x" } }, { status: 404 }),
        ),
      );
      await renderApp("/w/w1/settings");
      const dialog = await open(editName("QA"));
      const before = gets;
      await userEvent.click(within(dialog).getByRole("button", { name: en.roles.form.save }));
      await waitFor(() => expect(gets).toBeGreaterThan(before));
    });
  });
});
