import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import en from "../../i18n/en-US.json";
import { CloseSprintDialog } from "./close-sprint-dialog";

const planned = [
  { id: "s3", name: "Sprint 3" },
  { id: "s2", name: "Sprint 2" },
];

async function renderDialog(props: Partial<Parameters<typeof CloseSprintDialog>[0]> = {}) {
  await i18n.changeLanguage("en-US");
  const onConfirm = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <CloseSprintDialog
        sprintName="Sprint 1"
        done={2}
        unfinished={3}
        openSubtasks={[]}
        plannedSprints={planned}
        pending={false}
        onConfirm={onConfirm}
        onCancel={() => {}}
        {...props}
      />
    </I18nextProvider>,
  );
  return onConfirm;
}

describe("CloseSprintDialog", () => {
  it("preselects the first (next) planned sprint", async () => {
    const onConfirm = await renderDialog({ plannedSprints: [...planned].reverse() });
    expect(
      screen.getByRole("combobox", { name: en.backlog.closeDialog.destination }),
    ).toHaveTextContent("Sprint 2");
    await userEvent.click(screen.getByRole("button", { name: en.backlog.closeDialog.confirm }));
    expect(onConfirm).toHaveBeenCalledWith({ type: "sprint", sprintId: "s2" });
  });

  it("preselects a new sprint when none is planned", async () => {
    const onConfirm = await renderDialog({ plannedSprints: [] });
    expect(
      screen.getByRole("combobox", { name: en.backlog.closeDialog.destination }),
    ).toHaveTextContent(en.backlog.closeDialog.newSprint);
    await userEvent.click(screen.getByRole("button", { name: en.backlog.closeDialog.confirm }));
    expect(onConfirm).toHaveBeenCalledWith({ type: "new-sprint" });
  });

  it("can send unfinished tasks back to the backlog", async () => {
    const onConfirm = await renderDialog();
    await userEvent.click(
      screen.getByRole("combobox", { name: en.backlog.closeDialog.destination }),
    );
    await userEvent.click(
      await screen.findByRole("option", { name: en.backlog.closeDialog.backlog }),
    );
    await userEvent.click(screen.getByRole("button", { name: en.backlog.closeDialog.confirm }));
    expect(onConfirm).toHaveBeenCalledWith({ type: "backlog" });
  });

  it("writes the counts with the right plurals", async () => {
    await renderDialog({ done: 1, unfinished: 4 });
    expect(screen.getByText("1 task done, 4 not done.")).toBeInTheDocument();
  });

  it("lists each parent counted unfinished because of open subtasks, with plurals", async () => {
    await renderDialog({
      openSubtasks: [
        { key: "WEB-1", open: 2 },
        { key: "WEB-7", open: 1 },
      ],
    });
    expect(screen.getByText("WEB-1: done, but 2 open subtasks")).toBeInTheDocument();
    expect(screen.getByText("WEB-7: done, but 1 open subtask")).toBeInTheDocument();
  });

  it("lists nothing when no parent is held back", async () => {
    await renderDialog();
    expect(screen.queryByText(/open subtask/)).not.toBeInTheDocument();
  });

  it("only asks for confirmation when every task is done", async () => {
    const onConfirm = await renderDialog({ unfinished: 0 });
    expect(screen.queryByLabelText(en.backlog.closeDialog.destination)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: en.backlog.closeDialog.confirm }));
    expect(onConfirm).toHaveBeenCalledWith({ type: "backlog" });
  });
});
