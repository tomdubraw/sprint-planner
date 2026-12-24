import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import { capabilityHandlers, me, project } from "../../test/fixtures";
import { renderApp } from "../../test/render";
import { server } from "../../test/setup";

const acme = { id: "w1", name: "Acme", roleKey: "admin" };
const beta = { id: "w2", name: "Beta", roleKey: "editor" };
const other = { ...project, id: "p2", key: "INT", name: "Interne" };

function setup(workspaces = [acme], role: "admin" | "reader" = "admin") {
  server.use(
    ...capabilityHandlers(role),
    http.get("/api/workspaces", () => HttpResponse.json(workspaces)),
    http.get("/api/workspaces/:id/projects", ({ params }) =>
      HttpResponse.json(params.id === "w1" ? [project, other] : []),
    ),
    http.get("/api/projects/p1", () => HttpResponse.json(project)),
    http.get("/api/projects/p1/backlog", () =>
      HttpResponse.json({ sprints: [], backlog: { tasks: [] }, closedSprints: [] }),
    ),
    http.get("/api/projects/p1/columns", () => HttpResponse.json([])),
    http.get("/api/workspaces/w1/members", () => HttpResponse.json([])),
  );
}

async function sidebar() {
  return within(await screen.findByRole("navigation", { name: en.shell.nav }));
}

describe("app shell sidebar", () => {
  it("names a custom role in the workspace switcher", async () => {
    setup([{ ...acme, roleKey: "qa", roleName: "QA" } as typeof acme]);
    await renderApp("/w/w1");
    await userEvent.click(
      await screen.findByRole("button", { name: new RegExp(`${en.shell.workspace}.*Acme`) }),
    );
    expect(await screen.findByRole("menuitem", { name: /Acme/ })).toHaveTextContent("QA");
  });

  it("lists the projects of the current workspace", async () => {
    setup();
    await renderApp("/w/w1");
    const nav = await sidebar();
    expect(await nav.findByRole("link", { name: /APP/ })).toHaveAttribute("href", "/p/p1/backlog");
    expect(nav.getByRole("link", { name: /INT/ })).toHaveAttribute("href", "/p/p2/backlog");
    expect(nav.getByRole("link", { name: en.shell.members })).toHaveAttribute(
      "href",
      "/w/w1/members",
    );
  });

  it("uses the workspace of the project being displayed", async () => {
    setup([beta, acme]);
    await renderApp("/p/p1/backlog");
    const nav = await sidebar();
    expect(await nav.findByRole("link", { name: /INT/ })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: new RegExp(`${en.shell.workspace}.*Acme`) }),
    ).toBeInTheDocument();
  });

  it("shows Invite with member.invite and hides it without", async () => {
    setup([acme], "admin");
    const first = await renderApp("/w/w1");
    expect(await screen.findByRole("link", { name: en.shell.invite })).toHaveAttribute(
      "href",
      "/w/w1/members?invite=true",
    );
    first.unmount();
    setup([{ ...acme, roleKey: "reader" }], "reader");
    await renderApp("/w/w1");
    const nav = await sidebar();
    await nav.findByRole("link", { name: /APP/ });
    expect(screen.queryByRole("link", { name: en.shell.invite })).not.toBeInTheDocument();
  });

  it("links the add-project button to the project creation dialog with project.create", async () => {
    setup();
    await renderApp("/w/w1");
    expect(await screen.findByRole("link", { name: en.shell.newProject })).toHaveAttribute(
      "href",
      "/w/w1?newProject=true",
    );
  });

  it("offers Create a workspace in the switcher to a super-admin only", async () => {
    setup();
    server.use(http.get("/api/me", () => HttpResponse.json({ ...me, isSuperAdmin: true })));
    await renderApp("/w/w1");
    await userEvent.click(
      await screen.findByRole("button", { name: new RegExp(`${en.shell.workspace}.*Acme`) }),
    );
    expect(await screen.findByRole("menuitem", { name: en.shell.createWorkspace })).toHaveAttribute(
      "href",
      "/workspaces?create=true",
    );
  });

  it("closes the mobile overlay when the search button is used", async () => {
    const original = window.matchMedia;
    window.matchMedia = (query: string) =>
      ({ ...original(query), matches: false }) as MediaQueryList;
    try {
      setup();
      await renderApp("/w/w1");
      await userEvent.click(await screen.findByRole("button", { name: en.shell.toggleSidebar }));
      await userEvent.click(
        await screen.findByRole("button", { name: new RegExp(en.shell.search) }),
      );
      await screen.findByPlaceholderText(en.command.placeholder);
      // The open palette hides the rest of the page from the a11y tree: look at the DOM too.
      expect(
        screen.queryByRole("navigation", { name: en.shell.nav, hidden: true }),
      ).not.toBeInTheDocument();
    } finally {
      window.matchMedia = original;
    }
  });

  it("hides the add-project button without project.create", async () => {
    setup([{ ...acme, roleKey: "reader" }], "reader");
    await renderApp("/w/w1");
    await (await sidebar()).findByRole("link", { name: /APP/ });
    expect(screen.queryByRole("link", { name: en.shell.newProject })).not.toBeInTheDocument();
  });

  it("collapses and remembers the state in sp.sidebar", async () => {
    setup();
    await renderApp("/w/w1");
    await sidebar();
    await userEvent.click(screen.getByRole("button", { name: en.shell.toggleSidebar }));
    expect(screen.queryByRole("navigation", { name: en.shell.nav })).not.toBeInTheDocument();
    expect(localStorage.getItem("sp.sidebar")).toBe("closed");
  });

  it("starts collapsed when sp.sidebar is closed", async () => {
    localStorage.setItem("sp.sidebar", "closed");
    setup();
    await renderApp("/w/w1");
    await screen.findByRole("button", { name: en.shell.toggleSidebar });
    expect(screen.queryByRole("navigation", { name: en.shell.nav })).not.toBeInTheDocument();
  });

  it("starts hidden on a small screen whatever sp.sidebar says, and does not persist toggles there", async () => {
    localStorage.setItem("sp.sidebar", "open");
    const original = window.matchMedia;
    window.matchMedia = (query: string) =>
      ({ ...original(query), matches: false }) as MediaQueryList;
    try {
      setup();
      await renderApp("/w/w1");
      await screen.findByRole("button", { name: en.shell.toggleSidebar });
      expect(screen.queryByRole("navigation", { name: en.shell.nav })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: en.shell.toggleSidebar }));
      await sidebar();
      expect(localStorage.getItem("sp.sidebar")).toBe("open");
      await userEvent.keyboard("{Escape}");
      expect(screen.queryByRole("navigation", { name: en.shell.nav })).not.toBeInTheDocument();
      expect(localStorage.getItem("sp.sidebar")).toBe("open");
    } finally {
      window.matchMedia = original;
    }
  });

  it("marks Members active on the members page", async () => {
    setup();
    await renderApp("/w/w1/members");
    const nav = await sidebar();
    expect(await nav.findByRole("link", { name: en.shell.members })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("switching language persists sp.lang and re-renders", async () => {
    setup();
    await renderApp("/w/w1");
    await userEvent.click(await screen.findByRole("button", { name: en.header.language }));
    await userEvent.click(await screen.findByRole("menuitemradio", { name: "Français" }));
    expect(localStorage.getItem("sp.lang")).toBe("fr-FR");
    expect(await screen.findByRole("button", { name: "Menu du compte" })).toBeInTheDocument();
  });

  it("sign-out from the user menu posts then goes to /login", async () => {
    let signedOut = false;
    setup();
    server.use(
      http.get("/api/me", () =>
        signedOut
          ? HttpResponse.json({ error: { code: "UNAUTHENTICATED", message: "x" } }, { status: 401 })
          : HttpResponse.json(me),
      ),
      http.post("/api/auth/sign-out", () => {
        signedOut = true;
        return HttpResponse.json({ success: true });
      }),
    );
    const { router } = await renderApp("/w/w1");
    await userEvent.click(await screen.findByRole("button", { name: en.shell.userMenu }));
    await userEvent.click(await screen.findByRole("menuitem", { name: en.header.signOut }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  });
});

describe("redirect of /", () => {
  it("goes to the last visited workspace when it is still accessible", async () => {
    localStorage.setItem("sp.lastWorkspace", "w2");
    setup([acme, beta]);
    const { router } = await renderApp("/");
    await waitFor(() => expect(router.state.location.pathname).toBe("/w/w2"));
  });

  it("goes to the only workspace when there is no usable memory", async () => {
    localStorage.setItem("sp.lastWorkspace", "gone");
    setup([acme]);
    const { router } = await renderApp("/");
    await waitFor(() => expect(router.state.location.pathname).toBe("/w/w1"));
  });

  it("lists the workspaces when there are several and no memory", async () => {
    setup([acme, beta]);
    const { router } = await renderApp("/");
    expect(await screen.findByRole("link", { name: /Beta/ })).toHaveAttribute("href", "/w/w2");
    expect(router.state.location.pathname).toBe("/");
  });

  it("remembers the visited workspace", async () => {
    setup([acme, beta]);
    await renderApp("/w/w1");
    await sidebar();
    await waitFor(() => expect(localStorage.getItem("sp.lastWorkspace")).toBe("w1"));
  });
});
