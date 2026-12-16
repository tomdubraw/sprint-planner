import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

export type CloseDestination =
  { type: "backlog" } | { type: "sprint"; sprintId: string } | { type: "new-sprint" };

const NEW_SPRINT = "new-sprint";
const BACKLOG = "backlog";

export function CloseSprintDialog({
  sprintName,
  done,
  unfinished,
  plannedSprints,
  pending,
  onConfirm,
  onCancel,
}: {
  sprintName: string;
  done: number;
  unfinished: number;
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
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("backlog.closeDialog.title", { name: sprintName })}
      className="fixed inset-0 z-10 flex items-center justify-center bg-black/30"
    >
      <div className="flex w-full max-w-md flex-col gap-3 rounded bg-white p-4 shadow">
        <h2 className="text-lg font-medium">
          {t("backlog.closeDialog.title", { name: sprintName })}
        </h2>
        {unfinished === 0 ? (
          <p className="text-sm">{t("backlog.closeDialog.confirmOnly")}</p>
        ) : (
          <>
            <p className="text-sm">{t("backlog.closeDialog.summary", { done, unfinished })}</p>
            <label htmlFor={selectId} className="flex flex-col gap-1 text-sm font-medium">
              {t("backlog.closeDialog.destination")}
              <select
                id={selectId}
                className="rounded border border-neutral-300 px-2 py-1 font-normal"
                value={choice}
                onChange={(e) => setChoice(e.target.value)}
              >
                {plannedSprints.map((sprint) => (
                  <option key={sprint.id} value={`sprint:${sprint.id}`}>
                    {sprint.name}
                  </option>
                ))}
                <option value={NEW_SPRINT}>{t("backlog.closeDialog.newSprint")}</option>
                <option value={BACKLOG}>{t("backlog.closeDialog.backlog")}</option>
              </select>
            </label>
          </>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="rounded border border-neutral-300 px-3 py-1 text-sm"
            onClick={onCancel}
          >
            {t("backlog.cancel")}
          </button>
          <button
            type="button"
            disabled={pending}
            className="rounded bg-neutral-900 px-3 py-1 text-sm text-white disabled:opacity-50"
            onClick={confirm}
          >
            {t("backlog.closeDialog.confirm")}
          </button>
        </div>
      </div>
    </div>
  );
}
