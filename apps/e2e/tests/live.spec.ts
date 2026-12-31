import {
  test as base,
  column,
  drag,
  en,
  expect,
  fill,
  gotoLive,
  type Person,
  type Space,
  taskPanel,
} from "../app";

/** Bob works in his own browser, next to `page`, which is the owner's. */
const test = base.extend<{ bob: Person; bobPage: import("@playwright/test").Page }>({
  bob: async ({ space }, use) => use(await space.member("Bob Editor")),
  bobPage: async ({ browser, bob }, use) => {
    const context = await browser.newContext();
    await bob.enter(context);
    await use(await context.newPage());
    await context.close();
  },
});
test.beforeEach(({ page, space }) => space.owner.enter(page.context()));

test("a move made by one shows on the other's board", async ({ page, bobPage, space }) => {
  const sprint = await space.activeSprint();
  await space.task("Shared card", { sprintId: sprint.id });
  await gotoLive(page, space.board);
  await gotoLive(bobPage, space.board);
  const done = (where: typeof page) => column(where, space.done.name).getByText("Shared card");
  await expect(bobPage.getByText("Shared card")).toBeVisible();
  await expect(page.getByText("Shared card")).toBeVisible();
  await drag(
    page,
    page.getByRole("button", { name: fill(en.board.dragHandle, { key: "WEB-1" }) }),
    column(page, space.done.name),
  );
  await expect(done(page)).toBeVisible();
  await expect(done(bobPage)).toBeVisible();
});

const description = (page: import("@playwright/test").Page) =>
  taskPanel(page).getByRole("textbox", { name: en.task.description, exact: true });

async function conflict(
  page: import("@playwright/test").Page,
  space: Space,
  bob: Person,
): Promise<string> {
  const task = await space.task("Written by two", { description: "Start" });
  await gotoLive(page, `${space.backlog}?taskId=${task.id}`);
  await description(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" of mine");
  const { descriptionVersion } = await bob.call<{ descriptionVersion: number }>(
    "GET",
    `/api/tasks/${task.id}`,
  );
  await bob.call("PATCH", `/api/tasks/${task.id}`, {
    description: "Bob's text",
    descriptionVersion,
  });
  await expect(page.getByText(en.task.conflictTitle)).toBeVisible();
  await expect(description(page)).toContainText("Start of mine");
  return task.id;
}

test("two people write a description: mine can win", async ({ page, space, bob }) => {
  const id = await conflict(page, space, bob);
  await page.getByRole("button", { name: en.task.conflictKeepMine }).click();
  await expect(page.getByText(en.task.conflictTitle)).toBeHidden();
  await expect
    .poll(
      async () => (await bob.call<{ description: string }>("GET", `/api/tasks/${id}`)).description,
    )
    .toBe("Start of mine");
});

test("two people write a description: the latest can win", async ({ page, space, bob }) => {
  await conflict(page, space, bob);
  await page.getByRole("button", { name: en.task.conflictTakeRecent }).click();
  await expect(description(page)).toHaveText("Bob's text");
});

test("access taken away closes the page at once", async ({ bobPage, space, bob }) => {
  await space.task("Soon hidden");
  await gotoLive(bobPage, space.backlog);
  await expect(bobPage.getByText("Soon hidden")).toBeVisible();
  await space.owner.call("DELETE", `/api/workspaces/${space.id}/members/${await bob.id()}`);
  await expect(bobPage.getByText("Soon hidden")).toBeHidden();
  await expect(bobPage.getByText(en.common.notFound)).toBeVisible();
});

test("without WebSockets, the changes still arrive", async ({ bobPage, space }) => {
  await bobPage.routeWebSocket(/.*/, (ws) => ws.close());
  await bobPage.goto(space.backlog);
  await expect(bobPage.getByText(en.backlog.emptyBacklog)).toBeVisible();
  await space.task("Seen anyway");
  await expect(bobPage.getByText("Seen anyway")).toBeVisible({ timeout: 25_000 });
});
