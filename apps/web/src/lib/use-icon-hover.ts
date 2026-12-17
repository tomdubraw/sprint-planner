import { useRef } from "react";

export type AnimatedIconHandle = { startAnimation: () => void; stopAnimation: () => void };

/**
 * Plays an animated icon while its whole button or row is hovered or focused, not only the icon.
 * Spread `triggerProps` on the button/row and pass `ref` to the icon.
 */
export function useIconHover() {
  const ref = useRef<AnimatedIconHandle>(null);
  const start = () => ref.current?.startAnimation();
  const stop = () => ref.current?.stopAnimation();
  return {
    ref,
    triggerProps: { onMouseEnter: start, onMouseLeave: stop, onFocus: start, onBlur: stop },
  };
}
