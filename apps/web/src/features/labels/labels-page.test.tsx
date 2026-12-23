import { useQuery } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { backlogQuery } from "../../api/queries/backlog";
import { taskQuery } from "../../api/queries/board";
import en from "../../i18n/en-US.json";
import { capabilityHandlers, grantHandlers } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { renderWithProviders } from "../../test/render-with-providers";
import { server } from "../../test/setup";
import { LabelsPage } from "./labels-page";

type Label = { id: string; workspaceId: string; name: string; color: string };
const label = (id: string, name: string, color: string): Label => ({
  id,
  workspaceId: "w1",
  name,
  color,
});

/** Serves a mutable label list and records the calls the page makes. */
function setup(
  role: "admin" | "reader" | Record<string, string>,
  initial = [label("l1", "Bug", "red"), label("l2", "UX", "blue")],
) {
  const labels = initial.map((l) => ({ ...l }));
  const calls = {
    posts: [] as unknown[],
    patches: [] as unknown[],
    deleted: [] as string[],
    backlogGets: 0,
    taskGets: 0,
  };
  const taken = (name: string, except?: string) =>
    labels.some((l) => l.id !== except && l.name.toLowerCase() === name.toLowerCase());
  const conflict = () =>
    HttpResponse.json({ error: { code: "CONFLICT", message: "taken" } }, { status: 409 });
  server.use(
    ...(typeof role === "string" ? capabilityHandlers(role) : grantHandlers(role)),
    http.get("/api/workspaces/w1/labels", () => HttpResponse.json(labels)),
    http.post("/api/workspaces/w1/labels", async ({ request }) => {
      const body = (await request.json()) as { name: string; color: string };
      calls.posts.push(body);
      if (taken(body.name)) return conflict();
      const created = label(`n${labels.length}`, body.name, body.color);
      labels.push(created);
      return HttpResponse.json(created, { status: 201 });
    }),
    http.patch("/api/workspaces/w1/labels/:id", async ({ request, params }) => {
      const body = (await request.json()) as { name?: string; color?: string };
      calls.patches.push({ id: params.id, ...body });
      if (body.name && taken(body.name, String(params.id))) return conflict();
      const row = labels.find((l) => l.id === params.id);
      Object.assign(row ?? {}, body);
      return HttpResponse.json(row);
    }),
    http.delete("/api/workspaces/w1/labels/:id", ({ params }) => {
      calls.deleted.push(String(params.id));
      labels.splice(
        labels.findIndex((l) => l.id === params.id),
        1,
      );
      return new HttpResponse(null, { status: 204 });
    }),
    http.get("/api/projects/p1/backlog", () => {
      calls.backlogGets += 1;
      return HttpResponse.json({ sprints: [], backlog: { tasks: [] }, closedSprints: [] });
    }),
    http.get("/api/tasks/t1", () => {
      calls.taskGets += 1;
      return HttpResponse.json({ id: "t1" });
    }),
  );
  return calls;
}

const editLabel = (name: string) => en.labels.editFor.replace("{{name}}", name);
const deleteLabel = (name: string) => en.labels.deleteFor.replace("{{name}}", name);

/** Stand-ins for an open backlog and an open task panel. */
function Observers() {
  useQuery(backlogQuery("p1"));
  useQuery(taskQuery("t1"));
  return null;
}

describe("labels page", () => {
  it("lists the workspace labels", async () => {
    setup("admin");
    await renderApp("/w/w1/labels");
    expect(await screen.findByText("Bug")).toBeInTheDocument();
    expect(screen.getByText("UX")).toBeInTheDocument();
  });

  it("links to the page from the sidebar, right after « Members »", async () => {
    setup("admin");
    await renderApp("/w/w1/labels");
    const nav = await screen.findByRole("navigation", { name: en.shell.nav });
    const names = within(nav)
      .getAllByRole("link")
      .map((link) => link.textContent);
    expect(names.indexOf(en.labels.title)).toBe(names.indexOf(en.shell.members) + 1);
    expect(within(nav).getByRole("link", { name: en.labels.title })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("creates a label with a name and a colour", async () => {
    const calls = setup("admin");
    await renderApp("/w/w1/labels");
    await screen.findByText("Bug");
    await userEvent.type(screen.getByRole("textbox", { name: en.labels.name }), "  Docs  ");
    await userEvent.click(screen.getByRole("radio", { name: en.labels.colors.green }));
    await userEvent.click(screen.getByRole("button", { name: en.labels.create }));
    expect(await screen.findByText("Docs")).toBeInTheDocument();
    expect(calls.posts).toEqual([{ name: "Docs", color: "green" }]);
    const again = screen.getByRole("textbox", { name: en.labels.name });
    expect(again).toHaveValue("");
    expect(again).toHaveFocus();
  });

  it("tells the user when the name is already taken (409), whatever the case", async () => {
    const calls = setup("admin");
    await renderApp("/w/w1/labels");
    await screen.findByText("Bug");
    await userEvent.type(screen.getByRole("textbox", { name: en.labels.name }), "bug");
    await userEvent.click(screen.getByRole("button", { name: en.labels.create }));
    expect(await screen.findByRole("alert")).toHaveTextContent(en.labels.nameTaken);
    expect(calls.posts).toHaveLength(1);
    expect(screen.getAllByText(/^bug$/i)).toHaveLength(1);
  });

  it("renames a label and changes its colour", async () => {
    const calls = setup("admin");
    await renderApp("/w/w1/labels");
    await userEvent.click(await screen.findByRole("button", { name: editLabel("Bug") }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByRole("textbox", { name: en.labels.name });
    expect(name).toHaveValue("Bug");
    expect(within(dialog).getByRole("radio", { name: en.labels.colors.red })).toBeChecked();
    await userEvent.clear(name);
    await userEvent.type(name, "Defect");
    await userEvent.click(within(dialog).getByRole("radio", { name: en.labels.colors.teal }));
    await userEvent.click(within(dialog).getByRole("button", { name: en.labels.save }));
    expect(await screen.findByText("Defect")).toBeInTheDocument();
    expect(calls.patches).toEqual([{ id: "l1", name: "Defect", color: "teal" }]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the edit dialog open with a message when the new name is taken", async () => {
    setup("admin");
    await renderApp("/w/w1/labels");
    await userEvent.click(await screen.findByRole("button", { name: editLabel("Bug") }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByRole("textbox", { name: en.labels.name });
    await userEvent.clear(name);
    await userEvent.type(name, "ux");
    await userEvent.click(within(dialog).getByRole("button", { name: en.labels.save }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(en.labels.nameTaken);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("deletes a label only after the confirmation", async () => {
    const calls = setup("admin");
    await renderApp("/w/w1/labels");
    await userEvent.click(await screen.findByRole("button", { name: deleteLabel("Bug") }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: en.labels.cancel }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.deleted).toEqual([]);
    expect(screen.getByText("Bug")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: deleteLabel("Bug") }));
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: en.labels.deleteConfirm,
      }),
    );
    await waitFor(() => expect(screen.queryByText("Bug")).not.toBeInTheDocument());
    expect(calls.deleted).toEqual(["l1"]);
    expect(screen.getByText("UX")).toBeInTheDocument();
  });

  it("shows the list but no form, edit or delete to someone without label rights", async () => {
    setup("reader");
    await renderApp("/w/w1/labels");
    expect(await screen.findByText("Bug")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: en.labels.name })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: en.labels.create })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: editLabel("Bug") })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: deleteLabel("Bug") })).not.toBeInTheDocument();
  });

  it("with only label.create: the form is there, edit and delete are not", async () => {
    setup({ "label.create": "all" });
    await renderApp("/w/w1/labels");
    expect(await screen.findByRole("button", { name: en.labels.create })).toBeInTheDocument();
    expect(screen.getByText("Bug")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: editLabel("Bug") })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: deleteLabel("Bug") })).not.toBeInTheDocument();
  });

  it("refreshes the open views and panels after a rename and after a delete", async () => {
    const calls = setup("admin");
    await renderWithProviders(
      <>
        <Observers />
        <LabelsPage workspaceId="w1" />
      </>,
    );
    await userEvent.click(await screen.findByRole("button", { name: editLabel("Bug") }));
    await waitFor(() => expect(calls.backlogGets).toBe(1));
    await waitFor(() => expect(calls.taskGets).toBe(1));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox", { name: en.labels.name }), "s");
    await userEvent.click(within(dialog).getByRole("button", { name: en.labels.save }));
    await waitFor(() => expect(calls.backlogGets).toBe(2));
    await waitFor(() => expect(calls.taskGets).toBe(2));

    await userEvent.click(await screen.findByRole("button", { name: deleteLabel("UX") }));
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: en.labels.deleteConfirm,
      }),
    );
    await waitFor(() => expect(calls.backlogGets).toBe(3));
    await waitFor(() => expect(calls.taskGets).toBe(3));
  });
});
