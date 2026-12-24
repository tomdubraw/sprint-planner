import { describe, expect, it } from "vitest";
import { normalizeText } from "./normalize-text";

describe("normalizeText", () => {
  it("lowers the case and drops accents", () => {
    expect(normalizeText("Éléphant Ça")).toBe("elephant ca");
  });
});
