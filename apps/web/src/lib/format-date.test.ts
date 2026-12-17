import { describe, expect, it } from "vitest";
import { daysLeft, formatSprintRange } from "./format-date";

const today = new Date(2026, 11, 16);

describe("formatSprintRange", () => {
  it("omits the current year and shows a different one once, on the end date", () => {
    expect(formatSprintRange("2026-12-30", "2027-01-12", "fr-FR", today)).toBe(
      "30 déc. – 12 janv. 2027",
    );
  });

  it("omits the year when both dates are in the current year", () => {
    expect(formatSprintRange("2026-12-02", "2026-12-16", "fr-FR", today)).toBe("2–16 déc.");
  });

  it("shows the year once when both dates are in another year", () => {
    expect(formatSprintRange("2027-01-05", "2027-02-02", "en-US", today)).toBe(
      "Jan 5\u2009–\u2009Feb 2, 2027",
    );
  });

  it("formats a single known date and returns an empty string without dates", () => {
    expect(formatSprintRange("2026-12-30", null, "fr-FR", today)).toBe("30 déc.");
    expect(formatSprintRange(null, "2027-01-12", "fr-FR", today)).toBe("12 janv. 2027");
    expect(formatSprintRange(null, null, "fr-FR", today)).toBe("");
  });
});

describe("daysLeft", () => {
  it("counts whole days until the end date", () => {
    expect(daysLeft("2026-12-20", today)).toBe(4);
  });

  it("is 0 on the end date and once it has passed", () => {
    expect(daysLeft("2026-12-16", today)).toBe(0);
    expect(daysLeft("2026-12-10", today)).toBe(0);
  });
});
