import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, HttpResponse, http } from "msw";
import { toast } from "sonner";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import fr from "../../i18n/fr-FR.json";
import { capabilityHandlers, me, project } from "../../test/fixtures";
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
};
type Sub = typeof dto & {
  id: string;
  number: number;
  key: string;
  title: string;
  done: boolean;
};
const sub = (id: string, number: number, title: string, done: boolean, sprintId = null): Sub => ({
  ...dto,
  id,
  number,
  key: `APP-${number}`,
  title,
  sprintId,
  columnId: done ? "c2" : "c1",
  done,
});
const parentDetail = (subtasks: Sub[], sprintId: string | null = null) => ({
  ...dto,
  id: "t1",
  key: "APP-1",
  number: 1,
  title: "Export PDF",
  sprintId,
  parent: null,
  subtasks,
});
const childDetail = {
  ...sub("t2", 2, "Write intro", false),
  parent: { id: "t1", key: "APP-1", title: "Export PDF" },
  subtasks: [],
};
const twoSubtasks = [sub("t2", 2, "Write intro", false), sub("t3", 3, "Add images", true)];

function grantHandlers(grants: Record<string, string>) {
  return [
    http.get("/api/me", () => HttpResponse.json(me)),
    http.get("/api/workspaces/w1/capabilities", () =>
      HttpResponse.json({ roleKey: "custom", grants }),
    ),
  ];
}

function setup(
  role: "admin" | "reader" | Record<string, string>,
  detail: object = parentDetail(twoSubtasks),
  extra: Parameters<typeof server.use> = [],
) {
  server.use(
    ...(typeof role === "string" ? capabilityHandlers(role) : grantHandlers(role)),
    http.get("/api/projects/p1", () => HttpResponse.json(project)),
    http.get("/api/projects/p1/backlog", () =>
      HttpResponse.json({ sprints: [], backlog: { tasks: [] }, closedSprints: [] }),
    ),
    http.get("/api/projects/p1/columns", () =>
      HttpResponse.json([
        { id: "c1", projectId: "p1", name: "To do", isDone: false, position: 0 },
        { id: "c2", projectId: "p1", name: "Done", isDone: true, position: 1 },
        { id: "c3", projectId: "p1", name: "Review", isDone: false, position: 2 },
        { id: "c4", projectId: "p1", name: "Archived", isDone: true, position: 3 },
      ]),
    ),
    http.get("/api/tasks/t1", () => HttpResponse.json(detail)),
    http.get("/api/tasks/t2", () => HttpResponse.json(childDetail)),
    http.get("/api/tasks/:id/comments", () => HttpResponse.json([])),
    http.get("/api/tasks/:id/activity", () => HttpResponse.json([])),
    http.get("/api/workspaces/w1/members", () => HttpResponse.json([])),
  );
  // A later `use` call wins over earlier handlers, so extras may override the defaults.
  server.use(...extra);
}

const quickAdd = () => screen.queryByRole("textbox", { name: en.subtasks.add });
const statusButton = () => screen.findByRole("button", { name: new RegExp(`^${en.task.status}`) });

describe("subtasks block", () => {
  it("shows the progress and one row per subtask with its state", async () => {
    setup("admin");
    await renderApp("/p/p1/backlog?taskId=t1");
    const block = await screen.findByRole("region", { name: en.subtasks.title });
    const bar = within(block).getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "1");
    expect(bar).toHaveAttribute("aria-valuemax", "2");
    expect(within(block).getByText("1/2")).toBeInTheDocument();
    const open = within(block).getByRole("button", { name: /Write intro/ });
    const done = within(block).getByRole("button", { name: /Add images/ });
    expect(open).toHaveTextContent("APP-2");
    expect(within(done).getByText(en.subtasks.done)).toBeInTheDocument();
    expect(within(open).queryByText(en.subtasks.done)).not.toBeInTheDocument();
  });

  it("shows no progress bar while there are no subtasks", async () => {
    setup("admin", parentDetail([]));
    await renderApp("/p/p1/backlog?taskId=t1");
    await screen.findByRole("region", { name: en.subtasks.title });
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("opens a subtask in the panel, which links back to its parent and has no subtasks block", async () => {
    setup("admin");
    const { router } = await renderApp("/p/p1/backlog?taskId=t1");
    await userEvent.click(await screen.findByRole("button", { name: /Write intro/ }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ taskId: "t2" }));
    expect(await screen.findByDisplayValue("Write intro")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: en.subtasks.title })).not.toBeInTheDocument();
    expect(quickAdd()).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: en.subtasks.openParent.replace("{{key}}", "APP-1") }),
    );
    await waitFor(() => expect(router.state.location.search).toMatchObject({ taskId: "t1" }));
    expect(await screen.findByDisplayValue("Export PDF")).toBeInTheDocument();
  });

  it("shows no parent link on a task that has no parent", async () => {
    setup("admin");
    await renderApp("/p/p1/backlog?taskId=t1");
    await screen.findByRole("region", { name: en.subtasks.title });
    expect(screen.queryByRole("button", { name: /^Open parent/ })).not.toBeInTheDocument();
  });

  it("adds a subtask from the quick-add field and shows it once saved", async () => {
    const bodies: unknown[] = [];
    let created = false;
    setup("admin", parentDetail(twoSubtasks), [
      http.get("/api/tasks/t1", () =>
        HttpResponse.json(
          parentDetail(created ? [...twoSubtasks, sub("t4", 4, "Review", false)] : twoSubtasks),
        ),
      ),
      http.post("/api/tasks/t1/subtasks", async ({ request }) => {
        bodies.push(await request.json());
        created = true;
        return HttpResponse.json(sub("t4", 4, "Review", false), { status: 201 });
      }),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    const field = await screen.findByRole("textbox", { name: en.subtasks.add });
    await userEvent.type(field, "  Review {Enter}");
    expect(await screen.findByRole("button", { name: /Review/ })).toBeInTheDocument();
    expect(bodies).toEqual([{ title: "Review" }]);
    expect(field).toHaveValue("");
    expect(
      within(screen.getByRole("region", { name: en.subtasks.title })).getByText("1/3"),
    ).toBeInTheDocument();
  });

  it("accepts a second subtask right after the first one", async () => {
    const bodies: unknown[] = [];
    setup("admin", parentDetail(twoSubtasks), [
      http.post("/api/tasks/t1/subtasks", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(sub("t4", 4, "x", false), { status: 201 });
      }),
      // The refetch that follows a creation is slow: the field must not wait for it.
      http.get("/api/tasks/t1", async () => {
        await delay(400);
        return HttpResponse.json(parentDetail(twoSubtasks));
      }),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    const field = await screen.findByRole("textbox", { name: en.subtasks.add });
    await userEvent.type(field, "First{Enter}");
    await waitFor(() => expect(field).toHaveValue(""));
    await userEvent.type(field, "Second{Enter}");
    await waitFor(() => expect(bodies).toEqual([{ title: "First" }, { title: "Second" }]));
  });

  it("sends nothing for a blank title", async () => {
    const bodies: unknown[] = [];
    setup("admin", parentDetail(twoSubtasks), [
      http.post("/api/tasks/t1/subtasks", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(sub("t4", 4, "x", false), { status: 201 });
      }),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    await userEvent.type(
      await screen.findByRole("textbox", { name: en.subtasks.add }),
      "   {Enter}",
    );
    expect(bodies).toEqual([]);
  });

  it("keeps the typed title and says so when the creation fails", async () => {
    setup("admin", parentDetail(twoSubtasks), [
      http.post("/api/tasks/t1/subtasks", () => HttpResponse.json({}, { status: 500 })),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    const field = await screen.findByRole("textbox", { name: en.subtasks.add });
    await userEvent.type(field, "Review{Enter}");
    expect(await screen.findByText(en.subtasks.addError)).toBeInTheDocument();
    expect(field).toHaveValue("Review");
  });

  it("offers quick-add to a reader never, to a member with task.create_backlog on a backlog parent", async () => {
    setup("reader");
    const first = await renderApp("/p/p1/backlog?taskId=t1");
    await screen.findByRole("region", { name: en.subtasks.title });
    expect(quickAdd()).not.toBeInTheDocument();
    first.unmount();
    setup({ "task.create_backlog": "all" });
    await renderApp("/p/p1/backlog?taskId=t1");
    expect(await screen.findByRole("textbox", { name: en.subtasks.add })).toBeInTheDocument();
  });

  it("needs task.create_backlog, not task.create_sprint, for a parent without sprint", async () => {
    setup({ "task.create_sprint": "all" });
    await renderApp("/p/p1/backlog?taskId=t1");
    await screen.findByRole("region", { name: en.subtasks.title });
    expect(quickAdd()).not.toBeInTheDocument();
  });

  it("needs task.create_sprint, not task.create_backlog, for a parent in a sprint", async () => {
    setup({ "task.create_backlog": "all" }, parentDetail(twoSubtasks, "s1"));
    const first = await renderApp("/p/p1/backlog?taskId=t1");
    await screen.findByRole("region", { name: en.subtasks.title });
    expect(quickAdd()).not.toBeInTheDocument();
    first.unmount();
    setup({ "task.create_sprint": "all" }, parentDetail(twoSubtasks, "s1"));
    await renderApp("/p/p1/backlog?taskId=t1");
    expect(await screen.findByRole("textbox", { name: en.subtasks.add })).toBeInTheDocument();
  });

  describe("done with open subtasks", () => {
    const moves: unknown[] = [];
    const moveHandler = http.post("/api/tasks/:id/move-board", async ({ request, params }) => {
      moves.push({ id: params.id, ...((await request.json()) as object) });
      return HttpResponse.json({});
    });

    it("warns when the status passes to a done column, and still moves the task", async () => {
      moves.length = 0;
      setup("admin", parentDetail(twoSubtasks), [moveHandler]);
      await renderApp("/p/p1/backlog?taskId=t1");
      await userEvent.click(await statusButton());
      await userEvent.click(await screen.findByRole("menuitemradio", { name: "Done" }));
      expect(
        await screen.findByText(en.subtasks.doneWarning_one.replace("{{count}}", "1")),
      ).toBeInTheDocument();
      await waitFor(() => expect(moves).toEqual([{ id: "t1", columnId: "c2" }]));
    });

    it("warns in French with the plural form", async () => {
      moves.length = 0;
      setup(
        "admin",
        parentDetail([sub("t2", 2, "A", false), sub("t3", 3, "B", false), sub("t4", 4, "C", true)]),
        [moveHandler],
      );
      await renderApp("/p/p1/backlog?taskId=t1", "fr-FR");
      await userEvent.click(
        await screen.findByRole("button", { name: new RegExp(`^${fr.task.status}`) }),
      );
      await userEvent.click(await screen.findByRole("menuitemradio", { name: "Done" }));
      expect(
        await screen.findByText(fr.subtasks.doneWarning_other.replace("{{count}}", "2")),
      ).toBeInTheDocument();
    });

    /** Changes the status through the dropdown, then waits for the refetch that follows the move. */
    async function changeStatus(detail: object, to: string) {
      moves.length = 0;
      let fetches = 0;
      setup("admin", detail, [
        moveHandler,
        http.get("/api/tasks/t1", () => {
          fetches += 1;
          return HttpResponse.json(detail);
        }),
      ]);
      await renderApp("/p/p1/backlog?taskId=t1");
      await userEvent.click(await statusButton());
      await userEvent.click(await screen.findByRole("menuitemradio", { name: to }));
      await waitFor(() => expect(fetches).toBe(2));
      expect(moves).toHaveLength(1);
    }
    /** Toasts render in order: once a sentinel shows, a warning that was due would be on screen. */
    const noWarning = async () => {
      toast("flush");
      await screen.findByText("flush");
      expect(screen.queryByText(/open subtask/)).not.toBeInTheDocument();
    };

    it("does not warn when every subtask is done", async () => {
      await changeStatus(parentDetail([sub("t3", 3, "Add images", true)]), "Done");
      await noWarning();
    });

    it("does not warn when the task leaves a done column", async () => {
      await changeStatus({ ...parentDetail(twoSubtasks), columnId: "c2" }, "To do");
      await noWarning();
    });

    it("does not warn when the task moves between columns that are not done", async () => {
      await changeStatus(parentDetail(twoSubtasks), "Review");
      expect(moves).toEqual([{ id: "t1", columnId: "c3" }]);
      await noWarning();
    });

    it("does not warn again when the task moves from a done column to another done one", async () => {
      await changeStatus({ ...parentDetail(twoSubtasks), columnId: "c2" }, "Archived");
      expect(moves).toEqual([{ id: "t1", columnId: "c4" }]);
      await noWarning();
    });
  });

  describe("deleting a parent", () => {
    const openDelete = async () => {
      await userEvent.click(await screen.findByRole("button", { name: en.task.more }));
      await userEvent.click(await screen.findByRole("menuitem", { name: en.task.delete }));
      return screen.findByRole("dialog");
    };

    it("tells how many subtasks go with it", async () => {
      setup("admin");
      await renderApp("/p/p1/backlog?taskId=t1");
      const dialog = await openDelete();
      expect(
        within(dialog).getByText(en.subtasks.deleteDescription_other.replace("{{count}}", "2")),
      ).toBeInTheDocument();
    });

    it("uses the singular for one subtask", async () => {
      setup("admin", parentDetail([sub("t2", 2, "Write intro", false)]));
      await renderApp("/p/p1/backlog?taskId=t1");
      const dialog = await openDelete();
      expect(
        within(dialog).getByText(en.subtasks.deleteDescription_one.replace("{{count}}", "1")),
      ).toBeInTheDocument();
    });

    it("keeps the plain confirmation when there are no subtasks", async () => {
      setup("admin", parentDetail([]));
      await renderApp("/p/p1/backlog?taskId=t1");
      const dialog = await openDelete();
      expect(within(dialog).getByText(en.task.deleteDescription)).toBeInTheDocument();
      expect(within(dialog).queryByText(/subtask/)).not.toBeInTheDocument();
    });
  });
});
