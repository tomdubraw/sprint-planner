import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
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
    expect(screen.queryByRole("option", { name: "Elsewhere" })).not.toBeInTheDocument();
  });

  it("shows a translated error when the assignee has no access", async () => {
    setup("admin", [
      http.patch("/api/tasks/t1", () =>
        HttpResponse.json({ error: { code: "BAD_REQUEST", message: "x" } }, { status: 400 }),
      ),
    ]);
    await renderApp("/p/p1/backlog");
    await userEvent.click(await screen.findByRole("button", { name: "Export PDF" }));
    await userEvent.selectOptions(await screen.findByLabelText(en.task.assignee), "Marie");
    expect(await screen.findByText(en.task.assigneeError)).toBeInTheDocument();
  });

  it("disables every field for a reader", async () => {
    setup("reader");
    await renderApp("/p/p1/backlog");
    await userEvent.click(await screen.findByRole("button", { name: "Export PDF" }));
    for (const label of [
      en.task.title,
      en.task.description,
      en.task.status,
      en.task.priorityLabel,
      en.task.assignee,
      en.task.startDate,
      en.task.dueDate,
    ])
      expect(await screen.findByLabelText(label)).toBeDisabled();
  });
});
