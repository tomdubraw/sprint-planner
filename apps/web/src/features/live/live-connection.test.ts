import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeWebSocket } from "../../test/fake-websocket";
import { openLive } from "./live-connection";

function open() {
  const handlers = {
    onMessage: vi.fn(),
    onReconnect: vi.fn(),
    onRefused: vi.fn(),
    onRevoked: vi.fn(),
    onDown: vi.fn(),
  };
  const close = openLive("p1", handlers);
  return { ...handlers, close };
}

/** Drops the current socket and returns how many ms pass before the next one is opened. */
function retryDelay() {
  const count = FakeWebSocket.instances.length;
  FakeWebSocket.last.drop(1006);
  let ms = 0;
  while (FakeWebSocket.instances.length === count && ms < 60_000) {
    vi.advanceTimersByTime(1);
    ms++;
  }
  return ms;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(1);
  FakeWebSocket.install();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("live connection", () => {
  it("connects to the project's live route on the page's origin, ws: for http and wss: for https", () => {
    open();
    expect(FakeWebSocket.last.url).toBe(`ws://${window.location.host}/api/projects/p1/live`);
    vi.stubGlobal("location", { protocol: "https:", host: "app.example.com" });
    open();
    expect(FakeWebSocket.last.url).toBe("wss://app.example.com/api/projects/p1/live");
  });

  it("passes valid messages on and ignores unknown or malformed ones", () => {
    const { onMessage } = open();
    const socket = FakeWebSocket.last;
    socket.receive({ type: "project" });
    socket.receive({ type: "task", taskId: "t1" });
    socket.receive({ type: "workspace" });
    socket.receive({ type: "other" });
    socket.receive({ type: "task" });
    socket.receive({ type: "task", taskId: 1 });
    socket.receive({ type: "other", taskId: "t1" });
    socket.receive("not json");
    socket.receive("null");
    expect(onMessage.mock.calls.map(([m]) => m)).toEqual([
      { type: "project" },
      { type: "task", taskId: "t1" },
      { type: "workspace" },
    ]);
  });

  it("retries after 1 s, doubling up to 30 s, and starts over once connected", () => {
    open();
    expect([1, 2, 3, 4, 5, 6, 7].map(retryDelay)).toEqual([
      1000, 2000, 4000, 8000, 16_000, 30_000, 30_000,
    ]);
    FakeWebSocket.last.open();
    expect(retryDelay()).toBe(1000);
  });

  it("shortens the delay by a random part, never past the cap", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    expect(retryDelay()).toBe(800);
  });

  it("refreshes on a reconnection but not on the first opening", () => {
    const { onReconnect } = open();
    FakeWebSocket.last.open();
    expect(onReconnect).not.toHaveBeenCalled();
    retryDelay();
    FakeWebSocket.last.open();
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });

  it("refreshes when the first attempt failed (a refused handshake closes with 1006) and a later one opens", () => {
    const { onReconnect } = open();
    retryDelay();
    FakeWebSocket.last.open();
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });

  it.each([4401, 4404])("does not retry after %i and reports it", (code) => {
    const { onRevoked } = open();
    FakeWebSocket.last.open();
    FakeWebSocket.last.drop(code);
    vi.advanceTimersByTime(120_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(onRevoked).toHaveBeenCalledWith(code);
  });

  it("reports a connection down for 10 s, whatever the retries, until it opens again", () => {
    const { onDown } = open();
    FakeWebSocket.last.open();
    onDown.mockClear();
    FakeWebSocket.last.drop(1006);
    vi.advanceTimersByTime(4000);
    FakeWebSocket.last.drop(1006);
    vi.advanceTimersByTime(5999);
    expect(onDown).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onDown.mock.calls).toEqual([[true]]);
    FakeWebSocket.last.open();
    expect(onDown.mock.calls).toEqual([[true], [false]]);
    vi.advanceTimersByTime(60_000);
    expect(onDown).toHaveBeenCalledTimes(2);
  });

  it("reports nothing for a loss repaired in time, and starts over at the next one", () => {
    const { onDown } = open();
    FakeWebSocket.last.open();
    for (let i = 0; i < 3; i++) {
      FakeWebSocket.last.drop(1006);
      vi.advanceTimersByTime(6000);
      FakeWebSocket.last.open();
    }
    expect(onDown).not.toHaveBeenCalledWith(true);
  });

  it("reports a connection that never opens, even one left hanging", () => {
    const { onDown } = open();
    vi.advanceTimersByTime(10_000);
    expect(onDown).toHaveBeenCalledWith(true);
  });

  it("reports nothing once stopped, nor after a revocation", () => {
    const stopped = open();
    stopped.close();
    const revoked = open();
    FakeWebSocket.last.open();
    FakeWebSocket.last.drop(4404);
    vi.advanceTimersByTime(60_000);
    expect(stopped.onDown).not.toHaveBeenCalledWith(true);
    expect(revoked.onDown).not.toHaveBeenCalledWith(true);
  });

  it("closes the socket and never retries once stopped", () => {
    const { close, onRevoked, onMessage } = open();
    const socket = FakeWebSocket.last;
    socket.open();
    close();
    expect(socket.closed).toBe(true);
    socket.receive({ type: "project" });
    socket.drop(1006);
    vi.advanceTimersByTime(120_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(onMessage).not.toHaveBeenCalled();
    expect(onRevoked).not.toHaveBeenCalled();
  });

  it("cancels a pending retry when stopped", () => {
    const { close } = open();
    FakeWebSocket.last.drop(1006);
    close();
    vi.advanceTimersByTime(120_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("reports an attempt that closed without ever opening, and only that", () => {
    const { onRefused } = open();
    FakeWebSocket.last.drop(1006);
    expect(onRefused).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    FakeWebSocket.last.open();
    FakeWebSocket.last.drop(1006);
    expect(onRefused).toHaveBeenCalledTimes(1);
  });
});
