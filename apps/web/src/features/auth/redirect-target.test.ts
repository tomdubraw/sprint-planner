import { describe, expect, it } from "vitest";
import { redirectTarget } from "./redirect-target";

describe("redirectTarget", () => {
  it.each([
    ["/my-tasks", "/my-tasks"],
    ["/p/p1/backlog?taskId=t1", "/p/p1/backlog?taskId=t1"],
    ["/w/w1?next=//host", "/w/w1?next=//host"],
    ["/", "/"],
    ["/x/login", "/x/login"],
    ["/login-help", "/login-help"],
  ])("keeps %s", (value, expected) => {
    expect(redirectTarget(value)).toBe(expected);
  });

  it.each([
    undefined,
    "",
    "my-tasks",
    "//host",
    "//",
    "///host",
    "https://host/x",
    `${window.location.origin}/my-tasks`,
    "/\\host",
    "/\t/host",
    "javascript:alert(1)",
    "/x/..//host",
    "/login",
    "/login?redirect=/my-tasks",
    "/a/../login",
    "/login/",
    "/LOGIN",
    "//[",
  ])("leads home instead of %j", (value) => {
    expect(redirectTarget(value)).toBe("/");
  });
});
