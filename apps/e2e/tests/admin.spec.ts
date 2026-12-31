import { en, expect, fill, linkFor, newEmail, signIn, test } from "../app";

const users = en.admin.users;

test("the console is for super-admins only", async ({ page, space }) => {
  await space.owner.enter(page.context());
  await page.goto("/admin");
  // Sent home.
  await expect(page.getByRole("heading", { name: space.name })).toBeVisible();
  await expect(page).not.toHaveURL(/admin/);
  expect((await space.owner.api.get("/api/admin/users")).status()).toBe(403);
});

test("a workspace is created for an owner who has no account yet", async ({ page, admin }) => {
  await admin.enter(page.context());
  await page.goto("/admin");
  const email = newEmail("founder");
  const name = `Founded ${email.slice(8, 16)}`;
  await page.getByRole("main").getByText(en.workspaces.new).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(en.workspaces.name).fill(name);
  await dialog.getByLabel(en.workspaces.ownerEmail).fill(email);
  await dialog.getByRole("button", { name: en.workspaces.create, exact: true }).click();
  await expect(page.getByText(en.workspaces.created)).toBeVisible();
  await page.goto("/admin");
  await page.getByLabel(en.admin.workspaces.search).fill(name);
  await expect(page.getByRole("row").filter({ hasText: name })).toContainText(
    en.admin.workspaces.pendingOwner,
  );
  expect(await linkFor(email, "invitations")).toBeTruthy();
});

test("an account is disabled everywhere at once, then enabled", async ({
  page,
  browser,
  admin,
  space,
}) => {
  const bob = await space.member("Bob Leaver");
  const theirs = await browser.newContext();
  await bob.enter(theirs);
  const bobPage = await theirs.newPage();
  await bobPage.goto(space.backlog);
  await expect(bobPage.getByRole("heading", { name: en.backlog.backlogTitle })).toBeVisible();

  await admin.enter(page.context());
  await page.goto("/admin");
  await page.getByRole("tab", { name: en.admin.usersTab }).click();
  await page.getByLabel(users.search).fill(bob.email);
  const act = async (item: string, confirm: string) => {
    await page.getByRole("button", { name: fill(users.actionsFor, { name: bob.name }) }).click();
    await page.getByRole("menuitem", { name: item, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: confirm, exact: true }).click();
  };
  await act(users.disable, users.confirm.disableConfirm);
  await expect(page.getByText(users.toast.disabled)).toBeVisible();
  await expect(bobPage).toHaveURL(/\/login/);
  await signIn(bobPage, bob.email, bob.password);
  await expect(bobPage.getByText(en.auth.login.disabled)).toBeVisible();

  await act(users.enable, users.confirm.enableConfirm);
  await expect(page.getByText(users.toast.enabled)).toBeVisible();
  await signIn(bobPage, bob.email, bob.password);
  await expect(bobPage).not.toHaveURL(/\/login/);

  await act(users.sendReset, users.confirm.resetConfirm);
  await expect(page.getByText(users.toast.resetSent)).toBeVisible();
  expect(await linkFor(bob.email, "reset-password")).toBeTruthy();
  await act(users.makeSuperAdmin, users.confirm.promoteConfirm);
  await expect(page.getByText(users.toast.promoted)).toBeVisible();
  await bobPage.goto("/admin");
  await expect(bobPage.getByRole("heading", { name: en.admin.title })).toBeVisible();
  await act(users.removeSuperAdmin, users.confirm.demoteConfirm);
  await expect(page.getByText(users.toast.demoted)).toBeVisible();
  await bobPage.reload();
  await expect(bobPage).not.toHaveURL(/admin/);
  await theirs.close();
});
