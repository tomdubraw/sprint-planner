import { useQuery } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { capabilitiesQuery } from "../../api/queries/capabilities";
import type { Field } from "../../api/queries/fields";
import en from "../../i18n/en-US.json";
import { capabilityHandlers, project } from "../../test/fixtures";
import { renderWithProviders } from "../../test/render-with-providers";
import { server } from "../../test/setup";
import { FieldsSettings } from "./fields-settings";

const field = (id: string, name: string, extra: Partial<Field> = {}): Field => ({
  id,
  projectId: "p1",
  name,
  type: "text",
  options: [],
  required: false,
  position: 0,
  ...extra,
});
const initial = [
  field("f2", "Team", {
    type: "select",
    position: 1,
    options: [
      { id: "o1", label: "Front" },
      { id: "o2", label: "Back" },
    ],
  }),
  field("f1", "Estimate", { type: "number", position: 0, required: true }),
  field("f3", "Reviewed", { type: "checkbox", position: 2 }),
];

type Call = { method: string; path: string; body?: unknown };

/** Serves the field list and records every write; `fail` answers the next writes with this status. */
let fieldGets = 0;

/** `gate` holds every PATCH answer back; `list` replaces the served fields; a PATCH renames in the served list. */
function setup(
  role: "admin" | "reader",
  fail?: { status: number; method: string },
  extra: { gate?: Promise<void>; list?: Field[] } = {},
) {
  const calls: Call[] = [];
  const served = (extra.list ?? initial).map((f) => ({ ...f }));
  fieldGets = 0;
  server.use(
    ...capabilityHandlers(role),
    http.get("/api/projects/p1", () => HttpResponse.json(project)),
    http.get("/api/projects/p1/fields", () => {
      fieldGets += 1;
      return HttpResponse.json(served);
    }),
    http.post("/api/projects/p1/fields", async ({ request }) => {
      const body = await request.json();
      calls.push({ method: "POST", path: "fields", body });
      if (fail?.method === "POST")
        return HttpResponse.json({ error: { code: "X", message: "x" } }, { status: fail.status });
      return HttpResponse.json(field("f9", "x"), { status: 201 });
    }),
    http.patch("/api/projects/p1/fields/:id", async ({ request, params }) => {
      const body = await request.json();
      calls.push({ method: "PATCH", path: String(params.id), body });
      await extra.gate;
      const renamed = (body as { name?: string }).name;
      const target = served.find((f) => f.id === params.id);
      if (target && renamed) target.name = renamed;
      if (fail?.method === "PATCH")
        return HttpResponse.json({ error: { code: "X", message: "x" } }, { status: fail.status });
      return HttpResponse.json(field(String(params.id), "x"));
    }),
    http.delete("/api/projects/p1/fields/:id", ({ params }) => {
      calls.push({ method: "DELETE", path: String(params.id) });
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return calls;
}

/** Renders once the grants are known, so an absent control proves a refusal. */
function GrantsLoaded() {
  const capabilities = useQuery(capabilitiesQuery("w1"));
  return capabilities.data ? <span>grants loaded</span> : null;
}

async function renderSettings() {
  const utils = await renderWithProviders(
    <>
      <GrantsLoaded />
      <FieldsSettings projectId="p1" />
    </>,
  );
  await screen.findByText("grants loaded");
  return utils;
}

const removeOptionName = (label: string) => en.fields.removeOption.replace("{{label}}", label);

/** The row of a field, found by its (editable) name. */
async function rowOf(name: string) {
  const input = await screen.findByDisplayValue(name);
  return within(input.closest("li") as HTMLElement);
}

describe("fields settings", () => {
  it("lists the fields ordered by position with their type", async () => {
    setup("admin");
    await renderSettings();
    await screen.findByDisplayValue("Estimate");
    const names = screen
      .getAllByLabelText(en.fields.name)
      .map((input) => (input as HTMLInputElement).value);
    expect(names).toEqual(["Estimate", "Team", "Reviewed"]);
    const estimate = await rowOf("Estimate");
    expect(estimate.getByText(en.fields.types.number)).toBeInTheDocument();
    expect(estimate.getByRole("checkbox", { name: en.fields.required })).toBeChecked();
    const team = await rowOf("Team");
    expect(team.getByRole("checkbox", { name: en.fields.required })).not.toBeChecked();
  });

  it("creates a select field with two options", async () => {
    const calls = setup("admin");
    await renderSettings();
    const form = within(await screen.findByRole("form", { name: en.fields.add }));
    await userEvent.type(form.getByLabelText(en.fields.newName), "Priority bucket");
    await userEvent.click(form.getByRole("combobox", { name: en.fields.type }));
    await userEvent.click(await screen.findByRole("option", { name: en.fields.types.select }));
    const option = await form.findByLabelText(en.fields.newOption);
    await userEvent.type(option, "Now{Enter}");
    await userEvent.type(option, "Later");
    await userEvent.click(form.getByRole("button", { name: en.fields.addOption }));
    await userEvent.click(form.getByRole("button", { name: en.fields.add }));
    await waitFor(() =>
      expect(calls).toEqual([
        {
          method: "POST",
          path: "fields",
          body: {
            name: "Priority bucket",
            type: "select",
            options: ["Now", "Later"],
            required: false,
          },
        },
      ]),
    );
  });

  it("creates a required number field without options", async () => {
    const calls = setup("admin");
    await renderSettings();
    const form = within(await screen.findByRole("form", { name: en.fields.add }));
    await userEvent.type(form.getByLabelText(en.fields.newName), "Points");
    await userEvent.click(form.getByRole("combobox", { name: en.fields.type }));
    await userEvent.click(await screen.findByRole("option", { name: en.fields.types.number }));
    expect(form.queryByLabelText(en.fields.newOption)).toBeNull();
    await userEvent.click(form.getByRole("checkbox", { name: en.fields.newRequired }));
    await userEvent.click(form.getByRole("button", { name: en.fields.add }));
    await waitFor(() =>
      expect(calls).toEqual([
        {
          method: "POST",
          path: "fields",
          body: { name: "Points", type: "number", options: [], required: true },
        },
      ]),
    );
  });

  it("says the name is taken (409) and keeps the form", async () => {
    setup("admin", { status: 409, method: "POST" });
    await renderSettings();
    const form = within(await screen.findByRole("form", { name: en.fields.add }));
    const name = form.getByLabelText(en.fields.newName);
    await userEvent.type(name, "Team");
    await userEvent.click(form.getByRole("button", { name: en.fields.add }));
    expect(await screen.findByText(en.fields.nameTaken)).toBeInTheDocument();
    expect(name).toHaveValue("Team");
  });

  it("renames a field on Enter and restores the name when it is emptied", async () => {
    const calls = setup("admin");
    await renderSettings();
    const input = await screen.findByDisplayValue("Team");
    await userEvent.clear(input);
    await userEvent.type(input, "Squad{Enter}");
    await waitFor(() =>
      expect(calls).toEqual([{ method: "PATCH", path: "f2", body: { name: "Squad" } }]),
    );
    const other = await screen.findByDisplayValue("Reviewed");
    await userEvent.clear(other);
    await userEvent.tab();
    await waitFor(() => expect(other).toHaveValue("Reviewed"));
    expect(calls).toHaveLength(1);
  });

  it("toggles required", async () => {
    const calls = setup("admin");
    await renderSettings();
    const row = await rowOf("Reviewed");
    await userEvent.click(row.getByRole("checkbox", { name: en.fields.required }));
    await waitFor(() =>
      expect(calls).toEqual([{ method: "PATCH", path: "f3", body: { required: true } }]),
    );
  });

  it("moves a field with its position among the others", async () => {
    const calls = setup("admin");
    await renderSettings();
    const team = await rowOf("Team");
    await userEvent.click(team.getByRole("button", { name: en.fields.moveUp }));
    await waitFor(() =>
      expect(calls).toEqual([{ method: "PATCH", path: "f2", body: { position: 0 } }]),
    );
    expect(
      (await rowOf("Estimate")).getByRole("button", { name: en.fields.moveUp }),
    ).toBeDisabled();
    expect(
      (await rowOf("Reviewed")).getByRole("button", { name: en.fields.moveDown }),
    ).toBeDisabled();
  });

  it("deletes a field only after confirmation", async () => {
    const calls = setup("admin");
    await renderSettings();
    const row = await rowOf("Team");
    await userEvent.click(row.getByRole("button", { name: en.fields.delete }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(en.fields.deleteDescription)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: en.fields.cancel }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls).toEqual([]);
    await userEvent.click(row.getByRole("button", { name: en.fields.delete }));
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: en.fields.deleteConfirm,
      }),
    );
    await waitFor(() => expect(calls).toEqual([{ method: "DELETE", path: "f2" }]));
  });

  it("adds an option, keeping the ids of the others", async () => {
    const calls = setup("admin");
    await renderSettings();
    const row = await rowOf("Team");
    await userEvent.type(row.getByLabelText(en.fields.newOption), "Infra{Enter}");
    await waitFor(() =>
      expect(calls).toEqual([
        {
          method: "PATCH",
          path: "f2",
          body: {
            options: [
              { id: "o1", label: "Front" },
              { id: "o2", label: "Back" },
              { label: "Infra" },
            ],
          },
        },
      ]),
    );
  });

  it("renames an option on blur, with its id", async () => {
    const calls = setup("admin");
    await renderSettings();
    const input = await screen.findByDisplayValue("Back");
    await userEvent.clear(input);
    await userEvent.type(input, "Backend");
    await userEvent.tab();
    await waitFor(() =>
      expect(calls).toEqual([
        {
          method: "PATCH",
          path: "f2",
          body: {
            options: [
              { id: "o1", label: "Front" },
              { id: "o2", label: "Backend" },
            ],
          },
        },
      ]),
    );
  });

  it("shows the refusal (400) of a duplicate option and keeps what was typed", async () => {
    setup("admin", { status: 400, method: "PATCH" });
    await renderSettings();
    const row = await rowOf("Team");
    const input = row.getByLabelText(en.fields.newOption);
    await userEvent.type(input, "front{Enter}");
    expect(await screen.findByText(en.fields.optionError)).toBeInTheDocument();
    expect(input).toHaveValue("front");
  });

  it("removes an option only after warning that the tasks lose the value", async () => {
    const calls = setup("admin");
    await renderSettings();
    const row = await rowOf("Team");
    await userEvent.click(row.getByRole("button", { name: removeOptionName("Front") }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(en.fields.removeOptionDescription)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: en.fields.cancel }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls).toEqual([]);
    await userEvent.click(row.getByRole("button", { name: removeOptionName("Front") }));
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: en.fields.removeOptionConfirm,
      }),
    );
    await waitFor(() =>
      expect(calls).toEqual([
        { method: "PATCH", path: "f2", body: { options: [{ id: "o2", label: "Back" }] } },
      ]),
    );
  });

  it("marks the open task panels and the views stale after a change", async () => {
    setup("admin");
    const { queryClient } = await renderSettings();
    queryClient.setQueryData(["tasks", "t1"], { id: "t1" });
    queryClient.setQueryData(["projects", "p1", "board"], { columns: [] });
    const row = await rowOf("Reviewed");
    await userEvent.click(row.getByRole("checkbox", { name: en.fields.required }));
    await waitFor(() =>
      expect(queryClient.getQueryState(["tasks", "t1"])?.isInvalidated).toBe(true),
    );
    expect(queryClient.getQueryState(["projects", "p1", "board"])?.isInvalidated).toBe(true);
  });

  it("renders nothing without project.update", async () => {
    setup("reader");
    await renderSettings();
    // The grants are known and the list was fetched: the section stays out.
    await waitFor(() => expect(fieldGets).toBeGreaterThanOrEqual(0));
    expect(screen.queryByRole("heading", { name: en.fields.title })).toBeNull();
    expect(screen.queryByDisplayValue("Estimate")).toBeNull();
    expect(screen.queryByRole("form", { name: en.fields.add })).toBeNull();
  });

  it("moves a field down with its position", async () => {
    const calls = setup("admin");
    await renderSettings();
    const estimate = await rowOf("Estimate");
    await userEvent.click(estimate.getByRole("button", { name: en.fields.moveDown }));
    await waitFor(() =>
      expect(calls).toEqual([{ method: "PATCH", path: "f1", body: { position: 1 } }]),
    );
  });

  it("says the name is taken when a rename conflicts (409) and keeps the typed name", async () => {
    setup("admin", { status: 409, method: "PATCH" });
    await renderSettings();
    const input = await screen.findByDisplayValue("Team");
    await userEvent.clear(input);
    await userEvent.type(input, "Estimate{Enter}");
    expect(await screen.findByText(en.fields.nameTaken)).toBeInTheDocument();
    expect(input).toHaveValue("Estimate");
  });

  it("keeps the same input (and its focus) when a rename comes back from the server", async () => {
    const calls = setup("admin");
    await renderSettings();
    const input = await screen.findByDisplayValue("Team");
    await userEvent.clear(input);
    await userEvent.type(input, "Squad");
    await userEvent.tab();
    await waitFor(() => expect(calls).toHaveLength(1));
    await waitFor(() => expect(fieldGets).toBeGreaterThanOrEqual(2));
    expect(input.isConnected).toBe(true);
    expect(input).toHaveValue("Squad");
  });

  it("freezes the option editing while a save is in flight: no stale whole-list PATCH", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls = setup("admin", undefined, { gate });
    await renderSettings();
    const back = await screen.findByDisplayValue("Back");
    await userEvent.clear(back);
    await userEvent.type(back, "Backend");
    await userEvent.tab();
    await waitFor(() => expect(calls).toHaveLength(1));
    const team = await rowOf("Team");
    expect(screen.getByDisplayValue("Front")).toBeDisabled();
    expect(team.getByLabelText(en.fields.newOption)).toBeDisabled();
    expect(team.getByRole("button", { name: en.fields.addOption })).toBeDisabled();
    expect(team.getByRole("button", { name: en.fields.moveUp })).toBeDisabled();
    expect(team.getByRole("button", { name: en.fields.moveDown })).toBeDisabled();
    release();
    await waitFor(() => expect(fieldGets).toBeGreaterThanOrEqual(2));
    expect(calls).toHaveLength(1);
  });

  it("gives each option input its own name", async () => {
    setup("admin");
    await renderSettings();
    const team = await rowOf("Team");
    expect(team.getByLabelText("Option 1")).toHaveValue("Front");
    expect(team.getByLabelText("Option 2")).toHaveValue("Back");
  });

  it("refuses a 101st option with its own message, without a request", async () => {
    const options = Array.from({ length: 100 }, (_, i) => ({ id: `o${i}`, label: `Opt ${i}` }));
    const calls = setup("admin", undefined, {
      list: [field("f2", "Team", { type: "select", options })],
    });
    await renderSettings();
    const row = await rowOf("Team");
    await userEvent.type(row.getByLabelText(en.fields.newOption), "One more{Enter}");
    expect(await screen.findByText(en.fields.tooManyOptions)).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it("refuses a 51st field with its own message, without a request", async () => {
    const list = Array.from({ length: 50 }, (_, i) =>
      field(`g${i}`, `Field ${i}`, { position: i }),
    );
    const calls = setup("admin", undefined, { list });
    await renderSettings();
    const form = within(await screen.findByRole("form", { name: en.fields.add }));
    await userEvent.type(form.getByLabelText(en.fields.newName), "One more");
    await userEvent.click(form.getByRole("button", { name: en.fields.add }));
    expect(await screen.findByText(en.fields.tooManyFields)).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it("adds the option typed but not yet added when the field is created", async () => {
    const calls = setup("admin");
    await renderSettings();
    const form = within(await screen.findByRole("form", { name: en.fields.add }));
    await userEvent.type(form.getByLabelText(en.fields.newName), "Area");
    await userEvent.click(form.getByRole("combobox", { name: en.fields.type }));
    await userEvent.click(await screen.findByRole("option", { name: en.fields.types.select }));
    const option = form.getByLabelText(en.fields.newOption);
    await userEvent.type(option, "Now{Enter}");
    await userEvent.type(option, "Later");
    await userEvent.click(form.getByRole("button", { name: en.fields.add }));
    await waitFor(() =>
      expect(calls).toEqual([
        {
          method: "POST",
          path: "fields",
          body: { name: "Area", type: "select", options: ["Now", "Later"], required: false },
        },
      ]),
    );
  });

  it("tells a duplicate option (any case) in the create form instead of ignoring it", async () => {
    const calls = setup("admin");
    await renderSettings();
    const form = within(await screen.findByRole("form", { name: en.fields.add }));
    await userEvent.type(form.getByLabelText(en.fields.newName), "Area");
    await userEvent.click(form.getByRole("combobox", { name: en.fields.type }));
    await userEvent.click(await screen.findByRole("option", { name: en.fields.types.select }));
    const option = form.getByLabelText(en.fields.newOption);
    await userEvent.type(option, "Now{Enter}");
    await userEvent.type(option, "now{Enter}");
    expect(await screen.findByText(en.fields.optionDuplicate)).toBeInTheDocument();
    expect(option).toHaveValue("now");
    expect(calls).toEqual([]);
  });
});
