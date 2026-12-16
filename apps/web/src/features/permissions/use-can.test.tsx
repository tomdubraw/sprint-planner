import { BUILT_IN_ROLES } from "@sp/permissions";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { server } from "../../test/setup";
import { useCan } from "./use-can";

const me = { id: "u1", email: "a@b.c", name: "A", image: null, isSuperAdmin: false };

function setup(roleKey: "admin" | "editor", grants: object = BUILT_IN_ROLES[roleKey].grants) {
  server.use(
    http.get("/api/me", () => HttpResponse.json(me)),
    http.get("/api/workspaces/w1/capabilities", () => HttpResponse.json({ roleKey, grants })),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useCan("w1"), { wrapper });
}

describe("useCan", () => {
  it("denies member.invite to an editor", async () => {
    const { result } = setup("editor");
    await waitFor(() => expect(result.current("sprint.manage")).toBe(true));
    expect(result.current("member.invite")).toBe(false);
  });

  it("allows member.invite to an admin", async () => {
    const { result } = setup("admin");
    await waitFor(() => expect(result.current("member.invite")).toBe(true));
  });

  it("denies everything while grants are loading", () => {
    const { result } = setup("admin");
    expect(result.current("member.invite")).toBe(false);
  });

  it('resolves "own" scope against the current user id', async () => {
    const { result } = setup("editor", { "task.update": "own" });
    await waitFor(() => expect(result.current("task.update", { authorId: "u1" })).toBe(true));
    expect(result.current("task.update", { authorId: "u2" })).toBe(false);
    expect(result.current("task.update")).toBe(false);
  });
});
