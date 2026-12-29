import { once } from "node:events";
import { type AddressInfo, createServer, type Socket } from "node:net";
import { onTestFinished } from "vitest";

/** Écoute sur un port libre jusqu'à la fin du test ; `closed` compte les connexions terminées. */
export async function tcpServer(onConnection: (socket: Socket) => void) {
  const sockets = new Set<Socket>();
  const state = { port: 0, closed: 0 };
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => {
      state.closed += 1;
      sockets.delete(socket);
    });
    onConnection(socket);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  state.port = (server.address() as AddressInfo).port;
  onTestFinished(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  return state;
}

/**
 * Serveur SMTP minimal. `answer` remplace la réponse à une ligne du client, ou au message entier
 * (`"."`) ; `"close"` coupe la connexion. `mails` : les messages acceptés, tels que reçus.
 */
export async function smtpServer(answer: (line: string) => string | undefined = () => undefined) {
  const mails: string[] = [];
  const server = await tcpServer((socket) => {
    let buffer = "";
    let inMessage = false;
    const reply = (line: string, usual: string) => {
      const text = answer(line) ?? usual;
      if (text === "close") socket.destroy();
      else socket.write(`${text}\r\n`);
      return text === usual;
    };
    socket.write("220 test\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk;
      for (;;) {
        const mark = inMessage ? "\r\n.\r\n" : "\r\n";
        const end = buffer.indexOf(mark);
        if (end < 0) return;
        const text = buffer.slice(0, end);
        buffer = buffer.slice(end + mark.length);
        if (inMessage) {
          inMessage = false;
          if (reply(".", "250 accepted")) mails.push(text);
        } else if (text === "DATA") {
          inMessage = reply(text, "354 go on");
        } else {
          reply(text, "250 ok");
        }
      }
    });
  });
  return { url: `smtp://127.0.0.1:${server.port}`, host: `127.0.0.1:${server.port}`, mails };
}
