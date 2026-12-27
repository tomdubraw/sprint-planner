import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import en from "../../i18n/en-US.json";
import fr from "../../i18n/fr-FR.json";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";
import { setup as setupProject } from "../tasks/task-panel-test-kit";

const acme = { id: "w1", name: "Acme", roleKey: "admin" };
const beta = { id: "w2", name: "Beta", roleKey: "editor" };

const contact = {
  id: "t1",
  key: "APP-1",
  title: "Formulaire contact",
  projectId: "p1",
  projectName: "App",
  workspaceId: "w1",
  workspaceName: "Acme",
  status: "In progress",
  done: false,
  priority: "high",
  dueDate: null as string | null,
};
const old = {
  ...contact,
  id: "t2",
  key: "APP-2",
  title: "Maquette",
  status: "Shipped",
  done: true,
};

function setup(open: unknown[] = [contact], workspaces = [acme]) {
  setupProject("admin", [
    http.get("/api/workspaces", () => HttpResponse.json(workspaces)),
    http.get("/api/me/tasks", ({ request }) =>
      HttpResponse.json(
        new URL(request.url).searchParams.get("includeDone") === "true" ? [...open, old] : open,
      ),
    ),
  ]);
}
const row = async (name: RegExp) => screen.findByRole("row", { name });

describe("my tasks page", () => {
  it("shows the loading state, then the tasks with their project, status, priority and due date", async () => {
    let answer = () => {};
    setup();
    server.use(
      http.get("/api/me/tasks", async () => {
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
        return HttpResponse.json([{ ...contact, dueDate: "2999-03-04" }]);
      }),
    );
    await renderApp("/my-tasks");
    expect(await screen.findByRole("heading", { name: en.myTasks.title })).toBeInTheDocument();
    expect(await screen.findByText(en.common.loading)).toBeInTheDocument();
    answer();
    const line = await row(/Formulaire contact/);
    expect(
      within(line)
        .getAllByRole("cell")
        .map((c) => c.textContent),
    ).toEqual([
      "APP-1",
      "Formulaire contact",
      "App",
      "In progress",
      `${en.task.priority.high}`,
      "Mar 4, 2999",
    ]);
    expect(screen.queryByText(en.common.loading)).not.toBeInTheDocument();
  });

  it("opens the task in the backlog of its project", async () => {
    setup();
    const { router } = await renderApp("/my-tasks");
    await userEvent.click(await screen.findByRole("link", { name: "Formulaire contact" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/p/p1/backlog"));
    expect(router.state.location.search).toEqual({ taskId: "t1" });
  });

  it("says when there is nothing", async () => {
    setup([]);
    await renderApp("/my-tasks");
    expect(await screen.findByText(en.myTasks.emptyTitle)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("says when the read failed, and does not call it empty", async () => {
    setup();
    server.use(http.get("/api/me/tasks", () => HttpResponse.json({}, { status: 500 })));
    await renderApp("/my-tasks");
    expect(await screen.findByRole("alert")).toHaveTextContent(en.common.error);
    expect(screen.queryByText(en.myTasks.emptyTitle)).not.toBeInTheDocument();
  });

  it("shows the done tasks only on request", async () => {
    setup();
    await renderApp("/my-tasks", "fr-FR");
    const box = await screen.findByRole("checkbox", { name: "Afficher les terminées" });
    expect(box).not.toBeChecked();
    await row(/Formulaire contact/);
    expect(screen.queryByText("Maquette")).not.toBeInTheDocument();
    await userEvent.click(box);
    expect(await row(/Maquette/)).toHaveTextContent(fr.relations.done);
    expect(await row(/Formulaire contact/)).not.toHaveTextContent(fr.relations.done);
    await userEvent.click(box);
    await waitFor(() => expect(screen.queryByText("Maquette")).not.toBeInTheDocument());
  });

  it("writes that an open task is overdue, not a done one nor one due later", async () => {
    setup([
      { ...contact, dueDate: "2020-01-05" },
      { ...contact, id: "t3", title: "Later", dueDate: "2999-01-05" },
      { ...contact, id: "t4", title: "Finished", done: true, dueDate: "2020-01-05" },
    ]);
    await renderApp("/my-tasks");
    expect(await row(/Formulaire contact/)).toHaveTextContent(/days overdue/);
    expect(await row(/Later/)).not.toHaveTextContent(/overdue/);
    expect(await row(/Finished/)).not.toHaveTextContent(/overdue/);
  });

  it("names the workspace only when there are several", async () => {
    setup();
    const first = await renderApp("/my-tasks");
    expect(await row(/Formulaire contact/)).not.toHaveTextContent("Acme");
    first.unmount();
    setup([contact], [acme, beta]);
    await renderApp("/my-tasks");
    await waitFor(async () => expect(await row(/Formulaire contact/)).toHaveTextContent("Acme"));
  });

  it("sends a visitor who is not signed in to the login page", async () => {
    server.use(
      http.get("/api/me", () =>
        HttpResponse.json({ error: { code: "UNAUTHENTICATED", message: "x" } }, { status: 401 }),
      ),
    );
    const { router } = await renderApp("/my-tasks");
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  });

  it("is reachable without any workspace, from a sidebar link marked active", async () => {
    setup([], []);
    const { router } = await renderApp("/workspaces");
    const nav = within(await screen.findByRole("navigation", { name: en.shell.nav }));
    await userEvent.click(await nav.findByRole("link", { name: en.myTasks.title }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/my-tasks"));
    expect(nav.getByRole("link", { name: en.myTasks.title })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(await screen.findByText(en.myTasks.emptyTitle)).toBeInTheDocument();
    const breadcrumb = screen.getByRole("navigation", { name: en.common.breadcrumb });
    expect(breadcrumb).toHaveTextContent(en.myTasks.title);
  });

  it("is linked above the projects of a workspace", async () => {
    setup();
    server.use(
      http.get("/api/workspaces/w1/projects", () =>
        HttpResponse.json([{ id: "p1", workspaceId: "w1", key: "APP", name: "App" }]),
      ),
    );
    await renderApp("/w/w1");
    const nav = within(await screen.findByRole("navigation", { name: en.shell.nav }));
    await nav.findByRole("link", { name: /APP/ });
    expect(nav.getAllByRole("link")[0]).toHaveAttribute("href", "/my-tasks");
  });

  it("reads the tasks again every minute: no live signal reaches this page", async () => {
    let title = "Formulaire contact";
    setup();
    server.use(http.get("/api/me/tasks", () => HttpResponse.json([{ ...contact, title }])));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await renderApp("/my-tasks");
      await row(/Formulaire contact/);
      title = "Nouveau titre";
      await vi.advanceTimersByTimeAsync(50_000);
      expect(screen.queryByText("Nouveau titre")).not.toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(11_000);
      expect(await row(/Nouveau titre/)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads the tasks again when a write started on the previous page ends", async () => {
    let title = "Formulaire contact";
    let save = () => {};
    let reads = 0;
    setup();
    server.use(
      http.get("/api/me/tasks", () => {
        reads++;
        return HttpResponse.json([{ ...contact, title }]);
      }),
      http.patch("/api/tasks/t1", async () => {
        await new Promise<void>((resolve) => {
          save = () => {
            title = "Nouveau titre";
            resolve();
          };
        });
        return HttpResponse.json({});
      }),
    );
    const { router } = await renderApp("/p/p1/backlog?taskId=t1");
    const field = await screen.findByRole("textbox", { name: en.task.title });
    fireEvent.change(field, { target: { value: "Nouveau titre" } });
    fireEvent.blur(field);
    await router.navigate({ to: "/my-tasks" });
    await row(/Formulaire contact/);
    expect(reads).toBe(1);
    save();
    expect(await row(/Nouveau titre/)).toBeInTheDocument();
  });
});
