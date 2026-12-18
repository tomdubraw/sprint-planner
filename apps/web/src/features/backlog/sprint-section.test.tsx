import { DndContext, useDndContext } from "@dnd-kit/core";
import { render } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it } from "vitest";
import type { BacklogSprint } from "../../api/queries/backlog";
import i18n from "../../i18n";
import { sectionDropId } from "./drop-target";
import { SprintSection } from "./sprint-section";

const sprint: BacklogSprint = {
  id: "s3",
  projectId: "p1",
  number: 3,
  name: "Sprint 3",
  goal: null,
  startDate: null,
  endDate: null,
  status: "planned",
  startedAt: null,
  closedAt: null,
  tasks: [],
  counts: { total: 0, done: 0 },
};

let enabledDropTargets: string[] = [];
let enabledNodes: (HTMLElement | null)[] = [];

function Probe() {
  const { droppableContainers } = useDndContext();
  const enabled = [...droppableContainers.getEnabled()];
  enabledDropTargets = enabled.map((container) => String(container.id));
  enabledNodes = enabled.map((container) => container.node.current);
  return null;
}

function tree(collapsed: boolean) {
  const noop = () => {};
  return (
    <I18nextProvider i18n={i18n}>
      <DndContext>
        <Probe />
        <SprintSection
          sprint={sprint}
          workspaceId="w1"
          projected={false}
          assigneeNames={new Map()}
          canMoveTask={() => true}
          canStart={false}
          canClose={false}
          canEdit={false}
          canDelete={false}
          hasActive={false}
          collapsed={collapsed}
          selectedIds={new Set()}
          visibleTasks={[]}
          footer={null}
          onToggleCollapse={noop}
          onToggle={noop}
          onOpen={noop}
          onStart={noop}
          onClose={noop}
          onEdit={noop}
          onDelete={noop}
        />
      </DndContext>
    </I18nextProvider>
  );
}

describe("SprintSection drop target", () => {
  it("keeps exactly one enabled droppable for the sprint across collapse and expand", async () => {
    await i18n.changeLanguage("en-US");
    const { rerender } = render(tree(false));
    expect(enabledDropTargets).toEqual([sectionDropId("s3")]);
    for (const collapsed of [true, false, true, false]) {
      rerender(tree(collapsed));
      expect(enabledDropTargets).toEqual([sectionDropId("s3")]);
      expect(enabledNodes).toHaveLength(1);
      expect(document.body).toContainElement(enabledNodes[0] ?? null);
    }
  });
});
