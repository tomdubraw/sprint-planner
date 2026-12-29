import { setImmediate as nextMacrotask } from "node:timers/promises";
import {
  MutationObserver,
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { type ReactNode, StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api/client";
import { FakeWebSocket } from "../../test/fake-websocket";
import { useLiveProject, usePauseLive } from "./use-live-project";

let client: QueryClient;

const keys = {
  board: ["projects", "p1", "board"],
  otherProject: ["projects", "p2", "board"],
  task: ["tasks", "t1"],
  comments: ["tasks", "t1", "comments"],
  attachments: ["tasks", "t1", "attachments"],
  activity: ["tasks", "t1", "activity"],
  otherComments: ["tasks", "t2", "comments"],
  sprint: ["sprints", "s1"],
  workspaces: ["workspaces"],
  members: ["workspaces", "w1", "members"],
  sidebarProjects: ["workspaces", "w1", "projects"],
  notifications: ["notifications", "count"],
  me: ["me"],
};
const invalidated = () =>
  Object.entries(keys)
    .filter(([, key]) => client.getQueryState(key)?.isInvalidated)
    .map(([name]) => name);

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
function mount(active = false, strict = false, enabled = true) {
  return renderHook(
    ({ paused }: { paused: boolean }) => {
      useLiveProject("p1", enabled);
      usePauseLive(paused);
    },
    {
      initialProps: { paused: active },
      wrapper: strict
        ? ({ children }) => <StrictMode>{wrapper({ children })}</StrictMode>
        : wrapper,
    },
  );
}
const signal = (message: unknown) => act(() => FakeWebSocket.last.receive(message));
const tick = (ms: number) => act(() => vi.advanceTimersByTime(ms));
/** A write in flight, finished by the returned function. */
function startWrite() {
  let finish = () => {};
  const promise = new Promise<void>((resolve) => {
    finish = resolve;
  });
  void new MutationObserver(client, { mutationFn: () => promise }).mutate();
  return () => act(async () => finish());
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeWebSocket.install();
  client = new QueryClient();
  for (const key of Object.values(keys)) client.setQueryData(key, "data");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("useLiveProject", () => {
  it("a project signal refreshes the project and every task, nothing else", async () => {
    mount();
    await signal({ type: "project" });
    await tick(0);
    expect(invalidated()).toEqual([
      "board",
      "task",
      "comments",
      "attachments",
      "activity",
      "otherComments",
      "sprint",
      "notifications",
    ]);
  });

  it("a task signal refreshes only that task's comments, attachments and activity, and the bell", async () => {
    mount();
    await signal({ type: "task", taskId: "t1" });
    await tick(0);
    expect(invalidated()).toEqual(["comments", "attachments", "activity", "notifications"]);
  });

  it("a workspace signal refreshes the workspaces, the project and the tasks", async () => {
    mount();
    await signal({ type: "workspace" });
    await tick(0);
    expect(invalidated()).toEqual([
      "board",
      "task",
      "comments",
      "attachments",
      "activity",
      "otherComments",
      "sprint",
      "workspaces",
      "members",
      "sidebarProjects",
      "notifications",
    ]);
  });

  it("ignores unknown and malformed messages", async () => {
    mount();
    await signal({ type: "nope" });
    await signal("{");
    await tick(2000);
    expect(invalidated()).toEqual([]);
  });

  it("ten signals in a burst give one refetch", async () => {
    const spy = vi.spyOn(client, "invalidateQueries");
    mount();
    for (let i = 0; i < 10; i++) await signal({ type: "project" });
    await tick(2000);
    // The project's queries, the tasks, the sprints and the notifications, once each.
    expect(spy).toHaveBeenCalledTimes(4);
  });

  it("refreshes at most every 500 ms yet never starves under a steady flow of signals", async () => {
    const spy = vi.spyOn(client, "invalidateQueries");
    mount();
    // A signal every 100 ms for 2 s: a debounce would never fire.
    for (let i = 0; i < 20; i++) {
      await signal({ type: "project" });
      await tick(100);
    }
    const flushes = spy.mock.calls.length / 4;
    expect(flushes).toBeGreaterThanOrEqual(3);
    expect(flushes).toBeLessThanOrEqual(5);
  });

  it("holds the refresh while a write is in flight and runs it once after", async () => {
    const spy = vi.spyOn(client, "invalidateQueries");
    mount();
    const finish = startWrite();
    await signal({ type: "project" });
    await tick(5000);
    expect(spy).not.toHaveBeenCalled();
    await finish();
    await tick(0);
    expect(spy).toHaveBeenCalledTimes(4);
    await tick(5000);
    expect(spy).toHaveBeenCalledTimes(4);
  });

  it("holds the refresh during a drag, and the drop's write keeps holding it", async () => {
    const spy = vi.spyOn(client, "invalidateQueries");
    const view = mount(true);
    act(() => FakeWebSocket.last.open());
    await signal({ type: "project" });
    await tick(5000);
    expect(spy).not.toHaveBeenCalled();
    // The drop ends the drag and starts its move in the same event.
    const finish = startWrite();
    view.rerender({ paused: false });
    await tick(5000);
    expect(spy).not.toHaveBeenCalled();
    await finish();
    await tick(0);
    expect(spy).toHaveBeenCalledTimes(4);
  });

  it("holds the refresh while the tab is hidden, keeps the socket, and runs it once the tab shows again", async () => {
    const spy = vi.spyOn(client, "invalidateQueries");
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    mount();
    await signal({ type: "project" });
    await tick(5000);
    expect(spy).not.toHaveBeenCalled();
    expect(FakeWebSocket.last.closed).toBe(false);
    visibility.mockReturnValue("visible");
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await tick(0);
    expect(spy).toHaveBeenCalledTimes(4);
    await tick(5000);
    expect(spy).toHaveBeenCalledTimes(4);
    visibility.mockRestore();
  });

  it("refreshes once the drag is over when nothing is written", async () => {
    const view = mount(true);
    await signal({ type: "project" });
    await tick(5000);
    expect(invalidated()).toEqual([]);
    view.rerender({ paused: false });
    await tick(0);
    expect(invalidated()).toContain("board");
  });

  it("refreshes everything on a reconnection, nothing on the first opening", async () => {
    mount();
    act(() => FakeWebSocket.last.open());
    await tick(5000);
    expect(invalidated()).toEqual([]);
    act(() => FakeWebSocket.last.drop(1006));
    await tick(1000);
    act(() => FakeWebSocket.last.open());
    await tick(0);
    expect(invalidated()).toEqual(Object.keys(keys));
  });

  it("on 4404 refreshes the project, workspaces and bell at once and never retries", async () => {
    mount();
    act(() => FakeWebSocket.last.drop(4404));
    expect(invalidated()).toEqual([
      "board",
      "workspaces",
      "members",
      "sidebarProjects",
      "notifications",
    ]);
    // Only a lost session (4401) reloads the session.
    expect(client.getQueryData(keys.me)).toBe("data");
    await tick(120_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("on 4401 also reloads the session", async () => {
    mount();
    act(() => FakeWebSocket.last.drop(4401));
    expect(client.getQueryData(keys.me)).toBeUndefined();
    expect(invalidated()).toEqual([
      "board",
      "workspaces",
      "members",
      "sidebarProjects",
      "notifications",
    ]);
  });

  it("leaving the page closes the socket, stops the retries and drops what was waiting", async () => {
    const view = mount();
    const socket = FakeWebSocket.last;
    await signal({ type: "project" });
    act(() => socket.drop(1006));
    view.unmount();
    await tick(120_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(socket.closed).toBe(true);
    expect(invalidated()).toEqual([]);
  });

  it("under StrictMode's double mount leaves one open socket and retries nothing after unmount", async () => {
    const view = mount(false, true);
    expect(FakeWebSocket.instances.filter((s) => !s.closed)).toHaveLength(1);
    for (const socket of FakeWebSocket.instances) act(() => socket.drop(1006));
    await tick(1000);
    expect(FakeWebSocket.instances.filter((s) => !s.closed)).toHaveLength(1);
    view.unmount();
    expect(FakeWebSocket.instances.filter((s) => !s.closed)).toHaveLength(0);
    const count = FakeWebSocket.instances.length;
    await tick(120_000);
    expect(FakeWebSocket.instances).toHaveLength(count);
  });

  it("does not connect while disabled", () => {
    mount(false, false, false);
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it("after a revocation, reopens once the project can be read again, never sooner than 10 s", async () => {
    mount();
    act(() => FakeWebSocket.last.drop(4404));
    await tick(120_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    act(() => client.setQueryData(["projects", "p1"], { id: "p1" }));
    expect(FakeWebSocket.instances).toHaveLength(2);
    // Revoked again at once: a new read does not reopen before the interval is over.
    act(() => FakeWebSocket.last.drop(4404));
    act(() => client.setQueryData(["projects", "p1"], { id: "p1" }));
    expect(FakeWebSocket.instances).toHaveLength(2);
    await tick(10_000);
    expect(FakeWebSocket.instances).toHaveLength(3);
    // Only one reopening per revocation, however long after.
    act(() => client.setQueryData(["projects", "p1"], { id: "p1" }));
    await tick(10_000);
    expect(FakeWebSocket.instances).toHaveLength(3);
    // Read exactly 10 s after the last opening: nothing left to wait for.
    act(() => FakeWebSocket.last.drop(4404));
    act(() => client.setQueryData(["projects", "p1"], { id: "p1" }));
    expect(FakeWebSocket.instances).toHaveLength(4);
  });

  it("after a revocation, only a successful read of this very project reopens the connection", async () => {
    act(() => client.setQueryData(["projects", "p1"], { id: "p1" }));
    mount();
    // Nothing was revoked: reading the project changes nothing.
    act(() => client.setQueryData(["projects", "p1"], { id: "p1" }));
    await tick(10_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    // Revoking marks the project's read as stale, which is no read either.
    act(() => FakeWebSocket.last.drop(4404));
    await tick(120_000);
    act(() => {
      client.setQueryData(["projects", "p2"], { id: "p2" });
      client.setQueryData(["workspaces", "p1"], { id: "p1" });
      client.setQueryData(["tasks", "p1"], { id: "p1" });
      client.setQueryData(["projects", "p1", "board"], { id: "p1" });
    });
    await act(async () => {
      await client
        .fetchQuery({
          queryKey: ["projects", "p1"],
          queryFn: () => Promise.reject(new ApiError(500)),
          retry: false,
        })
        .catch(() => {});
    });
    await tick(10_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    act(() => client.setQueryData(["projects", "p1"], { id: "p1" }));
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it("opens nothing after leaving the page, whether the project is read again or a reopening was waiting", async () => {
    const view = mount();
    act(() => FakeWebSocket.last.drop(4404));
    view.unmount();
    act(() => client.setQueryData(["projects", "p1"], { id: "p1" }));
    await tick(120_000);
    expect(FakeWebSocket.instances).toHaveLength(1);

    const second = mount();
    act(() => FakeWebSocket.last.drop(4404));
    // Read at once: the reopening waits for the interval.
    act(() => client.setQueryData(["projects", "p1"], { id: "p1" }));
    second.unmount();
    await tick(120_000);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it("after leaving the page, the end of a write refreshes nothing", async () => {
    const view = mount();
    const finish = startWrite();
    await signal({ type: "project" });
    await tick(5000);
    view.unmount();
    await finish();
    await tick(5000);
    expect(invalidated()).toEqual([]);
  });

  it("after leaving the page, the tab showing again refreshes nothing", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const view = mount();
    await signal({ type: "project" });
    await tick(5000);
    view.unmount();
    visibility.mockReturnValue("visible");
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await tick(5000);
    expect(invalidated()).toEqual([]);
  });

  it("after leaving the page, the end of a drag refreshes nothing", async () => {
    const drag = renderHook(() => usePauseLive(true));
    const view = mount();
    await signal({ type: "project" });
    await tick(5000);
    view.unmount();
    drag.unmount();
    await tick(5000);
    expect(invalidated()).toEqual([]);
  });

  it("a write that ends with nothing waiting does not delay the next signal", async () => {
    mount();
    const finish = startWrite();
    await finish();
    await tick(0);
    await signal({ type: "project" });
    await tick(0);
    expect(invalidated()).toContain("board");
  });

  it("a refresh does not carry over: a task signal after a project signal refreshes only that task", async () => {
    const spy = vi.spyOn(client, "invalidateQueries");
    mount();
    await signal({ type: "project" });
    await tick(0);
    expect(spy).toHaveBeenCalledTimes(4);
    await signal({ type: "task", taskId: "t1" });
    await tick(1000);
    expect(spy).toHaveBeenCalledTimes(8);
  });

  /** Watches the comments of t1, whose reads each last `ms`; `reads.failing` makes them fail. */
  function slowComments(ms: number) {
    client.removeQueries({ queryKey: keys.comments });
    const reads = { count: 0, failing: false };
    const observer = new QueryObserver(client, {
      queryKey: keys.comments,
      retry: false,
      staleTime: Number.POSITIVE_INFINITY,
      queryFn: async () => {
        const read = ++reads.count;
        await new Promise((resolve) => setTimeout(resolve, ms));
        if (reads.failing) throw new Error("down");
        return `read ${read}`;
      },
    });
    return { reads, stop: observer.subscribe(() => {}) };
  }
  const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  it("signals received during the first load of a query have it read once more", async () => {
    const { reads, stop } = slowComments(3_000);
    mount();
    act(() => FakeWebSocket.last.open());
    await signal({ type: "task", taskId: "t1" });
    await later(1_000);
    await signal({ type: "project" });
    await later(1_000);
    // The first read is left to finish: it may have been answered before the change.
    expect(reads.count).toBe(1);
    await later(1_000);
    expect(client.getQueryData(keys.comments)).toBe("read 1");
    await later(3_000);
    expect(client.getQueryData(keys.comments)).toBe("read 2");
    await later(10_000);
    expect(reads.count).toBe(2);
    stop();
  });

  it("a first load that fails after a signal is tried once more, no more", async () => {
    const { reads, stop } = slowComments(1_000);
    reads.failing = true;
    mount();
    act(() => FakeWebSocket.last.open());
    await signal({ type: "task", taskId: "t1" });
    await later(20_000);
    expect(reads.count).toBe(2);
    stop();
  });

  it("a first load no signal concerns is read once", async () => {
    const { reads, stop } = slowComments(1_000);
    mount();
    act(() => FakeWebSocket.last.open());
    await signal({ type: "task", taskId: "t2" });
    await later(20_000);
    expect(reads.count).toBe(1);
    stop();
  });

  it("a refused attempt does not need the session to have been read before", async () => {
    mount();
    client.removeQueries({ queryKey: keys.me });
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    act(() => FakeWebSocket.last.drop(1006));
    await tick(0);
    await nextMacrotask();
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("an attempt that closes without ever opening refreshes the project and the session", async () => {
    mount();
    act(() => FakeWebSocket.last.drop(1006));
    await tick(0);
    expect(invalidated()).toEqual(["board", "me"]);
  });

  /** Runs `ms` and returns how many times the whole page was refreshed meanwhile. */
  async function refreshesDuring(ms: number) {
    const spy = vi.spyOn(client, "invalidateQueries");
    await tick(ms);
    const count = spy.mock.calls.filter(([f]) => Object.keys(f ?? {}).length === 0).length;
    spy.mockRestore();
    return count;
  }

  it("without a connection, refreshes everything after 10 s then every 15 s, until it opens", async () => {
    mount();
    expect(await refreshesDuring(9_999)).toBe(0);
    // The refresh itself is a timer set by the poll: 1 ms later.
    expect(await refreshesDuring(2)).toBe(1);
    expect(await refreshesDuring(14_998)).toBe(0);
    expect(await refreshesDuring(2)).toBe(1);
    expect(await refreshesDuring(30_000)).toBe(2);
    act(() => FakeWebSocket.last.open());
    expect(await refreshesDuring(60_000)).toBe(0);
  });

  it("without a connection, a hidden tab or a write holds the refreshes, then one catches up", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    mount();
    expect(await refreshesDuring(60_000)).toBe(0);
    visibility.mockReturnValue("visible");
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(await refreshesDuring(0)).toBe(1);
    const finish = startWrite();
    expect(await refreshesDuring(14_000)).toBe(0);
    expect(await refreshesDuring(14_000)).toBe(0);
    await finish();
    expect(await refreshesDuring(0)).toBe(1);
  });

  it("without a connection, a read slower than the refresh interval still completes", async () => {
    // Only a query that already holds data has its running read cancelled by a refresh.
    client.setQueryData(["projects", "p1"], "cached");
    let reads = 0;
    const observer = new QueryObserver(client, {
      queryKey: ["projects", "p1"],
      staleTime: Number.POSITIVE_INFINITY,
      queryFn: async () => {
        const read = ++reads;
        await new Promise((resolve) => setTimeout(resolve, 20_000));
        return `read ${read}`;
      },
    });
    const unsubscribe = observer.subscribe(() => {});
    mount();
    // Attempts are refused too, as a proxy that blocks WebSockets does.
    act(() => FakeWebSocket.last.drop(1006));
    await tick(10_000);
    const slow = reads;
    for (let i = 0; i < 4; i++) {
      await tick(5_000);
      act(() => FakeWebSocket.last.drop(1006));
    }
    await tick(1_000);
    expect(client.getQueryData(["projects", "p1"])).toBe(`read ${slow}`);
    unsubscribe();
  });

  it("without a connection, nothing is refreshed after leaving the page", async () => {
    const view = mount();
    await tick(10_000);
    view.unmount();
    expect(await refreshesDuring(60_000)).toBe(0);
  });

  it("holds that refresh while the tab is hidden", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    mount();
    act(() => FakeWebSocket.last.drop(1006));
    await tick(5000);
    expect(invalidated()).toEqual([]);
    visibility.mockReturnValue("visible");
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await tick(0);
    expect(invalidated()).toEqual(["board", "me"]);
  });
});
