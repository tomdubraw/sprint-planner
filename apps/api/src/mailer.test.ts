import { describe, expect, it, vi } from "vitest";
import { SmtpMailer } from "./mailer";
import { smtpServer, tcpServer } from "./testing/smtp-server";

const message = { to: "ann@example.com", subject: "Sujet", text: "Texte", html: "<p>Texte</p>" };
const DEADLINE_MS = 300;

describe("SMTP mailer", () => {
  it("delivers a message", async () => {
    const smtp = await smtpServer();
    await new SmtpMailer(smtp.url).send(message);
    expect(smtp.mails).toHaveLength(1);
    expect(smtp.mails[0]).toContain("To: ann@example.com");
    expect(smtp.mails[0]).toContain("From: Sprint Planner <no-reply@sprint-planner.local>");
  });

  it("gives up on a server that stays silent, and closes the connection", async () => {
    const server = await tcpServer(() => {});
    const mailer = new SmtpMailer(`smtp://127.0.0.1:${server.port}`, undefined, DEADLINE_MS);
    await expect(mailer.send(message)).rejects.toMatchObject({ code: "EABORT" });
    await vi.waitFor(() => expect(server.closed).toBe(1));
  });

  it("gives up on a server that drips bytes, and closes the connection", async () => {
    const server = await tcpServer((socket) => {
      const drip = setInterval(() => socket.write("2"), 20);
      socket.on("close", () => clearInterval(drip));
    });
    const mailer = new SmtpMailer(`smtp://127.0.0.1:${server.port}`, undefined, DEADLINE_MS);
    await expect(mailer.send(message)).rejects.toMatchObject({ code: "EABORT" });
    await vi.waitFor(() => expect(server.closed).toBe(1));
  });
});
