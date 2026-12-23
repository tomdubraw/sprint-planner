import { describe, expect, it } from "vitest";
import { deleteSprint } from "./service";

describe("deleteSprint", () => {
  it("only swallows a vanished sprint, not other errors", async () => {
    const row = { id: "s1", projectId: "p1", status: "planned" };
    const stub = (third: () => unknown[]) => {
      let call = 0;
      const where = () => {
        call++;
        const result = call === 3 ? third() : [row];
        const p = Promise.resolve(result) as Promise<unknown> & { for: () => unknown };
        p.for = () => Promise.resolve([row]);
        if (call === 3 && result instanceof Error) return Promise.reject(result);
        return p;
      };
      const tx = { select: () => ({ from: () => ({ where }) }) };
      return { transaction: (fn: (t: unknown) => unknown) => fn(tx) } as never;
    };
    const failing = stub(() => {
      throw new Error("db down");
    });
    await expect(deleteSprint(failing, "s1", "u1")).rejects.toThrow("db down");
    await expect(
      deleteSprint(
        stub(() => []),
        "s1",
        "u1",
      ),
    ).resolves.toBeUndefined();
  });
});
