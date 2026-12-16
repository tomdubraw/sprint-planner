// better-auth endpoints are not part of the OpenAPI document: plain fetch.
async function post(path: string, body?: unknown): Promise<Response> {
  return fetch(new URL(path, window.location.origin), {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
}

export async function signIn(email: string, password: string): Promise<boolean> {
  const response = await post("/api/auth/sign-in/email", { email, password });
  if (response.status === 401) return false;
  if (!response.ok) throw new Error(`sign-in failed: ${response.status}`);
  return true;
}

export async function signOut(): Promise<void> {
  const response = await post("/api/auth/sign-out");
  if (!response.ok) throw new Error(`sign-out failed: ${response.status}`);
}
