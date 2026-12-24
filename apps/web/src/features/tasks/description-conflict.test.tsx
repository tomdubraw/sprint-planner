import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterEach, describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import { me } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";
import { base, liveTask, refetchTask, setup } from "./task-panel-test-kit";
import { forgetKeptDescriptions } from "./use-description-draft";

function caretAtEnd(box: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(box.lastElementChild ?? box);
  range.collapse(false);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(range);
}

/** The panel open on a task whose description is "Original" (version 1). */
async function openPanel(extra: Parameters<typeof server.use> = [], user = me) {
  const task = liveTask({ ...base, description: "Original" });
  setup("admin", [...extra, http.get("/api/tasks/t1/attachments", () => HttpResponse.json([]))], {
    ...base,
    description: "Original",
  });
  server.use(
    ...task.handlers,
    http.get("/api/me", () => HttpResponse.json(user)),
  );
  const view = await renderApp("/p/p1/backlog?taskId=t1");
  const description = await screen.findByRole(
    "textbox",
    { name: en.task.description },
    // The editor chunk loads with the first test.
    { timeout: 5000 },
  );
  await waitFor(() => expect(description).toHaveTextContent("Original"));
  return { ...view, task, description };
}

async function typeAtEnd(box: HTMLElement, text: string) {
  await userEvent.click(box);
  caretAtEnd(box);
  await userEvent.keyboard(text);
}

const image = {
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

/** The panel open, with an upload of `capture.png` held until `release` is called; `paste` starts it. */
async function openWithUpload() {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const stored: unknown[] = [];
  const ctx = await openPanel([
    http.get("/api/tasks/t1/attachments", () => HttpResponse.json(stored)),
    http.post("/api/tasks/t1/attachments", async () => {
      await gate;
      stored.push(image);
      return HttpResponse.json(image, { status: 201 });
    }),
  ]);
  await waitFor(() =>
    expect(screen.getAllByRole("button", { name: en.richText.bold })).toBeTruthy(),
  );
  const paste = async () => {
    await userEvent.click(ctx.description);
    fireEvent.paste(ctx.description, {
      clipboardData: {
        files: [new File(["x"], "capture.png", { type: "image/png" })],
        types: ["Files"],
        getData: () => "",
      },
    });
  };
  return { ...ctx, release, paste };
}

/** Types ` mine` after the original text, someone else having changed it meanwhile. */
async function typeThenRemoteChange() {
  const ctx = await openPanel();
  await userEvent.click(ctx.description);
  caretAtEnd(ctx.description);
  await userEvent.keyboard(" mine");
  ctx.task.change({ description: "Theirs" });
  await refetchTask(ctx.queryClient);
  return ctx;
}

// Unmounting a panel that still has a conflict stores its text: forget it after the unmount.
afterEach(() => {
  cleanup();
  forgetKeptDescriptions();
});

const leaveField = () => userEvent.click(screen.getByLabelText(en.task.title));
const quiet = () => new Promise((resolve) => setTimeout(resolve, 60));

describe("description drafts", () => {
  it("follows a remote change while untouched, and leaving the field writes nothing", async () => {
    const { task, queryClient } = await openPanel();
    task.change({ description: "Theirs" });
    await refetchTask(queryClient);
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: en.task.description })).toHaveTextContent(
        /^Theirs$/,
      ),
    );
    await userEvent.click(screen.getByRole("textbox", { name: en.task.description }));
    await leaveField();
    await quiet();
    expect(task.bodies).toEqual([]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("follows several remote changes in a row without taking the focus", async () => {
    const { task, queryClient } = await openPanel();
    await userEvent.click(screen.getByLabelText(en.task.title));
    for (const text of ["Theirs", "Third"]) {
      task.change({ description: text });
      await refetchTask(queryClient);
      await waitFor(() =>
        expect(screen.getByRole("textbox", { name: en.task.description })).toHaveTextContent(
          new RegExp(`^${text}$`),
        ),
      );
    }
    expect(screen.getByLabelText(en.task.title)).toHaveFocus();
  });

  it("follows a remote change after an edit that came back to the original text", async () => {
    const { task, queryClient, description } = await openPanel();
    await userEvent.click(description);
    caretAtEnd(description);
    await userEvent.keyboard(" x");
    await userEvent.keyboard("{Control>}a{/Control}Original");
    task.change({ description: "Theirs" });
    await refetchTask(queryClient);
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: en.task.description })).toHaveTextContent(
        /^Theirs$/,
      ),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("raises no conflict for its own save, even when typing went on during the save", async () => {
    const { task, queryClient, description } = await openPanel();
    await userEvent.click(description);
    caretAtEnd(description);
    await userEvent.keyboard(" a");
    const release = task.hold();
    await leaveField();
    await waitFor(() => expect(task.bodies).toHaveLength(1));
    expect(task.bodies[0]).toEqual({ description: "Original a", descriptionVersion: 1 });
    await userEvent.click(description);
    caretAtEnd(description);
    await userEvent.keyboard("b");
    // The refetch lands before the answer to the PATCH.
    await refetchTask(queryClient);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    release();
    await quiet();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(description).toHaveTextContent("Original ab");
    await leaveField();
    await waitFor(() => expect(task.bodies).toHaveLength(2));
    expect(task.bodies[1]).toEqual({ description: "Original ab", descriptionVersion: 2 });
  });

  it("saves a second blur made during a save once the first one is done", async () => {
    const { task, description } = await openPanel();
    await userEvent.click(description);
    caretAtEnd(description);
    await userEvent.keyboard(" a");
    const release = task.hold();
    await leaveField();
    await waitFor(() => expect(task.bodies).toHaveLength(1));
    await userEvent.click(description);
    caretAtEnd(description);
    await userEvent.keyboard("b");
    await leaveField();
    expect(task.bodies).toHaveLength(1);
    release();
    const releaseSecond = task.hold();
    await waitFor(() => expect(task.bodies).toHaveLength(2));
    expect(task.bodies[1]).toEqual({ description: "Original ab", descriptionVersion: 2 });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // Typing during that second save, without leaving the field, is not saved on its own.
    await typeAtEnd(description, "c");
    releaseSecond();
    await quiet();
    expect(task.bodies).toHaveLength(2);
    await leaveField();
    await waitFor(() => expect(task.bodies).toHaveLength(3));
    expect(task.bodies[2]).toEqual({ description: "Original abc", descriptionVersion: 3 });
  });

  it("leaves typing alone after a failed save too, until the field is left", async () => {
    const { task, description } = await openPanel();
    server.use(http.patch("/api/tasks/t1", () => HttpResponse.error()));
    await typeAtEnd(description, " a");
    await leaveField();
    expect(await screen.findByText(en.task.saveError)).toBeInTheDocument();
    server.use(...task.handlers);
    const release = task.hold();
    await typeAtEnd(description, "b");
    await leaveField();
    await waitFor(() => expect(task.bodies).toHaveLength(1));
    await typeAtEnd(description, "c");
    release();
    await quiet();
    expect(task.bodies).toHaveLength(1);
  });

  it("shows the recent version beside the typed text when a refetch brings another one", async () => {
    const { task, description } = await typeThenRemoteChange();
    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent(en.task.conflictTitle);
    const recent = screen.getByRole("region", { name: en.task.conflictRecent });
    await waitFor(() => expect(recent).toHaveTextContent("Theirs"));
    expect(within(recent).queryByRole("textbox")).not.toBeInTheDocument();
    expect(description).toHaveTextContent("Original mine");
    // The notice does not take the focus from the editor.
    expect(description).toHaveFocus();
    await leaveField();
    await quiet();
    expect(task.bodies).toEqual([]);
  });

  it("shows the notice, once the recent version is known, after a 409", async () => {
    const { task, description } = await openPanel();
    // Someone else saved; this client has not heard of it yet.
    task.change({ description: "Theirs" });
    await userEvent.click(description);
    caretAtEnd(description);
    await userEvent.keyboard(" mine");
    await leaveField();
    await waitFor(() => expect(task.bodies).toHaveLength(1));
    expect(await screen.findByRole("alert")).toHaveTextContent(en.task.conflictTitle);
    await waitFor(() =>
      expect(screen.getByRole("region", { name: en.task.conflictRecent })).toHaveTextContent(
        "Theirs",
      ),
    );
    expect(description).toHaveTextContent("Original mine");
    expect(screen.queryByText(en.task.saveError)).not.toBeInTheDocument();
    await userEvent.click(description);
    await leaveField();
    await quiet();
    expect(task.bodies).toHaveLength(1);
  });

  it("saves the typed text with the latest version on the first action", async () => {
    const { task } = await typeThenRemoteChange();
    await userEvent.click(await screen.findByRole("button", { name: en.task.conflictKeepMine }));
    await waitFor(() =>
      expect(task.bodies).toEqual([{ description: "Original mine", descriptionVersion: 2 }]),
    );
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(task.state.description).toBe("Original mine");
    expect(screen.getByRole("textbox", { name: en.task.description })).toHaveTextContent(
      "Original mine",
    );
    expect(screen.getByRole("textbox", { name: en.task.description })).toHaveFocus();
  });

  it("shows the newer text when the first action meets yet another change", async () => {
    const { task, queryClient } = await typeThenRemoteChange();
    // A third version exists, not yet known to the client.
    task.change({ description: "Even newer" });
    await userEvent.click(await screen.findByRole("button", { name: en.task.conflictKeepMine }));
    await waitFor(() =>
      expect(screen.getByRole("region", { name: en.task.conflictRecent })).toHaveTextContent(
        "Even newer",
      ),
    );
    expect(task.state.description).toBe("Even newer");
    expect(screen.getByRole("textbox", { name: en.task.description })).toHaveTextContent(
      "Original mine",
    );
    expect(queryClient.isFetching()).toBe(0);
  });

  it("drops the typed text on the second action and shows the recent one", async () => {
    const { task } = await typeThenRemoteChange();
    await userEvent.click(await screen.findByRole("button", { name: en.task.conflictTakeRecent }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    const description = screen.getByRole("textbox", { name: en.task.description });
    expect(description).toHaveTextContent(/^Theirs$/);
    await waitFor(() => expect(description).toHaveFocus());
    await leaveField();
    await quiet();
    expect(task.bodies).toEqual([]);
  });

  it("raises no conflict when the remote text is the typed one", async () => {
    const { task, queryClient, description } = await openPanel();
    await userEvent.click(description);
    caretAtEnd(description);
    await userEvent.keyboard(" same");
    task.change({ description: "Original same" });
    await refetchTask(queryClient);
    await quiet();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await leaveField();
    await quiet();
    expect(task.bodies).toEqual([]);
  });

  it("cancels on Escape: the draft is dropped and the current text shown", async () => {
    const { task } = await typeThenRemoteChange();
    await screen.findByRole("alert");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(screen.getByRole("textbox", { name: en.task.description })).toHaveTextContent(
      /^Theirs$/,
    );
    expect(task.bodies).toEqual([]);
  });

  it("keeps a file that is still uploading: the editor is not remounted by a remote change", async () => {
    const { task, queryClient, description, release, paste } = await openWithUpload();
    await paste();
    await leaveField();
    task.change({ description: "Theirs" });
    await refetchTask(queryClient);
    await quiet();
    // Same editor: the upload would have been lost by a remount.
    expect(screen.getByRole("textbox", { name: en.task.description })).toBe(description);
    release();
    // The image lands in the user's text: it conflicts with the recent version, nothing is saved.
    expect(await screen.findByRole("alert")).toHaveTextContent(en.task.conflictTitle);
    expect(description.querySelector("img")).not.toBeNull();
    await quiet();
    expect(task.bodies).toEqual([]);
  });

  it("saves a file that lands in the description after the field was left", async () => {
    const { task, description, release, paste } = await openWithUpload();
    await paste();
    await leaveField();
    release();
    await waitFor(() => expect(task.bodies).toHaveLength(1));
    expect(task.bodies[0]?.descriptionVersion).toBe(1);
    expect(task.bodies[0]?.description).toContain("abc123");
    expect(description.querySelector("img")).not.toBeNull();
  });

  it("Escape does not drop a file that is still uploading", async () => {
    const { description, release, paste } = await openWithUpload();
    await paste();
    await userEvent.keyboard("{Escape}");
    await quiet();
    expect(screen.getByRole("textbox", { name: en.task.description })).toBe(description);
    release();
    await waitFor(() => expect(description.querySelector("img")).not.toBeNull());
  });

  it("raises no notice when its own save is replaced by someone else's and nothing was typed since", async () => {
    const { task, description } = await openPanel();
    // The save answers v2 while the server already holds another text at v3.
    server.use(
      http.patch("/api/tasks/t1", async ({ request }) => {
        task.bodies.push((await request.json()) as Record<string, unknown>);
        Object.assign(task.state, { description: "Third", descriptionVersion: 3 });
        return HttpResponse.json({
          parent: null,
          subtasks: [],
          relations: [],
          ...task.state,
          description: "Original a",
          descriptionVersion: 2,
        });
      }),
    );
    await userEvent.click(description);
    caretAtEnd(description);
    await userEvent.keyboard(" a");
    await leaveField();
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: en.task.description })).toHaveTextContent(
        /^Third$/,
      ),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("still warns when text typed during that save meets the other version", async () => {
    const { task, queryClient, description } = await openPanel();
    const release = task.hold();
    await userEvent.click(description);
    caretAtEnd(description);
    await userEvent.keyboard(" a");
    await leaveField();
    await waitFor(() => expect(task.bodies).toHaveLength(1));
    await userEvent.click(description);
    caretAtEnd(description);
    await userEvent.keyboard("b");
    release();
    await waitFor(() => expect(task.state.descriptionVersion).toBe(2));
    task.change({ description: "Third" });
    await refetchTask(queryClient);
    expect(await screen.findByRole("alert")).toHaveTextContent(en.task.conflictTitle);
    expect(description).toHaveTextContent("Original ab");
  });

  it("raises no conflict when another text arrives while its own save is in flight, and warns once that save is refused", async () => {
    const { task, queryClient, description } = await openPanel();
    const release = task.hold();
    await typeAtEnd(description, " a");
    await leaveField();
    await waitFor(() => expect(task.bodies).toHaveLength(1));
    task.change({ description: "Theirs" });
    await refetchTask(queryClient);
    await quiet();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    release();
    expect(await screen.findByRole("alert")).toHaveTextContent(en.task.conflictTitle);
  });

  it("raises no conflict when the text arriving during its own save is that save's text", async () => {
    const { task, queryClient, description } = await openPanel();
    const release = task.hold();
    await typeAtEnd(description, " a");
    await leaveField();
    await waitFor(() => expect(task.bodies).toHaveLength(1));
    await typeAtEnd(description, "b");
    task.change({ description: "Original a" });
    await refetchTask(queryClient);
    await quiet();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    release();
    await quiet();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await leaveField();
    await waitFor(() => expect(task.bodies).toHaveLength(2));
    expect(task.bodies[1]).toEqual({ description: "Original ab", descriptionVersion: 2 });
  });

  it("raises no conflict when the text arriving during a save is what was typed since", async () => {
    const { task, queryClient, description } = await openPanel();
    const release = task.hold();
    await typeAtEnd(description, " a");
    await leaveField();
    await waitFor(() => expect(task.bodies).toHaveLength(1));
    await typeAtEnd(description, "b");
    task.change({ description: "Original ab" });
    await refetchTask(queryClient);
    await quiet();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    release();
    await quiet();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(en.task.saveError)).not.toBeInTheDocument();
    expect(description).toHaveTextContent("Original ab");
    expect(task.bodies).toHaveLength(1);
  });

  it("keeps the text without any notice when a save fails while the panel is open", async () => {
    const { description } = await openPanel();
    server.use(http.patch("/api/tasks/t1", () => new HttpResponse(null, { status: 500 })));
    await typeAtEnd(description, " mine");
    await leaveField();
    expect(await screen.findByText(en.task.saveError)).toBeInTheDocument();
    await quiet();
    expect(screen.queryByText(en.task.conflictKept)).not.toBeInTheDocument();
    expect(description).toHaveTextContent("Original mine");
  });

  it("saves the text typed back to the original during a save, after that save", async () => {
    const { task, description } = await openPanel();
    const release = task.hold();
    await userEvent.click(description);
    caretAtEnd(description);
    await userEvent.keyboard(" a");
    await leaveField();
    await waitFor(() => expect(task.bodies).toHaveLength(1));
    await userEvent.click(description);
    await userEvent.keyboard("{Control>}a{/Control}Original");
    await leaveField();
    release();
    await waitFor(() => expect(task.bodies).toHaveLength(2));
    expect(task.bodies[1]).toEqual({ description: "Original", descriptionVersion: 2 });
    await waitFor(() => expect(task.state.description).toBe("Original"));
  });

  it("shows the save error and loses nothing when a 409 brings no newer version", async () => {
    const { task, description } = await openPanel();
    server.use(
      http.patch("/api/tasks/t1", async ({ request }) => {
        task.bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(
          { error: { code: "CONFLICT", message: "Description was modified" } },
          { status: 409 },
        );
      }),
    );
    await userEvent.click(description);
    caretAtEnd(description);
    await userEvent.keyboard(" mine");
    await leaveField();
    expect(await screen.findByText(en.task.saveError)).toBeInTheDocument();
    expect(description).toHaveTextContent("Original mine");
  });

  it("disables the actions while its own save is in flight", async () => {
    const { task, queryClient, description } = await openPanel();
    const release = task.hold();
    await userEvent.click(description);
    caretAtEnd(description);
    await userEvent.keyboard(" a");
    await leaveField();
    await waitFor(() => expect(task.bodies).toHaveLength(1));
    await userEvent.click(description);
    caretAtEnd(description);
    await userEvent.keyboard("b");
    task.change({ description: "Third" });
    task.change({ description: "Fourth" });
    await refetchTask(queryClient);
    const keep = await screen.findByRole("button", { name: en.task.conflictKeepMine });
    expect(keep).toBeDisabled();
    release();
    // Let the save end before the test unmounts.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: en.task.conflictKeepMine })).toBeEnabled(),
    );
  });

  it("keeps the focus in the editor when typing goes back to the original during a conflict", async () => {
    const { description } = await typeThenRemoteChange();
    await screen.findByRole("alert");
    await userEvent.keyboard("{Control>}a{/Control}Original");
    expect(screen.getByRole("textbox", { name: en.task.description })).toBe(description);
    expect(description).toHaveFocus();
    expect(description).toHaveTextContent(/^Original$/);
  });

  it("makes the recent version reachable by keyboard, and says when it is empty", async () => {
    const { task, queryClient, description } = await openPanel();
    await userEvent.click(description);
    caretAtEnd(description);
    await userEvent.keyboard(" mine");
    task.change({ description: "" });
    await refetchTask(queryClient);
    const recent = await screen.findByRole("region", { name: en.task.conflictRecent });
    expect(recent).toHaveAttribute("tabindex", "0");
    expect(recent).toHaveTextContent(en.task.conflictEmpty);
  });
});

describe("description conflict across panels", () => {
  const closePanel = () => userEvent.click(screen.getByRole("button", { name: en.task.close }));
  const reopen = async () =>
    userEvent.click(await screen.findByRole("button", { name: /Export PDF/ }));

  it("keeps the text when the panel is closed, warns, and restores both when reopened", async () => {
    await typeThenRemoteChange();
    await screen.findByRole("alert");
    await closePanel();
    expect(await screen.findByText(en.task.conflictKept)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    await reopen();
    expect(await screen.findByRole("alert")).toHaveTextContent(en.task.conflictTitle);
    expect(screen.getByRole("textbox", { name: en.task.description })).toHaveTextContent(
      "Original mine",
    );
    await waitFor(() =>
      expect(screen.getByRole("region", { name: en.task.conflictRecent })).toHaveTextContent(
        "Theirs",
      ),
    );
  });

  it("never shows the kept text to another account signed in afterwards, and gives it back to its author", async () => {
    await typeThenRemoteChange();
    await closePanel();
    expect(await screen.findByText(en.task.conflictKept)).toBeInTheDocument();
    cleanup();
    const other = await openPanel([], { ...me, id: "someone-else" });
    expect(other.description).toHaveTextContent(/^Original$/);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    cleanup();
    const author = await openPanel();
    expect(author.description).toHaveTextContent("Original mine");
  });

  it("hides the text being typed when the session becomes another account's while the panel is open", async () => {
    const { queryClient, task } = await openPanel();
    await typeAtEnd(screen.getByRole("textbox", { name: en.task.description }), " mine");
    // Signed in as someone else from another tab: the session read says so, nothing navigates.
    server.use(http.get("/api/me", () => HttpResponse.json({ ...me, id: "someone-else" })));
    await queryClient.invalidateQueries({ queryKey: ["me"] });
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: en.task.description })).toHaveTextContent(
        /^Original$/,
      ),
    );
    await leaveField();
    await quiet();
    expect(task.bodies).toEqual([]);
    server.use(http.get("/api/me", () => HttpResponse.json(me)));
    await queryClient.invalidateQueries({ queryKey: ["me"] });
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: en.task.description })).toHaveTextContent(
        "Original mine",
      ),
    );
  });

  it("forgets the stored text once it is resolved, by either action", async () => {
    const { task } = await typeThenRemoteChange();
    await closePanel();
    await reopen();
    await userEvent.click(await screen.findByRole("button", { name: en.task.conflictTakeRecent }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    await closePanel();
    await reopen();
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: en.task.description })).toHaveTextContent(
        /^Theirs$/,
      ),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(task.bodies).toEqual([]);
  });

  it("does not offer the stored text again once it was saved", async () => {
    const { task } = await typeThenRemoteChange();
    await closePanel();
    await reopen();
    await userEvent.click(await screen.findByRole("button", { name: en.task.conflictKeepMine }));
    await waitFor(() => expect(task.state.description).toBe("Original mine"));
    await closePanel();
    await reopen();
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: en.task.description })).toHaveTextContent(
        /^Original mine$/,
      ),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the text when the panel is closed during a save that then fails", async () => {
    const { task, description } = await openPanel();
    const release = task.hold();
    await userEvent.click(description);
    caretAtEnd(description);
    await userEvent.keyboard(" mine");
    // Closing blurs the field: the save leaves, the panel goes.
    await closePanel();
    await waitFor(() => expect(task.bodies).toHaveLength(1));
    task.change({ description: "Theirs" });
    release();
    expect(await screen.findByText(en.task.conflictKept)).toBeInTheDocument();
    await reopen();
    expect(await screen.findByRole("alert")).toHaveTextContent(en.task.conflictTitle);
    expect(screen.getByRole("textbox", { name: en.task.description })).toHaveTextContent(
      "Original mine",
    );
  });

  it.each([
    ["a 500", () => new HttpResponse(null, { status: 500 })],
    ["a network error", () => HttpResponse.error()],
  ])(
    "keeps the text through %s, with a notice, across several closings",
    async (_name, failure) => {
      const { task, description } = await openPanel();
      server.use(http.patch("/api/tasks/t1", failure));
      await userEvent.click(description);
      caretAtEnd(description);
      await userEvent.keyboard(" mine");
      await closePanel();
      expect(await screen.findByText(en.task.conflictKept)).toBeInTheDocument();
      await reopen();
      const notice = await screen.findByRole("alert");
      expect(notice).toHaveTextContent(en.task.unsavedTitle);
      expect(screen.getByRole("textbox", { name: en.task.description })).toHaveTextContent(
        "Original mine",
      );
      // Closed again without touching the editor: the text is still kept.
      await closePanel();
      await waitFor(() => expect(screen.getAllByText(en.task.conflictKept)).toHaveLength(2));
      await reopen();
      expect(await screen.findByRole("alert")).toHaveTextContent(en.task.unsavedTitle);
      expect(screen.getByRole("textbox", { name: en.task.description })).toHaveTextContent(
        "Original mine",
      );
      // Saving it from the notice works once the server answers again.
      server.use(...task.handlers);
      await userEvent.click(screen.getByRole("button", { name: en.task.conflictKeepMine }));
      await waitFor(() => expect(task.state.description).toBe("Original mine"));
      await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    },
  );

  /** A failed save leaves "Original mine" stored; the panel is reopened on it, with the unsaved notice. */
  async function reopenOnUnsavedText() {
    const ctx = await openPanel();
    server.use(http.patch("/api/tasks/t1", () => HttpResponse.error()));
    await typeAtEnd(ctx.description, " mine");
    await closePanel();
    await screen.findByText(en.task.conflictKept);
    await reopen();
    await screen.findByRole("alert");
    return ctx;
  }
  const noNotice = () => expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  it("drops the unsaved notice when someone else saves the very same text", async () => {
    const { task, queryClient } = await reopenOnUnsavedText();
    task.change({ description: "Original mine" });
    await refetchTask(queryClient);
    await waitFor(noNotice);
    // Typing on afterwards is a new edit, not the stored text again.
    await typeAtEnd(screen.getByRole("textbox", { name: en.task.description }), "!");
    await quiet();
    noNotice();
  });

  it("shows no unsaved notice when the same text was saved by someone else while the panel was closed", async () => {
    const { task, queryClient } = await openPanel();
    server.use(http.patch("/api/tasks/t1", () => HttpResponse.error()));
    await typeAtEnd(screen.getByRole("textbox", { name: en.task.description }), " mine");
    await closePanel();
    await screen.findByText(en.task.conflictKept);
    task.change({ description: "Original mine" });
    await queryClient.refetchQueries({ queryKey: ["tasks", "t1"], exact: true });
    await reopen();
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: en.task.description })).toHaveTextContent(
        /^Original mine$/,
      ),
    );
    await quiet();
    noNotice();
  });

  it("is no longer unsaved once the text is typed back to the saved one", async () => {
    await reopenOnUnsavedText();
    const box = screen.getByRole("textbox", { name: en.task.description });
    await userEvent.click(box);
    await userEvent.keyboard("{Control>}a{/Control}Original");
    await waitFor(noNotice);
    await typeAtEnd(box, " x");
    await quiet();
    noNotice();
  });

  it("keeps the unsaved notice for what is typed during the save of the stored text, until that is saved too", async () => {
    const { task } = await reopenOnUnsavedText();
    server.use(...task.handlers);
    const release = task.hold();
    const box = screen.getByRole("textbox", { name: en.task.description });
    await typeAtEnd(box, "b");
    await leaveField();
    await waitFor(() => expect(task.bodies).toHaveLength(1));
    await typeAtEnd(box, "c");
    release();
    await waitFor(() => expect(task.state.description).toBe("Original mineb"));
    await quiet();
    expect(screen.getByRole("alert")).toHaveTextContent(en.task.unsavedTitle);
    await leaveField();
    await waitFor(() => expect(task.state.description).toBe("Original minebc"));
    await waitFor(noNotice);
    await typeAtEnd(box, "d");
    await quiet();
    noNotice();
  });

  it("removes the unsaved notice as soon as its save starts", async () => {
    const { task } = await reopenOnUnsavedText();
    server.use(...task.handlers);
    const release = task.hold();
    await userEvent.click(screen.getByRole("button", { name: en.task.conflictKeepMine }));
    await waitFor(() => expect(task.bodies).toHaveLength(1));
    noNotice();
    release();
    await waitFor(() => expect(task.state.description).toBe("Original mine"));
  });

  it("drops the restored text from the notice", async () => {
    const { description } = await openPanel();
    server.use(http.patch("/api/tasks/t1", () => HttpResponse.error()));
    await userEvent.click(description);
    caretAtEnd(description);
    await userEvent.keyboard(" mine");
    await closePanel();
    await screen.findByText(en.task.conflictKept);
    await reopen();
    await userEvent.click(await screen.findByRole("button", { name: en.task.unsavedDrop }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(screen.getByRole("textbox", { name: en.task.description })).toHaveTextContent(
      /^Original$/,
    );
    // What is typed next is a new edit, not the stored text again.
    await typeAtEnd(screen.getByRole("textbox", { name: en.task.description }), " new");
    await quiet();
    noNotice();
  });
});
