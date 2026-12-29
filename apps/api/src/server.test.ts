import { spawn } from "node:child_process";
import { once } from "node:events";
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from "vitest";
import { digestHarness } from "./notifications/digest-helpers";
import { notificationFixtures } from "./notifications/test-helpers";
import { createTestContext, type TestContext } from "./testing/context";
import { smtpServer } from "./testing/smtp-server";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());

// Dure plus de 30 s : l'écart réel entre deux passes.
it("sends digests by itself, and again after a pass that failed", { timeout: 90_000 }, async () => {
  const f = await notificationFixtures(ctx);
  const s = await f.setup();
  for (const who of [f.ann, f.bob]) await s.task(f.owner, { assigneeId: who.id });
  await digestHarness(ctx).elapse(15);
  let failed = 0;
  const smtp = await smtpServer((line) => {
    if (!line.startsWith("MAIL") || failed > 0) return undefined;
    failed += 1;
    return "close";
  });
  const config = ctx.app.deps.config;
  const server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    cwd: new URL("..", import.meta.url),
    env: {
      PATH: process.env.PATH,
      PORT: "0",
      DATABASE_URL: config.DATABASE_URL,
      APP_URL: config.APP_URL,
      API_URL: config.API_URL,
      AUTH_SECRET: config.AUTH_SECRET,
      STORAGE_DIR: ctx.storageDir,
      SMTP_URL: smtp.url,
    },
    stdio: "ignore",
  });
  const exited = once(server, "exit");
  onTestFinished(async () => {
    server.kill();
    await exited;
  });
  await vi.waitFor(() => expect(smtp.mails).toHaveLength(1), { timeout: 60_000, interval: 200 });
  expect(failed).toBe(1);
  expect(smtp.mails[0]).toContain(`To: ${f.bob.email}`);
});
