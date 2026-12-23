import { describe, expect, it } from "vitest";
import { formatExact, formatRelative } from "./relative-time";

const NOW = Date.UTC(2026, 11, 17, 12, 0, 0);
const ago = (seconds: number, locale = "en-US") =>
  formatRelative(new Date(NOW - seconds * 1000), locale, NOW);
const MIN = 60;
const HOUR = 3600;
const DAY = 86_400;

describe("formatRelative", () => {
  it("says now under a minute", () => {
    expect(ago(0)).toBe("now");
    expect(ago(59)).toBe("now");
    expect(ago(0, "fr-FR")).toBe("maintenant");
  });

  it("switches unit exactly at the unit size", () => {
    expect(ago(MIN)).toBe("1 minute ago");
    expect(ago(HOUR)).toBe("1 hour ago");
    expect(ago(DAY)).toBe("yesterday");
    expect(ago(30 * DAY)).toBe("last month");
    expect(ago(365 * DAY)).toBe("last year");
  });

  it("uses the largest unit and rounds inside it", () => {
    expect(ago(5 * MIN)).toBe("5 minutes ago");
    expect(ago(3 * HOUR + 20 * MIN)).toBe("3 hours ago");
    expect(ago(3 * DAY)).toBe("3 days ago");
    expect(ago(3 * DAY, "fr-FR")).toBe("il y a 3 jours");
    expect(ago(90 * DAY)).toBe("3 months ago");
    expect(ago(800 * DAY)).toBe("2 years ago");
  });

  it("never rounds up to the next unit's size", () => {
    expect(ago(59 * MIN + 40)).toBe("1 hour ago");
    expect(ago(23 * HOUR + 50 * MIN)).toBe("yesterday");
    expect(ago(23 * HOUR + 50 * MIN, "fr-FR")).toBe("hier");
    expect(ago(29 * DAY + 20 * HOUR)).toBe("last month");
    expect(ago(364 * DAY)).toBe("last year");
    expect(ago(364 * DAY, "fr-FR")).toBe("l’année dernière");
  });

  it("reads the future too", () => {
    expect(formatRelative(new Date(NOW + 3 * HOUR * 1000), "en-US", NOW)).toBe("in 3 hours");
  });
});

describe("formatExact", () => {
  const date = new Date(2026, 11, 17, 14, 5);
  it("gives the long date and the time in the locale", () => {
    expect(formatExact(date, "en-US")).toMatch(/^December 17, 2026 at 2:05\sPM$/);
    expect(formatExact(date, "fr-FR")).toBe("17 décembre 2026 à 14:05");
  });
});
