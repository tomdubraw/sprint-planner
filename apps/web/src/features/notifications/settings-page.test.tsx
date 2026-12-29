import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import type {
  NotificationSettings,
  NotificationSettingsBody,
} from "../../api/queries/notifications";
import en from "../../i18n/en-US.json";
import { capabilityHandlers } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const words = en.notifications.settings;

/** The API's settings; `api.hold()` keeps the next saves waiting until the returned function is called. */
function serve(muted: Partial<NotificationSettingsBody> = {}) {
  const api = {
    status: 200,
    bodies: [] as NotificationSettingsBody[],
    saved: {
      email: true,
      mutedTypes: [],
      mutedWorkspaces: [],
      ...muted,
    } as NotificationSettingsBody,
    gate: Promise.resolve(),
    hold() {
      let release = () => {};
      api.gate = new Promise((resolve) => {
        release = resolve;
      });
      return release;
    },
  };
  const settings = (): NotificationSettings => {
    const on = (type: NotificationSettingsBody["mutedTypes"][number]) =>
      !api.saved.mutedTypes.includes(type);
    return {
      email: api.saved.email,
      types: {
        assigned: on("assigned"),
        commented: on("commented"),
        status_changed: on("status_changed"),
        sprint_started: on("sprint_started"),
        sprint_closed: on("sprint_closed"),
      },
      workspaces: [
        { id: "w1", name: "Acme" },
        { id: "w2", name: "Beta" },
      ].map((w) => ({ ...w, enabled: !api.saved.mutedWorkspaces.includes(w.id) })),
    };
  };
  server.use(
    ...capabilityHandlers("reader"),
    http.get("/api/me/notification-settings", () => HttpResponse.json(settings())),
    http.put("/api/me/notification-settings", async ({ request }) => {
      const body = (await request.json()) as NotificationSettingsBody;
      api.bodies.push(body);
      const { status } = api;
      await api.gate;
      if (status !== 200)
        return HttpResponse.json({ error: { code: "INTERNAL", message: "x" } }, { status });
      api.saved = body;
      return HttpResponse.json(settings());
    }),
  );
  return api;
}
const box = (name: string) => screen.findByRole("checkbox", { name });

describe("notification settings page", () => {
  it("is not left behind the sidebar on a small screen", async () => {
    serve();
    const original = window.matchMedia;
    window.matchMedia = (query: string) => ({ ...original(query), matches: false });
    try {
      await renderApp("/workspaces");
      await userEvent.click(await screen.findByRole("button", { name: en.shell.toggleSidebar }));
      await userEvent.click(await screen.findByRole("button", { name: en.shell.userMenu }));
      await userEvent.click(
        await screen.findByRole("menuitem", { name: en.notifications.preferences }),
      );
      expect(await box(words.email)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: en.shell.userMenu })).not.toBeInTheDocument();
    } finally {
      window.matchMedia = original;
    }
  });
  it("shows what is saved, and says it only concerns e-mails", async () => {
    serve({ mutedTypes: ["commented"], mutedWorkspaces: ["w2"] });
    await renderApp("/settings/notifications");
    expect(await box(words.email)).toBeChecked();
    expect(
      screen.getByRole("heading", { level: 1, name: en.notifications.preferences }),
    ).toBeInTheDocument();
    expect(screen.getByText(words.intro)).toBeInTheDocument();
    const events = within(screen.getByRole("group", { name: words.events }));
    expect(events.getAllByRole("checkbox")).toHaveLength(5);
    expect(events.getByRole("checkbox", { name: words.types.assigned })).toBeChecked();
    expect(events.getByRole("checkbox", { name: words.types.commented })).not.toBeChecked();
    const workspaces = within(screen.getByRole("group", { name: words.workspaces }));
    expect(workspaces.getByRole("checkbox", { name: "Acme" })).toBeChecked();
    expect(workspaces.getByRole("checkbox", { name: "Beta" })).not.toBeChecked();
  });

  it.each([
    [words.email, { email: false }],
    [words.types.assigned, { mutedTypes: ["commented", "assigned"] }],
    [words.types.commented, { mutedTypes: [] }],
    [words.types.status_changed, { mutedTypes: ["commented", "status_changed"] }],
    [words.types.sprint_started, { mutedTypes: ["commented", "sprint_started"] }],
    [words.types.sprint_closed, { mutedTypes: ["commented", "sprint_closed"] }],
    ["Acme", { mutedWorkspaces: ["w2", "w1"] }],
    ["Beta", { mutedWorkspaces: [] }],
  ])("saves the switch « %s » and nothing else", async (name, change) => {
    const api = serve({ mutedTypes: ["commented"], mutedWorkspaces: ["w2"] });
    await renderApp("/settings/notifications");
    const before = (await box(name)).getAttribute("aria-checked");
    await userEvent.click(await box(name));
    const [body] = await waitFor(() => {
      expect(api.bodies).toHaveLength(1);
      return api.bodies;
    });
    const expected = {
      email: true,
      mutedTypes: ["commented"],
      mutedWorkspaces: ["w2"],
      ...change,
    };
    expect({
      email: body?.email,
      mutedTypes: new Set(body?.mutedTypes),
      mutedWorkspaces: new Set(body?.mutedWorkspaces),
    }).toEqual({
      email: expected.email,
      mutedTypes: new Set(expected.mutedTypes),
      mutedWorkspaces: new Set(expected.mutedWorkspaces),
    });
    expect(await box(name)).toHaveAttribute("aria-checked", before === "true" ? "false" : "true");
    expect(screen.queryByText(words.saveError)).not.toBeInTheDocument();
  });

  it("restores a switch whose save failed, and says so", async () => {
    const api = serve();
    api.status = 500;
    const release = api.hold();
    await renderApp("/settings/notifications");
    await userEvent.click(await box("Acme"));
    expect(await box("Acme")).not.toBeChecked();
    release();
    expect(await screen.findByText(words.saveError)).toBeInTheDocument();
    expect(await box("Acme")).toBeChecked();
  });

  it("keeps two quick changes, sent one after the other", async () => {
    const api = serve();
    const release = api.hold();
    await renderApp("/settings/notifications");
    await userEvent.click(await box(words.types.assigned));
    await userEvent.click(await box("Beta"));
    expect(await box(words.types.assigned)).not.toBeChecked();
    expect(await box("Beta")).not.toBeChecked();
    expect(api.bodies).toHaveLength(1);
    release();
    await waitFor(() =>
      expect(api.saved).toEqual({ email: true, mutedTypes: ["assigned"], mutedWorkspaces: ["w2"] }),
    );
    expect(await box(words.types.assigned)).not.toBeChecked();
    expect(await box("Beta")).not.toBeChecked();
  });

  it("says when the settings could not be read", async () => {
    serve();
    server.use(
      http.get("/api/me/notification-settings", () => HttpResponse.json({}, { status: 500 })),
    );
    await renderApp("/settings/notifications");
    expect(await screen.findByRole("alert")).toHaveTextContent(en.common.error);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("opens from the account menu and names itself in the breadcrumb", async () => {
    serve();
    await renderApp("/workspaces");
    await userEvent.click(await screen.findByRole("button", { name: en.shell.userMenu }));
    await userEvent.click(
      await screen.findByRole("menuitem", { name: en.notifications.preferences }),
    );
    expect(await box(words.email)).toBeInTheDocument();
    const breadcrumb = within(screen.getByRole("navigation", { name: en.common.breadcrumb }));
    expect(breadcrumb.getByText(en.notifications.preferences)).toBeInTheDocument();
    expect(breadcrumb.queryByText(en.workspaces.title)).not.toBeInTheDocument();
  });
});
