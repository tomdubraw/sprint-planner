import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { membersQuery } from "../../api/queries/members";
import { projectsQuery } from "../../api/queries/projects";
import { ErrorText } from "../../components/field";
import { meQuery } from "../auth/me";
import { useCan } from "../permissions/use-can";
import type { Scope } from "./access";
import { InviteForm } from "./invite-form";
import { MemberRow } from "./member-row";
import { PendingInvitations } from "./pending-invitations";

export function MembersPage({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const can = useCan(workspaceId);
  const members = useQuery(membersQuery(workspaceId));
  const projects = useQuery(projectsQuery(workspaceId));
  const me = useQuery(meQuery);
  const projectList = projects.data ?? [];
  // The API only returns e-mails to those who may see them.
  const showEmail = members.data?.some((m) => m.email !== undefined) ?? false;

  // Limited = a member whose own row is not "all projects" (a super-admin who is not a member is not).
  const ownRow = members.data?.find((m) => m.userId === me.data?.id);
  const scope: Scope = {
    limited: !me.data?.isSuperAdmin && ownRow !== undefined && ownRow.projectAccess !== "all",
  };

  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-8">
      <h1 className="text-2xl font-semibold">{t("members.title")}</h1>
      {members.isPending && <p>{t("common.loading")}</p>}
      {members.isError && <ErrorText>{t("common.error")}</ErrorText>}
      {members.data && (
        <table className="w-full rounded border border-neutral-200 bg-white text-left text-sm">
          <thead>
            <tr>
              <th className="px-3 py-2">{t("members.name")}</th>
              {showEmail && <th className="px-3 py-2">{t("members.email")}</th>}
              <th className="px-3 py-2">{t("members.role")}</th>
              <th className="px-3 py-2">{t("members.access")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {members.data.map((member) => (
              <MemberRow
                key={member.userId}
                workspaceId={workspaceId}
                member={member}
                projects={projectList}
                showEmail={showEmail}
                scope={scope}
                canUpdate={can("member.update")}
                canRemove={can("member.remove")}
              />
            ))}
          </tbody>
        </table>
      )}
      {can("member.invite") && (
        <>
          <PendingInvitations workspaceId={workspaceId} projects={projectList} scope={scope} />
          <InviteForm workspaceId={workspaceId} projects={projectList} limited={scope.limited} />
        </>
      )}
    </main>
  );
}
