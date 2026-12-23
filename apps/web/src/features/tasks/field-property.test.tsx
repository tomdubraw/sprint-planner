import { useQuery } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { taskQuery } from "../../api/queries/board";
import { capabilitiesQuery } from "../../api/queries/capabilities";
import type { Field } from "../../api/queries/fields";
import en from "../../i18n/en-US.json";
import { capabilityHandlers, grantHandlers } from "../../test/fixtures";
import { renderWithProviders } from "../../test/render-with-providers";
import { server } from "../../test/setup";
import { FieldProperty } from "./field-property";

/** Runs the tests of a describe block in this time zone (Node re-reads TZ when it is assigned). */
function inTimeZone(zone: string) {
  let previous: string | undefined;
  beforeAll(() => {
    previous = process.env.TZ;
    process.env.TZ = zone;
  });
  afterAll(() => {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  });
}

const def = (
  type: Field["type"],
  extra: Partial<Field> = {},
  options: Field["options"] = [],
): Field => ({
  id: "f1",
  projectId: "p1",
  name: "Estimate",
  type,
  options,
  required: false,
  position: 0,
  ...extra,
});
const options = [
  { id: "o1", label: "Front" },
  { id: "o2", label: "Back" },
  { id: "o3", label: "Infra" },
];

type FieldValue = string | number | boolean | string[];

/** Records the PUTs; `status` makes them fail. */
function setup(
  role: "admin" | "reader" | Record<string, string>,
  { status = 200 }: { status?: number } = {},
) {
  const calls = { puts: [] as unknown[], taskGets: 0 };
  server.use(
    ...(typeof role === "string" ? capabilityHandlers(role) : grantHandlers(role)),
    http.put("/api/tasks/t1/fields/f1", async ({ request }) => {
      const body = (await request.json()) as { value: unknown };
      calls.puts.push(body);
      if (status !== 200)
        return HttpResponse.json(
          { error: { code: "BAD_REQUEST", message: "Value must be a finite number" } },
          { status },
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

async function renderField(
  field: Field,
  value: FieldValue | undefined,
  authorId = "u1",
  lang: "fr-FR" | "en-US" = "en-US",
) {
  const utils = await renderWithProviders(
    <>
      <Observer />
      <GrantsLoaded />
      <FieldProperty
        field={field}
        value={value}
        task={{ id: "t1", projectId: "p1", authorId }}
        workspaceId="w1"
      />
    </>,
    lang,
  );
  await screen.findByText("grants loaded");
  return utils;
}

/** The panel's way: the value comes from the reloaded task. */
function Stored() {
  const task = useQuery(taskQuery("t1"));
  return task.data ? (
    <FieldProperty
      field={def("checkbox", { name: "Reviewed" })}
      value={task.data.fieldValues.f1}
      task={{ id: "t1", projectId: "p1", authorId: "u1" }}
      workspaceId="w1"
    />
  ) : null;
}

describe("text and number fields", () => {
  it("saves a number as a number on Enter, and keeps showing it", async () => {
    const calls = setup("admin");
    await renderField(def("number"), undefined);
    const input = screen.getByRole("textbox", { name: "Estimate" });
    await userEvent.type(input, "3.5{Enter}");
    await waitFor(() => expect(calls.puts).toEqual([{ value: 3.5 }]));
    expect(input).toHaveValue("3.5");
  });

  it("saves text trimmed on blur", async () => {
    const calls = setup("admin");
    await renderField(def("text", { name: "Notes" }), undefined);
    await userEvent.type(screen.getByRole("textbox", { name: "Notes" }), "  hello  ");
    await userEvent.tab();
    await waitFor(() => expect(calls.puts).toEqual([{ value: "hello" }]));
  });

  it("sends nothing when the text did not change", async () => {
    const calls = setup("admin");
    await renderField(def("text", { name: "Notes" }), "same");
    const input = screen.getByRole("textbox", { name: "Notes" });
    await userEvent.click(input);
    await userEvent.type(input, "x{Backspace}");
    await userEvent.tab();
    // A later real edit proves the earlier blur had been handled.
    await userEvent.type(input, "!{Enter}");
    await waitFor(() => expect(calls.puts).toEqual([{ value: "same!" }]));
  });

  it("reads a decimal comma", async () => {
    const calls = setup("admin");
    await renderField(def("number"), undefined);
    await userEvent.type(screen.getByRole("textbox", { name: "Estimate" }), "3,5{Enter}");
    await waitFor(() => expect(calls.puts).toEqual([{ value: 3.5 }]));
  });

  it("shows a stored number with the decimal comma in French, and sends nothing if untouched", async () => {
    const calls = setup("admin");
    await renderField(def("number"), 3.5, "u1", "fr-FR");
    const input = screen.getByRole("textbox", { name: "Estimate" });
    expect(input).toHaveValue("3,5");
    await userEvent.click(input);
    await userEvent.type(input, "{Enter}");
    // A later real edit proves the earlier blur had been handled.
    await userEvent.type(input, "{Backspace}7{Enter}");
    await waitFor(() => expect(calls.puts).toEqual([{ value: 3.7 }]));
  });

  it("does not erase the stored number when the entry is not a number", async () => {
    const calls = setup("admin");
    await renderField(def("number"), 4);
    const input = screen.getByRole("textbox", { name: "Estimate" });
    await userEvent.clear(input);
    await userEvent.type(input, "4e{Enter}");
    expect(await screen.findByText(en.fields.invalidNumber)).toBeInTheDocument();
    expect(input).toHaveValue("4e");
    // A valid entry afterwards is the first and only request.
    await userEvent.clear(input);
    await userEvent.type(input, "6{Enter}");
    await waitFor(() => expect(calls.puts).toEqual([{ value: 6 }]));
  });

  it("puts a required number back when it is emptied", async () => {
    const calls = setup("admin");
    await renderField(def("number", { required: true }), 4);
    const input = screen.getByRole("textbox", { name: "Estimate" });
    await userEvent.clear(input);
    await userEvent.tab();
    expect(await screen.findByText(en.fields.cannotClear)).toBeInTheDocument();
    expect(input).toHaveValue("4");
    await userEvent.type(input, "5{Enter}");
    await waitFor(() => expect(calls.puts).toEqual([{ value: 45 }]));
  });

  it("clears an optional field by emptying it: null", async () => {
    const calls = setup("admin");
    await renderField(def("number"), 4);
    await userEvent.clear(screen.getByRole("textbox", { name: "Estimate" }));
    await userEvent.tab();
    await waitFor(() => expect(calls.puts).toEqual([{ value: null }]));
  });

  it("cancels an edit on Escape: the old value is back and nothing is sent", async () => {
    const calls = setup("admin");
    await renderField(def("text", { name: "Notes" }), "old");
    const input = screen.getByRole("textbox", { name: "Notes" });
    await userEvent.type(input, "abc{Escape}");
    expect(input).toHaveValue("old");
    await userEvent.type(input, "!{Enter}");
    await waitFor(() => expect(calls.puts).toEqual([{ value: "old!" }]));
  });

  it("shows the refusal (400) and keeps what was typed", async () => {
    const calls = setup("admin", { status: 400 });
    await renderField(def("text", { name: "Notes" }), undefined);
    const input = screen.getByRole("textbox", { name: "Notes" });
    await userEvent.type(input, "draft{Enter}");
    expect(await screen.findByText(en.fields.invalidValue)).toBeInTheDocument();
    expect(calls.puts).toHaveLength(1);
    expect(input).toHaveValue("draft");
  });

  it("shows a generic error on a server failure and keeps the input", async () => {
    setup("admin", { status: 500 });
    await renderField(def("number"), undefined);
    const input = screen.getByRole("textbox", { name: "Estimate" });
    await userEvent.type(input, "8{Enter}");
    expect(await screen.findByText(en.fields.saveError)).toBeInTheDocument();
    expect(input).toHaveValue("8");
  });

  it("refuses to empty a required field that has a value", async () => {
    const calls = setup("admin");
    await renderField(def("text", { name: "Notes", required: true }), "keep");
    const input = screen.getByRole("textbox", { name: "Notes" });
    await userEvent.clear(input);
    await userEvent.tab();
    expect(await screen.findByText(en.fields.cannotClear)).toBeInTheDocument();
    expect(input).toHaveValue("keep");
    // A real edit afterwards goes through: the refused clear was never sent.
    await userEvent.type(input, "!{Enter}");
    await waitFor(() => expect(calls.puts).toEqual([{ value: "keep!" }]));
  });

  it("flags an empty required field, and not a filled one", async () => {
    setup("admin");
    const { unmount } = await renderField(
      def("text", { name: "Notes", required: true }),
      undefined,
    );
    expect(await screen.findByText(en.fields.required)).toBeInTheDocument();
    unmount();
    await renderField(def("text", { name: "Notes", required: true }), "filled");
    expect(screen.getByRole("textbox", { name: "Notes" })).toHaveValue("filled");
    expect(screen.queryByText(en.fields.required)).toBeNull();
  });
});

describe("date field", () => {
  // Ahead of UTC, local midnight is the previous day in UTC: a toISOString() conversion would shift the day.
  inTimeZone("Pacific/Auckland");

  it("saves the picked day and clears it", async () => {
    const calls = setup("admin");
    await renderField(def("date", { name: "Release" }), "2026-12-10");
    await userEvent.click(screen.getByRole("button", { name: /^Release/ }));
    await userEvent.click(await screen.findByRole("button", { name: /December 20th, 2026/ }));
    await waitFor(() => expect(calls.puts).toEqual([{ value: "2026-12-20" }]));
    await userEvent.click(screen.getByRole("button", { name: /Clear date/ }));
    await waitFor(() => expect(calls.puts).toEqual([{ value: "2026-12-20" }, { value: null }]));
  });

  it("offers no clear button on a required field", async () => {
    setup("admin");
    await renderField(def("date", { name: "Release", required: true }), "2026-12-10");
    expect(screen.getByRole("button", { name: /^Release/ })).toHaveTextContent("Dec 10, 2026");
    expect(screen.queryByRole("button", { name: /Clear date/ })).toBeNull();
  });
});

describe("date field west of UTC", () => {
  // Behind UTC, `new Date("2026-12-10")` is the 9th in local time.
  inTimeZone("America/Los_Angeles");

  it("shows the stored day, not the day before", async () => {
    setup("admin");
    await renderField(def("date", { name: "Release" }), "2026-12-10");
    expect(screen.getByRole("button", { name: /^Release/ })).toHaveTextContent("Dec 10, 2026");
  });
});

describe("select field", () => {
  async function open() {
    await userEvent.click(screen.getByRole("button", { name: /^Team/ }));
  }

  it("saves the id of the picked option", async () => {
    const calls = setup("admin");
    await renderField(def("select", { name: "Team" }, options), undefined);
    await open();
    await userEvent.click(await screen.findByRole("menuitemradio", { name: "Back" }));
    await waitFor(() => expect(calls.puts).toEqual([{ value: "o2" }]));
  });

  it("shows the label of the current option and clears with « No value »", async () => {
    const calls = setup("admin");
    await renderField(def("select", { name: "Team" }, options), "o1");
    expect(screen.getByRole("button", { name: /^Team/ })).toHaveTextContent("Front");
    await open();
    await userEvent.click(await screen.findByRole("menuitemradio", { name: en.fields.noValue }));
    await waitFor(() => expect(calls.puts).toEqual([{ value: null }]));
  });

  it("offers no « No value » on a required field", async () => {
    setup("admin");
    await renderField(def("select", { name: "Team", required: true }, options), "o1");
    await open();
    expect(await screen.findByRole("menuitemradio", { name: "Back" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitemradio", { name: en.fields.noValue })).toBeNull();
  });

  it("flags an empty required select", async () => {
    setup("admin");
    await renderField(def("select", { name: "Team", required: true }, options), undefined);
    expect(await screen.findByText(en.fields.required)).toBeInTheDocument();
  });
});

describe("multi-select field", () => {
  async function open() {
    await userEvent.click(screen.getByRole("button", { name: /^Teams/ }));
  }
  const field = (extra: Partial<Field> = {}) =>
    def("multi_select", { name: "Teams", ...extra }, options);

  it("saves an array of option ids, in the order of the options", async () => {
    const calls = setup("admin");
    await renderField(field(), ["o3"]);
    await open();
    await userEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Front" }));
    await waitFor(() => expect(calls.puts).toEqual([{ value: ["o1", "o3"] }]));
  });

  it("shows the selected labels joined, and unchecks one", async () => {
    const calls = setup("admin");
    await renderField(field(), ["o1", "o2"]);
    expect(screen.getByRole("button", { name: /^Teams/ })).toHaveTextContent("Front, Back");
    await open();
    expect(await screen.findByRole("menuitemcheckbox", { name: "Front" })).toBeChecked();
    expect(screen.getByRole("menuitemcheckbox", { name: "Infra" })).not.toBeChecked();
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: "Front" }));
    await waitFor(() => expect(calls.puts).toEqual([{ value: ["o2"] }]));
  });

  it("clears with null when the last option is unchecked", async () => {
    const calls = setup("admin");
    await renderField(field(), ["o2"]);
    await open();
    await userEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Back" }));
    await waitFor(() => expect(calls.puts).toEqual([{ value: null }]));
  });

  it("does not let a required field lose its last option", async () => {
    setup("admin");
    await renderField(field({ required: true }), ["o2"]);
    await open();
    expect(await screen.findByRole("menuitemcheckbox", { name: "Back" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("menuitemcheckbox", { name: "Front" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });
});

describe("checkbox field", () => {
  it("saves a boolean, true then false", async () => {
    const calls = setup("admin");
    // The task is reloaded after each save and carries the stored value, as in the panel.
    let stored: boolean | undefined;
    server.use(
      http.put("/api/tasks/t1/fields/f1", async ({ request }) => {
        const body = (await request.json()) as { value: boolean };
        calls.puts.push(body);
        stored = body.value;
        return HttpResponse.json(body);
      }),
      http.get("/api/tasks/t1", () =>
        HttpResponse.json({ id: "t1", fieldValues: stored === undefined ? {} : { f1: stored } }),
      ),
    );
    await renderWithProviders(
      <>
        <GrantsLoaded />
        <Stored />
      </>,
    );
    const box = await screen.findByRole("checkbox", { name: "Reviewed" });
    await screen.findByText("grants loaded");
    await userEvent.click(box);
    await waitFor(() => expect(calls.puts).toEqual([{ value: true }]));
    await waitFor(() => expect(box).toBeChecked());
    await userEvent.click(box);
    await waitFor(() => expect(calls.puts).toEqual([{ value: true }, { value: false }]));
  });

  it("sends one request while a save is in flight, and shows the new state at once", async () => {
    const calls = setup("admin");
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.put("/api/tasks/t1/fields/f1", async ({ request }) => {
        calls.puts.push(await request.json());
        await gate;
        return HttpResponse.json({ value: true });
      }),
    );
    await renderField(def("checkbox", { name: "Reviewed" }), undefined);
    const box = screen.getByRole("checkbox", { name: "Reviewed" });
    await userEvent.click(box);
    await waitFor(() => expect(box).toBeChecked());
    await userEvent.click(box);
    expect(box).toBeChecked();
    release();
    await waitFor(() => expect(calls.taskGets).toBeGreaterThan(1));
    expect(calls.puts).toEqual([{ value: true }]);
  });

  it("shows the stored state", async () => {
    setup("admin");
    await renderField(def("checkbox", { name: "Reviewed" }), true);
    expect(screen.getByRole("checkbox", { name: "Reviewed" })).toBeChecked();
  });
});

describe("permissions and refresh", () => {
  it("is read-only without task.update", async () => {
    setup("reader");
    await renderField(def("number"), 4);
    expect(screen.getByRole("textbox", { name: "Estimate" })).toBeDisabled();
  });

  it("is read-only on another author's task with the « own » scope", async () => {
    setup({ "task.update": "own" });
    await renderField(def("number"), 4, "someone-else");
    expect(screen.getByRole("textbox", { name: "Estimate" })).toBeDisabled();
  });

  it("is editable with the « own » scope on the user's own task", async () => {
    setup({ "task.update": "own" });
    await renderField(def("number"), 4, "u1");
    expect(screen.getByRole("textbox", { name: "Estimate" })).toBeEnabled();
  });

  it("disables the other editors without task.update", async () => {
    setup("reader");
    const { unmount } = await renderField(def("checkbox", { name: "Reviewed" }), true);
    expect(screen.getByRole("checkbox", { name: "Reviewed" })).toBeDisabled();
    unmount();
    await renderField(def("select", { name: "Team" }, options), "o1");
    expect(screen.getByRole("button", { name: /^Team/ })).toBeDisabled();
  });

  it("reloads the task after a save", async () => {
    const calls = setup("admin");
    await renderField(def("number"), undefined);
    await waitFor(() => expect(calls.taskGets).toBe(1));
    await userEvent.type(screen.getByRole("textbox", { name: "Estimate" }), "2{Enter}");
    await waitFor(() => expect(calls.taskGets).toBe(2));
  });
});
