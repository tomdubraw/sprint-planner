import { renderHook } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, describe, expect, it } from "vitest";
import i18n from "../../i18n";
import { useFormatSize } from "./use-format-size";

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
);
const format = (bytes: number) =>
  renderHook(() => useFormatSize(), { wrapper }).result.current(bytes);

const KIB = 1024;
const MIB = KIB * KIB;

afterEach(() => i18n.changeLanguage("en-US"));

describe("useFormatSize", () => {
  it.each([
    [0, "0 B"],
    [1, "1 B"],
    [KIB - 1, "1,023 B"],
    [KIB, "1 KB"],
    [KIB + 1, "1 KB"],
    [340 * KIB, "340 KB"],
    [MIB - 1, "1,024 KB"],
    [MIB, "1 MB"],
    [MIB + 1, "1 MB"],
  ])("writes %i bytes as %s", (bytes, expected) => {
    expect(format(bytes)).toBe(expected);
  });

  it("rounds kilobytes to whole numbers", () => {
    expect(format(1111)).toBe("1 KB");
    expect(format(1.5 * KIB)).toBe("2 KB");
  });

  it("keeps one decimal for megabytes, and no more", () => {
    expect(format(1.5 * MIB)).toBe("1.5 MB");
    expect(format(1.2345 * MIB)).toBe("1.2 MB");
    expect(format(2 * MIB)).toBe("2 MB");
  });

  it("writes numbers and units the French way in French", async () => {
    await i18n.changeLanguage("fr-FR");
    expect(format(512)).toBe("512 o");
    expect(format(340 * KIB)).toMatch(/^340\sKo$/);
    expect(format(1.5 * MIB)).toMatch(/^1,5\sMo$/);
  });
});
