import { Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorText, Field, SubmitButton } from "../../components/field";
import { signIn } from "./auth-client";

export function SignInForm({
  email: fixedEmail,
  forgotPasswordLink = false,
  redirect,
  onSignedIn,
}: {
  email?: string;
  /** Shown on the login page only: the invitation page must not be left behind. */
  forgotPasswordLink?: boolean;
  /** The page asked for, which the forgotten password page must remember. */
  redirect?: string;
  onSignedIn: (email: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [email, setEmail] = useState(fixedEmail ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const result = await signIn(email, password);
      if (result === "ok") await onSignedIn(email);
      else setError(t(result === "disabled" ? "auth.login.disabled" : "auth.login.invalid"));
    } catch {
      setError(t("common.error"));
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <Field
        label={t("auth.login.email")}
        type="email"
        autoComplete="username"
        value={email}
        readOnly={fixedEmail !== undefined}
        onChange={(e) => setEmail(e.target.value)}
      />
      <Field
        label={t("auth.login.password")}
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      {forgotPasswordLink && (
        <Link
          to="/forgot-password"
          search={{ email: email.trim() || undefined, redirect }}
          className="self-start text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          {t("auth.login.forgot")}
        </Link>
      )}
      {error && <ErrorText>{error}</ErrorText>}
      <SubmitButton disabled={pending} className="w-full">
        {t("auth.login.submit")}
      </SubmitButton>
    </form>
  );
}
