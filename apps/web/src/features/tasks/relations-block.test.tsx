import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import fr from "../../i18n/fr-FR.json";
import { capabilityHandlers, grantHandlers, project } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const dto = {
  projectId: "p1",
  description: null,
  columnId: "c1",
  priority: "none",
  assigneeId: null,
  authorId: "u1",
  sprintId: null as string | null,
  planRank: "a",
  boardRank: "a",
  startDate: null,
  dueDate: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  labelIds: [] as string[],
};
const listed = (id: string, number: number, title: string) => ({
  ...dto,
  id,
  number,
  key: `APP-${number}`,
  title,
  parent: null,
  subtasks: { total: 0, done: 0 },
  blocked: false,
  fieldValues: {},
});

type Relation = {
  id: string;
  type: "relates" | "blocks" | "blocked_by";
  task: { id: string; key: string; title: string; done: boolean };
};
const relation = (
  id: string,
  type: Relation["type"],
  number: number,
  title: string,
  done = false,
): Relation => ({ id, type, task: { id: `t${number}`, key: `APP-${number}`, title, done } });

type DetailFixture = typeof dto & {
  id: string;
  key: string;
  number: number;
  title: string;
  parent: { id: string; key: string; title: string } | null;
  subtasks: never[];
  relations: Relation[];
};
const detail = (relations: Relation[], authorId = "u1"): DetailFixture => ({
  ...dto,
  authorId,
  id: "t1",
  key: "APP-1",
  number: 1,
  title: "Export PDF",
  parent: null,
  subtasks: [],
  relations,
});

const columns = [
  { id: "c1", projectId: "p1", name: "To do", isDone: false, position: 0 },
  { id: "c2", projectId: "p1", name: "Done", isDone: true, position: 1 },
];

type Found = { id: string; key: string; title: string; done: boolean; parentId: string | null };
const found = (number: number, title: string, parentId: string | null = null): Found => ({
  id: `t${number}`,
  key: `APP-${number}`,
  title,
  done: false,
  parentId,
});
/** What the project holds, as the search endpoint would see it (APP-5 is a subtask of APP-2). */
const projectTasks = [
  found(1, "Export PDF"),
  found(2, "Write intro"),
  found(3, "Add images"),
  found(4, "Fix header"),
  found(5, "Board only", "t2"),
];

type Seen = { searches: string[]; backlogGets: number; taskGets: number };

/** The panel's own queries, the project list and the search endpoint (filtering like the server). */
function setup(
  role: "admin" | "reader" | Record<string, string>,
  current: DetailFixture,
  extra: Parameters<typeof server.use> = [],
) {
  const seen: Seen = { searches: [], backlogGets: 0, taskGets: 0 };
  server.use(
    ...(typeof role === "string" ? capabilityHandlers(role) : grantHandlers(role)),
    http.get("/api/projects/p1", () => HttpResponse.json(project)),
    http.get("/api/projects/p1/backlog", () => {
      seen.backlogGets += 1;
      return HttpResponse.json({
        sprints: [],
        backlog: { tasks: [listed("t1", 1, "Export PDF")] },
        closedSprints: [],
      });
    }),
    http.get("/api/projects/p1/tasks/search", ({ request }) => {
      const url = new URL(request.url);
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      seen.searches.push(url.searchParams.get("q") ?? "");
      return HttpResponse.json(
        projectTasks.filter((task) => `${task.key} ${task.title}`.toLowerCase().includes(q)),
      );
    }),
    http.get("/api/projects/p1/columns", () => HttpResponse.json(columns)),
    http.get("/api/tasks/t1", () => {
      seen.taskGets += 1;
      return HttpResponse.json(current);
    }),
    http.get("/api/tasks/:id/comments", () => HttpResponse.json([])),
    http.get("/api/tasks/:id/activity", () => HttpResponse.json([])),
    http.get("/api/workspaces/w1/members", () => HttpResponse.json([])),
  );
  server.use(...extra);
  return seen;
}

const block = () => screen.findByRole("region", { name: en.relations.title });
const addButton = () => screen.findByRole("button", { name: en.relations.add });
const option = (name: string | RegExp) => screen.findByRole("option", { name });
/** Resolves once grants are loaded: the status select is enabled by `task.move` alone. */
const grantsSettled = async () => {
  const status = await screen.findByRole("button", { name: new RegExp(`^${en.task.status}`) });
  await waitFor(() => expect(status).toBeEnabled());
};

async function openPicker() {
  await userEvent.click(await addButton());
  return await screen.findByRole("combobox", { name: en.relations.search });
}

const threeRelations = [
  relation("r1", "blocks", 2, "Write intro"),
  relation("r2", "blocked_by", 3, "Add images", true),
  relation("r3", "relates", 4, "Fix header"),
];

describe("relations block", () => {
  it("groups the relations by type, in the panel", async () => {
    setup("admin", detail(threeRelations));
    await renderApp("/p/p1/backlog?taskId=t1");
    const region = await block();
    const group = (title: string) => within(region).getByRole("list", { name: title });
    expect(within(group(en.relations.blocks)).getByText("APP-2")).toBeInTheDocument();
    expect(within(group(en.relations.blockedBy)).getByText("APP-3")).toBeInTheDocument();
    expect(within(group(en.relations.relates)).getByText("APP-4")).toBeInTheDocument();
    expect(within(group(en.relations.blocks)).queryByText("APP-3")).not.toBeInTheDocument();
  });

  it("omits an empty group", async () => {
    setup("admin", detail([relation("r1", "blocks", 2, "Write intro")]));
    await renderApp("/p/p1/backlog?taskId=t1");
    const region = await block();
    await within(region).findByRole("list", { name: en.relations.blocks });
    expect(within(region).queryByRole("list", { name: en.relations.blockedBy })).toBeNull();
    expect(within(region).queryByRole("list", { name: en.relations.relates })).toBeNull();
  });

  it("strikes the key of a finished related task and says so in words", async () => {
    setup("admin", detail(threeRelations));
    await renderApp("/p/p1/backlog?taskId=t1");
    const region = await block();
    const done = within(region).getByRole("button", { name: /^APP-3/ });
    expect(within(done).getByText("APP-3")).toHaveClass("line-through");
    expect(within(done).getByText(en.relations.done)).toBeInTheDocument();
    const open = within(region).getByRole("button", { name: /^APP-2/ });
    expect(within(open).getByText("APP-2")).not.toHaveClass("line-through");
    expect(within(open).queryByText(en.relations.done)).not.toBeInTheDocument();
  });

  it("opens the related task in the panel through the URL parameter", async () => {
    setup("admin", detail(threeRelations), [
      http.get("/api/tasks/t2", () => HttpResponse.json({ ...detail([]), id: "t2", key: "APP-2" })),
    ]);
    const { router } = await renderApp("/p/p1/backlog?taskId=t1");
    await userEvent.click(within(await block()).getByRole("button", { name: /Write intro/ }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ taskId: "t2" }));
  });

  it("is shown on a subtask too", async () => {
    setup("admin", {
      ...detail([relation("r1", "relates", 2, "Write intro")]),
      parent: { id: "t9", key: "APP-9", title: "Parent" },
    });
    await renderApp("/p/p1/backlog?taskId=t1");
    expect(
      await within(await block()).findByRole("list", { name: en.relations.relates }),
    ).toBeInTheDocument();
  });

  it("long titles are truncated instead of overflowing the row", async () => {
    setup("admin", detail([relation("r1", "blocks", 2, "x".repeat(300))]));
    await renderApp("/p/p1/backlog?taskId=t1");
    const row = within(await block()).getByRole("button", { name: /x{300}/ });
    expect(within(row).getByText("x".repeat(300))).toHaveClass("truncate");
    expect(row.closest("li")).toHaveClass("min-w-0");
  });
});

describe("adding a relation", () => {
  it("« blocks APP-2 »: posts the type and the target, then shows the new row", async () => {
    const bodies: unknown[] = [];
    let added = false;
    setup("admin", detail([]), [
      http.get("/api/tasks/t1", () =>
        HttpResponse.json(detail(added ? [relation("r9", "blocks", 2, "Write intro")] : [])),
      ),
      http.post("/api/tasks/t1/relations", async ({ request }) => {
        bodies.push(await request.json());
        added = true;
        return HttpResponse.json(relation("r9", "blocks", 2, "Write intro"), { status: 201 });
      }),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    await openPicker();
    await userEvent.click(screen.getByRole("radio", { name: en.relations.blocks }));
    await userEvent.type(screen.getByRole("combobox", { name: en.relations.search }), "APP-2");
    await userEvent.click(await option(/APP-2/));
    expect(
      await within(await block()).findByRole("list", { name: en.relations.blocks }),
    ).toBeInTheDocument();
    expect(bodies).toEqual([{ targetTaskId: "t2", type: "blocks" }]);
    // The picker closed once the relation was added.
    expect(screen.queryByRole("combobox", { name: en.relations.search })).not.toBeInTheDocument();
  });

  it("sends « blocked_by » and « relates » for the other two types", async () => {
    const bodies: unknown[] = [];
    setup("admin", detail([]), [
      http.post("/api/tasks/t1/relations", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(relation("r9", "relates", 3, "Add images"), { status: 201 });
      }),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    await openPicker();
    await userEvent.click(screen.getByRole("radio", { name: en.relations.blockedBy }));
    await userEvent.click(await option(/APP-3/));
    await waitFor(() => expect(bodies).toHaveLength(1));
    await openPicker();
    // The picker remembers the last type, so several relations of one kind go quickly.
    expect(screen.getByRole("radio", { name: en.relations.blockedBy })).toBeChecked();
    await userEvent.click(screen.getByRole("radio", { name: en.relations.relates }));
    await userEvent.click(await option(/APP-3/));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies).toEqual([
      { targetTaskId: "t3", type: "blocked_by" },
      { targetTaskId: "t3", type: "relates" },
    ]);
  });

  it("offers the project's tasks from the search endpoint, subtasks included, without the task itself nor a related one", async () => {
    // APP-4 is blocked by this task: it is related whatever the type shown in the picker.
    const seen = setup("admin", detail([relation("r3", "blocks", 4, "Fix header")]));
    await renderApp("/p/p1/backlog?taskId=t1");
    await openPicker();
    expect(await option(/APP-2/)).toBeInTheDocument();
    expect(await option(/APP-3/)).toBeInTheDocument();
    // A subtask, which the backlog view does not list.
    expect(await option(/APP-5/)).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /APP-1\b/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /APP-4/ })).not.toBeInTheDocument();
    expect(seen.searches).toEqual([""]);
  });

  it("searches by key and by title on the server, once the typing pauses", async () => {
    const seen = setup("admin", detail([]));
    await renderApp("/p/p1/backlog?taskId=t1");
    const box = await openPicker();
    await option(/APP-3/);
    await userEvent.type(box, "images");
    await waitFor(() => expect(screen.queryByRole("option", { name: /APP-2/ })).toBeNull());
    expect(await option(/APP-3/)).toBeInTheDocument();
    // One request per pause, not one per keystroke.
    expect(seen.searches).toEqual(["", "images"]);
    await userEvent.clear(box);
    await userEvent.type(box, "APP-5");
    expect(await option(/Board only/)).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /APP-3/ })).toBeNull();
  });

  it("focuses the search box when the picker opens", async () => {
    setup("admin", detail([]));
    await renderApp("/p/p1/backlog?taskId=t1");
    expect(await openPicker()).toHaveFocus();
  });

  it("says so when nothing matches", async () => {
    setup("admin", detail([]));
    await renderApp("/p/p1/backlog?taskId=t1");
    await userEvent.type(await openPicker(), "zzz");
    expect(await screen.findByText(en.relations.noResults)).toBeInTheDocument();
  });

  it("shows a loading state, not « no task found », while the search is running", async () => {
    setup("admin", detail([]), [
      http.get("/api/projects/p1/tasks/search", async () => {
        await delay(300);
        return HttpResponse.json([found(2, "Write intro")]);
      }),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    await openPicker();
    expect(await screen.findByText(en.common.loading)).toBeInTheDocument();
    expect(screen.queryByText(en.relations.noResults)).toBeNull();
    expect(await option(/APP-2/)).toBeInTheDocument();
    expect(screen.queryByText(en.common.loading)).toBeNull();
  });

  it("never says « no task found » while the next search is on its way", async () => {
    setup("admin", detail([]), [
      http.get("/api/projects/p1/tasks/search", async ({ request }) => {
        const q = new URL(request.url).searchParams.get("q");
        if (q === "zz") return HttpResponse.json([]);
        await delay(400);
        return HttpResponse.json([found(2, "Write intro")]);
      }),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    const box = await openPicker();
    await userEvent.type(box, "zz");
    expect(await screen.findByText(en.relations.noResults)).toBeInTheDocument();
    await userEvent.type(box, "z");
    // Typed, not searched yet (debounce), then searching: both show the loading state.
    expect(screen.queryByText(en.relations.noResults)).toBeNull();
    expect(await screen.findByText(en.common.loading)).toBeInTheDocument();
    expect(screen.queryByText(en.relations.noResults)).toBeNull();
    expect(await option(/APP-2/)).toBeInTheDocument();
  });

  it("resets the search text once a relation was added", async () => {
    setup("admin", detail([]), [
      http.post("/api/tasks/t1/relations", () =>
        HttpResponse.json(relation("r9", "relates", 3, "Add images"), { status: 201 }),
      ),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    await userEvent.type(await openPicker(), "images");
    await userEvent.click(await option(/APP-3/));
    await waitFor(() =>
      expect(screen.queryByRole("combobox", { name: en.relations.search })).toBeNull(),
    );
    expect(await openPicker()).toHaveValue("");
  });

  it("shows an error, not « no task found », when the search fails", async () => {
    setup("admin", detail([]), [
      http.get("/api/projects/p1/tasks/search", () =>
        HttpResponse.json({ error: { code: "INTERNAL", message: "x" } }, { status: 500 }),
      ),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    await openPicker();
    expect(await screen.findByRole("alert")).toHaveTextContent(en.relations.searchError);
    expect(screen.queryByText(en.relations.noResults)).toBeNull();
  });

  it("translates a 409 inside the picker, and keeps the list as it was", async () => {
    setup("admin", detail([relation("r3", "relates", 4, "Fix header")]), [
      http.post("/api/tasks/t1/relations", () =>
        HttpResponse.json({ error: { code: "CONFLICT", message: "x" } }, { status: 409 }),
      ),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    await openPicker();
    await userEvent.click(await option(/APP-2/));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(en.relations.alreadyRelated);
    // Visible: inside the open picker, not behind it.
    expect(alert.closest("[data-slot=popover-content]")).not.toBeNull();
    const region = await block();
    expect(within(region).getByRole("list", { name: en.relations.relates })).toBeInTheDocument();
    expect(within(region).queryByRole("list", { name: en.relations.blocks })).toBeNull();
  });

  it("explains, inside the picker, that a parent and its subtask cannot block each other", async () => {
    setup("admin", detail([]), [
      http.post("/api/tasks/t1/relations", () =>
        HttpResponse.json(
          {
            error: {
              code: "VALIDATION",
              message: "A parent and its subtask cannot block each other",
            },
          },
          { status: 400 },
        ),
      ),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    await openPicker();
    await userEvent.click(await option(/APP-2/));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(en.relations.parentSubtask);
    expect(alert.closest("[data-slot=popover-content]")).not.toBeNull();
  });

  it("shows a generic error on another failure, drops it on the next attempt and when the picker closes", async () => {
    let fail = true;
    setup("admin", detail([]), [
      http.post("/api/tasks/t1/relations", () =>
        fail
          ? HttpResponse.json({ error: { code: "INTERNAL", message: "x" } }, { status: 500 })
          : HttpResponse.json(relation("r9", "relates", 2, "Write intro"), { status: 201 }),
      ),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    await openPicker();
    await userEvent.click(await option(/APP-2/));
    expect(await screen.findByRole("alert")).toHaveTextContent(en.relations.addError);
    // Closing the picker drops the error.
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    await openPicker();
    expect(screen.queryByRole("alert")).toBeNull();
    await userEvent.click(await option(/APP-2/));
    expect(await screen.findByRole("alert")).toHaveTextContent(en.relations.addError);
    fail = false;
    await userEvent.click(await option(/APP-3/));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("moves between the relation types with the arrow keys, one tab stop", async () => {
    setup("admin", detail([]));
    await renderApp("/p/p1/backlog?taskId=t1");
    await openPicker();
    const relates = screen.getByRole("radio", { name: en.relations.relates });
    expect(relates).toBeChecked();
    await userEvent.click(relates);
    await userEvent.keyboard("{ArrowLeft}");
    // Radix moves the focus on a timer, after the key is released: wait for it, then select.
    await waitFor(() =>
      expect(screen.getByRole("radio", { name: en.relations.blockedBy })).toHaveFocus(),
    );
    await userEvent.keyboard(" ");
    expect(screen.getByRole("radio", { name: en.relations.blockedBy })).toBeChecked();
    // One tab stop: Tab leaves the group instead of walking through the other types.
    await userEvent.tab();
    expect(screen.getByRole("combobox", { name: en.relations.search })).toHaveFocus();
  });

  it("after an add, refreshes the views, this task and the other one, with both histories", async () => {
    const seen = setup("admin", detail([]), [
      http.post("/api/tasks/t1/relations", () =>
        HttpResponse.json(relation("r9", "relates", 2, "Write intro"), { status: 201 }),
      ),
    ]);
    const { queryClient } = await renderApp("/p/p1/backlog?taskId=t1");
    await block();
    const keys = [
      ["tasks", "t2"],
      ["tasks", "t2", "activity"],
      ["tasks", "t1", "activity"],
    ];
    const marks = keys.map((key) => {
      queryClient.setQueryData(key, []);
      return queryClient.getQueryState(key)?.dataUpdatedAt;
    });
    const before = { backlog: seen.backlogGets, task: seen.taskGets };
    await openPicker();
    await userEvent.click(await option(/APP-2/));
    await waitFor(() => expect(seen.backlogGets).toBeGreaterThan(before.backlog));
    await waitFor(() => expect(seen.taskGets).toBeGreaterThan(before.task));
    await waitFor(() =>
      keys.forEach((key, i) => {
        const state = queryClient.getQueryState(key);
        expect(state?.isInvalidated || state?.dataUpdatedAt !== marks[i]).toBe(true);
      }),
    );
  });
});

describe("removing a relation", () => {
  it("deletes the relation of the row and refreshes the task", async () => {
    const deleted: string[] = [];
    setup("admin", detail(threeRelations), [
      http.get("/api/tasks/t1", () =>
        HttpResponse.json(detail(threeRelations.filter((r) => !deleted.includes(r.id)))),
      ),
      http.delete("/api/tasks/t1/relations/:id", ({ params }) => {
        deleted.push(String(params.id));
        return new HttpResponse(null, { status: 204 });
      }),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    const region = await block();
    await userEvent.click(
      await within(region).findByRole("button", {
        name: en.relations.remove.replace("{{key}}", "APP-2"),
      }),
    );
    await waitFor(() =>
      expect(within(region).queryByRole("list", { name: en.relations.blocks })).toBeNull(),
    );
    expect(deleted).toEqual(["r1"]);
    // The other groups are untouched.
    expect(within(region).getByRole("list", { name: en.relations.blockedBy })).toBeInTheDocument();
  });

  it("keeps the row and shows an error when the deletion fails", async () => {
    setup("admin", detail(threeRelations), [
      http.delete("/api/tasks/t1/relations/:id", () =>
        HttpResponse.json({ error: { code: "INTERNAL", message: "x" } }, { status: 500 }),
      ),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    const region = await block();
    await userEvent.click(
      await within(region).findByRole("button", {
        name: en.relations.remove.replace("{{key}}", "APP-2"),
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(en.relations.removeError);
    expect(within(region).getByRole("list", { name: en.relations.blocks })).toBeInTheDocument();
  });
});

describe("removal refreshes", () => {
  it("the views, this task and the other one, with both histories", async () => {
    const seen = setup("admin", detail(threeRelations), [
      http.delete("/api/tasks/t1/relations/:id", () => new HttpResponse(null, { status: 204 })),
    ]);
    const { queryClient } = await renderApp("/p/p1/backlog?taskId=t1");
    const region = await block();
    const keys = [
      ["tasks", "t2"],
      ["tasks", "t2", "activity"],
      ["tasks", "t1", "activity"],
    ];
    const marks = keys.map((key) => {
      queryClient.setQueryData(key, []);
      return queryClient.getQueryState(key)?.dataUpdatedAt;
    });
    const before = { backlog: seen.backlogGets, task: seen.taskGets };
    await userEvent.click(
      within(region).getByRole("button", { name: en.relations.remove.replace("{{key}}", "APP-2") }),
    );
    await waitFor(() => expect(seen.backlogGets).toBeGreaterThan(before.backlog));
    await waitFor(() => expect(seen.taskGets).toBeGreaterThan(before.task));
    await waitFor(() =>
      keys.forEach((key, i) => {
        const state = queryClient.getQueryState(key);
        expect(state?.isInvalidated || state?.dataUpdatedAt !== marks[i]).toBe(true);
      }),
    );
  });
});

describe("a related task of another project", () => {
  const projects = [project, { ...project, id: "p2", key: "INT", name: "Integration" }];
  const foreign = (id: string, key: string): Relation => ({
    id: `r-${id}`,
    type: "relates",
    task: { id, key, title: `Task ${key}`, done: false },
  });

  it("opens in its own project, found through the key prefix", async () => {
    setup("admin", detail([foreign("x7", "INT-7")]), [
      http.get("/api/workspaces/w1/projects", () => HttpResponse.json(projects)),
      http.get("/api/projects/p2", () => HttpResponse.json(projects[1])),
      http.get("/api/projects/p2/backlog", () =>
        HttpResponse.json({ sprints: [], backlog: { tasks: [] }, closedSprints: [] }),
      ),
      http.get("/api/projects/p2/columns", () => HttpResponse.json(columns)),
      http.get("/api/tasks/x7", () =>
        HttpResponse.json({
          ...detail([]),
          id: "x7",
          key: "INT-7",
          title: "Foreign task",
          projectId: "p2",
        }),
      ),
    ]);
    const { router } = await renderApp("/p/p1/backlog?taskId=t1");
    const row = await within(await block()).findByRole("button", { name: /^INT-7/ });
    await userEvent.click(row);
    await waitFor(() => expect(router.state.location.pathname).toBe("/p/p2/backlog"));
    expect(router.state.location.search).toMatchObject({ taskId: "x7" });
    // The panel now shows the foreign task rather than closing with an error.
    expect(await screen.findByRole("textbox", { name: en.task.title })).toHaveValue("Foreign task");
  });

  it("refreshes the other project's views too once the relation is removed", async () => {
    setup("admin", detail([foreign("x7", "INT-7")]), [
      http.get("/api/workspaces/w1/projects", () => HttpResponse.json(projects)),
      http.delete("/api/tasks/t1/relations/:id", () => new HttpResponse(null, { status: 204 })),
    ]);
    const { queryClient } = await renderApp("/p/p1/backlog?taskId=t1");
    const region = await block();
    // INT's views, cached from an earlier visit, show INT-7 as blocked.
    const views = [
      ["projects", "p2", "backlog"],
      ["projects", "p2", "board"],
    ];
    for (const key of views) queryClient.setQueryData(key, {});
    await userEvent.click(
      within(region).getByRole("button", { name: en.relations.remove.replace("{{key}}", "INT-7") }),
    );
    await waitFor(() => {
      for (const key of views) expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
    });
  });

  it("is not navigable when its project cannot be resolved", async () => {
    setup("admin", detail([foreign("x7", "INT-7"), foreign("z3", "ZZZ-3")]), [
      http.get("/api/workspaces/w1/projects", () => HttpResponse.json(projects)),
    ]);
    const { router } = await renderApp("/p/p1/backlog?taskId=t1");
    const region = await block();
    // INT is resolved once the project list is loaded; ZZZ never is.
    await within(region).findByRole("button", { name: /^INT-7/ });
    expect(within(region).queryByRole("button", { name: /^ZZZ-3/ })).toBeNull();
    expect(within(region).getByText("ZZZ-3")).toBeInTheDocument();
    expect(within(region).getByText("Task ZZZ-3")).toBeInTheDocument();
    // It can still be removed.
    expect(
      within(region).getByRole("button", { name: en.relations.remove.replace("{{key}}", "ZZZ-3") }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/p/p1/backlog");
  });
});

describe("permissions", () => {
  it("a reader sees the relations but cannot add nor remove", async () => {
    setup({ "task.move": "all" }, detail(threeRelations));
    await renderApp("/p/p1/backlog?taskId=t1");
    const region = await block();
    await grantsSettled();
    expect(within(region).getByRole("list", { name: en.relations.blocks })).toBeInTheDocument();
    expect(within(region).queryByRole("button", { name: en.relations.add })).toBeNull();
    expect(within(region).queryByRole("button", { name: /^Remove the relation/ })).toBeNull();
  });

  it("shows nothing at all to a reader on a task without relation", async () => {
    setup({ "task.move": "all" }, detail([]));
    await renderApp("/p/p1/backlog?taskId=t1");
    await grantsSettled();
    expect(screen.queryByRole("region", { name: en.relations.title })).toBeNull();
  });

  it("task.update on own tasks: the author may edit, others' tasks stay read-only", async () => {
    setup({ "task.update": "own", "task.move": "all" }, detail(threeRelations, "u2"));
    const first = await renderApp("/p/p1/backlog?taskId=t1");
    await block();
    await grantsSettled();
    expect(screen.queryByRole("button", { name: en.relations.add })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove the relation/ })).toBeNull();
    first.unmount();
    // The test user is « u1 ».
    setup({ "task.update": "own", "task.move": "all" }, detail(threeRelations, "u1"));
    await renderApp("/p/p1/backlog?taskId=t1");
    expect(await addButton()).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Remove the relation/ })).toHaveLength(3);
  });
});

describe("catalogues", () => {
  it("define the same relation keys in both languages", () => {
    expect(Object.keys(fr.relations).sort()).toEqual(Object.keys(en.relations).sort());
  });
});
