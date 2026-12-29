import {
  type QueryClient,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ApiError, api } from "@/api/client";
import {
  type NotificationSettings,
  type NotificationSettingsBody,
  notificationSettingsQuery,
} from "@/api/queries/notifications";
import { ErrorText } from "@/components/field";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

type Change = (settings: NotificationSettings) => NotificationSettings;

const SAVE_KEY = ["save-notification-settings"];
const { queryKey } = notificationSettingsQuery;
const typesOf = (settings: NotificationSettings) =>
  Object.keys(settings.types) as NotificationSettingsBody["mutedTypes"];

async function save(client: QueryClient, change: Change) {
  // Read when its turn comes: the save before this one has updated it, or failed.
  const current = client.getQueryData(queryKey);
  if (!current) throw new Error("notification settings are gone");
  const next = change(current);
  const { data, response } = await api.PUT("/api/me/notification-settings", {
    body: {
      email: next.email,
      mutedTypes: typesOf(next).filter((type) => !next.types[type]),
      mutedWorkspaces: next.workspaces.filter((w) => !w.enabled).map((w) => w.id),
    },
  });
  if (!data) throw new ApiError(response.status);
  return data;
}

function Switch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      <Label htmlFor={id} className="leading-snug">
        {label}
      </Label>
    </div>
  );
}

export function NotificationSettingsPage() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const saved = useQuery(notificationSettingsQuery);
  const { mutate } = useMutation({
    mutationKey: SAVE_KEY,
    // Each save sends every setting: one at a time, or the last to arrive would undo the others.
    scope: { id: "notification-settings" },
    mutationFn: (change: Change) => save(client, change),
    onSuccess: async (settings) => {
      // A read started before this save would put the previous settings back.
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, settings);
    },
    onError: () => {
      toast.error(t("notifications.settings.saveError"));
      // A workspace left meanwhile makes the save fail: read the list again.
      void client.invalidateQueries({ queryKey });
    },
  });
  // What is saved, then the changes on their way: one that fails disappears by itself.
  const pending = useMutationState({
    filters: { mutationKey: SAVE_KEY, status: "pending" },
    select: (mutation) => mutation.state.variables as Change,
  });
  const settings = saved.data && pending.reduce((current, change) => change(current), saved.data);

  return (
    <main className="mx-auto flex w-full min-w-0 max-w-2xl flex-col gap-6 px-4 py-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{t("notifications.preferences")}</h1>
        <p className="text-sm text-muted-foreground">{t("notifications.settings.intro")}</p>
      </div>
      {saved.isPending && <p className="text-sm text-muted-foreground">{t("common.loading")}</p>}
      {saved.isLoadingError && <ErrorText>{t("common.error")}</ErrorText>}
      {settings && (
        <>
          <Switch
            label={t("notifications.settings.email")}
            checked={settings.email}
            onChange={(email) => mutate((s) => ({ ...s, email }))}
          />
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-3 text-sm font-medium">
              {t("notifications.settings.events")}
            </legend>
            {typesOf(settings).map((type) => (
              <Switch
                key={type}
                label={t(`notifications.settings.types.${type}`)}
                checked={settings.types[type]}
                onChange={(on) => mutate((s) => ({ ...s, types: { ...s.types, [type]: on } }))}
              />
            ))}
          </fieldset>
          {settings.workspaces.length > 0 && (
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-3 text-sm font-medium">
                {t("notifications.settings.workspaces")}
              </legend>
              {settings.workspaces.map(({ id, name, enabled }) => (
                <Switch
                  key={id}
                  label={name}
                  checked={enabled}
                  onChange={(on) =>
                    mutate((s) => ({
                      ...s,
                      workspaces: s.workspaces.map((w) =>
                        w.id === id ? { ...w, enabled: on } : w,
                      ),
                    }))
                  }
                />
              ))}
            </fieldset>
          )}
        </>
      )}
    </main>
  );
}
