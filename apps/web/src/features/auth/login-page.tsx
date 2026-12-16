import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { SignInForm } from "./sign-in-form";

export function LoginPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  return (
    <main className="mx-auto mt-24 flex max-w-sm flex-col gap-6 px-4">
      <h1 className="text-2xl font-semibold">{t("auth.login.title")}</h1>
      <SignInForm
        onSignedIn={async () => {
          queryClient.removeQueries();
          await navigate({ to: "/" });
        }}
      />
    </main>
  );
}
