import { drag, en, expect, fill, moveWithKeys, section, test } from "../app";

test.beforeEach(({ page, space }) => space.owner.enter(page.context()));

test("from an empty workspace to a planned task", async ({ page, space }) => {
  await page.goto(`/w/${space.id}`);
  await page.getByRole("main").getByRole("button", { name: en.projects.new }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(en.projects.name).fill("Mobile app");
  await expect(dialog.getByLabel(en.projects.key)).not.toHaveValue("");
  await dialog.getByLabel(en.projects.key).fill("MOB");
  await dialog.getByRole("button", { name: en.projects.create }).click();
  await page
    .getByRole("main")
    .getByRole("link", { name: /Mobile app/ })
    .click();
  await expect(page.getByText(en.backlog.emptyBacklog)).toBeVisible();

  const backlog = section(page, en.backlog.backlogTitle);
  await backlog.getByRole("button", { name: en.backlog.addTask }).click();
  const title = backlog.getByLabel(en.backlog.newTaskTitle);
  // The field stays open: several titles in a row.
  await title.fill("First screen");
  await title.press("Enter");
  await expect(backlog.getByText("MOB-1", { exact: true })).toBeVisible();
  await title.fill("Second screen");
  await title.press("Enter");
  await expect(backlog.getByText("MOB-2", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: en.backlog.createSprint }).click();
  await expect(section(page, "Sprint 1").getByText(en.backlog.emptySprint)).toBeVisible();
  await page.reload();
  await expect(backlog.getByRole("button", { name: "Second screen" })).toBeVisible();
  await expect(section(page, "Sprint 1")).toBeVisible();
});

test("tasks are dragged into a sprint and reordered", async ({ page, space }) => {
  for (const title of ["One", "Two", "Three"]) await space.task(title);
  await space.sprint();
  await page.goto(space.backlog);
  const sprint = section(page, "Sprint 1");
  const handle = (key: string) =>
    page.getByRole("button", { name: fill(en.backlog.dragHandle, { key }) });
  const keysIn = () => sprint.getByText(/^WEB-\d+$/).allTextContents();

  await drag(page, handle("WEB-1"), sprint.getByText(en.backlog.emptySprint));
  await expect.poll(keysIn).toEqual(["WEB-1"]);
  await page.getByLabel(fill(en.backlog.select, { key: "WEB-2" })).check();
  await page.getByLabel(fill(en.backlog.select, { key: "WEB-3" })).check();
  await expect(page.getByText(fill(en.backlog.selected_other, { count: 2 }))).toBeVisible();
  await page.getByRole("button", { name: en.backlog.moveTo }).click();
  await page.getByRole("menuitem", { name: "Sprint 1" }).click();
  await expect.poll(async () => (await keysIn()).sort()).toEqual(["WEB-1", "WEB-2", "WEB-3"]);

  const [first, second] = await keysIn();
  const saved = page.waitForResponse((r) => r.url().includes("/move-plan") && r.ok());
  await moveWithKeys(
    page,
    handle(first as string),
    first as string,
    "ArrowDown",
    page.getByText(fill(en.dnd.movedOver, { key: first as string, target: second as string })),
  );
  await saved;
  await page.reload();
  await expect.poll(async () => (await keysIn()).slice(0, 2)).toEqual([second, first]);
});

test("a task enters an empty sprint with the keyboard", async ({ page, space }) => {
  await space.task("One");
  await space.task("Two");
  await space.sprint();
  await page.goto(space.backlog);
  const handle = page.getByRole("button", { name: fill(en.backlog.dragHandle, { key: "WEB-1" }) });
  const inSprint = section(page, "Sprint 1").getByText("WEB-1", { exact: true });
  await moveWithKeys(page, handle, "WEB-1", "ArrowUp", inSprint);
  await page.reload();
  await expect(inSprint).toBeVisible();
});

test("a sprint starts, blocks the next one, then closes with its report", async ({
  page,
  space,
}) => {
  const [one, two] = [await space.sprint(), await space.sprint()];
  const done = await space.task("Finished work", { sprintId: one.id });
  await space.task("Unfinished work", { sprintId: one.id });
  await page.goto(space.backlog);
  const first = section(page, one.name);
  await first.getByRole("button", { name: en.backlog.start }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(en.backlog.startDialog.goal).fill("Ship the shop");
  await dialog.getByRole("button", { name: en.backlog.startDialog.confirm, exact: true }).click();
  await expect(page.getByText(fill(en.backlog.sprintStarted, { name: one.name }))).toBeVisible();
  await expect(first.getByText(en.backlog.status.active)).toBeVisible();
  // One active sprint at a time: the next one cannot start.
  await expect(
    section(page, two.name).getByRole("button", { name: en.backlog.start }),
  ).toBeDisabled();

  await space.owner.call("POST", `/api/tasks/${done.id}/move-board`, { columnId: space.done.id });
  await expect(
    first.getByRole("progressbar", { name: fill(en.backlog.count, { done: 1, total: 2 }) }),
  ).toBeVisible();
  await first.getByRole("button", { name: en.backlog.close }).click();
  await expect(dialog.getByText("1 task done, 1 not done")).toBeVisible();
  await dialog.getByRole("button", { name: en.backlog.closeDialog.confirm, exact: true }).click();
  await expect(page.getByText(fill(en.backlog.sprintClosed, { name: one.name }))).toBeVisible();
  await expect(
    section(page, two.name).getByRole("button", { name: "Unfinished work" }),
  ).toBeVisible();

  await page.getByRole("button", { name: fill(en.backlog.closedSprints, { count: 1 }) }).click();
  await page.getByRole("button", { name: new RegExp(one.name) }).click();
  await expect(page.getByText("Finished work", { exact: true })).toBeVisible();
  await expect(page.getByText(en.backlog.doneMark, { exact: true }).first()).toBeVisible();
});

test("a sprint is renamed, then deleted without losing its tasks", async ({ page, space }) => {
  const sprint = await space.sprint();
  await space.task("Survivor", { sprintId: sprint.id });
  await page.goto(space.backlog);
  await page
    .getByRole("button", { name: fill(en.backlog.sprintMenu, { name: sprint.name }) })
    .click();
  await page.getByRole("menuitem", { name: en.backlog.edit }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(en.backlog.startDialog.name).fill("Launch");
  await dialog.getByRole("button", { name: en.backlog.editDialog.confirm }).click();
  await expect(section(page, "Launch")).toBeVisible();
  await page.getByRole("button", { name: fill(en.backlog.sprintMenu, { name: "Launch" }) }).click();
  await page.getByRole("menuitem", { name: en.backlog.delete }).click();
  await page.getByRole("button", { name: en.backlog.deleteConfirmAction }).click();
  await expect(section(page, "Launch")).toBeHidden();
  await expect(
    section(page, en.backlog.backlogTitle).getByRole("button", { name: "Survivor" }),
  ).toBeVisible();
});
