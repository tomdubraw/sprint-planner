import { QueryClient } from "@tanstack/react-query";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { server } from "../../test/setup";
import { filtersQuery } from "./filters";
import { MY_TASKS_KEY, myTasksQuery, workspaceSearchQuery } from "./search";

const urls = {
  filters: "/api/projects/p1/filters",
  search: "/api/workspaces/w1/tasks/search",
  mine: "/api/me/tasks",
};

describe("search and filter queries", () => {
  it("reject with the status when refused", async () => {
    server.use(
      ...Object.values(urls).map((url) =>
        http.get(url, () => HttpResponse.json({}, { status: 403 })),
      ),
    );
    const client = new QueryClient();
    const refused = { status: 403 };
    await expect(client.fetchQuery(filtersQuery("p1"))).rejects.toMatchObject(refused);
    await expect(client.fetchQuery(workspaceSearchQuery("w1", "a"))).rejects.toMatchObject(refused);
    await expect(client.fetchQuery(myTasksQuery(false))).rejects.toMatchObject(refused);
  });

  it("ask for the done tasks in so many words", async () => {
    const asked: (string | null)[] = [];
    server.use(
      http.get(urls.mine, ({ request }) => {
        asked.push(new URL(request.url).searchParams.get("includeDone"));
        return HttpResponse.json([]);
      }),
    );
    const client = new QueryClient();
    await client.fetchQuery(myTasksQuery(false));
    await client.fetchQuery(myTasksQuery(true));
    expect(asked).toEqual(["false", "true"]);
  });

  it("sit under the prefixes that refresh them", () => {
    expect(filtersQuery("p1").queryKey).toEqual(["projects", "p1", "filters"]);
    expect(MY_TASKS_KEY).toEqual(["me", "tasks"]);
  });
});
