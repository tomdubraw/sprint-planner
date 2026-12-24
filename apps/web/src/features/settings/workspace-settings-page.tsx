import { useTranslation } from "react-i18next";
import { RolesSection } from "../roles/roles-section";
import { useSettingsAccess } from "./use-settings-access";
import { WorkspaceGeneral } from "./workspace-general";

/** Workspace settings: general (name, ownership, deletion) and roles, each shown by its own right. */
export function WorkspaceSettingsPage({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const access = useSettingsAccess(workspaceId);
  if (!access.settled) {
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-8">
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      </main>
    );
  }
  if (!access.any) {
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-8">
        <p className="text-sm text-muted-foreground">{t("common.notFound")}</p>
      </main>
    );
  }
  return (
    <main className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-8 px-4 py-8">
      <h1 className="text-2xl font-semibold">{t("workspaceSettings.title")}</h1>
      {access.general && <WorkspaceGeneral workspaceId={workspaceId} owner={access.owner} />}
      {access.roles && <RolesSection workspaceId={workspaceId} />}
    </main>
  );
}
