import { useTranslation } from "react-i18next";
import { ErrorText, Field } from "../../components/field";
import { SprintDateField } from "./sprint-date-field";

export type SprintForm = { name: string; goal: string; startDate: string; endDate: string };

export function datesReversed(form: SprintForm) {
  return form.startDate !== "" && form.endDate !== "" && form.endDate < form.startDate;
}

/** Name, goal and dates, shared by the start and edit dialogs. */
export function SprintFields({
  form,
  onChange,
}: {
  form: SprintForm;
  onChange: (form: SprintForm) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Field
        label={t("backlog.startDialog.name")}
        value={form.name}
        onChange={(e) => onChange({ ...form, name: e.target.value })}
      />
      <Field
        label={t("backlog.startDialog.goal")}
        value={form.goal}
        onChange={(e) => onChange({ ...form, goal: e.target.value })}
      />
      <div className="grid grid-cols-2 gap-3">
        <SprintDateField
          label={t("backlog.startDialog.startDate")}
          value={form.startDate}
          onChange={(startDate) => onChange({ ...form, startDate })}
        />
        <SprintDateField
          label={t("backlog.startDialog.endDate")}
          value={form.endDate}
          onChange={(endDate) => onChange({ ...form, endDate })}
        />
      </div>
      {datesReversed(form) && <ErrorText>{t("backlog.startDialog.invalidDates")}</ErrorText>}
    </>
  );
}
