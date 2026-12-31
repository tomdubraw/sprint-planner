import {
  en,
  expect,
  fill,
  gotoLive,
  mailsTo,
  mailText,
  type Person,
  type Space,
  setProperty,
  sql,
  taskPanel,
  test,
} from "../app";

const bell = (page: import("@playwright/test").Page, unread: number) =>
  page.getByRole("button", {
    name:
      unread === 0
        ? en.notifications.bell
        : fill(en.notifications.bellUnread_other, { count: unread }),
    exact: true,
  });

async function assignedBy(actor: Person, space: Space, title: string) {
  return space.task(title, { assigneeId: await space.owner.id() }, actor);
}

test("notifications arrive, open their subject, and are read", async ({ page, space }) => {
  const bob = await space.member("Bob Editor");
  await space.owner.enter(page.context());
  await gotoLive(page, space.backlog);
  await expect(bell(page, 0)).toBeVisible();
  const task = await assignedBy(bob, space, "For Olivia");
  await bob.call("POST", `/api/tasks/${task.id}/comments`, { body: "Any news?" });
  await assignedBy(bob, space, "Another one");
  // Without a reload.
  await expect(bell(page, 3)).toBeVisible();
  await bell(page, 3).click();
  const panel = page.getByRole("dialog", { name: en.notifications.title });
  await panel
    .getByRole("link", { name: new RegExp(fill(en.notifications.commented, { actor: bob.name })) })
    .click();
  await expect(taskPanel(page).getByText("Any news?")).toBeVisible();
  // The two of this task are read, the other one is not; the open task has its own bell.
  await expect(
    taskPanel(page).getByRole("button", { name: /^Notifications, 1 unread$/ }),
  ).toBeVisible();
  await taskPanel(page).getByRole("button", { name: en.task.close, exact: true }).click();
  await bell(page, 1).click();
  await panel.getByRole("button", { name: en.notifications.markAll }).click();
  await expect(panel.getByRole("button", { name: en.notifications.markAll })).toBeHidden();
  await page.reload();
  await expect(bell(page, 0)).toBeVisible();
});

test("a notification newer than the count can be marked as read", async ({ page, space }) => {
  const bob = await space.member("Bob Editor");
  await space.owner.enter(page.context());
  // No live signal on this page: the count is only read now and then.
  await page.goto("/my-tasks");
  await expect(page.getByText(en.myTasks.emptyTitle)).toBeVisible();
  await expect(bell(page, 0)).toBeVisible();
  await assignedBy(bob, space, "Just now");
  await bell(page, 0).click();
  const panel = page.getByRole("dialog", { name: en.notifications.title });
  await panel.getByRole("button", { name: en.notifications.markAll }).click();
  await expect(panel.getByText(en.notifications.unread, { exact: true })).toHaveCount(0);
});

test("the end of a sprint leads to its report", async ({ page, space }) => {
  const bob = await space.member("Bob Admin", "admin");
  const sprint = await space.activeSprint();
  await space.task("Reported", { sprintId: sprint.id, assigneeId: await space.owner.id() });
  await space.owner.enter(page.context());
  await gotoLive(page, space.backlog);
  await bob.call("POST", `/api/sprints/${sprint.id}/close`, { destination: { type: "backlog" } });
  await expect(bell(page, 1)).toBeVisible();
  await bell(page, 1).click();
  await page
    .getByRole("dialog", { name: en.notifications.title })
    .getByRole("link", { name: /completed Sprint 1/ })
    .click();
  await expect(
    page.getByRole("button", { name: new RegExp(sprint.name), expanded: true }),
  ).toBeVisible();
  await expect(bell(page, 0)).toBeVisible();
});

test("losing the project takes its notifications away", async ({ page, space }) => {
  const bob = await space.member("Bob Leaver");
  await space.task("Not for long", { assigneeId: await bob.id() });
  await bob.enter(page.context());
  await page.goto(space.backlog);
  await expect(bell(page, 1)).toBeVisible();
  await space.owner.call("PATCH", `/api/workspaces/${space.id}/members/${await bob.id()}`, {
    projectAccess: { projectIds: [] },
  });
  await page.goto("/");
  await expect(bell(page, 0)).toBeVisible();
  await bell(page, 0).click();
  await expect(page.getByText(en.notifications.empty)).toBeVisible();
});

test("one summary e-mail, without the muted events nor the text of comments", async ({
  page,
  space,
}) => {
  test.setTimeout(150_000);
  const bob = await space.member("Bob Editor");
  await space.owner.enter(page.context());
  await page.goto("/settings/notifications");
  const comments = page.getByLabel(en.notifications.settings.types.commented);
  const saved = page.waitForResponse((r) => r.request().method() === "PUT" && r.ok());
  await comments.uncheck();
  await saved;
  await page.reload();
  await expect(comments).not.toBeChecked();

  const task = await assignedBy(bob, space, "To be mailed");
  await bob.call("POST", `/api/tasks/${task.id}/comments`, { body: "Confidential words" });
  await page.goto(`${space.backlog}?taskId=${(await space.task("Elsewhere")).id}`);
  await setProperty(page, en.task.priorityLabel, en.task.priority.low);
  await sql(
    `update notification set created_at = now() - interval '13 hours'
     where user_id = $1`,
    [await space.owner.id()],
  );
  const summaries = async () =>
    (await mailsTo(space.owner.email)).filter((mail) => /notification/i.test(mail.Subject));
  await expect.poll(async () => (await summaries()).length, { timeout: 100_000 }).toBe(1);
  const text = await mailText((await summaries())[0]?.ID as string);
  expect(text).toContain(`${bob.name} assigned you a task: ${task.key} To be mailed`);
  expect(text).not.toContain("Confidential words");
  expect(text).not.toContain("commented");
});
