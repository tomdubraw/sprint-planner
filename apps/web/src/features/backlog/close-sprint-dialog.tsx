import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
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

export type CloseDestination =
  { type: "backlog" } | { type: "sprint"; sprintId: string } | { type: "new-sprint" };

const NEW_SPRINT = "new-sprint";
const BACKLOG = "backlog";

export function CloseSprintDialog({
  sprintName,
  done,
  unfinished,
  openSubtasks,
  plannedSprints,
  pending,
  onConfirm,
  onCancel,
}: {
  sprintName: string;
  done: number;
  unfinished: number;
  /** Done parents counted unfinished (so carried over) because of their open subtasks. */
  openSubtasks: { key: string; open: number }[];
  /** Other planned sprints, next one first. */
  plannedSprints: { id: string; name: string }[];
  pending: boolean;
  onConfirm: (destination: CloseDestination) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const selectId = useId();
  const [choice, setChoice] = useState(
    plannedSprints[0] ? `sprint:${plannedSprints[0].id}` : NEW_SPRINT,
  );

  function confirm() {
    if (unfinished === 0 || choice === BACKLOG) onConfirm({ type: "backlog" });
    else if (choice === NEW_SPRINT) onConfirm({ type: "new-sprint" });
    else onConfirm({ type: "sprint", sprintId: choice.slice("sprint:".length) });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t("backlog.closeDialog.title", { name: sprintName })}</DialogTitle>
        </DialogHeader>
        {unfinished === 0 ? (
          <p className="text-sm">{t("backlog.closeDialog.confirmOnly")}</p>
        ) : (
          <>
            <p className="text-sm">{t("backlog.closeDialog.summary", { done, unfinished })}</p>
            {openSubtasks.length > 0 && (
              <ul className="list-disc pl-5 text-sm text-muted-foreground">
                {openSubtasks.map(({ key, open }) => (
                  <li key={key}>{t("backlog.closeDialog.openSubtasks", { key, count: open })}</li>
                ))}
              </ul>
            )}
            <div className="grid gap-1.5">
              <Label htmlFor={selectId}>{t("backlog.closeDialog.destination")}</Label>
              <Select value={choice} onValueChange={setChoice}>
                <SelectTrigger id={selectId} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {plannedSprints.map((sprint) => (
                    <SelectItem key={sprint.id} value={`sprint:${sprint.id}`}>
                      {sprint.name}
                    </SelectItem>
                  ))}
                  <SelectItem value={NEW_SPRINT}>{t("backlog.closeDialog.newSprint")}</SelectItem>
                  <SelectItem value={BACKLOG}>{t("backlog.closeDialog.backlog")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            {t("backlog.cancel")}
          </Button>
          <Button type="button" disabled={pending} onClick={confirm}>
            {t("backlog.closeDialog.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
