import { CopyIcon } from "@animateicons/react/lucide/copy-icon";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type RefObject, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ApiError, api } from "@/api/client";
import { type ApiKey, apiKeysError, apiKeysQuery } from "@/api/queries/api-keys";
import { refreshQueries } from "@/api/refresh-queries";
import { ErrorText, Field } from "@/components/field";
import { RelativeTime } from "@/components/relative-time";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useIconHover } from "@/lib/use-icon-hover";
import { meQuery } from "../auth/me";

const MCP_URL = `${window.location.origin}/api/mcp`;
// Two commands, each pasted alone: together, `read` could take the second line as the key.
const READ_COMMAND = "read -rs SPRINT_PLANNER_KEY && export SPRINT_PLANNER_KEY";
// Single quotes: Claude Code keeps the variable as is, and replaces it when it starts.
const ADD_COMMAND = `claude mcp add --transport http sprint-planner ${MCP_URL} --header 'Authorization: Bearer \${SPRINT_PLANNER_KEY}'`;

type NewKey = Pick<ApiKey, "id" | "name"> & { key: string };

function CopyButton({ text, label }: { text: string; label: string }) {
  const { t } = useTranslation();
  const { ref, triggerProps } = useIconHover();
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t("apiKeys.copied"));
    } catch {
      toast.error(t("apiKeys.copyError"));
    }
  }
  return (
    <Button type="button" variant="outline" aria-label={label} onClick={copy} {...triggerProps}>
      <CopyIcon ref={ref} size={16} />
      {t("apiKeys.copy")}
    </Button>
  );
}

/** A text to paste elsewhere, wrapped rather than cut on a small screen. */
function CopyBlock({ text, label }: { text: string; label: string }) {
  return (
    <div className="flex flex-col items-start gap-2 sm:flex-row">
      <code className="w-full min-w-0 flex-1 rounded-md bg-muted px-3 py-2 font-mono text-xs leading-5 [overflow-wrap:anywhere]">
        {text}
      </code>
      <CopyButton text={text} label={label} />
    </div>
  );
}

function CreatedKey({ created }: { created: NewKey }) {
  const { t } = useTranslation();
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  return (
    <div className="flex flex-col gap-1.5 border-t pt-4">
      <Label htmlFor={id}>{t("apiKeys.createdKey", { name: created.name })}</Label>
      <div className="flex items-center gap-2">
        <Input
          ref={field}
          id={id}
          readOnly
          value={created.key}
          aria-describedby={`${id}-once`}
          className="font-mono"
        />
        <CopyButton text={created.key} label={t("apiKeys.copyKey")} />
      </div>
      <p id={`${id}-once`} className="text-sm text-muted-foreground">
        {t("apiKeys.shownOnce")}
      </p>
    </div>
  );
}

function CreateKey({
  userId,
  creating,
  onCreating,
  created,
  onCreated,
}: {
  userId: string;
  creating: boolean;
  onCreating: (creating: boolean) => void;
  created: NewKey | null;
  onCreated: (created: NewKey) => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const titleId = useId();
  const [name, setName] = useState("");
  const [failed, setFailed] = useState(false);
  const trimmed = name.trim();
  // Not `useMutation`: the mutation cache would keep the key.
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (trimmed === "") return;
    onCreating(true);
    setFailed(false);
    try {
      const { data, response } = await api.POST("/api/me/api-keys", {
        params: { query: { userId } },
        body: { name: trimmed },
      });
      if (!data) throw apiKeysError(client, response.status);
      onCreated({ id: data.id, name: data.name, key: data.key });
      setName("");
      void refreshQueries(client, { queryKey: apiKeysQuery(userId).queryKey });
    } catch {
      setFailed(true);
    } finally {
      onCreating(false);
    }
  }
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4 rounded-lg border p-4">
      <h2 id={titleId} className="text-sm font-medium">
        {t("apiKeys.new")}
      </h2>
      <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <Field
            label={t("apiKeys.name")}
            value={name}
            maxLength={50}
            onChange={(event) => setName(event.target.value)}
            autoComplete="off"
          />
        </div>
        <Button type="submit" disabled={creating || trimmed === ""}>
          {t("apiKeys.create")}
        </Button>
      </form>
      {failed && <ErrorText>{t("common.error")}</ErrorText>}
      {created && <CreatedKey key={created.key} created={created} />}
    </section>
  );
}

type Action = "rotate" | "revoke";

function ConfirmDialog({
  action,
  apiKey,
  returnTo,
  onClose,
  onConfirm,
}: {
  action: Action;
  apiKey: ApiKey;
  /** Takes the focus back when the dialog closes. */
  returnTo: RefObject<HTMLElement | null>;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<"idle" | "pending" | "error">("idle");
  // Not `useMutation`: the mutation cache would keep the key of a rotation.
  async function confirm() {
    setStatus("pending");
    try {
      await onConfirm();
    } catch {
      setStatus("error");
    }
  }
  return (
    // Held open while pending: a second action would invalidate or replace the key on its way.
    <Dialog open onOpenChange={(open) => !open && status !== "pending" && onClose()}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnTo.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t(`apiKeys.${action}Title`, { name: apiKey.name })}</DialogTitle>
          <DialogDescription>
            {t(`apiKeys.${action}Description`, { start: apiKey.start })}
          </DialogDescription>
        </DialogHeader>
        {status === "error" && <ErrorText>{t("common.error")}</ErrorText>}
        <DialogFooter>
          <Button variant="outline" disabled={status === "pending"} onClick={onClose}>
            {t("apiKeys.cancel")}
          </Button>
          <Button variant="destructive" disabled={status === "pending"} onClick={confirm}>
            {t(`apiKeys.${action}`)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function KeyList({
  userId,
  creating,
  onRotated,
  onInvalid,
}: {
  userId: string;
  creating: boolean;
  onRotated: (rotated: NewKey) => void;
  /** The value shown for this key, if any, no longer works. */
  onInvalid: (keyId: string) => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const titleId = useId();
  const keys = useQuery(apiKeysQuery(userId));
  const [asked, setAsked] = useState<{ action: Action; apiKey: ApiKey } | null>(null);
  /** Keys whose rotation got no clear answer. */
  const [uncertain, setUncertain] = useState<string[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  const returnTo = useRef<HTMLElement>(null);

  async function rotate(keyId: string) {
    const answer = await api
      .POST("/api/me/api-keys/{keyId}/rotate", { params: { path: { keyId } } })
      .catch(() => null);
    const data = answer?.data;
    // A refusal changed nothing; a lost answer or a failure on the way may hide a rotation.
    if (answer && !data && answer.response.status < 500) throw new ApiError(answer.response.status);
    setUncertain((ids) => [...ids.filter((id) => id !== keyId), ...(data ? [] : [keyId])]);
    if (!data) {
      setAsked(null);
      onInvalid(keyId);
      return;
    }
    // The field of the new key takes the focus.
    returnTo.current = null;
    setAsked(null);
    onRotated({ id: data.id, name: data.name, key: data.key });
  }

  async function revoke(keyId: string) {
    const { response } = await api.DELETE("/api/me/api-keys/{keyId}", {
      params: { path: { keyId } },
    });
    // 404: already revoked from elsewhere.
    if (!response.ok && response.status !== 404) throw new ApiError(response.status);
    // The button of a revoked key is about to go.
    returnTo.current = heading.current;
    setAsked(null);
    onInvalid(keyId);
  }
  return (
    <section className="flex flex-col gap-3">
      <h2 ref={heading} id={titleId} tabIndex={-1} className="text-lg font-medium outline-none">
        {t("apiKeys.list")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("apiKeys.resetNotice")}</p>
      {keys.isPending && <p className="text-sm text-muted-foreground">{t("common.loading")}</p>}
      {keys.isError && <ErrorText>{t("common.error")}</ErrorText>}
      {keys.data?.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("apiKeys.empty")}</p>
      )}
      {keys.data && keys.data.length > 0 && (
        <ul aria-labelledby={titleId} className="rounded-lg border">
          {keys.data.map((apiKey) => (
            <li
              key={apiKey.id}
              className="flex items-center gap-3 border-t px-3 py-2 first:border-t-0"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm font-medium [overflow-wrap:anywhere]">{apiKey.name}</span>
                {uncertain.includes(apiKey.id) && <ErrorText>{t("apiKeys.rotateError")}</ErrorText>}
                <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  <span className="font-mono">{apiKey.start}…</span>
                  <span>
                    {t("apiKeys.createdAt")} <RelativeTime iso={apiKey.createdAt} />
                  </span>
                  <span>
                    {apiKey.lastUsedAt ? (
                      <>
                        {t("apiKeys.lastUsedAt")} <RelativeTime iso={apiKey.lastUsedAt} />
                      </>
                    ) : (
                      t("apiKeys.neverUsed")
                    )}
                  </span>
                </span>
              </div>
              <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
                {(["rotate", "revoke"] as const).map((action) => (
                  <Button
                    key={action}
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={creating}
                    aria-label={t(`apiKeys.${action}For`, { name: apiKey.name })}
                    onClick={(event) => {
                      returnTo.current = event.currentTarget;
                      setAsked({ action, apiKey });
                    }}
                  >
                    {t(`apiKeys.${action}`)}
                  </Button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
      {asked && (
        <ConfirmDialog
          {...asked}
          returnTo={returnTo}
          onClose={() => setAsked(null)}
          onConfirm={async () => {
            try {
              await { rotate, revoke }[asked.action](asked.apiKey.id);
            } finally {
              void refreshQueries(client, { queryKey: apiKeysQuery(userId).queryKey });
            }
          }}
        />
      )}
    </section>
  );
}

function Connect() {
  const { t } = useTranslation();
  return (
    <>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">{t("apiKeys.claude.title")}</h2>
        <p className="text-sm">{t("apiKeys.claude.read")}</p>
        <CopyBlock text={READ_COMMAND} label={t("apiKeys.claude.copyRead")} />
        <p className="text-sm">{t("apiKeys.claude.add")}</p>
        <CopyBlock text={ADD_COMMAND} label={t("apiKeys.claude.copyAdd")} />
        <p className="text-sm text-muted-foreground">{t("apiKeys.claude.variable")}</p>
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">{t("apiKeys.others.title")}</h2>
        <p className="text-sm">{t("apiKeys.others.address")}</p>
        <CopyBlock text={MCP_URL} label={t("apiKeys.others.copyAddress")} />
        <p className="text-sm text-muted-foreground">{t("apiKeys.others.header")}</p>
        {/* In a new tab: leaving the page would lose a key just created. */}
        <a
          href="/api/openapi.json"
          target="_blank"
          rel="noreferrer"
          className="self-start text-sm text-primary underline underline-offset-4"
        >
          {t("apiKeys.others.openapi")}
        </a>
      </section>
    </>
  );
}

function Content({ userId }: { userId: string }) {
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<NewKey | null>(null);
  return (
    <>
      <CreateKey
        userId={userId}
        creating={creating}
        onCreating={setCreating}
        created={created}
        onCreated={setCreated}
      />
      <KeyList
        userId={userId}
        creating={creating}
        onRotated={setCreated}
        onInvalid={(keyId) => setCreated((current) => (current?.id === keyId ? null : current))}
      />
      <Connect />
    </>
  );
}

/** The personal API keys of the account, and how to connect a client with one. */
export function ApiKeysPage() {
  const { t } = useTranslation();
  const me = useQuery(meQuery).data;
  return (
    <main className="mx-auto flex w-full min-w-0 max-w-3xl flex-col gap-8 px-4 py-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{t("apiKeys.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("apiKeys.intro")}</p>
      </div>
      {/* Keyed: an account signed in from another tab must not see the key of the previous one. */}
      {me && <Content key={me.id} userId={me.id} />}
    </main>
  );
}
