import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import fr from "../../i18n/fr-FR.json";
import { formatSprintRange } from "../../lib/format-date";
import { capabilityHandlers, ownMoveHandlers, project } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

/** Calendar day (local) `offsetDays` from today, as `YYYY-MM-DD`. */
function localDay(offsetDays: number) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const planned = (name: string, number: number) => ({
  id: `s${number}`,
  projectId: "p1",
  number,
  name,
  goal: null,
  startDate: null,
  endDate: null,
  status: "planned",
  startedAt: null,
  closedAt: null,
  tasks: [],
  counts: { total: 0, done: 0 },
});

const backlogOf = (sprints: object[]) =>
  http.get("/api/projects/p1/backlog", () =>
    HttpResponse.json({ sprints, backlog: { tasks: [] }, closedSprints: [] }),
  );

const marie = {
  userId: "u1",
  name: "Marie Curie",
  image: null,
  roleKey: "editor",
  projectAccess: "all",
};
const paul = {
  userId: "u2",
  name: "Paul Durand",
  image: null,
  roleKey: "editor",
  projectAccess: "all",
};

function task(id: string, number: number, title: string, columnId: string) {
  return {
    id,
    projectId: "p1",
    key: `APP-${number}`,
    number,
    title,
    description: null,
    columnId,
    priority: "urgent",
    assigneeId: null as string | null,
    authorId: "u1",
    sprintId: "s1",
    planRank: id,
    boardRank: id,
    startDate: null,
    dueDate: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}

function board(endDate: string) {
  return {
    sprint: {
      id: "s1",
      projectId: "p1",
      number: 1,
      name: "Sprint one",
      goal: "Ship <it>",
      startDate: "2026-12-01",
      endDate,
      status: "active",
      startedAt: null,
      closedAt: null,
    },
    columns: [
      {
        id: "c1",
        projectId: "p1",
        name: "To do",
        isDone: false,
        position: 0,
        tasks: [task("t1", 1, "Export PDF", "c1")],
      },
      { id: "c2", projectId: "p1", name: "Done", isDone: true, position: 1, tasks: [] },
    ],
  };
}

function setup(payload: object) {
  server.use(
    ...capabilityHandlers("admin"),
    http.get("/api/projects/p1", () => HttpResponse.json(project)),
    http.get("/api/projects/p1/board", () => HttpResponse.json(payload)),
    http.get("/api/workspaces/w1/members", () => HttpResponse.json([marie, paul])),
    backlogOf([]),
  );
}

describe("board page", () => {
  it("shows the overdue text for a sprint that ended yesterday", async () => {
    setup(board(localDay(-1)));
    await renderApp("/p/p1/board");
    expect(await screen.findByText("Sprint one")).toBeInTheDocument();
    expect(screen.getByText(en.board.overdue_one.replace("{{count}}", "1"))).toBeInTheDocument();
    expect(screen.getByText("Export PDF")).toBeInTheDocument();
    expect(screen.getByText(/Ship <it>/)).toBeInTheDocument();
  });

  it("shows no overdue text before the end date", async () => {
    setup(board(localDay(3)));
    await renderApp("/p/p1/board");
    await screen.findByText("Sprint one");
    expect(screen.queryByText(/late/)).not.toBeInTheDocument();
  });

  it("shows the sprint header with dates, days left and the close button", async () => {
    setup(board(localDay(3)));
    await renderApp("/p/p1/board");
    expect(await screen.findByText("Sprint one")).toBeInTheDocument();
    expect(
      screen.getByText(formatSprintRange("2026-12-01", localDay(3), "en-US").replace(/\s+/g, " ")),
    ).toBeInTheDocument();
    expect(screen.getByText("3 days left")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: en.backlog.close })).toBeInTheDocument();
  });

  it("links to the backlog creation dialog from the header with task.create_backlog", async () => {
    setup(board(localDay(3)));
    await renderApp("/p/p1/board");
    expect(await screen.findByRole("link", { name: en.backlog.addTask })).toHaveAttribute(
      "href",
      "/p/p1/backlog?newTask=true",
    );
  });

  it("hides the header create-task link without task.create_backlog", async () => {
    setup(board(localDay(3)));
    server.use(...capabilityHandlers("reader"));
    await renderApp("/p/p1/board");
    await screen.findByText("Sprint one");
    expect(screen.queryByRole("link", { name: en.backlog.addTask })).not.toBeInTheDocument();
  });

  it("opens the close dialog from the header", async () => {
    setup(board(localDay(3)));
    await renderApp("/p/p1/board");
    await userEvent.click(await screen.findByRole("button", { name: en.backlog.close }));
    expect(
      await screen.findByRole("dialog", {
        name: en.backlog.closeDialog.title.replace("{{name}}", "Sprint one"),
      }),
    ).toBeInTheDocument();
  });

  it("hides the close button from users without sprint.close", async () => {
    server.use(
      ...capabilityHandlers("reader"),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
      http.get("/api/projects/p1/board", () => HttpResponse.json(board(localDay(3)))),
      http.get("/api/workspaces/w1/members", () => HttpResponse.json([])),
      backlogOf([]),
    );
    await renderApp("/p/p1/board");
    await screen.findByText("Sprint one");
    expect(screen.queryByRole("button", { name: en.backlog.close })).not.toBeInTheDocument();
  });

  it("shows the empty state without an active sprint, offering the backlog", async () => {
    setup({ sprint: null, columns: [] });
    await renderApp("/p/p1/board");
    expect(await screen.findByText(en.board.emptyTitle)).toBeInTheDocument();
    expect(screen.getByText(en.board.emptyDescription)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: en.board.goBacklog })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Start / })).not.toBeInTheDocument();
  });

  it("starts the next planned sprint from the empty state", async () => {
    server.use(
      ...capabilityHandlers("editor"),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
      http.get("/api/projects/p1/board", () => HttpResponse.json({ sprint: null, columns: [] })),
      backlogOf([planned("Sprint 3", 3), planned("Sprint 2", 2)]),
    );
    await renderApp("/p/p1/board");
    await userEvent.click(await screen.findByRole("button", { name: "Start Sprint 2" }));
    expect(
      await screen.findByRole("dialog", {
        name: en.backlog.startDialog.title.replace("{{name}}", "Sprint 2"),
      }),
    ).toBeInTheDocument();
  });

  it("offers only the backlog link to users without sprint.start", async () => {
    server.use(
      ...capabilityHandlers("reader"),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
      http.get("/api/projects/p1/board", () => HttpResponse.json({ sprint: null, columns: [] })),
      backlogOf([planned("Sprint 2", 2)]),
    );
    await renderApp("/p/p1/board");
    expect(await screen.findByRole("link", { name: en.board.goBacklog })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Start / })).not.toBeInTheDocument();
  });

  it("offers no start button when no sprint is planned", async () => {
    server.use(
      ...capabilityHandlers("editor"),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
      http.get("/api/projects/p1/board", () => HttpResponse.json({ sprint: null, columns: [] })),
      backlogOf([]),
    );
    await renderApp("/p/p1/board");
    expect(await screen.findByRole("link", { name: en.board.goBacklog })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Start / })).not.toBeInTheDocument();
  });

  it("keeps the board usable but blocks closing when the planned sprints fail to load", async () => {
    setup(board(localDay(3)));
    server.use(http.get("/api/projects/p1/backlog", () => HttpResponse.json({}, { status: 500 })));
    await renderApp("/p/p1/board");
    expect(await screen.findByText("Export PDF")).toBeInTheDocument();
    expect(await screen.findByText(en.board.backlogError)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: en.backlog.close })).toBeDisabled();
  });

  it("closes the sprint into the next planned one and falls back to the empty state", async () => {
    let closeBody: unknown;
    let closed = false;
    setup(board(localDay(3)));
    server.use(
      backlogOf([planned("Sprint 2", 2)]),
      http.get("/api/projects/p1/board", () =>
        HttpResponse.json(closed ? { sprint: null, columns: [] } : board(localDay(3))),
      ),
      http.post("/api/sprints/s1/close", async ({ request }) => {
        closeBody = await request.json();
        closed = true;
        return HttpResponse.json({});
      }),
    );
    await renderApp("/p/p1/board");
    const button = await screen.findByRole("button", { name: en.backlog.close });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    await userEvent.click(
      await screen.findByRole("button", { name: en.backlog.closeDialog.confirm }),
    );
    await waitFor(() =>
      expect(closeBody).toEqual({ destination: { type: "sprint", sprintId: "s2" } }),
    );
    expect(await screen.findByText(en.board.emptyTitle)).toBeInTheDocument();
    expect(await screen.findByText("Sprint one completed.")).toBeInTheDocument();
  });

  it("shows an error when closing the sprint is refused", async () => {
    setup(board(localDay(3)));
    server.use(
      http.post("/api/sprints/s1/close", () =>
        HttpResponse.json({ error: { code: "CONFLICT", message: "x" } }, { status: 409 }),
      ),
    );
    await renderApp("/p/p1/board");
    const button = await screen.findByRole("button", { name: en.backlog.close });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    await userEvent.click(
      await screen.findByRole("button", { name: en.backlog.closeDialog.confirm }),
    );
    expect(await screen.findByText(en.backlog.actionError)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Export PDF")).toBeInTheDocument();
  });

  it("renders no priority icon for tasks without priority", async () => {
    const payload = board(localDay(3));
    const first = payload.columns[0]?.tasks[0];
    if (first) first.priority = "none";
    setup(payload);
    await renderApp("/p/p1/board");
    await screen.findByText("Export PDF");
    expect(screen.queryByRole("img", { name: en.task.priority.none })).not.toBeInTheDocument();
  });

  it("tells an empty sprint apart from filters hiding every task in the list", async () => {
    localStorage.setItem("sp.view.p1", "list");
    const empty = board(localDay(3));
    if (empty.columns[0]) empty.columns[0].tasks = [];
    setup(empty);
    await renderApp("/p/p1/board");
    expect(await screen.findByText(en.list.emptySprint)).toBeInTheDocument();
  });

  it("filters the board cards by assignee from the header actions", async () => {
    const payload = board(localDay(3));
    payload.columns[0]?.tasks.push({
      ...task("t2", 2, "Second card", "c1"),
      assigneeId: "u1",
    });
    setup(payload);
    await renderApp("/p/p1/board");
    expect(await screen.findByText("Export PDF")).toBeInTheDocument();
    expect(screen.getByText("Second card")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Marie Curie" }));
    await waitFor(() => expect(screen.queryByText("Export PDF")).not.toBeInTheDocument());
    expect(screen.getByText("Second card")).toBeInTheDocument();
  });

  it("applies the same filter to the list view", async () => {
    localStorage.setItem("sp.view.p1", "list");
    const payload = board(localDay(3));
    payload.columns[0]?.tasks.push({
      ...task("t2", 2, "Second card", "c1"),
      assigneeId: "u1",
    });
    setup(payload);
    await renderApp("/p/p1/board");
    expect(await screen.findByText("Export PDF")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Marie Curie" }));
    await waitFor(() => expect(screen.queryByText("Export PDF")).not.toBeInTheDocument());
    expect(screen.getByText("Second card")).toBeInTheDocument();
  });

  it("says no task matches when the filters hide every task in the list", async () => {
    localStorage.setItem("sp.view.p1", "list");
    setup(board(localDay(3)));
    await renderApp("/p/p1/board");
    await userEvent.click(await screen.findByRole("button", { name: "Marie Curie" }));
    expect(await screen.findByText(en.list.empty)).toBeInTheDocument();
  });

  it("switches between board and list with the segmented toggle", async () => {
    setup(board(localDay(3)));
    await renderApp("/p/p1/board");
    await screen.findByText("Export PDF");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: en.board.viewList }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(localStorage.getItem("sp.view.p1")).toBe("list");
  });

  it("opens the task panel from a card", async () => {
    setup(board(localDay(3)));
    server.use(
      http.get("/api/tasks/t1", () => HttpResponse.json(task("t1", 1, "Export PDF", "c1"))),
      http.get("/api/tasks/t1/comments", () => HttpResponse.json([])),
      http.get("/api/projects/p1/columns", () => HttpResponse.json([])),
    );
    const { router } = await renderApp("/p/p1/board");
    await userEvent.click(await screen.findByRole("button", { name: /Export PDF/ }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ taskId: "t1" }));
  });

  it("announces keyboard drags in French with task keys and task keys", async () => {
    setup(board(localDay(3)));
    await renderApp("/p/p1/board", "fr-FR");
    const handle = await screen.findByRole("button", {
      name: fr.board.dragHandle.replace("{{key}}", "APP-1"),
    });
    const describedBy = handle.getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(describedBy)).toHaveTextContent(fr.dnd.instructions);
    handle.focus();
    await userEvent.keyboard(" ");
    await userEvent.keyboard("{ArrowRight}");
    await userEvent.keyboard(" ");
    await waitFor(() => {
      const live = document.querySelector("[aria-live]")?.textContent ?? "";
      expect(live).toContain("APP-1");
      expect(live).toMatch(/déposée/);
      expect(live).not.toMatch(/column:|\bt1\b|\bc2\b/);
    });
  });

  it("remembers the list view per project", async () => {
    localStorage.setItem("sp.view.p1", "list");
    setup(board(localDay(3)));
    await renderApp("/p/p1/board");
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it('lets a task.move "own" member drag only the cards they authored', async () => {
    const payload = board(localDay(3));
    payload.columns[0]?.tasks.push({ ...task("t2", 2, "Other's card", "c1"), authorId: "u2" });
    server.use(
      ...ownMoveHandlers(),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
      http.get("/api/projects/p1/board", () => HttpResponse.json(payload)),
      http.get("/api/workspaces/w1/members", () => HttpResponse.json([])),
      backlogOf([]),
    );
    await renderApp("/p/p1/board");
    expect(
      await screen.findByRole("button", { name: en.board.dragHandle.replace("{{key}}", "APP-1") }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: en.board.dragHandle.replace("{{key}}", "APP-2") }),
    ).not.toBeInTheDocument();
  });
});
