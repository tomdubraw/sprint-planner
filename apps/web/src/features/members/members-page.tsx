import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { membersQuery } from "../../api/queries/members";
import { projectsQuery } from "../../api/queries/projects";
import { ErrorText } from "../../components/field";
import { meQuery } from "../auth/me";
import { useCan } from "../permissions/use-can";
import { useSearchFlag } from "../shell/use-search-flag";
import type { Scope } from "./access";
import { InviteDialog } from "./invite-form";
import { MemberRow } from "./member-row";
import { PendingInvitations } from "./pending-invitations";

export function MembersPage({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const can = useCan(workspaceId);
  const members = useQuery(membersQuery(workspaceId));
  const projects = useQuery(projectsQuery(workspaceId));
  const me = useQuery(meQuery);
  const inviteButton = useRef<HTMLButtonElement>(null);
  const [invite, setInvite] = useSearchFlag("invite");
  const projectList = projects.data ?? [];
  const canInvite = can("member.invite");
  // The API only returns e-mails to those who may see them.
  const showEmail = members.data?.some((m) => m.email !== undefined) ?? false;

  // Limited = a member whose own row is not "all projects" (a super-admin who is not a member is not).
  const ownRow = members.data?.find((m) => m.userId === me.data?.id);
  const scope: Scope = {
    limited: !me.data?.isSuperAdmin && ownRow !== undefined && ownRow.projectAccess !== "all",
  };

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t("members.title")}</h1>
        {canInvite && (
          <Button ref={inviteButton} type="button" onClick={() => setInvite(true)}>
            {t("members.invite.title")}
          </Button>
        )}
      </div>
      {members.isPending && <p className="text-sm text-muted-foreground">{t("common.loading")}</p>}
      {members.isError && <ErrorText>{t("common.error")}</ErrorText>}
      {members.data && (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("members.name")}</TableHead>
                {showEmail && <TableHead>{t("members.email")}</TableHead>}
                <TableHead>{t("members.role")}</TableHead>
                <TableHead>{t("members.access")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("members.actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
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
            </TableBody>
          </Table>
        </div>
      )}
      {canInvite && (
        <>
          <PendingInvitations workspaceId={workspaceId} projects={projectList} scope={scope} />
          <InviteDialog
            workspaceId={workspaceId}
            projects={projectList}
            limited={scope.limited}
            open={invite}
            onOpenChange={setInvite}
            returnFocusRef={inviteButton}
          />
        </>
      )}
    </main>
  );
}
