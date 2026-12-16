import { describe, expect, it } from "vitest";
import enUS from "./en-US.json";
import frFR from "./fr-FR.json";

function keyPaths(node: unknown, prefix = ""): string[] {
  if (typeof node !== "object" || node === null) return [prefix];
  return Object.entries(node).flatMap(([k, v]) => keyPaths(v, prefix ? `${prefix}.${k}` : k));
}

describe("catalogs", () => {
  it("fr-FR and en-US expose exactly the same keys", () => {
    expect(keyPaths(frFR).sort()).toEqual(keyPaths(enUS).sort());
  });
});
