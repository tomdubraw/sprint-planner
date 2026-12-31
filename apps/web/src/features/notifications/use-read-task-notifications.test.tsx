import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskComment } from "../../api/queries/comments";
import en from "../../i18n/en-US.json";
import { FakeWebSocket } from "../../test/fake-websocket";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";
import { base, setup } from "../tasks/task-panel-test-kit";
import { useReadTaskNotifications } from "./use-read-task-notifications";

const comment = (id: string, unread: boolean): TaskComment => ({
  id,
  taskId: "t1",
  authorId: "u9",
  authorIsSuperAdmin: false,
  body: `Remark ${id}`,
  createdAt: "2026-12-01T10:00:00.000Z",
  editedAt: null,
  unread,
});

type Mark = { taskId: string; upTo?: number; commentIds?: string[] };
type Reads = { taskReads: number; commentReads: number };

/** The API's task t1 for the reader: tests change `api` as other people act, then send a signal. */
function serve(initial: { unreadUpTo?: number; comments?: TaskComment[] } = {}) {
  const api = {
    unreadUpTo: (initial.unreadUpTo ?? null) as number | null,
    comments: initial.comments ?? [],
    count: 100,
    status: 200,
    marks: [] as Mark[],
    taskReads: 0,
    commentReads: 0,
  };
  const failed = () => HttpResponse.json({ error: { code: "NOT_FOUND", message: "x" } }, api);
  setup("admin", [
    http.get("/api/notifications/unread-count", () => HttpResponse.json({ count: api.count })),
    http.post("/api/notifications/read", async ({ request }) => {
      const mark = (await request.json()) as Mark;
      api.marks.push(mark);
      if (mark.upTo && api.unreadUpTo && mark.upTo >= api.unreadUpTo) api.unreadUpTo = null;
      api.comments = api.comments.map((c) =>
        mark.commentIds?.includes(c.id) ? { ...c, unread: false } : c,
      );
      return new HttpResponse(null, { status: 204 });
    }),
  ]);
  server.use(
    http.get("/api/tasks/t1", () => {
      api.taskReads += 1;
      return HttpResponse.json({
        ...base,
        parent: null,
        subtasks: [],
        relations: [],
        unreadUpTo: api.unreadUpTo,
      });
    }),
    http.get("/api/tasks/t1/comments", () => {
      api.commentReads += 1;
      return api.status === 200 ? HttpResponse.json(api.comments) : failed();
    }),
  );
  return api;
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));
const openTask = async () => {
  const app = await renderApp("/p/p1/backlog?taskId=t1");
  await screen.findByRole("tab", { name: en.taskTabs.comments });
  return app;
};
/** A live signal, and everything it makes the page read. */
async function signal(api: Reads) {
  const { taskReads, commentReads } = api;
  act(() => FakeWebSocket.last.receive({ type: "project" }));
  await waitFor(() => {
    expect(api.taskReads).toBeGreaterThan(taskReads);
    expect(api.commentReads).toBeGreaterThan(commentReads);
  });
  await settle();
}

describe("notifications of the task shown", () => {
  beforeEach(() => FakeWebSocket.install());
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("marks what is unread on opening, comments apart, and refreshes the bell", async () => {
    const api = serve({ unreadUpTo: 5, comments: [comment("c1", true), comment("c2", false)] });
    server.use(
      http.get("/api/notifications/unread-count", () =>
        HttpResponse.json({ count: api.marks.length < 2 ? 2 : 1 }),
      ),
    );
    await openTask();
    await waitFor(() => expect(api.marks).toHaveLength(2));
    await settle();
    expect(api).toMatchObject({ taskReads: 1, commentReads: 1 });
    expect(api.marks).toContainEqual({ taskId: "t1", upTo: 5 });
    expect(api.marks).toContainEqual({ taskId: "t1", commentIds: ["c1"] });
    expect(
      await screen.findByRole("button", {
        name: en.notifications.bellUnread_one.replace("{{count}}", "1"),
      }),
    ).toBeInTheDocument();
  });

  it("asks nothing when nothing shown is unread", async () => {
    const api = serve({ comments: [comment("c1", false)] });
    await openTask();
    await screen.findByText("Remark c1");
    await signal(api);
    expect(api.marks).toEqual([]);
  });

  it("marks an assignment and a comment that arrive, once each, whatever the count says", async () => {
    const api = serve();
    await openTask();
    api.unreadUpTo = 7;
    await signal(api);
    expect(api.marks).toEqual([{ taskId: "t1", upTo: 7 }]);
    api.comments = [comment("c1", true)];
    await signal(api);
    expect(api.marks.slice(1)).toEqual([{ taskId: "t1", commentIds: ["c1"] }]);
    api.comments = [...api.comments, comment("c2", true)];
    await signal(api);
    expect(api.marks.slice(2)).toEqual([{ taskId: "t1", commentIds: ["c2"] }]);
    await signal(api);
    expect(api.marks).toHaveLength(3);
  });

  it("marks nothing the bell knows of while the task and its comments fail to load", async () => {
    const api = serve();
    api.count = 0;
    await openTask();
    api.count = 1;
    api.unreadUpTo = 7;
    api.comments = [comment("c1", true)];
    api.status = 404;
    server.use(
      http.get("/api/tasks/t1", () => {
        api.taskReads += 1;
        return HttpResponse.json({}, { status: 500 });
      }),
    );
    await signal(api);
    expect(
      await screen.findByRole("button", {
        name: en.notifications.bellUnread_one.replace("{{count}}", "1"),
      }),
    ).toBeInTheDocument();
    expect(api.marks).toEqual([]);
  });

  it("leaves a comment behind the history tab unread until it is shown", async () => {
    const api = serve();
    await openTask();
    await userEvent.click(screen.getByRole("tab", { name: en.taskTabs.history }));
    api.comments = [comment("c1", true)];
    api.unreadUpTo = 7;
    await signal(api);
    expect(api.marks).toEqual([{ taskId: "t1", upTo: 7 }]);
    await userEvent.click(screen.getByRole("tab", { name: en.taskTabs.comments }));
    await waitFor(() => expect(api.marks.slice(1)).toEqual([{ taskId: "t1", commentIds: ["c1"] }]));
  });

  it("marks nothing in a hidden tab, then what is there once it shows again", async () => {
    const api = serve();
    const { queryClient } = await openTask();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    api.unreadUpTo = 7;
    api.comments = [comment("c1", true)];
    // The live refresh waits for the tab: read by other means, as a poll in flight would.
    const { taskReads } = api;
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(api.taskReads).toBeGreaterThan(taskReads));
    await settle();
    expect(api.marks).toEqual([]);
    visibility.mockReturnValue("visible");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await waitFor(() => expect(api.marks).toHaveLength(2));
    expect(api.marks).toContainEqual({ taskId: "t1", upTo: 7 });
    expect(api.marks).toContainEqual({ taskId: "t1", commentIds: ["c1"] });
  });

  it("marks at most 1,000 comments per request", async () => {
    const api = serve({
      comments: Array.from({ length: 2000 }, (_, i) => comment(`c${i}`, true)),
    });
    // Without the panel: drawing 2,000 comments takes a minute here.
    const client = new QueryClient();
    renderHook(() => useReadTaskNotifications("t1", true), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(api.marks).toHaveLength(2));
    expect(new Set(api.marks.flatMap((m) => m.commentIds)).size).toBe(2000);
    expect(api.marks.map((m) => m.commentIds?.length).sort()).toEqual([1000, 1000]);
  });
});
