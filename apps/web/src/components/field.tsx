import { type InputHTMLAttributes, useId } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export function Field({
  label,
  className,
  ...input
}: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        className={cn("read-only:bg-muted read-only:text-muted-foreground", className)}
        {...input}
      />
    </div>
  );
}

export function SubmitButton({
  children,
  disabled,
  className,
}: {
  children: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Button type="submit" disabled={disabled} className={className}>
      {children}
    </Button>
  );
}

export function ErrorText({ children }: { children: string }) {
  return (
    <p role="alert" className="text-sm text-destructive">
      {children}
    </p>
  );
}
