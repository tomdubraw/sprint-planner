import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import i18n from "../../i18n";
import en from "../../i18n/en-US.json";
import { type ListTask, ListView } from "./list-view";

function row(id: string, key: string, priority: ListTask["priority"]): ListTask {
  return { id, key, title: `Title ${key}`, priority, assigneeId: null, columnId: "c1" };
}

const tasks = [row("a", "APP-1", "low"), row("b", "APP-2", "urgent"), row("c", "APP-3", "none")];

function keys() {
  return screen
    .getAllByRole("row")
    .slice(1)
    .map((r) => within(r).getAllByRole("cell")[0]?.textContent);
}

describe("list view", () => {
  it("sorts urgent before low when clicking the priority header", async () => {
    await i18n.changeLanguage("en-US");
    render(
      <ListView
        tasks={tasks}
        columns={[{ id: "c1", name: "To do" }]}
        assigneeNames={new Map()}
        onOpen={() => {}}
      />,
    );
    expect(keys()).toEqual(["APP-1", "APP-2", "APP-3"]);
    await userEvent.click(screen.getByRole("button", { name: en.list.priority }));
    expect(keys()).toEqual(["APP-2", "APP-1", "APP-3"]);
    await userEvent.click(screen.getByRole("button", { name: en.list.priority }));
    expect(keys()).toEqual(["APP-3", "APP-1", "APP-2"]);
  });

  it("marks a disabled assignee and leaves the others alone", () => {
    render(
      <ListView
        tasks={[
          { ...row("a", "APP-1", "low"), assigneeId: "u1" },
          { ...row("b", "APP-2", "low"), assigneeId: "u2" },
        ]}
        columns={[{ id: "c1", name: "To do" }]}
        assigneeNames={
          new Map([
            ["u1", "Gaby"],
            ["u2", "Marie"],
          ])
        }
        disabledAssignees={new Set(["u1"])}
        onOpen={() => {}}
      />,
    );
    const [first, second] = screen.getAllByRole("row").slice(1);
    expect(first).toHaveTextContent(`Gaby (${en.account.disabled})`);
    expect(second).not.toHaveTextContent(en.account.disabled);
  });
});
