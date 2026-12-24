export const LOCALES = ["fr-FR", "en-US"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "fr-FR";

export interface MailContent {
  subject: string;
  text: string;
  html: string;
}

export function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Langue stockée sur un compte, ou null si absente ou inconnue. */
export function asLocale(value: string | null | undefined): Locale | null {
  return LOCALES.find((l) => l === value) ?? null;
}

export function invitationMail(
  locale: Locale,
  input: { workspaceName: string; link: string },
): MailContent {
  const { workspaceName: ws, link } = input;
  if (locale === "en-US") {
    return {
      subject: `Invitation to join ${ws}`,
      text: `You have been invited to join the workspace "${ws}".\n\nAccept the invitation: ${link}\n\nThis link is valid for 7 days.`,
      html: `<p>You have been invited to join the workspace "${escapeHtml(ws)}".</p><p><a href="${link}">Accept the invitation</a></p><p>This link is valid for 7 days.</p>`,
    };
  }
  return {
    subject: `Invitation à rejoindre ${ws}`,
    text: `Vous êtes invité(e) à rejoindre l'espace « ${ws} ».\n\nAccepter l'invitation : ${link}\n\nCe lien est valable 7 jours.`,
    html: `<p>Vous êtes invité(e) à rejoindre l'espace « ${escapeHtml(ws)} ».</p><p><a href="${link}">Accepter l'invitation</a></p><p>Ce lien est valable 7 jours.</p>`,
  };
}

export function passwordResetMail(
  locale: Locale,
  input: { name: string; link: string },
): MailContent {
  const { name, link } = input;
  if (locale === "en-US") {
    return {
      subject: "Reset your password",
      text: `Hello ${name},\n\nA password reset was requested for your account. Choose a new password: ${link}\n\nThis link is valid for 1 hour and can be used once. If you did not ask for this, you can ignore this e-mail.`,
      html: `<p>Hello ${escapeHtml(name)},</p><p>A password reset was requested for your account.</p><p><a href="${link}">Choose a new password</a></p><p>This link is valid for 1 hour and can be used once. If you did not ask for this, you can ignore this e-mail.</p>`,
    };
  }
  return {
    subject: "Réinitialisation de votre mot de passe",
    text: `Bonjour ${name},\n\nUne réinitialisation du mot de passe de votre compte a été demandée. Choisissez un nouveau mot de passe : ${link}\n\nCe lien est valable 1 heure et ne sert qu'une fois. Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail.`,
    html: `<p>Bonjour ${escapeHtml(name)},</p><p>Une réinitialisation du mot de passe de votre compte a été demandée.</p><p><a href="${link}">Choisir un nouveau mot de passe</a></p><p>Ce lien est valable 1 heure et ne sert qu'une fois. Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail.</p>`,
  };
}
