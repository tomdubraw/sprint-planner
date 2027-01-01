import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "../client";
import type { paths } from "../schema";

/** A key as listed: its full text exists only in the answer that creates or rotates it. */
export type ApiKey =
  paths["/api/me/api-keys"]["get"]["responses"]["200"]["content"]["application/json"][number];

/** The error of an answer. 409: another account signed in from another tab, the page turns to it. */
export function apiKeysError(client: QueryClient, status: number) {
  if (status === 409) void client.invalidateQueries({ queryKey: ["me"], exact: true });
  return new ApiError(status);
}

/** Keyed by account: one signed in from another tab must not see the list of the previous one. */
export const apiKeysQuery = (userId: string) =>
  queryOptions({
    queryKey: ["me", "api-keys", userId],
    queryFn: async ({ client }) => {
      const { data, response } = await api.GET("/api/me/api-keys", {
        params: { query: { userId } },
      });
      if (!data) throw apiKeysError(client, response.status);
      return data;
    },
  });
