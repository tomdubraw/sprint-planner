import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "../../api/client";
import { ErrorText, Field, SubmitButton } from "../../components/field";
import { signOut } from "./auth-client";
import { meQuery } from "./me";
import { SignInForm } from "./sign-in-form";

const MIN_PASSWORD = 8;

export function AcceptInvitationPage({ token }: { token: string }) {
  const { t } = useTranslation();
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
    return t("common.error");
  }

  async function accept(body: { name?: string; password?: string }) {
    setPending(true);
    setError(null);
    try {
      const { response } = await api.POST("/api/invitations/{token}/accept", {
        params: { path: { token } },
        body,
      });
      if (!response.ok) {
        setError(errorKey(response.status));
        return;
      }
      queryClient.removeQueries({ queryKey: meQuery.queryKey });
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
      // Dropping the cached user and refetching `me` answers 401: the signed-out sign-in form shows.
      await queryClient.resetQueries({ queryKey: meQuery.queryKey });
    } catch {
      setError(t("common.error"));
    }
  }

  function submitNewAccount(event: FormEvent) {
    event.preventDefault();
    if (password.length < MIN_PASSWORD) {
      setError(t("invitation.passwordTooShort"));
      return;
    }
    void accept({ name, password });
  }

  if (invitation.isPending) return <p className="p-6">{t("common.loading")}</p>;
  if (invitation.isError) {
    const status = invitation.error instanceof ApiError ? invitation.error.status : 0;
    return (
      <main className="mx-auto mt-24 max-w-sm px-4">
        <ErrorText>{errorKey(status)}</ErrorText>
      </main>
    );
  }

  const info = invitation.data;
  return (
    <main className="mx-auto mt-24 flex max-w-sm flex-col gap-6 px-4">
      <h1 className="text-2xl font-semibold">
        {t("invitation.title", { workspace: info.workspaceName })}
      </h1>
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
          <SubmitButton disabled={pending}>{t("invitation.accept")}</SubmitButton>
        </form>
      )}
      {info.accountExists && me.isPending && <p>{t("common.loading")}</p>}
      {info.accountExists && me.data && (
        <div className="flex flex-col gap-4">
          <p>{t("invitation.signedInAs", { email: me.data.email })}</p>
          {error && <ErrorText>{error}</ErrorText>}
          <button
            type="button"
            disabled={pending}
            onClick={() => accept({})}
            className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {t("invitation.accept")}
          </button>
          <button type="button" onClick={handleSignOut} className="self-start text-sm underline">
            {t("header.signOut")}
          </button>
        </div>
      )}
      {info.accountExists && me.isError && (
        <div className="flex flex-col gap-4">
          <p>{t("invitation.signInToAccept")}</p>
          <SignInForm email={info.email} onSignedIn={() => accept({})} />
          {error && <ErrorText>{error}</ErrorText>}
        </div>
      )}
    </main>
  );
}
