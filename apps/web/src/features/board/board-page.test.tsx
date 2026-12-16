import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import fr from "../../i18n/fr-FR.json";
import { capabilityHandlers, ownMoveHandlers, project } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

function utcDay(offsetDays: number) {
  return new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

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
    assigneeId: null,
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
    http.get("/api/workspaces/w1/members", () => HttpResponse.json([])),
  );
}

describe("board page", () => {
  it("shows the overdue text for a sprint that ended yesterday", async () => {
    setup(board(utcDay(-1)));
    await renderApp("/p/p1/board");
    expect(await screen.findByText("Sprint one")).toBeInTheDocument();
    expect(screen.getByText(en.board.overdue_one.replace("{{count}}", "1"))).toBeInTheDocument();
    expect(screen.getByText("Export PDF")).toBeInTheDocument();
    expect(screen.getByText(/Ship <it>/)).toBeInTheDocument();
  });

  it("shows no overdue text before the end date", async () => {
    setup(board(utcDay(3)));
    await renderApp("/p/p1/board");
    await screen.findByText("Sprint one");
    expect(screen.queryByText(/late/)).not.toBeInTheDocument();
  });

  it("shows the empty state without an active sprint", async () => {
    setup({ sprint: null, columns: [] });
    await renderApp("/p/p1/board");
    expect(await screen.findByText(en.board.empty)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: en.board.startNext })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: en.board.goBacklog })).toBeInTheDocument();
  });

  it("hides « start next sprint » from users without sprint.start", async () => {
    server.use(
      ...capabilityHandlers("reader"),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
      http.get("/api/projects/p1/board", () => HttpResponse.json({ sprint: null, columns: [] })),
    );
    await renderApp("/p/p1/board");
    expect(await screen.findByRole("link", { name: en.board.goBacklog })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: en.board.startNext })).not.toBeInTheDocument();
  });

  it("shows « start next sprint » to editors", async () => {
    server.use(
      ...capabilityHandlers("editor"),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
      http.get("/api/projects/p1/board", () => HttpResponse.json({ sprint: null, columns: [] })),
    );
    await renderApp("/p/p1/board");
    expect(await screen.findByRole("link", { name: en.board.startNext })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: en.board.goBacklog })).toBeInTheDocument();
  });

  it("announces keyboard drags in French with task keys and task keys", async () => {
    setup(board(utcDay(3)));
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
    setup(board(utcDay(3)));
    await renderApp("/p/p1/board");
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it('lets a task.move "own" member drag only the cards they authored', async () => {
    const payload = board(utcDay(3));
    payload.columns[0]?.tasks.push({ ...task("t2", 2, "Other's card", "c1"), authorId: "u2" });
    server.use(
      ...ownMoveHandlers(),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
      http.get("/api/projects/p1/board", () => HttpResponse.json(payload)),
      http.get("/api/workspaces/w1/members", () => HttpResponse.json([])),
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
