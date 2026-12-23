import { randomBytes } from "node:crypto";
import { rm } from "node:fs/promises";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "../testing/context";
import { createUser, signIn } from "../testing/factories";
import { type Ctx, harness, hookedStorage, MAX, multipart, PNG } from "./test-helpers";

/**
 * Un navigateur n'écoute la réponse qu'une fois son corps parti : un refus qui laisse la fin du
 * corps non lue ne lui parvient qu'à la fermeture de la connexion. `inject` n'a pas de socket,
 * il faut donc un vrai port et un client qui dit si tout son corps a été absorbé.
 */
describe("attachments: a refused upload still drains the request body", () => {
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
      config: { ATTACHMENT_MAX_BYTES: 64 * MAX },
    });
    await createUser(ctx, { email: "root@example.com", superAdmin: true });
    root = await signIn(ctx.app, "root@example.com");
    h = harness(ctx, root, dir, "dr");
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    port = (ctx.app.server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    await ctx.close();
    await rm(dir, { recursive: true, force: true });
  });

  /** Envoie le corps et rend le statut, et si le corps entier est parti avant `boundMs`. */
  function post(
    taskId: string,
    cookie: string,
    body: ReturnType<typeof multipart>,
    boundMs = 4000,
  ) {
    return new Promise<{ status: number; sentAll: boolean }>((resolve, reject) => {
      let status = 0;
      let sentAll = false;
      const finish = () => {
        clearTimeout(timer);
        req.destroy();
        resolve({ status, sentAll });
      };
      const timer = setTimeout(finish, boundMs);
      const req = request(
        {
          host: "127.0.0.1",
          port,
          method: "POST",
          path: `/api/tasks/${taskId}/attachments`,
          headers: {
            cookie,
            "content-type": body.contentType,
            "content-length": body.payload.length,
          },
        },
        (res) => {
          status = res.statusCode ?? 0;
          res.resume();
          res.on("end", () => sentAll && finish());
        },
      );
      req.on("finish", () => {
        sentAll = true;
        if (status) finish();
      });
      req.on("error", reject);
      req.end(body.payload);
    });
  }

  const big = randomBytes(20 * MAX);

  it.each([
    ["a refused type", "installeur.dmg", [["source", "description"]] as [string, string][], "root"],
    [
      "a refused permission",
      "capture.png",
      [["source", "description"]] as [string, string][],
      "commenteur",
    ],
    ["an invalid source", "capture.png", [["source", "profile"]] as [string, string][], "root"],
  ])("answers %s with its 4xx and the whole body read", async (_n, name, fields, who) => {
    const s = await h.setup();
    const t = await s.task();
    const cookie = who === "root" ? s.cookie : (await s.member(who)).cookie;
    const content = name.endsWith(".dmg") ? big : Buffer.concat([PNG, big]);
    const res = await post(t.id, cookie, multipart(fields, { name, content }));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(res.sentAll).toBe(true);
    // The server keeps serving afterwards.
    const ok = await post(
      t.id,
      s.cookie,
      multipart([["source", "description"]], { name: "a.png", content: PNG }),
    );
    expect(ok.status).toBe(201);
  });
});
