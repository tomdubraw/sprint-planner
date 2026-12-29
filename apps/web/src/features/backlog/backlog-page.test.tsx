import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { formatSprintRange } from "@/lib/format-date";
import en from "../../i18n/en-US.json";
import fr from "../../i18n/fr-FR.json";
import { FakeWebSocket } from "../../test/fake-websocket";
import { capabilityHandlers, grantHandlers, ownMoveHandlers, project } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

// jsdom has no layout, so a drag cannot be played; keep the real context and grab its handlers.
const dnd = vi.hoisted(() => ({
  onDragStart: undefined as ((event: unknown) => void) | undefined,
  onDragCancel: undefined as (() => void) | undefined,
}));
vi.mock("@dnd-kit/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@dnd-kit/core")>();
  return {
    ...actual,
    DndContext: (props: ComponentProps<typeof actual.DndContext>) => {
      dnd.onDragStart = props.onDragStart as typeof dnd.onDragStart;
      dnd.onDragCancel = props.onDragCancel as typeof dnd.onDragCancel;
      return <actual.DndContext {...props} />;
    },
  };
});

function task(id: string, number: number, title: string, sprintId: string | null, extra = {}) {
  return {
    id,
    projectId: "p1",
    key: `APP-${number}`,
    number,
    title,
    description: null,
    columnId: "c1",
    priority: "high",
    assigneeId: null,
    authorId: "u1",
    sprintId,
    planRank: id,
    boardRank: id,
    startDate: null,
    dueDate: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    parent: null,
    subtasks: { total: 0, done: 0 },
    labelIds: [] as string[],
    blocked: false,
    fieldValues: {},
    ...extra,
  };
}

function sprint(id: string, number: number, status: "planned" | "active", tasks = [] as object[]) {
  return {
    id,
    projectId: "p1",
    number,
    name: `Sprint ${number}`,
    goal: null,
    startDate: "2026-12-02",
    endDate: "2026-12-16",
    status,
    startedAt: null,
    closedAt: null,
    tasks,
    counts: { total: tasks.length, done: 0 },
  };
}

function backlog(withActive: boolean) {
  return {
    sprints: [
      ...(withActive
        ? [sprint("s1", 1, "active", [task("t1", 1, "<b>Export</b> PDF", "s1")])]
        : []),
      sprint("s2", 2, "planned", [task("t2", 2, "Fix header", "s2", { authorId: "u2" })]),
      sprint("s3", 3, "planned"),
    ],
    backlog: { tasks: [task("t3", 3, "Backlog item", null, { assigneeId: "u9" })] },
    closedSprints: [
      { id: "s0", number: 0, name: "Sprint 0", closedAt: "2026-11-30T00:00:00.000Z" },
    ],
  };
}

function setup(
  role: "admin" | "reader" | Record<string, string>,
  withActive: boolean,
  extra: Parameters<typeof server.use> = [],
) {
  server.use(
    ...(typeof role === "string" ? capabilityHandlers(role) : grantHandlers(role)),
    http.get("/api/projects/p1", () => HttpResponse.json(project)),
    http.get("/api/projects/p1/backlog", () => HttpResponse.json(backlog(withActive))),
    http.get("/api/projects/p1/columns", () =>
      HttpResponse.json([
        { id: "c1", projectId: "p1", name: "To do", isDone: false, position: 0 },
        { id: "c2", projectId: "p1", name: "Done", isDone: true, position: 1 },
      ]),
    ),
    http.get("/api/workspaces/w1/members", () =>
      HttpResponse.json([
        { userId: "u9", name: "Marie", image: null, roleKey: "editor", projectAccess: "all" },
      ]),
    ),
  );
  // A later `use` call wins over earlier handlers, so extras may override the defaults.
  server.use(...extra);
}

const fiveLabels = ["Bug", "UX", "Docs", "Perf", "Ops"].map((name, i) => ({
  id: `l${i + 1}`,
  workspaceId: "w1",
  name,
  color: "gray",
}));

describe("backlog row labels", () => {
  it("shows three chips at most, then +N with the hidden names", async () => {
    setup("admin", true, [
      http.get("/api/projects/p1/backlog", () =>
        HttpResponse.json({
          sprints: [],
          backlog: {
            tasks: [
              task("t1", 1, "Export PDF", null, { labelIds: ["l1", "l2", "l3", "l4", "l5"] }),
              task("t2", 2, "Plain", null),
            ],
          },
          closedSprints: [],
        }),
      ),
      http.get("/api/workspaces/w1/labels", () => HttpResponse.json(fiveLabels)),
    ]);
    await renderApp("/p/p1/backlog");
    const row = (await screen.findByText("Export PDF")).closest("li") as HTMLElement;
    expect(await within(row).findByText("Bug")).toBeInTheDocument();
    expect(within(row).getByText("UX")).toBeInTheDocument();
    expect(within(row).getByText("Docs")).toBeInTheDocument();
    expect(within(row).queryByText("Perf")).not.toBeInTheDocument();
    const more = within(row).getByText("+2").parentElement as HTMLElement;
    expect(more).toHaveAttribute("title", "Perf, Ops");
    // Screen readers get the hidden names in words, not a bare number.
    expect(more).toHaveTextContent(en.labels.more.replace("{{names}}", "Perf, Ops"));
    const plain = screen.getByText("Plain").closest("li") as HTMLElement;
    expect(within(plain).queryByText(/^\+\d/)).not.toBeInTheDocument();
  });
});

describe("backlog row blocked indicator", () => {
  it("flags a blocked row with a named icon, and only that row", async () => {
    setup("admin", true, [
      http.get("/api/projects/p1/backlog", () =>
        HttpResponse.json({
          sprints: [],
          backlog: {
            tasks: [
              task("t1", 1, "Export PDF", null, { blocked: true }),
              task("t2", 2, "Plain", null),
            ],
          },
          closedSprints: [],
        }),
      ),
    ]);
    await renderApp("/p/p1/backlog");
    const row = (await screen.findByText("Export PDF")).closest("li") as HTMLElement;
    const icon = within(row).getByRole("img", { name: en.relations.blocked });
    expect(icon.closest("[title]")).toHaveAttribute("title", en.relations.blocked);
    const plain = screen.getByText("Plain").closest("li") as HTMLElement;
    expect(within(plain).queryByRole("img", { name: en.relations.blocked })).toBeNull();
  });
});

describe("backlog page", () => {
  it("disables « Start » on planned sprints while one is active", async () => {
    setup("admin", true);
    await renderApp("/p/p1/backlog");
    const planned = await screen.findAllByRole("button", { name: en.backlog.start });
    expect(planned).toHaveLength(2);
    for (const button of planned) expect(button).toBeDisabled();
    expect(screen.getByRole("button", { name: en.backlog.close })).toBeEnabled();
  });

  it("enables « Start » when no sprint is active and renders user data verbatim", async () => {
    setup("admin", false);
    await renderApp("/p/p1/backlog");
    const buttons = await screen.findAllByRole("button", { name: en.backlog.start });
    for (const button of buttons) expect(button).toBeEnabled();
    expect(screen.getByText("Backlog item")).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: en.backlog.backlogTitle })).getByTitle("Marie"),
    ).toBeInTheDocument();
  });

  it("shows a read-only backlog to readers", async () => {
    setup("reader", true);
    await renderApp("/p/p1/backlog");
    await screen.findByText("Backlog item");
    expect(screen.getByText("<b>Export</b> PDF")).toBeInTheDocument();
    for (const name of [
      en.backlog.createSprint,
      en.backlog.addTask,
      en.backlog.start,
      en.backlog.close,
      en.backlog.delete,
      en.backlog.sprintMenu.replace("{{name}}", "Sprint 2"),
    ]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Actions for/ })).not.toBeInTheDocument();
  });

  it("creates a task inline in the backlog", async () => {
    let body: unknown;
    setup("admin", true, [
      http.post("/api/projects/p1/tasks", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(task("t9", 9, "New one", null), { status: 201 });
      }),
    ]);
    await renderApp("/p/p1/backlog");
    const section = await screen.findByRole("region", { name: en.backlog.backlogTitle });
    await userEvent.click(within(section).getByRole("button", { name: en.backlog.addTask }));
    await userEvent.type(within(section).getByLabelText(en.backlog.newTaskTitle), "New one{Enter}");
    await waitFor(() => expect(body).toEqual({ title: "New one" }));
  });

  it("bulk-moves the selected tasks to a sprint from the floating bar", async () => {
    let body: unknown;
    setup("admin", true, [
      http.post("/api/projects/p1/tasks/bulk-move-plan", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json([]);
      }),
    ]);
    await renderApp("/p/p1/backlog");
    await userEvent.click(
      await screen.findByLabelText(en.backlog.select.replace("{{key}}", "APP-1")),
    );
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText(en.backlog.select.replace("{{key}}", "APP-3")));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: en.backlog.moveTo }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Sprint 3" }));
    await waitFor(() => expect(body).toEqual({ taskIds: ["t1", "t3"], sprintId: "s3" }));
    await waitFor(() => expect(screen.queryByText("2 selected")).not.toBeInTheDocument());
  });

  it("moves the selection to the backlog and clears it with the close button", async () => {
    let body: unknown;
    setup("admin", true, [
      http.post("/api/projects/p1/tasks/bulk-move-plan", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json([]);
      }),
    ]);
    await renderApp("/p/p1/backlog");
    await userEvent.click(
      await screen.findByLabelText(en.backlog.select.replace("{{key}}", "APP-2")),
    );
    await userEvent.click(screen.getByRole("button", { name: en.backlog.moveTo }));
    await userEvent.click(await screen.findByRole("menuitem", { name: en.backlog.moveToBacklog }));
    await waitFor(() => expect(body).toEqual({ taskIds: ["t2"], sprintId: null }));
    await userEvent.click(screen.getByLabelText(en.backlog.select.replace("{{key}}", "APP-1")));
    await userEvent.click(screen.getByRole("button", { name: en.backlog.clearSelection }));
    expect(screen.queryByText(/selected/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(en.backlog.select.replace("{{key}}", "APP-1"))).not.toBeChecked();
  });

  it("toasts when the bulk move fails and keeps the selection", async () => {
    setup("admin", true, [
      http.post("/api/projects/p1/tasks/bulk-move-plan", () =>
        HttpResponse.json({ error: { code: "CONFLICT", message: "x" } }, { status: 409 }),
      ),
    ]);
    await renderApp("/p/p1/backlog");
    await userEvent.click(
      await screen.findByLabelText(en.backlog.select.replace("{{key}}", "APP-1")),
    );
    await userEvent.click(screen.getByRole("button", { name: en.backlog.moveTo }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Sprint 3" }));
    expect(await screen.findByText(en.backlog.actionError)).toBeInTheDocument();
    expect(screen.getByText("1 selected")).toBeInTheDocument();
  });

  it("starts a sprint from the prefilled dialog", async () => {
    let body: unknown;
    setup("admin", false, [
      http.post("/api/sprints/s2/start", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(sprint("s2", 2, "active"));
      }),
    ]);
    await renderApp("/p/p1/backlog");
    const section = await screen.findByRole("region", { name: "Sprint 2" });
    await userEvent.click(within(section).getByRole("button", { name: en.backlog.start }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText(en.backlog.startDialog.startDate)).toHaveTextContent(
      "Dec 2, 2026",
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: en.backlog.startDialog.confirm }),
    );
    await waitFor(() =>
      expect(body).toEqual({
        name: "Sprint 2",
        goal: null,
        startDate: "2026-12-02",
        endDate: "2026-12-16",
      }),
    );
  });

  it("opens the recap of ?sprintId=, on arrival and each time it is asked for", async () => {
    setup("reader", true, [
      http.get("/api/sprints/s0", () =>
        HttpResponse.json({ ...sprint("s0", 0, "planned"), status: "closed", snapshot: [] }),
      ),
    ]);
    const { router } = await renderApp("/p/p1/backlog?sprintId=s0");
    expect(await screen.findByText(en.backlog.snapshotEmpty)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Sprint 0/ }));
    await userEvent.click(
      screen.getByRole("button", { name: en.backlog.closedSprints.replace("{{count}}", "1") }),
    );
    expect(screen.queryByText(en.backlog.snapshotEmpty)).not.toBeInTheDocument();
    const ask = () =>
      act(() =>
        router.navigate({
          to: "/p/$projectId/backlog",
          params: { projectId: "p1" },
          search: { sprintId: "s0" },
        }),
      );
    await ask();
    expect(await screen.findByText(en.backlog.snapshotEmpty)).toBeInTheDocument();
    // One entry for the visit: with a second one, going back would open the recap again.
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(router.history.length).toBe(2);
    await userEvent.click(screen.getByRole("button", { name: /Sprint 0/ }));
    expect(screen.queryByText(en.backlog.snapshotEmpty)).not.toBeInTheDocument();
    await ask();
    expect(await screen.findByText(en.backlog.snapshotEmpty)).toBeInTheDocument();
  });

  it("opens the recap of ?sprintId= while the closed list is already open", async () => {
    setup("reader", true, [
      http.get("/api/sprints/s0", () =>
        HttpResponse.json({ ...sprint("s0", 0, "planned"), status: "closed", snapshot: [] }),
      ),
    ]);
    const { router } = await renderApp("/p/p1/backlog");
    await userEvent.click(
      await screen.findByRole("button", {
        name: en.backlog.closedSprints.replace("{{count}}", "1"),
      }),
    );
    expect(screen.queryByText(en.backlog.snapshotEmpty)).not.toBeInTheDocument();
    await act(() =>
      router.navigate({
        to: "/p/$projectId/backlog",
        params: { projectId: "p1" },
        search: { sprintId: "s0" },
      }),
    );
    expect(await screen.findByText(en.backlog.snapshotEmpty)).toBeInTheDocument();
  });

  it("expands a closed sprint and shows its snapshot", async () => {
    setup("reader", true, [
      http.get("/api/sprints/s0", () =>
        HttpResponse.json({
          ...sprint("s0", 0, "planned"),
          status: "closed",
          snapshot: [
            {
              taskId: "t7",
              taskNumber: 7,
              taskTitle: "Old work",
              columnId: "c9",
              columnName: "Shipped",
              done: true,
            },
          ],
        }),
      ),
    ]);
    await renderApp("/p/p1/backlog");
    await userEvent.click(
      await screen.findByRole("button", {
        name: en.backlog.closedSprints.replace("{{count}}", "1"),
      }),
    );
    await userEvent.click(await screen.findByRole("button", { name: /Sprint 0/ }));
    expect(await screen.findByText("Old work")).toBeInTheDocument();
    expect(screen.getByText("APP-7")).toBeInTheDocument();
    expect(screen.getByText("Shipped")).toBeInTheDocument();
  });

  it("lists each subtask of a closed sprint under its parent, marked as such", async () => {
    const row = (taskNumber: number, parentTaskId: string | null = null) => ({
      taskId: `t${taskNumber}`,
      taskNumber,
      taskTitle: `Task ${taskNumber}`,
      columnId: "c9",
      columnName: "Shipped",
      done: true,
      parentTaskId,
    });
    setup("reader", true, [
      http.get("/api/sprints/s0", () =>
        HttpResponse.json({
          ...sprint("s0", 0, "planned"),
          status: "closed",
          // The API orders by number; t12's parent is not in the snapshot.
          snapshot: [row(5), row(7), row(10, "t5"), row(11, "t5"), row(12, "t99")],
        }),
      ),
    ]);
    await renderApp("/p/p1/backlog");
    await userEvent.click(
      await screen.findByRole("button", {
        name: en.backlog.closedSprints.replace("{{count}}", "1"),
      }),
    );
    await userEvent.click(await screen.findByRole("button", { name: /Sprint 0/ }));
    const rows = (await screen.findByText("Task 5")).closest("ul");
    expect(
      within(rows as HTMLElement)
        .getAllByRole("listitem")
        .map((li) => [
          li.textContent?.match(/^APP-\d+/)?.[0],
          within(li).queryByText(/^Subtask of/)?.textContent ?? null,
        ]),
    ).toEqual([
      ["APP-5", null],
      ["APP-10", "Subtask of APP-5"],
      ["APP-11", "Subtask of APP-5"],
      ["APP-7", null],
      ["APP-12", null],
    ]);
  });

  it("restores the list and shows an error when a drop is refused", async () => {
    setup("admin", true, [
      http.post("/api/tasks/t3/move-plan", () =>
        HttpResponse.json({ error: { code: "CONFLICT", message: "x" } }, { status: 409 }),
      ),
    ]);
    await renderApp("/p/p1/backlog");
    const handle = await screen.findByRole("button", {
      name: en.backlog.dragHandle.replace("{{key}}", "APP-3"),
    });
    handle.focus();
    // Keyboard drag: space to lift, arrow up to move over the sprint above, space to drop.
    await userEvent.keyboard(" ");
    await userEvent.keyboard("{ArrowUp}");
    await userEvent.keyboard(" ");
    await screen.findByText(en.backlog.moveError);
    expect(screen.getByText("Backlog item")).toBeInTheDocument();
  });

  it("describes and announces drags in French without raw ids", async () => {
    setup("admin", true, [
      http.post("/api/tasks/t3/move-plan", () => HttpResponse.json(task("t3", 3, "x", "s3"))),
    ]);
    await renderApp("/p/p1/backlog", "fr-FR");
    const handle = await screen.findByRole("button", {
      name: fr.backlog.dragHandle.replace("{{key}}", "APP-3"),
    });
    const describedBy = handle.getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(describedBy)).toHaveTextContent(fr.dnd.instructions);
    handle.focus();
    await userEvent.keyboard(" ");
    await userEvent.keyboard("{ArrowUp}");
    await userEvent.keyboard(" ");
    await waitFor(() => {
      const live = document.querySelector("[id^='DndLiveRegion']")?.textContent ?? "";
      expect(live).toContain("APP-3");
      expect(live).toMatch(/Sprint \d|APP-\d/);
      expect(live).not.toMatch(/section:|\bt\d\b|\bs\d\b|Draggable/);
    });
  });

  it('lets a task.move "own" member move and select only their own tasks', async () => {
    server.use(
      ...ownMoveHandlers(),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
      http.get("/api/projects/p1/backlog", () => HttpResponse.json(backlog(true))),
      http.get("/api/workspaces/w1/members", () => HttpResponse.json([])),
    );
    await renderApp("/p/p1/backlog");
    await screen.findByText("Backlog item");
    // Task t3 is authored by u1 (the current user); t2 by someone else.
    expect(
      screen.getByRole("button", { name: en.backlog.dragHandle.replace("{{key}}", "APP-3") }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: en.backlog.dragHandle.replace("{{key}}", "APP-2") }),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText(en.backlog.select.replace("{{key}}", "APP-3"))).toBeEnabled();
    expect(
      screen.queryByLabelText(en.backlog.select.replace("{{key}}", "APP-2")),
    ).not.toBeInTheDocument();
  });

  describe("quick create", () => {
    function tasksHandler(requests: unknown[], options: { delay?: number; status?: number } = {}) {
      return http.post("/api/projects/p1/tasks", async ({ request }) => {
        requests.push(await request.json());
        if (options.delay) await new Promise((resolve) => setTimeout(resolve, options.delay));
        if (options.status) return HttpResponse.json({}, { status: options.status });
        return HttpResponse.json(task("t9", 9, "x", null), { status: 201 });
      });
    }

    it("creates in the sprint, keeps the field open and empty", async () => {
      const requests: unknown[] = [];
      setup("admin", true, [tasksHandler(requests)]);
      await renderApp("/p/p1/backlog");
      const section = await screen.findByRole("region", { name: "Sprint 3" });
      await userEvent.click(within(section).getByRole("button", { name: en.backlog.addTask }));
      const input = within(section).getByLabelText(en.backlog.newTaskTitle);
      await userEvent.type(input, "Logo{Enter}");
      await waitFor(() => expect(requests).toEqual([{ title: "Logo", sprintId: "s3" }]));
      await waitFor(() => expect(input).toHaveValue(""));
      expect(input).toBeInTheDocument();
      expect(input).toHaveFocus();
    });

    it("creates nothing for a whitespace-only title", async () => {
      const requests: unknown[] = [];
      setup("admin", true, [tasksHandler(requests)]);
      await renderApp("/p/p1/backlog");
      const section = await screen.findByRole("region", { name: "Sprint 3" });
      await userEvent.click(within(section).getByRole("button", { name: en.backlog.addTask }));
      await userEvent.type(within(section).getByLabelText(en.backlog.newTaskTitle), "   {Enter}");
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(requests).toEqual([]);
    });

    it("sends a single request when Enter is pressed twice while one is in flight", async () => {
      const requests: unknown[] = [];
      setup("admin", true, [tasksHandler(requests, { delay: 100 })]);
      await renderApp("/p/p1/backlog");
      const section = await screen.findByRole("region", { name: "Sprint 3" });
      await userEvent.click(within(section).getByRole("button", { name: en.backlog.addTask }));
      const input = within(section).getByLabelText(en.backlog.newTaskTitle);
      await userEvent.type(input, "Logo{Enter}{Enter}");
      await waitFor(() => expect(input).toHaveValue(""));
      expect(requests).toEqual([{ title: "Logo", sprintId: "s3" }]);
    });

    it("closes the field on Escape", async () => {
      setup("admin", true);
      await renderApp("/p/p1/backlog");
      const section = await screen.findByRole("region", { name: "Sprint 3" });
      await userEvent.click(within(section).getByRole("button", { name: en.backlog.addTask }));
      await userEvent.type(within(section).getByLabelText(en.backlog.newTaskTitle), "Lo{Escape}");
      expect(within(section).queryByLabelText(en.backlog.newTaskTitle)).not.toBeInTheDocument();
      expect(within(section).getByRole("button", { name: en.backlog.addTask })).toBeInTheDocument();
    });

    it("toasts and keeps the title when the creation fails", async () => {
      const requests: unknown[] = [];
      setup("admin", true, [tasksHandler(requests, { status: 500 })]);
      await renderApp("/p/p1/backlog");
      const section = await screen.findByRole("region", { name: "Backlog" });
      await userEvent.click(within(section).getByRole("button", { name: en.backlog.addTask }));
      const input = within(section).getByLabelText(en.backlog.newTaskTitle);
      await userEvent.type(input, "Logo{Enter}");
      expect(await screen.findByText(en.backlog.createError)).toBeInTheDocument();
      expect(input).toHaveValue("Logo");
    });

    it("creates in the backlog from the header button", async () => {
      const requests: unknown[] = [];
      setup("admin", true, [tasksHandler(requests)]);
      await renderApp("/p/p1/backlog");
      await screen.findByText("Backlog item");
      const headerButton = screen
        .getAllByRole("button", { name: en.backlog.addTask })
        .find((button) => !button.closest("section"));
      await userEvent.click(headerButton as HTMLElement);
      const dialog = await screen.findByRole("dialog");
      await userEvent.type(within(dialog).getByLabelText(en.backlog.newTaskTitle), "Top{Enter}");
      await waitFor(() => expect(requests).toEqual([{ title: "Top" }]));
    });

    it("gates sprint footers on task.create_sprint and the backlog footer on task.create_backlog", async () => {
      setup({ "task.create_sprint": "all" }, true);
      const first = await renderApp("/p/p1/backlog");
      const sprint = await screen.findByRole("region", { name: "Sprint 3" });
      expect(within(sprint).getByRole("button", { name: en.backlog.addTask })).toBeInTheDocument();
      expect(
        within(screen.getByRole("region", { name: en.backlog.backlogTitle })).queryByRole(
          "button",
          {
            name: en.backlog.addTask,
          },
        ),
      ).not.toBeInTheDocument();
      first.unmount();
      setup({ "task.create_backlog": "all" }, true);
      await renderApp("/p/p1/backlog");
      const backlog = await screen.findByRole("region", { name: en.backlog.backlogTitle });
      expect(within(backlog).getByRole("button", { name: en.backlog.addTask })).toBeInTheDocument();
      expect(
        within(screen.getByRole("region", { name: "Sprint 3" })).queryByRole("button", {
          name: en.backlog.addTask,
        }),
      ).not.toBeInTheDocument();
    });

    it("hides every create control without task.create_backlog", async () => {
      setup({ "task.move": "all" }, true);
      await renderApp("/p/p1/backlog");
      await screen.findByText("Backlog item");
      expect(screen.queryByRole("button", { name: en.backlog.addTask })).not.toBeInTheDocument();
    });
  });

  it("collapses a sprint and remembers it across renders", async () => {
    setup("admin", true);
    const first = await renderApp("/p/p1/backlog");
    const section = await screen.findByRole("region", { name: "Sprint 2" });
    expect(within(section).getByText("Fix header")).toBeInTheDocument();
    const chevron = within(section).getByRole("button", { name: "Sprint 2" });
    await userEvent.click(chevron);
    expect(screen.queryByText("Fix header")).not.toBeInTheDocument();
    expect(chevron).toBeInTheDocument();
    expect(chevron).toHaveFocus();
    expect(JSON.parse(localStorage.getItem("sp.collapsed.p1") ?? "[]")).toEqual(["s2"]);
    first.unmount();
    await renderApp("/p/p1/backlog");
    await screen.findByText("Backlog item");
    expect(screen.queryByText("Fix header")).not.toBeInTheDocument();
    const reopened = screen.getByRole("button", { name: "Sprint 2" });
    await userEvent.click(reopened);
    expect(await screen.findByText("Fix header")).toBeInTheDocument();
    expect(reopened).toHaveFocus();
  });

  it("shows the sprint header: dates, status, counts and a dashed zone when empty", async () => {
    setup("admin", true);
    await renderApp("/p/p1/backlog");
    const section = await screen.findByRole("region", { name: "Sprint 2" });
    expect(
      within(section).getByText(
        formatSprintRange("2026-12-02", "2026-12-16", "en-US").replace(/\s+/g, " "),
      ),
    ).toBeInTheDocument();
    expect(within(section).getByText(en.backlog.status.planned)).toBeInTheDocument();
    expect(within(section).getByText("1 task")).toBeInTheDocument();
    expect(within(section).getByText("0 / 1 done")).toBeInTheDocument();
    const empty = screen.getByRole("region", { name: "Sprint 3" });
    expect(within(empty).getByText(en.backlog.emptySprint)).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Sprint 1" })).getByText(en.backlog.status.active),
    ).toBeInTheDocument();
  });

  it("shows Start/Complete only with their own permission", async () => {
    setup({ "sprint.start": "all" }, true);
    await renderApp("/p/p1/backlog");
    await screen.findByText("Backlog item");
    expect(screen.getAllByRole("button", { name: en.backlog.start })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: en.backlog.close })).not.toBeInTheDocument();
  });

  it("shows Complete without Start for sprint.close only", async () => {
    setup({ "sprint.close": "all" }, true);
    await renderApp("/p/p1/backlog");
    await screen.findByText("Backlog item");
    expect(screen.getByRole("button", { name: en.backlog.close })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: en.backlog.start })).not.toBeInTheDocument();
  });

  it("gates the sprint menu entries on sprint.manage and sprint.delete", async () => {
    setup({ "sprint.manage": "all" }, false);
    const first = await renderApp("/p/p1/backlog");
    const menu = en.backlog.sprintMenu.replace("{{name}}", "Sprint 2");
    await userEvent.click(await screen.findByRole("button", { name: menu }));
    expect(await screen.findByRole("menuitem", { name: en.backlog.edit })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: en.backlog.delete })).not.toBeInTheDocument();
    first.unmount();
    setup({ "sprint.delete": "all" }, false);
    await renderApp("/p/p1/backlog");
    await userEvent.click(await screen.findByRole("button", { name: menu }));
    expect(await screen.findByRole("menuitem", { name: en.backlog.delete })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: en.backlog.edit })).not.toBeInTheDocument();
  });

  it("edits a sprint from the menu", async () => {
    let body: unknown;
    setup("admin", false, [
      http.patch("/api/sprints/s2", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(sprint("s2", 2, "planned"));
      }),
    ]);
    await renderApp("/p/p1/backlog");
    await userEvent.click(
      await screen.findByRole("button", {
        name: en.backlog.sprintMenu.replace("{{name}}", "Sprint 2"),
      }),
    );
    await userEvent.click(await screen.findByRole("menuitem", { name: en.backlog.edit }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText(en.backlog.startDialog.name);
    await userEvent.clear(name);
    await userEvent.type(name, "Renamed");
    await userEvent.click(
      within(dialog).getByRole("button", { name: en.backlog.editDialog.confirm }),
    );
    await waitFor(() =>
      expect(body).toEqual({
        name: "Renamed",
        goal: null,
        startDate: "2026-12-02",
        endDate: "2026-12-16",
      }),
    );
  });

  it("deletes a planned sprint after confirmation", async () => {
    let deleted = false;
    setup("admin", false, [
      http.delete("/api/sprints/s3", () => {
        deleted = true;
        return new HttpResponse(null, { status: 204 });
      }),
    ]);
    await renderApp("/p/p1/backlog");
    await userEvent.click(
      await screen.findByRole("button", {
        name: en.backlog.sprintMenu.replace("{{name}}", "Sprint 3"),
      }),
    );
    await userEvent.click(await screen.findByRole("menuitem", { name: en.backlog.delete }));
    const dialog = await screen.findByRole("dialog");
    expect(deleted).toBe(false);
    await userEvent.click(
      within(dialog).getByRole("button", { name: en.backlog.deleteConfirmAction }),
    );
    await waitFor(() => expect(deleted).toBe(true));
  });

  it("picks the end date with the calendar when starting a sprint", async () => {
    let body: unknown;
    setup("admin", false, [
      http.post("/api/sprints/s2/start", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(sprint("s2", 2, "active"));
      }),
    ]);
    await renderApp("/p/p1/backlog");
    const section = await screen.findByRole("region", { name: "Sprint 2" });
    await userEvent.click(within(section).getByRole("button", { name: en.backlog.start }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByLabelText(en.backlog.startDialog.endDate));
    await userEvent.click(await screen.findByRole("button", { name: /December 20th, 2026/ }));
    await userEvent.click(
      within(dialog).getByRole("button", { name: en.backlog.startDialog.confirm }),
    );
    await waitFor(() =>
      expect(body).toMatchObject({ startDate: "2026-12-02", endDate: "2026-12-20" }),
    );
    expect(await screen.findByText("Sprint 2 started.")).toBeInTheDocument();
  });

  it("toasts when a sprint is completed", async () => {
    setup("admin", true, [
      http.post("/api/sprints/s1/close", () => HttpResponse.json(sprint("s1", 1, "active"))),
    ]);
    await renderApp("/p/p1/backlog");
    const section = await screen.findByRole("region", { name: "Sprint 1" });
    await userEvent.click(within(section).getByRole("button", { name: en.backlog.close }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: en.backlog.closeDialog.confirm }),
    );
    expect(await screen.findByText("Sprint 1 completed.")).toBeInTheDocument();
  });

  it("shows the subtask counter on a parent row only", async () => {
    setup("admin", true, [
      http.get("/api/projects/p1/backlog", () =>
        HttpResponse.json({
          sprints: [],
          backlog: {
            tasks: [
              task("t1", 1, "Export PDF", null, { subtasks: { total: 3, done: 2 } }),
              task("t2", 2, "Plain", null),
            ],
          },
          closedSprints: [],
        }),
      ),
    ]);
    await renderApp("/p/p1/backlog");
    const parent = (await screen.findByText("Export PDF")).closest("li");
    expect(parent).not.toBeNull();
    expect(
      within(parent as HTMLElement).getByLabelText(
        en.subtasks.counter_other.replace("{{count}}", "2").replace("{{total}}", "3"),
      ),
    ).toHaveTextContent("2/3");
    const plain = screen.getByText("Plain").closest("li");
    expect(within(plain as HTMLElement).queryByLabelText(/subtasks done/)).not.toBeInTheDocument();
  });

  it("lists, in the close dialog, the done parents counted unfinished for their open subtasks", async () => {
    const parent = task("t1", 1, "Export PDF", "s1", {
      columnId: "c2",
      subtasks: { total: 3, done: 1 },
    });
    const finished = task("t4", 4, "Finished", "s1", { columnId: "c2" });
    const active = sprint("s1", 1, "active", [parent, finished]);
    active.counts = { total: 2, done: 1 };
    setup("admin", true, [
      http.get("/api/projects/p1/backlog", () =>
        HttpResponse.json({ sprints: [active], backlog: { tasks: [] }, closedSprints: [] }),
      ),
    ]);
    await renderApp("/p/p1/backlog");
    const section = await screen.findByRole("region", { name: "Sprint 1" });
    await userEvent.click(within(section).getByRole("button", { name: en.backlog.close }));
    const dialog = await screen.findByRole("dialog");
    expect(
      await within(dialog).findByText(
        en.backlog.closeDialog.openSubtasks_other
          .replace("{{key}}", "APP-1")
          .replace("{{count}}", "2"),
      ),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/APP-4/)).not.toBeInTheDocument();
  });

  describe("close dialog while the columns load", () => {
    const parent = task("t1", 1, "Export PDF", "s1", {
      columnId: "c2",
      subtasks: { total: 3, done: 1 },
    });
    const active = { ...sprint("s1", 1, "active", [parent]), counts: { total: 1, done: 0 } };
    let release = () => {};
    function setupGated() {
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      setup("admin", true, [
        http.get("/api/projects/p1/backlog", () =>
          HttpResponse.json({ sprints: [active], backlog: { tasks: [] }, closedSprints: [] }),
        ),
        http.get("/api/projects/p1/columns", async () => {
          await gate;
          return HttpResponse.json([
            { id: "c1", projectId: "p1", name: "To do", isDone: false, position: 0 },
            { id: "c2", projectId: "p1", name: "Done", isDone: true, position: 1 },
          ]);
        }),
      ]);
    }
    const openClose = async () => {
      await renderApp("/p/p1/backlog");
      const section = await screen.findByRole("region", { name: "Sprint 1" });
      await userEvent.click(within(section).getByRole("button", { name: en.backlog.close }));
      return screen.findByRole("dialog");
    };
    const heldBack = en.backlog.closeDialog.openSubtasks_other
      .replace("{{key}}", "APP-1")
      .replace("{{count}}", "2");

    it("opens at once and lists the held-back parents when the columns arrive", async () => {
      setupGated();
      const dialog = await openClose();
      expect(within(dialog).queryByText(heldBack)).not.toBeInTheDocument();
      release();
      expect(await within(dialog).findByText(heldBack)).toBeInTheDocument();
    });

    it("can be confirmed before the columns arrive", async () => {
      let closed = false;
      setupGated();
      server.use(
        http.post("/api/sprints/s1/close", () => {
          closed = true;
          return HttpResponse.json({});
        }),
      );
      const dialog = await openClose();
      await userEvent.click(
        within(dialog).getByRole("button", { name: en.backlog.closeDialog.confirm }),
      );
      await waitFor(() => expect(closed).toBe(true));
      release();
    });
  });

  it("keeps the dialog open and toasts when completing a sprint fails", async () => {
    setup("admin", true, [
      http.post("/api/sprints/s1/close", () => HttpResponse.json({}, { status: 500 })),
    ]);
    await renderApp("/p/p1/backlog");
    const section = await screen.findByRole("region", { name: "Sprint 1" });
    await userEvent.click(within(section).getByRole("button", { name: en.backlog.close }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: en.backlog.closeDialog.confirm }),
    );
    expect(await screen.findByText(en.backlog.actionError)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("toasts when creating a sprint fails", async () => {
    setup("admin", false, [
      http.post("/api/projects/p1/sprints", () => HttpResponse.json({}, { status: 500 })),
    ]);
    await renderApp("/p/p1/backlog");
    await userEvent.click(await screen.findByRole("button", { name: en.backlog.createSprint }));
    expect(await screen.findByText(en.backlog.actionError)).toBeInTheDocument();
  });

  it("opens the task panel when a row is clicked", async () => {
    setup("admin", true);
    const { router } = await renderApp("/p/p1/backlog");
    await userEvent.click(await screen.findByText("Backlog item"));
    await waitFor(() =>
      expect((router.state.location.search as { taskId?: string }).taskId).toBe("t3"),
    );
  });

  it("filters the rows with the text filter of the header", async () => {
    setup("admin", true);
    await renderApp("/p/p1/backlog");
    await screen.findByText("Backlog item");
    await userEvent.type(screen.getByLabelText(en.filters.search), "header");
    expect(screen.getByText("Fix header")).toBeInTheDocument();
    expect(screen.queryByText("Backlog item")).not.toBeInTheDocument();
    expect(screen.queryByText("<b>Export</b> PDF")).not.toBeInTheDocument();
  });

  it("opens the creation dialog from ?newTask=true and removes the param", async () => {
    setup("admin", true);
    const { router } = await renderApp("/p/p1/backlog?newTask=true");
    const dialog = await screen.findByRole("dialog");
    await waitFor(() =>
      expect(within(dialog).getByLabelText(en.backlog.newTaskTitle)).toHaveFocus(),
    );
    await waitFor(() =>
      expect((router.state.location.search as { newTask?: boolean }).newTask).toBeUndefined(),
    );
  });

  it("only removes ?newTask=true without task.create_backlog", async () => {
    setup("reader", true);
    const { router } = await renderApp("/p/p1/backlog?newTask=true");
    await screen.findByText("Backlog item");
    await waitFor(() =>
      expect((router.state.location.search as { newTask?: boolean }).newTask).toBeUndefined(),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("sends both titles when a second one is typed while the first request is in flight", async () => {
    const requests: unknown[] = [];
    setup("admin", true, [
      http.post("/api/projects/p1/tasks", async ({ request }) => {
        requests.push(await request.json());
        await new Promise((resolve) => setTimeout(resolve, 100));
        return HttpResponse.json(task("t9", 9, "x", null), { status: 201 });
      }),
    ]);
    await renderApp("/p/p1/backlog");
    const section = await screen.findByRole("region", { name: "Sprint 3" });
    await userEvent.click(within(section).getByRole("button", { name: en.backlog.addTask }));
    const input = within(section).getByLabelText(en.backlog.newTaskTitle);
    await userEvent.type(input, "Logo{Enter}Footer{Enter}");
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests).toEqual([
      { title: "Logo", sprintId: "s3" },
      { title: "Footer", sprintId: "s3" },
    ]);
    expect(input).toBeInTheDocument();
  });

  it("offers no sprint menu for an active sprint with only sprint.delete", async () => {
    setup({ "sprint.delete": "all" }, true);
    await renderApp("/p/p1/backlog");
    await screen.findByText("Backlog item");
    expect(
      screen.queryByRole("button", { name: en.backlog.sprintMenu.replace("{{name}}", "Sprint 1") }),
    ).not.toBeInTheDocument();
  });

  it("only moves the selected tasks that are visible", async () => {
    let body: unknown;
    setup("admin", true, [
      http.post("/api/projects/p1/tasks/bulk-move-plan", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json([]);
      }),
    ]);
    await renderApp("/p/p1/backlog");
    await userEvent.click(
      await screen.findByLabelText(en.backlog.select.replace("{{key}}", "APP-2")),
    );
    await userEvent.click(screen.getByLabelText(en.backlog.select.replace("{{key}}", "APP-3")));
    await userEvent.type(screen.getByLabelText(en.filters.search), "backlog");
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: en.backlog.moveTo }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Sprint 3" }));
    await waitFor(() => expect(body).toEqual({ taskIds: ["t3"], sprintId: "s3" }));
  });

  it("leaves the selected tasks hidden by a condition out of a move", async () => {
    let body: unknown;
    setup("admin", true, [
      http.post("/api/projects/p1/tasks/bulk-move-plan", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json([]);
      }),
    ]);
    await renderApp("/p/p1/backlog");
    for (const key of ["APP-2", "APP-3"])
      await userEvent.click(
        await screen.findByLabelText(en.backlog.select.replace("{{key}}", key)),
      );
    await userEvent.click(screen.getByRole("button", { name: en.filters.add }));
    await userEvent.click(await screen.findByRole("option", { name: en.task.sprint }));
    await userEvent.click(await screen.findByRole("checkbox", { name: "Sprint 2" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: en.backlog.moveTo }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Sprint 3" }));
    await waitFor(() => expect(body).toEqual({ taskIds: ["t2"], sprintId: "s3" }));
  });
});

describe("backlog page, live", () => {
  beforeEach(() => FakeWebSocket.install());
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it("keeps the backlog when a background refetch fails", async () => {
    setup("admin", false);
    const { queryClient } = await renderApp("/p/p1/backlog");
    await screen.findByText("Backlog item");
    server.use(http.get("/api/projects/p1/backlog", () => HttpResponse.json({}, { status: 500 })));
    await act(() => queryClient.invalidateQueries({ queryKey: ["projects", "p1", "backlog"] }));
    await waitFor(() =>
      expect(queryClient.getQueryState(["projects", "p1", "backlog"])?.status).toBe("error"),
    );
    expect(screen.getByText("Backlog item")).toBeInTheDocument();
    expect(screen.queryByText(en.backlog.loadError)).not.toBeInTheDocument();
  });

  it("reads the backlog again on a signal, but only after a drag is over", async () => {
    let reads = 0;
    setup("admin", false, [
      http.get("/api/projects/p1/backlog", () => {
        reads += 1;
        return HttpResponse.json(backlog(false));
      }),
    ]);
    await renderApp("/p/p1/backlog");
    await screen.findByText("Backlog item");
    expect(reads).toBe(1);
    act(() => dnd.onDragStart?.({ active: { id: "t3" } }));
    act(() => FakeWebSocket.last.receive({ type: "project" }));
    await act(() => wait(800));
    expect(reads).toBe(1);
    act(() => dnd.onDragCancel?.());
    await waitFor(() => expect(reads).toBe(2));
  });

  it("does not stay paused when the dragged task disappears during a drag", async () => {
    let reads = 0;
    setup("admin", false, [
      http.get("/api/projects/p1/backlog", () => {
        reads += 1;
        return HttpResponse.json(backlog(false));
      }),
    ]);
    const { queryClient } = await renderApp("/p/p1/backlog");
    await screen.findByText("Backlog item");
    act(() => dnd.onDragStart?.({ active: { id: "t3" } }));
    const current = backlog(false);
    queryClient.setQueryData(["projects", "p1", "backlog"], {
      ...current,
      backlog: { tasks: [] },
    });
    await waitFor(() => expect(screen.queryByText("Backlog item")).not.toBeInTheDocument());
    act(() => FakeWebSocket.last.receive({ type: "project" }));
    await waitFor(() => expect(reads).toBe(2));
  });
});
