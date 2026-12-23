import { useQuery } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { activityQuery } from "../../api/queries/activity";
import en from "../../i18n/en-US.json";
import { capabilityHandlers } from "../../test/fixtures";
import { renderWithProviders } from "../../test/render-with-providers";
import { server } from "../../test/setup";
import { Comments } from "./comments";

type Comment = {
  id: string;
  taskId: string;
  authorId: string;
  authorIsSuperAdmin: boolean;
  body: string;
  createdAt: string;
  editedAt: string | null;
};

// `me` (see fixtures) is u1.
const mine: Comment = {
  id: "c1",
  taskId: "t1",
  authorId: "u1",
  authorIsSuperAdmin: false,
  body: "My own remark",
  createdAt: "2026-12-01T10:00:00.000Z",
  editedAt: null,
};
const theirs: Comment = {
  id: "c2",
  taskId: "t1",
  authorId: "u2",
  authorIsSuperAdmin: false,
  body: "Marie's remark",
  createdAt: "2026-12-02T10:00:00.000Z",
  editedAt: "2026-12-03T10:00:00.000Z",
};

/** Serves a mutable comment list and records the activity refetches. */
function setup(role: "admin" | "editor" | "reader", initial: Comment[]) {
  const comments = initial.map((c) => ({ ...c }));
  const calls = {
    activityGets: 0,
    posts: [] as unknown[],
    patches: [] as unknown[],
    deleted: [] as string[],
  };
  server.use(
    ...capabilityHandlers(role),
    http.get("/api/workspaces/w1/members", () =>
      HttpResponse.json([
        { userId: "u1", name: "Olivia", image: null, roleKey: role, projectAccess: "all" },
        { userId: "u2", name: "Marie", image: null, roleKey: "editor", projectAccess: "all" },
      ]),
    ),
    http.get("/api/tasks/t1/comments", () => HttpResponse.json(comments)),
    http.get("/api/tasks/t1/activity", () => {
      calls.activityGets += 1;
      return HttpResponse.json([]);
    }),
    http.post("/api/tasks/t1/comments", async ({ request }) => {
      const body = (await request.json()) as { body: string };
      calls.posts.push(body);
      const created: Comment = {
        id: `n${comments.length}`,
        taskId: "t1",
        authorId: "u1",
        authorIsSuperAdmin: false,
        body: body.body,
        createdAt: "2026-12-04T10:00:00.000Z",
        editedAt: null,
      };
      comments.push(created);
      return HttpResponse.json(created, { status: 201 });
    }),
    http.patch("/api/tasks/t1/comments/:id", async ({ request, params }) => {
      const body = (await request.json()) as { body: string };
      calls.patches.push({ id: params.id, ...body });
      const row = comments.find((c) => c.id === params.id);
      if (row) Object.assign(row, { body: body.body, editedAt: "2026-12-05T10:00:00.000Z" });
      return HttpResponse.json(row);
    }),
    http.delete("/api/tasks/t1/comments/:id", ({ params }) => {
      calls.deleted.push(String(params.id));
      comments.splice(
        comments.findIndex((c) => c.id === params.id),
        1,
      );
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return calls;
}

/** An observer of the history query stands for an open "History" tab. */
function HistoryObserver() {
  useQuery(activityQuery("t1"));
  return null;
}

const addBox = () => screen.findByRole("textbox", { name: en.comments.add });

describe("comments", () => {
  it("posts a comment, then shows it with its author", async () => {
    const calls = setup("editor", []);
    await renderWithProviders(<Comments taskId="t1" workspaceId="w1" />);
    const send = await screen.findByRole("button", { name: en.comments.send });
    expect(send).toBeDisabled();
    await userEvent.type(await addBox(), "Looks good");
    expect(send).toBeEnabled();
    await userEvent.click(send);
    await waitFor(() => expect(calls.posts).toEqual([{ body: "Looks good" }]));
    const item = await screen.findByRole("listitem");
    expect(await within(item).findByText("Looks good")).toBeInTheDocument();
    expect(within(item).getByText("Olivia")).toBeInTheDocument();
    // The editor is emptied for the next comment.
    expect(await addBox()).toHaveTextContent("");
    expect(screen.getByRole("button", { name: en.comments.send })).toBeDisabled();
  });

  it("posts with Ctrl+Enter", async () => {
    const calls = setup("editor", []);
    await renderWithProviders(<Comments taskId="t1" workspaceId="w1" />);
    const box = await addBox();
    await userEvent.type(box, "Quick one");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(calls.posts).toEqual([{ body: "Quick one" }]));
    await screen.findByText("Quick one");
  });

  it("does not post a blank comment", async () => {
    const calls = setup("editor", []);
    await renderWithProviders(<Comments taskId="t1" workspaceId="w1" />);
    const box = await addBox();
    await userEvent.type(box, "   ");
    expect(screen.getByRole("button", { name: en.comments.send })).toBeDisabled();
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls.posts).toEqual([]);
  });

  it("offers edit and delete on my comments only when the role is limited to its own", async () => {
    setup("editor", [mine, theirs]);
    await renderWithProviders(<Comments taskId="t1" workspaceId="w1" />);
    const items = await screen.findAllByRole("listitem");
    expect(items).toHaveLength(2);
    const [first, second] = items as [HTMLElement, HTMLElement];
    expect(within(first).getByRole("button", { name: en.comments.edit })).toBeInTheDocument();
    expect(within(first).getByRole("button", { name: en.comments.delete })).toBeInTheDocument();
    expect(within(second).queryByRole("button", { name: en.comments.edit })).toBeNull();
    expect(within(second).queryByRole("button", { name: en.comments.delete })).toBeNull();
    expect(within(second).getByText(en.comments.edited)).toBeInTheDocument();
    expect(within(first).queryByText(en.comments.edited)).toBeNull();
  });

  it("lets an admin edit and delete anyone's comment", async () => {
    setup("admin", [theirs]);
    await renderWithProviders(<Comments taskId="t1" workspaceId="w1" />);
    const item = await screen.findByRole("listitem");
    expect(within(item).getByRole("button", { name: en.comments.edit })).toBeInTheDocument();
    expect(within(item).getByRole("button", { name: en.comments.delete })).toBeInTheDocument();
  });

  it("shows a reader the comments without an editor or actions", async () => {
    setup("reader", [mine]);
    await renderWithProviders(<Comments taskId="t1" workspaceId="w1" />);
    await screen.findByText("My own remark");
    expect(screen.queryByRole("textbox", { name: en.comments.add })).toBeNull();
    expect(screen.queryByRole("button", { name: en.comments.send })).toBeNull();
    expect(screen.queryByRole("button", { name: en.comments.edit })).toBeNull();
    expect(screen.queryByRole("button", { name: en.comments.delete })).toBeNull();
  });

  it("edits a comment in place and shows it as edited", async () => {
    const calls = setup("editor", [mine]);
    await renderWithProviders(<Comments taskId="t1" workspaceId="w1" />);
    await userEvent.click(await screen.findByRole("button", { name: en.comments.edit }));
    const box = await screen.findByRole("textbox", { name: en.comments.editLabel });
    expect(box).toHaveTextContent("My own remark");
    await userEvent.click(box);
    await userEvent.keyboard("{Control>}a{/Control}Replaced");
    await userEvent.click(screen.getByRole("button", { name: en.comments.save }));
    await waitFor(() => expect(calls.patches).toEqual([{ id: "c1", body: "Replaced" }]));
    expect(await screen.findByText(en.comments.edited)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: en.comments.editLabel })).toBeNull();
  });

  it("cancels an edit with Escape without saving", async () => {
    const calls = setup("editor", [mine]);
    await renderWithProviders(<Comments taskId="t1" workspaceId="w1" />);
    await userEvent.click(await screen.findByRole("button", { name: en.comments.edit }));
    const box = await screen.findByRole("textbox", { name: en.comments.editLabel });
    await userEvent.click(box);
    await userEvent.keyboard("{Control>}a{/Control}nope");
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: en.comments.editLabel })).toBeNull(),
    );
    expect(await screen.findByText("My own remark")).toBeInTheDocument();
    expect(screen.queryByText("nope")).toBeNull();
    expect(calls.patches).toEqual([]);
  });

  it("deletes a comment only after confirmation", async () => {
    const calls = setup("editor", [mine]);
    await renderWithProviders(<Comments taskId="t1" workspaceId="w1" />);
    await userEvent.click(await screen.findByRole("button", { name: en.comments.delete }));
    const dialog = await screen.findByRole("dialog");
    expect(calls.deleted).toEqual([]);
    await userEvent.click(within(dialog).getByRole("button", { name: en.comments.deleteCancel }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.deleted).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: en.comments.delete }));
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: en.comments.deleteConfirm,
      }),
    );
    await waitFor(() => expect(calls.deleted).toEqual(["c1"]));
    await waitFor(() => expect(screen.queryByText("My own remark")).toBeNull());
  });

  it("refetches the history after adding, editing and deleting", async () => {
    const calls = setup("editor", [mine]);
    await renderWithProviders(
      <>
        <HistoryObserver />
        <Comments taskId="t1" workspaceId="w1" />
      </>,
    );
    await screen.findByText("My own remark");
    await waitFor(() => expect(calls.activityGets).toBe(1));

    await userEvent.type(await addBox(), "Another");
    await userEvent.click(screen.getByRole("button", { name: en.comments.send }));
    await waitFor(() => expect(calls.activityGets).toBe(2));

    const first = (await screen.findAllByRole("listitem"))[0] as HTMLElement;
    await userEvent.click(within(first).getByRole("button", { name: en.comments.edit }));
    const editBox = await screen.findByRole("textbox", { name: en.comments.editLabel });
    await userEvent.click(editBox);
    await userEvent.keyboard("{Control>}a{/Control}Changed");
    await userEvent.click(screen.getByRole("button", { name: en.comments.save }));
    await waitFor(() => expect(calls.activityGets).toBe(3));

    await userEvent.click(
      within((await screen.findAllByRole("listitem"))[0] as HTMLElement).getByRole("button", {
        name: en.comments.delete,
      }),
    );
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: en.comments.deleteConfirm,
      }),
    );
    await waitFor(() => expect(calls.activityGets).toBe(4));
  });

  it("shows comment HTML as text, never as markup", async () => {
    setup("editor", [{ ...mine, body: "<img src=x onerror=alert(1)>" }]);
    await renderWithProviders(<Comments taskId="t1" workspaceId="w1" />);
    const item = await screen.findByRole("listitem");
    await waitFor(() => expect(item).toHaveTextContent("<img src=x onerror=alert(1)>"));
    expect(item.querySelector("img")).toBeNull();
  });

  it("shows an unknown author as a member", async () => {
    setup("reader", [{ ...mine, authorId: "gone" }]);
    await renderWithProviders(<Comments taskId="t1" workspaceId="w1" />);
    const item = await screen.findByRole("listitem");
    expect(within(item).getByText("A member")).toBeInTheDocument();
  });

  it("shows a super-admin outside the workspace as an administrator", async () => {
    setup("reader", [{ ...mine, authorId: "root", authorIsSuperAdmin: true }]);
    await renderWithProviders(<Comments taskId="t1" workspaceId="w1" />);
    const item = await screen.findByRole("listitem");
    expect(within(item).getByText("An administrator")).toBeInTheDocument();
  });

  it("tells when a delete failed and keeps the comment listed", async () => {
    setup("editor", [mine]);
    server.use(
      http.delete("/api/tasks/t1/comments/:id", () =>
        HttpResponse.json({ error: { code: "INTERNAL", message: "x" } }, { status: 500 }),
      ),
    );
    await renderWithProviders(<Comments taskId="t1" workspaceId="w1" />);
    await userEvent.click(await screen.findByRole("button", { name: en.comments.delete }));
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: en.comments.deleteConfirm,
      }),
    );
    expect(await screen.findByText(en.comments.deleteError)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(await screen.findByText("My own remark")).toBeInTheDocument();
  });

  it("locks the add box while sending, then empties it and keeps the focus there", async () => {
    setup("editor", []);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.post("/api/tasks/t1/comments", async () => {
        await gate;
        return HttpResponse.json(
          {
            id: "n1",
            taskId: "t1",
            authorId: "u1",
            body: "Slow one",
            createdAt: "2026-12-04T10:00:00.000Z",
            editedAt: null,
          },
          { status: 201 },
        );
      }),
    );
    await renderWithProviders(<Comments taskId="t1" workspaceId="w1" />);
    await userEvent.type(await addBox(), "Slow one");
    await userEvent.click(screen.getByRole("button", { name: en.comments.send }));
    await waitFor(() =>
      expect(
        screen.getByRole("textbox", { name: en.comments.add }).closest("[inert]"),
      ).not.toBeNull(),
    );
    release();
    await waitFor(async () => expect(await addBox()).toHaveFocus());
    expect(await addBox()).toHaveTextContent("");
    expect((await addBox()).closest("[inert]")).toBeNull();
  });

  it("gives the focus back to the add box, text kept, when a send fails", async () => {
    setup("editor", []);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.post("/api/tasks/t1/comments", async () => {
        await gate;
        return HttpResponse.json({ error: { code: "INTERNAL", message: "x" } }, { status: 500 });
      }),
    );
    await renderWithProviders(<Comments taskId="t1" workspaceId="w1" />);
    await userEvent.type(await addBox(), "Lost?");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(async () => expect((await addBox()).closest("[inert]")).not.toBeNull());
    // A browser drops the focus of an element that turns inert; jsdom does not.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    release();
    expect(await screen.findByText(en.comments.saveError)).toBeInTheDocument();
    await waitFor(async () => expect(await addBox()).toHaveFocus());
    expect(await addBox()).toHaveTextContent("Lost?");
  });

  it("leaves the focus where the user put it while the comment was sending", async () => {
    setup("editor", []);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sent = { ...mine, id: "n1", body: "Sent", authorIsSuperAdmin: false };
    let stored: (typeof sent)[] = [];
    server.use(
      http.get("/api/tasks/t1/comments", () => HttpResponse.json(stored)),
      http.post("/api/tasks/t1/comments", async () => {
        await gate;
        stored = [sent];
        return HttpResponse.json(sent, { status: 201 });
      }),
    );
    await renderWithProviders(
      <>
        <Comments taskId="t1" workspaceId="w1" />
        <input aria-label="Elsewhere" />
      </>,
    );
    await userEvent.type(await addBox(), "Sent");
    await userEvent.click(screen.getByRole("button", { name: en.comments.send }));
    await userEvent.click(screen.getByRole("textbox", { name: "Elsewhere" }));
    release();
    await waitFor(async () =>
      expect(await screen.findByRole("listitem")).toHaveTextContent("Sent"),
    );
    await waitFor(async () => expect(await addBox()).toHaveTextContent(""));
    expect(screen.getByRole("textbox", { name: "Elsewhere" })).toHaveFocus();
  });

  it("keeps the shown comments when a refetch fails", async () => {
    setup("reader", [mine]);
    const { queryClient } = await renderWithProviders(<Comments taskId="t1" workspaceId="w1" />);
    await screen.findByText("My own remark");
    server.use(http.get("/api/tasks/t1/comments", () => HttpResponse.json({}, { status: 500 })));
    await queryClient.invalidateQueries({ queryKey: ["tasks", "t1", "comments"] });
    expect(await screen.findByText("My own remark")).toBeInTheDocument();
  });

  it("shows a relative date with the exact date as its tooltip", async () => {
    setup("reader", [{ ...mine, createdAt: new Date(Date.now() - 3 * 3_600_000).toISOString() }]);
    await renderWithProviders(<Comments taskId="t1" workspaceId="w1" />);
    const time = await screen.findByText("3 hours ago");
    expect(time.tagName).toBe("TIME");
    expect(time.getAttribute("title")).toMatch(/\d{4}/);
  });
});
