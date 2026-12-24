import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { useApplyProfileLanguage } from "../auth/use-profile-language";
import { CommandPalette } from "../command/command-palette";
import { CommandPaletteProvider } from "../command/use-command-palette";
import { workspacesQuery } from "../workspaces/queries";
import { AppSidebar } from "./app-sidebar";
import { TopBar } from "./top-bar";
import { LAST_WORKSPACE_KEY, useCurrentWorkspaceId } from "./use-current-workspace";

export const SIDEBAR_STORAGE_KEY = "sp.sidebar";
const DESKTOP = "(min-width: 768px)";

const isDesktop = () => window.matchMedia(DESKTOP).matches;

// Small screens always start with the sidebar hidden; the stored choice is a desktop preference.
function initialSidebarOpen(): boolean {
  if (!isDesktop()) return false;
  return localStorage.getItem(SIDEBAR_STORAGE_KEY) !== "closed";
}

function Shell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(initialSidebarOpen);
  const workspaceId = useCurrentWorkspaceId();
  const workspaces = useQuery(workspacesQuery);
  useApplyProfileLanguage();

  // Remember the last workspace visited, if the user still has access to it.
  useEffect(() => {
    if (workspaceId && workspaces.data?.some((w) => w.id === workspaceId))
      localStorage.setItem(LAST_WORKSPACE_KEY, workspaceId);
  }, [workspaceId, workspaces.data]);

  const toggle = () => {
    const next = !open;
    if (isDesktop()) localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "open" : "closed");
    setOpen(next);
  };
  // On a small screen the sidebar is an overlay: leaving it open after a navigation would hide the page.
  const closeOnSmallScreen = useCallback(() => {
    if (!isDesktop()) setOpen(false);
  }, []);

  // Escape closes the overlay on small screens.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      // A Radix menu already handled (and prevented) this Escape: leave the sidebar open.
      if (event.key === "Escape" && !event.defaultPrevented) closeOnSmallScreen();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, closeOnSmallScreen]);

  return (
    <div className="flex h-svh overflow-hidden bg-background text-foreground">
      {open && (
        <>
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            onClick={closeOnSmallScreen}
            className="fixed inset-0 z-30 bg-black/50 md:hidden"
          />
          <div className="fixed inset-y-0 left-0 z-40 md:static md:z-auto">
            <AppSidebar workspaceId={workspaceId} onNavigate={closeOnSmallScreen} />
          </div>
        </>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onToggleSidebar={toggle} />
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <CommandPaletteProvider>
      <Shell>{children}</Shell>
      <CommandPalette />
    </CommandPaletteProvider>
  );
}
