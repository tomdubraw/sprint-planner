import { describe, expect, it } from "vitest";
import { digestMail, invitationMail, passwordResetMail } from "./mails";
import type { NotificationDto } from "./notifications/service";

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

describe("digest mail", () => {
  const appUrl = "http://localhost:5173";
  const event = (id: number, over: Partial<NotificationDto> = {}): NotificationDto => ({
    id,
    type: "assigned",
    createdAt: "2026-12-29T10:00:00.000Z",
    read: false,
    actor: { name: "Léa", isSuperAdmin: false },
    workspaceId: "ws",
    workspaceName: "Atelier",
    projectId: "p1",
    projectName: "Site",
    task: { id: `t${id}`, key: `WEB-${id}`, title: "Page", projectId: "p1" },
    sprint: null,
    data: {},
    ...over,
  });
  const sprint = { task: null, sprint: { id: "s1", name: "Sprint 1" } };
  const all = [
    event(1),
    event(2, { type: "commented", projectId: "p2", projectName: "Appli" }),
    event(3, { type: "status_changed", data: { from: "À faire", to: "En cours" } }),
    event(4, { type: "sprint_started", ...sprint }),
    event(5, { type: "sprint_closed", ...sprint }),
  ];

  it("says who did what in French, grouped by project, with links", () => {
    const mail = digestMail("fr-FR", { appUrl, items: all });
    expect(mail.subject).toBe("Vos notifications Sprint Planner (5)");
    expect(mail.text).toBe(
      [
        "Site",
        `- Léa vous a assigné une tâche : WEB-1 Page\n  ${appUrl}/p/p1/backlog?taskId=t1`,
        `- Léa a changé le statut d'une tâche (À faire → En cours) : WEB-3 Page\n  ${appUrl}/p/p1/backlog?taskId=t3`,
        `- Léa a démarré un sprint : Sprint 1\n  ${appUrl}/p/p1/board`,
        `- Léa a terminé un sprint : Sprint 1\n  ${appUrl}/p/p1/backlog?sprintId=s1`,
        "",
        "Appli",
        `- Léa a commenté une tâche : WEB-2 Page\n  ${appUrl}/p/p1/backlog?taskId=t2`,
        "",
        `Gérer mes préférences de notification : ${appUrl}/settings/notifications`,
      ].join("\n"),
    );
    expect(mail.html).toContain("<h2>Site</h2><ul><li>");
    expect(mail.html).toContain("</li><li>");
    expect(mail.html).toContain("</ul><h2>Appli</h2>");
    expect(mail.html).toContain(
      `<li>Léa a commenté une tâche : <a href="${appUrl}/p/p1/backlog?taskId=t2">WEB-2 Page</a></li>`,
    );
    expect(mail.html).toContain(`<a href="${appUrl}/settings/notifications">`);
  });

  it("is written in English for en-US", () => {
    const mail = digestMail("en-US", { appUrl, items: all });
    expect(mail.subject).toBe("Your Sprint Planner notifications (5)");
    for (const line of [
      "- Léa assigned you a task: WEB-1 Page",
      "- Léa commented on a task: WEB-2 Page",
      "- Léa changed the status of a task (À faire → En cours): WEB-3 Page",
      "- Léa started a sprint: Sprint 1",
      "- Léa completed a sprint: Sprint 1",
      `Manage my notification preferences: ${appUrl}/settings/notifications`,
    ]) {
      expect(mail.text.split("\n")).toContain(line);
    }
  });

  it.each([
    ["fr-FR", "Un membre", "Un administrateur"],
    ["en-US", "A member", "An administrator"],
  ] as const)("does not name an actor from outside the workspace (%s)", (locale, some, admin) => {
    const items = [false, true].map((isSuperAdmin, i) =>
      event(i, { actor: { name: null, isSuperAdmin } }),
    );
    const { text } = digestMail(locale, { appUrl, items });
    expect(text).toContain(`- ${some} `);
    expect(text).toContain(`- ${admin} `);
  });

  it("links a moved task to the project it is in now", () => {
    const task = { id: "t1", key: "INT-1", title: "Page", projectId: "p9" };
    const mail = digestMail("fr-FR", { appUrl, items: [event(1, { task })] });
    expect(mail.text).toContain(`${appUrl}/p/p9/backlog?taskId=t1`);
  });

  it("escapes every name in HTML", () => {
    const evil = (name: string) => `<b>${name}"&'`;
    const { html } = digestMail("fr-FR", {
      appUrl,
      items: [
        event(1, {
          type: "status_changed",
          actor: { name: evil("actor"), isSuperAdmin: false },
          projectName: evil("project"),
          task: { id: "t1", key: "WEB-1", title: evil("title"), projectId: "p1" },
          data: { from: evil("from"), to: evil("to") },
        }),
        event(2, { type: "sprint_closed", task: null, sprint: { id: "s", name: evil("sprint") } }),
      ],
    });
    expect(html).not.toContain("<b>");
    for (const name of ["actor", "project", "title", "from", "to", "sprint"]) {
      expect(html).toContain(`&#60;b&#62;${name}&#34;&#38;&#39;`);
    }
  });

  it.each([
    [50, undefined, undefined],
    [51, "Et 1 autre.", "And 1 more."],
    [53, "Et 3 autres.", "And 3 more."],
  ])("shows 50 lines out of %i, then counts the rest", (total, fr, en) => {
    const items = Array.from({ length: total }, (_, i) => event(i));
    for (const [locale, rest] of [
      ["fr-FR", fr],
      ["en-US", en],
    ] as const) {
      const mail = digestMail(locale, { appUrl, items });
      expect(mail.subject).toContain(`(${total})`);
      expect(mail.text.match(/^- /gm)).toHaveLength(50);
      expect(mail.html.match(/<li>/g)).toHaveLength(50);
      if (rest) {
        expect(mail.text.split("\n")).toContain(rest);
        expect(mail.html).toContain(`<p>${rest}</p>`);
      } else {
        expect(mail.text).not.toMatch(/^Et |^And /m);
      }
    }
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
