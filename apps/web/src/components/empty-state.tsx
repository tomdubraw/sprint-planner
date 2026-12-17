import {
  createElement,
  type ElementType,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";

/** `icon` is an icon component (e.g. a lucide icon) or an already-rendered element. */
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ElementType<{ className?: string }> | ReactElement;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed px-6 py-12 text-center">
      <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground [&_svg]:size-5">
        {isValidElement(icon) ? icon : createElement(icon, { className: "size-5" })}
      </div>
      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-medium">{title}</h2>
        <p className="max-w-sm text-sm text-muted-foreground">{description}</p>
      </div>
      {action}
    </div>
  );
}
