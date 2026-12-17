import { type Context, type ReactNode, useContext } from "react";
import { createPortal } from "react-dom";

/**
 * Fills a named place in the layout (the element held by `context`) from deeper in the tree.
 * Renders nothing until the target element is mounted.
 */
export function SlotFill({
  context,
  children,
}: {
  context: Context<HTMLElement | null>;
  children: ReactNode;
}) {
  const target = useContext(context);
  return target ? createPortal(children, target) : null;
}
