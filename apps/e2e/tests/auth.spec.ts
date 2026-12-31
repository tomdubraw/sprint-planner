import {
  ADMIN_EMAIL,
  en,
  expect,
  fill,
  linkFor,
  newEmail,
  type Person,
  signIn,
  sql,
  test,
} from "../app";

const askForLink = async (page: import("@playwright/test").Page, email: string) => {
  await page.getByRole("link", { name: en.auth.login.forgot }).click();
  await page.getByLabel(en.auth.login.email, { exact: true }).fill(email);
  await page.getByRole("button", { name: en.auth.forgot.submit }).click();
  await expect(page.getByRole("status")).toHaveText(en.auth.forgot.sent);
};

const choosePassword = async (page: import("@playwright/test").Page, password: string) => {
  await page.getByLabel(en.auth.reset.password).fill(password);
  await page.getByLabel(en.auth.reset.confirm).fill(password);
  await page.getByRole("button", { name: en.auth.reset.submit }).click();
  await expect(page.getByText(en.auth.reset.done)).toBeVisible();
};

/** A second request within two minutes sends nothing. */
const forgetLastRequest = (person: Person) =>
  sql(`update "user" set password_reset_sent_at = null where email = $1`, [person.email]);

test("a wrong password is refused, then the asked page opens, and signing out leaves it", async ({
  page,
  space,
}) => {
  const task = await space.task("Asked before signing in");
  await page.goto(`${space.backlog}?taskId=${task.id}`);
  await expect(page).toHaveURL(/\/login/);
  await signIn(page, space.owner.email, "not-the-password");
  await expect(page.getByText(en.auth.login.invalid)).toBeVisible();
  await signIn(page, space.owner.email, space.owner.password);
  await expect(page).toHaveURL(new RegExp(`taskId=${task.id}`));
  await expect(page.getByLabel(en.task.title, { exact: true })).toHaveValue(task.title);

  await page.goto("/");
  await page.getByRole("button", { name: en.shell.userMenu }).click();
  await page.getByRole("menuitem", { name: en.header.signOut }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto(space.backlog);
  await expect(page).toHaveURL(/\/login/);
});

test("an invited person creates an account, and the link works once", async ({ page, space }) => {
  const email = newEmail("nina");
  await space.owner.call("POST", `/api/workspaces/${space.id}/invitations`, {
    email,
    roleKey: "editor",
    projectIds: null,
  });
  const link = await linkFor(email, "invitations");
  await page.goto(link);
  await expect(page.getByText(fill(en.invitation.title, { workspace: space.name }))).toBeVisible();
  await page.getByLabel(en.invitation.name, { exact: true }).fill("Nina New");
  await page.getByLabel(en.invitation.password).fill("short");
  await page.getByRole("button", { name: en.invitation.accept }).click();
  await expect(page.getByText(en.invitation.passwordTooShort)).toBeVisible();
  await page.getByLabel(en.invitation.password).fill("e2e-Passw0rd");
  await page.getByRole("button", { name: en.invitation.accept }).click();
  await expect(page.getByRole("link", { name: /Website/ }).first()).toBeVisible();

  await page.context().clearCookies();
  await page.goto(link);
  await expect(page.getByText(en.invitation.expired)).toBeVisible();
});

test("an invitation meant for someone else is refused", async ({ page, space }) => {
  await space.owner.call("POST", `/api/workspaces/${space.id}/invitations`, {
    email: ADMIN_EMAIL,
    roleKey: "reader",
    projectIds: null,
  });
  await space.owner.enter(page.context());
  await page.goto(await linkFor(ADMIN_EMAIL, "invitations"));
  await page.getByRole("button", { name: en.invitation.accept }).click();
  await expect(page.getByText(en.invitation.wrongAccount)).toBeVisible();
});

test("a forgotten password: the asked page opens after the reset, and the link works once", async ({
  page,
  space,
}) => {
  const task = await space.task("Asked before the reset");
  await page.goto(`${space.backlog}?taskId=${task.id}`);
  await askForLink(page, space.owner.email);
  const link = await linkFor(space.owner.email, "reset-password");
  await page.goto(link);
  await page.getByLabel(en.auth.reset.password).fill("new-Passw0rd");
  await page.getByLabel(en.auth.reset.confirm).fill("other-Passw0rd");
  await page.getByRole("button", { name: en.auth.reset.submit }).click();
  await expect(page.getByText(en.auth.reset.mismatch)).toBeVisible();
  await choosePassword(page, "new-Passw0rd");

  await signIn(page, space.owner.email, space.owner.password);
  await expect(page.getByText(en.auth.login.invalid)).toBeVisible();
  await signIn(page, space.owner.email, "new-Passw0rd");
  await expect(page).toHaveURL(new RegExp(`taskId=${task.id}`));
  // The session opened before the change is over.
  expect((await space.owner.api.get("/api/me")).status()).toBe(401);

  await page.goto(link);
  await page.getByLabel(en.auth.reset.password).fill("third-Passw0rd");
  await page.getByLabel(en.auth.reset.confirm).fill("third-Passw0rd");
  await page.getByRole("button", { name: en.auth.reset.submit }).click();
  await expect(page.getByText(en.auth.reset.invalidToken)).toBeVisible();
});

test("the page kept for a reset never opens for another account", async ({ page, space }) => {
  const bob = await space.member("Bob Editor");
  const task = await space.task("Asked by the owner");
  await page.goto(`${space.backlog}?taskId=${task.id}`);
  await askForLink(page, space.owner.email);

  await page.goto("/login");
  await askForLink(page, bob.email);
  await page.goto(await linkFor(bob.email, "reset-password"));
  await choosePassword(page, "new-Passw0rd");
  await signIn(page, bob.email, "new-Passw0rd");
  await expect(page).not.toHaveURL(/login/);
  expect(page.url()).not.toContain(task.id);
});

test("an ordinary sign-in after an abandoned reset does not open the page kept", async ({
  page,
  space,
}) => {
  const task = await space.task("Asked, then given up");
  await page.goto(`${space.backlog}?taskId=${task.id}`);
  await askForLink(page, space.owner.email);
  await page.goto("/login");
  await signIn(page, space.owner.email, space.owner.password);
  await expect(page).not.toHaveURL(/login/);
  expect(page.url()).not.toContain(task.id);
});

test("a new link asked from an expired one still leads to the asked page", async ({
  page,
  space,
}) => {
  const { email } = space.owner;
  const task = await space.task("Asked before the expired link");
  await page.goto(`${space.backlog}?taskId=${task.id}`);
  await askForLink(page, email);
  const expired = await linkFor(email, "reset-password");
  await sql(
    `update verification set expires_at = now() - interval '1 minute'
     where value = (select id from "user" where email = $1)`,
    [email],
  );
  await forgetLastRequest(space.owner);

  await page.goto(expired);
  await page.getByLabel(en.auth.reset.password).fill("new-Passw0rd");
  await page.getByLabel(en.auth.reset.confirm).fill("new-Passw0rd");
  await page.getByRole("button", { name: en.auth.reset.submit }).click();
  await expect(page.getByText(en.auth.reset.invalidToken)).toBeVisible();
  await page.getByRole("link", { name: en.auth.reset.askAgain }).click();
  await page.getByLabel(en.auth.login.email, { exact: true }).fill(email);
  await page.getByRole("button", { name: en.auth.forgot.submit }).click();
  await expect(page.getByRole("status")).toHaveText(en.auth.forgot.sent);

  await page.goto(await linkFor(email, "reset-password", expired));
  await choosePassword(page, "new-Passw0rd");
  await signIn(page, email, "new-Passw0rd");
  await expect(page).toHaveURL(new RegExp(`taskId=${task.id}`));
});

test("an unknown address gets the same answer as a known one", async ({ page }) => {
  await page.goto("/login");
  await askForLink(page, newEmail("nobody"));
  await page.goto("/login");
  await askForLink(page, ADMIN_EMAIL);
});

test("a session ended elsewhere leads to the login page, then back", async ({ page, space }) => {
  await space.owner.enter(page.context());
  await page.goto(space.backlog);
  await expect(page.getByRole("heading", { name: en.backlog.backlogTitle })).toBeVisible();
  await sql(`delete from session where user_id = (select id from "user" where email = $1)`, [
    space.owner.email,
  ]);
  await page.getByRole("link", { name: en.project.tabs.board, exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  await signIn(page, space.owner.email, space.owner.password);
  await expect(page).toHaveURL(new RegExp(space.projectId));
});
