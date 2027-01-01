import type { Page } from "@playwright/test";
import { en, expect, fr, type Space, test } from "../app";

/** Every page of the application, each with something in it. */
async function pages(space: Space): Promise<string[]> {
  const sprint = await space.activeSprint();
  await space.member("Bob Editor");
  const task = await space.task("A rather long title, to see where it wraps on a narrow screen", {
    sprintId: sprint.id,
    assigneeId: await space.owner.id(),
    priority: "high",
  });
  return [
    "/workspaces",
    "/my-tasks",
    "/settings/notifications",
    "/settings/api-keys",
    `/w/${space.id}`,
    `/w/${space.id}/members`,
    `/w/${space.id}/labels`,
    `/w/${space.id}/settings`,
    space.backlog,
    space.board,
    `/p/${space.projectId}/settings`,
    `${space.backlog}?taskId=${task.id}`,
  ];
}

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const [label, width, locale, theme, texts] of [
  ["light, English, desktop", 1365, "en-US", "light", en],
  ["dark, French, phone", 390, "fr-FR", "dark", fr],
] as const) {
  test(`every page shows without error: ${label}`, async ({ browser, space }) => {
    test.setTimeout(120_000);
    const paths = await pages(space);
    await space.owner.call("PATCH", "/api/me", { locale });
    const context = await browser.newContext({
      viewport: { width, height: 844 },
      locale,
      colorScheme: theme,
    });
    await space.owner.enter(context);
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(`${page.url()}: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(`${page.url()}: ${message.text()}`);
    });
    for (const path of paths) {
      await page.goto(path);
      await expect(page.locator("main").first()).toBeVisible();
      await expect(page.getByText(texts.common.loading)).toHaveCount(0);
      expect(await overflow(page), `horizontal scroll on ${path}`).toBeLessThanOrEqual(0);
      // A key without a translation shows as itself.
      const text = await page.locator("body").innerText();
      expect(text.match(/\b[a-z]+(\.[a-zA-Z_]+){1,4}\b/g)?.filter(isKey) ?? []).toEqual([]);
    }
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^(?!.*dark)/);
    expect(problems).toEqual([]);
    await context.close();
  });
}

const isKey = (word: string) => (word.split(".")[0] as string) in en;

test("the theme and the language chosen in the menu are kept", async ({ page, space }) => {
  await space.owner.enter(page.context());
  await page.goto("/workspaces");
  const choose = async (menu: string, value: string) => {
    await page.getByRole("button", { name: menu, exact: true }).click();
    await page.getByRole("menuitemradio", { name: value }).click();
  };
  await choose(en.theme.label, en.theme.dark);
  await expect(page.locator("html")).toHaveClass(/dark/);
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && r.ok());
  await choose(en.header.language, en.languages["fr-FR"]);
  await saved;
  await expect(page.getByRole("heading", { name: fr.workspaces.title })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: fr.workspaces.title })).toBeVisible();
  await expect(page.locator("html")).toHaveClass(/dark/);
});
