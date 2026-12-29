import {
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { ApiError, api } from "../client";
import { refreshQueries } from "../refresh-queries";
import type { paths } from "../schema";

export type NotificationItem =
  paths["/api/notifications"]["get"]["responses"]["200"]["content"]["application/json"]["items"][number];
export type ReadTarget = NonNullable<
  paths["/api/notifications/read"]["post"]["requestBody"]
>["content"]["application/json"];
export type NotificationSettings =
  paths["/api/me/notification-settings"]["get"]["responses"]["200"]["content"]["application/json"];
export type NotificationSettingsBody = NonNullable<
  paths["/api/me/notification-settings"]["put"]["requestBody"]
>["content"]["application/json"];

/** Prefix of the count and the list. */
export const NOTIFICATIONS_KEY = ["notifications"];
/** Live signals only reach project pages. */
const REFRESH_MS = 60_000;

/** Stops at 100: the bell shows « 99+ ». */
export const notificationCountQuery = queryOptions({
  queryKey: [...NOTIFICATIONS_KEY, "count"],
  refetchInterval: REFRESH_MS,
  queryFn: async () => {
    const { data, response } = await api.GET("/api/notifications/unread-count");
    if (!data) throw new ApiError(response.status);
    return data.count;
  },
});

/** 30 per page, the most recent first. */
export const notificationListQuery = infiniteQueryOptions({
  queryKey: [...NOTIFICATIONS_KEY, "list"],
  refetchInterval: REFRESH_MS,
  initialPageParam: undefined as number | undefined,
  queryFn: async ({ pageParam }) => {
    const { data, response } = await api.GET("/api/notifications", {
      params: { query: { before: pageParam } },
    });
    if (!data) throw new ApiError(response.status);
    return data;
  },
  getNextPageParam: (page) => page.nextBefore,
});

export function useMarkRead() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: ReadTarget) => {
      const { response } = await api.POST("/api/notifications/read", { body });
      if (!response.ok) throw new ApiError(response.status);
    },
    // Not the task nor its comments: the task panel marks what it reads there, and would start again.
    onSuccess: () => {
      void refreshQueries(client, { queryKey: NOTIFICATIONS_KEY });
    },
  });
}

export const notificationSettingsQuery = queryOptions({
  queryKey: ["me", "notification-settings"],
  queryFn: async () => {
    const { data, response } = await api.GET("/api/me/notification-settings");
    if (!data) throw new ApiError(response.status);
    return data;
  },
});
