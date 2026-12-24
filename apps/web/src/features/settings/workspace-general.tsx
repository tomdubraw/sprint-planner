import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ErrorText, Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ApiError, api } from "../../api/client";
import { membersQuery } from "../../api/queries/members";
import { isStaleDataError } from "../../api/queries/roles";
import { LAST_WORKSPACE_KEY } from "../shell/use-current-workspace";
import { workspacesQuery } from "../workspaces/queries";

function RenameForm({ workspaceId, name }: { workspaceId: string; name: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [value, setValue] = useState(name);
  const trimmed = value.trim();
  const rename = useMutation({
    mutationFn: async () => {
      const { response } = await api.PATCH("/api/workspaces/{workspaceId}", {
        params: { path: { workspaceId } },
        body: { name: trimmed },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      toast.success(t("workspaceSettings.general.saved"));
      await client.invalidateQueries({ queryKey: workspacesQuery.queryKey });
    },
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    if (trimmed !== "") rename.mutate();
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <div className="min-w-0 flex-1">
        <Field
          label={t("workspaceSettings.general.name")}
          value={value}
          maxLength={100}
          onChange={(event) => setValue(event.target.value)}
          autoComplete="off"
        />
      </div>
      <Button type="submit" disabled={rename.isPending || trimmed === "" || trimmed === name}>
        {t("workspaceSettings.general.save")}
      </Button>
      {rename.isError && <ErrorText>{t("common.error")}</ErrorText>}
    </form>
  );
}

function TransferOwnership({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const memberId = useId();
  const members = useQuery(membersQuery(workspaceId));
  const [chosen, setChosen] = useState("");
  const [confirming, setConfirming] = useState(false);
  // The owner already has the workspace, and a disabled account cannot take it.
  const candidates = (members.data ?? []).filter((m) => m.roleKey !== "owner" && !m.disabled);
  const target = candidates.find((m) => m.userId === chosen);
  const transfer = useMutation({
    mutationFn: async (userId: string) => {
      const { response } = await api.POST("/api/workspaces/{workspaceId}/transfer-ownership", {
        params: { path: { workspaceId } },
        body: { userId },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      toast.success(t("workspaceSettings.general.transfer.done"));
      setConfirming(false);
      setChosen("");
      // Roles of the two people changed: rights, member list, role counts and the workspace list.
      await client.invalidateQueries({ queryKey: ["workspaces"] });
    },
    // The chosen person may have left meanwhile: reload the list of candidates.
    onError: async (error) => {
      if (isStaleDataError(error)) {
        await client.invalidateQueries({ queryKey: membersQuery(workspaceId).queryKey });
      }
    },
  });
  return (
    <section aria-labelledby="transfer-title" className="flex flex-col gap-3">
      <h3 id="transfer-title" className="text-base font-medium">
        {t("workspaceSettings.general.transfer.title")}
      </h3>
      <p className="text-sm text-muted-foreground">
        {t("workspaceSettings.general.transfer.description")}
      </p>
      {members.data && candidates.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("workspaceSettings.general.transfer.none")}
        </p>
      ) : (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Label htmlFor={memberId}>{t("workspaceSettings.general.transfer.member")}</Label>
            <Select value={chosen} onValueChange={setChosen}>
              <SelectTrigger
                id={memberId}
                aria-label={t("workspaceSettings.general.transfer.member")}
                className="w-full"
              >
                <SelectValue placeholder={t("workspaceSettings.general.transfer.choose")} />
              </SelectTrigger>
              <SelectContent>
                {candidates.map((m) => (
                  <SelectItem key={m.userId} value={m.userId}>
                    {m.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={!target}
            onClick={() => setConfirming(true)}
          >
            {t("workspaceSettings.general.transfer.button")}
          </Button>
        </div>
      )}
      {confirming && target && (
        <Dialog open onOpenChange={(open) => !open && setConfirming(false)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {t("workspaceSettings.general.transfer.confirmTitle", { name: target.name })}
              </DialogTitle>
              <DialogDescription>
                {t("workspaceSettings.general.transfer.confirmDescription", { name: target.name })}
              </DialogDescription>
            </DialogHeader>
            {transfer.isError && <ErrorText>{t("common.error")}</ErrorText>}
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirming(false)}>
                {t("workspaceSettings.general.transfer.cancel")}
              </Button>
              <Button disabled={transfer.isPending} onClick={() => transfer.mutate(target.userId)}>
                {t("workspaceSettings.general.transfer.confirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}

function DeleteWorkspace({ workspaceId, name }: { workspaceId: string; name: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [typed, setTyped] = useState("");
  const remove = useMutation({
    mutationFn: async () => {
      const { response } = await api.DELETE("/api/workspaces/{workspaceId}", {
        params: { path: { workspaceId } },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      toast.success(t("workspaceSettings.general.delete.done"));
      if (localStorage.getItem(LAST_WORKSPACE_KEY) === workspaceId) {
        localStorage.removeItem(LAST_WORKSPACE_KEY);
      }
      await navigate({ to: "/workspaces" });
      client.removeQueries({ queryKey: ["workspaces", workspaceId] });
      await client.invalidateQueries({ queryKey: workspacesQuery.queryKey });
    },
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    if (typed === name) remove.mutate();
  }
  return (
    <section aria-labelledby="delete-title" className="flex flex-col gap-3">
      <h3 id="delete-title" className="text-base font-medium text-destructive">
        {t("workspaceSettings.general.delete.title")}
      </h3>
      <p className="text-sm text-muted-foreground">
        {t("workspaceSettings.general.delete.description")}
      </p>
      <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <Field
            label={t("workspaceSettings.general.delete.confirmLabel", { name })}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            autoComplete="off"
          />
        </div>
        <Button type="submit" variant="destructive" disabled={typed !== name || remove.isPending}>
          {t("workspaceSettings.general.delete.button")}
        </Button>
      </form>
      {remove.isError && <ErrorText>{t("common.error")}</ErrorText>}
    </section>
  );
}

/** Name, ownership transfer and deletion; the last two are the owner's. */
export function WorkspaceGeneral({ workspaceId, owner }: { workspaceId: string; owner: boolean }) {
  const { t } = useTranslation();
  const workspaces = useQuery(workspacesQuery);
  const workspace = workspaces.data?.find((w) => w.id === workspaceId);
  return (
    <section aria-labelledby="general-title" className="flex flex-col gap-6">
      <h2 id="general-title" className="text-lg font-medium">
        {t("workspaceSettings.general.title")}
      </h2>
      {workspace && (
        <RenameForm key={workspace.name} workspaceId={workspaceId} name={workspace.name} />
      )}
      {owner && <TransferOwnership workspaceId={workspaceId} />}
      {owner && workspace && <DeleteWorkspace workspaceId={workspaceId} name={workspace.name} />}
    </section>
  );
}
