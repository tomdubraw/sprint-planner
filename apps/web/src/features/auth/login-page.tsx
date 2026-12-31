import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AuthCard } from "./auth-card";
import { redirectTarget, takeResetRedirect } from "./redirect-target";
import { SignInForm } from "./sign-in-form";

export function LoginPage({ reset = false, redirect }: { reset?: boolean; redirect?: string }) {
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
        redirect={redirect}
        onSignedIn={async (email) => {
          queryClient.removeQueries();
          const kept = takeResetRedirect(email);
          // `href`, not `to`: `to` would take the search as part of the path.
          await navigate({ href: redirectTarget(redirect ?? (reset ? kept : undefined)) });
        }}
      />
    </AuthCard>
  );
}
