import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { delay, HttpResponse, http } from "msw";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { beforeEach, describe, expect, it } from "vitest";
import i18n from "../../i18n";
import { server } from "../../test/setup";
import { useMemberName } from "./use-member-name";

const MEMBERS = [
  { userId: "u1", name: "Olivia", image: null, roleKey: "editor", projectAccess: "all" },
];

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </I18nextProvider>
  );
}

describe("useMemberName", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en-US");
  });

  it("falls back, without throwing, while the members are still loading", async () => {
    server.use(
      http.get("/api/workspaces/w1/members", async () => {
        await delay(50);
        return HttpResponse.json(MEMBERS);
      }),
    );
    const { result } = renderHook(() => useMemberName("w1"), { wrapper });
    expect(result.current("u1")).toBe("a member");
    expect(result.current("u1", true)).toBe("A member");
    await waitFor(() => expect(result.current("u1")).toBe("Olivia"));
    expect(result.current("unknown")).toBe("a member");
  });

  it("capitalises the fallback with the active language", async () => {
    await i18n.changeLanguage("fr-FR");
    server.use(http.get("/api/workspaces/w1/members", () => HttpResponse.json([])));
    const { result } = renderHook(() => useMemberName("w1"), { wrapper });
    expect(result.current("u1")).toBe("un membre");
    expect(result.current("u1", true)).toBe("Un membre");
  });

  it("sends no members request without a workspace", async () => {
    let requests = 0;
    server.use(
      http.get(/\/api\/workspaces\/.*members/, () => {
        requests += 1;
        return HttpResponse.json(MEMBERS);
      }),
    );
    const { result } = renderHook(() => useMemberName(""), { wrapper });
    await new Promise((r) => setTimeout(r, 50));
    expect(requests).toBe(0);
    expect(result.current("u1")).toBe("a member");
  });
});
