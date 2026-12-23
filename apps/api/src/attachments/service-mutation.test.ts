import { rm } from "node:fs/promises";
import { Readable } from "node:stream";
import { createId } from "@paralleldrive/cuid2";
import { type Db, schema } from "@sp/db";
import { eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppError } from "../errors";
import { loadMembership, type Membership } from "../http/access";
import { lockProjects } from "../tasks/locks";
import { createTestContext } from "../testing/context";
import { createUser, signIn } from "../testing/factories";
import { holdTx, stillPending, waitsForLock } from "../testing/tx-hold";
import { DiskStorage } from "./disk-storage";
import { purgeStorageGarbage } from "./garbage";
import { deleteAttachment, openAttachment, uploadAttachment } from "./service";
import { type Storage, StorageNotFoundError } from "./storage";
import { type Ctx, harness, MAX, PNG } from "./test-helpers";

type LogEntry = { obj: unknown; msg: unknown };

describe("attachments service: direct calls", () => {
  let ctx: Ctx;
  let root: string;
  let h: ReturnType<typeof harness>;
  let logs: LogEntry[];
  const log = {
    error: (obj: unknown, msg: unknown) => {
      logs.push({ obj, msg });
    },
  } as unknown as FastifyBaseLogger;

  beforeAll(async () => {
    ctx = await createTestContext({ config: { ATTACHMENT_MAX_BYTES: MAX } });
    await createUser(ctx, { email: "root@example.com", superAdmin: true });
    root = await signIn(ctx.app, "root@example.com");
    h = harness(ctx, root, ctx.storageDir, "svc");
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    logs = [];
    await ctx.db.delete(schema.storageGarbage);
  });

  /** Stockage en mémoire qui garde ce que `put` a reçu. */
  function memoryStorage(over: Partial<Storage> = {}) {
    const files = new Map<string, Buffer>();
    const puts: { key: string; objectMode: boolean }[] = [];
    const storage: Storage = {
      async put(key, body) {
        puts.push({ key, objectMode: body.readableObjectMode });
        const chunks: Buffer[] = [];
        for await (const chunk of body) chunks.push(chunk as Buffer);
        files.set(key, Buffer.concat(chunks));
      },
      async get(key) {
        const file = files.get(key);
        if (!file) throw new StorageNotFoundError(key);
        return Readable.from([file]);
      },
      async delete(key) {
        files.delete(key);
      },
      ...over,
    };
    return { storage, files, puts };
  }

  /** `Db` réel dont certaines méthodes sont remplacées. */
  function withDb(overrides: Record<string, unknown>): Db {
    return new Proxy(ctx.db, {
      get(target, prop) {
        if (typeof prop === "string" && prop in overrides) return overrides[prop];
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as Db;
  }

  /** Les appels de `transaction` numérotés dans `script` échouent avec la valeur rendue ; les autres sont réels. */
  function scriptedTransactions(script: (call: number) => unknown) {
    const counter = { calls: 0 };
    const real = ctx.db.transaction.bind(ctx.db) as (...a: unknown[]) => Promise<unknown>;
    const db = withDb({
      transaction: (...args: unknown[]) => {
        counter.calls++;
        // Garde-fou : une boucle de reprises sans fin ne doit pas figer le test.
        if (counter.calls > 10) return Promise.reject(new Error("runaway retries"));
        const failure = script(counter.calls);
        return failure === undefined ? real(...args) : Promise.reject(failure);
      },
    });
    return { db, counter };
  }

  const memberships = async (
    s: Awaited<ReturnType<typeof h.setup>>,
    role: string,
    ids?: string[],
  ) => {
    const m = await s.member(role, ids ?? null);
    return { ...m, membership: (await loadMembership(ctx.db, m.user.id, s.ws)) as Membership };
  };

  const upload = (
    db: Db,
    storage: Storage,
    m: Membership,
    taskId: string,
    source: "description" | "comment",
    stream: Readable,
    filename = "capture.png",
  ) => uploadAttachment(db, storage, m, taskId, source, { filename, stream }, log);

  const errorOf = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e;
    }
    return undefined;
  };
  const expectApp = (e: unknown, code: string, message: string) => {
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({ code, message });
  };

  describe("upload", () => {
    it("decides on the first 16 bytes without waiting for the rest of the stream", async () => {
      const s = await h.setup();
      const t = await s.task();
      const m = await memberships(s, "editor");
      const { storage, puts } = memoryStorage();
      async function* never() {
        yield Buffer.from("MZ0123456789abcd"); // 16 octets exactement
        await new Promise(() => {});
      }
      const outcome = errorOf(
        upload(ctx.db, storage, m.membership, t.id, "comment", Readable.from(never()), "a.bin"),
      );
      expect(await stillPending(outcome, 1500)).toBe(false);
      expectApp(await outcome, "VALIDATION", "This file type is not accepted");
      expect(puts).toEqual([]);
    });

    it("stores every chunk of a multi-chunk stream, counts the whole size, and hands storage a byte stream", async () => {
      const s = await h.setup();
      const t = await s.task();
      const m = await memberships(s, "editor");
      const { storage, files, puts } = memoryStorage();
      const content = Buffer.concat([PNG, Buffer.from("x".repeat(100))]);
      const chunks = [
        content.subarray(0, 5),
        content.subarray(5, 12),
        content.subarray(12, 20),
        content.subarray(20, 60),
        content.subarray(60),
      ];
      const dto = await upload(
        ctx.db,
        storage,
        m.membership,
        t.id,
        "comment",
        Readable.from(chunks),
      );
      expect(dto.size).toBe(content.length);
      expect(dto.mimeType).toBe("image/png");
      expect(puts).toHaveLength(1);
      expect(puts[0]?.objectMode).toBe(false);
      expect(files.get(puts[0]?.key as string)?.equals(content)).toBe(true);
      expect((await s.rows(t.id))[0]?.size).toBe(content.length);
    });

    it("counts a single-chunk file and a file shorter than the head", async () => {
      const s = await h.setup();
      const t = await s.task();
      const m = await memberships(s, "editor");
      const { storage, files } = memoryStorage();
      const tiny = await upload(
        ctx.db,
        storage,
        m.membership,
        t.id,
        "comment",
        Readable.from([Buffer.from("abc")]),
        "n.txt",
      );
      expect(tiny.size).toBe(3);
      expect(files.size).toBe(1);
      const empty = await upload(
        ctx.db,
        storage,
        m.membership,
        t.id,
        "comment",
        Readable.from([]),
        "e.txt",
      );
      expect(empty.size).toBe(0);
    });

    it.each([
      ["a commenter attaching from the description", "commenteur", "description"],
      [
        "a contributor attaching from the description of another member's task",
        "contributeur",
        "description",
      ],
      ["a reader attaching to a comment", "reader", "comment"],
    ] as const)("refuses %s before writing anything", async (_n, role, source) => {
      const s = await h.setup();
      const t = await s.task();
      const m = await memberships(s, role);
      const { storage, puts, files } = memoryStorage();
      const e = await errorOf(
        upload(ctx.db, storage, m.membership, t.id, source, Readable.from([PNG])),
      );
      expectApp(e, "FORBIDDEN", "Missing permission");
      expect(puts).toEqual([]);
      expect(files.size).toBe(0);
      expect(await s.rows(t.id)).toEqual([]);
    });

    it("allows a contributor on their own task (description) and on any task (comment)", async () => {
      const s = await h.setup();
      const c = await memberships(s, "contributeur");
      const own = await s.task(c.cookie);
      const other = await s.task();
      const { storage } = memoryStorage();
      const a = await upload(
        ctx.db,
        storage,
        c.membership,
        own.id,
        "description",
        Readable.from([PNG]),
      );
      expect(a).toMatchObject({ source: "description", uploaderId: c.user.id, canDelete: true });
      const b = await upload(
        ctx.db,
        storage,
        c.membership,
        other.id,
        "comment",
        Readable.from([PNG]),
      );
      expect(b.source).toBe("comment");
    });

    it("answers 'Task not found' for an unknown task and for a project the member cannot see", async () => {
      const s = await h.setup();
      const limited = await memberships(s, "editor", [s.p1.id]);
      const hidden = await s.task(s.cookie, s.p2.id);
      const { storage, puts } = memoryStorage();
      const unknown = await errorOf(
        upload(ctx.db, storage, limited.membership, "nope", "comment", Readable.from([PNG])),
      );
      expectApp(unknown, "NOT_FOUND", "Task not found");
      const invisible = await errorOf(
        upload(ctx.db, storage, limited.membership, hidden.id, "comment", Readable.from([PNG])),
      );
      expectApp(invisible, "NOT_FOUND", "Task not found");
      expect(puts).toEqual([]);
      expect(await s.rows(hidden.id)).toEqual([]);
    });

    it("refuses an executable with its message and writes nothing", async () => {
      const s = await h.setup();
      const t = await s.task();
      const m = await memberships(s, "editor");
      const { storage, puts } = memoryStorage();
      const e = await errorOf(
        upload(ctx.db, storage, m.membership, t.id, "comment", Readable.from([PNG]), "setup.exe"),
      );
      expectApp(e, "VALIDATION", "This file type is not accepted");
      expect(puts).toEqual([]);
    });

    describe("a failing write", () => {
      const failWith = async (failure: unknown) => {
        const s = await h.setup();
        const t = await s.task();
        const m = await memberships(s, "editor");
        const { storage } = memoryStorage({
          put: () => Promise.reject(failure),
        });
        const e = await errorOf(
          upload(ctx.db, storage, m.membership, t.id, "comment", Readable.from([PNG])),
        );
        expect(await s.rows(t.id)).toEqual([]);
        return e;
      };

      it("becomes 413 'File too large' when the stream exceeded the limit", async () => {
        const e = await failWith(
          Object.assign(new Error("request file too large"), { code: "FST_REQ_FILE_TOO_LARGE" }),
        );
        expectApp(e, "PAYLOAD_TOO_LARGE", "File too large");
      });

      it.each([
        ["an Error with another code", Object.assign(new Error("disk full"), { code: "ENOSPC" })],
        ["an Error without code", new Error("boom")],
        ["a non-Error carrying the limit code", { code: "FST_REQ_FILE_TOO_LARGE" }],
      ])("rethrows %s untouched", async (_n, failure) => {
        expect(await failWith(failure)).toBe(failure);
      });
    });

    describe("transaction retries", () => {
      const run = async (script: (call: number) => unknown) => {
        const s = await h.setup();
        const t = await s.task();
        const m = await memberships(s, "editor");
        const mem = memoryStorage();
        const { db, counter } = scriptedTransactions(script);
        const e = await errorOf(
          upload(db, mem.storage, m.membership, t.id, "comment", Readable.from([PNG])),
        );
        return { e, counter, rows: await s.rows(t.id), files: mem.files, s, t };
      };
      const conflictError = () => new AppError("CONFLICT", 409, "Task changed projects; retry");

      it("retries a project-change conflict and succeeds on the third attempt", async () => {
        const r = await run((call) => (call < 3 ? conflictError() : undefined));
        expect(r.e).toBeUndefined();
        expect(r.counter.calls).toBe(3);
        expect(r.rows).toHaveLength(1);
        expect(r.files.size).toBe(1);
        const added = (await r.s.activity(r.t.id)).filter((x) => x.type === "attachment_added");
        expect(added).toHaveLength(1);
      });

      it("gives up after three conflicting attempts, keeps no row and no file", async () => {
        const r = await run(() => conflictError());
        expectApp(r.e, "CONFLICT", "Task changed projects; retry");
        expect(r.counter.calls).toBe(3);
        expect(r.rows).toEqual([]);
        expect(r.files.size).toBe(0);
      });

      it.each([
        ["another AppError", () => new AppError("FORBIDDEN", 403, "Missing permission")],
        ["a plain Error", () => new Error("boom")],
        [
          "a plain Error carrying code CONFLICT",
          () => Object.assign(new Error("x"), { code: "CONFLICT" }),
        ],
      ])("does not retry %s", async (_n, make) => {
        const failure = make();
        const r = await run((call) => (call === 1 ? failure : undefined));
        expect(r.e).toBe(failure);
        expect(r.counter.calls).toBe(1);
        expect(r.rows).toEqual([]);
        expect(r.files.size).toBe(0);
      });
    });

    describe("cleanup of a written file whose row cannot be inserted", () => {
      const failingInsert = (extra: Record<string, unknown> = {}) =>
        withDb({ transaction: () => Promise.reject(new Error("db down")), ...extra });

      it("trashes the key and logs both facts when the file cannot be removed", async () => {
        const s = await h.setup();
        const t = await s.task();
        const m = await memberships(s, "editor");
        const unavailable = new Error("storage unavailable");
        const mem = memoryStorage({ delete: () => Promise.reject(unavailable) });
        const e = await errorOf(
          upload(failingInsert(), mem.storage, m.membership, t.id, "comment", Readable.from([PNG])),
        );
        expect(e).toMatchObject({ message: "db down" });
        const key = mem.puts[0]?.key as string;
        expect(mem.files.has(key)).toBe(true);
        expect(
          (await ctx.db.select().from(schema.storageGarbage)).map((r) => r.storageKey),
        ).toEqual([key]);
        expect(logs).toHaveLength(1);
        expect(logs[0]?.msg).toBe("orphan file cleanup failed, trashing its key");
        expect(logs[0]?.obj).toStrictEqual({ err: unavailable, storageKey: key });
      });

      it("still reports the original error and logs when even the trash insert fails", async () => {
        const s = await h.setup();
        const t = await s.task();
        const m = await memberships(s, "editor");
        const unavailable = new Error("storage unavailable");
        const trashDown = new Error("trash unavailable");
        const mem = memoryStorage({ delete: () => Promise.reject(unavailable) });
        const db = failingInsert({
          insert: () => ({
            values: () => ({ onConflictDoNothing: () => Promise.reject(trashDown) }),
          }),
        });
        const e = await errorOf(
          upload(db, mem.storage, m.membership, t.id, "comment", Readable.from([PNG])),
        );
        expect(e).toMatchObject({ message: "db down" });
        const key = mem.puts[0]?.key as string;
        expect(logs.map((l) => l.msg)).toStrictEqual([
          "orphan file cleanup failed, trashing its key",
          "could not trash orphan file key",
        ]);
        expect(logs[1]?.obj).toStrictEqual({ err: trashDown, storageKey: key });
        expect(await ctx.db.select().from(schema.storageGarbage)).toEqual([]);
      });
    });

    it("answers 404 'Task not found' when the insert hits the foreign key of a task being deleted", async () => {
      const s = await h.setup();
      const t = await s.task();
      const hold = await holdTx(ctx.db, (tx) =>
        tx.delete(schema.task).where(eq(schema.task.id, t.id)),
      );
      const res = s.upload(t.id, s.cookie);
      await waitsForLock(ctx.db, res);
      await hold.finish();
      expect((await res).json()).toStrictEqual({
        error: { code: "NOT_FOUND", message: "Task not found" },
      });
    });

    it("answers 404 'Task not found' when the task vanished while waiting for the project lock", async () => {
      const s = await h.setup();
      const t = await s.task();
      const hold = await holdTx(ctx.db, async (tx) => {
        await lockProjects(tx, [s.p1.id]);
        await tx.delete(schema.task).where(eq(schema.task.id, t.id));
      });
      const res = s.upload(t.id, s.cookie);
      await waitsForLock(ctx.db, res);
      await hold.finish();
      expect((await res).json()).toStrictEqual({
        error: { code: "NOT_FOUND", message: "Task not found" },
      });
    });
  });

  describe("open", () => {
    it("answers 'Attachment not found' for an unknown id", async () => {
      const e = await errorOf(openAttachment(ctx.db, memoryStorage().storage, "nope"));
      expectApp(e, "NOT_FOUND", "Attachment not found");
    });

    it("answers 'Attachment not found' when the row exists but its file is gone", async () => {
      const s = await h.setup();
      const t = await s.task();
      const a = await s.up(t.id, s.cookie);
      const key = (await s.rows(t.id))[0]?.storageKey as string;
      await rm(`${ctx.storageDir}/${key}`);
      expectApp(
        await errorOf(openAttachment(ctx.db, ctx.storage, a.id)),
        "NOT_FOUND",
        "Attachment not found",
      );
      expect((await s.get(a.id)).statusCode).toBe(404);
    });

    it("rethrows any other storage failure", async () => {
      const s = await h.setup();
      const t = await s.task();
      const a = await s.up(t.id, s.cookie);
      const failure = new Error("storage unavailable");
      const storage = memoryStorage({ get: () => Promise.reject(failure) }).storage;
      expect(await errorOf(openAttachment(ctx.db, storage, a.id))).toBe(failure);
    });

    it("returns the row and the stored bytes", async () => {
      const s = await h.setup();
      const t = await s.task();
      const a = await s.up(t.id, s.cookie);
      const { row, stream } = await openAttachment(ctx.db, ctx.storage, a.id);
      const chunks: Buffer[] = [];
      for await (const c of stream) chunks.push(c as Buffer);
      expect(row.id).toBe(a.id);
      expect(Buffer.concat(chunks).equals(PNG)).toBe(true);
    });
  });

  describe("delete", () => {
    it("answers 'Attachment not found' for an unknown id", async () => {
      const s = await h.setup();
      const m = await memberships(s, "editor");
      expectApp(
        await errorOf(deleteAttachment(ctx.db, m.membership, "nope")),
        "NOT_FOUND",
        "Attachment not found",
      );
    });

    it("answers 'Attachment not found', and keeps the row, for a project the member cannot see", async () => {
      const s = await h.setup();
      const limited = await memberships(s, "editor", [s.p1.id]);
      const t = await s.task(s.cookie, s.p2.id);
      await s.up(t.id, s.cookie);
      const id = (await s.rows(t.id))[0]?.id as string;
      expectApp(
        await errorOf(deleteAttachment(ctx.db, limited.membership, id)),
        "NOT_FOUND",
        "Attachment not found",
      );
      expect(await s.rows(t.id)).toHaveLength(1);
    });

    it("answers 403 'Missing permission', and keeps the row and the activity, to a non-uploader without the all scope", async () => {
      const s = await h.setup();
      const c = await memberships(s, "contributeur");
      const t = await s.task();
      const a = await s.up(t.id, s.cookie, { source: "comment" });
      expectApp(
        await errorOf(deleteAttachment(ctx.db, c.membership, a.id)),
        "FORBIDDEN",
        "Missing permission",
      );
      expect(await s.rows(t.id)).toHaveLength(1);
      expect((await s.activity(t.id)).filter((e) => e.type === "attachment_removed")).toEqual([]);
    });

    it("waits for the project lock before deleting", async () => {
      const s = await h.setup();
      const t = await s.task();
      const a = await s.up(t.id, s.cookie);
      const m = await memberships(s, "majeur");
      const hold = await holdTx(ctx.db, (tx) => lockProjects(tx, [s.p1.id]));
      const pending = deleteAttachment(ctx.db, m.membership, a.id);
      expect(await stillPending(pending)).toBe(true);
      expect(await s.rows(t.id)).toHaveLength(1);
      await hold.finish();
      await pending;
      expect(await s.rows(t.id)).toEqual([]);
    });
  });
});

describe("attachments garbage purge", () => {
  let ctx: Ctx;
  let logs: LogEntry[];
  const log = {
    error: (obj: unknown, msg: unknown) => {
      logs.push({ obj, msg });
    },
  } as unknown as FastifyBaseLogger;

  beforeAll(async () => {
    ctx = await createTestContext();
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    logs = [];
    await ctx.db.delete(schema.storageGarbage);
  });

  const trash = (...keys: string[]) =>
    ctx.db.insert(schema.storageGarbage).values(keys.map((storageKey) => ({ storageKey })));
  const trashed = async () =>
    (await ctx.db.select().from(schema.storageGarbage)).map((r) => r.storageKey).sort();

  it("removes the files of the trashed keys and empties the table", async () => {
    const disk = new DiskStorage(ctx.storageDir);
    const [a, b] = [createId(), createId()];
    for (const k of [a, b]) await disk.put(k, Readable.from([Buffer.from("x")]));
    await trash(a, b);
    await purgeStorageGarbage(ctx.db, disk, log);
    expect(await trashed()).toEqual([]);
    for (const k of [a, b]) {
      await expect(disk.get(k)).rejects.toBeInstanceOf(StorageNotFoundError);
    }
    expect(logs).toEqual([]);
  });

  it("keeps the key whose file cannot be removed, logs it, and still purges the others", async () => {
    const disk = new DiskStorage(ctx.storageDir);
    const [a, bad, c] = [createId(), createId(), createId()];
    for (const k of [a, bad, c]) await disk.put(k, Readable.from([Buffer.from("x")]));
    await trash(a, bad, c);
    const failure = new Error("storage unavailable");
    const storage: Storage = {
      put: (k, b) => disk.put(k, b),
      get: (k) => disk.get(k),
      delete: (k) => (k === bad ? Promise.reject(failure) : disk.delete(k)),
    };
    await expect(purgeStorageGarbage(ctx.db, storage, log)).resolves.toBeUndefined();
    expect(await trashed()).toEqual([bad]);
    await expect(disk.get(a)).rejects.toBeInstanceOf(StorageNotFoundError);
    await expect(disk.get(c)).rejects.toBeInstanceOf(StorageNotFoundError);
    (await disk.get(bad)).destroy();
    expect(logs).toHaveLength(1);
    expect(logs[0]?.msg).toBe("storage purge failed");
    expect(logs[0]?.obj).toStrictEqual({ err: failure, storageKey: bad });
  });

  it("never rejects when the trash cannot even be read, and logs it", async () => {
    const failure = new Error("db down");
    const db = new Proxy(ctx.db, {
      get(target, prop) {
        if (prop === "select")
          return () => {
            throw failure;
          };
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as Db;
    await expect(purgeStorageGarbage(db, ctx.storage, log)).resolves.toBeUndefined();
    expect(logs).toHaveLength(1);
    expect(logs[0]?.msg).toBe("storage purge failed");
    expect(logs[0]?.obj).toStrictEqual({ err: failure });
  });
});
