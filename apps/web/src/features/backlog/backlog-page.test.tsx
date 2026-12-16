import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import fr from "../../i18n/fr-FR.json";
import { capabilityHandlers, ownMoveHandlers, project } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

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
  role: "admin" | "reader",
  withActive: boolean,
  extra: Parameters<typeof server.use> = [],
) {
  server.use(
    ...capabilityHandlers(role),
    http.get("/api/projects/p1", () => HttpResponse.json(project)),
    http.get("/api/projects/p1/backlog", () => HttpResponse.json(backlog(withActive))),
    http.get("/api/workspaces/w1/members", () =>
      HttpResponse.json([
        { userId: "u9", name: "Marie", image: null, roleKey: "editor", projectAccess: "all" },
      ]),
    ),
    ...extra,
  );
}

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
    expect(screen.getByText(/Marie/)).toBeInTheDocument();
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
    ]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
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
    await userEvent.click(await screen.findByRole("button", { name: en.backlog.addTask }));
    await userEvent.type(screen.getByLabelText(en.backlog.newTaskTitle), "New one{Enter}");
    await waitFor(() => expect(body).toEqual({ title: "New one" }));
  });

  it("bulk-moves the selected tasks to a sprint", async () => {
    let body: unknown;
    setup("admin", true, [
      http.post("/api/projects/p1/tasks/bulk-move-plan", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json([]);
      }),
    ]);
    await renderApp("/p/p1/backlog");
    await userEvent.click(
      await screen.findByLabelText(en.backlog.select.replace("{{key}}", "APP-3")),
    );
    await userEvent.selectOptions(screen.getByLabelText(en.backlog.moveTo), "Sprint 3");
    await waitFor(() => expect(body).toEqual({ taskIds: ["t3"], sprintId: "s3" }));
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
    const section = (await screen.findByText("Fix header")).closest("section") as HTMLElement;
    await userEvent.click(within(section).getByRole("button", { name: en.backlog.start }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText(en.backlog.startDialog.startDate)).toHaveValue(
      "2026-12-02",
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
    await userEvent.click(await screen.findByRole("button", { name: /Sprint 0/ }));
    expect(await screen.findByText("Old work")).toBeInTheDocument();
    expect(screen.getByText("APP-7")).toBeInTheDocument();
    expect(screen.getByText("Shipped")).toBeInTheDocument();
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
      const live = document.querySelector("[aria-live]")?.textContent ?? "";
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
});
