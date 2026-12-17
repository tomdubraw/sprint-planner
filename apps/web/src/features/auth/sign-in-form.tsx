import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorText, Field, SubmitButton } from "../../components/field";
import { signIn } from "./auth-client";

export function SignInForm({
  email: fixedEmail,
  onSignedIn,
}: {
  email?: string;
  onSignedIn: () => Promise<void>;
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
      if (await signIn(email, password)) await onSignedIn();
      else setError(t("auth.login.invalid"));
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
      {error && <ErrorText>{error}</ErrorText>}
      <SubmitButton disabled={pending} className="w-full">
        {t("auth.login.submit")}
      </SubmitButton>
    </form>
  );
}
