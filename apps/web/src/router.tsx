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
import { AdminPage } from "./features/admin/admin-page";
import { ApiKeysPage } from "./features/api-keys/api-keys-page";
import { AcceptInvitationPage } from "./features/auth/accept-invitation-page";
import { ForgotPasswordPage } from "./features/auth/forgot-password-page";
import { LoginPage } from "./features/auth/login-page";
import { meQuery } from "./features/auth/me";
import { ResetPasswordPage } from "./features/auth/reset-password-page";
import { BacklogPage } from "./features/backlog/backlog-page";
import { BoardPage } from "./features/board/board-page";
import { LabelsPage } from "./features/labels/labels-page";
import { MembersPage } from "./features/members/members-page";
import { MyTasksPage } from "./features/my-tasks/my-tasks-page";
import { NotificationSettingsPage } from "./features/notifications/settings-page";
import { ProjectLayout } from "./features/projects/project-layout";
import { ProjectSettingsPage } from "./features/settings/project-settings-page";
import { WorkspaceSettingsPage } from "./features/settings/workspace-settings-page";
import { AppShell } from "./features/shell/app-shell";
import { LAST_WORKSPACE_KEY } from "./features/shell/use-current-workspace";
import { workspacesQuery } from "./features/workspaces/queries";
import { WorkspaceListPage } from "./features/workspaces/workspace-list-page";
import { WorkspacePage } from "./features/workspaces/workspace-page";

export function createAppRouter(queryClient: QueryClient, history?: RouterHistory) {
  const rootRoute = createRootRoute({ component: Outlet });

  const flag = (name: string) => (search: Record<string, unknown>) =>
    search[name] === true ? { [name]: true as const } : {};

  const loginRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/login",
    validateSearch: (search: Record<string, unknown>): { reset?: true; redirect?: string } => ({
      // `undefined`, not absent: the raw value would come through.
      reset: search.reset === true || undefined,
      redirect: typeof search.redirect === "string" ? search.redirect : undefined,
    }),
    component: function LoginRoute() {
      return <LoginPage {...loginRoute.useSearch()} />;
    },
  });

  const forgotPasswordRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/forgot-password",
    validateSearch: (search: Record<string, unknown>): { email?: string; redirect?: string } => ({
      email: typeof search.email === "string" ? search.email : undefined,
      redirect: typeof search.redirect === "string" ? search.redirect : undefined,
    }),
    component: function ForgotPasswordRoute() {
      return <ForgotPasswordPage {...forgotPasswordRoute.useSearch()} />;
    },
  });

  // Public, and usable while signed in: it sits outside the auth guard.
  const resetPasswordRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/reset-password/$token",
    component: function ResetPasswordRoute() {
      const { token } = resetPasswordRoute.useParams();
      return <ResetPasswordPage key={token} token={token} />;
    },
  });

  const invitationRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/invitations/$token",
    component: function InvitationRoute() {
      const { token } = invitationRoute.useParams();
      return <AcceptInvitationPage token={token} />;
    },
  });

  // Guard: any 401 from /api/me sends the visitor to /login, which then leads back here.
  const authedRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: "authed",
    beforeLoad: async ({ location }) => {
      try {
        await queryClient.ensureQueryData(meQuery);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          // Nothing of the session that ended may stay for the next account.
          queryClient.removeQueries();
          const here = location.pathname + location.searchStr;
          throw redirect({ to: "/login", search: here === "/" ? {} : { redirect: here } });
        }
        throw error;
      }
    },
    component: function AuthedLayout() {
      return (
        <AppShell>
          <Outlet />
        </AppShell>
      );
    },
  });

  // `/` goes to the last visited workspace if it is still accessible, else to the only one;
  // otherwise it shows the list.
  const indexRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: "/",
    validateSearch: flag("create") as (s: Record<string, unknown>) => { create?: true },
    beforeLoad: async () => {
      const workspaces = await queryClient.ensureQueryData(workspacesQuery).catch(() => []);
      const last = localStorage.getItem(LAST_WORKSPACE_KEY);
      const target =
        workspaces.find((w) => w.id === last) ??
        (workspaces.length === 1 ? workspaces[0] : undefined);
      if (target) throw redirect({ to: "/w/$workspaceId", params: { workspaceId: target.id } });
    },
    component: WorkspaceListPage,
  });
  const workspacesRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: "/workspaces",
    validateSearch: flag("create") as (s: Record<string, unknown>) => { create?: true },
    component: WorkspaceListPage,
  });

  const myTasksRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: "/my-tasks",
    component: MyTasksPage,
  });

  // Linked from the digest e-mail.
  const notificationSettingsRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: "/settings/notifications",
    component: NotificationSettingsPage,
  });

  const apiKeysRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: "/settings/api-keys",
    component: ApiKeysPage,
  });

  // The console is for super-admins; anyone else goes home before any /api/admin call is made.
  const adminRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: "/admin",
    beforeLoad: async () => {
      const me = await queryClient.ensureQueryData(meQuery);
      if (!me.isSuperAdmin) throw redirect({ to: "/" });
    },
    component: AdminPage,
  });

  const workspaceRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: "/w/$workspaceId",
    validateSearch: flag("newProject") as (s: Record<string, unknown>) => { newProject?: true },
    component: function WorkspaceRoute() {
      const { workspaceId } = workspaceRoute.useParams();
      return <WorkspacePage workspaceId={workspaceId} />;
    },
  });

  const membersRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: "/w/$workspaceId/members",
    validateSearch: flag("invite") as (s: Record<string, unknown>) => { invite?: true },
    component: function MembersRoute() {
      const { workspaceId } = membersRoute.useParams();
      return <MembersPage workspaceId={workspaceId} />;
    },
  });

  const labelsRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: "/w/$workspaceId/labels",
    component: function LabelsRoute() {
      const { workspaceId } = labelsRoute.useParams();
      return <LabelsPage workspaceId={workspaceId} />;
    },
  });

  const workspaceSettingsRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: "/w/$workspaceId/settings",
    component: function WorkspaceSettingsRoute() {
      const { workspaceId } = workspaceSettingsRoute.useParams();
      return <WorkspaceSettingsPage workspaceId={workspaceId} />;
    },
  });

  const projectRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: "/p/$projectId",
    validateSearch: (
      search: Record<string, unknown>,
    ): { taskId?: string; sprintId?: string; newTask?: true } => ({
      ...(typeof search.taskId === "string" && search.taskId !== ""
        ? { taskId: search.taskId }
        : {}),
      ...(typeof search.sprintId === "string" && search.sprintId !== ""
        ? { sprintId: search.sprintId }
        : {}),
      ...(search.newTask === true ? { newTask: true as const } : {}),
    }),
    component: function ProjectRoute() {
      const { projectId } = projectRoute.useParams();
      return <ProjectLayout projectId={projectId} />;
    },
  });
  const projectIndexRoute = createRoute({
    getParentRoute: () => projectRoute,
    path: "/",
    beforeLoad: ({ params }) => {
      throw redirect({ to: "/p/$projectId/backlog", params });
    },
  });
  const backlogRoute = createRoute({
    getParentRoute: () => projectRoute,
    path: "/backlog",
    component: function BacklogRoute() {
      const { projectId } = backlogRoute.useParams();
      // Keyed: per-project local state (selection, collapsed sprints) must not leak across projects.
      return <BacklogPage key={projectId} projectId={projectId} />;
    },
  });
  const boardRoute = createRoute({
    getParentRoute: () => projectRoute,
    path: "/board",
    component: function BoardRoute() {
      const { projectId } = boardRoute.useParams();
      return <BoardPage key={projectId} projectId={projectId} />;
    },
  });
  const settingsRoute = createRoute({
    getParentRoute: () => projectRoute,
    path: "/settings",
    component: function SettingsRoute() {
      const { projectId } = settingsRoute.useParams();
      return <ProjectSettingsPage key={projectId} projectId={projectId} />;
    },
  });

  const routeTree = rootRoute.addChildren([
    loginRoute,
    forgotPasswordRoute,
    resetPasswordRoute,
    invitationRoute,
    authedRoute.addChildren([
      indexRoute,
      workspacesRoute,
      myTasksRoute,
      notificationSettingsRoute,
      apiKeysRoute,
      adminRoute,
      workspaceRoute,
      membersRoute,
      labelsRoute,
      workspaceSettingsRoute,
      projectRoute.addChildren([projectIndexRoute, backlogRoute, boardRoute, settingsRoute]),
    ]),
  ]);

  const router = createRouter({ routeTree, history });
  // A read refused with 401 means the session ended: the guard must run again, or the page would
  // keep showing what it had. Without `me`, the guard is already at work or nobody is signed in.
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "error") return;
    const { error } = event.action;
    if (!(error instanceof ApiError) || error.status !== 401) return;
    if (queryClient.getQueryData(meQuery.queryKey) === undefined) return;
    if (!router.state.matches.some((match) => match.routeId === authedRoute.id)) return;
    void queryClient.resetQueries({ queryKey: meQuery.queryKey, exact: true });
    void router.invalidate();
  });
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
