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
  constructor(
    readonly status: number,
    /** The API's own `error.message`, for callers that must tell apart several errors of one status. */
    readonly detail?: string,
  ) {
    super(`API error ${status}`);
  }
}

/** `retry` of the reads: an ended session (401) or something out of reach (404) will not come back. */
export function retryRead(count: number, error: Error): boolean {
  if (error instanceof ApiError && (error.status === 401 || error.status === 404)) return false;
  return count < 3;
}

/** Reads `error.message` from the API's single error body shape. */
export function errorDetail(body: unknown): string | undefined {
  const message = (body as { error?: { message?: unknown } } | undefined)?.error?.message;
  return typeof message === "string" ? message : undefined;
}
