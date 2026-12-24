import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AdminUsers } from "./admin-users";
import { AdminWorkspaces } from "./admin-workspaces";

export function AdminPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState("workspaces");
  return (
    <main className="mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-6 px-4 py-8">
      <h1 className="text-2xl font-semibold">{t("admin.title")}</h1>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label={t("admin.tabsLabel")}>
          <TabsTrigger value="workspaces">{t("admin.workspacesTab")}</TabsTrigger>
          <TabsTrigger value="users">{t("admin.usersTab")}</TabsTrigger>
        </TabsList>
        <TabsContent value="workspaces" className="flex min-w-0 flex-col gap-4">
          <AdminWorkspaces />
        </TabsContent>
        <TabsContent value="users" className="flex min-w-0 flex-col gap-4">
          <AdminUsers />
        </TabsContent>
      </Tabs>
    </main>
  );
}
