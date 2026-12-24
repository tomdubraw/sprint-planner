import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { capabilityHandlers, me, superAdminMe } from "../../test/fixtures";
import { server } from "../../test/setup";
import { useSettingsAccess } from "./use-settings-access";

function setup(workspaceId = "w1") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useSettingsAccess(workspaceId), { wrapper });
}

const never = () => new Promise<Response>(() => {});

describe("useSettingsAccess", () => {
  it("is not settled without a workspace", () => {
    expect(setup("").result.current.settled).toBe(false);
  });

  it("is not settled while the rights load", async () => {
    server.use(
      http.get("/api/me", () => HttpResponse.json(me)),
      http.get("/api/workspaces/w1/capabilities", never),
    );
    const { result } = setup();
    await waitFor(() => expect(result.current.owner).toBe(false));
    await new Promise((r) => setTimeout(r, 50));
    expect(result.current.settled).toBe(false);
  });

  it("is not settled while the profile loads", async () => {
    server.use(
      http.get("/api/me", never),
      http.get("/api/workspaces/w1/capabilities", () =>
        HttpResponse.json({ roleKey: "admin", grants: {} }),
      ),
    );
    const { result } = setup();
    await new Promise((r) => setTimeout(r, 100));
    expect(result.current.settled).toBe(false);
  });

  it("settles with no owner rights when the profile cannot be read", async () => {
    server.use(
      http.get("/api/me", () => HttpResponse.json({}, { status: 401 })),
      http.get("/api/workspaces/w1/capabilities", () =>
        HttpResponse.json({ roleKey: "editor", grants: {} }),
      ),
    );
    const { result } = setup();
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(result.current.owner).toBe(false);
  });

  it("gives an admin the settings but not the owner's actions", async () => {
    server.use(...capabilityHandlers("admin"));
    const { result } = setup();
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(result.current).toMatchObject({ general: true, roles: true, owner: false, any: true });
  });

  it("gives a super-admin the owner's actions", async () => {
    server.use(
      http.get("/api/me", () => HttpResponse.json(superAdminMe)),
      ...capabilityHandlers("reader"),
    );
    const { result } = setup();
    await waitFor(() => expect(result.current.owner).toBe(true));
    expect(result.current).toMatchObject({ general: false, roles: false, any: false });
  });
});
