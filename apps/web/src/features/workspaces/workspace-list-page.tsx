import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Building2, Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ApiError, api, errorDetail } from "@/api/client";
import { adminWorkspacesQuery } from "@/api/queries/admin";
import { EmptyState } from "@/components/empty-state";
import { ErrorText, Field, SubmitButton } from "@/components/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { meQuery } from "../auth/me";
import { roleLabel } from "../roles/role-name";
import { useSearchFlag } from "../shell/use-search-flag";
import { workspacesQuery } from "./queries";

function CreateWorkspaceForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const create = useMutation({
    mutationFn: async () => {
      const { response, error } = await api.POST("/api/workspaces", { body: { name, ownerEmail } });
      if (!response.ok) throw new ApiError(response.status, errorDetail(error));
    },
    onSuccess: async () => {
      toast.success(t("workspaces.created"));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: workspacesQuery.queryKey }),
        queryClient.invalidateQueries({ queryKey: adminWorkspacesQuery.queryKey }),
      ]);
      onDone();
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    create.mutate();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field
        label={t("workspaces.name")}
        required
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Field
        label={t("workspaces.ownerEmail")}
        type="email"
        required
        value={ownerEmail}
        onChange={(e) => setOwnerEmail(e.target.value)}
      />
      {create.isError && (
        <ErrorText>
          {create.error instanceof ApiError && create.error.detail?.includes("disabled")
            ? t("workspaces.ownerDisabled")
            : t("common.error")}
        </ErrorText>
      )}
      <SubmitButton disabled={create.isPending}>{t("workspaces.create")}</SubmitButton>
    </form>
  );
}

export function CreateWorkspaceDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("workspaces.createTitle")}</DialogTitle>
          <DialogDescription>{t("workspaces.createDescription")}</DialogDescription>
        </DialogHeader>
        <CreateWorkspaceForm onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

export function WorkspaceListPage() {
  const { t } = useTranslation();
  const me = useQuery(meQuery);
  const workspaces = useQuery(workspacesQuery);
  const [creating, setCreating] = useSearchFlag("create");
  const isSuperAdmin = me.data?.isSuperAdmin === true;

  const newButton = (
    <Button size="sm" onClick={() => setCreating(true)}>
      <Plus />
      {t("workspaces.new")}
    </Button>
  );

  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-6 px-6 py-8">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold tracking-tight">{t("workspaces.title")}</h1>
        {isSuperAdmin && newButton}
      </div>
      {workspaces.isPending && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      )}
      {workspaces.isError && <ErrorText>{t("common.error")}</ErrorText>}
      {workspaces.data?.length === 0 && (
        <EmptyState
          icon={Building2}
          title={t("workspaces.emptyTitle")}
          description={t("workspaces.empty")}
          action={isSuperAdmin ? newButton : undefined}
        />
      )}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {workspaces.data?.map((workspace) => (
          <li key={workspace.id}>
            <Link
              to="/w/$workspaceId"
              params={{ workspaceId: workspace.id }}
              className="flex items-center gap-3 rounded-lg border bg-card p-4 text-card-foreground transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary font-semibold text-primary-foreground">
                {Array.from(workspace.name)[0]?.toUpperCase()}
              </span>
              <span className="flex min-w-0 flex-col items-start gap-1">
                <span className="max-w-full truncate font-medium">{workspace.name}</span>
                <Badge variant="secondary">
                  {roleLabel(t, workspace.roleKey, workspace.roleName)}
                </Badge>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {isSuperAdmin && <CreateWorkspaceDialog open={creating} onOpenChange={setCreating} />}
    </main>
  );
}
