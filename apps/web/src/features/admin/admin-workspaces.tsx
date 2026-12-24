import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Plus, Settings } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { adminWorkspacesQuery } from "@/api/queries/admin";
import { ErrorText } from "@/components/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { normalizeText } from "@/lib/normalize-text";
import { CreateWorkspaceDialog } from "../workspaces/workspace-list-page";
import { formatCreated } from "./format";

export function AdminWorkspaces() {
  const { t, i18n } = useTranslation();
  const workspaces = useQuery(adminWorkspacesQuery);
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const needle = normalizeText(search.trim());
  const rows = (workspaces.data ?? []).filter((w) => normalizeText(w.name).includes(needle));

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          aria-label={t("admin.workspaces.search")}
          placeholder={t("admin.workspaces.search")}
          className="min-w-0 flex-1 sm:max-w-xs"
        />
        <Button type="button" size="sm" className="ml-auto" onClick={() => setCreating(true)}>
          <Plus />
          {t("workspaces.new")}
        </Button>
      </div>
      {workspaces.isPending && (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      )}
      {workspaces.isError && <ErrorText>{t("common.error")}</ErrorText>}
      {workspaces.data && (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("admin.workspaces.name")}</TableHead>
                <TableHead>{t("admin.workspaces.owner")}</TableHead>
                <TableHead className="text-right">{t("admin.workspaces.members")}</TableHead>
                <TableHead className="text-right">{t("admin.workspaces.projects")}</TableHead>
                <TableHead>{t("admin.workspaces.createdAt")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("admin.users.actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-6 text-center text-muted-foreground">
                    {t("admin.workspaces.empty")}
                  </TableCell>
                </TableRow>
              )}
              {rows.map((workspace) => (
                <TableRow key={workspace.id}>
                  <TableCell className="font-medium">
                    <Link
                      to="/w/$workspaceId"
                      params={{ workspaceId: workspace.id }}
                      className="hover:underline"
                    >
                      {workspace.name}
                    </Link>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    {workspace.owner ? (
                      <div className="flex flex-col">
                        <span>{workspace.owner.name}</span>
                        <span className="text-xs text-muted-foreground">
                          {workspace.owner.email}
                        </span>
                        {workspace.owner.disabled && (
                          <span className="mt-1 flex flex-wrap items-center gap-2">
                            <Badge variant="destructive">
                              {t("admin.workspaces.ownerDisabled")}
                            </Badge>
                            <Link
                              to="/w/$workspaceId/settings"
                              params={{ workspaceId: workspace.id }}
                              className="text-xs underline"
                            >
                              {t("admin.workspaces.transfer")}
                            </Link>
                          </span>
                        )}
                      </div>
                    ) : workspace.pendingOwnerEmail ? (
                      <div className="flex flex-col">
                        <span className="text-muted-foreground">
                          {t("admin.workspaces.pendingOwner")}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {workspace.pendingOwnerEmail}
                        </span>
                      </div>
                    ) : (
                      <span className="flex flex-wrap items-center gap-2">
                        <Badge variant="destructive">{t("admin.workspaces.noOwner")}</Badge>
                        <Link
                          to="/w/$workspaceId/settings"
                          params={{ workspaceId: workspace.id }}
                          className="text-xs underline"
                        >
                          {t("admin.workspaces.transfer")}
                        </Link>
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{workspace.memberCount}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {workspace.projectCount}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {formatCreated(workspace.createdAt, i18n.language)}
                  </TableCell>
                  <TableCell className="w-10 text-right">
                    <Button variant="ghost" size="icon" className="size-8" asChild>
                      <Link
                        to="/w/$workspaceId/settings"
                        params={{ workspaceId: workspace.id }}
                        aria-label={t("admin.workspaces.settings", { name: workspace.name })}
                      >
                        <Settings size={16} />
                      </Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <CreateWorkspaceDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}
