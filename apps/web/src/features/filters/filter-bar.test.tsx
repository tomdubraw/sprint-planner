import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import fr from "../../i18n/fr-FR.json";
import { capabilityHandlers, project } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";
import { isoDay } from "../backlog/sprint-date-field";

function task(id: string, number: number, title: string, extra = {}) {
  return {
    id,
    projectId: "p1",
    key: `APP-${number}`,
    number,
    title,
    description: null,
    descriptionVersion: 1,
    columnId: "c1",
    priority: "low",
    assigneeId: null,
    authorId: "u1",
    sprintId: "s1",
    parentId: null,
    planRank: id,
    boardRank: id,
    startDate: null,
    dueDate: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    parent: null,
    subtasks: { total: 0, done: 0 },
    labelIds: [],
    blocked: false,
    fieldValues: {},
    ...extra,
  };
}

const alpha = task("t1", 1, "Alpha", { priority: "urgent", assigneeId: "u1", labelIds: ["l1"] });
const beta = task("t2", 2, "Beta", { assigneeId: "u2" });
const gamma = task("t3", 3, "Gamma");

const sprint = {
  id: "s1",
  projectId: "p1",
  number: 1,
  name: "Sprint 1",
  goal: null,
  startDate: null,
  endDate: null,
  status: "active",
  startedAt: null,
  closedAt: null,
};
const column = (id: string, name: string, tasks: object[] = []) => ({
  id,
  projectId: "p1",
  name,
  isDone: false,
  position: 0,
  tasks,
});
const member = (userId: string, name: string) => ({ userId, name, image: null, disabled: false });
const customField = (id: string, name: string, type: string) => ({
  id,
  projectId: "p1",
  name,
  type,
  options: [],
  required: false,
  position: 0,
});
const savedFilter = (id: string, name: string, conditions: object[], text = "") => ({
  id,
  name,
  filter: { text, conditions },
});

/** One project with three tasks in its active sprint, for every project id. */
function setup({
  tasks = [alpha, beta, gamma] as object[],
  fields = [] as object[],
  saved = [] as object[],
} = {}) {
  server.use(
    ...capabilityHandlers("reader"),
    http.get("/api/projects/:id", ({ params }) => HttpResponse.json({ ...project, id: params.id })),
    http.get("/api/projects/:id/backlog", () =>
      HttpResponse.json({
        sprints: [{ ...sprint, tasks, counts: { total: tasks.length, done: 0 } }],
        backlog: { tasks: [] },
        closedSprints: [{ id: "s0", number: 0, name: "Sprint 0", closedAt: null }],
      }),
    ),
    http.get("/api/projects/:id/board", () =>
      HttpResponse.json({ sprint, columns: [column("c1", "To do", tasks), column("c2", "Done")] }),
    ),
    http.get("/api/projects/:id/columns", () =>
      HttpResponse.json([column("c1", "To do"), column("c2", "Done")]),
    ),
    http.get("/api/projects/:id/fields", () => HttpResponse.json(fields)),
    http.get("/api/projects/:id/filters", () => HttpResponse.json(saved)),
    http.get("/api/workspaces/w1/labels", () =>
      HttpResponse.json([{ id: "l1", workspaceId: "w1", name: "Bug", color: "gray" }]),
    ),
    http.get("/api/workspaces/w1/members", () =>
      HttpResponse.json([member("u1", "Marie"), member("u2", "Paul")]),
    ),
  );
}

/** The tasks on screen, among the three of the project. */
const shown = () => ["Alpha", "Beta", "Gamma"].filter((title) => screen.queryByText(title));
const addButton = () => screen.findByRole("button", { name: en.filters.add });
const chips = () =>
  within(screen.getByRole("list", { name: en.filters.active }))
    .getAllByRole("listitem")
    .map((chip) => chip.textContent);
const noChip = () =>
  expect(screen.queryByRole("list", { name: en.filters.active })).not.toBeInTheDocument();
const removeName = (name: string) => en.filters.remove.replace("{{name}}", name);

/** Opens « Filter » and picks a field; returns the condition's editor. */
async function add(field: string) {
  await userEvent.click(await addButton());
  await userEvent.click(await screen.findByRole("option", { name: field }));
  return screen.findByRole("dialog", { name: field });
}

describe("filter conditions", () => {
  it("adds, edits and removes a condition with the keyboard alone", async () => {
    const user = userEvent.setup();
    setup();
    await renderApp("/p/p1/backlog");
    await screen.findByText("Alpha");
    const button = await addButton();
    act(() => button.focus());
    await user.keyboard("{Enter}");
    await screen.findByRole("option", { name: en.task.priorityLabel });
    await user.keyboard("priori{Enter}");
    const editor = await screen.findByRole("dialog", { name: en.task.priorityLabel });
    // The focus follows into the editor.
    expect(within(editor).getByRole("button", { name: en.filters.is })).toHaveFocus();
    expect(shown()).toEqual(["Alpha", "Beta", "Gamma"]);
    const urgent = within(editor).getByRole("checkbox", { name: en.task.priority.urgent });
    for (let i = 0; i < 10 && document.activeElement !== urgent; i++) await user.tab();
    await user.keyboard(" ");
    expect(shown()).toEqual(["Alpha"]);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(button).toHaveFocus());

    const text = `${en.task.priorityLabel} ${en.filters.is} ${en.task.priority.urgent}`;
    expect(chips()).toEqual([text]);
    const chip = screen.getByRole("button", { name: text });
    act(() => chip.focus());
    await user.keyboard("{Enter}");
    await screen.findByRole("dialog", { name: en.task.priorityLabel });
    await user.tab();
    expect(screen.getByRole("button", { name: en.filters.isNot })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(shown()).toEqual(["Beta", "Gamma"]);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    act(() =>
      screen
        .getByRole("button", {
          name: removeName(
            `${en.task.priorityLabel} ${en.filters.isNot} ${en.task.priority.urgent}`,
          ),
        })
        .focus(),
    );
    await user.keyboard("{Enter}");
    expect(shown()).toEqual(["Alpha", "Beta", "Gamma"]);
    noChip();
    expect(button).toHaveFocus();
  });

  it("drops a condition closed without any value", async () => {
    setup();
    await renderApp("/p/p1/backlog");
    await add(en.task.labels);
    expect(shown()).toEqual(["Alpha", "Beta", "Gamma"]);
    await userEvent.keyboard("{Escape}");
    noChip();
  });

  it("offers « no value », and keeps the conditions that are left when one is removed", async () => {
    setup();
    await renderApp("/p/p1/backlog");
    const labels = await add(en.task.labels);
    await userEvent.click(within(labels).getByRole("checkbox", { name: en.task.noLabels }));
    expect(shown()).toEqual(["Beta", "Gamma"]);
    await userEvent.keyboard("{Escape}");
    const sprints = await add(en.task.sprint);
    expect(within(sprints).queryByText("Sprint 0")).not.toBeInTheDocument();
    await userEvent.click(await within(sprints).findByRole("checkbox", { name: "Sprint 1" }));
    await userEvent.keyboard("{Escape}");
    // Named after the whole condition: two conditions may bear on one field.
    const noLabel = `${en.task.labels} ${en.filters.is} ${en.task.noLabels}`;
    await userEvent.click(screen.getByRole("button", { name: removeName(noLabel) }));
    expect(chips()).toEqual([`${en.task.sprint} ${en.filters.is} Sprint 1`]);
    expect(shown()).toEqual(["Alpha", "Beta", "Gamma"]);
  });

  it("shares one state between the avatars and the « Assignee is » condition", async () => {
    setup();
    await renderApp("/p/p1/backlog");
    await screen.findByText("Alpha");
    const marie = await screen.findByRole("button", { name: "Marie" });
    await userEvent.click(marie);
    const is = `${en.task.assignee} ${en.filters.is}`;
    await waitFor(() => expect(chips()).toEqual([`${is} Marie`]));
    expect(shown()).toEqual(["Alpha"]);

    // Adding « Assignee » opens the condition the avatars already made.
    const editor = await add(en.task.assignee);
    await userEvent.click(within(editor).getByRole("checkbox", { name: en.task.unassigned }));
    await userEvent.click(within(editor).getByRole("checkbox", { name: "Marie" }));
    await userEvent.keyboard("{Escape}");
    expect(chips()).toEqual([`${is} ${en.task.unassigned}`]);
    expect(marie).toHaveAttribute("aria-pressed", "false");
    const nobody = screen.getByRole("button", { name: en.task.unassigned });
    expect(nobody).toHaveAttribute("aria-pressed", "true");
    expect(shown()).toEqual(["Gamma"]);

    await userEvent.click(nobody);
    noChip();
    expect(shown()).toEqual(["Alpha", "Beta", "Gamma"]);
  });

  it("follows from the backlog to the board and the list, and resets on another project", async () => {
    setup();
    const { router } = await renderApp("/p/p1/backlog");
    await screen.findByText("Alpha");
    await userEvent.type(screen.getByLabelText(en.filters.search), "a");
    await userEvent.click(await screen.findByRole("button", { name: "Marie" }));
    await userEvent.click(screen.getByRole("link", { name: en.project.tabs.board }));
    await screen.findByRole("heading", { name: /^Done/ });
    expect(shown()).toEqual(["Alpha"]);
    expect(screen.getByLabelText(en.filters.search)).toHaveValue("a");
    await userEvent.click(screen.getByRole("button", { name: en.board.viewList }));
    await screen.findByRole("table");
    expect(shown()).toEqual(["Alpha"]);

    await act(() => router.navigate({ to: "/p/$projectId/board", params: { projectId: "p2" } }));
    await waitFor(() => expect(shown()).toEqual(["Alpha", "Beta", "Gamma"]));
    expect(screen.getByLabelText(en.filters.search)).toHaveValue("");
    await act(() => router.navigate({ to: "/p/$projectId/board", params: { projectId: "p1" } }));
    await waitFor(() => expect(shown()).toEqual(["Alpha", "Beta", "Gamma"]));
  });
});

describe("filter values by type", () => {
  it("filters a text while it is typed, and keeps several texts", async () => {
    setup({
      fields: [customField("f1", "Client", "text")],
      tasks: [
        { ...alpha, fieldValues: { f1: "Élan" } },
        { ...beta, fieldValues: { f1: "none" } },
        gamma,
      ],
    });
    await renderApp("/p/p1/backlog");
    const editor = await add("Client");
    const input = within(editor).getByRole("textbox", { name: en.filters.value });
    await userEvent.type(input, "elan");
    expect(shown()).toEqual(["Alpha"]);
    await userEvent.type(input, "{Enter}non");
    expect(shown()).toEqual(["Alpha", "Beta"]);
    await userEvent.click(within(editor).getByRole("checkbox", { name: "elan" }));
    expect(shown()).toEqual(["Beta"]);
    await userEvent.keyboard("{Escape}");
    expect(chips()).toEqual([`Client ${en.filters.contains} non`]);
  });

  it("reads a decimal comma and refuses what is not a number", async () => {
    setup({
      fields: [customField("f1", "Estimate", "number")],
      tasks: [{ ...alpha, fieldValues: { f1: 3.5 } }, { ...beta, fieldValues: { f1: 3 } }, gamma],
    });
    await renderApp("/p/p1/backlog");
    const editor = await add("Estimate");
    const input = within(editor).getByRole("textbox", { name: en.filters.value });
    await userEvent.type(input, "3,5");
    expect(shown()).toEqual(["Alpha"]);
    await userEvent.type(input, "x");
    expect(input).toBeInvalid();
    expect(within(editor).getByRole("alert")).toHaveTextContent(en.fields.invalidNumber);
    expect(shown()).toEqual(["Alpha", "Beta", "Gamma"]);
  });

  it("offers yes and no for a checkbox", async () => {
    setup({
      fields: [customField("f1", "Billed", "checkbox")],
      tasks: [{ ...alpha, fieldValues: { f1: true } }, beta, gamma],
    });
    await renderApp("/p/p1/backlog");
    const editor = await add("Billed");
    await userEvent.click(within(editor).getByRole("checkbox", { name: en.fields.no }));
    expect(shown()).toEqual(["Beta", "Gamma"]);
  });

  it("filters on a period picked in the calendar", async () => {
    const now = new Date();
    const day = (n: number) => isoDay(new Date(now.getFullYear(), now.getMonth(), n));
    setup({
      tasks: [
        { ...alpha, dueDate: day(10) },
        { ...beta, dueDate: day(12) },
        { ...gamma, dueDate: day(13) },
      ],
    });
    await renderApp("/p/p1/backlog");
    const editor = await add(en.task.dueDate);
    const pick = (n: number) =>
      userEvent.click(editor.querySelector(`[data-day="${day(n)}"] button`) as HTMLElement);
    await pick(10);
    expect(shown()).toEqual(["Alpha"]);
    await pick(12);
    expect(shown()).toEqual(["Alpha", "Beta"]);
    await userEvent.keyboard("{Escape}");
    expect(chips()[0]).toMatch(/10.* – .*12/);
  });
});

describe("saved filters", () => {
  const open = () => userEvent.click(screen.getByRole("button", { name: en.filters.saved }));
  const nameField = () => screen.findByLabelText(en.filters.name);
  const urgentOnly = { field: "priority", op: "is", values: ["urgent"] };

  it("saves the filter under a name, and says when that name replaces another", async () => {
    const saved = [savedFilter("f1", "Urgent", [urgentOnly])];
    setup({ saved });
    const bodies: unknown[] = [];
    server.use(
      http.put("/api/projects/p1/filters", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(savedFilter("f2", "x", []));
      }),
    );
    await renderApp("/p/p1/backlog");
    await screen.findByText("Alpha");
    await userEvent.click(await screen.findByRole("button", { name: "Marie" }));
    await open();
    await screen.findByRole("button", { name: "Urgent" });
    await userEvent.type(await nameField(), "Mine");
    expect(screen.queryByText(/will be replaced/)).not.toBeInTheDocument();
    await userEvent.clear(await nameField());
    await userEvent.type(await nameField(), " uRGENT ");
    expect(screen.getByText(en.filters.replaces.replace("{{name}}", "Urgent"))).toBeInTheDocument();
    expect(bodies).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: en.filters.replace }));
    await waitFor(() =>
      expect(bodies).toEqual([
        {
          name: "uRGENT",
          filter: { text: "", conditions: [{ field: "assignee", op: "is", values: ["u1"] }] },
        },
      ]),
    );
    expect(
      await screen.findByText(en.filters.savedToast.replace("{{name}}", "uRGENT")),
    ).toBeInTheDocument();
  });

  it("does not offer to save an empty filter", async () => {
    setup();
    await renderApp("/p/p1/backlog");
    await screen.findByText("Alpha");
    await open();
    expect(await screen.findByText(en.filters.savedEmpty)).toBeInTheDocument();
    expect(screen.queryByLabelText(en.filters.name)).not.toBeInTheDocument();
  });

  it.each([
    [500, en.filters.saveError],
    [409, en.filters.tooMany],
  ])("keeps the filter and the name when saving fails with %i", async (status, message) => {
    setup();
    server.use(http.put("/api/projects/p1/filters", () => HttpResponse.json({}, { status })));
    await renderApp("/p/p1/backlog");
    await screen.findByText("Alpha");
    await userEvent.click(await screen.findByRole("button", { name: "Marie" }));
    await open();
    await userEvent.type(await nameField(), "Mine{Enter}");
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(await nameField()).toHaveValue("Mine");
    expect(shown()).toEqual(["Alpha"]);
  });

  it("applies a saved filter in place of the current one", async () => {
    setup({ saved: [savedFilter("f1", "Urgent", [urgentOnly], "alp")] });
    await renderApp("/p/p1/backlog");
    await screen.findByText("Alpha");
    await userEvent.click(await screen.findByRole("button", { name: "Paul" }));
    expect(shown()).toEqual(["Beta"]);
    await open();
    await userEvent.click(await screen.findByRole("button", { name: "Urgent" }));
    expect(shown()).toEqual(["Alpha"]);
    expect(screen.getByLabelText(en.filters.search)).toHaveValue("alp");
    expect(chips()).toHaveLength(1);
  });

  it("deletes a saved filter, and says when it could not", async () => {
    const saved = [savedFilter("f1", "Urgent", [urgentOnly])];
    setup({ saved });
    server.use(
      http.delete("/api/projects/p1/filters/f1", () => HttpResponse.json({}, { status: 500 })),
    );
    await renderApp("/p/p1/backlog");
    await screen.findByText("Alpha");
    await open();
    const remove = await screen.findByRole("button", {
      name: en.filters.delete.replace("{{name}}", "Urgent"),
    });
    await userEvent.click(remove);
    expect(await screen.findByText(en.filters.deleteError)).toBeInTheDocument();
    server.use(
      http.delete("/api/projects/p1/filters/f1", () => {
        saved.pop();
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await userEvent.click(remove);
    expect(await screen.findByText(en.filters.savedEmpty)).toBeInTheDocument();
  });

  it("says when the list cannot be read, and offers no save that could replace unannounced", async () => {
    setup();
    server.use(http.get("/api/projects/p1/filters", () => HttpResponse.json({}, { status: 500 })));
    await renderApp("/p/p1/backlog");
    await screen.findByText("Alpha");
    await userEvent.click(await screen.findByRole("button", { name: "Marie" }));
    await open();
    expect(await screen.findByText(en.common.error)).toBeInTheDocument();
    expect(screen.queryByLabelText(en.filters.name)).not.toBeInTheDocument();
  });

  it("shows deleted values, which can be taken out, and names a closed sprint", async () => {
    setup({
      saved: [
        savedFilter("f1", "Old", [
          { field: "label", op: "isNot", values: ["l1", "gone"] },
          { field: "field:gone", op: "isNot", values: ["x"] },
          { field: "sprint", op: "isNot", values: ["s0"] },
        ]),
      ],
    });
    await renderApp("/p/p1/backlog", "fr-FR");
    await screen.findByText("Alpha");
    await userEvent.click(screen.getByRole("button", { name: fr.filters.saved }));
    await userEvent.click(await screen.findByRole("button", { name: "Old" }));
    const list = screen.getByRole("list", { name: fr.filters.active });
    const texts = () =>
      within(list)
        .getAllByRole("listitem")
        .map((chip) => chip.textContent);
    const label = `${fr.task.labels} ${fr.filters.isNot}`;
    await waitFor(() =>
      expect(texts()).toEqual([
        `${label} Bug, ${fr.filters.deletedValue}`,
        fr.filters.deletedValue,
        `${fr.task.sprint} ${fr.filters.isNot} Sprint 0`,
      ]),
    );
    expect(shown()).toEqual(["Beta", "Gamma"]);

    await userEvent.click(within(list).getByRole("button", { name: new RegExp(`^${label}`) }));
    const editor = await screen.findByRole("dialog", { name: fr.task.labels });
    await userEvent.click(within(editor).getByRole("checkbox", { name: fr.filters.deletedValue }));
    await userEvent.keyboard("{Escape}");
    await userEvent.click(
      screen.getByRole("button", {
        name: fr.filters.remove.replace("{{name}}", fr.filters.deletedValue),
      }),
    );
    expect(texts()).toEqual([`${label} Bug`, `${fr.task.sprint} ${fr.filters.isNot} Sprint 0`]);
  });
});
