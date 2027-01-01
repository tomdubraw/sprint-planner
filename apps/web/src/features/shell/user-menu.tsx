import { KeyRoundIcon } from "@animateicons/react/lucide/key-round-icon";
import { LanguagesIcon } from "@animateicons/react/lucide/languages-icon";
import { LogOutIcon } from "@animateicons/react/lucide/log-out-icon";
import { SunMoonIcon } from "@animateicons/react/lucide/sun-moon-icon";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { BellIcon, ShieldIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { UserAvatar } from "@/components/user-avatar";
import { useIconHover } from "@/lib/use-icon-hover";
import { LANGUAGES, type Language } from "../../i18n";
import { THEMES, type Theme, useTheme } from "../../theme/theme-provider";
import { signOut } from "../auth/auth-client";
import { meQuery } from "../auth/me";
import { useChooseLanguage } from "../auth/use-profile-language";

function IconMenuTrigger({ label, Icon }: { label: string; Icon: typeof SunMoonIcon }) {
  const { ref, triggerProps } = useIconHover();
  return (
    <DropdownMenuTrigger asChild>
      <Button
        variant="ghost"
        size="icon"
        className="size-8 shrink-0"
        aria-label={label}
        {...triggerProps}
      >
        <Icon ref={ref} size={16} />
      </Button>
    </DropdownMenuTrigger>
  );
}

export function ThemeMenu() {
  const { t } = useTranslation();
  const { theme, setTheme } = useTheme();
  return (
    <DropdownMenu>
      <IconMenuTrigger label={t("theme.label")} Icon={SunMoonIcon} />
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={theme} onValueChange={(v) => setTheme(v as Theme)}>
          {THEMES.map((value) => (
            <DropdownMenuRadioItem key={value} value={value}>
              {t(`theme.${value}`)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function LanguageMenu() {
  const { t, i18n } = useTranslation();
  const choose = useChooseLanguage();
  return (
    <DropdownMenu>
      <IconMenuTrigger label={t("header.language")} Icon={LanguagesIcon} />
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={i18n.language}
          onValueChange={(v) => void choose(v as Language)}
        >
          {LANGUAGES.map((lng) => (
            <DropdownMenuRadioItem key={lng} value={lng}>
              {t(`languages.${lng}`)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function UserMenu({ onNavigate }: { onNavigate: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const me = useQuery(meQuery);
  const keys = useIconHover();
  const { ref, triggerProps } = useIconHover();

  async function handleSignOut() {
    await signOut();
    queryClient.removeQueries();
    await navigate({ to: "/login" });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          aria-label={t("shell.userMenu")}
          className="h-9 min-w-0 flex-1 justify-start gap-2 px-2"
        >
          <UserAvatar name={me.data?.name} />
          <span className="truncate text-sm font-medium">{me.data?.name}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-56">
        <DropdownMenuLabel className="flex flex-col">
          <span className="truncate">{me.data?.name}</span>
          <span className="truncate text-xs font-normal text-muted-foreground">
            {me.data?.email}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {me.data?.isSuperAdmin && (
          <DropdownMenuItem asChild>
            <Link to="/admin" onClick={onNavigate}>
              <ShieldIcon size={16} />
              {t("shell.administration")}
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild>
          <Link to="/settings/notifications" onClick={onNavigate}>
            <BellIcon size={16} />
            {t("notifications.preferences")}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild {...keys.triggerProps}>
          <Link to="/settings/api-keys" onClick={onNavigate}>
            <KeyRoundIcon ref={keys.ref} size={16} />
            {t("apiKeys.title")}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void handleSignOut()} {...triggerProps}>
          <LogOutIcon ref={ref} size={16} />
          {t("header.signOut")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
