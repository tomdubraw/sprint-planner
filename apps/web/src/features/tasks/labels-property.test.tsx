import { useQuery } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { taskQuery } from "../../api/queries/board";
import { capabilitiesQuery } from "../../api/queries/capabilities";
import en from "../../i18n/en-US.json";
import { capabilityHandlers, grantHandlers } from "../../test/fixtures";
import { renderWithProviders } from "../../test/render-with-providers";
import { server } from "../../test/setup";
import { LabelsProperty } from "./labels-property";

const labels = [
  { id: "l1", workspaceId: "w1", name: "Bug", color: "red" },
  { id: "l2", workspaceId: "w1", name: "UX", color: "blue" },
  { id: "l3", workspaceId: "w1", name: "Docs", color: "green" },
];

function taskWith(labelIds: string[], authorId = "u1") {
  return { id: "t1", projectId: "p1", authorId, labelIds };
}

/** Serves the labels and records, in order, the label creations and the label sets applied. */
function setup(
  role: "admin" | "reader" | Record<string, string>,
  { createStatus = 201, putStatus = 200 } = {},
) {
  const served = [...labels];
  const calls = {
    log: [] as string[],
    puts: [] as unknown[],
    posts: [] as unknown[],
    taskGets: 0,
    labelGets: 0,
  };
  server.use(
    ...(typeof role === "string" ? capabilityHandlers(role) : grantHandlers(role)),
    http.get("/api/workspaces/w1/labels", () => {
      calls.labelGets += 1;
      return HttpResponse.json(served);
    }),
    http.post("/api/workspaces/w1/labels", async ({ request }) => {
      const body = (await request.json()) as { name: string };
      calls.log.push("post");
      calls.posts.push(body);
      if (createStatus === 409)
        return HttpResponse.json(
          { error: { code: "CONFLICT", message: "taken" } },
          { status: 409 },
        );
      const created = { id: "l9", workspaceId: "w1", name: body.name, color: "gray" };
      served.push(created);
      return HttpResponse.json(created, { status: 201 });
    }),
    http.put("/api/tasks/t1/labels", async ({ request }) => {
      const body = (await request.json()) as { labelIds: string[] };
      calls.log.push("put");
      calls.puts.push(body);
      if (putStatus !== 200)
        return HttpResponse.json(
          { error: { code: "INTERNAL", message: "x" } },
          { status: putStatus },
        );
      return HttpResponse.json(body);
    }),
    http.get("/api/tasks/t1", () => {
      calls.taskGets += 1;
      return HttpResponse.json({ id: "t1" });
    }),
  );
  return calls;
}

function Observer() {
  useQuery(taskQuery("t1"));
  return null;
}

/** Renders once the workspace grants are known, so a disabled control proves a refusal. */
function GrantsLoaded() {
  const capabilities = useQuery(capabilitiesQuery("w1"));
  return capabilities.data ? <span>grants loaded</span> : null;
}

async function renderProperty(labelIds: string[], authorId = "u1") {
  return await renderWithProviders(
    <>
      <Observer />
      <GrantsLoaded />
      <LabelsProperty task={taskWith(labelIds, authorId)} workspaceId="w1" />
    </>,
  );
}

const trigger = () => screen.findByRole("button", { name: new RegExp(`^${en.task.labels}`) });
async function openPicker() {
  const button = await trigger();
  // Disabled until the grants are loaded.
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
  return await screen.findByRole("combobox", { name: en.task.labels });
}
const option = (name: string | RegExp) => screen.findByRole("option", { name });
const createOption = (name: string) => en.labels.createNamed.replace("{{name}}", name);

describe("labels property", () => {
  it("shows the labels of the task on the trigger", async () => {
    setup("admin");
    await renderProperty(["l1", "l2"]);
    const button = await trigger();
    await waitFor(() => expect(button).toHaveTextContent("Bug"));
    expect(button).toHaveTextContent("UX");
    expect(button).not.toHaveTextContent("Docs");
  });

  it("applies a label picked in the list: the PUT carries every selected id", async () => {
    const calls = setup("admin");
    await renderProperty(["l2"]);
    await openPicker();
    await userEvent.click(await option("Bug"));
    await waitFor(() => expect(calls.puts).toEqual([{ labelIds: ["l2", "l1"] }]));
  });

  it("marks the applied labels and removes one when it is picked again", async () => {
    const calls = setup("admin");
    await renderProperty(["l1", "l2"]);
    await openPicker();
    expect(await option("Bug")).toHaveAttribute("aria-checked", "true");
    expect(await option("UX")).toHaveAttribute("aria-checked", "true");
    expect(await option("Docs")).toHaveAttribute("aria-checked", "false");
    await userEvent.click(await option("Bug"));
    await waitFor(() => expect(calls.puts).toEqual([{ labelIds: ["l2"] }]));
  });

  it("filters the list with the search text", async () => {
    setup("admin");
    await renderProperty([]);
    await openPicker();
    await option("Bug");
    await userEvent.type(screen.getByRole("combobox", { name: en.task.labels }), "ux");
    await waitFor(() => expect(screen.queryByRole("option", { name: "Bug" })).toBeNull());
    expect(await option("UX")).toBeInTheDocument();
  });

  it("creates the typed label then applies it, in one action", async () => {
    const calls = setup("admin");
    await renderProperty(["l1"]);
    await openPicker();
    await userEvent.type(screen.getByRole("combobox", { name: en.task.labels }), "  Perf ");
    await userEvent.click(await option(createOption("Perf")));
    await waitFor(() => expect(calls.puts).toEqual([{ labelIds: ["l1", "l9"] }]));
    expect(calls.posts).toEqual([{ name: "Perf", color: expect.any(String) }]);
    expect(calls.log).toEqual(["post", "put"]);
  });

  it("offers no creation when the text matches a label, whatever the case", async () => {
    setup("admin");
    await renderProperty([]);
    await openPicker();
    await userEvent.type(screen.getByRole("combobox", { name: en.task.labels }), "bug");
    // The list narrowed to the match: the filtering is done and the create entry is still absent.
    await waitFor(() => expect(screen.queryByRole("option", { name: "UX" })).toBeNull());
    expect(await option("Bug")).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: createOption("bug") })).toBeNull();
  });

  it("offers no creation without the label.create right, but still picks labels", async () => {
    const calls = setup({ "task.update": "all" });
    await renderProperty([]);
    await openPicker();
    await userEvent.type(screen.getByRole("combobox", { name: en.task.labels }), "Perf");
    expect(await screen.findByText(en.labels.noResults)).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: createOption("Perf") })).toBeNull();
    await userEvent.clear(screen.getByRole("combobox", { name: en.task.labels }));
    await userEvent.click(await option("Docs"));
    await waitFor(() => expect(calls.puts).toEqual([{ labelIds: ["l3"] }]));
  });

  it("translates the error when the name was taken in the meantime (409) and applies nothing", async () => {
    const calls = setup("admin", { createStatus: 409 });
    await renderProperty([]);
    await openPicker();
    await userEvent.type(screen.getByRole("combobox", { name: en.task.labels }), "Perf");
    await userEvent.click(await option(createOption("Perf")));
    expect(await screen.findByText(en.labels.nameTaken)).toBeInTheDocument();
    expect(calls.puts).toEqual([]);
  });

  it("refreshes the task after a change", async () => {
    const calls = setup("admin");
    await renderProperty([]);
    await waitFor(() => expect(calls.taskGets).toBe(1));
    await openPicker();
    await userEvent.click(await option("Bug"));
    await waitFor(() => expect(calls.taskGets).toBe(2));
  });

  it("is read-only without task.update", async () => {
    setup("reader");
    await renderProperty(["l1"]);
    await screen.findByText("grants loaded");
    const button = await trigger();
    await waitFor(() => expect(button).toHaveTextContent("Bug"));
    expect(button).toBeDisabled();
  });

  it("with task.update on own tasks: enabled on the user's task, disabled on someone else's", async () => {
    setup({ "task.update": "own" });
    await renderProperty(["l1"], "u2");
    await screen.findByText("grants loaded");
    expect(await trigger()).toBeDisabled();
  });

  it("with task.update on own tasks: enabled for the author", async () => {
    setup({ "task.update": "own" });
    await renderProperty(["l1"], "u1");
    await screen.findByText("grants loaded");
    expect(await trigger()).toBeEnabled();
  });

  it("when the label was created but applying it failed: alert, text kept, label now listed", async () => {
    const calls = setup("admin", { putStatus: 500 });
    await renderProperty([]);
    await openPicker();
    const box = screen.getByRole("combobox", { name: en.task.labels });
    await userEvent.type(box, "Perf");
    await userEvent.click(await option(createOption("Perf")));
    expect(await screen.findByRole("alert")).toHaveTextContent(en.labels.saveError);
    expect(calls.log).toEqual(["post", "put"]);
    expect(box).toHaveValue("Perf");
    // Refetched list: the new label is a plain option, no longer offered for creation.
    const created = await option("Perf");
    expect(created).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByRole("option", { name: createOption("Perf") })).toBeNull();
  });

  it("shows an alert and reloads the labels when applying a label fails, and drops it on close", async () => {
    const calls = setup("admin", { putStatus: 500 });
    await renderProperty([]);
    await openPicker();
    await waitFor(() => expect(calls.labelGets).toBe(1));
    await userEvent.click(await option("Bug"));
    expect(await screen.findByRole("alert")).toHaveTextContent(en.labels.saveError);
    await waitFor(() => expect(calls.labelGets).toBe(2));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
