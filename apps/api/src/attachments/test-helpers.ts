import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { createId } from "@paralleldrive/cuid2";
import { schema } from "@sp/db";
import { eq } from "drizzle-orm";
import { expect } from "vitest";
import type { createTestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { DiskStorage } from "./disk-storage";
import type { Storage } from "./storage";

export type Ctx = Awaited<ReturnType<typeof createTestContext>>;
export type Task = { id: string; projectId: string };
export type Attachment = {
  id: string;
  taskId: string;
  source: string;
  uploaderId: string;
  uploaderIsSuperAdmin: boolean;
  filename: string;
  kind: string;
  mimeType: string;
  size: number;
  createdAt: string;
  canDelete: boolean;
};

export const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("rest of the image"),
]);
export const MAX = 1024 * 1024;

/** Corps multipart écrit à la main : les champs d'abord, le fichier ensuite. */
export function multipart(
  fields: [string, string][],
  file?: { name: string; content: Buffer; field?: string },
) {
  const boundary = `----sp${createId()}`;
  const parts: Buffer[] = [];
  for (const [name, value] of fields) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      ),
    );
  }
  if (file) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.field ?? "file"}"; filename="${file.name}"\r\nContent-Type: image/png\r\n\r\n`,
      ),
      file.content,
      Buffer.from("\r\n"),
    );
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(parts),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

/** Pilote disque dont `put` appelle `hooks.onPut` (une fois) avant de rendre la main et dont `delete` peut échouer une fois. */
export async function hookedStorage() {
  const dir = await mkdtemp(join(tmpdir(), "sp-att-test-"));
  const disk = new DiskStorage(dir);
  const hooks: { onPut?: () => Promise<void>; failNextDelete?: boolean } = {};
  const storage: Storage = {
    async put(key: string, body: Readable) {
      await disk.put(key, body);
      const hook = hooks.onPut;
      hooks.onPut = undefined;
      await hook?.();
    },
    get: (key) => disk.get(key),
    async delete(key: string) {
      if (hooks.failNextDelete) {
        hooks.failNextDelete = false;
        throw new Error("storage unavailable");
      }
      await disk.delete(key);
    },
  };
  return { dir, storage, hooks };
}

/** Helpers HTTP et jeu de données (espace, deux projets, rôles personnalisés) partagés par les tests de pièces jointes. */
export function harness(ctx: Ctx, root: string, dir: string, prefix: string) {
  let n = 0;

  const call = (
    cookie: string,
    method: "GET" | "POST" | "PATCH" | "DELETE",
    url: string,
    payload?: object,
    headers: Record<string, string> = {},
  ) => ctx.app.inject({ method, url, headers: { cookie, ...headers }, payload });

  async function ok<T>(res: Promise<{ statusCode: number; json: () => unknown }>, status = 200) {
    const r = await res;
    expect(r.statusCode).toBe(status);
    return r.json() as T;
  }

  const filesOnDisk = async () =>
    (await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile());

  async function setup() {
    n++;
    const ownerEmail = `${prefix}-owner${n}@example.com`;
    await createUser(ctx, { email: ownerEmail });
    const ws = (
      await ok<{ id: string }>(
        call(root, "POST", "/api/workspaces", { name: `WS ${n}`, ownerEmail }),
        201,
      )
    ).id;
    const cookie = await signIn(ctx.app, ownerEmail);
    const mkProject = (key: string) =>
      ok<{ id: string }>(
        call(cookie, "POST", `/api/workspaces/${ws}/projects`, { name: key, key }),
        201,
      );
    const p1 = await mkProject("ONE");
    const p2 = await mkProject("TWO");
    for (const [key, grants] of [
      [
        "contributeur",
        { "task.create_backlog": "all", "task.update": "own", "comment.create": "all" },
      ],
      ["commenteur", { "comment.create": "all" }],
      ["majeur", { "task.update": "all" }],
    ] as const) {
      await ctx.db.insert(schema.role).values({
        id: createId(),
        workspaceId: ws,
        key,
        name: key,
        grants,
        builtIn: false,
      });
    }
    const task = (as = cookie, projectId = p1.id) =>
      ok<Task>(call(as, "POST", `/api/projects/${projectId}/tasks`, { title: "T" }), 201);
    const member = async (roleKey: string, projectIds: string[] | null = null) => {
      n++;
      const email = `${prefix}-m${n}@example.com`;
      const user = await createUser(ctx, { email });
      const memberId = await addMember(ctx, {
        workspaceId: ws,
        userId: user.id,
        roleKey,
        projectIds,
      });
      return { user, memberId, cookie: await signIn(ctx.app, email) };
    };
    const upload = (
      taskId: string,
      as: string,
      opts: {
        source?: string | null;
        name?: string;
        content?: Buffer;
        file?: boolean;
        field?: string;
      } = {},
    ) => {
      const fields: [string, string][] =
        opts.source === null ? [] : [["source", opts.source ?? "description"]];
      const { payload, contentType } = multipart(
        fields,
        opts.file === false
          ? undefined
          : { name: opts.name ?? "capture.png", content: opts.content ?? PNG, field: opts.field },
      );
      return ctx.app.inject({
        method: "POST",
        url: `/api/tasks/${taskId}/attachments`,
        headers: { cookie: as, "content-type": contentType },
        payload,
      });
    };
    const up = (taskId: string, as: string, opts: Parameters<typeof upload>[2] = {}) =>
      ok<Attachment>(upload(taskId, as, opts), 201);
    const list = (taskId: string, as = cookie) =>
      ok<Attachment[]>(call(as, "GET", `/api/tasks/${taskId}/attachments`));
    const get = (id: string, as = cookie, headers: Record<string, string> = {}) =>
      call(as, "GET", `/api/attachments/${id}`, undefined, headers);
    const activity = (taskId: string) =>
      ok<{ type: string; data: Record<string, unknown>; actorId: string }[]>(
        call(cookie, "GET", `/api/tasks/${taskId}/activity`),
      );
    const rows = (taskId: string) =>
      ctx.db.select().from(schema.attachment).where(eq(schema.attachment.taskId, taskId));
    return { ws, cookie, p1, p2, task, member, upload, up, list, get, activity, rows };
  }
  return { call, ok, filesOnDisk, setup };
}
