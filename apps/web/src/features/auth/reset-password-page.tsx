import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorText, Field, SubmitButton } from "../../components/field";
import { AuthCard } from "./auth-card";
import { resetPassword } from "./auth-client";

const MIN_PASSWORD = 8;

export function ResetPasswordPage({ token }: { token: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [invalidToken, setInvalidToken] = useState(false);
  const [pending, setPending] = useState(false);
  const explanation = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (invalidToken) explanation.current?.focus();
  }, [invalidToken]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (password.length < MIN_PASSWORD) return setError(t("invitation.passwordTooShort"));
    if (password !== confirm) return setError(t("auth.reset.mismatch"));
    setPending(true);
    try {
      const result = await resetPassword(token, password);
      if (result === "ok") {
        // The API revoked every session of the account: nothing cached is trustworthy any more.
        queryClient.removeQueries();
        await navigate({ to: "/login", search: { reset: true }, replace: true });
      } else if (result === "invalid-token") setInvalidToken(true);
      else
        setError(t(result === "too-long" ? "auth.reset.tooLong" : "invitation.passwordTooShort"));
    } catch {
      setError(t("common.error"));
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthCard title={t("auth.reset.title")} subtitle={t("auth.reset.subtitle")}>
      {invalidToken ? (
        <div ref={explanation} tabIndex={-1} className="flex flex-col gap-4 outline-none">
          <ErrorText>{t("auth.reset.invalidToken")}</ErrorText>
          <Link to="/forgot-password" className="text-sm underline underline-offset-4">
            {t("auth.reset.askAgain")}
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <Field
            label={t("auth.reset.password")}
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <Field
            label={t("auth.reset.confirm")}
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
          {error && <ErrorText>{error}</ErrorText>}
          <SubmitButton disabled={pending} className="w-full">
            {t("auth.reset.submit")}
          </SubmitButton>
        </form>
      )}
    </AuthCard>
  );
}
