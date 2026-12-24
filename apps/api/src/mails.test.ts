import { describe, expect, it } from "vitest";
import { invitationMail, passwordResetMail } from "./mails";

const link = "http://localhost:5173/invitations/tok_en-1";

describe("invitation mail", () => {
  it("keeps the current French wording", () => {
    expect(invitationMail("fr-FR", { workspaceName: "Équipe A", link })).toEqual({
      subject: "Invitation à rejoindre Équipe A",
      text: `Vous êtes invité(e) à rejoindre l'espace « Équipe A ».\n\nAccepter l'invitation : ${link}\n\nCe lien est valable 7 jours.`,
      html: `<p>Vous êtes invité(e) à rejoindre l'espace « Équipe A ».</p><p><a href="${link}">Accepter l'invitation</a></p><p>Ce lien est valable 7 jours.</p>`,
    });
  });

  it("is written in English for en-US", () => {
    const mail = invitationMail("en-US", { workspaceName: "Team A", link });
    expect(mail.subject).toBe("Invitation to join Team A");
    expect(mail.text).toContain("Team A");
    expect(mail.text).toContain(link);
    expect(mail.text).toContain("7 days");
    expect(mail.html).toContain(`<a href="${link}">`);
    expect(mail.text).not.toMatch(/invité|valable/);
  });

  it.each(["fr-FR", "en-US"] as const)("escapes the workspace name in HTML (%s)", (locale) => {
    const mail = invitationMail(locale, { workspaceName: `<img src=x onerror="a()">&'`, link });
    expect(mail.html).not.toContain("<img");
    expect(mail.html).toContain("&#60;img");
    expect(mail.html).toContain("&#38;");
    expect(mail.html).toContain("&#39;");
    expect(mail.text).toContain(`<img src=x onerror="a()">`);
  });
});

describe("password reset mail", () => {
  const resetLink = "http://localhost:5173/reset-password/abc";

  it("is written in French for fr-FR", () => {
    const mail = passwordResetMail("fr-FR", { name: "Léa", link: resetLink });
    expect(mail.subject).toBe("Réinitialisation de votre mot de passe");
    expect(mail.text).toContain("Léa");
    expect(mail.text).toContain(resetLink);
    expect(mail.text).toContain("1 heure");
    expect(mail.html).toContain(`<a href="${resetLink}">`);
  });

  it("is written in English for en-US", () => {
    const mail = passwordResetMail("en-US", { name: "Lea", link: resetLink });
    expect(mail.subject).toBe("Reset your password");
    expect(mail.text).toContain("Lea");
    expect(mail.text).toContain(resetLink);
    expect(mail.text).toContain("1 hour");
    expect(mail.html).toContain(`<a href="${resetLink}">`);
    expect(mail.text).not.toMatch(/mot de passe|heure/);
  });

  it.each(["fr-FR", "en-US"] as const)("escapes the user name in HTML (%s)", (locale) => {
    const mail = passwordResetMail(locale, { name: `<b>"x"</b>`, link: resetLink });
    expect(mail.html).not.toContain("<b>");
    expect(mail.html).toContain("&#60;b&#62;");
  });
});
