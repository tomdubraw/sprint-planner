import { type InvalidateQueryFilters, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { NOTIFICATIONS_KEY } from "@/api/queries/notifications";
import { refreshQueries } from "@/api/refresh-queries";
import { type LiveMessage, openLive } from "./live-connection";

/** Signals refresh the screen at most this often. */
const THROTTLE_MS = 500;
/** After a revocation the connection reopens no sooner than this after the previous opening attempt. */
const REOPEN_MS = 10_000;
/** Without a connection (a proxy that blocks WebSockets), the page is read again this often. */
const POLL_MS = 15_000;

/** Drag owners that currently hold the refreshes back (a refetch would make the dragged card jump). */
let pauses = 0;
const resumeListeners = new Set<() => void>();

/** While `active`, live signals wait: the refresh runs once the drag (and its move) is over. */
export function usePauseLive(active: boolean) {
  useEffect(() => {
    if (!active) return;
    pauses++;
    return () => {
      pauses--;
      for (const listener of resumeListeners) listener();
    };
  }, [active]);
}

function filtersFor(message: LiveMessage, projectId: string): InvalidateQueryFilters[] {
  // Any change may notify the user, or withdraw what the bell shows.
  const bell = { queryKey: NOTIFICATIONS_KEY };
  switch (message.type) {
    case "task":
      return [
        ...(["comments", "attachments", "activity"] as const).map((part) => ({
          queryKey: ["tasks", message.taskId, part],
        })),
        bell,
      ];
    case "workspace":
      return [
        { queryKey: ["workspaces"] },
        { queryKey: ["projects", projectId] },
        { queryKey: ["tasks"] },
        { queryKey: ["sprints"] },
        bell,
      ];
    case "project":
      return [
        { queryKey: ["projects", projectId] },
        { queryKey: ["tasks"] },
        { queryKey: ["sprints"] },
        bell,
      ];
  }
}

/**
 * Keeps the project page's queries fresh from the API's live signals (one connection per page).
 * Pass `enabled: false` while the project is unknown or gone: nothing connects.
 * Without a connection the page is refreshed on a timer instead; returns true meanwhile.
 */
export function useLiveProject(projectId: string, enabled = true) {
  const client = useQueryClient();
  const router = useRouter({ warn: false });
  const [down, setDown] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const pending = new Map<string, InvalidateQueryFilters>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastFlush = Number.NEGATIVE_INFINITY;
    let missing = false;
    let pollDue = false;
    let revoked = false;
    let startedAt = 0;
    let reopenTimer: ReturnType<typeof setTimeout> | undefined;
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    let stop: (() => void) | undefined;
    // A refetch renews the login session: a forgotten hidden tab must be left to expire.
    const blocked = () =>
      pauses > 0 || client.isMutating() > 0 || document.visibilityState === "hidden";

    function flush() {
      timer = undefined;
      // Nothing is lost: the end of the pause or of the write calls `resume`.
      if (blocked()) return;
      lastFlush = Date.now();
      const filters = [...pending.values()];
      pending.clear();
      for (const filter of filters) void refreshQueries(client, filter);
      // A read slower than the interval must finish: a poll never cancels it, unlike a signal of a change.
      if (pollDue) void client.invalidateQueries({}, { cancelRefetch: false });
      pollDue = false;
    }
    function schedule() {
      timer ??= setTimeout(flush, Math.max(0, lastFlush + THROTTLE_MS - Date.now()));
    }
    function resume() {
      if ((pending.size > 0 || pollDue) && !blocked()) schedule();
    }
    function add(...filters: InvalidateQueryFilters[]) {
      for (const filter of filters) pending.set(JSON.stringify(filter), filter);
      schedule();
    }

    function poll() {
      pollDue = true;
      schedule();
    }
    function onDown(value: boolean) {
      missing = value;
      setDown(value);
      clearInterval(pollTimer);
      if (!missing) return;
      poll();
      pollTimer = setInterval(poll, POLL_MS);
    }

    resumeListeners.add(resume);
    document.addEventListener("visibilitychange", resume);
    const unsubscribe = client.getMutationCache().subscribe(resume);
    function start() {
      startedAt = Date.now();
      stop = openLive(projectId, {
        onMessage: (message) => add(...filtersFor(message, projectId)),
        // An empty filter matches every query.
        onReconnect: () => add({}),
        onRefused: () => {
          // The polls already read the session and the project.
          if (missing) return;
          // The session may be gone: a 401 to this read brings the login page (see the router).
          add({ queryKey: ["projects", projectId] }, { queryKey: ["me"] });
        },
        onRevoked: (code) => {
          revoked = true;
          void refreshQueries(client, { queryKey: ["projects", projectId] });
          void refreshQueries(client, { queryKey: ["workspaces"] });
          void refreshQueries(client, { queryKey: NOTIFICATIONS_KEY });
          if (code !== 4401) return;
          // Without the session the route guard runs again, and leads to the login page.
          void client.resetQueries({ queryKey: ["me"] });
          void router?.invalidate();
        },
        onDown,
      });
    }
    // Once the project can be read again (signed in elsewhere, access restored), listen again.
    const unwatch = client.getQueryCache().subscribe((event) => {
      if (!revoked || event.type !== "updated" || event.action.type !== "success") return;
      const key = event.query.queryKey;
      if (key.length !== 2 || key[0] !== "projects" || key[1] !== projectId) return;
      revoked = false;
      const wait = startedAt + REOPEN_MS - Date.now();
      if (wait <= 0) start();
      else reopenTimer = setTimeout(start, wait);
    });
    start();
    return () => {
      stop?.();
      onDown(false);
      unwatch();
      clearTimeout(reopenTimer);
      unsubscribe();
      document.removeEventListener("visibilitychange", resume);
      resumeListeners.delete(resume);
      clearTimeout(timer);
    };
  }, [projectId, enabled, client, router]);
  return down;
}
