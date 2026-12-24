import type { FastifyInstance } from "fastify";
import WebSocket from "ws";

export type LiveMessage = { type: string; taskId?: string };

export type LiveClient = {
  ws: WebSocket;
  /** Tous les messages reçus, dans l'ordre. */
  received: LiveMessage[];
  /** Prochain message non consommé ; échoue après 5 s. */
  next(): Promise<LiveMessage>;
  /** Code de fermeture, une fois la connexion fermée. */
  closed: Promise<number>;
};

export type LiveRefusal = { status: number; body: { error?: { code: string; message?: string } } };

/** Démarre le serveur sur un port libre et renvoie l'URL de base (`ws://…`). */
export async function listenLive(app: FastifyInstance): Promise<string> {
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("no address");
  return `ws://127.0.0.1:${address.port}`;
}

/** Ouvre `path` ; renvoie le client, ou le refus HTTP (statut et corps) si l'upgrade échoue. */
export function openLive(
  base: string,
  path: string,
  opts: { cookie?: string; origin?: string; autoPong?: boolean } = {},
): Promise<LiveClient | LiveRefusal> {
  const headers: Record<string, string> = {};
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.origin) headers.origin = opts.origin;
  const ws = new WebSocket(`${base}${path}`, { headers, autoPong: opts.autoPong ?? true });
  const received: LiveMessage[] = [];
  const waiting: ((m: LiveMessage) => void)[] = [];
  ws.on("message", (data) => {
    const message = JSON.parse(data.toString()) as LiveMessage;
    const waiter = waiting.shift();
    if (waiter) waiter(message);
    else received.push(message);
  });
  const closed = new Promise<number>((resolve) => ws.on("close", (code) => resolve(code)));
  const all: LiveMessage[] = [];
  ws.on("message", (data) => all.push(JSON.parse(data.toString())));
  const client: LiveClient = {
    ws,
    received: all,
    closed,
    next: () => {
      const queued = received.shift();
      if (queued) return Promise.resolve(queued);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("no live message within 5 s")), 5000);
        waiting.push((m) => {
          clearTimeout(timer);
          resolve(m);
        });
      });
    },
  };
  return new Promise((resolve, reject) => {
    ws.once("open", () => resolve(client));
    ws.once("unexpected-response", (_req, res) => {
      let raw = "";
      res.on("data", (chunk) => {
        raw += chunk;
      });
      res.on("end", () =>
        resolve({ status: res.statusCode ?? 0, body: raw ? JSON.parse(raw) : {} }),
      );
    });
    ws.once("error", (error) => {
      if (ws.readyState === WebSocket.CLOSED) reject(error);
    });
  });
}

export async function connectLive(
  base: string,
  path: string,
  opts?: Parameters<typeof openLive>[2],
): Promise<LiveClient> {
  const result = await openLive(base, path, opts);
  if (!("ws" in result)) throw new Error(`live refused: ${result.status}`);
  return result;
}
