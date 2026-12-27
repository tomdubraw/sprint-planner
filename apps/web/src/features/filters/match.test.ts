import { describe, expect, it } from "vitest";
import type { Field, FieldValue } from "@/api/queries/fields";
import {
  type Condition,
  EMPTY_FILTER,
  isBlank,
  matchTask,
  type ViewTask,
  withoutBlanks,
  withValue,
} from "./match";

const field = (id: string, type: Field["type"], options: Field["options"] = []): Field => ({
  id,
  projectId: "p1",
  name: id,
  type,
  options,
  required: false,
  position: 0,
});
const fields = [
  field("txt", "text"),
  field("num", "number"),
  field("day", "date"),
  field("one", "select", [{ id: "o1", label: "One" }]),
  field("many", "multi_select", [{ id: "o1", label: "One" }]),
  field("box", "checkbox"),
];
const ctx = { projectKey: "WEB", today: "2026-12-30", fields };

const task = (over: Partial<ViewTask> = {}): ViewTask => ({
  number: 12,
  title: "Déploiement prod",
  columnId: "c1",
  assigneeId: "u1",
  priority: "high",
  labelIds: ["l1", "l2"],
  sprintId: "s1",
  startDate: null,
  dueDate: null,
  fieldValues: {},
  ...over,
});
const custom = (id: string, value: FieldValue) => task({ fieldValues: { [id]: value } });
const passes = (subject: ViewTask, ...conditions: Condition[]) =>
  matchTask(subject, { text: "", conditions }, ctx);

describe("matchTask, text", () => {
  it.each([
    ["", true],
    ["   ", true],
    ["PROD", true],
    ["deploiement", true],
    ["DÉPLOIEMENT", true],
    ["web-12", true],
    ["web-13", false],
    ["contact", false],
  ])("%j is %s", (text, expected) => {
    expect(matchTask(task(), { ...EMPTY_FILTER, text }, ctx)).toBe(expected);
  });

  it("needs both the text and the conditions", () => {
    const conditions: Condition[] = [{ field: "status", op: "is", values: ["c1"] }];
    expect(matchTask(task(), { text: "prod", conditions }, ctx)).toBe(true);
    expect(matchTask(task(), { text: "contact", conditions }, ctx)).toBe(false);
    expect(matchTask(task({ columnId: "c2" }), { text: "prod", conditions }, ctx)).toBe(false);
  });
});

type Row = [name: string, subject: ViewTask, field: string, values: string[], matches: boolean];
const rows: Row[] = [
  ["status", task(), "status", ["c1"], true],
  ["status, several values", task(), "status", ["c9", "c1"], true],
  ["status, unknown id", task(), "status", ["gone"], false],
  ["assignee", task(), "assignee", ["u1"], true],
  ["assignee, other", task(), "assignee", ["u2"], false],
  ["nobody assigned", task({ assigneeId: null }), "assignee", ["u1"], false],
  ["priority", task(), "priority", ["high"], true],
  ["priority none", task({ priority: "none" }), "priority", ["none"], true],
  ["priority, other", task(), "priority", ["none", "low"], false],
  ["one label of the task", task(), "label", ["l2"], true],
  ["label, one of several values", task(), "label", ["l9", "l1"], true],
  ["label, unknown id", task(), "label", ["gone"], false],
  ["no label", task({ labelIds: [] }), "label", ["l1"], false],
  ["sprint", task(), "sprint", ["s1"], true],
  ["sprint, in the backlog", task({ sprintId: null }), "sprint", ["s1"], false],

  ["overdue, yesterday", task({ dueDate: "2026-12-29" }), "dueDate", ["overdue"], true],
  ["overdue, today", task({ dueDate: "2026-12-30" }), "dueDate", ["overdue"], false],
  ["today", task({ dueDate: "2026-12-30" }), "dueDate", ["today"], true],
  ["today, tomorrow", task({ dueDate: "2026-12-31" }), "dueDate", ["today"], false],
  ["next 7 days, yesterday", task({ dueDate: "2026-12-29" }), "dueDate", ["next7"], false],
  ["next 7 days, today", task({ dueDate: "2026-12-30" }), "dueDate", ["next7"], true],
  ["next 7 days, in 7 days", task({ dueDate: "2027-01-06" }), "dueDate", ["next7"], true],
  ["next 7 days, in 8 days", task({ dueDate: "2027-01-07" }), "dueDate", ["next7"], false],
  ["no date is not overdue", task(), "dueDate", ["overdue", "today", "next7"], false],
  ["start date", task({ startDate: "2026-12-30" }), "startDate", ["today"], true],
  ["start date, not the due date", task({ dueDate: "2026-12-30" }), "startDate", ["today"], false],
  ...(
    [
      ["2026-11-30", false],
      ["2026-12-01", true],
      ["2026-12-05", true],
      ["2026-12-06", false],
    ] as const
  ).map(
    ([dueDate, matches]): Row => [
      `period, ${dueDate}`,
      task({ dueDate }),
      "dueDate",
      ["2026-12-01..2026-12-05"],
      matches,
    ],
  ),
  [
    "reversed period",
    task({ dueDate: "2026-12-03" }),
    "dueDate",
    ["2026-12-05..2026-12-01"],
    false,
  ],

  ["text contains", custom("txt", "Référence Élan"), "field:txt", ["elan"], true],
  ["text contains one of", custom("txt", "abc"), "field:txt", ["zz", "B"], true],
  ["text does not contain", custom("txt", "abc"), "field:txt", ["zz"], false],
  ["text “none”", custom("txt", "none"), "field:txt", ["none"], true],
  ["empty text is not “none”", task(), "field:txt", ["none"], false],
  ["text “today”", custom("txt", "see today"), "field:txt", ["today"], true],
  ["text holding a date", custom("txt", "due 2026-12-30"), "field:txt", ["today"], false],
  [
    "text holding a period",
    custom("txt", "2026-12-01..2026-12-05"),
    "field:txt",
    ["2026-12-01..2026-12-05"],
    true,
  ],
  ["number", custom("num", 3.5), "field:num", ["3.5"], true],
  ["number is not a part", custom("num", 35), "field:num", ["3"], false],
  ["zero", custom("num", 0), "field:num", ["0"], true],
  ["zero is not a blank value", custom("num", 0), "field:num", [""], false],
  ["custom date", custom("day", "2026-12-29"), "field:day", ["overdue"], true],
  ["custom date, malformed value", custom("day", "2026-12-29"), "field:day", ["2026"], false],
  ["list", custom("one", "o1"), "field:one", ["o1"], true],
  ["list, other", custom("one", "o1"), "field:one", ["o2"], false],
  ["list, id that contains another", custom("one", "o12"), "field:one", ["o1"], false],
  ["multiple list, one of", custom("many", ["o1", "o3"]), "field:many", ["o2", "o3"], true],
  ["multiple list, none of", custom("many", ["o1"]), "field:many", ["o2"], false],
  ["ticked box", custom("box", true), "field:box", ["true"], true],
  ["ticked box, no", custom("box", true), "field:box", ["false"], false],
  ["unticked box", custom("box", false), "field:box", ["false"], true],
  ["box never ticked", task(), "field:box", ["false"], true],
  ["deleted field", custom("gone", "x"), "field:gone", ["x"], false],
];

describe("matchTask, one condition", () => {
  it.each(rows)("%s", (_name, subject, name, values, matches) => {
    expect(passes(subject, { field: name, op: "is", values })).toBe(matches);
    expect(passes(subject, { field: name, op: "isNot", values })).toBe(!matches);
  });

  it.each<[string, ViewTask, ViewTask]>([
    ["assignee", task({ assigneeId: null }), task()],
    ["label", task({ labelIds: [] }), task()],
    ["sprint", task({ sprintId: null }), task()],
    ["startDate", task(), task({ startDate: "2026-12-30" })],
    ["dueDate", task(), task({ dueDate: "2026-12-30" })],
    ["field:txt", task(), custom("txt", "none")],
    ["field:num", task(), custom("num", 0)],
    ["field:day", task(), custom("day", "2026-12-30")],
    ["field:one", task(), custom("one", "o1")],
    ["field:many", custom("many", []), custom("many", ["o1"])],
  ])("no value: %s", (name, without, filled) => {
    expect(passes(without, { field: name, op: "is", values: [], empty: true })).toBe(true);
    expect(passes(filled, { field: name, op: "is", values: [], empty: true })).toBe(false);
    expect(passes(without, { field: name, op: "isNot", values: [], empty: true })).toBe(false);
    expect(passes(filled, { field: name, op: "isNot", values: [], empty: true })).toBe(true);
  });

  it("accepts a value or no value", () => {
    const condition: Condition = { field: "assignee", op: "is", values: ["u1"], empty: true };
    expect(passes(task(), condition)).toBe(true);
    expect(passes(task({ assigneeId: null }), condition)).toBe(true);
    expect(passes(task({ assigneeId: "u2" }), condition)).toBe(false);
  });

  it("ignores a condition without any value yet, whatever its operator", () => {
    expect(passes(task(), { field: "status", op: "is", values: [] })).toBe(true);
    expect(passes(task(), { field: "status", op: "isNot", values: [] })).toBe(true);
  });
});

describe("matchTask, several conditions", () => {
  it("needs all of them, on one field too", () => {
    const l1: Condition = { field: "label", op: "is", values: ["l1"] };
    const l2: Condition = { field: "label", op: "is", values: ["l2"] };
    const low: Condition = { field: "priority", op: "is", values: ["low"] };
    expect(passes(task(), l1, l2)).toBe(true);
    expect(passes(task({ labelIds: ["l1"] }), l1, l2)).toBe(false);
    expect(passes(task(), l1, low)).toBe(false);
  });
});

describe("editing a condition", () => {
  const condition: Condition = { field: "assignee", op: "is", values: ["u1"] };

  it("adds and removes a value, or « no value »", () => {
    expect(withValue(condition, "u2", true).values).toEqual(["u1", "u2"]);
    expect(withValue(condition, "u1", true).values).toEqual(["u1"]);
    expect(withValue(condition, "u1", false).values).toEqual([]);
    expect(withValue(condition, null, true)).toEqual({ ...condition, empty: true });
    expect(withValue({ ...condition, empty: true }, null, false)).toEqual(condition);
  });

  it("drops the conditions left without any value", () => {
    const blank: Condition = { field: "label", op: "is", values: [] };
    const none: Condition = { ...blank, empty: true };
    expect([blank, none, condition].map(isBlank)).toEqual([true, false, false]);
    expect(withoutBlanks({ text: "a", conditions: [blank, none, condition] })).toEqual({
      text: "a",
      conditions: [none, condition],
    });
  });
});
