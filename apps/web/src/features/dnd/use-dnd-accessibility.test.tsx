import type { Active, Over } from "@dnd-kit/core";
import { renderHook } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it } from "vitest";
import i18n from "../../i18n";
import { useDndAccessibility } from "./use-dnd-accessibility";

const names = () => ({
  tasks: new Map([
    ["cuid-task-1", "WEB-3"],
    ["cuid-task-2", "WEB-4"],
  ]),
  targets: new Map([
    ["column:cuid-col", "En cours"],
    ["section:cuid-sprint", "Sprint 2"],
    ["section:", "Backlog"],
  ]),
});

async function announcements() {
  await i18n.changeLanguage("fr-FR");
  const { result } = renderHook(() => useDndAccessibility(names), {
    wrapper: ({ children }) => <I18nextProvider i18n={i18n}>{children}</I18nextProvider>,
  });
  const announce = result.current?.announcements;
  if (!announce) throw new Error("no announcements");
  return announce;
}

const active = { id: "cuid-task-1" } as Active;
const over = (id: string) => ({ id }) as Over;

describe("dnd accessibility announcements", () => {
  it("names tasks by key and targets by column, sprint or backlog name", async () => {
    const a = await announcements();
    const drop = (id: string) => a.onDragEnd?.({ active, over: over(id) } as never);
    expect(drop("column:cuid-col")).toBe("WEB-3 déposée sur En cours.");
    expect(drop("section:cuid-sprint")).toBe("WEB-3 déposée sur Sprint 2.");
    expect(drop("section:")).toBe("WEB-3 déposée sur Backlog.");
    expect(drop("cuid-task-2")).toBe("WEB-3 déposée sur WEB-4.");
    expect(a.onDragEnd?.({ active, over: null } as never)).not.toContain("cuid");
    expect(a.onDragStart?.({ active } as never)).toBe("WEB-3 saisie.");
    expect(a.onDragOver?.({ active, over: over("column:cuid-col") } as never)).toBe(
      "WEB-3 est au-dessus de En cours.",
    );
    expect(a.onDragCancel?.({ active, over: null } as never)).not.toContain("cuid");
  });
});
