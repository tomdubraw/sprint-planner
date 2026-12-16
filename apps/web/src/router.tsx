import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  type RouterHistory,
  redirect,
} from "@tanstack/react-router";
import { ApiError } from "./api/client";
import { AcceptInvitationPage } from "./features/auth/accept-invitation-page";
import { AppHeader } from "./features/auth/app-header";
import { LoginPage } from "./features/auth/login-page";
import { meQuery } from "./features/auth/me";
import { WorkspaceListPage } from "./features/workspaces/workspace-list-page";
import { WorkspacePage } from "./features/workspaces/workspace-page";

export function createAppRouter(queryClient: QueryClient, history?: RouterHistory) {
  const rootRoute = createRootRoute({ component: Outlet });

  const loginRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/login",
    component: LoginPage,
  });

  const invitationRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/invitations/$token",
    component: function InvitationRoute() {
      const { token } = invitationRoute.useParams();
      return <AcceptInvitationPage token={token} />;
    },
  });

  // Guard: any 401 from /api/me sends the visitor to /login.
  const authedRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: "authed",
    beforeLoad: async () => {
      try {
        await queryClient.ensureQueryData(meQuery);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) throw redirect({ to: "/login" });
        throw error;
      }
    },
    component: function AuthedLayout() {
      return (
        <>
          <AppHeader />
          <Outlet />
        </>
      );
    },
  });

  const indexRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: "/",
    component: WorkspaceListPage,
  });

  const workspaceRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: "/w/$workspaceId",
    component: function WorkspaceRoute() {
      const { workspaceId } = workspaceRoute.useParams();
      return <WorkspacePage workspaceId={workspaceId} />;
    },
  });

  const routeTree = rootRoute.addChildren([
    loginRoute,
    invitationRoute,
    authedRoute.addChildren([indexRoute, workspaceRoute]),
  ]);

  return createRouter({ routeTree, history });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
