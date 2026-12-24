import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AuthCard } from "./auth-card";
import { SignInForm } from "./sign-in-form";

export function LoginPage({ reset = false }: { reset?: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  return (
    <AuthCard title={t("auth.login.title")} subtitle={t("auth.login.subtitle")}>
      {reset && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("auth.reset.done")}
        </p>
      )}
      <SignInForm
        forgotPasswordLink
        onSignedIn={async () => {
          queryClient.removeQueries();
          await navigate({ to: "/" });
        }}
      />
    </AuthCard>
  );
}
