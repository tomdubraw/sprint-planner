import { describe, expect, it } from "vitest";
import { formatCreated } from "./format";

describe("formatCreated", () => {
  it("writes the date in the interface language, without the time", () => {
    expect(formatCreated("2026-12-01T12:00:00.000Z", "en-US")).toBe("Dec 1, 2026");
    expect(formatCreated("2026-12-01T12:00:00.000Z", "fr-FR")).toBe("1 déc. 2026");
  });
});
