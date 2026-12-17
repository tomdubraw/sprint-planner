import { createContext, type ReactNode } from "react";
import { SlotFill } from "../shell/slot";

export const ProjectHeaderSlot = createContext<HTMLElement | null>(null);

/** Renders its children at the right of the project header (next to the Backlog | Board tabs). */
export function ProjectHeaderActions({ children }: { children: ReactNode }) {
  return <SlotFill context={ProjectHeaderSlot}>{children}</SlotFill>;
}
