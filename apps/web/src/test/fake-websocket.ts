import { vi } from "vitest";

/** A WebSocket the test drives by hand: `FakeWebSocket.instances` lists every socket the code opened. */
export class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  static install() {
    FakeWebSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeWebSocket);
  }
  static get last() {
    return FakeWebSocket.instances[FakeWebSocket.instances.length - 1] as FakeWebSocket;
  }

  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  closed = false;
  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.();
  }
  /** Sends a server message (an object is JSON-encoded, a string goes as is). */
  receive(message: unknown) {
    this.onmessage?.({ data: typeof message === "string" ? message : JSON.stringify(message) });
  }
  /** The server (or the network) ends the connection. */
  drop(code = 1006) {
    this.closed = true;
    this.onclose?.({ code });
  }
}
