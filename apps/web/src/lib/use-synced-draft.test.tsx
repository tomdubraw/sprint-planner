import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useSyncedDraft } from "./use-synced-draft";

describe("useSyncedDraft", () => {
  it("starts from the saved value", () => {
    const { result } = renderHook(({ saved }) => useSyncedDraft(saved), {
      initialProps: { saved: "a" },
    });
    expect(result.current[0]).toBe("a");
  });

  it("follows a saved value that changes while the draft is untouched", () => {
    const { result, rerender } = renderHook(({ saved }) => useSyncedDraft(saved), {
      initialProps: { saved: "a" },
    });
    rerender({ saved: "b" });
    expect(result.current[0]).toBe("b");
  });

  it("keeps what was typed when the saved value changes", () => {
    const { result, rerender } = renderHook(({ saved }) => useSyncedDraft(saved), {
      initialProps: { saved: "a" },
    });
    act(() => result.current[1]("typed"));
    rerender({ saved: "b" });
    expect(result.current[0]).toBe("typed");
  });

  it("follows again once the draft was set to the text that got saved", () => {
    const { result, rerender } = renderHook(({ saved }) => useSyncedDraft(saved), {
      initialProps: { saved: "a" },
    });
    act(() => result.current[1]("typed"));
    act(() => result.current[1]("typed"));
    rerender({ saved: "typed" });
    rerender({ saved: "remote" });
    expect(result.current[0]).toBe("remote");
  });

  it("keeps what was typed while the saved value is unchanged (a refused save)", () => {
    const { result, rerender } = renderHook(({ saved }) => useSyncedDraft(saved), {
      initialProps: { saved: "a" },
    });
    act(() => result.current[1]("typed"));
    rerender({ saved: "a" });
    expect(result.current[0]).toBe("typed");
  });
});
