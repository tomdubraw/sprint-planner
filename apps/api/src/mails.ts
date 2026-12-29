import type { NotificationDto } from "./notifications/service";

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

const DIGEST_LINES = 50;

const DIGEST_TEXTS = {
  "fr-FR": {
    subject: (n: number) => `Vos notifications Sprint Planner (${n})`,
    member: "Un membre",
    superAdmin: "Un administrateur",
    assigned: "vous a assigné une tâche",
    commented: "a commenté une tâche",
    status_changed: "a changé le statut d'une tâche",
    sprint_started: "a démarré un sprint",
    sprint_closed: "a terminé un sprint",
    colon: " : ",
    more: (n: number) => (n === 1 ? "Et 1 autre." : `Et ${n} autres.`),
    preferences: "Gérer mes préférences de notification",
  },
  "en-US": {
    subject: (n: number) => `Your Sprint Planner notifications (${n})`,
    member: "A member",
    superAdmin: "An administrator",
    assigned: "assigned you a task",
    commented: "commented on a task",
    status_changed: "changed the status of a task",
    sprint_started: "started a sprint",
    sprint_closed: "completed a sprint",
    colon: ": ",
    more: (n: number) => `And ${n} more.`,
    preferences: "Manage my notification preferences",
  },
};

/** Même destination que dans la cloche ; une tâche s'ouvre dans son projet actuel. */
function notificationPath({ type, projectId, task, sprint }: NotificationDto) {
  if (task) return `/p/${task.projectId}/backlog?taskId=${task.id}`;
  if (type === "sprint_started") return `/p/${projectId}/board`;
  return `/p/${projectId}/backlog?sprintId=${sprint?.id}`;
}

/** Récapitulatif groupé par projet, dans l'ordre reçu. Ne cite jamais le texte d'un commentaire. */
export function digestMail(
  locale: Locale,
  { appUrl, items }: { appUrl: string; items: NotificationDto[] },
): MailContent {
  const t = DIGEST_TEXTS[locale];
  const projects = new Map<string, { name: string; text: string[]; html: string[] }>();
  for (const item of items.slice(0, DIGEST_LINES)) {
    const { type, actor, data, task, sprint } = item;
    const who = actor.name ?? (actor.isSuperAdmin ? t.superAdmin : t.member);
    const change = type === "status_changed" ? ` (${data.from} → ${data.to})` : "";
    const what = `${who} ${t[type]}${change}${t.colon}`;
    const subject = task ? `${task.key} ${task.title}` : `${sprint?.name}`;
    const link = `${appUrl}${notificationPath(item)}`;
    const project = projects.get(item.projectId) ?? { name: item.projectName, text: [], html: [] };
    projects.set(item.projectId, project);
    project.text.push(`- ${what}${subject}\n  ${link}`);
    project.html.push(`<li>${escapeHtml(what)}<a href="${link}">${escapeHtml(subject)}</a></li>`);
  }
  const text = [...projects.values()].map((p) => [p.name, ...p.text].join("\n"));
  const html = [...projects.values()].map(
    (p) => `<h2>${escapeHtml(p.name)}</h2><ul>${p.html.join("")}</ul>`,
  );
  if (items.length > DIGEST_LINES) {
    const more = t.more(items.length - DIGEST_LINES);
    text.push(more);
    html.push(`<p>${more}</p>`);
  }
  const preferences = `${appUrl}/settings/notifications`;
  text.push(`${t.preferences}${t.colon}${preferences}`);
  html.push(`<p><a href="${preferences}">${t.preferences}</a></p>`);
  return { subject: t.subject(items.length), text: text.join("\n\n"), html: html.join("") };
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
