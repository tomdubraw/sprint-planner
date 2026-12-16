import { queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "../../api/client";

export const meQuery = queryOptions({
  queryKey: ["me"],
  retry: false,
  queryFn: async () => {
    const { data, response } = await api.GET("/api/me");
    if (!data) throw new ApiError(response.status);
    return data;
  },
});
