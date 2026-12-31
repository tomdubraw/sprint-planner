import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import en from "../../i18n/en-US.json";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";
import { base, listed, liveTask, refetchTask, setup } from "./task-panel-test-kit";

function caretAtEnd(box: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(box.lastElementChild ?? box);
  range.collapse(false);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(range);
}

const open = (name: string) => screen.findByRole("button", { name: new RegExp(`^${name}`) });

describe("task panel", () => {
  it("gives access to the notifications without closing the task", async () => {
    setup("admin", [
      http.get("/api/notifications", () => HttpResponse.json({ items: [], nextBefore: null })),
    ]);
    const { router } = await renderApp("/p/p1/backlog?taskId=t1");
    await screen.findByLabelText(en.task.title);
    // By role: the bell of the top bar, behind the panel, is hidden from it.
    await userEvent.click(screen.getByRole("button", { name: en.notifications.bell }));
    const list = await screen.findByRole("dialog", { name: en.notifications.title });
    expect(await within(list).findByText(en.notifications.empty)).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(list).not.toBeInTheDocument());
    expect(screen.getByLabelText(en.task.title)).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ taskId: "t1" });
  });

  it("does not count the unread notifications again for its own bell", async () => {
    setup("admin");
    let counts = 0;
    server.use(
      http.get("/api/notifications/unread-count", () => {
        counts += 1;
        return HttpResponse.json({ count: 2 });
      }),
    );
    const { router } = await renderApp("/p/p1/backlog");
    const name = en.notifications.bellUnread_other.replace("{{count}}", "2");
    await screen.findByRole("button", { name });
    await router.navigate({ to: ".", search: { taskId: "t1" } });
    const panel = within(await screen.findByRole("dialog", { name: en.task.panel }));
    expect(await panel.findByRole("button", { name })).toBeInTheDocument();
    // Long enough for a request sent on mount to arrive.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(counts).toBe(1);
  });

  it("has no bell while the task loads: its list would close once the task is there", async () => {
    setup("admin");
    server.use(http.get("/api/tasks/t1", () => new Promise<never>(() => {})));
    await renderApp("/p/p1/backlog?taskId=t1");
    const panel = within(await screen.findByRole("dialog", { name: en.task.panel }));
    expect(await panel.findByText(en.common.loading)).toBeInTheDocument();
    expect(panel.queryByRole("button", { name: en.notifications.bell })).not.toBeInTheDocument();
  });

  it("shows the labels property with the task's labels in the sidebar", async () => {
    setup(
      "admin",
      [
        http.get("/api/workspaces/w1/labels", () =>
          HttpResponse.json([
            { id: "l1", workspaceId: "w1", name: "Bug", color: "red" },
            { id: "l2", workspaceId: "w1", name: "UX", color: "blue" },
          ]),
        ),
      ],
      { ...base, labelIds: ["l2"] },
    );
    await renderApp("/p/p1/backlog?taskId=t1");
    const labels = await open(en.task.labels);
    await waitFor(() => expect(labels).toHaveTextContent("UX"));
    expect(labels).not.toHaveTextContent("Bug");
  });

  it("shows the comments under the description, and the history on its tab", async () => {
    setup("admin");
    await renderApp("/p/p1/backlog?taskId=t1");
    expect(await screen.findByRole("textbox", { name: en.comments.add })).toBeVisible();
    const comments = screen.getByRole("tab", { name: en.taskTabs.comments });
    expect(comments).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("tab", { name: en.taskTabs.history }));
    expect(await screen.findByText("Marie created this task")).toBeInTheDocument();
    // Hidden, not unmounted: a draft must survive the tab switch.
    expect(screen.getByRole("textbox", { name: en.comments.add, hidden: true })).not.toBeVisible();
  });

  it("keeps a comment draft when switching to the history and back", async () => {
    setup("admin");
    await renderApp("/p/p1/backlog?taskId=t1");
    await userEvent.type(await screen.findByRole("textbox", { name: en.comments.add }), "Draft");
    await userEvent.click(screen.getByRole("tab", { name: en.taskTabs.history }));
    await screen.findByText("Marie created this task");
    await userEvent.click(screen.getByRole("tab", { name: en.taskTabs.comments }));
    const box = await screen.findByRole("textbox", { name: en.comments.add });
    expect(box).toBeVisible();
    expect(box).toHaveTextContent("Draft");
  });

  it("refreshes the history, not the comments, after a field edit", async () => {
    let comments = 0;
    let activity = 0;
    setup("admin", [http.patch("/api/tasks/t1", () => HttpResponse.json(base))]);
    // Registered after `setup`, so they take precedence over its defaults.
    server.use(
      http.get("/api/tasks/t1/comments", () => {
        comments += 1;
        return HttpResponse.json([]);
      }),
      http.get("/api/tasks/t1/activity", () => {
        activity += 1;
        return HttpResponse.json([]);
      }),
    );
    await renderApp("/p/p1/backlog?taskId=t1");
    await screen.findByRole("textbox", { name: en.comments.add });
    await userEvent.click(screen.getByRole("tab", { name: en.taskTabs.history }));
    await waitFor(() => expect(activity).toBe(1));
    const title = await screen.findByLabelText(en.task.title);
    await userEvent.clear(title);
    await userEvent.type(title, "Export CSV");
    await userEvent.tab();
    await waitFor(() => expect(activity).toBe(2));
    expect(comments).toBe(1);
  });

  it("Escape leaves the comment box first and only then closes the panel", async () => {
    setup("admin");
    await renderApp("/p/p1/backlog?taskId=t1");
    const box = await screen.findByRole("textbox", { name: en.comments.add });
    await userEvent.click(box);
    expect(box).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(box).not.toHaveFocus();
    expect(screen.getByLabelText(en.task.title)).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByLabelText(en.task.title)).toBeNull());
  });

  it("Escape in a comment being edited cancels the edit without closing the panel", async () => {
    setup("admin");
    server.use(
      http.get("/api/tasks/t1/comments", () =>
        HttpResponse.json([
          {
            id: "c1",
            taskId: "t1",
            authorId: "u1",
            body: "Mine",
            createdAt: "2026-12-01T00:00:00.000Z",
            editedAt: null,
          },
        ]),
      ),
    );
    await renderApp("/p/p1/backlog?taskId=t1");
    await userEvent.click(await screen.findByRole("button", { name: en.comments.edit }));
    await screen.findByRole("textbox", { name: en.comments.editLabel });
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: en.comments.editLabel })).toBeNull(),
    );
    expect(screen.getByLabelText(en.task.title)).toBeInTheDocument();
  });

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

  it("saves the description as Markdown when the field loses focus", async () => {
    const bodies: unknown[] = [];
    setup("admin", [
      http.patch("/api/tasks/t1", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(base);
      }),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    const description = await screen.findByRole("textbox", { name: en.task.description });
    await userEvent.type(description, "Ship it");
    // The comment box has its own toolbar; the description's comes first.
    const [descriptionBold] = await screen.findAllByRole("button", { name: en.richText.bold });
    await userEvent.click(descriptionBold as HTMLElement);
    expect(bodies).toEqual([]);
    await userEvent.click(screen.getByLabelText(en.task.title));
    await waitFor(() =>
      expect(bodies).toEqual([{ description: "Ship it", descriptionVersion: 1 }]),
    );
  });

  it("saves the description when an upload finishes into an editor without focus", async () => {
    const bodies: unknown[] = [];
    const stored: unknown[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    setup("admin", [
      http.patch("/api/tasks/t1", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(base);
      }),
      http.get("/api/tasks/t1/attachments", () => HttpResponse.json(stored)),
      http.post("/api/tasks/t1/attachments", async () => {
        await gate;
        const created = {
          id: "abc123",
          taskId: "t1",
          source: "description",
          uploaderId: "u1",
          filename: "capture.png",
          kind: "image",
          mimeType: "image/png",
          size: 10,
          createdAt: "2026-12-04T10:00:00.000Z",
          canDelete: true,
        };
        stored.push(created);
        return HttpResponse.json(created, { status: 201 });
      }),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    const description = await screen.findByRole("textbox", { name: en.task.description });
    // Uploads are offered once the grants have loaded.
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: en.richText.bold })).toBeTruthy(),
    );
    const file = new File(["x"], "capture.png", { type: "image/png" });
    await userEvent.click(description);
    fireEvent.paste(description, {
      clipboardData: { files: [file], types: ["Files"], getData: () => "" },
    });
    // The user moves on before the upload ends: the editor has lost the focus.
    await userEvent.click(screen.getByLabelText(en.task.title));
    expect(bodies).toEqual([]);
    release();
    await waitFor(() =>
      expect(bodies).toEqual([
        { description: "![capture.png](/api/attachments/abc123)", descriptionVersion: 1 },
      ]),
    );
    // Giving the focus and taking it back changes nothing more: the text was already saved.
    await userEvent.click(description);
    await userEvent.click(screen.getByLabelText(en.task.title));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(bodies).toHaveLength(1);
  });

  it("clears the description with null", async () => {
    const bodies: unknown[] = [];
    const detail = { ...base, description: "gone" };
    setup(
      "admin",
      [
        http.patch("/api/tasks/t1", async ({ request }) => {
          bodies.push(await request.json());
          return HttpResponse.json(base);
        }),
      ],
      detail,
    );
    await renderApp("/p/p1/backlog?taskId=t1");
    const description = await screen.findByRole("textbox", { name: en.task.description });
    await userEvent.click(description);
    await userEvent.keyboard("{Control>}a{/Control}{Backspace}");
    await userEvent.click(screen.getByLabelText(en.task.title));
    await waitFor(() => expect(bodies).toEqual([{ description: null, descriptionVersion: 1 }]));
  });

  it("does not save a description that was only normalised by the editor", async () => {
    let patched = 0;
    const detail = { ...base, description: "* a\n* b\n\n__strong__ and *em*\n\n***" };
    setup(
      "admin",
      [
        http.patch("/api/tasks/t1", () => {
          patched += 1;
          return HttpResponse.json(base);
        }),
      ],
      detail,
    );
    await renderApp("/p/p1/backlog?taskId=t1");
    const description = await screen.findByRole("textbox", { name: en.task.description });
    expect(description).toHaveTextContent("strong and em");
    await userEvent.click(description);
    expect(description).toHaveFocus();
    await userEvent.click(screen.getByLabelText(en.task.title));
    expect(description).not.toHaveFocus();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(patched).toBe(0);
  });

  it("cancels the description edit on Escape without closing the panel or saving", async () => {
    let saved = false;
    const detail = { ...base, description: "Original" };
    setup(
      "admin",
      [
        http.patch("/api/tasks/t1", () => {
          saved = true;
          return HttpResponse.json(base);
        }),
      ],
      detail,
    );
    const { router } = await renderApp("/p/p1/backlog?taskId=t1");
    const description = await screen.findByRole("textbox", { name: en.task.description });
    await userEvent.click(description);
    caretAtEnd(description);
    await userEvent.keyboard(" draft");
    expect(description).toHaveTextContent("Original draft");
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: en.task.description })).toHaveTextContent(
        /^Original$/,
      ),
    );
    await userEvent.click(screen.getByLabelText(en.task.title));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(saved).toBe(false);
    expect(router.state.location.search).toMatchObject({ taskId: "t1" });
  });

  it("saves the description on Ctrl+Enter once", async () => {
    const bodies: unknown[] = [];
    setup("admin", [
      http.patch("/api/tasks/t1", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(base);
      }),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    await userEvent.type(await screen.findByRole("textbox", { name: en.task.description }), "Done");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(bodies).toHaveLength(1));
    await userEvent.click(screen.getByLabelText(en.task.title));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(bodies).toEqual([{ description: "Done", descriptionVersion: 1 }]);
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
      http.get("/api/tasks/t1", () =>
        HttpResponse.json({
          ...base,
          parent: null,
          subtasks: [],
          relations: [],
          dueDate: "2026-12-10",
        }),
      ),
    );
    await renderApp("/p/p1/backlog?taskId=t1");
    expect(await open(en.task.startDate)).toHaveTextContent(en.task.noDate);
    await userEvent.click(await open(en.task.dueDate));
    await userEvent.click(await screen.findByRole("button", { name: /December 20th, 2026/ }));
    await waitFor(() => expect(bodies).toEqual([{ dueDate: "2026-12-20" }]));
    await userEvent.click(await screen.findByRole("button", { name: /Clear date/ }));
    await waitFor(() => expect(bodies).toEqual([{ dueDate: "2026-12-20" }, { dueDate: null }]));
  });

  it("shows one property per custom field, in order, and saves an edit", async () => {
    const puts: unknown[] = [];
    setup(
      "admin",
      [
        http.get("/api/projects/p1/fields", () =>
          HttpResponse.json([
            {
              id: "f1",
              projectId: "p1",
              name: "Estimate",
              type: "number",
              position: 0,
              required: false,
              options: [],
            },
            {
              id: "f2",
              projectId: "p1",
              name: "Team",
              type: "select",
              position: 1,
              required: false,
              options: [{ id: "o1", label: "Front" }],
            },
          ]),
        ),
        http.put("/api/tasks/t1/fields/f1", async ({ request }) => {
          const body = await request.json();
          puts.push(body);
          return HttpResponse.json(body);
        }),
      ],
      { ...base, fieldValues: { f1: 5, f2: "o1" } },
    );
    await renderApp("/p/p1/backlog?taskId=t1");
    const estimate = await screen.findByRole("textbox", { name: "Estimate" });
    expect(estimate).toHaveValue("5");
    expect(screen.getByRole("button", { name: /^Team/ })).toHaveTextContent("Front");
    // In the order the API lists them (by position): Estimate before Team.
    expect(
      estimate.compareDocumentPosition(screen.getByRole("button", { name: /^Team/ })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await userEvent.clear(estimate);
    await userEvent.type(estimate, "8{Enter}");
    await waitFor(() => expect(puts).toEqual([{ value: 8 }]));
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

  const withDisabledMember = http.get("/api/workspaces/w1/members", () =>
    HttpResponse.json([
      { userId: "u9", name: "Marie", image: null, roleKey: "editor", projectAccess: "all" },
      {
        userId: "u7",
        name: "Gaby",
        image: null,
        roleKey: "editor",
        projectAccess: "all",
        disabled: true,
      },
    ]),
  );

  it("does not offer a disabled member as an assignee", async () => {
    setup("admin");
    server.use(withDisabledMember);
    await renderApp("/p/p1/backlog?taskId=t1");
    await userEvent.click(await open(en.task.assignee));
    expect(await screen.findByRole("menuitemradio", { name: "Marie" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitemradio", { name: /Gaby/ })).not.toBeInTheDocument();
  });

  it("keeps a disabled assignee, marked as disabled, in the assignee property", async () => {
    setup("admin", [], { ...base, assigneeId: "u7" });
    server.use(withDisabledMember);
    await renderApp("/p/p1/backlog?taskId=t1");
    const assignee = await open(en.task.assignee);
    await waitFor(() => expect(assignee).toHaveTextContent(`Gaby (${en.account.disabled})`));
  });

  it("unassigns through the dropdown", async () => {
    const bodies: unknown[] = [];
    setup("admin", [
      http.patch("/api/tasks/t1", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(base);
      }),
    ]);
    server.use(
      http.get("/api/tasks/t1", () =>
        HttpResponse.json({ ...base, parent: null, subtasks: [], relations: [], assigneeId: "u9" }),
      ),
    );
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

  it("explains that subtasks of other members block the deletion", async () => {
    setup("admin", [
      http.delete("/api/tasks/t1", () =>
        HttpResponse.json(
          {
            error: {
              code: "FORBIDDEN",
              message: "Subtasks of other members prevent deleting this task",
            },
          },
          { status: 403 },
        ),
      ),
    ]);
    await renderApp("/p/p1/backlog?taskId=t1");
    await userEvent.click(await screen.findByRole("button", { name: en.task.more }));
    await userEvent.click(await screen.findByRole("menuitem", { name: en.task.delete }));
    await userEvent.click(await screen.findByRole("button", { name: en.task.deleteConfirm }));
    expect(await screen.findByText(en.task.deleteBlockedBySubtasks)).toBeInTheDocument();
    expect(screen.queryByText(en.task.deleteError)).not.toBeInTheDocument();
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
        return HttpResponse.json({ sprints: [], backlog: { tasks: [listed] }, closedSprints: [] });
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

  it("shows the rendered description without any editing control to a reader", async () => {
    setup("reader", [], { ...base, description: "**Bold** <img src=x onerror=alert(1)>" });
    await renderApp("/p/p1/backlog?taskId=t1");
    const region = await screen.findByRole("region", { name: en.task.description });
    expect(await within(region).findByText("Bold")).toBeInTheDocument();
    expect(region.querySelector("strong")).not.toBeNull();
    expect(region.querySelector("img")).toBeNull();
    expect(region.querySelector("[contenteditable=true]")).toBeNull();
    expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: en.task.description })).not.toBeInTheDocument();
  });

  it("disables every field and hides the menu for a reader", async () => {
    setup("reader");
    await renderApp("/p/p1/backlog?taskId=t1");
    expect(await screen.findByLabelText(en.task.title)).toBeDisabled();
    for (const label of [en.task.status, en.task.priorityLabel, en.task.assignee])
      expect(await open(label)).toBeDisabled();
    expect(await open(en.task.startDate)).toBeDisabled();
    expect(await open(en.task.dueDate)).toBeDisabled();
    expect(screen.queryByRole("button", { name: en.task.more })).not.toBeInTheDocument();
  });
});

describe("title drafts", () => {
  async function openTitle() {
    const task = liveTask(base);
    setup("admin");
    server.use(...task.handlers);
    const view = await renderApp("/p/p1/backlog?taskId=t1");
    const title = await screen.findByLabelText(en.task.title);
    await waitFor(() => expect(title).toHaveValue("Export PDF"));
    return { ...view, task, title };
  }

  it("follows a remote title while untouched, and leaving the field writes nothing", async () => {
    const { task, queryClient, title } = await openTitle();
    task.change({ title: "Remote title" });
    await refetchTask(queryClient);
    await waitFor(() => expect(title).toHaveValue("Remote title"));
    await userEvent.click(title);
    await userEvent.tab();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(task.bodies).toEqual([]);
  });

  it("keeps the typed title through a remote change and saves it on blur", async () => {
    const { task, queryClient, title } = await openTitle();
    await userEvent.click(title);
    await userEvent.type(title, " v2");
    task.change({ title: "Remote title" });
    await refetchTask(queryClient);
    expect(title).toHaveValue("Export PDF v2");
    await userEvent.tab();
    await waitFor(() => expect(task.bodies).toEqual([{ title: "Export PDF v2" }]));
    await waitFor(() => expect(title).toHaveValue("Export PDF v2"));
  });

  it("shows a remote title that arrives right after its own save, and then writes nothing", async () => {
    const { task, queryClient, title } = await openTitle();
    await userEvent.click(title);
    await userEvent.type(title, " v2");
    await userEvent.tab();
    await waitFor(() => expect(task.bodies).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 60));
    task.change({ title: "Remote title" });
    await refetchTask(queryClient);
    await waitFor(() => expect(title).toHaveValue("Remote title"));
    await userEvent.click(title);
    await userEvent.tab();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(task.bodies).toHaveLength(1);
  });
});
