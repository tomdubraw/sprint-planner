import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AuthCard } from "./auth-card";
import { SignInForm } from "./sign-in-form";

export function LoginPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  return (
    <AuthCard title={t("auth.login.title")} subtitle={t("auth.login.subtitle")}>
      <SignInForm
        onSignedIn={async () => {
          queryClient.removeQueries();
          await navigate({ to: "/" });
        }}
      />
    </AuthCard>
  );
}
