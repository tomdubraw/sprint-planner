import { Link, type LinkProps } from "@tanstack/react-router";
import type { ForwardRefExoticComponent, ReactNode, RefAttributes } from "react";
import { type AnimatedIconHandle, useIconHover } from "@/lib/use-icon-hover";
import { cn } from "@/lib/utils";

export type AnimatedIcon = ForwardRefExoticComponent<
  { size?: number; className?: string } & RefAttributes<AnimatedIconHandle>
>;

export const itemClass =
  "flex h-8 w-full items-center gap-2 rounded-md px-2 text-sm text-sidebar-foreground/80 outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:shrink-0";
export const activeItemClass = "bg-sidebar-accent font-medium text-sidebar-accent-foreground";

/** A 32px sidebar row: 16px animated icon (plays on row hover) and a label. */
export function SidebarLink({
  icon: Icon,
  children,
  active,
  onNavigate,
  ...link
}: LinkProps & {
  icon: AnimatedIcon;
  children: ReactNode;
  active?: boolean;
  onNavigate?: () => void;
}) {
  const { ref, triggerProps } = useIconHover();
  return (
    <Link
      {...link}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(itemClass, active && activeItemClass)}
      {...triggerProps}
    >
      <Icon ref={ref} size={16} />
      <span className="truncate">{children}</span>
    </Link>
  );
}

export function SectionLabel({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex h-7 items-center justify-between px-2 text-xs font-medium text-muted-foreground">
      {children}
      {action}
    </div>
  );
}
