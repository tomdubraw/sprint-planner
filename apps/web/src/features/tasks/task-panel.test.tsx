import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import en from "../../i18n/en-US.json";
import { capabilityHandlers, project } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const base = {
  id: "t1",
  projectId: "p1",
  key: "APP-1",
  number: 1,
  title: "Export PDF",
  description: null,
  columnId: "c1",
  priority: "high",
  assigneeId: null,
  authorId: "u1",
  sprintId: null,
  planRank: "a",
  boardRank: "a",
  startDate: null,
  dueDate: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

function setup(role: "admin" | "reader", extra: Parameters<typeof server.use> = []) {
  server.use(
    ...capabilityHandlers(role),
    http.get("/api/projects/p1", () => HttpResponse.json(project)),
    http.get("/api/projects/p1/backlog", () =>
      HttpResponse.json({
        sprints: [],
        backlog: { tasks: [base] },
        closedSprints: [],
      }),
    ),
    http.get("/api/projects/p1/columns", () =>
      HttpResponse.json([
        { id: "c1", projectId: "p1", name: "To do", isDone: false, position: 0 },
        { id: "c2", projectId: "p1", name: "Done", isDone: true, position: 1 },
      ]),
    ),
    http.get("/api/tasks/t1", () => HttpResponse.json(base)),
    http.get("/api/workspaces/w1/members", () =>
      HttpResponse.json([
        { userId: "u9", name: "Marie", image: null, roleKey: "editor", projectAccess: "all" },
        {
          userId: "u8",
          name: "Elsewhere",
          image: null,
          roleKey: "editor",
          projectAccess: { projectIds: ["other"] },
        },
      ]),
    ),
    ...extra,
  );
}

const open = (name: string) => screen.findByRole("button", { name: new RegExp(`^${name}`) });

describe("task panel", () => {
  it("opens from a backlog row and saves the title on blur", async () => {
    let body: unknown;
    setup("admin", [
      http.patch("/api/tasks/t1", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(base);
      }),
    ]);
    await renderApp("/p/p1/backlog");
    await userEvent.click(await screen.findByRole("button", { name: "Export PDF" }));
    const title = await screen.findByLabelText(en.task.title);
    await userEvent.clear(title);
    await userEvent.type(title, "Export CSV");
    await userEvent.tab();
    await waitFor(() => expect(body).toEqual({ title: "Export CSV" }));
  });

  it("saves the title once on Enter, even when focus then leaves", async () => {
    const bodies: unknown[] = [];
    setup("admin", [
      http.patch("/api/tasks/t1", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(base);
      }),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    const title = await screen.findByLabelText(en.task.title);
    await userEvent.clear(title);
    await userEvent.type(title, "Export CSV{Enter}");
    await userEvent.tab();
    await waitFor(() => expect(bodies).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(bodies).toEqual([{ title: "Export CSV" }]);
  });

  it("cancels the description edit on Escape without closing the panel", async () => {
    let saved = false;
    setup("admin", [
      http.patch("/api/tasks/t1", () => {
        saved = true;
        return HttpResponse.json(base);
      }),
    ]);
    const { router } = await renderApp("/p/p1/backlog?taskId=t1");
    const description = await screen.findByLabelText(en.task.description);
    await userEvent.type(description, "Draft{Escape}");
    expect(description).toHaveValue("");
    expect(saved).toBe(false);
    expect(router.state.location.search).toMatchObject({ taskId: "t1" });
  });

  it("sends nothing when the current status is picked again", async () => {
    let moved = false;
    setup("admin", [
      http.post("/api/tasks/t1/move-board", () => {
        moved = true;
        return HttpResponse.json(base);
      }),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    await userEvent.click(await open(en.task.status));
    await userEvent.click(await screen.findByRole("menuitemradio", { name: "To do" }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(moved).toBe(false);
  });

  it("sets and clears the due date with the calendar picker", async () => {
    const bodies: unknown[] = [];
    setup("admin", [
      http.patch("/api/tasks/t1", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(base);
      }),
    ]);
    server.use(
      http.get("/api/tasks/t1", () => HttpResponse.json({ ...base, dueDate: "2026-12-10" })),
    );
    await renderApp("/p/p1/backlog?taskId=t1");
    expect(await open(en.task.startDate)).toHaveTextContent(en.task.noDate);
    await userEvent.click(await open(en.task.dueDate));
    await userEvent.click(await screen.findByRole("button", { name: /December 20th, 2026/ }));
    await waitFor(() => expect(bodies).toEqual([{ dueDate: "2026-12-20" }]));
    await userEvent.click(await screen.findByRole("button", { name: /Clear date/ }));
    await waitFor(() => expect(bodies).toEqual([{ dueDate: "2026-12-20" }, { dueDate: null }]));
  });

  it("cancels the title edit on Escape without saving or closing the panel", async () => {
    let saved = false;
    setup("admin", [
      http.patch("/api/tasks/t1", () => {
        saved = true;
        return HttpResponse.json(base);
      }),
    ]);
    const { router } = await renderApp("/p/p1/backlog?taskId=t1");
    const title = await screen.findByLabelText(en.task.title);
    await userEvent.clear(title);
    await userEvent.type(title, "Nope{Escape}");
    expect(title).toHaveValue("Export PDF");
    await userEvent.tab();
    expect(saved).toBe(false);
    expect(router.state.location.search).toMatchObject({ taskId: "t1" });
  });

  it("changes the priority through the dropdown", async () => {
    let body: unknown;
    setup("admin", [
      http.patch("/api/tasks/t1", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(base);
      }),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    await userEvent.click(await open(en.task.priorityLabel));
    await userEvent.click(await screen.findByRole("menuitemradio", { name: en.task.priority.low }));
    await waitFor(() => expect(body).toEqual({ priority: "low" }));
  });

  it("moves the task to another column through the status dropdown", async () => {
    let body: unknown;
    setup("admin", [
      http.post("/api/tasks/t1/move-board", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(base);
      }),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    await userEvent.click(await open(en.task.status));
    await userEvent.click(await screen.findByRole("menuitemradio", { name: "Done" }));
    await waitFor(() => expect(body).toEqual({ columnId: "c2" }));
  });

  it("copies the task link to the clipboard", async () => {
    setup("admin");
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText");
    await renderApp("/p/p1/backlog?taskId=t1");
    await user.click(await screen.findByRole("button", { name: en.task.copyLink }));
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(`${window.location.origin}/p/p1/backlog?taskId=t1`),
    );
    expect(await screen.findByText(en.task.linkCopied)).toBeInTheDocument();
  });

  it("shows a translated error when the assignee has no access", async () => {
    setup("admin", [
      http.patch("/api/tasks/t1", () =>
        HttpResponse.json({ error: { code: "BAD_REQUEST", message: "x" } }, { status: 400 }),
      ),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    await userEvent.click(await open(en.task.assignee));
    const marie = await screen.findByRole("menuitemradio", { name: "Marie" });
    expect(screen.queryByRole("menuitemradio", { name: "Elsewhere" })).not.toBeInTheDocument();
    await userEvent.click(marie);
    expect(await screen.findByText(en.task.assigneeError)).toBeInTheDocument();
  });

  it("assigns through the dropdown", async () => {
    const bodies: unknown[] = [];
    setup("admin", [
      http.patch("/api/tasks/t1", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(base);
      }),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    await userEvent.click(await open(en.task.assignee));
    await userEvent.click(await screen.findByRole("menuitemradio", { name: "Marie" }));
    await waitFor(() => expect(bodies).toEqual([{ assigneeId: "u9" }]));
  });

  it("unassigns through the dropdown", async () => {
    const bodies: unknown[] = [];
    setup("admin", [
      http.patch("/api/tasks/t1", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(base);
      }),
    ]);
    server.use(http.get("/api/tasks/t1", () => HttpResponse.json({ ...base, assigneeId: "u9" })));
    await renderApp("/p/p1/backlog?taskId=t1");
    await userEvent.click(await open(en.task.assignee));
    await userEvent.click(await screen.findByRole("menuitemradio", { name: en.task.unassigned }));
    await waitFor(() => expect(bodies).toEqual([{ assigneeId: null }]));
  });

  it("keeps the panel and shows an error when deleting fails", async () => {
    setup("admin", [
      http.delete("/api/tasks/t1", () =>
        HttpResponse.json({ error: { code: "FORBIDDEN", message: "x" } }, { status: 403 }),
      ),
    ]);
    const { router } = await renderApp("/p/p1/backlog?taskId=t1");
    await userEvent.click(await screen.findByRole("button", { name: en.task.more }));
    await userEvent.click(await screen.findByRole("menuitem", { name: en.task.delete }));
    await userEvent.click(await screen.findByRole("button", { name: en.task.deleteConfirm }));
    expect(await screen.findByText(en.task.deleteError)).toBeInTheDocument();
    expect(router.state.location.search).toMatchObject({ taskId: "t1" });
  });

  it("deletes the task after confirmation from the menu", async () => {
    let deleted = false;
    let backlogReads = 0;
    setup("admin", [
      http.delete("/api/tasks/t1", () => {
        deleted = true;
        return new HttpResponse(null, { status: 204 });
      }),
    ]);
    server.use(
      http.get("/api/projects/p1/backlog", () => {
        backlogReads += 1;
        return HttpResponse.json({ sprints: [], backlog: { tasks: [base] }, closedSprints: [] });
      }),
    );
    const { router } = await renderApp("/p/p1/backlog?taskId=t1");
    await userEvent.click(await screen.findByRole("button", { name: en.task.more }));
    await userEvent.click(await screen.findByRole("menuitem", { name: en.task.delete }));
    expect(deleted).toBe(false);
    await waitFor(() => expect(backlogReads).toBeGreaterThan(0));
    const before = backlogReads;
    await userEvent.click(await screen.findByRole("button", { name: en.task.deleteConfirm }));
    await waitFor(() => expect(deleted).toBe(true));
    await waitFor(() => expect(backlogReads).toBeGreaterThan(before));
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty("taskId"));
  });

  it("disables every field and hides the menu for a reader", async () => {
    setup("reader");
    await renderApp("/p/p1/backlog?taskId=t1");
    expect(await screen.findByLabelText(en.task.title)).toBeDisabled();
    expect(await screen.findByLabelText(en.task.description)).toBeDisabled();
    for (const label of [en.task.status, en.task.priorityLabel, en.task.assignee])
      expect(await open(label)).toBeDisabled();
    expect(await open(en.task.startDate)).toBeDisabled();
    expect(await open(en.task.dueDate)).toBeDisabled();
    expect(screen.queryByRole("button", { name: en.task.more })).not.toBeInTheDocument();
  });
});
