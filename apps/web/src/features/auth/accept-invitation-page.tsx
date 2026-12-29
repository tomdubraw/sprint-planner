import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, api } from "../../api/client";
import { ErrorText, Field, SubmitButton } from "../../components/field";
import { AuthCard } from "./auth-card";
import { signOut } from "./auth-client";
import { meQuery } from "./me";
import { SignInForm } from "./sign-in-form";

const MIN_PASSWORD = 8;

export function AcceptInvitationPage({ token }: { token: string }) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const invitation = useQuery({
    queryKey: ["invitation", token],
    retry: false,
    queryFn: async () => {
      const { data, response } = await api.GET("/api/invitations/{token}", {
        params: { path: { token } },
      });
      if (!data) throw new ApiError(response.status);
      return data;
    },
  });
  const accountExists = invitation.data?.accountExists === true;
  const me = useQuery({ ...meQuery, enabled: accountExists });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");

  function errorKey(status: number) {
    if (status === 410) return t("invitation.expired");
    if (status === 404) return t("invitation.notFound");
    if (status === 403) return t("invitation.wrongAccount");
    if (status === 409) return t("invitation.alreadyMember");
    return t("common.error");
  }

  async function accept(body: { name?: string; password?: string }) {
    const locale = i18n.language === "fr-FR" ? "fr-FR" : "en-US";
    setPending(true);
    setError(null);
    try {
      const { response } = await api.POST("/api/invitations/{token}/accept", {
        params: { path: { token } },
        body: { ...body, locale },
      });
      if (!response.ok) {
        setError(errorKey(response.status));
        return;
      }
      queryClient.removeQueries();
      await navigate({ to: "/" });
    } catch {
      setError(t("common.error"));
    } finally {
      setPending(false);
    }
  }

  async function handleSignOut() {
    setError(null);
    try {
      await signOut();
      // Nothing of this account may stay. `me`, read again, answers 401: the sign-in form shows.
      await queryClient.resetQueries();
    } catch {
      setError(t("common.error"));
    }
  }

  async function acceptSignedIn() {
    // Before accepting: a refusal must not keep the previous account's data either.
    await queryClient.resetQueries();
    await accept({});
  }

  function submitNewAccount(event: FormEvent) {
    event.preventDefault();
    if (password.length < MIN_PASSWORD) {
      setError(t("invitation.passwordTooShort"));
      return;
    }
    void accept({ name, password });
  }

  if (invitation.isPending)
    return (
      <AuthCard title={t("common.appName")} subtitle={t("common.loading")}>
        <Skeleton className="h-9 w-full" />
      </AuthCard>
    );
  if (invitation.isError) {
    const status = invitation.error instanceof ApiError ? invitation.error.status : 0;
    return (
      <AuthCard title={t("common.appName")}>
        <ErrorText>{errorKey(status)}</ErrorText>
      </AuthCard>
    );
  }

  const info = invitation.data;
  return (
    <AuthCard
      title={t("invitation.title", { workspace: info.workspaceName })}
      subtitle={t("invitation.subtitle")}
    >
      {!info.accountExists && (
        <form onSubmit={submitNewAccount} noValidate className="flex flex-col gap-4">
          <Field
            label={t("invitation.name")}
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Field
            label={t("invitation.password")}
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {error && <ErrorText>{error}</ErrorText>}
          <SubmitButton disabled={pending} className="w-full">
            {t("invitation.accept")}
          </SubmitButton>
        </form>
      )}
      {info.accountExists && me.isPending && <Skeleton className="h-9 w-full" />}
      {info.accountExists && me.data && (
        <div className="flex flex-col gap-4">
          <p>{t("invitation.signedInAs", { email: me.data.email })}</p>
          {error && <ErrorText>{error}</ErrorText>}
          <Button type="button" disabled={pending} onClick={() => accept({})} className="w-full">
            {t("invitation.accept")}
          </Button>
          <Button type="button" variant="link" onClick={handleSignOut} className="self-start px-0">
            {t("header.signOut")}
          </Button>
        </div>
      )}
      {info.accountExists && me.isError && (
        <div className="flex flex-col gap-4">
          <p>{t("invitation.signInToAccept")}</p>
          <SignInForm email={info.email} onSignedIn={acceptSignedIn} />
          {error && <ErrorText>{error}</ErrorText>}
        </div>
      )}
    </AuthCard>
  );
}
