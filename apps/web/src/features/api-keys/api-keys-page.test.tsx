import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import en from "../../i18n/en-US.json";
import fr from "../../i18n/fr-FR.json";
import { capabilityHandlers, me } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const words = en.apiKeys;
const KEY = "sp_Zk3vTqLw8mN1xR5yB7cD9eF2gH4jK6pQ0sU8wY1aC3e";
const ROTATED = "sp_Rt8nWqXe5vM2kL9jH6gF3dS0aP7oI4uY1tR8eW5qZ2x";
const READ = "read -rs SPRINT_PLANNER_KEY && export SPRINT_PLANNER_KEY";
const ADD = `claude mcp add --transport http sprint-planner ${window.location.origin}/api/mcp --header 'Authorization: Bearer \${SPRINT_PLANNER_KEY}'`;

type Row = {
  id: string;
  name: string;
  start: string;
  createdAt: string;
  lastUsedAt: string | null;
};
const row = (id: string, over: Partial<Row> = {}): Row => ({
  id,
  name: id,
  start: "sp_abcd",
  createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  lastUsedAt: null,
  ...over,
});
const failure = (status: number) =>
  HttpResponse.json({ error: { code: "X", message: "x" } }, { status });

/** The API's keys; `api.status` is the answer of the next writes when it is not 200. */
function serve(rows: Row[] = []) {
  const api = {
    rows,
    status: 200,
    names: [] as string[],
    deleted: [] as string[],
    rotated: [] as string[],
  };
  server.use(
    ...capabilityHandlers("reader"),
    http.get("/api/me/api-keys", () => HttpResponse.json(api.rows)),
    http.post("/api/me/api-keys", async ({ request }) => {
      const { name } = (await request.json()) as { name: string };
      api.names.push(name);
      if (api.status !== 200) return failure(api.status);
      const created = row("new", { name, start: KEY.slice(0, 7) });
      api.rows = [created, ...api.rows];
      return HttpResponse.json({ ...created, key: KEY }, { status: 201 });
    }),
    http.post("/api/me/api-keys/:keyId/rotate", ({ params }) => {
      api.rotated.push(String(params.keyId));
      const found = api.rows.find((r) => r.id === params.keyId);
      if (api.status !== 200 || !found) return failure(api.status);
      const rotated = { ...found, start: ROTATED.slice(0, 7), lastUsedAt: null };
      api.rows = api.rows.map((r) => (r === found ? rotated : r));
      return HttpResponse.json({ ...rotated, key: ROTATED });
    }),
    http.delete("/api/me/api-keys/:keyId", ({ params }) => {
      api.deleted.push(String(params.keyId));
      if (api.status !== 200) return failure(api.status);
      api.rows = api.rows.filter((r) => r.id !== params.keyId);
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return api;
}

const button = (name: string) => screen.findByRole("button", { name });
const shownKey = () => screen.findByDisplayValue(KEY);
async function create(name = "CI") {
  await userEvent.type(await screen.findByRole("textbox", { name: words.name }), name);
  await userEvent.click(await button(words.create));
}

describe("API keys page", () => {
  it("opens from the account menu and names itself in the breadcrumb", async () => {
    serve();
    await renderApp("/workspaces");
    await userEvent.click(await button(en.shell.userMenu));
    await userEvent.click(await screen.findByRole("menuitem", { name: words.title }));
    expect(await screen.findByRole("heading", { level: 1, name: words.title })).toBeInTheDocument();
    const breadcrumb = within(screen.getByRole("navigation", { name: en.common.breadcrumb }));
    expect(breadcrumb.getByText(words.title)).toBeInTheDocument();
    expect(breadcrumb.queryByText(en.workspaces.title)).not.toBeInTheDocument();
  });

  it("creates a key, shows it in a read-only field and lists it", async () => {
    const api = serve();
    await renderApp("/settings/api-keys");
    expect(await screen.findByText(words.empty)).toBeInTheDocument();
    await create("  CI  ");
    const field = await shownKey();
    expect(field).toHaveAttribute("readonly");
    expect(field).toHaveAccessibleName("Key “CI”");
    expect(field).toHaveAccessibleDescription(words.shownOnce);
    expect(field).toHaveFocus();
    expect(api.names).toEqual(["CI"]);
    expect(await button("Revoke CI")).toBeInTheDocument();
    expect(screen.queryByText(words.empty)).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: words.name })).toHaveValue("");
  });

  it("does not create a key without a name", async () => {
    const api = serve();
    await renderApp("/settings/api-keys");
    expect(await button(words.create)).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox", { name: words.name }), "   {Enter}");
    expect(await button(words.create)).toBeDisabled();
    expect(api.names).toEqual([]);
  });

  it("keeps the key out of the query and mutation caches", async () => {
    serve();
    const { queryClient } = await renderApp("/settings/api-keys");
    await create();
    await shownKey();
    await button("Revoke CI");
    const cached = JSON.stringify([
      queryClient
        .getQueryCache()
        .getAll()
        .map((query) => query.state),
      queryClient
        .getMutationCache()
        .getAll()
        .map((mutation) => mutation.state),
    ]);
    // The listing is there, so the caches were really read.
    expect(cached).toContain(KEY.slice(0, 7));
    expect(cached).not.toContain(KEY);
  });

  it("forgets the key once the page is left", async () => {
    serve();
    const { router } = await renderApp("/settings/api-keys");
    await create();
    await shownKey();
    await router.navigate({ to: "/workspaces" });
    await waitFor(() => expect(screen.queryByDisplayValue(KEY)).not.toBeInTheDocument());
    await router.navigate({ to: "/settings/api-keys" });
    expect(await button("Revoke CI")).toBeInTheDocument();
    expect(screen.queryByDisplayValue(KEY)).not.toBeInTheDocument();
  });

  it("forgets the key when another account signs in from another tab, not on a plain refresh", async () => {
    serve();
    const { queryClient } = await renderApp("/settings/api-keys");
    await create();
    await shownKey();
    await queryClient.refetchQueries({ queryKey: ["me"], exact: true });
    expect(screen.getByDisplayValue(KEY)).toBeInTheDocument();
    server.use(http.get("/api/me", () => HttpResponse.json({ ...me, id: "u2", name: "B" })));
    await queryClient.refetchQueries({ queryKey: ["me"], exact: true });
    await waitFor(() => expect(screen.queryByDisplayValue(KEY)).not.toBeInTheDocument());
    expect(screen.getByRole("heading", { level: 1, name: words.title })).toBeInTheDocument();
  });

  it("never shows the keys of the previous account while those of the new one load", async () => {
    serve([row("k1", { name: "Key of A" })]);
    const { queryClient } = await renderApp("/settings/api-keys");
    expect(await screen.findByText("Key of A")).toBeInTheDocument();
    server.use(
      http.get("/api/me", () => HttpResponse.json({ ...me, id: "u2", name: "B" })),
      http.get("/api/me/api-keys", () => new Promise<never>(() => {})),
    );
    await queryClient.refetchQueries({ queryKey: ["me"], exact: true });
    await waitFor(() => expect(screen.queryByText("Key of A")).not.toBeInTheDocument());
    expect(screen.getByText(en.common.loading)).toBeInTheDocument();
  });

  it.each([
    ["a refusal", () => failure(500)],
    ["a network failure", () => HttpResponse.error()],
  ])("says so when the creation meets %s, and keeps the name", async (_, answer) => {
    serve();
    server.use(http.post("/api/me/api-keys", answer));
    await renderApp("/settings/api-keys");
    await create();
    expect(await screen.findByRole("alert")).toHaveTextContent(en.common.error);
    expect(screen.getByRole("textbox", { name: words.name })).toHaveValue("CI");
    expect(await button(words.create)).toBeEnabled();
  });

  it("copies the key, each command and the address", async () => {
    serve();
    const user = userEvent.setup();
    await renderApp("/settings/api-keys");
    await create();
    await shownKey();
    for (const [name, text] of [
      [words.copyKey, KEY],
      [words.claude.copyRead, READ],
      [words.claude.copyAdd, ADD],
      [words.others.copyAddress, `${window.location.origin}/api/mcp`],
    ] as const) {
      await user.click(await button(name));
      await waitFor(async () => expect(await navigator.clipboard.readText()).toBe(text));
    }
    expect((await screen.findAllByText(words.copied)).length).toBeGreaterThan(0);
  });

  it("says when a copy failed", async () => {
    serve();
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("no"));
    try {
      await renderApp("/settings/api-keys");
      await create();
      await user.click(await button(words.copyKey));
      expect(await screen.findByText(words.copyError)).toBeInTheDocument();
      expect(screen.queryByText(words.copied)).not.toBeInTheDocument();
    } finally {
      write.mockRestore();
    }
  });

  it("shows the commands before and after a creation, never with the key", async () => {
    serve();
    const { container } = await renderApp("/settings/api-keys");
    expect(await screen.findByText(READ)).toBeInTheDocument();
    expect(screen.getByText(ADD)).toBeInTheDocument();
    await create();
    await shownKey();
    expect(screen.getByText(READ)).toBeInTheDocument();
    expect(screen.getByText(ADD)).toBeInTheDocument();
    expect(container.textContent).not.toContain(KEY);
  });

  it("opens the OpenAPI document without leaving the page", async () => {
    serve();
    await renderApp("/settings/api-keys");
    const link = await screen.findByRole("link", { name: words.others.openapi });
    expect(link).toHaveAttribute("href", "/api/openapi.json");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("lists the start of each key, its creation and its last use", async () => {
    serve([
      row("k1", {
        name: "CI",
        start: "sp_1234",
        lastUsedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      }),
      row("k2", { name: "Agent" }),
    ]);
    await renderApp("/settings/api-keys", "fr-FR");
    const list = await screen.findByRole("list", { name: fr.apiKeys.list });
    const [used, unused] = within(list).getAllByRole("listitem");
    expect(used).toHaveTextContent("CI");
    expect(used).toHaveTextContent("sp_1234…");
    expect(used).toHaveTextContent("Créée il y a 3 jours");
    expect(used).toHaveTextContent("Dernière utilisation il y a 2 heures");
    expect(unused).toHaveTextContent("Agent");
    expect(unused).toHaveTextContent("Jamais utilisée");
    expect(screen.getByText(fr.apiKeys.resetNotice)).toBeInTheDocument();
  });

  it("says when the list could not be read", async () => {
    serve();
    server.use(http.get("/api/me/api-keys", () => failure(500)));
    await renderApp("/settings/api-keys");
    expect(await screen.findByRole("alert")).toHaveTextContent(en.common.error);
    expect(screen.queryByText(words.empty)).not.toBeInTheDocument();
  });

  it("revokes a key after a confirmation that names it", async () => {
    const api = serve([row("k1", { name: "CI", start: "sp_1234" }), row("k2", { name: "Agent" })]);
    await renderApp("/settings/api-keys");
    await userEvent.click(await button("Revoke CI"));
    let dialog = await screen.findByRole("dialog", { name: "Revoke “CI”?" });
    expect(dialog).toHaveTextContent("sp_1234…");
    await userEvent.click(within(dialog).getByRole("button", { name: words.cancel }));
    expect(api.deleted).toEqual([]);
    await waitFor(() => expect(screen.getByRole("button", { name: "Revoke CI" })).toHaveFocus());
    await userEvent.click(await button("Revoke CI"));
    dialog = await screen.findByRole("dialog", { name: "Revoke “CI”?" });
    await userEvent.click(within(dialog).getByRole("button", { name: words.revoke }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Revoke CI" })).not.toBeInTheDocument(),
    );
    expect(api.deleted).toEqual(["k1"]);
    expect(await button("Revoke Agent")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: words.list })).toHaveFocus();
  });

  it("no longer shows a new key once it is revoked", async () => {
    serve();
    await renderApp("/settings/api-keys");
    await create();
    await shownKey();
    await userEvent.click(await button("Revoke CI"));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: words.revoke }));
    await waitFor(() => expect(screen.queryByDisplayValue(KEY)).not.toBeInTheDocument());
  });

  it("keeps the confirmation open and says so when the revocation fails", async () => {
    const api = serve([row("k1", { name: "CI" })]);
    api.status = 500;
    await renderApp("/settings/api-keys");
    await userEvent.click(await button("Revoke CI"));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: words.revoke }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(en.common.error);
  });

  it("rotates a key after a confirmation, then shows the new one under the same name", async () => {
    const api = serve([row("k1", { name: "CI", start: "sp_1234" }), row("k2", { name: "Agent" })]);
    const { queryClient } = await renderApp("/settings/api-keys");
    await userEvent.click(await button("Rotate CI"));
    let dialog = await screen.findByRole("dialog", { name: "Rotate “CI”?" });
    expect(dialog).toHaveTextContent("sp_1234…");
    await userEvent.click(within(dialog).getByRole("button", { name: words.cancel }));
    expect(api.rotated).toEqual([]);
    await waitFor(() => expect(screen.getByRole("button", { name: "Rotate CI" })).toHaveFocus());

    await userEvent.click(await button("Rotate CI"));
    dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: words.rotate }));
    const field = await screen.findByDisplayValue(ROTATED);
    expect(field).toHaveAccessibleName("Key “CI”");
    expect(api.rotated).toEqual(["k1"]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await screen.findByText(`${ROTATED.slice(0, 7)}…`)).toBeInTheDocument();
    expect(screen.queryByText("sp_1234…")).not.toBeInTheDocument();
    expect(field).toHaveFocus();
    const states = [
      ...queryClient.getQueryCache().getAll(),
      ...queryClient.getMutationCache().getAll(),
    ].map((entry) => entry.state);
    expect(JSON.stringify(states)).not.toContain(ROTATED);
  });

  it("replaces the key just created by its rotated value, and focuses it", async () => {
    serve();
    await renderApp("/settings/api-keys");
    await create();
    await shownKey();
    await userEvent.click(await button("Rotate CI"));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: words.rotate }));
    const field = await screen.findByDisplayValue(ROTATED);
    await waitFor(() => expect(field).toHaveFocus());
    expect(screen.queryByDisplayValue(KEY)).not.toBeInTheDocument();
  });

  it("keeps the confirmation open until the answer, so that no other action crosses it", async () => {
    const rows = [row("k1", { name: "CI" }), row("k2", { name: "Agent" })];
    serve(rows);
    let answer = () => {};
    const waiting = new Promise<void>((resolve) => {
      answer = resolve;
    });
    server.use(
      http.post("/api/me/api-keys/:keyId/rotate", async () => {
        await waiting;
        return HttpResponse.json({ ...rows[0], key: ROTATED });
      }),
    );
    await renderApp("/settings/api-keys");
    await userEvent.click(await button("Rotate CI"));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: words.rotate }));
    expect(within(dialog).getByRole("button", { name: words.rotate })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: words.cancel })).toBeDisabled();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    answer();
    expect(await screen.findByDisplayValue(ROTATED)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens no confirmation while a creation is pending: its key would be replaced unseen", async () => {
    serve([row("k1", { name: "Agent" })]);
    let answer = () => {};
    const waiting = new Promise<void>((resolve) => {
      answer = resolve;
    });
    server.use(
      http.post("/api/me/api-keys", async () => {
        await waiting;
        return HttpResponse.json({ ...row("new", { name: "CI" }), key: KEY }, { status: 201 });
      }),
    );
    await renderApp("/settings/api-keys");
    await button("Rotate Agent");
    await create();
    expect(await button("Rotate Agent")).toBeDisabled();
    expect(await button("Revoke Agent")).toBeDisabled();
    answer();
    await shownKey();
    expect(await button("Rotate Agent")).toBeEnabled();
  });

  it.each([
    ["is lost", () => HttpResponse.error()],
    ["is a failure of the server", () => failure(502)],
  ])(
    "warns on the key, and hides its old value, when the answer of a rotation %s",
    async (_, answer) => {
      const api = serve([row("k1", { name: "Agent" })]);
      server.use(
        http.post(
          "/api/me/api-keys/:keyId/rotate",
          () => {
            api.rows = api.rows.map((r) => (r.id === "new" ? { ...r, start: "sp_5678" } : r));
            return answer();
          },
          { once: true },
        ),
      );
      await renderApp("/settings/api-keys");
      await create();
      await shownKey();
      const rotate = async () => {
        await userEvent.click(await button("Rotate CI"));
        const dialog = await screen.findByRole("dialog");
        await userEvent.click(within(dialog).getByRole("button", { name: words.rotate }));
      };
      await rotate();
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(words.rotateError);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.queryByDisplayValue(KEY)).not.toBeInTheDocument();
      expect(await screen.findByText("sp_5678…")).toBeInTheDocument();
      expect(
        screen.getAllByRole("listitem").find((item) => item.contains(alert)),
      ).toHaveTextContent("CI");
      await waitFor(() => expect(screen.getByRole("button", { name: "Rotate CI" })).toHaveFocus());

      await rotate();
      expect(await screen.findByDisplayValue(ROTATED)).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  it("keeps the confirmation and the key just created when a rotation is refused", async () => {
    const api = serve();
    await renderApp("/settings/api-keys");
    await create();
    await shownKey();
    api.status = 400;
    await userEvent.click(await button("Rotate CI"));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: words.rotate }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(en.common.error);
    expect(screen.getByDisplayValue(KEY)).toBeInTheDocument();
  });

  describe("when another account signed in from another tab, before the page knows", () => {
    /** The API answers for the cookie, now that of B. */
    function signInAsB() {
      const created: string[] = [];
      const refusesA = (request: Request) =>
        new URL(request.url).searchParams.get("userId") === "u2" ? undefined : failure(409);
      server.use(
        http.get("/api/me", () => HttpResponse.json({ ...me, id: "u2", name: "B" })),
        http.get(
          "/api/me/api-keys",
          ({ request }) =>
            refusesA(request) ?? HttpResponse.json([row("b1", { name: "Key of B" })]),
        ),
        http.post("/api/me/api-keys", ({ request }) => {
          const refusal = refusesA(request);
          if (refusal) return refusal;
          created.push("B");
          return HttpResponse.json({ ...row("new"), key: KEY }, { status: 201 });
        }),
      );
      return created;
    }

    it("a refresh of the list turns to that account, and keeps its keys out of the first one", async () => {
      serve([row("k1", { name: "Key of A" })]);
      const { queryClient } = await renderApp("/settings/api-keys");
      await screen.findByText("Key of A");
      signInAsB();
      await queryClient.refetchQueries({ queryKey: ["me", "api-keys", me.id] });
      expect(await screen.findByText("Key of B")).toBeInTheDocument();
      expect(screen.queryByText("Key of A")).not.toBeInTheDocument();
      const ofA = queryClient.getQueryData(["me", "api-keys", me.id]);
      expect(JSON.stringify(ofA)).not.toContain("Key of B");
    });

    it("a creation creates nothing, and the page turns to that account", async () => {
      serve([row("k1", { name: "Key of A" })]);
      await renderApp("/settings/api-keys");
      await screen.findByText("Key of A");
      const created = signInAsB();
      await create();
      expect(await screen.findByText("Key of B")).toBeInTheDocument();
      expect(created).toEqual([]);
      expect(screen.queryByDisplayValue(KEY)).not.toBeInTheDocument();
    });
  });

  it("takes a key already revoked elsewhere as revoked", async () => {
    const api = serve([row("k1", { name: "CI" })]);
    api.status = 404;
    await renderApp("/settings/api-keys");
    await userEvent.click(await button("Revoke CI"));
    api.rows = [];
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: words.revoke }));
    expect(await screen.findByText(words.empty)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
