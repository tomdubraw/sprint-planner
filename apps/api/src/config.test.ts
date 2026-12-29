import { describe, expect, it } from "vitest";
import { loadConfig } from "./config";

const base = {
  DATABASE_URL: "postgres://x",
  APP_URL: "http://localhost:5173",
  API_URL: "http://localhost:3000",
  SMTP_URL: "smtp://localhost:1025",
  AUTH_SECRET: "x".repeat(32),
};

describe("notification configuration", () => {
  it.each([
    ["NOTIFICATION_DIGEST_MINUTES", 15, 720],
    ["NOTIFICATION_MAX_PER_HOUR", 4, 60],
    ["NOTIFICATION_MAIL_PER_MINUTE", 30, 600],
  ] as const)("%s is %i by default, an integer from 1 to %i", (key, byDefault, max) => {
    expect(loadConfig(base)[key]).toBe(byDefault);
    for (const value of [1, max]) {
      expect(loadConfig({ ...base, [key]: String(value) })[key]).toBe(value);
    }
    for (const value of ["0", String(max + 1), "-1", "2.5", "", "abc"]) {
      expect(() => loadConfig({ ...base, [key]: value })).toThrow(new RegExp(key));
    }
  });
});

describe("storage configuration", () => {
  it("defaults to the disk driver", () => {
    const config = loadConfig(base);
    expect(config.STORAGE_DRIVER).toBe("disk");
    expect(config.STORAGE_DIR).toBe("./data/attachments");
    expect(config.ATTACHMENT_MAX_BYTES).toBe(26214400);
    expect(config.REQUEST_TIMEOUT_MS).toBe(600_000);
    expect(config.S3_FORCE_PATH_STYLE).toBe(false);
  });

  it("requires the S3 variables when the driver is s3", () => {
    const s3 = {
      ...base,
      STORAGE_DRIVER: "s3",
      S3_ENDPOINT: "http://localhost:9000",
      S3_REGION: "us-east-1",
      S3_BUCKET: "attachments",
      S3_ACCESS_KEY_ID: "k",
      S3_SECRET_ACCESS_KEY: "s",
    };
    expect(loadConfig({ ...s3, S3_FORCE_PATH_STYLE: "true" }).S3_FORCE_PATH_STYLE).toBe(true);
    expect(() => loadConfig({ ...s3, S3_BUCKET: undefined })).toThrow(/S3_BUCKET/);
    expect(() => loadConfig({ ...s3, S3_SECRET_ACCESS_KEY: "" })).toThrow(/S3_SECRET_ACCESS_KEY/);
  });

  it("reads ATTACHMENT_MAX_BYTES as an integer and rejects garbage", () => {
    expect(loadConfig({ ...base, ATTACHMENT_MAX_BYTES: "1048576" }).ATTACHMENT_MAX_BYTES).toBe(
      1048576,
    );
    expect(() => loadConfig({ ...base, ATTACHMENT_MAX_BYTES: "abc" })).toThrow();
  });
});
