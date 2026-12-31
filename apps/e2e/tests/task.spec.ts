import { en, expect, fill, section, setProperty, taskPanel, test } from "../app";

test.beforeEach(({ page, space }) => space.owner.enter(page.context()));

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

test("properties, dates and labels are saved, and told in the history", async ({ page, space }) => {
  const task = await space.task("Raw title");
  await page.goto(space.backlog);
  await page.getByRole("button", { name: "Raw title" }).click();
  const panel = taskPanel(page);
  const title = panel.getByLabel(en.task.title, { exact: true });
  await title.fill("Clear title");
  await title.press("Enter");
  await setProperty(page, en.task.priorityLabel, en.task.priority.high);
  await setProperty(page, en.task.assignee, space.owner.name);
  await setProperty(page, en.task.status, space.columns[1]?.name as string);
  await panel.getByRole("button", { name: new RegExp(`^${en.task.dueDate}`) }).click();
  await page.getByRole("gridcell").getByRole("button").filter({ hasText: /^15$/ }).click();
  await panel.getByRole("button", { name: new RegExp(`^${en.task.labels}`) }).click();
  await page.getByPlaceholder(en.labels.search).fill("Bug");
  await page.getByRole("option", { name: fill(en.labels.createNamed, { name: "Bug" }) }).click();
  await expect(panel.getByRole("button", { name: /Labels.*Bug/ })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.reload();
  await expect(title).toHaveValue("Clear title");
  await expect(panel.getByRole("button", { name: /^Priority.*High/ })).toBeVisible();
  await expect(panel.getByRole("button", { name: /^Due date.*15/ })).toBeVisible();
  await panel.getByRole("tab", { name: en.taskTabs.history }).click();
  const history = panel.getByRole("tabpanel");
  const actor = space.owner.name;
  for (const line of [
    fill(en.activity.created, { actor }),
    fill(en.activity.field_changed.title, { actor, from: "Raw title", to: "Clear title" }),
    fill(en.activity.labels_added_one, { actor, labels: "Bug" }),
  ])
    await expect(history.getByText(line)).toBeVisible();
  expect(task.key).toBe("WEB-1");
});

test("a formatted description and comments, added, edited, deleted", async ({ page, space }) => {
  const task = await space.task("Discussed");
  await page.goto(`${space.backlog}?taskId=${task.id}`);
  const panel = taskPanel(page);
  const description = panel.getByRole("textbox", { name: en.task.description, exact: true });
  await description.click();
  await page.keyboard.type("Before launch");
  await page.keyboard.press("ControlOrMeta+a");
  await panel.getByRole("button", { name: en.richText.bold, exact: true }).first().click();
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && r.ok());
  await panel.getByLabel(en.task.title, { exact: true }).click();
  await saved;

  await panel.getByRole("textbox", { name: en.comments.add }).click();
  await page.keyboard.type("<img src=x onerror=alert(1)> first");
  await panel.getByRole("button", { name: en.comments.send, exact: true }).click();
  const comment = panel.getByRole("tabpanel").getByRole("listitem");
  // Markup typed by someone is only text.
  await expect(comment).toContainText("<img src=x onerror=alert(1)> first");
  await comment.getByRole("button", { name: en.comments.edit }).click();
  await comment.getByRole("textbox").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Second version");
  await comment.getByRole("button", { name: en.comments.save, exact: true }).click();
  await expect(comment.getByText(en.comments.edited, { exact: true })).toBeVisible();

  await page.reload();
  await expect(description.locator("strong")).toHaveText("Before launch");
  await expect(comment).toContainText("Second version");
  await comment.getByRole("button", { name: en.comments.delete }).click();
  await page.getByRole("button", { name: en.comments.deleteConfirm, exact: true }).click();
  await expect(panel.getByText(en.comments.empty)).toBeVisible();
});

test("subtasks: created, opened, counted, and warned about when the parent is done", async ({
  page,
  space,
}) => {
  const parent = await space.task("Parent");
  await page.goto(`${space.backlog}?taskId=${parent.id}`);
  const panel = taskPanel(page);
  const subtasks = panel.getByRole("region", { name: en.subtasks.title });
  for (const title of ["Child one", "Child two"]) {
    await subtasks.getByLabel(en.subtasks.add).fill(title);
    await subtasks.getByLabel(en.subtasks.add).press("Enter");
    await expect(subtasks.getByRole("button", { name: title })).toBeVisible();
  }
  await subtasks.getByRole("button", { name: "Child one" }).click();
  await expect(panel.getByLabel(en.task.title, { exact: true })).toHaveValue("Child one");
  await setProperty(page, en.task.status, space.done.name);
  await panel.getByRole("button", { name: fill(en.subtasks.openParent, { key: "WEB-1" }) }).click();
  await expect(subtasks.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
  await setProperty(page, en.task.status, space.done.name);
  await expect(page.getByText(fill(en.subtasks.doneWarning_one, { count: 1 }))).toBeVisible();
});

test("a blocking relation marks the blocked task until it is done", async ({ page, space }) => {
  const blocker = await space.task("Blocker");
  await space.task("Blocked one");
  await page.goto(`${space.backlog}?taskId=${blocker.id}`);
  const panel = taskPanel(page);
  await panel.getByRole("button", { name: en.relations.add }).click();
  await page.getByRole("radio", { name: en.relations.blocks, exact: true }).click();
  await page.getByPlaceholder(en.relations.search).fill("Blocked one");
  await page.getByRole("option", { name: /Blocked one/ }).click();
  await expect(
    panel.getByRole("button", { name: fill(en.relations.remove, { key: "WEB-2" }) }),
  ).toBeVisible();
  await page.goto(space.backlog);
  const row = section(page, en.backlog.backlogTitle)
    .getByRole("listitem")
    .filter({ hasText: "Blocked one" });
  await expect(row.getByRole("img", { name: en.relations.blocked })).toBeAttached();
  await space.owner.call("POST", `/api/tasks/${blocker.id}/move-board`, {
    columnId: space.done.id,
  });
  await expect(row.getByRole("img", { name: en.relations.blocked })).toHaveCount(0);
});

test("files: attached, shown, refused when not allowed, deleted", async ({ page, space }) => {
  const task = await space.task("With files");
  await page.goto(`${space.backlog}?taskId=${task.id}`);
  const panel = taskPanel(page);
  await panel.getByRole("button", { name: fill(en.attachments.title, { count: 0 }) }).click();
  const input = panel.locator("input[type=file]");
  await input.setInputFiles({ name: "shot.png", mimeType: "image/png", buffer: PNG });
  await expect(panel.getByText(fill(en.attachments.title, { count: 1 }))).toBeVisible();
  await input.setInputFiles({
    name: "setup.exe",
    mimeType: "application/x-msdownload",
    buffer: Buffer.from("MZ"),
  });
  await expect(page.getByText(en.attachments.typeRefused)).toBeVisible();
  await expect(panel.getByText(fill(en.attachments.title, { count: 1 }))).toBeVisible();

  await panel.getByRole("button", { name: "shot.png", exact: true }).click();
  const viewer = page.getByRole("dialog", { name: "shot.png" });
  const image = viewer.getByRole("img");
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(panel).toBeVisible();

  await panel
    .getByRole("button", { name: fill(en.attachments.delete, { name: "shot.png" }) })
    .click();
  await page.getByRole("button", { name: en.attachments.deleteConfirm, exact: true }).click();
  await expect(panel.getByRole("button", { name: "shot.png", exact: true })).toBeHidden();
});

test("a task is deleted after confirmation", async ({ page, space }) => {
  const task = await space.task("Short-lived");
  await page.goto(`${space.backlog}?taskId=${task.id}`);
  await taskPanel(page).getByRole("button", { name: en.task.more }).click();
  await page.getByRole("menuitem", { name: en.task.delete }).click();
  await page.getByRole("button", { name: en.task.deleteConfirm, exact: true }).click();
  await expect(taskPanel(page)).toBeHidden();
  await expect(page.getByText(en.backlog.emptyBacklog)).toBeVisible();
  expect((await space.owner.api.get(`/api/tasks/${task.id}`)).status()).toBe(404);
});
