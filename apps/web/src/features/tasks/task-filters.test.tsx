import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import "../../i18n";
import en from "../../i18n/en-US.json";
import { type Condition, EMPTY_FILTER, type TaskFilter } from "../filters/match";
import { TaskFilters } from "./task-filters";

const assignee = (condition: Omit<Condition, "field" | "op">): TaskFilter => ({
  text: "",
  conditions: [{ field: "assignee", op: "is", ...condition }],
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
        value={EMPTY_FILTER}
        onChange={() => {}}
      />,
    );
    const chip = screen.getByRole("button", { name: `Gaby (${en.account.disabled})` });
    expect(chip).toHaveAttribute("title", `Gaby (${en.account.disabled})`);
    expect(screen.getByRole("button", { name: "Olivia Owner" })).toBeInTheDocument();
  });

  it("emits the typed text", async () => {
    const onChange = vi.fn();
    render(<TaskFilters members={members} value={EMPTY_FILTER} onChange={onChange} />);
    await userEvent.type(screen.getByRole("searchbox", { name: en.filters.search }), "a");
    expect(onChange).toHaveBeenLastCalledWith({ text: "a", conditions: [] });
  });

  it("toggles an assignee and the unassigned bucket", async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <TaskFilters members={members} value={EMPTY_FILTER} onChange={onChange} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Olivia Owner" }));
    expect(onChange).toHaveBeenLastCalledWith(assignee({ values: ["u1"] }));
    rerender(
      <TaskFilters members={members} value={assignee({ values: ["u1"] })} onChange={onChange} />,
    );
    expect(screen.getByRole("button", { name: "Olivia Owner" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await userEvent.click(screen.getByRole("button", { name: en.task.unassigned }));
    expect(onChange).toHaveBeenLastCalledWith(assignee({ values: ["u1"], empty: true }));
    await userEvent.click(screen.getByRole("button", { name: "Olivia Owner" }));
    expect(onChange).toHaveBeenLastCalledWith(EMPTY_FILTER);
  });
});
