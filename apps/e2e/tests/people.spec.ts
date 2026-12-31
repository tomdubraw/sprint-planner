import { en, expect, fill, linkFor, newEmail, taskPanel, test } from "../app";

test("an invitation limited to a project is sent, sent again, then revoked", async ({
  page,
  space,
}) => {
  await space.owner.enter(page.context());
  await space.project("Secret", "SEC");
  await page.goto(`/w/${space.id}/members`);
  await page.getByRole("main").getByRole("button", { name: en.members.invite.title }).click();
  const email = newEmail("client");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(en.members.invite.email).fill(email);
  await dialog.getByLabel(en.members.invite.accessSelected).check();
  await dialog.getByLabel("Website").check();
  await dialog.getByRole("button", { name: en.members.invite.submit, exact: true }).click();
  await expect(page.getByText(fill(en.members.toast.invited, { email }))).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: email });
  await expect(row).toContainText("Website");
  await expect(row).not.toContainText("Secret");
  const first = await linkFor(email, "invitations");
  await row.getByRole("button", { name: en.members.pending.resend }).click();
  await expect(page.getByText(en.members.toast.resent)).toBeVisible();
  const second = await linkFor(email, "invitations", first);
  await row.getByRole("button", { name: en.members.pending.revoke }).click();
  await expect(page.getByText(en.members.pending.empty)).toBeVisible();
  await page.goto(second);
  await expect(page.getByText(en.invitation.expired)).toBeVisible();
});

test("a reader limited to one project sees nothing else, and changes nothing", async ({
  page,
  space,
}) => {
  const secret = await space.project("Secret", "SEC");
  const task = await space.task("Read only");
  const hidden = await space.owner.call<{ id: string }>(
    "POST",
    `/api/projects/${secret.id}/tasks`,
    { title: "Hidden" },
  );
  await space.owner.call("POST", `/api/tasks/${task.id}/relations`, {
    targetTaskId: hidden.id,
    type: "relates",
  });
  const client = await space.member("Cleo Client", "reader", [space.projectId]);
  await client.enter(page.context());
  await page.goto(`/w/${space.id}`);
  await expect(page.getByRole("main").getByRole("link", { name: /Website/ })).toBeVisible();
  await expect(page.getByText("Secret")).toHaveCount(0);
  for (const path of [
    `/p/${secret.id}/backlog`,
    `/p/${space.projectId}/settings`,
    `/w/${space.id}/settings`,
  ]) {
    await page.goto(path);
    await expect(page.getByText(en.common.notFound)).toBeVisible();
  }
  await page.goto(`/w/${space.id}/members`);
  await expect(page.getByText("Olivia Owner")).toBeVisible();
  await expect(page.getByText(space.owner.email)).toHaveCount(0);

  await page.goto(`${space.backlog}?taskId=${task.id}`);
  const panel = taskPanel(page);
  await expect(panel.getByLabel(en.task.title, { exact: true })).toHaveValue("Read only");
  await expect(panel.getByLabel(en.task.title, { exact: true })).not.toBeEditable();
  await expect(panel.getByRole("button", { name: /^Status/ })).toBeDisabled();
  await expect(panel.getByRole("button", { name: en.relations.add })).toHaveCount(0);
  await expect(panel.getByText("Hidden")).toHaveCount(0);
  await panel.getByRole("button", { name: en.task.close, exact: true }).click();
  await expect(page.getByRole("button", { name: en.backlog.addTask })).toHaveCount(0);
  await expect(page.getByRole("button", { name: en.backlog.createSprint })).toHaveCount(0);

  // The API answers the same, whatever the screen hides.
  const status = async (method: string, path: string, data?: unknown) =>
    (await client.api.fetch(path, { method, data })).status();
  expect(await status("GET", `/api/tasks/${hidden.id}`)).toBe(404);
  expect(await status("PATCH", `/api/tasks/${task.id}`, { title: "Hacked" })).toBe(403);
});

test("a member's role and access change, then the member leaves", async ({ page, space }) => {
  const bob = await space.member("Bob Editor", "reader");
  await space.owner.enter(page.context());
  await page.goto(`/w/${space.id}/members`);
  const row = page.getByRole("row").filter({ hasText: bob.name });
  await row.getByRole("combobox", { name: en.members.role }).click();
  await page.getByRole("option", { name: en.roles.editor, exact: true }).click();
  await expect(page.getByText(en.members.toast.roleChanged)).toBeVisible();

  const actions = row.getByRole("button", {
    name: fill(en.members.actionsFor, { name: bob.name }),
  });
  await actions.click();
  await page.getByRole("menuitem", { name: en.members.editAccess }).click();
  await page.getByLabel(en.members.invite.accessSelected).check();
  await page.getByRole("button", { name: en.members.save, exact: true }).click();
  await expect(row).toContainText(en.members.noAccess);
  expect((await bob.api.get(`/api/projects/${space.projectId}`)).status()).toBe(404);

  await actions.click();
  await page.getByRole("menuitem", { name: en.members.remove, exact: true }).click();
  await page.getByRole("button", { name: en.members.removeDialog.confirm }).click();
  await expect(row).toHaveCount(0);
  expect(await bob.call("GET", "/api/workspaces")).toEqual([]);
});

test("a custom role grants what was ticked, and its deletion asks for another one", async ({
  page,
  space,
}) => {
  await space.owner.enter(page.context());
  await page.goto(`/w/${space.id}/settings`);
  await page.getByRole("button", { name: en.roles.new, exact: true }).click();
  const editor = page.getByRole("dialog");
  await editor.getByLabel(en.roles.form.name).fill("Requester");
  await editor.getByRole("combobox", { name: en.roles.form.startFrom }).click();
  await page.getByRole("option", { name: en.roles.reader, exact: true }).click();
  await editor.getByLabel(en.roles.permissions.task.create_backlog).check();
  await editor
    .getByRole("radiogroup", { name: en.roles.permissions.task.update })
    .getByLabel(en.roles.scope.own, { exact: true })
    .check();
  await editor.getByRole("button", { name: en.roles.form.create }).click();
  await expect(page.getByText(en.roles.form.created)).toBeVisible();

  const roles = await space.owner.call<{ key: string; name: string }[]>(
    "GET",
    `/api/workspaces/${space.id}/roles`,
  );
  const key = roles.find((role) => role.name === "Requester")?.key as string;
  const rita = await space.member("Rita Requester", key);
  const other = await space.task("Someone else's");
  const own = await space.task("Her own", {}, rita);
  const rename = async (id: string) =>
    (await rita.api.patch(`/api/tasks/${id}`, { data: { title: "Renamed" } })).status();
  expect(await rename(own.id)).toBe(200);
  expect(await rename(other.id)).toBe(403);

  await page.reload();
  await page.getByRole("button", { name: fill(en.roles.delete, { name: "Requester" }) }).click();
  const confirm = page.getByRole("dialog");
  await expect(confirm.getByRole("button", { name: en.roles.deleteDialog.confirm })).toBeDisabled();
  await confirm.getByRole("combobox").click();
  await page.getByRole("option", { name: en.roles.reader, exact: true }).click();
  await confirm.getByRole("button", { name: en.roles.deleteDialog.confirm }).click();
  await expect(page.getByText("Requester", { exact: true })).toHaveCount(0);
  expect(await rename(own.id)).toBe(403);
});
