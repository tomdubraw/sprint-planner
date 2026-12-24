import {
  covers,
  GRANTABLE,
  type Grants,
  type Permission,
  SCOPABLE,
  type Scope,
} from "@sp/permissions";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** Rights as the editor edits them: a permission is absent (not granted) or held at a scope. */
export type GrantDraft = Partial<Record<Permission, Scope>>;

/** Display order of the subjects; `role.manage` sits with the workspace. */
const GROUPS = ["workspace", "member", "project", "sprint", "task", "comment", "label"] as const;
const groupOf = (permission: Permission) => {
  const subject = permission.split(".")[0] as string;
  return subject === "role" ? "workspace" : subject;
};

/** The grantable rights by subject, in catalog order. */
export const PERMISSION_GROUPS: readonly { group: string; permissions: Permission[] }[] =
  GROUPS.map((group) => ({
    group,
    permissions: GRANTABLE.filter((permission) => groupOf(permission) === group),
  }));

/** Drops what the actor could not grant itself, so a copied role never asks for more than the ceiling. */
export function clampGrants(actor: Grants, grants: Grants): GrantDraft {
  const draft: GrantDraft = {};
  for (const permission of GRANTABLE) {
    const wanted = grants[permission];
    if (wanted === undefined) continue;
    if (covers(actor, { [permission]: wanted })) draft[permission] = wanted;
    else if (wanted === "all" && SCOPABLE.has(permission) && covers(actor, { [permission]: "own" }))
      draft[permission] = "own";
  }
  return draft;
}

const SCOPES = ["none", "own", "all"] as const;

function SimplePermission({
  permission,
  checked,
  disabled,
  held,
  onChange,
}: {
  permission: Permission;
  checked: boolean;
  disabled: boolean;
  held: boolean;
  onChange: (scope: Scope | undefined) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const note = `${id}-note`;
  const help = t(`roles.permissionHelp.${permission}`, { defaultValue: "" });
  return (
    <div className="flex items-start gap-3">
      <Checkbox
        id={id}
        checked={checked}
        // A right already set stays unsettable; one the actor lacks cannot be granted again.
        disabled={disabled || (!held && !checked)}
        aria-describedby={!held ? note : undefined}
        onCheckedChange={(value) => onChange(value === true ? "all" : undefined)}
        className="mt-0.5"
      />
      <div className="flex min-w-0 flex-col gap-0.5">
        <Label htmlFor={id} className="leading-snug">
          {t(`roles.permissions.${permission}`)}
        </Label>
        {help && <p className="text-xs text-muted-foreground">{help}</p>}
        {!held && (
          <p id={note} className="text-xs text-muted-foreground">
            {t("roles.form.notHeld")}
          </p>
        )}
      </div>
    </div>
  );
}

function ScopedPermission({
  permission,
  value,
  actor,
  disabled,
  held,
  onChange,
}: {
  permission: Permission;
  value: Scope | undefined;
  actor: Grants;
  disabled: boolean;
  held: boolean;
  onChange: (scope: Scope | undefined) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const note = `${id}-note`;
  const help = t(`roles.permissionHelp.${permission}`, { defaultValue: "" });
  return (
    <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span id={id} className="text-sm leading-snug font-medium">
          {t(`roles.permissions.${permission}`)}
        </span>
        {help && <p className="text-xs text-muted-foreground">{help}</p>}
        {!held && (
          <p id={note} className="text-xs text-muted-foreground">
            {t("roles.form.notHeld")}
          </p>
        )}
      </div>
      <div
        role="radiogroup"
        aria-labelledby={id}
        aria-describedby={!held ? note : undefined}
        className="flex shrink-0 overflow-hidden rounded-md border"
      >
        {SCOPES.map((scope) => {
          const optionDisabled =
            disabled || (scope !== "none" && !covers(actor, { [permission]: scope }));
          const checked = (value ?? "none") === scope;
          return (
            <label key={scope} className="relative inline-flex">
              <input
                type="radio"
                name={id}
                value={scope}
                checked={checked}
                disabled={optionDisabled}
                onChange={() => onChange(scope === "none" ? undefined : scope)}
                className="peer absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
              />
              <span
                className={cn(
                  "px-3 py-1 text-sm transition-colors peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-disabled:opacity-50 not-peer-checked:peer-enabled:hover:bg-accent",
                )}
              >
                {t(
                  `roles.${permission.startsWith("comment.") ? "scopeComment" : "scope"}.${scope}`,
                )}
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

/** Every grantable right, grouped by subject: a box per simple right, « No / Their own / All » for the scoped ones. */
export function PermissionGroups({
  grants,
  actor,
  readOnly,
  onChange,
}: {
  grants: GrantDraft;
  actor: Grants;
  readOnly: boolean;
  onChange: (permission: Permission, scope: Scope | undefined) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-5">
      {PERMISSION_GROUPS.map(({ group, permissions }) => (
        <section
          key={group}
          aria-labelledby={`perm-group-${group}`}
          className="flex flex-col gap-3"
        >
          <h3 id={`perm-group-${group}`} className="text-sm font-semibold">
            {t(`roles.groups.${group}`)}
          </h3>
          <div className="flex flex-col gap-3">
            {permissions.map((permission) => {
              // Holding the narrowest scope is enough to grant something.
              const held = covers(actor, {
                [permission]: SCOPABLE.has(permission) ? "own" : "all",
              });
              return SCOPABLE.has(permission) ? (
                <ScopedPermission
                  key={permission}
                  permission={permission}
                  value={grants[permission]}
                  actor={actor}
                  disabled={readOnly}
                  held={held || readOnly}
                  onChange={(scope) => onChange(permission, scope)}
                />
              ) : (
                <SimplePermission
                  key={permission}
                  permission={permission}
                  checked={grants[permission] !== undefined}
                  disabled={readOnly}
                  held={held || readOnly}
                  onChange={(scope) => onChange(permission, scope)}
                />
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
