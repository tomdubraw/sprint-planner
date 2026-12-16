import createClient from "openapi-fetch";
import type { paths } from "./schema";

// Schema paths already carry the `/api` prefix. In dev Vite proxies `/api` to the API.
export const api = createClient<paths>({
  baseUrl: window.location.origin,
  credentials: "include",
  // Resolve fetch per call (not at import) so test interceptors installed later apply.
  fetch: (request) => globalThis.fetch(request),
});

export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`API error ${status}`);
  }
}
