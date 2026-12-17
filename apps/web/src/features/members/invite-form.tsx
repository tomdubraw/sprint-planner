import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type RefObject, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { ApiError, api } from "../../api/client";
import { invitationsQuery } from "../../api/queries/members";
import { ErrorText, Field } from "../../components/field";
import { AccessPicker, type AccessValue } from "./access-picker";
import { ASSIGNABLE_ROLES, RoleSelect } from "./role-select";

export function InviteDialog({
  workspaceId,
  projects,
  limited,
  open,
  onOpenChange,
  returnFocusRef,
}: {
  workspaceId: string;
  projects: { id: string; name: string }[];
  limited: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const roleId = useId();
  const returnFocus = (event: Event) => {
    event.preventDefault();
    returnFocusRef?.current?.focus();
  };
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [roleKey, setRoleKey] = useState<string>(ASSIGNABLE_ROLES[2]);
  const [chosen, setChosen] = useState<AccessValue>("all");
  // A limited actor never invites to "all projects": it starts from an empty selection.
  const access: AccessValue = limited && chosen === "all" ? [] : chosen;
  const invite = useMutation({
    mutationFn: async () => {
      const { response } = await api.POST("/api/workspaces/{workspaceId}/invitations", {
        params: { path: { workspaceId } },
        body: { email, roleKey, projectIds: access === "all" ? null : access },
      });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: async () => {
      toast.success(t("members.toast.invited", { email }));
      setEmail("");
      setChosen("all");
      onOpenChange(false);
      await queryClient.invalidateQueries({ queryKey: invitationsQuery(workspaceId).queryKey });
    },
  });

  function errorMessage(error: unknown): string {
    if (error instanceof ApiError && error.status === 409) return t("members.invite.alreadyMember");
    if (error instanceof ApiError && error.status === 403) return t("members.forbiddenAccess");
    return t("common.error");
  }

  function close(next: boolean) {
    if (!next) invite.reset();
    onOpenChange(next);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    invite.mutate();
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent aria-describedby={undefined} onCloseAutoFocus={returnFocus}>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{t("members.invite.title")}</DialogTitle>
          </DialogHeader>
          <Field
            label={t("members.invite.email")}
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={roleId}>{t("members.invite.role")}</Label>
            <RoleSelect
              id={roleId}
              label={t("members.invite.role")}
              value={roleKey}
              onChange={setRoleKey}
              className="w-full"
            />
          </div>
          <AccessPicker
            value={access}
            onChange={setChosen}
            projects={projects}
            allowAll={!limited}
          />
          {invite.isError && <ErrorText>{errorMessage(invite.error)}</ErrorText>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t("members.cancel")}
            </Button>
            <Button type="submit" disabled={invite.isPending}>
              {t("members.invite.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
