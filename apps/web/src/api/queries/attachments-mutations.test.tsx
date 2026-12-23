import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { server } from "../../test/setup";
import { ApiError } from "../client";
import { activityQuery } from "./activity";
import { attachmentsQuery, useAttachmentMutations } from "./attachments";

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

function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

describe("attachmentsQuery", () => {
  it("stores the list under the key of the task's attachments", async () => {
    server.use(http.get("/api/tasks/t1/attachments", () => HttpResponse.json([dto("a1")])));
    const client = newClient();
    await client.fetchQuery(attachmentsQuery("t1"));
    expect(client.getQueryData(["tasks", "t1", "attachments"])).toStrictEqual([dto("a1")]);
    expect(client.getQueryData(["tasks", "t2", "attachments"])).toBeUndefined();
  });

  it("rejects with the status when the API sends no list", async () => {
    server.use(
      http.get("/api/tasks/t1/attachments", () =>
        HttpResponse.json({ error: { code: "x", message: "boom" } }, { status: 503 }),
      ),
    );
    const error = await newClient()
      .fetchQuery(attachmentsQuery("t1"))
      .catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 503 });
  });
});

describe("useAttachmentMutations", () => {
  function setup() {
    const calls = {
      attachments1: 0,
      activity1: 0,
      attachments2: 0,
      activity2: 0,
      deleted: [] as string[],
    };
    server.use(
      http.get("/api/tasks/t1/attachments", () => {
        calls.attachments1 += 1;
        return HttpResponse.json([]);
      }),
      http.get("/api/tasks/t1/activity", () => {
        calls.activity1 += 1;
        return HttpResponse.json([]);
      }),
      http.get("/api/tasks/t2/attachments", () => {
        calls.attachments2 += 1;
        return HttpResponse.json([]);
      }),
      http.get("/api/tasks/t2/activity", () => {
        calls.activity2 += 1;
        return HttpResponse.json([]);
      }),
      http.post("/api/tasks/t1/attachments", () => HttpResponse.json(dto("n1"), { status: 201 })),
      http.delete("/api/attachments/:id", ({ params }) => {
        calls.deleted.push(String(params.id));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const client = newClient();
    const hook = renderHook(
      () => {
        useQuery(attachmentsQuery("t1"));
        useQuery(activityQuery("t1"));
        useQuery(attachmentsQuery("t2"));
        useQuery(activityQuery("t2"));
        return useAttachmentMutations("t1");
      },
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );
    return { calls, hook };
  }

  const loaded = async (calls: ReturnType<typeof setup>["calls"]) =>
    waitFor(() =>
      expect([
        calls.attachments1,
        calls.activity1,
        calls.attachments2,
        calls.activity2,
      ]).toStrictEqual([1, 1, 1, 1]),
    );

  it("refetches the task's attachments and activity, and only those, after an upload", async () => {
    const { calls, hook } = setup();
    await loaded(calls);
    let created: unknown;
    await act(async () => {
      created = await hook.result.current.upload("comment", new File(["abc"], "a.png"));
    });
    expect(created).toMatchObject({ id: "n1" });
    expect([calls.attachments1, calls.activity1]).toStrictEqual([2, 2]);
    expect([calls.attachments2, calls.activity2]).toStrictEqual([1, 1]);
  });

  it("deletes the file by id, then refetches the task's attachments and activity only", async () => {
    const { calls, hook } = setup();
    await loaded(calls);
    await act(async () => {
      await hook.result.current.remove("f9");
    });
    expect(calls.deleted).toStrictEqual(["f9"]);
    expect([calls.attachments1, calls.activity1]).toStrictEqual([2, 2]);
    expect([calls.attachments2, calls.activity2]).toStrictEqual([1, 1]);
  });

  it("does not refetch when the delete is refused", async () => {
    const { calls, hook } = setup();
    server.use(
      http.delete("/api/attachments/:id", () =>
        HttpResponse.json({ error: { code: "x", message: "Forbidden" } }, { status: 403 }),
      ),
    );
    await loaded(calls);
    let error: unknown;
    await act(async () => {
      error = await hook.result.current.remove("f9").catch((e: unknown) => e);
    });
    expect(error).toMatchObject({ status: 403, detail: "Forbidden" });
    expect([calls.attachments1, calls.activity1]).toStrictEqual([1, 1]);
  });
});
