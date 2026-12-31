import type { Locator } from "@playwright/test";
import { column, drag, en, expect, fill, moveWithKeys, taskPanel, test } from "../app";

test.beforeEach(({ page, space }) => space.owner.enter(page.context()));

test("a card moves with the mouse and with the keyboard, and stays there", async ({
  page,
  space,
}) => {
  const sprint = await space.activeSprint();
  await space.task("Card one", { sprintId: sprint.id });
  await space.task("Card two", { sprintId: sprint.id });
  await space.task("Not planned");
  await page.goto(space.board);
  const [todo, doing] = space.columns.map(({ name }) => column(page, name)) as [Locator, Locator];
  await expect(todo.getByRole("listitem")).toHaveCount(2);
  await expect(page.getByText("Not planned")).toBeHidden();

  const handle = (key: string) =>
    page.getByRole("button", { name: fill(en.board.dragHandle, { key }) });
  await drag(page, handle("WEB-1"), column(page, space.done.name));
  await expect(column(page, space.done.name).getByText("Card one")).toBeVisible();

  const saved = page.waitForResponse((r) => r.url().includes("/move-board") && r.ok());
  await moveWithKeys(page, handle("WEB-2"), "WEB-2", "ArrowRight", doing.getByText("Card two"));
  await saved;
  await page.reload();
  await expect(doing.getByText("Card two")).toBeVisible();
  await expect(column(page, space.done.name).getByText("Card one")).toBeVisible();
});

test("the list sorts by priority, and the view is remembered", async ({ page, space }) => {
  const sprint = await space.activeSprint();
  for (const priority of ["low", "urgent", "none"])
    await space.task(`Priority ${priority}`, { sprintId: sprint.id, priority });
  await page.goto(space.board);
  await page.getByRole("button", { name: en.board.viewList, exact: true }).click();
  await page.getByRole("button", { name: en.list.priority, exact: true }).click();
  const titles = () => page.getByRole("button", { name: /^Priority (low|urgent|none)$/ });
  await expect(titles()).toHaveText(["Priority urgent", "Priority low", "Priority none"]);
  await expect(page.getByRole("columnheader", { name: en.list.priority })).toHaveAttribute(
    "aria-sort",
    "ascending",
  );
  await page.reload();
  await expect(titles().first()).toBeVisible();
  await titles().first().click();
  await expect(taskPanel(page)).toBeVisible();
});

test("without an active sprint, the next one starts from the board", async ({ page, space }) => {
  const sprint = await space.sprint();
  await page.goto(space.board);
  await expect(page.getByText(en.board.emptyTitle)).toBeVisible();
  await page.getByText(fill(en.board.startNext, { name: sprint.name })).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: en.backlog.startDialog.confirm, exact: true })
    .click();
  await page.goto(space.board);
  await expect(page.getByRole("heading", { name: sprint.name })).toBeVisible();
  await page.getByRole("button", { name: en.backlog.close }).click();
  await page.getByRole("button", { name: en.backlog.closeDialog.confirm, exact: true }).click();
  await expect(page.getByText(en.board.emptyTitle)).toBeVisible();
});
