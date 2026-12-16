import { describe, expect, it } from "vitest";
import { rankAtEnd, rankBetween } from "./ranking";

describe("ranking", () => {
  it("rankBetween returns a key strictly between its bounds", () => {
    const r = rankBetween("a0", "a1");
    expect(r > "a0").toBe(true);
    expect(r < "a1").toBe(true);
  });

  it("rankBetween(null, null) returns a non-empty key", () => {
    expect(rankBetween(null, null).length).toBeGreaterThan(0);
  });

  it("rankAtEnd sorts after the last key", () => {
    expect(rankAtEnd("a0") > "a0").toBe(true);
    expect(rankAtEnd(null).length).toBeGreaterThan(0);
  });
});
