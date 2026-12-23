import { rm } from "node:fs/promises";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { createUser, signIn } from "../testing/factories";
import { type Ctx, harness, hookedStorage, MAX, PNG } from "./test-helpers";

/**
 * Un client qui commence un envoi puis cesse d'émettre sans fermer la connexion ne doit pas
 * garder la requête ouverte indéfiniment. `inject` n'a pas de socket : il faut un vrai port.
 */
describe("attachments: an upload that never ends is cut by REQUEST_TIMEOUT_MS", () => {
  let ctx: Ctx;
  let dir: string;
  let root: string;
  let port: number;
  let h: ReturnType<typeof harness>;

  beforeAll(async () => {
    const hs = await hookedStorage();
    dir = hs.dir;
    ctx = await createTestContext({
      storage: hs.storage,
      config: { ATTACHMENT_MAX_BYTES: MAX, REQUEST_TIMEOUT_MS: 500 },
    });
    await createUser(ctx, { email: "root@example.com", superAdmin: true });
    root = await signIn(ctx.app, "root@example.com");
    h = harness(ctx, root, dir, "to");
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    port = (ctx.app.server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    await ctx.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("closes the stalled request, answers 408 and keeps nothing", async () => {
    const s = await h.setup();
    const t = await s.task();
    const before = (await h.filesOnDisk()).length;
    const boundary = "----spstall";
    const head = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="source"\r\n\r\ndescription\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`,
    );
    const outcome = new Promise<{ status: number }>((resolve) => {
      let status = 0;
      const req = request(
        {
          host: "127.0.0.1",
          port,
          method: "POST",
          path: `/api/tasks/${t.id}/attachments`,
          headers: {
            cookie: s.cookie,
            "content-type": `multipart/form-data; boundary=${boundary}`,
            // Annonce plus que ce qui sera envoyé : le corps ne se termine jamais.
            "content-length": String(head.length + PNG.length + 1000),
          },
        },
        (res) => {
          status = res.statusCode ?? 0;
          res.resume();
        },
      );
      req.on("error", () => {});
      req.on("close", () => resolve({ status }));
      req.write(Buffer.concat([head, PNG]));
    });
    // Le serveur a commencé à écrire le fichier : la requête est bien en cours.
    await expect
      .poll(async () => (await h.filesOnDisk()).length, { timeout: 5000 })
      .toBe(before + 1);

    const stalled = Symbol("still open");
    const res = await Promise.race([
      outcome,
      new Promise<typeof stalled>((r) => setTimeout(() => r(stalled), 5000)),
    ]);
    expect(res).toEqual({ status: 408 });
    await expect.poll(async () => (await h.filesOnDisk()).length, { timeout: 5000 }).toBe(before);
    expect(await s.rows(t.id)).toEqual([]);
  });
});
