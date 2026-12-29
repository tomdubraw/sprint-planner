import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useReadTaskNotifications } from "../notifications/use-read-task-notifications";
import { ActivityList } from "./activity-list";
import { Comments } from "./comments";

/**
 * Comments (default) and history of a task, under its description. The comments stay mounted when
 * the history is shown, so a draft survives the switch; the history only loads when it is opened.
 */
export function ActivityTabs({ taskId, workspaceId }: { taskId: string; workspaceId: string }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState("comments");
  useReadTaskNotifications(taskId, tab === "comments");
  return (
    <Tabs value={tab} onValueChange={setTab} className="px-2">
      <TabsList aria-label={t("taskTabs.label")}>
        <TabsTrigger value="comments">{t("taskTabs.comments")}</TabsTrigger>
        <TabsTrigger value="history">{t("taskTabs.history")}</TabsTrigger>
      </TabsList>
      <TabsContent value="comments" forceMount hidden={tab !== "comments"}>
        <Comments taskId={taskId} workspaceId={workspaceId} />
      </TabsContent>
      <TabsContent value="history">
        <ActivityList taskId={taskId} workspaceId={workspaceId} />
      </TabsContent>
    </Tabs>
  );
}
