import { Link, linkOptions } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { NotificationItem } from "@/api/queries/notifications";
import { RelativeTime } from "@/components/relative-time";
import { UserAvatar } from "@/components/user-avatar";
import { useOutsiderName } from "../tasks/use-member-name";

/** The task where it is now, the board of a started sprint, the recap of a closed one. */
function destination({ type, projectId, task, sprint }: NotificationItem) {
  if (task)
    return linkOptions({
      to: "/p/$projectId/backlog",
      params: { projectId: task.projectId },
      search: { taskId: task.id },
    });
  if (type === "sprint_closed")
    return linkOptions({
      to: "/p/$projectId/backlog",
      params: { projectId },
      search: { sprintId: sprint?.id },
    });
  return linkOptions({ to: "/p/$projectId/board", params: { projectId } });
}

export function NotificationRow({ item, onOpen }: { item: NotificationItem; onOpen: () => void }) {
  const { t } = useTranslation();
  const outsiderName = useOutsiderName();
  const actor = item.actor.name ?? outsiderName(true, item.actor.isSuperAdmin);
  return (
    <li>
      <Link
        {...destination(item)}
        onClick={onOpen}
        className="flex gap-3 rounded-md px-2 py-2 text-sm outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <UserAvatar name={actor} className="mt-0.5" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="[overflow-wrap:anywhere]">
            {t(`notifications.${item.type}`, {
              actor,
              sprint: item.sprint?.name,
              from: item.data.from,
              to: item.data.to,
            })}
          </span>
          {item.task && (
            <span className="flex items-baseline gap-1.5">
              <span className="shrink-0 font-mono text-xs text-muted-foreground">
                {item.task.key}
              </span>
              <span className="truncate font-medium">{item.task.title}</span>
            </span>
          )}
          <span className="flex items-baseline gap-1.5 text-xs text-muted-foreground">
            <span className="truncate">
              {item.workspaceName} · {item.projectName}
            </span>
            <RelativeTime iso={item.createdAt} className="ml-auto shrink-0" />
          </span>
        </span>
        {!item.read && (
          <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary">
            <span className="sr-only">{t("notifications.unread")}</span>
          </span>
        )}
      </Link>
    </li>
  );
}
