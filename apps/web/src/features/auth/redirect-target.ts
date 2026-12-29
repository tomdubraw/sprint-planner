/**
 * Where to go after signing in: `value` when it is a path of this site other than the login page,
 * home otherwise. The checks bear on the parsed path, the one followed: `/x/..//host` reads as a
 * path here and parses to `//host`.
 */
export function redirectTarget(value: string | undefined): string {
  const { origin } = window.location;
  if (!value?.startsWith("/") || !URL.canParse(value, origin)) return "/";
  const url = new URL(value, origin);
  // The router ignores the case and a trailing slash.
  if (url.origin !== origin || url.pathname.startsWith("//") || /^\/login\/*$/i.test(url.pathname))
    return "/";
  return url.pathname + url.search;
}
