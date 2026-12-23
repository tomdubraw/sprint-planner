import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import {
  CreateBucketCommand,
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import { MinioContainer, type StartedMinioContainer } from "@testcontainers/minio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MINIO_IMAGE } from "./minio-image";
import { S3Storage } from "./s3-storage";
import { StorageNotFoundError } from "./storage";

describe("s3 driver multipart handling", () => {
  let container: StartedMinioContainer;
  let client: S3Client;
  let storage: S3Storage;

  beforeAll(async () => {
    container = await new MinioContainer(MINIO_IMAGE).start();
    client = new S3Client({
      endpoint: container.getConnectionUrl(),
      region: "us-east-1",
      forcePathStyle: true,
      credentials: {
        accessKeyId: container.getUsername(),
        secretAccessKey: container.getPassword(),
      },
    });
    await client.send(new CreateBucketCommand({ Bucket: "attachments" }));
    storage = new S3Storage({
      endpoint: container.getConnectionUrl(),
      region: "us-east-1",
      bucket: "attachments",
      accessKeyId: container.getUsername(),
      secretAccessKey: container.getPassword(),
      forcePathStyle: true,
    });
  }, 120_000);

  afterAll(async () => {
    client?.destroy();
    await container?.stop();
  });

  it("aborts the multipart upload when a large stream fails after several parts", async () => {
    const failure = new Error("stream failed");
    let sent = 0;
    const body = new Readable({
      read() {
        if (sent < 12) {
          sent++;
          this.push(randomBytes(1024 * 1024));
        } else {
          this.destroy(failure);
        }
      },
    });
    await expect(storage.put("big/broken", body)).rejects.toBe(failure);
    await expect(storage.get("big/broken")).rejects.toBeInstanceOf(StorageNotFoundError);
    const uploads = await client.send(new ListMultipartUploadsCommand({ Bucket: "attachments" }));
    expect(uploads.Uploads ?? []).toEqual([]);
    const objects = await client.send(
      new ListObjectsV2Command({ Bucket: "attachments", Prefix: "big/" }),
    );
    expect(objects.Contents ?? []).toEqual([]);
  });

  it("round-trips a file larger than one multipart part", async () => {
    const bytes = randomBytes(11 * 1024 * 1024);
    await storage.put("big/ok", Readable.from([bytes]));
    const chunks: Buffer[] = [];
    for await (const c of await storage.get("big/ok")) chunks.push(Buffer.from(c));
    expect(Buffer.concat(chunks).equals(bytes)).toBe(true);
  });
});
