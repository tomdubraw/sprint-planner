import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { HttpResponse, http, ws } from "msw";
import { setupServer } from "msw/node";
import { toast } from "sonner";
import { afterAll, afterEach, beforeAll } from "vitest";
import { builtInRoleFixtures } from "./fixtures";

window.scrollTo = () => {};

// jsdom lacks these browser APIs, which Radix, cmdk and the shell rely on.
// Wide viewport and light colour scheme by default; a test may override window.matchMedia.
window.matchMedia = (query: string) =>
  ({
    matches: query.includes("min-width"),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }) as MediaQueryList;
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
Element.prototype.scrollIntoView = () => {};
Element.prototype.hasPointerCapture = () => false;
Element.prototype.setPointerCapture = () => {};
Element.prototype.releasePointerCapture = () => {};
// ProseMirror (TipTap) measures the caret with these when it scrolls the selection into view.
const emptyRects = () =>
  ({
    length: 0,
    item: () => null,
    [Symbol.iterator]: [][Symbol.iterator],
  }) as unknown as DOMRectList;
Element.prototype.getClientRects = emptyRects;
Range.prototype.getClientRects = emptyRects;
Range.prototype.getBoundingClientRect = () => new DOMRect();
document.elementFromPoint = () => null;

// The default 1000 ms is too tight on a loaded machine or CI.
configure({ asyncUtilTimeout: 3000 });

// The app shell loads the workspace list, the sidebar projects and the bell's count on every
// authenticated screen.
export const server = setupServer(
  http.get("/api/notifications/unread-count", () => HttpResponse.json({ count: 0 })),
  http.get("/api/workspaces", () => HttpResponse.json([])),
  http.get("/api/workspaces/:workspaceId/projects", () => HttpResponse.json([])),
  // The role pickers of the members screens read the roles the caller may assign.
  http.get("/api/workspaces/:workspaceId/roles", () => HttpResponse.json(builtInRoleFixtures())),
  // Task cards and the task panel read the workspace labels.
  http.get("/api/workspaces/:workspaceId/labels", () => HttpResponse.json([])),
  // The task panel and the cards that show field values read the project's custom fields.
  http.get("/api/projects/:projectId/fields", () => HttpResponse.json([])),
  // Every project page opens a live connection: it connects and stays silent (test/fake-websocket.ts drives one).
  ws.link("*/api/projects/:projectId/live").addEventListener("connection", () => {}),
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  cleanup();
  // sonner replays still-active toasts to the next test's <Toaster>: start each test with none.
  toast.dismiss();
  server.resetHandlers();
  localStorage.clear();
});
afterAll(() => server.close());
