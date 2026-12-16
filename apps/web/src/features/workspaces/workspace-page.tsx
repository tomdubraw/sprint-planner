import { useQuery } from "@tanstack/react-query";
import { workspacesQuery } from "./queries";

// Placeholder until the workspace views land.
export function WorkspacePage({ workspaceId }: { workspaceId: string }) {
  const workspaces = useQuery(workspacesQuery);
  const workspace = workspaces.data?.find((w) => w.id === workspaceId);
  return (
    <main className="mx-auto max-w-2xl px-4 py-8">
      <h1 className="text-2xl font-semibold">{workspace?.name}</h1>
    </main>
  );
}
