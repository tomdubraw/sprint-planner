import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import "../../i18n";
import en from "../../i18n/en-US.json";
import { emptyFilter, filterTasks, TaskFilters } from "./task-filters";

const tasks = [
  { number: 1, title: "Formulaire contact", assigneeId: "u1" },
  { number: 2, title: "Déploiement prod", assigneeId: null },
  { number: 3, title: "Page mentions légales", assigneeId: "u2" },
];
const keys = (filter = emptyFilter()) => filterTasks(tasks, filter, "WEB").map((t) => t.number);

describe("filterTasks", () => {
  it("keeps everything for an empty filter", () => {
    expect(keys()).toEqual([1, 2, 3]);
  });

  it("matches the title without case", () => {
    expect(keys({ ...emptyFilter(), text: "CONTACT" })).toEqual([1]);
  });

  it("matches the KEY-n form without case", () => {
    expect(keys({ ...emptyFilter(), text: "web-2" })).toEqual([2]);
  });

  it("ignores accents on both sides", () => {
    expect(keys({ ...emptyFilter(), text: "deploiement" })).toEqual([2]);
    expect(keys({ ...emptyFilter(), text: "légales" })).toEqual([3]);
    expect(keys({ ...emptyFilter(), text: "legales" })).toEqual([3]);
  });

  it("filters by assignee, unassigned, and their union", () => {
    expect(keys({ text: "", assignees: new Set(["u1"]) })).toEqual([1]);
    expect(keys({ text: "", assignees: new Set(["none"]) })).toEqual([2]);
    expect(keys({ text: "", assignees: new Set(["u1", "none"]) })).toEqual([1, 2]);
  });

  it("combines text and assignees", () => {
    expect(keys({ text: "page", assignees: new Set(["u1"]) })).toEqual([]);
  });
});

describe("TaskFilters", () => {
  const members = [
    { id: "u1", name: "Olivia Owner" },
    { id: "u2", name: "Marie Curie" },
  ];

  it("carries the disabled mention in the chip's label and title", () => {
    render(
      <TaskFilters
        members={[...members, { id: "u3", name: "Gaby", disabled: true }]}
        value={emptyFilter()}
        onChange={() => {}}
      />,
    );
    const chip = screen.getByRole("button", { name: `Gaby (${en.account.disabled})` });
    expect(chip).toHaveAttribute("title", `Gaby (${en.account.disabled})`);
    expect(screen.getByRole("button", { name: "Olivia Owner" })).toBeInTheDocument();
  });

  it("emits the typed text", async () => {
    const onChange = vi.fn();
    render(<TaskFilters members={members} value={emptyFilter()} onChange={onChange} />);
    await userEvent.type(screen.getByRole("searchbox", { name: en.filters.search }), "a");
    expect(onChange).toHaveBeenLastCalledWith({ text: "a", assignees: new Set() });
  });

  it("toggles an assignee and the unassigned bucket", async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <TaskFilters members={members} value={emptyFilter()} onChange={onChange} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Olivia Owner" }));
    expect(onChange).toHaveBeenLastCalledWith({ text: "", assignees: new Set(["u1"]) });
    rerender(
      <TaskFilters
        members={members}
        value={{ text: "", assignees: new Set(["u1"]) }}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole("button", { name: "Olivia Owner" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await userEvent.click(screen.getByRole("button", { name: en.task.unassigned }));
    expect(onChange).toHaveBeenLastCalledWith({ text: "", assignees: new Set(["u1", "none"]) });
    await userEvent.click(screen.getByRole("button", { name: "Olivia Owner" }));
    expect(onChange).toHaveBeenLastCalledWith({ text: "", assignees: new Set() });
  });
});
