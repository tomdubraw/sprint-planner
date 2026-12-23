import { randomBytes } from "node:crypto";
import { chmod, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { MinioContainer, type StartedMinioContainer } from "@testcontainers/minio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DiskStorage } from "./disk-storage";
import { MINIO_IMAGE } from "./minio-image";
import { S3Storage } from "./s3-storage";
import { type Storage, StorageNotFoundError } from "./storage";

async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

/** Emits 100 KB then fails. */
function failingStream(error: Error = new Error("stream failed")): Readable {
  let sent = false;
  return new Readable({
    read() {
      if (!sent) {
        sent = true;
        this.push(randomBytes(100 * 1024));
      } else {
        this.destroy(error);
      }
    },
  });
}

type Harness = { storage: Storage; leftovers(): Promise<string[]>; cleanup(): Promise<void> };

const drivers: [string, () => Promise<Harness>][] = [
  [
    "disk",
    async () => {
      const dir = await mkdtemp(join(tmpdir(), "sp-storage-"));
      return {
        storage: new DiskStorage(dir),
        leftovers: async () => (await readdir(dir, { recursive: true })).filter((p) => p !== "."),
        cleanup: () => rm(dir, { recursive: true, force: true }),
      };
    },
  ],
  [
    "s3",
    async () => {
      const container: StartedMinioContainer = await new MinioContainer(MINIO_IMAGE).start();
      const { S3Client, CreateBucketCommand, ListObjectsV2Command } = await import(
        "@aws-sdk/client-s3"
      );
      const client = new S3Client({
        endpoint: container.getConnectionUrl(),
        region: "us-east-1",
        forcePathStyle: true,
        credentials: {
          accessKeyId: container.getUsername(),
          secretAccessKey: container.getPassword(),
        },
      });
      await client.send(new CreateBucketCommand({ Bucket: "attachments" }));
      return {
        storage: new S3Storage({
          endpoint: container.getConnectionUrl(),
          region: "us-east-1",
          bucket: "attachments",
          accessKeyId: container.getUsername(),
          secretAccessKey: container.getPassword(),
          forcePathStyle: true,
        }),
        leftovers: async () => {
          const res = await client.send(new ListObjectsV2Command({ Bucket: "attachments" }));
          return (res.Contents ?? []).map((o) => o.Key as string);
        },
        async cleanup() {
          client.destroy();
          await container.stop();
        },
      };
    },
  ],
];

describe.each(drivers)("storage driver: %s", (_name, makeHarness) => {
  let h: Harness;
  beforeAll(async () => {
    h = await makeHarness();
  }, 120_000);
  afterAll(async () => {
    await h?.cleanup();
  });

  it("reads back the bytes it wrote", async () => {
    const bytes = randomBytes(1024 * 1024);
    await h.storage.put("ab/roundtrip", Readable.from([bytes]));
    const read = await collect(await h.storage.get("ab/roundtrip"));
    expect(read.equals(bytes)).toBe(true);
  });

  it("rejects get of a missing key with StorageNotFoundError", async () => {
    await expect(h.storage.get("missing-key")).rejects.toBeInstanceOf(StorageNotFoundError);
  });

  it("delete removes the file, and deleting a missing key does not reject", async () => {
    await h.storage.put("to-delete", Readable.from([Buffer.from("x")]));
    await h.storage.delete("to-delete");
    await expect(h.storage.get("to-delete")).rejects.toBeInstanceOf(StorageNotFoundError);
    await expect(h.storage.delete("to-delete")).resolves.toBeUndefined();
    await expect(h.storage.delete("never-existed")).resolves.toBeUndefined();
  });

  it("keeps nothing when the stream fails midway", async () => {
    const failure = new Error("size limit exceeded");
    await expect(h.storage.put("broken", failingStream(failure))).rejects.toBe(failure);
    await expect(h.storage.get("broken")).rejects.toBeInstanceOf(StorageNotFoundError);
    const left = await h.leftovers();
    expect(left.filter((p) => p.includes("broken") || p.includes(".tmp"))).toEqual([]);
  });
});

describe("disk driver specifics", () => {
  it("leaves no file at all in the directory after a failed write", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sp-storage-"));
    try {
      await expect(new DiskStorage(dir).put("k1", failingStream())).rejects.toThrow(
        "stream failed",
      );
      const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) =>
        e.isFile(),
      );
      expect(files).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(process.getuid?.() === 0)(
    "reports the write error itself, not a cleanup error, when the temp file could not be created",
    async () => {
      const dir = await mkdtemp(join(tmpdir(), "sp-storage-"));
      try {
        const storage = new DiskStorage(dir);
        await storage.put("sub/seed", Readable.from([Buffer.from("x")]));
        await chmod(join(dir, "sub"), 0o500);
        await expect(
          storage.put("sub/new", Readable.from([Buffer.from("y")])),
        ).rejects.toMatchObject({ code: "EACCES" });
      } finally {
        await chmod(join(dir, "sub"), 0o700);
        await rm(dir, { recursive: true, force: true });
      }
    },
  );

  it("treats a key that is a directory as not found", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sp-storage-"));
    try {
      const storage = new DiskStorage(dir);
      await storage.put("sub/file", Readable.from([Buffer.from("x")]));
      await expect(storage.get("sub")).rejects.toBeInstanceOf(StorageNotFoundError);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses keys escaping the storage directory", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sp-storage-"));
    try {
      await expect(new DiskStorage(dir).get("../outside")).rejects.toThrow(/Invalid storage key/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
