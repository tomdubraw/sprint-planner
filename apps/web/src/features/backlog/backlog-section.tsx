import { useTranslation } from "react-i18next";
import type { BacklogTask } from "@/api/queries/backlog";
import { Badge } from "@/components/ui/badge";
import { SectionFrame, TaskList } from "./sprint-section";

export function BacklogSection({
  workspaceId,
  total,
  targeted,
  projected,
  tasks,
  assigneeNames,
  canMoveTask,
  selectedIds,
  footer,
  onToggle,
  onOpen,
}: {
  workspaceId: string;
  /** Tasks in the backlog before the header filters. */
  total: number;
  targeted?: boolean;
  projected: boolean;
  /** Tasks after the header filters. */
  tasks: BacklogTask[];
  assigneeNames: Map<string, string>;
  canMoveTask: (task: BacklogTask) => boolean;
  selectedIds: Set<string>;
  footer: React.ReactNode;
  onToggle: (taskId: string) => void;
  onOpen: (taskId: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <SectionFrame
      targeted={targeted}
      label={t("backlog.backlogTitle")}
      header={
        <header className="flex items-center gap-3 px-3 py-2">
          <h2 className="text-sm font-medium">{t("backlog.backlogTitle")}</h2>
          <Badge variant="secondary">{t("backlog.taskCount", { count: total })}</Badge>
        </header>
      }
    >
      <TaskList
        sectionId={null}
        workspaceId={workspaceId}
        tasks={tasks}
        assigneeNames={assigneeNames}
        canMoveTask={canMoveTask}
        selectedIds={selectedIds}
        onToggle={onToggle}
        onOpen={onOpen}
        empty={total === 0 ? t("backlog.emptyBacklog") : t("backlog.noMatch")}
        dashed={false}
        projected={projected}
      />
      {footer}
    </SectionFrame>
  );
}
