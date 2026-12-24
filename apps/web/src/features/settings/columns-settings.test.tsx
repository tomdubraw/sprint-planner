import { BUILT_IN_ROLES } from "@sp/permissions";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import { capabilityHandlers, me, project } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const columns = [
  { id: "c2", projectId: "p1", name: "Doing", isDone: false, position: 1 },
  { id: "c1", projectId: "p1", name: "Todo", isDone: false, position: 0 },
  { id: "c3", projectId: "p1", name: "Done", isDone: true, position: 2 },
];

function setup(extra: Parameters<typeof server.use>) {
  server.use(
    ...capabilityHandlers("admin"),
    http.get("/api/projects/p1", () => HttpResponse.json(project)),
    http.get("/api/projects/p1/columns", () => HttpResponse.json(columns)),
    ...extra,
  );
}

describe("column settings", () => {
  it("lists columns ordered by position, verbatim names", async () => {
    setup([]);
    await renderApp("/p/p1/settings");
    await screen.findByDisplayValue("Todo");
    const names = screen
      .getAllByLabelText(en.settings.columns.name)
      .map((input) => (input as HTMLInputElement).value);
    expect(names).toEqual(["Todo", "Doing", "Done"]);
  });

  it("marks done columns with a badge", async () => {
    setup([]);
    await renderApp("/p/p1/settings");
    const done = (await screen.findByDisplayValue("Done")).closest("li") as HTMLElement;
    const todo = screen.getByDisplayValue("Todo").closest("li") as HTMLElement;
    expect(within(done).getByText(en.settings.columns.doneBadge)).toBeInTheDocument();
    expect(within(todo).queryByText(en.settings.columns.doneBadge)).not.toBeInTheDocument();
  });

  it("disables moving the first column up and the last one down", async () => {
    setup([]);
    await renderApp("/p/p1/settings");
    const todo = (await screen.findByDisplayValue("Todo")).closest("li") as HTMLElement;
    const done = screen.getByDisplayValue("Done").closest("li") as HTMLElement;
    expect(within(todo).getByRole("button", { name: en.settings.columns.moveUp })).toBeDisabled();
    expect(within(done).getByRole("button", { name: en.settings.columns.moveDown })).toBeDisabled();
  });

  it("renames, toggles done and moves a column", async () => {
    const patches: Record<string, unknown> = {};
    const patch = http.patch("/api/columns/:id", async ({ request, params }) => {
      patches[`${params.id}:${Object.keys((await request.clone().json()) as object)[0]}`] =
        await request.json();
      return HttpResponse.json({});
    });
    setup([patch]);
    await renderApp("/p/p1/settings");
    const input = await screen.findByDisplayValue("Todo");
    await userEvent.clear(input);
    await userEvent.type(input, "Backlog{Enter}");
    await waitFor(() => expect(patches["c1:name"]).toEqual({ name: "Backlog" }));

    const doing = screen.getByDisplayValue("Doing").closest("li") as HTMLElement;
    await userEvent.click(within(doing).getByLabelText(en.settings.columns.isDone));
    await waitFor(() => expect(patches["c2:isDone"]).toEqual({ isDone: true }));
    await userEvent.click(within(doing).getByRole("button", { name: en.settings.columns.moveUp }));
    await waitFor(() => expect(patches["c2:position"]).toEqual({ position: 0 }));
  });

  it("keeps a column name being typed when someone else renames it, and saves it on blur", async () => {
    const patches: unknown[] = [];
    const rows = columns.map((c) => ({ ...c }));
    setup([]);
    server.use(
      http.get("/api/projects/p1/columns", () => HttpResponse.json(rows)),
      http.patch("/api/columns/:id", async ({ request }) => {
        patches.push(await request.json());
        return HttpResponse.json({});
      }),
    );
    const { queryClient } = await renderApp("/p/p1/settings");
    const input = await screen.findByDisplayValue("Todo");
    await userEvent.click(input);
    await userEvent.type(input, " mine");
    (rows.find((c) => c.id === "c1") as { name: string }).name = "Theirs";
    await queryClient.invalidateQueries({ queryKey: ["projects", "p1"] });
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.getByDisplayValue("Todo mine")).toBe(input);
    await userEvent.tab();
    await waitFor(() => expect(patches).toEqual([{ name: "Todo mine" }]));
  });

  it("adds a column", async () => {
    let body: unknown;
    setup([
      http.post("/api/projects/p1/columns", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ ...columns[0], id: "c4" }, { status: 201 });
      }),
    ]);
    await renderApp("/p/p1/settings");
    await userEvent.type(await screen.findByLabelText(en.settings.columns.newName), "Review");
    await userEvent.click(screen.getByRole("button", { name: en.settings.columns.add }));
    await waitFor(() => expect(body).toEqual({ name: "Review", isDone: false }));
  });

  it("deletes with a destination column", async () => {
    let moveTo: string | null = null;
    let deleted = false;
    setup([
      http.delete("/api/columns/c1", ({ request }) => {
        moveTo = new URL(request.url).searchParams.get("moveTo");
        deleted = true;
        return new HttpResponse(null, { status: 204 });
      }),
    ]);
    server.use(
      http.get("/api/projects/p1/columns", () =>
        HttpResponse.json(deleted ? columns.filter((c) => c.id !== "c1") : columns),
      ),
    );
    await renderApp("/p/p1/settings");
    const todo = (await screen.findByDisplayValue("Todo")).closest("li") as HTMLElement;
    await userEvent.click(within(todo).getByRole("combobox", { name: en.settings.columns.moveTo }));
    await userEvent.click(await screen.findByRole("option", { name: "Doing" }));
    await userEvent.click(within(todo).getByRole("button", { name: en.settings.columns.delete }));
    await waitFor(() => expect(moveTo).toBe("c2"));
    await waitFor(() => expect(screen.queryByDisplayValue("Todo")).not.toBeInTheDocument());
    expect(screen.getByDisplayValue("Doing")).toBeInTheDocument();
  });

  it("shows the translated invariant error on API 400", async () => {
    setup([
      http.patch("/api/columns/c3", () =>
        HttpResponse.json(
          {
            error: {
              code: "BAD_REQUEST",
              message: "A project needs at least one done column",
            },
          },
          { status: 400 },
        ),
      ),
    ]);
    await renderApp("/p/p1/settings");
    const done = (await screen.findByDisplayValue("Done")).closest("li") as HTMLElement;
    await userEvent.click(within(done).getByLabelText(en.settings.columns.isDone));
    expect(await screen.findByRole("alert")).toHaveTextContent(en.settings.columns.invariantError);
    expect(screen.queryByText("raw api text")).not.toBeInTheDocument();
  });

  it("asks for a destination when deleting a column that holds tasks", async () => {
    setup([
      http.delete("/api/columns/c1", () =>
        HttpResponse.json(
          { error: { code: "BAD_REQUEST", message: "Column contains tasks: moveTo is required" } },
          { status: 400 },
        ),
      ),
    ]);
    await renderApp("/p/p1/settings");
    const todo = (await screen.findByDisplayValue("Todo")).closest("li") as HTMLElement;
    await userEvent.click(within(todo).getByRole("button", { name: en.settings.columns.delete }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      en.settings.columns.destinationRequired,
    );
    expect(screen.queryByText(en.settings.columns.invariantError)).not.toBeInTheDocument();
  });

  it("shows the generic error on an unknown 400", async () => {
    setup([
      http.patch("/api/columns/c3", () =>
        HttpResponse.json({ error: { code: "BAD_REQUEST", message: "whatever" } }, { status: 400 }),
      ),
    ]);
    await renderApp("/p/p1/settings");
    const done = (await screen.findByDisplayValue("Done")).closest("li") as HTMLElement;
    await userEvent.click(within(done).getByLabelText(en.settings.columns.isDone));
    expect(await screen.findByRole("alert")).toHaveTextContent(en.common.error);
  });

  it("never shows not-found while capabilities load, nor requests an empty workspace id", async () => {
    const badRequests: string[] = [];
    server.events.on("request:unhandled", ({ request }) => badRequests.push(request.url));
    server.use(
      http.get("/api/me", () => HttpResponse.json(me)),
      http.get("/api/workspaces/w1/capabilities", async () => {
        await delay(100);
        return HttpResponse.json({ roleKey: "admin", grants: BUILT_IN_ROLES.admin.grants });
      }),
      http.get("/api/projects/p1", () => HttpResponse.json(project)),
      http.get("/api/projects/p1/columns", () => HttpResponse.json(columns)),
    );
    await renderApp("/p/p1/settings");
    await screen.findByText("APP");
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(en.common.notFound)).not.toBeInTheDocument();
    expect(await screen.findByDisplayValue("Todo")).toBeInTheDocument();
    expect(screen.queryByText(en.common.notFound)).not.toBeInTheDocument();
    expect(badRequests).toEqual([]);
  });
});
