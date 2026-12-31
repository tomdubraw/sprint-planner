import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, retryRead } from "../../api/client";
import type { NotificationItem } from "../../api/queries/notifications";
import en from "../../i18n/en-US.json";
import fr from "../../i18n/fr-FR.json";
import { FakeWebSocket } from "../../test/fake-websocket";
import { capabilityHandlers, me, project } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

function item(id: number, over: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id,
    type: "commented",
    createdAt: "2026-12-01T10:00:00.000Z",
    read: false,
    actor: { name: "Marie", isSuperAdmin: false },
    workspaceId: "w1",
    workspaceName: "Acme",
    projectId: "p1",
    projectName: "App",
    task: { id: `t${id}`, key: `APP-${id}`, title: `Task ${id}`, projectId: "p1" },
    sprint: null,
    data: {},
    ...over,
  };
}
const onSprint = (id: number, type: "sprint_started" | "sprint_closed") =>
  item(id, { type, task: null, sprint: { id: "s1", name: "Sprint 1" } });

/** The API's notifications, `items` the most recent first: tests change `items` as other people act. */
function serve(initial: NotificationItem[], path: "/my-tasks" | "/p/p1/settings" = "/my-tasks") {
  const api = {
    items: initial,
    marks: [] as unknown[],
    lists: 0,
    status: 200,
    readStatus: 204,
    /** Holds the reads of the list. */
    gate: undefined as Promise<void> | undefined,
  };
  const failed = () => HttpResponse.json({ error: { code: "INTERNAL", message: "x" } }, api);
  server.use(
    ...capabilityHandlers("reader"),
    http.get("/api/workspaces", () =>
      HttpResponse.json([{ id: "w1", name: "Acme", roleKey: "reader" }]),
    ),
    http.get("/api/me/tasks", () => HttpResponse.json([])),
    http.get("/api/projects/p1", () => HttpResponse.json(project)),
    http.get("/api/projects/p1/backlog", () =>
      HttpResponse.json({ sprints: [], backlog: { tasks: [] }, closedSprints: [] }),
    ),
    http.get("/api/projects/p1/board", () => HttpResponse.json({ sprint: null, columns: [] })),
    http.get("/api/projects/p1/columns", () => HttpResponse.json([])),
    http.get("/api/workspaces/w1/members", () => HttpResponse.json([])),
    http.get("/api/tasks/:id", () =>
      HttpResponse.json({ error: { code: "NOT_FOUND", message: "x" } }, { status: 404 }),
    ),
    http.get("/api/notifications/unread-count", () =>
      HttpResponse.json({ count: Math.min(100, api.items.filter((i) => !i.read).length) }),
    ),
    http.get("/api/notifications", async ({ request }) => {
      api.lists += 1;
      await api.gate;
      if (api.status !== 200) return failed();
      const before = Number(new URL(request.url).searchParams.get("before") ?? Infinity);
      const rest = api.items.filter((i) => i.id < before);
      const items = rest.slice(0, 30);
      return HttpResponse.json({
        items,
        nextBefore: rest.length > 30 ? items[items.length - 1]?.id : null,
      });
    }),
    http.post("/api/notifications/read", async ({ request }) => {
      const body = (await request.json()) as { id?: number; upTo?: number };
      api.marks.push(body);
      if (api.readStatus !== 204) return new HttpResponse("{}", { status: api.readStatus });
      api.items = api.items.map((i) =>
        i.id === body.id || i.id <= (body.upTo ?? 0) ? { ...i, read: true } : i,
      );
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return { api, open: (lang?: "fr-FR" | "en-US") => renderApp(path, lang) };
}

const unread = (count: number) =>
  en.notifications[count === 1 ? "bellUnread_one" : "bellUnread_other"].replace(
    "{{count}}",
    String(count),
  );
const bell = (name: string) => screen.findByRole("button", { name });
const panel = () => screen.findByRole("dialog", { name: en.notifications.title });
async function openPanel(name: string, user = userEvent) {
  await user.click(await bell(name));
  return within(await panel());
}

describe("bell", () => {
  beforeEach(() => FakeWebSocket.install());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("shows the number of unread notifications, in its name too", async () => {
    await serve([item(3), item(2), item(1, { read: true })]).open();
    expect(await bell(unread(2))).toHaveTextContent("2");
  });

  it("says when there is one, and nothing when there is none", async () => {
    const { api, open } = serve([item(1)]);
    const { unmount } = await open();
    expect(await bell(unread(1))).toHaveTextContent("1");
    unmount();
    api.items = [];
    await open();
    expect((await bell(en.notifications.bell)).textContent).toBe("");
  });

  it("shows 99+ beyond 99", async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => item(n - i));
    const { api, open } = serve(many(99));
    const { unmount } = await open();
    expect(await bell(unread(99))).toHaveTextContent("99");
    unmount();
    api.items = many(120);
    await open();
    expect(await bell(en.notifications.bellMany)).toHaveTextContent("99+");
  });

  it("counts again on opening: what has just arrived can be marked as read", async () => {
    const { api, open } = serve([item(1)]);
    await open();
    await bell(unread(1));
    api.items = [item(2), item(1)];
    const list = await openPanel(unread(1));
    expect(await list.findByRole("button", { name: en.notifications.markAll })).toBeVisible();
    expect(await bell(unread(2))).toHaveTextContent("2");
  });

  it("says who did what, where and when, and what is unread", async () => {
    await serve([
      item(5, { type: "assigned" }),
      item(4, { type: "status_changed", data: { from: "To do", to: "Done" }, read: true }),
      onSprint(3, "sprint_started"),
      onSprint(2, "sprint_closed"),
      item(1),
    ]).open("fr-FR");
    await userEvent.click(await screen.findByRole("button", { name: /non lues$/ }));
    const list = within(await screen.findByRole("dialog", { name: fr.notifications.title }));
    const rows = await list.findAllByRole("listitem");
    expect(rows).toHaveLength(5);
    const [assigned, moved, started, closed, commented] = rows as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];
    expect(assigned).toHaveTextContent("Marie vous a assigné une tâche");
    expect(assigned).toHaveTextContent("APP-5");
    expect(assigned).toHaveTextContent("Task 5");
    expect(assigned).toHaveTextContent("Acme");
    expect(within(assigned).getByText(fr.notifications.unread)).toBeInTheDocument();
    expect(assigned.querySelector("time")).toHaveAttribute("datetime", "2026-12-01T10:00:00.000Z");
    expect(moved).toHaveTextContent("Marie a changé le statut : To do → Done");
    expect(within(moved).queryByText(fr.notifications.unread)).not.toBeInTheDocument();
    expect(started).toHaveTextContent("Marie a démarré Sprint 1");
    expect(started).toHaveTextContent("App");
    expect(closed).toHaveTextContent("Marie a terminé Sprint 1");
    expect(commented).toHaveTextContent("Marie a commenté une tâche");
  });

  it("names an actor from outside the workspace as the history does", async () => {
    await serve([
      item(2, { actor: { name: null, isSuperAdmin: true } }),
      item(1, { actor: { name: null, isSuperAdmin: false } }),
    ]).open("fr-FR");
    await userEvent.click(await screen.findByRole("button", { name: /non lues$/ }));
    expect(await screen.findByText("Un administrateur a commenté une tâche")).toBeInTheDocument();
    expect(screen.getByText("Un membre a commenté une tâche")).toBeInTheDocument();
  });

  it("reads the list only once opened, 30 at a time", async () => {
    const { api, open } = serve(Array.from({ length: 45 }, (_, i) => item(45 - i)));
    await open();
    await bell(unread(45));
    expect(api.lists).toBe(0);
    const list = await openPanel(unread(45));
    expect(await list.findAllByRole("listitem")).toHaveLength(30);
    await userEvent.click(list.getByRole("button", { name: en.notifications.more }));
    await waitFor(() => expect(list.getAllByRole("listitem")).toHaveLength(45));
    expect(list.getByText("Task 1")).toBeInTheDocument();
    expect(list.queryByRole("button", { name: en.notifications.more })).not.toBeInTheDocument();
  });

  it("offers to mark all when what is unread is on a page not loaded yet", async () => {
    const { api, open } = serve(
      Array.from({ length: 40 }, (_, i) => item(40 - i, { read: i < 35 })),
    );
    await open();
    const list = await openPanel(unread(5));
    await userEvent.click(await list.findByRole("button", { name: en.notifications.markAll }));
    expect(await bell(en.notifications.bell)).toBeInTheDocument();
    expect(api.marks).toEqual([{ upTo: 40 }]);
  });

  it("does not load the next page over a refresh on its way", async () => {
    const { api, open } = serve(Array.from({ length: 45 }, (_, i) => item(45 - i)));
    await open();
    const list = await openPanel(unread(45));
    await list.findAllByRole("listitem");
    const more = list.getByRole("button", { name: en.notifications.more });
    expect(more).toBeEnabled();
    let release = () => {};
    api.gate = new Promise((resolve) => {
      release = resolve;
    });
    await userEvent.click(list.getByRole("button", { name: en.notifications.markAll }));
    await waitFor(() => expect(api.lists).toBe(2));
    expect(more).toBeDisabled();
    release();
    await waitFor(() => expect(more).toBeEnabled());
    expect(list.queryByText(en.notifications.unread)).not.toBeInTheDocument();
  });

  it("a click on the next page just as a refresh starts does not cancel it", async () => {
    const { api, open } = serve(Array.from({ length: 45 }, (_, i) => item(45 - i)));
    const { queryClient } = await open();
    const list = await openPanel(unread(45));
    await list.findAllByRole("listitem");
    const more = list.getByRole("button", { name: en.notifications.more });
    api.items = api.items.map((i) => ({ ...i, read: true }));
    act(() => {
      void queryClient.invalidateQueries({ queryKey: ["notifications", "list"] });
      more.click();
    });
    await waitFor(() => expect(list.queryByText(en.notifications.unread)).not.toBeInTheDocument());
    expect(api.lists).toBe(2);
  });

  it("says when the next page could not be read, and keeps the first", async () => {
    const { api, open } = serve(Array.from({ length: 31 }, (_, i) => item(31 - i)));
    await open();
    const list = await openPanel(unread(31));
    await list.findAllByRole("listitem");
    api.status = 500;
    await userEvent.click(list.getByRole("button", { name: en.notifications.more }));
    expect(await list.findByRole("alert")).toHaveTextContent(en.common.error);
    expect(list.getAllByRole("listitem")).toHaveLength(30);
  });

  it("says when there is nothing", async () => {
    await serve([]).open();
    const list = await openPanel(en.notifications.bell);
    expect(await list.findByText(en.notifications.empty)).toBeInTheDocument();
    expect(list.queryByRole("button", { name: en.notifications.markAll })).not.toBeInTheDocument();
  });

  it("says when the list could not be read", async () => {
    const { api, open } = serve([item(1)]);
    api.status = 500;
    await open();
    const list = await openPanel(unread(1));
    expect(await list.findByRole("alert")).toHaveTextContent(en.common.error);
    expect(list.queryByText(en.notifications.empty)).not.toBeInTheDocument();
  });

  it.each([
    [
      "a task, in its current project",
      item(7, { task: { id: "t7", key: "INT-7", title: "Moved", projectId: "p2" } }),
      "/p/p2/backlog?taskId=t7",
    ],
    ["the board of a started sprint", onSprint(7, "sprint_started"), "/p/p1/board"],
    ["the recap of a closed sprint", onSprint(7, "sprint_closed"), "/p/p1/backlog?sprintId=s1"],
  ])("a click marks it read, closes the panel and opens %s", async (_name, one, href) => {
    const { api, open } = serve([one, item(6)]);
    const { router } = await open();
    const list = await openPanel(unread(2));
    const visited: string[] = [];
    router.subscribe("onBeforeNavigate", (event) => visited.push(event.toLocation.href));
    const link = (await list.findAllByRole("link"))[0] as HTMLElement;
    expect(link).toHaveAttribute("href", href);
    await userEvent.click(link);
    await waitFor(() => expect(api.marks).toEqual([{ id: 7 }]));
    expect(visited[0]).toBe(href);
    expect(screen.queryByRole("dialog", { name: en.notifications.title })).not.toBeInTheDocument();
    expect(await bell(unread(1))).toBeInTheDocument();
  });

  it("a click on one already read marks nothing", async () => {
    const { api, open } = serve([onSprint(7, "sprint_started")].map((i) => ({ ...i, read: true })));
    const { router } = await open();
    const list = await openPanel(en.notifications.bell);
    await userEvent.click((await list.findAllByRole("link"))[0] as HTMLElement);
    await waitFor(() => expect(router.state.location.pathname).toBe("/p/p1/board"));
    expect(api.marks).toEqual([]);
  });

  it("marking everything stops at the newest one shown", async () => {
    const { api, open } = serve([item(2), item(1)]);
    await open();
    const list = await openPanel(unread(2));
    await list.findAllByRole("listitem");
    // Arrives after the list was read: it was not shown.
    api.items = [item(3), ...api.items];
    await userEvent.click(list.getByRole("button", { name: en.notifications.markAll }));
    await waitFor(() => expect(api.marks).toEqual([{ upTo: 2 }]));
    expect(await list.findByText("Task 3")).toBeInTheDocument();
    expect(list.getAllByText(en.notifications.unread)).toHaveLength(1);
    expect(screen.getByLabelText(unread(1))).toBeInTheDocument();
  });

  it("says when marking everything failed", async () => {
    const { api, open } = serve([item(1)]);
    api.readStatus = 500;
    await open();
    const list = await openPanel(unread(1));
    await userEvent.click(await list.findByRole("button", { name: en.notifications.markAll }));
    expect(await screen.findByText(en.notifications.markError)).toBeInTheDocument();
    expect(list.getByText(en.notifications.unread)).toBeInTheDocument();
  });

  it.each([{ type: "project" }, { type: "task", taskId: "t9" }, { type: "workspace" }])(
    "a live signal refreshes it: %o",
    async (message) => {
      const { api, open } = serve([], "/p/p1/settings");
      await open();
      const list = await openPanel(en.notifications.bell);
      await list.findByText(en.notifications.empty);
      api.items = [item(1)];
      act(() => FakeWebSocket.last.receive(message));
      expect(await list.findByText("Task 1")).toBeInTheDocument();
      expect(await screen.findByLabelText(unread(1))).toBeInTheDocument();
    },
  );

  it("empties when the access to the displayed project is withdrawn, even with nothing unread", async () => {
    const { api, open } = serve([item(1, { read: true })], "/p/p1/settings");
    await open();
    const list = await openPanel(en.notifications.bell);
    await list.findByText("Task 1");
    api.items = [];
    act(() => FakeWebSocket.last.drop(4404));
    expect(await list.findByText(en.notifications.empty)).toBeInTheDocument();
    expect(list.queryByText("Task 1")).not.toBeInTheDocument();
  });

  it("elsewhere, reads the count and the open list again every 60 s", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { api, open } = serve([item(1, { read: true })]);
    await open();
    const list = await openPanel(en.notifications.bell, user as unknown as typeof userEvent);
    await list.findByText("Task 1");
    api.items = [];
    act(() => vi.advanceTimersByTime(60_000));
    expect(await list.findByText(en.notifications.empty)).toBeInTheDocument();
    await user.keyboard("{Escape}");
    api.items = [item(2)];
    act(() => vi.advanceTimersByTime(60_000));
    expect(await bell(unread(1))).toBeInTheDocument();
  });

  it.each([401, 404])("a read refused with %i is not tried again, another failure is", (status) => {
    expect(retryRead(0, new ApiError(status))).toBe(false);
    expect([0, 2, 3].map((n) => retryRead(n, new ApiError(500)))).toEqual([true, true, false]);
    expect(retryRead(0, new TypeError("network"))).toBe(true);
  });

  it.each([
    ["before", true],
    ["after", false],
  ])(
    "a read refused while signing out leaves no way back, the guard ending %s it",
    async (_, guardFirst) => {
      const { open } = serve([item(1)]);
      const { router, queryClient } = await open();
      await bell(unread(1));
      let endSignOut = () => {};
      let endGuard = () => {};
      const signedOut = new Promise<void>((resolve) => {
        endSignOut = resolve;
      });
      const guarded = new Promise<void>((resolve) => {
        endGuard = resolve;
      });
      const refused = () =>
        HttpResponse.json({ error: { code: "UNAUTHENTICATED", message: "x" } }, { status: 401 });
      server.use(
        http.post("/api/auth/sign-out", async () => {
          await signedOut;
          return HttpResponse.json({ success: true });
        }),
        http.get("/api/me", async () => {
          await guarded;
          return refused();
        }),
        http.get("/api/notifications/unread-count", refused),
      );
      const visited: string[] = [];
      router.subscribe("onBeforeNavigate", (event) => visited.push(event.toLocation.href));
      await userEvent.click(screen.getByRole("button", { name: en.shell.userMenu }));
      await userEvent.click(await screen.findByRole("menuitem", { name: en.header.signOut }));
      await act(() => queryClient.invalidateQueries({ queryKey: ["notifications", "count"] }));
      if (guardFirst) {
        endGuard();
        await waitFor(() => expect(router.state.location.search).toHaveProperty("redirect"));
      }
      endSignOut();
      await waitFor(() => expect(visited).toContain("/login"));
      endGuard();
      expect(await screen.findByRole("button", { name: en.auth.login.submit })).toBeInTheDocument();
      await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
      expect(router.state.location.href).toBe("/login");
    },
  );

  it("a read that fails otherwise does not question the session", async () => {
    const { open } = serve([item(1)]);
    const { queryClient } = await open();
    await bell(unread(1));
    let sessions = 0;
    server.use(
      http.get("/api/me", () => {
        sessions += 1;
        return HttpResponse.json(me);
      }),
      http.get("/api/notifications/unread-count", () =>
        HttpResponse.json({ error: { code: "INTERNAL", message: "x" } }, { status: 500 }),
      ),
    );
    await act(() => queryClient.invalidateQueries({ queryKey: ["notifications", "count"] }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(sessions).toBe(0);
  });

  it("a session that ended leads to the login screen, with the way back", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { open } = serve([item(1)]);
    const { router, queryClient } = await open();
    const list = await openPanel(unread(1), user as unknown as typeof userEvent);
    await list.findByText("Task 1");
    let reads = 0;
    const ended = () => {
      reads += 1;
      return HttpResponse.json({ error: { code: "UNAUTHORIZED", message: "x" } }, { status: 401 });
    };
    server.use(
      http.get("/api/me", ended),
      http.get("/api/notifications", ended),
      http.get("/api/notifications/unread-count", ended),
    );
    act(() => vi.advanceTimersByTime(60_000));
    expect(await screen.findByRole("button", { name: en.auth.login.submit })).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ redirect: "/my-tasks" });
    expect(queryClient.getQueryCache().findAll({ queryKey: ["notifications"] })).toEqual([]);
    expect(screen.queryByText("Task 1")).not.toBeInTheDocument();
    const before = reads;
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(reads).toBe(before);
  });

  it("leads to the preferences and closes", async () => {
    await serve([]).open();
    const list = await openPanel(en.notifications.bell);
    const link = list.getByRole("link", { name: en.notifications.preferences });
    expect(link).toHaveAttribute("href", "/settings/notifications");
    await userEvent.click(link);
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: en.notifications.title }),
      ).not.toBeInTheDocument(),
    );
  });

  it("shows nothing of the previous account after signing out", async () => {
    const { api, open } = serve([item(1)]);
    const { router, queryClient } = await open();
    await openPanel(unread(1));
    await screen.findByText("Task 1");
    await userEvent.keyboard("{Escape}");
    server.use(
      http.post("/api/auth/sign-out", () => HttpResponse.json({ success: true })),
      http.post("/api/auth/sign-in/email", () => HttpResponse.json({ ok: true })),
      http.get("/api/me", () => HttpResponse.json({ ...me, id: "u2", name: "B" })),
    );
    await userEvent.click(screen.getByRole("button", { name: en.shell.userMenu }));
    await userEvent.click(await screen.findByRole("menuitem", { name: en.header.signOut }));
    await waitFor(() => expect(router.state.location.href).toBe("/login"));
    expect(queryClient.getQueryCache().findAll({ queryKey: ["notifications"] })).toEqual([]);
    api.items = [];
    await userEvent.type(await screen.findByLabelText(en.auth.login.email), "b@b.c");
    await userEvent.type(screen.getByLabelText(en.auth.login.password), "secret-password");
    await userEvent.click(screen.getByRole("button", { name: en.auth.login.submit }));
    const list = await openPanel(en.notifications.bell);
    expect(await list.findByText(en.notifications.empty)).toBeInTheDocument();
  });
});
