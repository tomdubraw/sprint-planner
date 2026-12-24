// better-auth endpoints are not part of the OpenAPI document: plain fetch.
async function post(path: string, body?: unknown): Promise<Response> {
  return fetch(new URL(path, window.location.origin), {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
}

/** better-auth's error `code`, or undefined when the body is not its error shape. */
async function errorCode(response: Response): Promise<string | undefined> {
  const body: unknown = await response.json().catch(() => undefined);
  if (typeof body === "object" && body !== null && "code" in body && typeof body.code === "string")
    return body.code;
  return undefined;
}

export type SignInResult = "ok" | "invalid" | "disabled";

export async function signIn(email: string, password: string): Promise<SignInResult> {
  const response = await post("/api/auth/sign-in/email", { email, password });
  if (response.status === 401) return "invalid";
  if (response.status === 403 && (await errorCode(response)) === "ACCOUNT_DISABLED")
    return "disabled";
  if (!response.ok) throw new Error(`sign-in failed: ${response.status}`);
  return "ok";
}

export async function signOut(): Promise<void> {
  const response = await post("/api/auth/sign-out");
  if (!response.ok) throw new Error(`sign-out failed: ${response.status}`);
}

/** The API answers 200 whether or not the account exists; 400 only for a malformed address. */
export async function requestPasswordReset(email: string): Promise<"sent" | "invalid-email"> {
  const response = await post("/api/auth/request-password-reset", { email });
  if (response.status === 400) return "invalid-email";
  if (!response.ok) throw new Error(`request-password-reset failed: ${response.status}`);
  return "sent";
}

export type ResetPasswordResult = "ok" | "invalid-token" | "too-short" | "too-long";

export async function resetPassword(
  token: string,
  newPassword: string,
): Promise<ResetPasswordResult> {
  const response = await post("/api/auth/reset-password", { token, newPassword });
  if (response.ok) return "ok";
  if (response.status === 400) {
    const code = await errorCode(response);
    if (code === "INVALID_TOKEN" || code === "USER_NOT_FOUND") return "invalid-token";
    if (code === "PASSWORD_TOO_SHORT") return "too-short";
    if (code === "PASSWORD_TOO_LONG") return "too-long";
  }
  throw new Error(`reset-password failed: ${response.status}`);
}
