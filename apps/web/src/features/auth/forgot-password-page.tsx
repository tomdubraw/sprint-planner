import { Link } from "@tanstack/react-router";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorText, Field, SubmitButton } from "../../components/field";
import { AuthCard } from "./auth-card";
import { requestPasswordReset } from "./auth-client";
import { keepResetRedirect } from "./redirect-target";

export function ForgotPasswordPage({
  email: initialEmail = "",
  redirect,
}: {
  email?: string;
  redirect?: string;
}) {
  const { t } = useTranslation();
  const [email, setEmail] = useState(initialEmail);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const confirmation = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (sent) confirmation.current?.focus();
  }, [sent]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const result = await requestPasswordReset(email.trim());
      if (result === "sent") {
        // First: the e-mail has left, even if the storage is full.
        setSent(true);
        if (redirect) keepResetRedirect(email, redirect);
      } else setError(t("auth.forgot.invalidEmail"));
    } catch {
      setError(t("common.error"));
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthCard title={t("auth.forgot.title")} subtitle={t("auth.forgot.subtitle")}>
      {sent ? (
        <p ref={confirmation} tabIndex={-1} role="status" className="text-sm outline-none">
          {t("auth.forgot.sent")}
        </p>
      ) : (
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <Field
            label={t("auth.login.email")}
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          {error && <ErrorText>{error}</ErrorText>}
          <SubmitButton disabled={pending} className="w-full">
            {t("auth.forgot.submit")}
          </SubmitButton>
        </form>
      )}
      <Link
        to="/login"
        search={{ redirect }}
        className="self-center text-sm text-muted-foreground underline-offset-4 hover:underline"
      >
        {t("auth.forgot.back")}
      </Link>
    </AuthCard>
  );
}
