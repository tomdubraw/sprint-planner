export type LiveMessage =
  { type: "project" } | { type: "task"; taskId: string } | { type: "workspace" };

const FIRST_DELAY_MS = 1000;
const MAX_DELAY_MS = 30_000;
/** Without a connection for this long, the screen may be out of date: the user is told. */
const DOWN_MS = 10_000;
/** Close codes the API uses for an ended session and a lost access: retrying cannot help. */
const REVOKED = new Set([4401, 4404]);

function parse(data: unknown): LiveMessage | null {
  if (typeof data !== "string") return null;
  let message: unknown;
  try {
    message = JSON.parse(data);
  } catch {
    return null;
  }
  const { type, taskId } = (message ?? {}) as { type?: unknown; taskId?: unknown };
  if (type === "project" || type === "workspace") return { type };
  if (type === "task" && typeof taskId === "string") return { type, taskId };
  return null;
}

/**
 * Keeps one WebSocket open on the project's live route, retrying with a growing delay.
 * Returns the function that stops it for good.
 */
export function openLive(
  projectId: string,
  handlers: {
    onMessage: (message: LiveMessage) => void;
    /** The connection is back after a loss: signals may have been missed. */
    onReconnect: () => void;
    /** An attempt ended without ever opening: a refused handshake (no access, no session) or a dead network. */
    onRefused: () => void;
    /** The server ended the connection for good (4401 session, 4404 access). */
    onRevoked: (code: number) => void;
    /** True once the connection has been missing for `DOWN_MS`, false when it opens. */
    onDown: (down: boolean) => void;
  },
): () => void {
  const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
  const url = `${scheme}//${window.location.host}/api/projects/${encodeURIComponent(projectId)}/live`;
  let socket: WebSocket | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let downTimer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let lost = false;
  let stopped = false;

  function watchDown() {
    downTimer ??= setTimeout(() => handlers.onDown(true), DOWN_MS);
  }

  function connect() {
    const ws = new WebSocket(url);
    socket = ws;
    let opened = false;
    ws.onopen = () => {
      opened = true;
      attempt = 0;
      clearTimeout(downTimer);
      downTimer = undefined;
      handlers.onDown(false);
      if (!lost) return;
      lost = false;
      handlers.onReconnect();
    };
    ws.onmessage = (event) => {
      const message = parse(event.data);
      if (message) handlers.onMessage(message);
    };
    // A handshake the server refuses also ends here, with code 1006: same retry.
    ws.onclose = (event) => {
      if (stopped) return;
      if (REVOKED.has(event.code)) {
        stopped = true;
        handlers.onRevoked(event.code);
        return;
      }
      lost = true;
      watchDown();
      if (!opened) handlers.onRefused();
      const base = Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * 2 ** attempt++);
      timer = setTimeout(connect, base * (0.8 + 0.2 * Math.random()));
    };
  }
  watchDown();
  connect();

  return () => {
    stopped = true;
    clearTimeout(timer);
    clearTimeout(downTimer);
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onclose = null;
    socket.close();
  };
}
