import { en, expect, fill, section, setProperty, taskPanel, test } from "../app";

test.beforeEach(({ page, space }) => space.owner.enter(page.context()));

test("the palette finds a task of another project, despite accents and a typo", async ({
  page,
  space,
}) => {
  const other = await space.project("Billing", "BIL");
  await space.owner.call("POST", `/api/projects/${other.id}/tasks`, {
    title: "Connexion au système de paiement",
  });
  await page.goto(space.backlog);
  // The shortcut works once the page is drawn.
  await expect(page.getByRole("heading", { name: en.backlog.backlogTitle })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: en.common.commandTitle });
  const input = palette.getByPlaceholder(en.command.placeholder);
  const found = palette.getByRole("option", { name: /Connexion au système/ });
  for (const text of ["systeme", "conexion", "BIL-1"]) {
    await input.fill(text);
    await expect(found).toBeVisible();
  }
  await input.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/p/${other.id}/backlog`));
  await expect(taskPanel(page).getByLabel(en.task.title, { exact: true })).toHaveValue(
    /Connexion au système/,
  );
});

test("a filter hides, is saved, survives a reload, and is deleted", async ({ page, space }) => {
  await space.task("Urgent invoice", { priority: "urgent" });
  await space.task("Quiet invoice", { priority: "low" });
  await space.task("Urgent call", { priority: "urgent" });
  await page.goto(space.backlog);
  const rows = section(page, en.backlog.backlogTitle).getByRole("button", {
    name: /^(Urgent|Quiet)/,
  });
  await expect(rows).toHaveCount(3);
  await page.getByLabel(en.filters.search, { exact: true }).fill("invoice");
  await expect(rows).toHaveCount(2);
  await page.getByRole("button", { name: en.filters.add, exact: true }).click();
  await page.getByRole("option", { name: en.list.priority }).click();
  await page.getByRole("checkbox", { name: en.task.priority.urgent }).check();
  await page.keyboard.press("Escape");
  await expect(rows).toHaveText(["Urgent invoice"]);

  await page.getByRole("button", { name: en.filters.saved, exact: true }).click();
  await page.getByLabel(en.filters.name).fill("Urgent bills");
  await page.getByRole("button", { name: en.filters.save, exact: true }).click();
  await expect(page.getByText(fill(en.filters.savedToast, { name: "Urgent bills" }))).toBeVisible();

  await page.reload();
  await expect(rows).toHaveCount(3);
  await page.getByRole("button", { name: en.filters.saved, exact: true }).click();
  await page.getByRole("button", { name: "Urgent bills", exact: true }).click();
  await expect(rows).toHaveText(["Urgent invoice"]);
  const active = page.getByRole("list", { name: en.filters.active });
  await active.getByRole("button", { name: /^Remove filter/ }).click();
  await expect(rows).toHaveCount(2);

  await page.getByRole("button", { name: en.filters.saved, exact: true }).click();
  await page
    .getByRole("button", { name: fill(en.filters.delete, { name: "Urgent bills" }) })
    .click();
  await expect(page.getByText(en.filters.savedEmpty)).toBeVisible();
});

test("my tasks: only mine, and the done ones on demand", async ({ page, space }) => {
  const mine = await space.owner.id();
  await space.task("Mine to do", { assigneeId: mine });
  const done = await space.task("Mine done", { assigneeId: mine });
  await space.task("Nobody's");
  await space.owner.call("POST", `/api/tasks/${done.id}/move-board`, { columnId: space.done.id });
  await page.goto("/my-tasks");
  await expect(page.getByText("Mine to do")).toBeVisible();
  await expect(page.getByText("Mine done")).toBeHidden();
  await expect(page.getByText("Nobody's")).toBeHidden();
  await page.getByLabel(en.myTasks.showDone).check();
  await expect(page.getByText("Mine done")).toBeVisible();
  await page.getByText("Mine to do").click();
  await setProperty(page, en.task.assignee, en.task.unassigned);
  await page.goto("/my-tasks");
  await expect(page.getByText(en.myTasks.emptyTitle)).toBeVisible();
});
