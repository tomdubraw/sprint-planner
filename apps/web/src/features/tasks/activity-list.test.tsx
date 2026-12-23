import { screen, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en-US.json";
import { capabilityHandlers } from "../../test/fixtures";
import { renderWithProviders } from "../../test/render-with-providers";
import { server } from "../../test/setup";
import { ActivityList } from "./activity-list";

type Entry = {
  id: string;
  type: string;
  actorId: string;
  actorIsSuperAdmin: boolean;
  data: Record<string, unknown>;
  createdAt: string;
};

let n = 0;
const entry = (
  type: string,
  data: Record<string, unknown> = {},
  actorId = "u1",
  actorIsSuperAdmin = false,
): Entry => ({
  id: `a${++n}`,
  type,
  actorId,
  actorIsSuperAdmin,
  data,
  createdAt: "2026-12-01T10:00:00.000Z",
});

function setup(entries: Entry[]) {
  server.use(
    ...capabilityHandlers("reader"),
    http.get("/api/workspaces/w1/members", () =>
      HttpResponse.json([
        { userId: "u1", name: "Olivia", image: null, roleKey: "editor", projectAccess: "all" },
        { userId: "u2", name: "Marie", image: null, roleKey: "editor", projectAccess: "all" },
      ]),
    ),
    http.get("/api/tasks/t1/activity", () => HttpResponse.json(entries)),
  );
}

async function lines(lang: "en-US" | "fr-FR" = "en-US") {
  await renderWithProviders(<ActivityList taskId="t1" workspaceId="w1" />, lang);
  const list = await screen.findByRole("list");
  return within(list)
    .getAllByRole("listitem")
    .map((li) => li.textContent?.replace(/\s+/g, " ").trim());
}

const ref = (id: string, name: string) => ({ id, name });

describe("activity list", () => {
  it("writes a status change in French and in English", async () => {
    setup([entry("status_changed", { from: ref("c1", "To do"), to: ref("c2", "Doing") })]);
    const { unmount } = await renderWithProviders(
      <ActivityList taskId="t1" workspaceId="w1" />,
      "fr-FR",
    );
    expect(
      await screen.findByText("Olivia a changé le statut : To do → Doing"),
    ).toBeInTheDocument();
    unmount();
    await renderWithProviders(<ActivityList taskId="t1" workspaceId="w1" />, "en-US");
    expect(await screen.findByText("Olivia changed the status: To do → Doing")).toBeInTheDocument();
  });

  it("writes other types in French", async () => {
    setup([
      entry("sprint_changed", { from: ref("s1", "Sprint 1"), to: null }),
      entry("field_changed", { field: "priority", from: "low", to: "urgent" }),
      entry("labels_changed", { added: ["Bug", "UI"], removed: [] }),
      entry("relation_added", { type: "blocked_by", key: "APP-3", projectId: "p1" }),
      entry("project_moved", { fromProjectId: null, fromKey: null, toKey: "APP-9" }),
      entry("field_changed", { field: "assignee", from: null, to: "u2" }),
    ]);
    const out = await lines("fr-FR");
    const expected = [
      "Olivia a changé le sprint : Sprint 1 → Backlog",
      "Olivia a changé la priorité : Basse → Urgente",
      "Olivia a ajouté les labels Bug et UI",
      "Olivia a indiqué que cette tâche est bloquée par APP-3",
      "Olivia a déplacé la tâche vers APP-9",
      "Olivia a changé l'assigné : Non assignée → Marie",
    ];
    expected.forEach((sentence, i) => {
      expect(out[i]).toContain(sentence);
    });
  });

  it("writes a move to the backlog and from it", async () => {
    setup([
      entry("sprint_changed", { from: ref("s1", "Sprint 1"), to: null }),
      entry("sprint_changed", { from: null, to: ref("s2", "Sprint 2") }),
    ]);
    const out = await lines();
    expect(out[0]).toContain("Olivia changed the sprint: Sprint 1 → Backlog");
    expect(out[1]).toContain("Olivia changed the sprint: Backlog → Sprint 2");
  });

  it("writes one translated sentence for every type the API records", async () => {
    setup([
      entry("created"),
      entry("field_changed", { field: "title", from: "Old", to: "New" }),
      entry("field_changed", { field: "description" }),
      entry("field_changed", { field: "priority", from: "low", to: "urgent" }),
      entry("field_changed", { field: "startDate", from: null, to: "2026-12-24" }),
      entry("field_changed", { field: "dueDate", from: "2026-12-24", to: null }),
      entry("field_changed", { field: "assignee", from: null, to: "u2" }),
      entry("project_moved", { fromProjectId: "p0", fromKey: "OLD-3", toKey: "APP-9" }),
      entry("project_moved", { fromProjectId: null, fromKey: null, toKey: "APP-9" }),
      entry("subtask_added", { id: "t9", key: "APP-10" }),
      entry("subtask_removed", { key: "APP-10" }),
      entry("labels_changed", { added: ["Bug"], removed: [] }),
      entry("labels_changed", { added: ["Bug", "UI"], removed: [] }),
      entry("labels_changed", { added: [], removed: ["Old"] }),
      entry("labels_changed", { added: ["Bug"], removed: ["Old"] }),
      entry("relation_added", { type: "blocks", key: "APP-2", projectId: "p1" }),
      entry("relation_added", { type: "blocked_by", key: "APP-3", projectId: "p1" }),
      entry("relation_added", { type: "relates", key: "APP-4", projectId: "p1" }),
      entry("relation_removed", { type: "blocks", key: "APP-2", projectId: "p1" }),
      entry("relation_removed", { type: "blocked_by", key: "APP-3", projectId: "p1" }),
      entry("relation_removed", { type: "relates", key: "APP-4", projectId: "p1" }),
      entry("field_value_changed", { field: "Estimation" }),
      entry("comment_added"),
    ]);
    const out = await lines();
    const expected = [
      "Olivia created this task",
      "Olivia renamed the task: Old → New",
      "Olivia edited the description",
      "Olivia changed the priority: Low → Urgent",
      "Olivia changed the start date: No date → Dec 24, 2026",
      "Olivia changed the due date: Dec 24, 2026 → No date",
      "Olivia changed the assignee: Unassigned → Marie",
      "Olivia moved the task from OLD-3 to APP-9",
      "Olivia moved the task to APP-9",
      "Olivia added the subtask APP-10",
      "Olivia deleted the subtask APP-10",
      "Olivia added the label Bug",
      "Olivia added the labels Bug and UI",
      "Olivia removed the label Old",
      "Olivia changed the labels: added Bug, removed Old",
      "Olivia marked this task as blocking APP-2",
      "Olivia marked this task as blocked by APP-3",
      "Olivia linked this task to APP-4",
      "Olivia no longer marks this task as blocking APP-2",
      "Olivia no longer marks this task as blocked by APP-3",
      "Olivia removed the link with APP-4",
      "Olivia changed the field Estimation",
      "Olivia commented",
    ];
    expect(out).toHaveLength(expected.length);
    expected.forEach((sentence, i) => {
      expect(out[i]).toContain(sentence);
    });
  });

  const attachmentEntries = () => [
    entry("attachment_added", { filename: "capture.png" }),
    entry("attachment_removed", { filename: "capture.png" }),
  ];

  it("writes attachment entries in English", async () => {
    setup(attachmentEntries());
    expect(await lines()).toEqual([
      expect.stringContaining("Olivia attached capture.png"),
      expect.stringContaining("Olivia deleted the attachment capture.png"),
    ]);
  });

  it("writes attachment entries in French", async () => {
    setup(attachmentEntries());
    expect(await lines("fr-FR")).toEqual([
      expect.stringContaining("Olivia a joint capture.png"),
      expect.stringContaining("Olivia a supprimé la pièce jointe capture.png"),
    ]);
  });

  it("falls back to a generic line when an attachment entry has no filename", async () => {
    setup([entry("attachment_added", {})]);
    expect(await lines()).toEqual([expect.stringContaining("Olivia updated this task")]);
  });

  it("names an unknown actor or assignee as a member", async () => {
    setup([
      entry("created", {}, "gone"),
      entry("field_changed", { field: "assignee", from: "gone2", to: "u1" }),
    ]);
    const out = await lines();
    expect(out[0]).toContain("A member created this task");
    expect(out[1]).toContain("changed the assignee: a member → Olivia");
  });

  it("names a super-admin outside the workspace as an administrator, a member one by name", async () => {
    setup([
      entry("created", {}, "root", true),
      entry("comment_added", {}, "u2", true),
      entry("subtask_removed", { key: "APP-3" }, "root", true),
    ]);
    expect(await lines("fr-FR")).toEqual([
      expect.stringContaining("Un administrateur a créé cette tâche"),
      expect.stringContaining("Marie a commenté"),
      expect.stringContaining("Un administrateur a supprimé la sous-tâche APP-3"),
    ]);
  });

  it("falls back to a generic line for an unknown type or field, and for malformed data", async () => {
    setup([
      entry("brand_new_type", { whatever: 1 }),
      entry("field_changed", { field: "somethingNew" }),
      entry("status_changed", { from: "nope" }),
    ]);
    const out = await lines();
    expect(out).toHaveLength(3);
    for (const line of out) expect(line).toContain("Olivia updated this task");
  });

  it("shows a relative date with the exact date as its tooltip", async () => {
    const e = entry("created");
    e.createdAt = new Date(Date.now() - 2 * 86_400_000).toISOString();
    setup([e]);
    await renderWithProviders(<ActivityList taskId="t1" workspaceId="w1" />);
    const time = await screen.findByText("2 days ago");
    expect(time.tagName).toBe("TIME");
    expect(time).toHaveAttribute("datetime", e.createdAt);
    expect(time.getAttribute("title")).toMatch(/\d{4}/);
  });

  it("writes relative dates in the current language", async () => {
    const e = entry("created");
    e.createdAt = new Date(Date.now() - 3 * 86_400_000).toISOString();
    setup([e]);
    await renderWithProviders(<ActivityList taskId="t1" workspaceId="w1" />, "fr-FR");
    expect(await screen.findByText("il y a 3 jours")).toBeInTheDocument();
  });

  it("keeps the history on screen when a refetch fails", async () => {
    setup([entry("created")]);
    const { queryClient } = await renderWithProviders(
      <ActivityList taskId="t1" workspaceId="w1" />,
    );
    await screen.findByText("Olivia created this task");
    server.use(http.get("/api/tasks/t1/activity", () => HttpResponse.json({}, { status: 500 })));
    await queryClient.invalidateQueries({ queryKey: ["tasks", "t1", "activity"] });
    expect(await screen.findByText("Olivia created this task")).toBeInTheDocument();
    expect(screen.queryByText(en.activity.loadError)).toBeNull();
  });

  it("shows an empty state when there is no history", async () => {
    setup([]);
    await renderWithProviders(<ActivityList taskId="t1" workspaceId="w1" />);
    expect(await screen.findByText(en.activity.empty)).toBeInTheDocument();
  });
});
