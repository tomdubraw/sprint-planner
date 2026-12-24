import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import i18n, { LANG_STORAGE_KEY } from "../../i18n";
import en from "../../i18n/en-US.json";
import fr from "../../i18n/fr-FR.json";
import { capabilityHandlers, me } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

function profile(locale: "fr-FR" | "en-US" | null) {
  return http.get("/api/me", () => HttpResponse.json({ ...me, locale }));
}

async function pick(menu: string, language: string) {
  await userEvent.click(await screen.findByRole("button", { name: menu }));
  await userEvent.click(await screen.findByRole("menuitemradio", { name: language }));
}

describe("profile language", () => {
  it("prefers the profile over the browser language on load", async () => {
    server.use(profile("fr-FR"), ...capabilityHandlers("admin"));
    await renderApp("/w/w1", "en-US");
    await waitFor(() => expect(i18n.language).toBe("fr-FR"));
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe("fr-FR");
  });

  it("keeps the browser language and writes nothing when the profile is empty", async () => {
    let patched = false;
    server.use(
      profile(null),
      ...capabilityHandlers("admin"),
      http.patch("/api/me", () => {
        patched = true;
        return HttpResponse.json({ ...me, locale: "fr-FR" });
      }),
    );
    await renderApp("/w/w1", "en-US");
    await screen.findByRole("button", { name: en.header.language });
    expect(i18n.language).toBe("en-US");
    expect(patched).toBe(false);
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBeNull();
  });

  it("saves the menu choice in the profile and the browser", async () => {
    let body: unknown;
    server.use(
      profile("en-US"),
      ...capabilityHandlers("admin"),
      http.patch("/api/me", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ ...me, locale: "fr-FR" });
      }),
    );
    await renderApp("/w/w1", "en-US");
    await pick(en.header.language, en.languages["fr-FR"]);
    await waitFor(() => expect(i18n.language).toBe("fr-FR"));
    expect(body).toEqual({ locale: "fr-FR" });
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe("fr-FR");
  });

  it("changes the interface even when the save fails, and says so", async () => {
    server.use(
      profile("en-US"),
      ...capabilityHandlers("admin"),
      http.patch("/api/me", () => HttpResponse.json({}, { status: 500 })),
    );
    await renderApp("/w/w1", "en-US");
    await pick(en.header.language, en.languages["fr-FR"]);
    expect(await screen.findByText(fr.header.languageNotSaved)).toBeInTheDocument();
    expect(i18n.language).toBe("fr-FR");
  });

  it("is not overridden by a profile response older than the menu choice", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    server.use(
      http.get("/api/me", async () => {
        calls += 1;
        if (calls === 1) return HttpResponse.json({ ...me, locale: "en-US" });
        await gate;
        return HttpResponse.json({ ...me, locale: "en-US" });
      }),
      http.patch("/api/me", () => HttpResponse.json({ ...me, locale: "fr-FR" })),
      ...capabilityHandlers("admin"),
    );
    const { queryClient } = await renderApp("/w/w1", "en-US");
    await screen.findByRole("button", { name: en.header.language });
    const stale = queryClient.refetchQueries({ queryKey: ["me"] });
    await waitFor(() => expect(calls).toBe(2));
    await pick(en.header.language, en.languages["fr-FR"]);
    await waitFor(() => expect(i18n.language).toBe("fr-FR"));
    release();
    await stale;
    await new Promise((r) => setTimeout(r, 50));
    expect(i18n.language).toBe("fr-FR");
  });

  function gate() {
    let release: () => void = () => {};
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { promise, release };
  }

  it("keeps the menu choice after a failed save and a refetch of the profile", async () => {
    server.use(
      profile("en-US"),
      http.patch("/api/me", () => HttpResponse.json({}, { status: 500 })),
      ...capabilityHandlers("admin"),
    );
    const { queryClient } = await renderApp("/w/w1", "en-US");
    await pick(en.header.language, en.languages["fr-FR"]);
    await screen.findByText(fr.header.languageNotSaved);
    await queryClient.refetchQueries({ queryKey: ["me"] });
    await new Promise((r) => setTimeout(r, 50));
    expect(i18n.language).toBe("fr-FR");
  });

  it("keeps the menu choice when the profile is refetched during the save", async () => {
    const save = gate();
    server.use(
      profile("en-US"),
      http.patch("/api/me", async () => {
        await save.promise;
        return HttpResponse.json({ ...me, locale: "fr-FR" });
      }),
      ...capabilityHandlers("admin"),
    );
    const { queryClient } = await renderApp("/w/w1", "en-US");
    await pick(en.header.language, en.languages["fr-FR"]);
    await queryClient.refetchQueries({ queryKey: ["me"] });
    await new Promise((r) => setTimeout(r, 50));
    expect(i18n.language).toBe("fr-FR");
    save.release();
  });

  it("does not let a late save answer reach the next signed-in user", async () => {
    const save = gate();
    let user: "a" | "b" = "a";
    server.use(
      http.get("/api/me", () =>
        HttpResponse.json(
          user === "a"
            ? { ...me, id: "ua", locale: "en-US" }
            : { ...me, id: "ub", locale: "en-US" },
        ),
      ),
      http.patch("/api/me", async () => {
        await save.promise;
        return HttpResponse.json({ ...me, id: "ua", locale: "fr-FR" });
      }),
      http.post("/api/auth/sign-out", () => HttpResponse.json({ ok: true })),
      http.post("/api/auth/sign-in/email", () => {
        user = "b";
        return HttpResponse.json({ ok: true });
      }),
      ...capabilityHandlers("admin"),
    );
    const { queryClient } = await renderApp("/w/w1", "en-US");
    await pick(en.header.language, en.languages["fr-FR"]);
    await userEvent.click(await screen.findByRole("button", { name: fr.shell.userMenu }));
    await userEvent.click(await screen.findByRole("menuitem", { name: fr.header.signOut }));
    await userEvent.type(await screen.findByLabelText(fr.auth.login.email), "b@b.c");
    await userEvent.type(screen.getByLabelText(fr.auth.login.password), "secret-password");
    await userEvent.click(screen.getByRole("button", { name: fr.auth.login.submit }));
    await screen.findByRole("button", { name: /Langue|Language/ });
    await waitFor(() => expect(i18n.language).toBe("en-US"));
    save.release();
    await new Promise((r) => setTimeout(r, 50));
    expect(i18n.language).toBe("en-US");
    expect(queryClient.getQueryData<{ id: string; locale: string }>(["me"])).toMatchObject({
      id: "ub",
      locale: "en-US",
    });
  });

  it("shows the chosen language in the cached profile while the save is pending", async () => {
    const save = gate();
    server.use(
      profile("en-US"),
      http.patch("/api/me", async () => {
        await save.promise;
        return HttpResponse.json({ ...me, locale: "fr-FR" });
      }),
      ...capabilityHandlers("admin"),
    );
    const { queryClient } = await renderApp("/w/w1", "en-US");
    await pick(en.header.language, en.languages["fr-FR"]);
    await waitFor(() =>
      expect(queryClient.getQueryData<{ locale: string }>(["me"])?.locale).toBe("fr-FR"),
    );
    save.release();
  });

  it("sends the saves one after the other, ending on the last choice", async () => {
    const first = gate();
    const started: string[] = [];
    server.use(
      profile("en-US"),
      http.patch("/api/me", async ({ request }) => {
        const { locale } = (await request.json()) as { locale: "fr-FR" | "en-US" };
        started.push(locale);
        if (started.length === 1) await first.promise;
        return HttpResponse.json({ ...me, locale });
      }),
      ...capabilityHandlers("admin"),
    );
    await renderApp("/w/w1", "en-US");
    await pick(en.header.language, en.languages["fr-FR"]);
    await waitFor(() => expect(started).toEqual(["fr-FR"]));
    await pick(fr.header.language, fr.languages["en-US"]);
    await new Promise((r) => setTimeout(r, 50));
    expect(started).toEqual(["fr-FR"]);
    first.release();
    await waitFor(() => expect(started).toEqual(["fr-FR", "en-US"]));
    expect(i18n.language).toBe("en-US");
  });

  it("shows the failure only for the latest choice", async () => {
    const first = gate();
    let calls = 0;
    server.use(
      profile("en-US"),
      http.patch("/api/me", async ({ request }) => {
        calls += 1;
        const { locale } = (await request.json()) as { locale: "fr-FR" | "en-US" };
        if (calls === 1) {
          await first.promise;
          return HttpResponse.json({}, { status: 500 });
        }
        return HttpResponse.json({ ...me, locale });
      }),
      ...capabilityHandlers("admin"),
    );
    await renderApp("/w/w1", "en-US");
    await pick(en.header.language, en.languages["fr-FR"]);
    await pick(fr.header.language, fr.languages["en-US"]);
    first.release();
    await waitFor(() => expect(calls).toBe(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(en.header.languageNotSaved)).not.toBeInTheDocument();
    expect(screen.queryByText(fr.header.languageNotSaved)).not.toBeInTheDocument();
  });
});
