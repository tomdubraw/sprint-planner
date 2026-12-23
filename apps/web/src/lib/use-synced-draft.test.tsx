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

  it("follows a saved value that changes, dropping what was typed", () => {
    const { result, rerender } = renderHook(({ saved }) => useSyncedDraft(saved), {
      initialProps: { saved: "a" },
    });
    act(() => result.current[1]("typed"));
    expect(result.current[0]).toBe("typed");
    rerender({ saved: "b" });
    expect(result.current[0]).toBe("b");
  });

  it("keeps what was typed while the saved value is unchanged (a refused save)", () => {
    const { result, rerender } = renderHook(({ saved }) => useSyncedDraft(saved), {
      initialProps: { saved: "a" },
    });
    act(() => result.current[1]("typed"));
    rerender({ saved: "a" });
    expect(result.current[0]).toBe("typed");
  });

  it("follows the saved value again after a local edit, then keeps the next edit", () => {
    const { result, rerender } = renderHook(({ saved }) => useSyncedDraft(saved), {
      initialProps: { saved: "a" },
    });
    rerender({ saved: "b" });
    act(() => result.current[1]("b2"));
    rerender({ saved: "b" });
    expect(result.current[0]).toBe("b2");
    rerender({ saved: "a" });
    expect(result.current[0]).toBe("a");
  });
});
