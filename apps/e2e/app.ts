import { randomBytes } from "node:crypto";
import {
  type APIRequestContext,
  type BrowserContext,
  test as base,
  expect,
  type Locator,
  type Page,
  request,
} from "@playwright/test";
import pg from "pg";
import enUS from "../web/src/i18n/en-US.json" with { type: "json" };
import frFR from "../web/src/i18n/fr-FR.json" with { type: "json" };
import { ADMIN, APP_URL, DATABASE_URL, MAILPIT_URL } from "./env";

export { expect };
export const ADMIN_EMAIL = ADMIN.email;
export const en = enUS;
export const fr = frFR;

/** A text of the interface with its `{{values}}`. */
export const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values[name]));

/** Direct access to the database, only for what no screen can do: making time pass. */
export async function sql(text: string, values: unknown[]) {
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    return await client.query(text, values);
  } finally {
    await client.end();
  }
}

export async function mailsTo(email: string): Promise<{ ID: string; Subject: string }[]> {
  const query = encodeURIComponent(`to:"${email}"`);
  const response = await fetch(`${MAILPIT_URL}/api/v1/search?query=${query}`);
  return ((await response.json()) as { messages: { ID: string; Subject: string }[] }).messages;
}

export async function mailText(id: string): Promise<string> {
  const response = await fetch(`${MAILPIT_URL}/api/v1/message/${id}`);
  return ((await response.json()) as { Text: string }).Text;
}

/** The path of the link in the latest e-mail of this kind; `except`: wait for a newer one. */
export async function linkFor(
  email: string,
  kind: "invitations" | "reset-password",
  except?: string,
): Promise<string> {
  let link: string | undefined;
  await expect(async () => {
    link = undefined;
    for (const mail of await mailsTo(email)) {
      link = (await mailText(mail.ID)).match(new RegExp(`/${kind}/[\\w-]+`))?.[0];
      if (link) break;
    }
    expect(link).toBeTruthy();
    expect(link).not.toBe(except);
  }).toPass({ timeout: 15_000 });
  return link as string;
}

/** An account and its own API session. */
export class Person {
  constructor(
    readonly email: string,
    readonly name: string,
    readonly password: string,
    readonly api: APIRequestContext,
  ) {}

  async call<T = Record<string, never>>(method: string, path: string, data?: unknown): Promise<T> {
    const response = await this.api.fetch(path, { method, data });
    const text = await response.text();
    if (!response.ok()) throw new Error(`${method} ${path}: ${response.status()} ${text}`);
    return (text === "" ? undefined : JSON.parse(text)) as T;
  }

  async id() {
    return (await this.call<{ id: string }>("GET", "/api/me")).id;
  }

  /** Gives this session to a browser, without the sign-in form. */
  async enter(context: BrowserContext) {
    await context.addCookies((await this.api.storageState()).cookies);
  }
}

const newApi = () =>
  request.newContext({ baseURL: APP_URL, extraHTTPHeaders: { origin: APP_URL } });

export interface Task {
  id: string;
  key: string;
  title: string;
}

/** A workspace of its own for each test: its owner, one project, and what fills them. */
export class Space {
  columns: { id: string; name: string; isDone: boolean }[] = [];
  constructor(
    readonly id: string,
    readonly name: string,
    readonly owner: Person,
    readonly projectId: string,
  ) {}

  get backlog() {
    return `/p/${this.projectId}/backlog`;
  }
  get board() {
    return `/p/${this.projectId}/board`;
  }
  get done() {
    return this.columns.find((column) => column.isDone) as { id: string; name: string };
  }

  task(title: string, body: object = {}, by = this.owner) {
    return by.call<Task>("POST", `/api/projects/${this.projectId}/tasks`, { title, ...body });
  }
  sprint() {
    return this.owner.call<{ id: string; name: string }>(
      "POST",
      `/api/projects/${this.projectId}/sprints`,
      {},
    );
  }
  async activeSprint() {
    const sprint = await this.sprint();
    const day = (offset: number) =>
      new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    await this.owner.call("POST", `/api/sprints/${sprint.id}/start`, {
      startDate: day(0),
      endDate: day(14),
    });
    return sprint;
  }
  project(name: string, key: string) {
    return this.owner.call<{ id: string }>("POST", `/api/workspaces/${this.id}/projects`, {
      name,
      key,
    });
  }
  /** Invites someone, who creates an account from the link received. */
  async member(name: string, roleKey = "editor", projectIds: string[] | null = null) {
    const email = newEmail(name);
    await this.owner.call("POST", `/api/workspaces/${this.id}/invitations`, {
      email,
      roleKey,
      projectIds,
    });
    return accept(email, name);
  }
}

export const newEmail = (name: string) =>
  `${name.toLowerCase().replace(/\W+/g, "-")}-${randomBytes(4).toString("hex")}@e2e.test`;

async function accept(email: string, name: string) {
  const api = await newApi();
  const person = new Person(email, name, "e2e-Passw0rd", api);
  const token = (await linkFor(email, "invitations")).split("/").at(-1);
  await person.call("POST", `/api/invitations/${token}/accept`, {
    name,
    password: person.password,
    locale: "en-US",
  });
  return person;
}

export const test = base.extend<{ space: Space }, { admin: Person }>({
  admin: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixtures from the pattern.
    async ({}, use) => {
      const api = await newApi();
      const admin = new Person(ADMIN.email, ADMIN.name, ADMIN.password, api);
      await admin.call("POST", "/api/auth/sign-in/email", {
        email: ADMIN.email,
        password: ADMIN.password,
      });
      await use(admin);
      await api.dispose();
    },
    { scope: "worker" },
  ],
  space: async ({ admin }, use) => {
    const name = `Team ${randomBytes(3).toString("hex")}`;
    const email = newEmail("olivia");
    const { id } = await admin.call<{ id: string }>("POST", "/api/workspaces", {
      name,
      ownerEmail: email,
    });
    const owner = await accept(email, "Olivia Owner");
    const project = await owner.call<{ id: string }>("POST", `/api/workspaces/${id}/projects`, {
      name: "Website",
      key: "WEB",
    });
    const space = new Space(id, name, owner, project.id);
    space.columns = await owner.call("GET", `/api/projects/${project.id}/columns`);
    await use(space);
  },
});

/** Fills and sends the form of the login page. */
export async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel(en.auth.login.email, { exact: true }).fill(email);
  await page.getByLabel(en.auth.login.password, { exact: true }).fill(password);
  await page.getByRole("button", { name: en.auth.login.submit }).click();
}

/** The panel of the open task. */
export const taskPanel = (page: Page) => page.getByRole("dialog", { name: en.task.panel });

/** Picks a value in a property row of the task panel. */
export async function setProperty(page: Page, label: string, value: string) {
  await taskPanel(page)
    .getByRole("button", { name: new RegExp(`^${label}`) })
    .click();
  await page.getByRole("menuitemradio", { name: value, exact: true }).click();
}

/** Drags with the mouse in small steps: dnd-kit ignores a single jump. */
export async function drag(page: Page, handle: Locator, target: Locator) {
  await handle.hover();
  await page.mouse.down();
  const box = await target.boundingBox();
  if (!box) throw new Error("the drop target is not on screen");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 20 });
  await page.mouse.up();
}

/** Moves a task one step with the keyboard; `arrived` tells that the step was taken. */
export async function moveWithKeys(
  page: Page,
  handle: Locator,
  key: string,
  arrow: string,
  arrived: Locator,
) {
  await handle.focus();
  await page.keyboard.press("Space");
  await expect(page.locator("[id^=DndLiveRegion]")).toContainText(key);
  await page.keyboard.press(arrow);
  await expect(arrived).toBeAttached();
  await page.keyboard.press("Space");
}

/** A column of the board. */
export const column = (page: Page, name: string) =>
  page.locator("section").filter({ has: page.getByRole("heading", { name, level: 3 }) });

export const section = (page: Page, name: string) =>
  page.getByRole("region", { name, exact: true });

/** Opens a project page and waits for its live connection: an earlier change would not be announced. */
export async function gotoLive(page: Page, path: string) {
  await page.addInitScript(() => {
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (!String(url).endsWith("/live")) return;
        this.addEventListener("open", () => document.documentElement.setAttribute("data-live", ""));
      }
    };
  });
  await page.goto(path);
  await expect(page.locator("html[data-live]")).toBeAttached();
}
