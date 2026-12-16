import { type InputHTMLAttributes, useId } from "react";

export function Field({
  label,
  ...input
}: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-neutral-700">
        {label}
      </label>
      <input
        id={id}
        className="rounded border border-neutral-300 bg-white px-3 py-2 text-sm read-only:bg-neutral-100"
        {...input}
      />
    </div>
  );
}

export function SubmitButton({ children, disabled }: { children: string; disabled?: boolean }) {
  return (
    <button
      type="submit"
      disabled={disabled}
      className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export function ErrorText({ children }: { children: string }) {
  return (
    <p role="alert" className="text-sm text-red-700">
      {children}
    </p>
  );
}
