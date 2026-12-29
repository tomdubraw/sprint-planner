import { useQuery } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { taskQuery } from "@/api/queries/board";
import { commentsQuery } from "@/api/queries/comments";
import { useMarkRead } from "@/api/queries/notifications";

/** The API's limit for one request. */
const MAX_COMMENTS = 1000;

function onVisibilityChange(listener: () => void) {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}
const isTabVisible = () => document.visibilityState !== "hidden";

/**
 * Marks as read what the open panel shows of a task, and what arrives while it is open. It follows
 * what the task and its comments say, never the bell: the bell may know of a change not shown yet.
 */
export function useReadTaskNotifications(taskId: string, commentsShown: boolean) {
  const { mutate } = useMarkRead();
  const visible = useSyncExternalStore(onVisibilityChange, isTabVisible);
  // The panel has just read the task: mounting this must not read it again.
  const upTo = useQuery({ ...taskQuery(taskId), refetchOnMount: false }).data?.unreadUpTo;
  const comments = useQuery(commentsQuery(taskId)).data;
  // A string, so that a read that changes nothing does not mark again.
  const unread = (comments ?? [])
    .filter((comment) => commentsShown && comment.unread)
    .map((comment) => comment.id)
    .join(" ");

  useEffect(() => {
    if (visible && upTo) mutate({ taskId, upTo });
  }, [visible, upTo, taskId, mutate]);

  useEffect(() => {
    if (!visible || unread === "") return;
    const ids = unread.split(" ");
    for (let i = 0; i < ids.length; i += MAX_COMMENTS)
      mutate({ taskId, commentIds: ids.slice(i, i + MAX_COMMENTS) });
  }, [visible, unread, taskId, mutate]);
}
