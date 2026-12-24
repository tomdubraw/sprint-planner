import { HttpResponse, http, type JsonBodyType } from "msw";
import { describe, expect, it } from "vitest";
import { server } from "../../test/setup";
import { requestPasswordReset, resetPassword, signIn, signOut } from "./auth-client";

// `body` is sent as JSON, except a string, which goes raw; `undefined` is an empty object.
const respond = (path: string, status: number, body: JsonBodyType = {}) =>
  server.use(
    http.post(path, () =>
      typeof body === "string"
        ? new HttpResponse(body, { status })
        : HttpResponse.json(body, { status }),
    ),
  );

// What a 4xx/5xx body may be besides better-auth's `{ code }`: nothing readable, or the wrong shape.
const unreadableBodies: [string, JsonBodyType][] = [
  ["non-JSON", "<html>oops</html>"],
  ["null", null],
  ["a JSON string", JSON.stringify("ACCOUNT_DISABLED")],
  ["no code", {}],
  ["a numeric code", { code: 5 }],
];

describe("signIn", () => {
  it("sends the credentials, with the session cookie", async () => {
    let seen: { body: unknown; credentials: string } | undefined;
    server.use(
      http.post("/api/auth/sign-in/email", async ({ request }) => {
        seen = { body: await request.json(), credentials: request.credentials };
        return HttpResponse.json({});
      }),
    );
    expect(await signIn("a@b.c", "pw")).toBe("ok");
    expect(seen).toEqual({ body: { email: "a@b.c", password: "pw" }, credentials: "include" });
  });

  it("answers invalid for a 401", async () => {
    respond("/api/auth/sign-in/email", 401, { code: "INVALID_EMAIL_OR_PASSWORD" });
    expect(await signIn("a@b.c", "pw")).toBe("invalid");
  });

  it("answers disabled for a 403 whose code is ACCOUNT_DISABLED", async () => {
    respond("/api/auth/sign-in/email", 403, { code: "ACCOUNT_DISABLED" });
    expect(await signIn("a@b.c", "pw")).toBe("disabled");
  });

  it("throws on a 403 with another code", async () => {
    respond("/api/auth/sign-in/email", 403, { code: "SOMETHING_ELSE" });
    await expect(signIn("a@b.c", "pw")).rejects.toMatchObject({ message: "sign-in failed: 403" });
  });

  it.each(unreadableBodies)("throws on a 403 with a %s body", async (_label, body) => {
    respond("/api/auth/sign-in/email", 403, body);
    await expect(signIn("a@b.c", "pw")).rejects.toMatchObject({ message: "sign-in failed: 403" });
  });

  it("throws on a server error even if the body says ACCOUNT_DISABLED", async () => {
    respond("/api/auth/sign-in/email", 500, { code: "ACCOUNT_DISABLED" });
    await expect(signIn("a@b.c", "pw")).rejects.toMatchObject({ message: "sign-in failed: 500" });
  });
});

describe("signOut", () => {
  it("resolves on success", async () => {
    respond("/api/auth/sign-out", 200);
    await expect(signOut()).resolves.toBeUndefined();
  });

  it("throws when the server refuses", async () => {
    respond("/api/auth/sign-out", 500);
    await expect(signOut()).rejects.toMatchObject({ message: "sign-out failed: 500" });
  });
});

describe("requestPasswordReset", () => {
  it("answers sent on success", async () => {
    respond("/api/auth/request-password-reset", 200);
    expect(await requestPasswordReset("a@b.c")).toBe("sent");
  });

  it("answers invalid-email for a 400", async () => {
    respond("/api/auth/request-password-reset", 400);
    expect(await requestPasswordReset("nope")).toBe("invalid-email");
  });

  it("throws on a server error", async () => {
    respond("/api/auth/request-password-reset", 500);
    await expect(requestPasswordReset("a@b.c")).rejects.toMatchObject({
      message: "request-password-reset failed: 500",
    });
  });
});

describe("resetPassword", () => {
  it("sends the token and the new password", async () => {
    let body: unknown;
    server.use(
      http.post("/api/auth/reset-password", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({});
      }),
    );
    expect(await resetPassword("tok", "new-password")).toBe("ok");
    expect(body).toEqual({ token: "tok", newPassword: "new-password" });
  });

  it.each([
    ["INVALID_TOKEN", "invalid-token"],
    ["USER_NOT_FOUND", "invalid-token"],
    ["PASSWORD_TOO_SHORT", "too-short"],
    ["PASSWORD_TOO_LONG", "too-long"],
  ])("maps the 400 code %s to %s", async (code, result) => {
    respond("/api/auth/reset-password", 400, { code });
    expect(await resetPassword("tok", "pw")).toBe(result);
  });

  it("throws on a 400 with an unknown code", async () => {
    respond("/api/auth/reset-password", 400, { code: "OTHER" });
    await expect(resetPassword("tok", "pw")).rejects.toMatchObject({
      message: "reset-password failed: 400",
    });
  });

  it.each(unreadableBodies)("throws on a 400 with a %s body", async (_label, body) => {
    respond("/api/auth/reset-password", 400, body);
    await expect(resetPassword("tok", "pw")).rejects.toMatchObject({
      message: "reset-password failed: 400",
    });
  });

  it("reads the code only on a 400", async () => {
    respond("/api/auth/reset-password", 500, { code: "INVALID_TOKEN" });
    await expect(resetPassword("tok", "pw")).rejects.toMatchObject({
      message: "reset-password failed: 500",
    });
  });
});
