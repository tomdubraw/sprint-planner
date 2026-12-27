import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import type { ComponentProps } from "react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../i18n/en-US.json";
import fr from "../../i18n/fr-FR.json";
import { formatSprintRange } from "../../lib/format-date";
import { FakeWebSocket } from "../../test/fake-websocket";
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

// jsdom has no layout, so a drag cannot be played; keep the real context and grab its drop handler.
const dnd = vi.hoisted(() => ({
  onDragStart: undefined as ((event: unknown) => void) | undefined,
  onDragCancel: undefined as (() => void) | undefined,
  onDragEnd: undefined as ((event: unknown) => void) | undefined,
}));
vi.mock("@dnd-kit/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@dnd-kit/core")>();
  return {
    ...actual,
    DndContext: (props: ComponentProps<typeof actual.DndContext>) => {
      dnd.onDragStart = props.onDragStart as typeof dnd.onDragStart;
      dnd.onDragCancel = props.onDragCancel as typeof dnd.onDragCancel;
      dnd.onDragStart = props.onDragStart as typeof dnd.onDragStart;
      dnd.onDragCancel = props.onDragCancel as typeof dnd.onDragCancel;
      dnd.onDragEnd = props.onDragEnd as typeof dnd.onDragEnd;
      return <actual.DndContext {...props} />;
    },
  };
});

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

function task(id: string, number: number, title: string, columnId: string, extra = {}) {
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
    parent: null as { id: string; key: string; title: string } | null,
    subtasks: { total: 0, done: 0 },
    labelIds: [] as string[],
    blocked: false,
    fieldValues: {} as Record<string, string | number | boolean | string[]>,
    ...extra,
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

const fiveLabels = ["Bug", "UX", "Docs", "Perf", "Ops"].map((name, i) => ({
  id: `l${i + 1}`,
  workspaceId: "w1",
  name,
  color: "gray",
}));

describe("board card labels", () => {
  function withLabels(labelIds: string[]) {
    const payload = board(localDay(3));
    payload.columns[0]?.tasks.splice(0, 1, task("t1", 1, "Export PDF", "c1", { labelIds }));
    setup(payload);
    server.use(http.get("/api/workspaces/w1/labels", () => HttpResponse.json(fiveLabels)));
  }

  it("shows three chips at most, then +N with the hidden names", async () => {
    withLabels(["l1", "l2", "l3", "l4", "l5"]);
    await renderApp("/p/p1/board");
    const card = (await screen.findByRole("button", { name: /Export PDF/ })) as HTMLElement;
    expect(await within(card).findByText("Bug")).toBeInTheDocument();
    expect(within(card).getByText("UX")).toBeInTheDocument();
    expect(within(card).getByText("Docs")).toBeInTheDocument();
    expect(within(card).queryByText("Perf")).not.toBeInTheDocument();
    expect(within(card).queryByText("Ops")).not.toBeInTheDocument();
    const more = within(card).getByText("+2").parentElement as HTMLElement;
    expect(more).toHaveAttribute("title", "Perf, Ops");
    // Screen readers get the hidden names in words, not a bare number.
    expect(more).toHaveTextContent(en.labels.more.replace("{{names}}", "Perf, Ops"));
  });

  it("shows every chip and no +N up to three labels", async () => {
    withLabels(["l1", "l2", "l3"]);
    await renderApp("/p/p1/board");
    const card = (await screen.findByRole("button", { name: /Export PDF/ })) as HTMLElement;
    expect(await within(card).findByText("Docs")).toBeInTheDocument();
    expect(within(card).queryByText(/^\+\d/)).not.toBeInTheDocument();
  });
});

const fieldDefs = [
  { id: "f1", name: "Estimate", type: "number", options: [], required: false, position: 0 },
  { id: "f2", name: "Release", type: "date", options: [], required: false, position: 1 },
  {
    id: "f3",
    name: "Team",
    type: "select",
    options: [
      { id: "o1", label: "Front" },
      { id: "o2", label: "Back" },
    ],
    required: false,
    position: 2,
  },
  {
    id: "f4",
    name: "Areas",
    type: "multi_select",
    options: [
      { id: "o1", label: "Front" },
      { id: "o2", label: "Back" },
    ],
    required: false,
    position: 3,
  },
  { id: "f5", name: "Reviewed", type: "checkbox", options: [], required: false, position: 4 },
].map((def) => ({ ...def, projectId: "p1" }));

describe("board card custom fields", () => {
  function withValues(fieldValues: Record<string, string | number | boolean | string[]>) {
    const payload = board(localDay(3));
    payload.columns[0]?.tasks.splice(0, 1, task("t1", 1, "Export PDF", "c1", { fieldValues }));
    setup(payload);
    server.use(http.get("/api/projects/p1/fields", () => HttpResponse.json(fieldDefs)));
  }
  const card = async () =>
    (await screen.findByRole("button", { name: /Export PDF/ })) as HTMLElement;

  it("shows filled fields as « Name: value » chips, formatted for the locale", async () => {
    withValues({ f1: 1234.5, f2: "2026-12-10", f3: "o2" });
    await renderApp("/p/p1/board");
    const el = await card();
    expect(await within(el).findByText("Estimate: 1,234.5")).toBeInTheDocument();
    expect(within(el).getByText("Release: Dec 10, 2026")).toBeInTheDocument();
    expect(within(el).getByText("Team: Back")).toBeInTheDocument();
  });

  it("does not round a number to three decimals", async () => {
    withValues({ f1: 1.2345678 });
    await renderApp("/p/p1/board");
    expect(await within(await card()).findByText("Estimate: 1.2345678")).toBeInTheDocument();
  });

  it("joins a multi-select and translates a checked checkbox", async () => {
    withValues({ f4: ["o1", "o2"], f5: true });
    await renderApp("/p/p1/board");
    const el = await card();
    expect(await within(el).findByText("Areas: Front, Back")).toBeInTheDocument();
    expect(within(el).getByText(`Reviewed: ${en.fields.yes}`)).toBeInTheDocument();
  });

  it("uses the current language for numbers and dates", async () => {
    withValues({ f1: 1234.5, f2: "2026-12-10", f5: true });
    await renderApp("/p/p1/board", "fr-FR");
    const el = await card();
    // The grouping space is a narrow no-break space; the DOM text is matched with plain spaces.
    const number = new Intl.NumberFormat("fr-FR").format(1234.5).replace(/\s/g, " ");
    expect(await within(el).findByText(`Estimate : ${number}`)).toBeInTheDocument();
    const date = new Date(2026, 11, 10).toLocaleDateString("fr-FR", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    expect(within(el).getByText(`Release : ${date}`)).toBeInTheDocument();
    expect(within(el).getByText(`Reviewed : ${fr.fields.yes}`)).toBeInTheDocument();
  });

  it("shows three chips at most, in field order", async () => {
    withValues({ f5: true, f4: ["o1"], f3: "o1", f2: "2026-12-10", f1: 2 });
    await renderApp("/p/p1/board");
    const el = await card();
    expect(await within(el).findByText("Estimate: 2")).toBeInTheDocument();
    expect(within(el).getByText("Release: Dec 10, 2026")).toBeInTheDocument();
    expect(within(el).getByText("Team: Front")).toBeInTheDocument();
    expect(within(el).queryByText(/^Areas:/)).toBeNull();
    expect(within(el).queryByText(/^Reviewed:/)).toBeNull();
  });

  it("skips empty values, an unchecked box and options that no longer exist", async () => {
    withValues({ f1: 5, f3: "gone", f4: ["gone"], f5: false });
    await renderApp("/p/p1/board");
    const el = await card();
    expect(await within(el).findByText("Estimate: 5")).toBeInTheDocument();
    expect(within(el).queryByText(/^Team:/)).toBeNull();
    expect(within(el).queryByText(/^Areas:/)).toBeNull();
    expect(within(el).queryByText(/^Reviewed:/)).toBeNull();
  });
});

describe("board card blocked indicator", () => {
  it("flags a blocked card with a named icon, and only that card", async () => {
    const payload = board(localDay(3));
    payload.columns[0]?.tasks.push(task("t2", 2, "Fix header", "c1", { blocked: true }));
    setup(payload);
    await renderApp("/p/p1/board");
    const blocked = (await screen.findByRole("button", { name: /Fix header/ })) as HTMLElement;
    const icon = within(blocked).getByRole("img", { name: en.relations.blocked });
    expect(icon.closest("[title]")).toHaveAttribute("title", en.relations.blocked);
    const free = screen.getByRole("button", { name: /Export PDF/ });
    expect(within(free).queryByRole("img", { name: en.relations.blocked })).toBeNull();
  });
});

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

  it("drops next to the hidden cards when a filter is on", async () => {
    const payload = board(localDay(3));
    payload.columns[0]?.tasks.splice(
      0,
      1,
      task("t1", 1, "First", "c1", { assigneeId: "u1" }),
      task("t2", 2, "Hidden", "c1"),
      task("t3", 3, "Third", "c1", { assigneeId: "u1" }),
      task("t4", 4, "Hidden too", "c1"),
    );
    setup(payload);
    let body: unknown;
    server.use(
      http.post("/api/tasks/t1/move-board", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({});
      }),
    );
    await renderApp("/p/p1/board");
    await userEvent.click(await screen.findByRole("button", { name: "Marie Curie" }));
    await waitFor(() => expect(screen.queryByText("Hidden")).not.toBeInTheDocument());
    act(() => dnd.onDragEnd?.({ active: { id: "t1" }, over: { id: "t3" } }));
    // After the third card, and before the hidden one that follows it.
    await waitFor(() =>
      expect(body).toEqual({ columnId: "c1", afterTaskId: "t3", beforeTaskId: "t4" }),
    );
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
      http.get("/api/tasks/t1", () =>
        HttpResponse.json({ ...task("t1", 1, "Export PDF", "c1"), subtasks: [], relations: [] }),
      ),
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
      const live = document.querySelector("[id^='DndLiveRegion']")?.textContent ?? "";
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

  describe("subtasks", () => {
    const withSubtasks = () => {
      const payload = board(localDay(3));
      payload.columns[0]?.tasks.splice(
        0,
        1,
        task("t1", 1, "Export PDF", "c1", { subtasks: { total: 3, done: 2 } }),
        task("t2", 2, "Write intro", "c1", {
          parent: { id: "t1", key: "APP-1", title: "Export PDF" },
        }),
      );
      return payload;
    };
    const card = (title: string) => {
      const button = screen.getByRole("button", { name: new RegExp(title) });
      return button;
    };

    it("shows the parent reference above a subtask title and the counter on a parent", async () => {
      setup(withSubtasks());
      await renderApp("/p/p1/board");
      await screen.findByText("Write intro");
      const sub = card("Write intro");
      const ref = within(sub).getByText("APP-1");
      expect(
        ref.compareDocumentPosition(within(sub).getByText("Write intro")) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        within(sub).getByText(en.subtasks.parentOf.replace("{{key}}", "APP-1")),
      ).toBeInTheDocument();
      expect(within(sub).queryByLabelText(/subtasks done/)).not.toBeInTheDocument();
      const parent = card("Export PDF");
      expect(
        within(parent).getByLabelText(
          en.subtasks.counter_other.replace("{{count}}", "2").replace("{{total}}", "3"),
        ),
      ).toHaveTextContent("2/3");
      expect(within(parent).getAllByText(/APP-/)).toHaveLength(1);
    });

    it("writes the counter with the French singular for a single finished subtask", async () => {
      const payload = board(localDay(3));
      payload.columns[0]?.tasks.splice(
        0,
        1,
        task("t1", 1, "Export PDF", "c1", { subtasks: { total: 3, done: 1 } }),
      );
      setup(payload);
      await renderApp("/p/p1/board", "fr-FR");
      expect(
        await screen.findByLabelText(
          fr.subtasks.counter_one.replace("{{count}}", "1").replace("{{total}}", "3"),
        ),
      ).toHaveTextContent("1/3");
    });

    const moves: unknown[] = [];
    /**
     * Drops `taskId` on `overId` as the pointer would (jsdom has no layout to drag in), then waits
     * for the board refetch that follows the move, so a missing toast is a real absence.
     */
    async function drop(payload: object, taskId: string, overId = "column:c2") {
      moves.length = 0;
      let refetched = 0;
      server.use(
        http.post("/api/tasks/:id/move-board", async ({ request, params }) => {
          moves.push({ id: params.id, ...((await request.json()) as object) });
          return HttpResponse.json({});
        }),
        http.get("/api/projects/p1/board", () => {
          refetched += 1;
          return HttpResponse.json(payload);
        }),
      );
      await screen.findByRole("heading", { name: /^Done/ });
      act(() => dnd.onDragEnd?.({ active: { id: taskId }, over: { id: overId } }));
      await waitFor(() => expect(refetched).toBe(1));
    }
    /** Toasts render in order: once a sentinel shows, a warning that was due would be on screen. */
    const noWarning = async () => {
      toast("flush");
      await screen.findByText("flush");
      expect(screen.queryByText(/open subtask/)).not.toBeInTheDocument();
    };
    const parentWithOpenSubtasks = (columnId: string) =>
      task("t1", 1, "Export PDF", columnId, { subtasks: { total: 3, done: 2 } });

    it("warns when a parent with open subtasks is dragged into a done column, and moves it", async () => {
      const payload = withSubtasks();
      setup(payload);
      await renderApp("/p/p1/board");
      await drop(payload, "t1");
      expect(
        await screen.findByText(en.subtasks.doneWarning_one.replace("{{count}}", "1")),
      ).toBeInTheDocument();
      expect(moves).toMatchObject([{ id: "t1", columnId: "c2" }]);
    });

    it("does not warn for a subtask", async () => {
      const payload = board(localDay(3));
      payload.columns[0]?.tasks.splice(
        0,
        1,
        task("t2", 2, "Write intro", "c1", { parent: { id: "t1", key: "APP-1", title: "x" } }),
      );
      setup(payload);
      await renderApp("/p/p1/board");
      await drop(payload, "t2");
      expect(moves).toMatchObject([{ id: "t2", columnId: "c2" }]);
      await noWarning();
    });

    it("does not warn for a parent whose subtasks are all done", async () => {
      const payload = board(localDay(3));
      payload.columns[0]?.tasks.splice(
        0,
        1,
        task("t1", 1, "Export PDF", "c1", { subtasks: { total: 3, done: 3 } }),
      );
      setup(payload);
      await renderApp("/p/p1/board");
      await drop(payload, "t1");
      expect(moves).toMatchObject([{ id: "t1", columnId: "c2" }]);
      await noWarning();
    });

    describe("a parent with open subtasks that is not entering a done column", () => {
      const inDone = () => {
        const payload = board(localDay(3));
        payload.columns[0]?.tasks.splice(0, 1);
        payload.columns[1]?.tasks.push(parentWithOpenSubtasks("c2"), task("t3", 3, "Other", "c2"));
        return payload;
      };

      it("is not warned again when dropped on the done column it is already in", async () => {
        const payload = inDone();
        setup(payload);
        await renderApp("/p/p1/board");
        await drop(payload, "t1", "column:c2");
        expect(moves).toMatchObject([{ id: "t1", columnId: "c2" }]);
        await noWarning();
      });

      it("is not warned again when dropped on a sibling of that done column", async () => {
        const payload = inDone();
        setup(payload);
        await renderApp("/p/p1/board");
        await drop(payload, "t1", "t3");
        expect(moves).toMatchObject([{ id: "t1", columnId: "c2" }]);
        await noWarning();
      });

      it("is not warned when moved between two columns that are not done", async () => {
        const payload = board(localDay(3));
        payload.columns[0]?.tasks.splice(0, 1, parentWithOpenSubtasks("c1"));
        payload.columns.push({
          id: "c3",
          projectId: "p1",
          name: "Review",
          isDone: false,
          position: 2,
          tasks: [],
        });
        setup(payload);
        await renderApp("/p/p1/board");
        await drop(payload, "t1", "column:c3");
        expect(moves).toMatchObject([{ id: "t1", columnId: "c3" }]);
        await noWarning();
      });
    });

    it("counts parents only in the close dialog and lists the done ones with open subtasks", async () => {
      const payload = board(localDay(3));
      payload.columns[0]?.tasks.splice(
        0,
        1,
        task("t2", 2, "Write intro", "c1", { parent: { id: "t1", key: "APP-1", title: "x" } }),
      );
      payload.columns[1]?.tasks.push(
        task("t1", 1, "Export PDF", "c2", { subtasks: { total: 2, done: 1 } }),
        task("t3", 3, "Other", "c2"),
      );
      setup(payload);
      await renderApp("/p/p1/board");
      const button = await screen.findByRole("button", { name: en.backlog.close });
      await waitFor(() => expect(button).toBeEnabled());
      await userEvent.click(button);
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByText("1 task done, 1 not done.")).toBeInTheDocument();
      expect(
        within(dialog).getByText(
          en.backlog.closeDialog.openSubtasks_one
            .replace("{{key}}", "APP-1")
            .replace("{{count}}", "1"),
        ),
      ).toBeInTheDocument();
      expect(within(dialog).queryByText(/APP-3/)).not.toBeInTheDocument();
    });
  });
});

describe("board page, live", () => {
  beforeEach(() => FakeWebSocket.install());
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  function countBoardReads() {
    const reads = { count: 0 };
    server.use(
      http.get("/api/projects/p1/board", () => {
        reads.count += 1;
        return HttpResponse.json(board(localDay(3)));
      }),
    );
    return reads;
  }

  it("reads the board again on a signal", async () => {
    setup(board(localDay(3)));
    const reads = countBoardReads();
    await renderApp("/p/p1/board");
    await screen.findByText("Export PDF");
    expect(reads.count).toBe(1);
    act(() => FakeWebSocket.last.receive({ type: "project" }));
    await waitFor(() => expect(reads.count).toBe(2));
  });

  it("keeps the board when a background refetch fails", async () => {
    setup(board(localDay(3)));
    const { queryClient } = await renderApp("/p/p1/board");
    await screen.findByText("Export PDF");
    server.use(http.get("/api/projects/p1/board", () => HttpResponse.json({}, { status: 500 })));
    await act(() => queryClient.invalidateQueries({ queryKey: ["projects", "p1", "board"] }));
    await waitFor(() =>
      expect(queryClient.getQueryState(["projects", "p1", "board"])?.status).toBe("error"),
    );
    expect(screen.getByText("Export PDF")).toBeInTheDocument();
    expect(screen.queryByText(en.board.loadError)).not.toBeInTheDocument();
  });

  it("holds a signal during a drag and applies it once the drag is cancelled", async () => {
    setup(board(localDay(3)));
    const reads = countBoardReads();
    await renderApp("/p/p1/board");
    await screen.findByText("Export PDF");
    act(() => dnd.onDragStart?.({ active: { id: "t1" } }));
    act(() => FakeWebSocket.last.receive({ type: "project" }));
    await act(() => wait(800));
    expect(reads.count).toBe(1);
    act(() => dnd.onDragCancel?.());
    await waitFor(() => expect(reads.count).toBe(2));
  });

  it("does not stay paused when the sprint is closed elsewhere during a drag", async () => {
    setup(board(localDay(3)));
    const reads = countBoardReads();
    const { queryClient } = await renderApp("/p/p1/board");
    await screen.findByText("Export PDF");
    act(() => dnd.onDragStart?.({ active: { id: "t1" } }));
    queryClient.setQueryData(["projects", "p1", "board"], { sprint: null, columns: [] });
    await screen.findByText(en.board.emptyTitle);
    act(() => FakeWebSocket.last.receive({ type: "project" }));
    await waitFor(() => expect(reads.count).toBe(2));
  });
});
