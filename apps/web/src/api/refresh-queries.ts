import type { InvalidateQueryFilters, Query, QueryClient } from "@tanstack/react-query";

const waiting = new WeakSet<Query>();

/**
 * `invalidateQueries` for a change known to have happened. A query in its first load keeps the read
 * in flight, which the API may have answered before the change: it is read once more when that ends.
 */
export function refreshQueries(client: QueryClient, filter: InvalidateQueryFilters) {
  for (const query of client.getQueryCache().findAll(filter)) {
    const { data, fetchStatus } = query.state;
    if (data !== undefined || fetchStatus === "idle" || waiting.has(query)) continue;
    waiting.add(query);
    const again = () => {
      waiting.delete(query);
      void client.invalidateQueries({ queryKey: query.queryKey, exact: true });
    };
    query.promise?.then(again, again);
  }
  return client.invalidateQueries(filter);
}
