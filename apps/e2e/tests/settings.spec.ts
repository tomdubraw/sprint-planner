import { column, en, expect, fill, taskPanel, test } from "../app";

test.beforeEach(({ page, space }) => space.owner.enter(page.context()));

test("columns: added, renamed, moved, and deleted with a destination", async ({ page, space }) => {
  const sprint = await space.activeSprint();
  await space.task("Must survive", { sprintId: sprint.id });
  const [first, second] = space.columns.map((column) => column.name) as [string, string];
  await page.goto(`/p/${space.projectId}/settings`);
  await page.getByLabel(en.settings.columns.newName).fill("Blocked");
  await page.getByRole("button", { name: en.settings.columns.add }).click();
  const names = page.getByLabel(en.settings.columns.name, { exact: true });
  await expect(names).toHaveCount(5);
  const item = (name: string) =>
    page.getByRole("listitem").filter({ has: page.locator(`input[value="${name}"]`) });
  await item("Blocked").getByLabel(en.settings.columns.name, { exact: true }).fill("On hold");
  await page.keyboard.press("Tab");
  await item("On hold").getByRole("button", { name: en.settings.columns.moveUp }).click();
  await expect(names.nth(3)).toHaveValue("On hold");

  // Holds a task: refused without a destination.
  await item(first).getByRole("button", { name: en.settings.columns.delete }).click();
  await expect(page.getByText(en.settings.columns.destinationRequired)).toBeVisible();
  await item(first).getByRole("combobox", { name: en.settings.columns.moveTo }).click();
  await page.getByRole("option", { name: second, exact: true }).click();
  await item(first).getByRole("button", { name: en.settings.columns.delete }).click();
  await expect(names).toHaveCount(4);
  await page.goto(space.board);
  await expect(column(page, second).getByText("Must survive")).toBeVisible();
  await expect(column(page, "On hold")).toBeVisible();
});

test("custom fields are filled in a task and shown on its card", async ({ page, space }) => {
  const sprint = await space.activeSprint();
  const task = await space.task("Estimated", { sprintId: sprint.id });
  await page.goto(`/p/${space.projectId}/settings`);
  const form = page.getByRole("form", { name: en.fields.add });
  const add = async (name: string, type: string, options: string[] = []) => {
    await form.getByLabel(en.fields.newName).fill(name);
    await form.getByRole("combobox", { name: en.fields.type }).click();
    await page.getByRole("option", { name: type, exact: true }).click();
    for (const option of options) {
      await form.getByLabel(en.fields.newOption).fill(option);
      await form.getByLabel(en.fields.newOption).press("Enter");
    }
    await form.getByRole("button", { name: en.fields.add, exact: true }).click();
    await expect(form.getByLabel(en.fields.newName)).toHaveValue("");
  };
  await add("Estimate", en.fields.types.number);
  await add("Team", en.fields.types.select, ["Front", "Back"]);

  await page.goto(`${space.board}?taskId=${task.id}`);
  const panel = taskPanel(page);
  const estimate = panel.getByRole("textbox", { name: "Estimate" });
  await estimate.fill("many");
  await estimate.press("Enter");
  await expect(panel.getByText(en.fields.invalidNumber)).toBeVisible();
  await estimate.fill("3,5");
  await estimate.press("Enter");
  await expect(estimate).toHaveValue("3.5");
  await panel.getByRole("button", { name: /^Team/ }).click();
  await page.getByRole("menuitemradio", { name: "Front" }).click();
  await panel.getByRole("button", { name: en.task.close, exact: true }).click();
  const card = page.getByRole("listitem").filter({ hasText: "Estimated" });
  await expect(card).toContainText("Estimate: 3.5");
  await expect(card).toContainText("Team: Front");
});

test("labels: created, unique, renamed, deleted", async ({ page, space }) => {
  await page.goto(`/w/${space.id}/labels`);
  const form = page.getByRole("region", { name: en.labels.new });
  const create = async (name: string) => {
    await form.getByLabel(en.labels.name, { exact: true }).fill(name);
    await form.getByLabel(en.labels.colors.green).check();
    await form.getByRole("button", { name: en.labels.create, exact: true }).click();
  };
  await create("Bug");
  const edit = (name: string) =>
    page.getByRole("button", { name: fill(en.labels.editFor, { name }), exact: true });
  await expect(edit("Bug")).toBeVisible();
  await create("bug");
  await expect(form.getByText(en.labels.nameTaken)).toBeVisible();
  await edit("Bug").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(en.labels.name, { exact: true }).fill("Defect");
  await dialog.getByRole("button", { name: en.labels.save, exact: true }).click();
  await expect(edit("Defect")).toBeVisible();
  await page.getByRole("button", { name: fill(en.labels.deleteFor, { name: "Defect" }) }).click();
  await page.getByRole("button", { name: en.labels.deleteConfirm, exact: true }).click();
  await expect(page.getByText(en.labels.empty)).toBeVisible();
});

test("a workspace is renamed, given away, and deleted by its new owner only", async ({
  page,
  space,
}) => {
  const bob = await space.member("Bob Next");
  await page.goto(`/w/${space.id}/settings`);
  await page.getByLabel(en.workspaceSettings.general.name, { exact: true }).fill("Renamed team");
  await page.getByRole("button", { name: en.workspaceSettings.general.save, exact: true }).click();
  await expect(page.getByText(en.workspaceSettings.general.saved)).toBeVisible();
  const transfer = en.workspaceSettings.general.transfer;
  await page.getByRole("combobox", { name: transfer.member }).click();
  await page.getByRole("option", { name: bob.name }).click();
  await page.getByRole("button", { name: transfer.button, exact: true }).click();
  await page.getByRole("button", { name: transfer.confirm, exact: true }).click();
  await expect(page.getByText(transfer.done)).toBeVisible();
  const remove = en.workspaceSettings.general.delete;
  await expect(page.getByRole("button", { name: remove.button })).toHaveCount(0);

  await page.context().clearCookies();
  await bob.enter(page.context());
  await page.goto(`/w/${space.id}/settings`);
  const button = page.getByRole("button", { name: remove.button });
  const typed = page.getByLabel(fill(remove.confirmLabel, { name: "Renamed team" }));
  await typed.fill("Renamed");
  await expect(button).toBeDisabled();
  await typed.fill("Renamed team");
  await button.click();
  await expect(page.getByText(remove.done)).toBeVisible();
  await expect(page).toHaveURL(/\/workspaces/);
  expect((await bob.api.get(`/api/projects/${space.projectId}`)).status()).toBe(404);
});
