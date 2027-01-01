import { en, expect, fill, test } from "../app";
import { APP_URL } from "../env";

const words = en.apiKeys;

test("a key opens the API and the MCP server until it is rotated, then revoked", async ({
  page,
  space,
}) => {
  await space.owner.enter(page.context());
  await page.goto("/workspaces");
  await page.getByRole("button", { name: en.shell.userMenu }).click();
  await page.getByRole("menuitem", { name: words.title }).click();
  await page.getByRole("textbox", { name: words.name }).fill("CI");
  await page.getByRole("button", { name: words.create, exact: true }).click();
  const field = page.getByLabel(fill(words.createdKey, { name: "CI" }));
  await expect(field).toHaveValue(/^sp_/);
  let authorization = `Bearer ${await field.inputValue()}`;

  // `fetch`: no cookie, the key alone opens these.
  const workspaces = () => fetch(`${APP_URL}/api/workspaces`, { headers: { authorization } });
  const mcp = () =>
    fetch(`${APP_URL}/api/mcp`, {
      method: "POST",
      headers: {
        authorization,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_workspaces", arguments: {} },
      }),
    });
  expect(await (await workspaces()).json()).toEqual([expect.objectContaining({ id: space.id })]);
  const answer = await mcp();
  expect(answer.status).toBe(200);
  expect(await answer.text()).toContain(space.id);

  await page.reload();
  const revoke = page.getByRole("button", { name: fill(words.revokeFor, { name: "CI" }) });
  await expect(revoke).toBeVisible();
  await expect(field).toHaveCount(0);

  await page.getByRole("button", { name: fill(words.rotateFor, { name: "CI" }) }).click();
  await page.getByRole("dialog").getByRole("button", { name: words.rotate }).click();
  await expect(field).toBeFocused();
  expect((await workspaces()).status).toBe(401);
  authorization = `Bearer ${await field.inputValue()}`;
  expect((await workspaces()).status).toBe(200);
  expect((await mcp()).status).toBe(200);

  await revoke.click();
  await page.getByRole("dialog").getByRole("button", { name: words.revoke }).click();
  await expect(page.getByText(words.empty)).toBeVisible();
  expect((await workspaces()).status).toBe(401);
  expect((await mcp()).status).toBe(401);
});
