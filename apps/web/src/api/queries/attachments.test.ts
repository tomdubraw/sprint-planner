import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import { multipartParts } from "../../test/multipart";
import { server } from "../../test/setup";
import { ApiError } from "../client";
import { attachmentUrl, uploadAttachment } from "./attachments";

const dto = (id: string) => ({
  id,
  taskId: "t1",
  source: "comment",
  uploaderId: "u1",
  uploaderIsSuperAdmin: false,
  filename: "a.png",
  kind: "image",
  mimeType: "image/png",
  size: 3,
  createdAt: "2026-12-01T10:00:00.000Z",
  canDelete: true,
});
const file = (name = "a.png") => new File(["abc"], name, { type: "image/png" });

describe("attachments queries", () => {
  it("builds the URL a Markdown reference uses", () => {
    expect(attachmentUrl("abc1")).toBe("/api/attachments/abc1");
  });

  it("sends the source field before the file", async () => {
    let order: string[] = [];
    server.use(
      http.post("/api/tasks/t1/attachments", async ({ request }) => {
        order = (await multipartParts(request)).map((part) => part.name);
        return HttpResponse.json(dto("n1"), { status: 201 });
      }),
    );
    const created = await uploadAttachment("t1", "comment", file());
    expect(created.id).toBe("n1");
    expect(order).toEqual(["source", "file"]);
  });

  it.each([413, 400])("rejects with the status %i", async (status) => {
    server.use(
      http.post("/api/tasks/t1/attachments", () =>
        HttpResponse.json({ error: { code: "x", message: "Too big" } }, { status }),
      ),
    );
    const error = await uploadAttachment("t1", "description", file()).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status, detail: "Too big" });
  });

  it("never runs more than 3 uploads at once, and finishes all of them", async () => {
    let running = 0;
    let peak = 0;
    const waiting: (() => void)[] = [];
    server.use(
      http.post("/api/tasks/t1/attachments", async () => {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise<void>((resolve) => waiting.push(resolve));
        running -= 1;
        return HttpResponse.json(dto("n"), { status: 201 });
      }),
    );
    const all = Array.from({ length: 5 }, () => uploadAttachment("t1", "comment", file()));
    await vi.waitFor(() => expect(running).toBe(3));
    // Release one at a time: a slot frees, the next request starts, never more than 3 together.
    for (let finished = 0; finished < 5; finished += 1) {
      await vi.waitFor(() => expect(waiting.length).toBeGreaterThan(0));
      waiting.shift()?.();
    }
    await Promise.all(all);
    expect(peak).toBe(3);
  });
});
