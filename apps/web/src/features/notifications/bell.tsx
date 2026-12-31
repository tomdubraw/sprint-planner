import { BellIcon } from "@animateicons/react/lucide/bell-icon";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  notificationCountQuery,
  notificationListQuery,
  useMarkRead,
} from "@/api/queries/notifications";
import { ErrorText } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useIconHover } from "@/lib/use-icon-hover";
import { NotificationRow } from "./notification-item";

/** Mounted only while the panel is open: the list is not read otherwise. */
function NotificationPanel({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const list = useInfiniteQuery(notificationListQuery);
  // The count, not the rows: what is unread may be on a page not loaded yet.
  const count = useQuery(notificationCountQuery).data ?? 0;
  const markRead = useMarkRead();
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const newest = items[0];

  return (
    <>
      <div className="flex min-h-11 items-center justify-between gap-2 border-b px-4 py-1.5">
        <h2 className="text-sm font-medium">{t("notifications.title")}</h2>
        {newest && count > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={markRead.isPending}
            onClick={() =>
              markRead.mutate(
                { upTo: newest.id },
                { onError: () => toast.error(t("notifications.markError")) },
              )
            }
          >
            {t("notifications.markAll")}
          </Button>
        )}
      </div>
      <div className="flex max-h-[min(28rem,60svh)] flex-col gap-1 overflow-y-auto p-2">
        {list.isPending && (
          <p className="px-2 py-4 text-sm text-muted-foreground">{t("common.loading")}</p>
        )}
        {list.data && items.length === 0 && (
          <p className="px-2 py-4 text-sm text-muted-foreground">{t("notifications.empty")}</p>
        )}
        {items.length > 0 && (
          <ul className="flex flex-col gap-1">
            {items.map((item) => (
              <NotificationRow
                key={item.id}
                item={item}
                onOpen={() => {
                  if (!item.read) markRead.mutate({ id: item.id });
                  onClose();
                }}
              />
            ))}
          </ul>
        )}
        {(list.isLoadingError || list.isFetchNextPageError) && (
          <ErrorText>{t("common.error")}</ErrorText>
        )}
        {list.hasNextPage && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="self-center"
            // Loading a page would cancel a refresh on its way, and lose what it brings. The option
            // covers a click that comes before the button is disabled.
            disabled={list.isFetching}
            onClick={() => void list.fetchNextPage({ cancelRefetch: false })}
          >
            {t("notifications.more")}
          </Button>
        )}
      </div>
      <div className="border-t p-2">
        <Button asChild variant="ghost" size="sm">
          <Link to="/settings/notifications" onClick={onClose}>
            {t("notifications.preferences")}
          </Link>
        </Button>
      </div>
    </>
  );
}

/** Notifications of every workspace, in the top bar and in the task panel that covers it. */
export function Bell() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  // Read once for both bells: the one of the task panel shows what the top bar keeps fresh.
  const count = useQuery({ ...notificationCountQuery, refetchOnMount: false }).data ?? 0;
  const { ref, triggerProps } = useIconHover();
  const label =
    count > 99
      ? t("notifications.bellMany")
      : count > 0
        ? t("notifications.bellUnread", { count })
        : t("notifications.bell");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative size-8"
          aria-label={label}
          {...triggerProps}
        >
          <BellIcon ref={ref} size={16} />
          {count > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-medium text-primary-foreground">
              {count > 99 ? "99+" : count}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={8}
        aria-label={t("notifications.title")}
        className="w-[min(24rem,calc(100vw-1rem))] p-0"
      >
        <NotificationPanel onClose={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
