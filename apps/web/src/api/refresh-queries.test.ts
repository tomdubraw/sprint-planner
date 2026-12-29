import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { refreshQueries } from "./refresh-queries";

let client: QueryClient;
let stop: () => void;
/** One per read, in order: the test answers them itself. */
let reads: { resolve: (value: string) => void; reject: (error: Error) => void }[];
const settle = () => vi.advanceTimersByTimeAsync(10);

beforeEach(() => {
  vi.useFakeTimers();
  reads = [];
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  stop = new QueryObserver(client, {
    queryKey: ["bell"],
    queryFn: () => new Promise<string>((resolve, reject) => reads.push({ resolve, reject })),
  }).subscribe(() => {});
});
afterEach(() => {
  stop();
  client.clear();
  vi.useRealTimers();
});

it("reads a loaded query once", async () => {
  reads[0]?.resolve("old");
  await settle();
  void refreshQueries(client, { queryKey: ["bell"] });
  await settle();
  expect(reads).toHaveLength(2);
});

it("several changes during the first load give one more read", async () => {
  void refreshQueries(client, { queryKey: ["bell"] });
  void refreshQueries(client, { queryKey: ["bell"] });
  await settle();
  expect(reads).toHaveLength(1);
  reads[0]?.resolve("old");
  await settle();
  expect(reads).toHaveLength(2);
});

it("a change during a later first load is caught up too", async () => {
  void refreshQueries(client, { queryKey: ["bell"] });
  reads[0]?.reject(new Error("down"));
  await settle();
  void refreshQueries(client, { queryKey: ["bell"] });
  reads[1]?.reject(new Error("down"));
  await settle();
  expect(reads).toHaveLength(3);
});

it("a change during a later read starts it over, once", async () => {
  reads[0]?.resolve("old");
  await settle();
  void client.refetchQueries({ queryKey: ["bell"] });
  void refreshQueries(client, { queryKey: ["bell"] });
  await settle();
  for (const read of reads) read.resolve("new");
  await settle();
  expect(reads).toHaveLength(3);
});

it("the read that catches up leaves the other queries alone", async () => {
  let others = 0;
  const stopOther = new QueryObserver(client, {
    queryKey: ["bell", "list"],
    queryFn: () => ++others,
  }).subscribe(() => {});
  await settle();
  void refreshQueries(client, { queryKey: ["bell"], exact: true });
  reads[0]?.resolve("old");
  await settle();
  expect(reads).toHaveLength(2);
  expect(others).toBe(1);
  stopOther();
});
