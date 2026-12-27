import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import i18n from "../../i18n";
import { server } from "../../test/setup";
import type { Condition } from "./match";
import {
  type ConditionField,
  filterFields,
  useConditionField,
  valueLabel,
} from "./use-condition-field";

const field = (id: string, type: string, options: object[] = []) => ({
  id,
  projectId: "p1",
  name: `Field ${id}`,
  type,
  options,
  required: false,
  position: 0,
});
const fields = [
  field("txt", "text"),
  field("num", "number"),
  field("day", "date"),
  field("box", "checkbox"),
  field("one", "select", [{ id: "o1", label: "One" }]),
];

let asked: string[];
let failing: boolean;

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  asked = [];
  failing = false;
  const reply = (url: string, name: string, body: object) =>
    http.get(url, () => {
      asked.push(name);
      return failing ? HttpResponse.json({}, { status: 500 }) : HttpResponse.json(body);
    });
  server.use(
    reply("/api/projects/p1/columns", "columns", [{ id: "c1", name: "To do" }]),
    reply("/api/workspaces/w1/members", "members", [
      { userId: "u1", name: "Marie", image: null, disabled: false },
    ]),
    reply("/api/workspaces/w1/labels", "labels", [{ id: "l1", name: "Bug" }]),
    reply("/api/projects/p1/backlog", "backlog", {
      sprints: [{ id: "s1", name: "Sprint 1" }],
      backlog: { tasks: [] },
      closedSprints: [
        { id: "s0", name: "Sprint 0" },
        { id: "s9", name: "Sprint 9" },
      ],
    }),
    reply("/api/projects/p1/fields", "fields", fields),
  );
});
afterEach(() => i18n.changeLanguage("en-US"));

function read(name: string, values: string[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const condition: Condition = { field: name, op: "is", values };
  return renderHook(() => useConditionField(condition, "p1", "w1"), {
    wrapper: ({ children }) => (
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      </I18nextProvider>
    ),
  }).result;
}

describe("useConditionField", () => {
  it.each<[string, string, string, object[], string | null]>([
    ["status", "columns", "Status", [{ id: "c1", label: "To do" }], null],
    ["assignee", "members", "Assignee", [{ id: "u1", label: "Marie" }], "Unassigned"],
    ["label", "labels", "Labels", [{ id: "l1", label: "Bug" }], "No labels"],
    [
      "sprint",
      "backlog",
      "Sprint",
      [
        { id: "s1", label: "Sprint 1" },
        { id: "s0", label: "Sprint 0" },
      ],
      "Backlog",
    ],
  ])("%s reads only the %s", async (name, list, label, options, emptyLabel) => {
    const result = read(name, ["s0"]);
    expect(result.current.options).toBeUndefined();
    await waitFor(() => expect(result.current.options).toEqual(options));
    expect(result.current).toMatchObject({ name: label, kind: "list", failed: false, emptyLabel });
    await waitFor(() => expect(asked.sort()).toEqual([list, "fields"].sort()));
  });

  it.each(["status", "assignee", "label", "sprint", "field:one"])(
    "%s says when its list cannot be read",
    async (name) => {
      failing = true;
      const result = read(name);
      await waitFor(() => expect(result.current.failed).toBe(true));
      expect(result.current.options).toBeUndefined();
    },
  );

  const periods = [
    { id: "overdue", label: "overdue" },
    { id: "today", label: "today" },
    { id: "next7", label: "next 7 days" },
  ];
  const yesNo = [
    { id: "true", label: "Yes" },
    { id: "false", label: "No" },
  ];
  it.each<[string, string, string, object[], string | null]>([
    ["startDate", "Start date", "date", periods, "No date"],
    ["dueDate", "Due date", "date", periods, "No date"],
    ["field:day", "Field day", "date", periods, "No date"],
    ["field:box", "Field box", "list", yesNo, null],
    ["field:txt", "Field txt", "text", [], "No value"],
    ["field:num", "Field num", "number", [], "No value"],
    ["field:one", "Field one", "list", [{ id: "o1", label: "One" }], "No value"],
  ])("%s", async (id, name, kind, options, emptyLabel) => {
    const result = read(id);
    await waitFor(() =>
      expect(result.current).toEqual({ name, kind, options, emptyLabel, failed: false }),
    );
  });

  it("knows a custom field is deleted only once the fields are read", async () => {
    const result = read("field:gone");
    expect(result.current.name).toBe("…");
    await waitFor(() => expect(result.current.name).toBeNull());
  });
});

it("lists the built-in fields, then the custom ones", () => {
  expect(filterFields(i18n.t, [{ ...fields[0], type: "text", options: [] } as never])).toEqual([
    { id: "status", label: "Status" },
    { id: "assignee", label: "Assignee" },
    { id: "priority", label: "Priority" },
    { id: "label", label: "Labels" },
    { id: "sprint", label: "Sprint" },
    { id: "startDate", label: "Start date" },
    { id: "dueDate", label: "Due date" },
    { id: "field:txt", label: "Field txt" },
  ]);
});

describe("valueLabel", () => {
  const read = (kind: ConditionField["kind"], value: string, options?: ConditionField["options"]) =>
    valueLabel(
      { name: "F", kind, options, failed: false, emptyLabel: null },
      value,
      "en-US",
      i18n.t,
    );
  const options = [{ id: "a..b", label: "Dots" }];

  it.each([
    ["text", "a..b", undefined, "a..b"],
    ["number", "1234.56789", undefined, "1,234.56789"],
    ["date", "2026-12-01..2026-12-05", [], "Dec 1, 2026 – Dec 5, 2026"],
    ["date", "2026-12-01..2026-12-01", [], "Dec 1, 2026"],
    ["date", "today", [{ id: "today", label: "today" }], "today"],
    ["list", "a..b", options, "Dots"],
    ["list", "gone", options, "deleted value"],
    ["list", "a", undefined, "…"],
  ] as const)("%s %s", (kind, value, known, expected) => {
    expect(read(kind, value, known && [...known])).toBe(expected);
  });
});
